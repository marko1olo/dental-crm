import crypto from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import {
	formatKopecksToRub,
	rublesToKopecks,
	TrojanAuditCaseEvidenceSchema,
	type TrojanAuditCaseEvidence,
	type TrojanRevenueAuditReport,
} from "@dental/shared";
import { withTenantReadCtx, withTenantWriteCtx, type TenantDb } from "../../../db/rls.js";
import {
	migrationBundles,
	migrationBundleSources,
	migrationRevenueAuditReports,
	migrationStagingRecords,
} from "../../../db/schema/index.js";
import { M7DomainError } from "./errors.js";

function readKopecksFromRecord(
	record: Record<string, unknown> | null | undefined,
	kopeckKeys: readonly string[],
	rubleKeys: readonly string[],
): number {
	if (!record) return 0;
	for (const k of kopeckKeys) {
		const raw = record[k];
		if (typeof raw === "number" && Number.isFinite(raw)) {
			return Math.max(0, Math.round(raw));
		}
		if (typeof raw === "string" && /^-?\d+$/.test(raw.trim())) {
			return Math.max(0, Number.parseInt(raw.trim(), 10));
		}
	}
	for (const r of rubleKeys) {
		const raw = record[r];
		if (typeof raw === "number" && Number.isFinite(raw)) {
			return Math.max(0, Number(rublesToKopecks(raw)));
		}
		if (typeof raw === "string" && raw.trim().length > 0) {
			const normalized = raw.trim().replace(/\s+/g, "").replace(",", ".");
			const num = Number(normalized);
			if (Number.isFinite(num)) {
				return Math.max(0, Number(rublesToKopecks(num)));
			}
		}
	}
	return 0;
}

function readStringVal(
	record: Record<string, unknown> | null | undefined,
	keys: readonly string[],
): string | null {
	if (!record) return null;
	for (const key of keys) {
		const val = record[key];
		if (typeof val === "string" && val.trim().length > 0) {
			return val.trim();
		}
	}
	return null;
}

export function maskPatientRef152Fz(rawRef: string | null): string {
	if (!rawRef || rawRef.trim().length === 0) {
		return "Пациент ****";
	}
	const trimmed = rawRef.trim();
	const digest = crypto.createHash("sha256").update(trimmed).digest("hex").slice(0, 4);
	const firstWord = trimmed.split(/\s+/)[0] ?? "П";
	const initial = firstWord.slice(0, 1).toUpperCase();
	return `${initial}*** (${digest})`;
}

/**
 * Generates an honest Trojan Revenue Audit from dry-run migration staging rows.
 * Uses strictly BIGINT integer kopecks and explicitly flags missing tables instead of inventing numbers.
 */
export async function generateTrojanRevenueAuditReport(params: {
	tx?: TenantDb | undefined;
	organizationId: string;
	bundleId: string;
	actorUserId?: string | null | undefined;
}): Promise<TrojanRevenueAuditReport> {
	const now = new Date();
	const run = async (tx: TenantDb): Promise<TrojanRevenueAuditReport> => {
		const [bundle] = await tx
			.select({ id: migrationBundles.id })
			.from(migrationBundles)
			.where(
				and(
					eq(migrationBundles.organizationId, params.organizationId),
					eq(migrationBundles.id, params.bundleId),
				),
			)
			.limit(1);

		if (!bundle) {
			throw new M7DomainError(404, "MIGRATION_BUNDLE_NOT_FOUND", "Пакет миграции не найден.");
		}

		const sources = await tx
			.select({ runId: migrationBundleSources.runId })
			.from(migrationBundleSources)
			.where(
				and(
					eq(migrationBundleSources.organizationId, params.organizationId),
					eq(migrationBundleSources.bundleId, params.bundleId),
				),
			);

		const runIds = sources
			.map((s) => s.runId)
			.filter((id): id is string => typeof id === "string" && id.length > 0);

		const stagingRows =
			runIds.length > 0
				? await tx
						.select({
							id: migrationStagingRecords.id,
							entityKind: migrationStagingRecords.entityKind,
							sourceTable: migrationStagingRecords.sourceTable,
							normalizedJson: migrationStagingRecords.normalizedJson,
							rawJson: migrationStagingRecords.rawJson,
						})
						.from(migrationStagingRecords)
						.where(
							and(
								eq(migrationStagingRecords.organizationId, params.organizationId),
								inArray(migrationStagingRecords.runId, runIds),
							),
						)
				: [];

		const seenKinds = new Set<string>();
		let orphanCompletedWorkKopecks = 0;
		let uncollectedPlansKopecks = 0;
		let unclosedAdvancesKopecks = 0;
		let unbilledConsumablesDeltaKopecks = 0;
		let phantomAppointmentsDeltaKopecks = 0;

		const candidateCases: TrojanAuditCaseEvidence[] = [];
		const paidByVisitRef = new Map<string, number>();

		for (const row of stagingRows) {
			seenKinds.add(row.entityKind);
			const tableLower = row.sourceTable.toLowerCase();
			if (
				tableLower.includes("consum") ||
				tableLower.includes("invent") ||
				tableLower.includes("stock")
			) {
				seenKinds.add("inventory");
			}
			if (row.entityKind === "payment") {
				const payload = row.normalizedJson ?? row.rawJson;
				const visitRef = readStringVal(payload, ["visitRef", "visitId", "appointmentRef"]);
				const amt = readKopecksFromRecord(
					payload,
					["amountKopecks", "paidKopecks"],
					["amount", "sum", "paid"],
				);
				if (visitRef && amt > 0) {
					paidByVisitRef.set(visitRef, (paidByVisitRef.get(visitRef) ?? 0) + amt);
				}
			}
		}

		for (const row of stagingRows) {
			const payload = row.normalizedJson ?? row.rawJson;
			const patientRef = readStringVal(payload, ["patientFullName", "patientRef", "patientId"]);
			const occurredAt = readStringVal(payload, ["date", "visitDate", "appointmentAt", "paidAt"]);

			if (row.entityKind === "visit") {
				const status = (readStringVal(payload, ["status"]) ?? "").toLowerCase();
				const totalKop = readKopecksFromRecord(
					payload,
					["totalKopecks", "amountKopecks", "workKopecks"],
					["total", "amount", "sum", "price"],
				);
				const paidKop =
					readKopecksFromRecord(payload, ["paidKopecks"], ["paid"]) ||
					(readStringVal(payload, ["visitId", "externalId", "id"])
						? paidByVisitRef.get(readStringVal(payload, ["visitId", "externalId", "id"]) ?? "") ?? 0
						: 0);

				const isCompleted =
					status === "completed" || status === "done" || status === "closed" || status === "";
				if (isCompleted && totalKop > paidKop) {
					const delta = totalKop - paidKop;
					orphanCompletedWorkKopecks += delta;
					candidateCases.push({
						patientIdMasked: maskPatientRef152Fz(patientRef),
						category: "orphan_completed_work",
						amountKopecks: delta,
						occurredAt,
						summary: "Выполненная работа без закрытого платежа.",
					});
				}
			} else if (row.entityKind === "treatment_plan") {
				const status = (readStringVal(payload, ["status"]) ?? "").toLowerCase();
				if (status === "cancelled" || status === "rejected") continue;
				const plannedKop = readKopecksFromRecord(
					payload,
					["plannedKopecks", "totalKopecks", "amountKopecks"],
					["planned", "total", "amount"],
				);
				const paidKop = readKopecksFromRecord(payload, ["paidKopecks"], ["paid", "covered"]);
				if (plannedKop > paidKop) {
					const delta = plannedKop - paidKop;
					uncollectedPlansKopecks += delta;
					candidateCases.push({
						patientIdMasked: maskPatientRef152Fz(patientRef),
						category: "uncollected_plan",
						amountKopecks: delta,
						occurredAt,
						summary: "Недополученная выручка по активному плану лечения.",
					});
				}
			} else if (row.entityKind === "payment") {
				const kind = (readStringVal(payload, ["paymentKind", "kind"]) ?? "").toLowerCase();
				const invoiceRef = readStringVal(payload, ["invoiceRef", "invoiceId"]);
				if ((kind === "opening_advance" || kind === "advance") && !invoiceRef) {
					const advKop = readKopecksFromRecord(
						payload,
						["remainingKopecks", "amountKopecks"],
						["remaining", "amount", "sum"],
					);
					if (advKop > 0) {
						unclosedAdvancesKopecks += advKop;
						candidateCases.push({
							patientIdMasked: maskPatientRef152Fz(patientRef),
							category: "unclosed_advance",
							amountKopecks: advKop,
							occurredAt,
							summary: "Незакрытый аванс без привязки к закрытому наряду.",
						});
					}
				}
			} else if (
				row.sourceTable.toLowerCase().includes("consum") ||
				row.sourceTable.toLowerCase().includes("invent") ||
				row.sourceTable.toLowerCase().includes("stock")
			) {
				const billableKop = readKopecksFromRecord(
					payload,
					["unbilledKopecks", "deltaKopecks", "costKopecks"],
					["unbilled", "delta", "cost"],
				);
				const invoicedKop = readKopecksFromRecord(payload, ["billedKopecks"], ["billed"]);
				if (billableKop > invoicedKop) {
					const delta = billableKop - invoicedKop;
					unbilledConsumablesDeltaKopecks += delta;
					candidateCases.push({
						patientIdMasked: maskPatientRef152Fz(patientRef),
						category: "unbilled_consumable_delta",
						amountKopecks: delta,
						occurredAt,
						summary: "Списанный расходник не включён в счёт пациенту.",
					});
				}
			} else if (row.entityKind === "appointment") {
				const status = (readStringVal(payload, ["status"]) ?? "").toLowerCase();
				const visitRef = readStringVal(payload, ["visitRef", "visitId"]);
				const expectedKop = readKopecksFromRecord(
					payload,
					["estimatedKopecks", "amountKopecks"],
					["estimatedAmount", "price"],
				);
				if (
					(status === "completed" || status === "attended") &&
					!visitRef &&
					expectedKop > 0
				) {
					phantomAppointmentsDeltaKopecks += expectedKop;
					candidateCases.push({
						patientIdMasked: maskPatientRef152Fz(patientRef),
						category: "phantom_appointment_gap",
						amountKopecks: expectedKop,
						occurredAt,
						summary: "Завершённый приём без оформленного клинического визита и счёта.",
					});
				}
			}
		}

		const dataCompletenessWarnings: string[] = [];
		if (stagingRows.length === 0) {
			dataCompletenessWarnings.push("В пакете отсутствуют staged-строки — отчёт отражает нулевые значения по факту.");
		}
		if (!seenKinds.has("visit")) {
			dataCompletenessWarnings.push("Таблица визитов/нарядов отсутствует в выгрузке: оценка незакрытых работ равна 0 ₽.");
		}
		if (!seenKinds.has("treatment_plan")) {
			dataCompletenessWarnings.push("Планы лечения не выгружены: упущенная выручка по планам не оценивалась (0 ₽).");
		}
		if (!seenKinds.has("payment")) {
			dataCompletenessWarnings.push("Таблица платежей отсутствует: проверка незакрытых авансов равна 0 ₽.");
		}
		if (!seenKinds.has("inventory")) {
			dataCompletenessWarnings.push("Данные по списанию расходников отсутствуют в пакете: дельта материалов равна 0 ₽.");
		}
		if (!seenKinds.has("appointment")) {
			dataCompletenessWarnings.push("Расписание приёмов не выгружено: проверка потерянных приёмов равна 0 ₽.");
		}

		const topCases = candidateCases
			.sort((a, b) => b.amountKopecks - a.amountKopecks)
			.slice(0, 10);

		const totalFrozenRevenueKopecks =
			orphanCompletedWorkKopecks +
			uncollectedPlansKopecks +
			unclosedAdvancesKopecks +
			unbilledConsumablesDeltaKopecks +
			phantomAppointmentsDeltaKopecks;

		const reportId = crypto.randomUUID();
		const [saved] = await tx
			.insert(migrationRevenueAuditReports)
			.values({
				id: reportId,
				organizationId: params.organizationId,
				bundleId: params.bundleId,
				orphanCompletedWorkKopecks: BigInt(orphanCompletedWorkKopecks),
				uncollectedPlansKopecks: BigInt(uncollectedPlansKopecks),
				unclosedAdvancesKopecks: BigInt(unclosedAdvancesKopecks),
				unbilledConsumablesDeltaKopecks: BigInt(unbilledConsumablesDeltaKopecks),
				phantomAppointmentsDeltaKopecks: BigInt(phantomAppointmentsDeltaKopecks),
				totalFrozenRevenueKopecks: BigInt(totalFrozenRevenueKopecks),
				topCasesJson: topCases,
				dataCompletenessWarningsJson: dataCompletenessWarnings,
				anonymizedExportOnly: true,
				generatedByUserId: params.actorUserId ?? null,
				generatedAt: now,
			})
			.onConflictDoUpdate({
				target: [
					migrationRevenueAuditReports.organizationId,
					migrationRevenueAuditReports.bundleId,
				],
				set: {
					orphanCompletedWorkKopecks: BigInt(orphanCompletedWorkKopecks),
					uncollectedPlansKopecks: BigInt(uncollectedPlansKopecks),
					unclosedAdvancesKopecks: BigInt(unclosedAdvancesKopecks),
					unbilledConsumablesDeltaKopecks: BigInt(unbilledConsumablesDeltaKopecks),
					phantomAppointmentsDeltaKopecks: BigInt(phantomAppointmentsDeltaKopecks),
					totalFrozenRevenueKopecks: BigInt(totalFrozenRevenueKopecks),
					topCasesJson: topCases,
					dataCompletenessWarningsJson: dataCompletenessWarnings,
					anonymizedExportOnly: true,
					generatedByUserId: params.actorUserId ?? null,
					generatedAt: now,
				},
			})
			.returning();

		return {
			reportId: saved?.id ?? reportId,
			bundleId: params.bundleId,
			orphanCompletedWorkKopecks,
			uncollectedPlansKopecks,
			unclosedAdvancesKopecks,
			unbilledConsumablesDeltaKopecks,
			phantomAppointmentsDeltaKopecks,
			totalFrozenRevenueKopecks,
			topCases,
			dataCompletenessWarnings,
			anonymizedExportOnly: true,
			generatedAt: (saved?.generatedAt ?? now).toISOString(),
		};
	};

	if (params.tx) {
		return run(params.tx);
	}
	return withTenantWriteCtx(params.organizationId, run);
}

export async function getTrojanRevenueAuditReport(
	organizationId: string,
	bundleId: string,
	txOverride?: TenantDb,
): Promise<TrojanRevenueAuditReport | null> {
	const run = async (tx: TenantDb): Promise<TrojanRevenueAuditReport | null> => {
		const [row] = await tx
			.select()
			.from(migrationRevenueAuditReports)
			.where(
				and(
					eq(migrationRevenueAuditReports.organizationId, organizationId),
					eq(migrationRevenueAuditReports.bundleId, bundleId),
				),
			)
			.limit(1);

		if (!row) return null;
		const topCases: TrojanAuditCaseEvidence[] = [];
		if (Array.isArray(row.topCasesJson)) {
			for (const entry of row.topCasesJson) {
				const parsed = TrojanAuditCaseEvidenceSchema.safeParse(entry);
				if (parsed.success) {
					topCases.push(parsed.data);
				}
			}
		}
		const warnings = Array.isArray(row.dataCompletenessWarningsJson)
			? row.dataCompletenessWarningsJson.filter((w): w is string => typeof w === "string")
			: [];

		return {
			reportId: row.id,
			bundleId: row.bundleId,
			orphanCompletedWorkKopecks: Number(row.orphanCompletedWorkKopecks),
			uncollectedPlansKopecks: Number(row.uncollectedPlansKopecks),
			unclosedAdvancesKopecks: Number(row.unclosedAdvancesKopecks),
			unbilledConsumablesDeltaKopecks: Number(row.unbilledConsumablesDeltaKopecks),
			phantomAppointmentsDeltaKopecks: Number(row.phantomAppointmentsDeltaKopecks),
			totalFrozenRevenueKopecks: Number(row.totalFrozenRevenueKopecks),
			topCases,
			dataCompletenessWarnings: warnings,
			anonymizedExportOnly: true,
			generatedAt: row.generatedAt.toISOString(),
		};
	};

	if (txOverride) {
		return run(txOverride);
	}
	return withTenantReadCtx(organizationId, run);
}

function escapePdfLiteral(text: string): string {
	const asciiSafe = text.replace(/[^\x20-\x7e]/g, "?");
	return asciiSafe.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function cyrillicToTranslitAscii(text: string): string {
	const map: Record<string, string> = {
		а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z",
		и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r",
		с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts", ч: "ch", ш: "sh", щ: "shch",
		ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
		А: "A", Б: "B", В: "V", Г: "G", Д: "D", Е: "E", Ё: "E", Ж: "Zh", З: "Z",
		И: "I", Й: "Y", К: "K", Л: "L", М: "M", Н: "N", О: "O", П: "P", Р: "R",
		С: "S", Т: "T", У: "U", Ф: "F", Х: "Kh", Ц: "Ts", Ч: "Ch", Ш: "Sh", Щ: "Shch",
		Ъ: "", Ы: "Y", Ь: "", Э: "E", Ю: "Yu", Я: "Ya", "₽": "RUB", "—": "-", "«": "\"", "»": "\"",
		"\u00a0": " ", "\u202f": " ",
	};
	return Array.from(text)
		.map((ch) => map[ch] ?? ch)
		.join("");
}

/**
 * Pure Node deterministic %PDF-1.4 Trojan Revenue Audit builder (off-TX, zero Chromium/OOM).
 */
export function buildTrojanRevenueAuditPdfBuffer(report: TrojanRevenueAuditReport): Buffer {
	const rubText = (kopecks: number): string =>
		cyrillicToTranslitAscii(formatKopecksToRub(kopecks));

	const lines: string[] = [
		"DENTE CRM - Migration Frozen Revenue Audit (152-FZ Anonymized)",
		`Report ID: ${report.reportId}`,
		`Bundle ID: ${report.bundleId}`,
		`Generated: ${report.generatedAt}`,
		"----------------------------------------------------------------",
		`Total Frozen Revenue: ${rubText(report.totalFrozenRevenueKopecks)} (${report.totalFrozenRevenueKopecks} kop)`,
		`1. Orphan Completed Work: ${rubText(report.orphanCompletedWorkKopecks)}`,
		`2. Uncollected Treatment Plans: ${rubText(report.uncollectedPlansKopecks)}`,
		`3. Unclosed Advances: ${rubText(report.unclosedAdvancesKopecks)}`,
		`4. Unbilled Consumables Delta: ${rubText(report.unbilledConsumablesDeltaKopecks)}`,
		`5. Phantom Appointments Gap: ${rubText(report.phantomAppointmentsDeltaKopecks)}`,
		"----------------------------------------------------------------",
		"Top Evidence Cases (152-FZ Masked):",
	];

	for (const c of report.topCases) {
		lines.push(
			`- [${c.category}] ${cyrillicToTranslitAscii(c.patientIdMasked)}: ${rubText(c.amountKopecks)} (${cyrillicToTranslitAscii(c.summary)})`,
		);
	}

	if (report.dataCompletenessWarnings.length > 0) {
		lines.push("----------------------------------------------------------------");
		lines.push("Data Completeness Warnings:");
		for (const w of report.dataCompletenessWarnings) {
			lines.push(`* ${cyrillicToTranslitAscii(w)}`);
		}
	}

	const streamOps: string[] = ["BT", "/F1 10 Tf", "40 800 Td", "14 TL"];
	for (const line of lines.slice(0, 48)) {
		streamOps.push(`(${escapePdfLiteral(line)}) Tj T*`);
	}
	streamOps.push("ET");
	const contentStream = streamOps.join("\n");

	const objects: string[] = [
		"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
		"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
		"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n",
		"4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
		`5 0 obj\n<< /Length ${Buffer.byteLength(contentStream, "utf8")} >>\nstream\n${contentStream}\nendstream\nendobj\n`,
	];

	let pdf = "%PDF-1.4\n";
	const offsets: number[] = [0];
	for (const obj of objects) {
		offsets.push(Buffer.byteLength(pdf, "utf8"));
		pdf += obj;
	}
	const xrefPos = Buffer.byteLength(pdf, "utf8");
	pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
	for (let i = 1; i < offsets.length; i += 1) {
		pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
	}
	pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
	return Buffer.from(pdf, "utf8");
}
