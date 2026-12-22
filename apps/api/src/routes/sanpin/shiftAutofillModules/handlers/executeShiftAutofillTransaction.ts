import crypto from "node:crypto";
import { getClinicDayBoundsUtc } from "@dental/shared/time/clinicTime";
import {
	SanPiNRegulatoryEngine,
	resolveValidIanaTimeZone,
	wallClockToUtcInTimeZone,
} from "@dental/shared";
import { and, eq, gte, lt, sql } from "drizzle-orm";
import type { TenantDb } from "../../../../db/rls.js";
import {
	preSterilizationCleaningLogs,
	sterilizationLogs,
} from "../../../../db/schema.js";
import { clinicTimeZone } from "../../../../services/reports/managerReports/timezone.js";
import { evaluateAutoclaveCycle } from "../../sterilizationModules/sterilizationCycleEngine.js";
import {
	getShiftPsoBatches,
	getShiftSterilizationRecords,
	normalizePackagingType,
} from "../shiftAutofillCalculators.js";
import type { AutofillMonthInput, AutofillShiftInput } from "../shiftAutofillSchemas.js";
import { executeShiftBactericidalAndClimateLogs } from "./executeShiftSecondaryLogs.js";

export type DatabaseTransaction = TenantDb;

function readProp(obj: unknown, key: string): unknown {
	return typeof obj === "object" && obj !== null ? Reflect.get(obj, key) : undefined;
}

function readNonEmptyString(obj: unknown, key: string): string | undefined {
	const value = readProp(obj, key);
	return typeof value === "string" && value.length > 0 ? value : undefined;
}

function readStringOrFallback(obj: unknown, key: string, fallback: string): string {
	const value = readProp(obj, key);
	return typeof value === "string" ? value : fallback;
}

export interface ShiftAutofillParams {
	organizationId: string;
	body: AutofillShiftInput;
	operatorId: string | null;
	todayStr: string;
}

export interface MonthAutofillParams {
	organizationId: string;
	body: AutofillMonthInput;
	operatorId: string | null;
}

export async function executeShiftAutofillTransaction(
	tx: DatabaseTransaction,
	params: ShiftAutofillParams,
): Promise<{
	insertedPso: (typeof preSterilizationCleaningLogs.$inferSelect)[];
	insertedSteril: Array<(typeof sterilizationLogs.$inferSelect) & { packagedItemsCount: number }>;
}> {
	const { organizationId, body, operatorId, todayStr } = params;
	const tz = resolveValidIanaTimeZone(await clinicTimeZone(organizationId, tx));

	// Поддержка пакетного массива смен batchDays (ретроспективное сохранение смен)
	if (Array.isArray(body.batchDays) && body.batchDays.length > 0) {
		const workingDays = body.batchDays.filter(
			(d) => readProp(d, "isWorkingDay") !== false,
		);
		const daysToProcess = workingDays.length > 0 ? workingDays : body.batchDays;

		const psoValues: Array<typeof preSterilizationCleaningLogs.$inferInsert> = [];
		const sterilValues: Array<typeof sterilizationLogs.$inferInsert> = [];
		for (const d of daysToProcess) {
			const dayDateStr = readStringOrFallback(d, "date", todayStr);
			await tx.execute(
				sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${organizationId}:sanpin_autofill:${dayDateStr}`}, 0))`,
			);
			const bounds = getClinicDayBoundsUtc(dayDateStr, tz);
			const [existingPsoDay] = await tx
				.select({ id: preSterilizationCleaningLogs.id })
				.from(preSterilizationCleaningLogs)
				.where(
					and(
						eq(preSterilizationCleaningLogs.organizationId, organizationId),
						gte(preSterilizationCleaningLogs.timestamp, bounds.startUtc),
						lt(preSterilizationCleaningLogs.timestamp, bounds.endUtc),
					),
				)
				.limit(1);
			if (!existingPsoDay) {
				const dayTimestamp =
					wallClockToUtcInTimeZone(dayDateStr, 10, 0, tz) ?? bounds.startUtc;
				const batchCountRaw = Number(readProp(d, "traysProcessedCount") ?? readProp(d, "psoBatchCount") ?? 100);
				const batchCount = Number.isFinite(batchCountRaw) && batchCountRaw > 0 ? batchCountRaw : 100;
				const sampleCountRaw = Number(readProp(d, "psoSampleCount") ?? 3);
				const sampleCount = Number.isFinite(sampleCountRaw) && sampleCountRaw >= 0 ? sampleCountRaw : 3;
				const isAzoNeg = readProp(d, "isAzopyramNegative") !== false;
				const isPhenolNeg = readProp(d, "isPhenolphthaleinNegative") !== false;
				const psoEval = SanPiNRegulatoryEngine.evaluatePsoSampling(
					batchCount,
					sampleCount,
					isAzoNeg,
					isPhenolNeg,
				);
				const approved = readProp(d, "isPsoApproved") !== false && psoEval.isBatchApproved;
				psoValues.push({
					organizationId,
					testType: "both" as const,
					batchItemCount: batchCount,
					testedSampleCount: sampleCount,
					isAzopyramNegative: isAzoNeg,
					isPhenolphthaleinNegative: isPhenolNeg,
					isBatchApproved: approved,
					rejectionReason: approved ? null : (psoEval.rejectionReason ?? "Партия не допущена по результатам контроля предстерилизационной очистки"),
					detergentBrand: readNonEmptyString(d, "psoDetergent") ?? "Биолот 0.5%",
					operatorId,
					notes:
						readNonEmptyString(d, "notes") ??
						(approved
							? `Ретроспективная смена (${dayDateStr}): клиническая норма`
							: `Ретроспективная смена (${dayDateStr}): отклонение предстерилизационной очистки`),
					timestamp: dayTimestamp,
				});
			}

			const [existingSterilDay] = await tx
				.select({ id: sterilizationLogs.id })
				.from(sterilizationLogs)
				.where(
					and(
						eq(sterilizationLogs.organizationId, organizationId),
						gte(sterilizationLogs.timestamp, bounds.startUtc),
						lt(sterilizationLogs.timestamp, bounds.endUtc),
					),
				)
				.limit(1);
			if (!existingSterilDay) {
				const dayTimestamp =
					wallClockToUtcInTimeZone(dayDateStr, 12, 0, tz) ?? bounds.startUtc;
				const cyclesCountRaw = Number(readProp(d, "autoclaveCyclesCount") ?? 1);
				const cyclesCount = Number.isFinite(cyclesCountRaw) ? Math.max(1, cyclesCountRaw) : 1;
				const tempRaw = Number(readProp(d, "autoclaveTemperature") ?? 134);
				const pressRaw = Number(readProp(d, "autoclavePressure") ?? 2.15);
				const durRaw = Number(readProp(d, "autoclaveDuration") ?? 5);
				const passedInd = readProp(d, "points5Passed") !== false && readProp(d, "chemicalIndicator5Verified") !== false;
				const bioResult = readProp(d, "biologicalTestResult");
				const evalCycle = evaluateAutoclaveCycle({
					temperatureCelsius: Number.isFinite(tempRaw) ? tempRaw : 0,
					pressureBar: Number.isFinite(pressRaw) ? pressRaw : null,
					durationMin: Number.isFinite(durRaw) ? durRaw : 0,
					passedIndicator: passedInd,
					...(typeof bioResult === "string" ? { biologicalTestResult: bioResult } : {}),
				});
				for (let c = 1; c <= cyclesCount; c++) {
					sterilValues.push({
						organizationId,
						deviceName: String(readProp(d, "sterilizerModelName") || body.autoclaveId || "Автоклав Euronda E9 Next (Класс B)"),
						autoclaveId: String(body.autoclaveId || "АК-01"),
						cycleNumber: c,
						itemsDescription: String(
							readProp(d, "autoclaveRegimeTitle") || "Стоматологический инструментарий смены",
						),
						packagingType: normalizePackagingType(
							readStringOrFallback(d, "packagingType", "kraft_bag_combined"),
						),
						temperatureCelsius: Number.isFinite(tempRaw) ? String(tempRaw) : "0",
						pressureBar: Number.isFinite(pressRaw) ? String(pressRaw) : null,
						durationMin: Number.isFinite(durRaw) ? durRaw : 0,
						indicatorType: "class5_integrating",
						cycleMode: "B",
						passedIndicator: passedInd,
						status: evalCycle.status,
						barcode: `DNT-STER-${dayDateStr.replace(/-/g, "")}-${c}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`,
						operatorId,
						timestamp: dayTimestamp,
					});
				}
			}
		}

		const psoRows = psoValues.length > 0 ? await tx.insert(preSterilizationCleaningLogs).values(psoValues).returning() : [];
		const sterilRows = sterilValues.length > 0 ? await tx.insert(sterilizationLogs).values(sterilValues).returning() : [];

		const sterilWithCounts = sterilRows.map((row) =>
			Object.assign(row, { packagedItemsCount: Math.max(1, Number(body.packagedItemsCount || 1)) }),
		);

		for (const d of daysToProcess) {
			const dayDateStr = readStringOrFallback(d, "date", todayStr);
			await executeShiftBactericidalAndClimateLogs(tx, organizationId, dayDateStr, operatorId);
		}

		return { insertedPso: psoRows, insertedSteril: sterilWithCounts };
	}

	// Одиночная смена: дедупликация по (organizationId, todayStr)
	await tx.execute(
		sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${organizationId}:sanpin_autofill:${todayStr}`}, 0))`,
	);
	const todayBounds = getClinicDayBoundsUtc(todayStr, tz);

	// 1. Пробы контроля предстерилизационной очистки
	const psoBatches = getShiftPsoBatches(body.psoRecords);
	const rawAutoclaveCycles = body.autoclaveCycles ?? body.autoclaveCycle ?? body.form257 ?? body.sterilizationRecords;
	const autoclaveCycles = getShiftSterilizationRecords(body.sterilizationRecords, rawAutoclaveCycles);

	const [existingPsoToday] = await tx
		.select({ id: preSterilizationCleaningLogs.id })
		.from(preSterilizationCleaningLogs)
		.where(
			and(
				eq(preSterilizationCleaningLogs.organizationId, organizationId),
				gte(preSterilizationCleaningLogs.timestamp, todayBounds.startUtc),
				lt(preSterilizationCleaningLogs.timestamp, todayBounds.endUtc),
			),
		)
		.limit(1);

	const psoRows =
		existingPsoToday && !body.forceOverwrite
			? []
			: await tx
					.insert(preSterilizationCleaningLogs)
					.values(
						psoBatches.map((p) => {
							const batchCount = Number(p.batchItemCount) > 0 ? Number(p.batchItemCount) : 100;
							const sampleCount = Number(p.testedSampleCount) >= 0 && Number.isFinite(Number(p.testedSampleCount))
								? Number(p.testedSampleCount)
								: 3;
							const isAzoNeg = readProp(p, "isAzopyramNegative") !== false;
							const isPhenolNeg = readProp(p, "isPhenolphthaleinNegative") !== false;
							const psoEval = SanPiNRegulatoryEngine.evaluatePsoSampling(
								batchCount,
								sampleCount,
								isAzoNeg,
								isPhenolNeg,
							);
							const notesText = readNonEmptyString(p, "notes") ?? (psoEval.isBatchApproved ? "Автопилот смены: клиническая норма" : "Автопилот смены: отклонение предстерилизационной очистки");
							return {
								organizationId,
								testType: "both" as const,
								batchItemCount: batchCount,
								testedSampleCount: sampleCount,
								isAzopyramNegative: isAzoNeg,
								isPhenolphthaleinNegative: isPhenolNeg,
								isBatchApproved: psoEval.isBatchApproved,
								rejectionReason: psoEval.rejectionReason,
								detergentBrand: readNonEmptyString(p, "detergentBrand") ?? "Биолот 0.5%",
								operatorId,
								notes: p.instrumentName
									? `${p.instrumentName} | ${notesText}`
									: readNonEmptyString(p, "notes") ?? "Стоматологический инструментарий | Автопилот смены: клиническая норма",
								timestamp: wallClockToUtcInTimeZone(todayStr, 10, 0, tz) ?? todayBounds.startUtc,
							};
						}),
					)
					.returning();

	// 2. Журнал автоклавирования
	const [existingSterilToday] = await tx
		.select({ id: sterilizationLogs.id })
		.from(sterilizationLogs)
		.where(
			and(
				eq(sterilizationLogs.organizationId, organizationId),
				gte(sterilizationLogs.timestamp, todayBounds.startUtc),
				lt(sterilizationLogs.timestamp, todayBounds.endUtc),
			),
		)
		.limit(1);

	const sterilRows =
		existingSterilToday && !body.forceOverwrite
			? []
			: await tx
					.insert(sterilizationLogs)
					.values(
						autoclaveCycles.map((f, idx: number) => {
							const tempRaw = Number(f.actualTemperatureCelsius ?? readProp(f, "temperatureCelsius") ?? readProp(f, "temperatureC") ?? 134);
							const pressRaw = Number(f.actualPressureBar ?? f.pressureBar ?? 2.15);
							const durRaw = Number(f.actualExposureMinutes ?? readProp(f, "durationMin") ?? f.exposureMinutes ?? 5);
							const passedInd =
								readProp(f, "chemicalIndicator5Verified") !== false &&
								readProp(f, "chemicalIndicatorControlPassed") !== false &&
								readProp(f, "passedIndicator") !== false;
							const bioResult = readProp(f, "biologicalTestResult");
							const evalCycle = evaluateAutoclaveCycle({
								temperatureCelsius: Number.isFinite(tempRaw) ? tempRaw : 0,
								pressureBar: Number.isFinite(pressRaw) ? pressRaw : null,
								durationMin: Number.isFinite(durRaw) ? durRaw : 0,
								passedIndicator: passedInd,
								...(typeof bioResult === "string" ? { biologicalTestResult: bioResult } : {}),
							});
							return {
								organizationId,
								deviceName: String(f.sterilizerBrandModel || "Автоклав Euronda E9 Next (Класс B)"),
								autoclaveId: String(f.sterilizerId || body.autoclaveId || "АК-01"),
								cycleNumber: Number(f.cycleNumber) || idx + 1,
								itemsDescription: String(
									f.itemsDescriptionRu || f.itemsDescription || f.sterilizedPacksSummary || "Стоматологический инструментарий смены",
								),
								packagingType: normalizePackagingType(typeof f.packagingType === "string" ? f.packagingType : undefined),
								temperatureCelsius: Number.isFinite(tempRaw) ? String(tempRaw) : "0",
								pressureBar: Number.isFinite(pressRaw) ? String(pressRaw) : null,
								durationMin: Number.isFinite(durRaw) ? durRaw : 0,
								indicatorType: "class5_integrating",
								cycleMode: "B",
								passedIndicator: passedInd,
								status: evalCycle.status,
								barcode: `DNT-STER-${todayStr.replace(/-/g, "")}-${idx + 1}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`,
								operatorId,
								timestamp: wallClockToUtcInTimeZone(todayStr, 12, 0, tz) ?? todayBounds.startUtc,
							};
						}),
					)
					.returning();

	const sterilWithCounts = sterilRows.map((row, idx) => {
		const f = autoclaveCycles[idx];
		const packCount = Number(
			f?.packagedItemsCount ?? f?.count ?? body.packagedItemsCount ?? 1,
		);
		return Object.assign(row, { packagedItemsCount: Number.isFinite(packCount) && packCount > 0 ? packCount : 1 });
	});

	// 3. Бактерицидная обработка, климат и отходы
	await executeShiftBactericidalAndClimateLogs(tx, organizationId, todayStr, operatorId);

	return { insertedPso: psoRows, insertedSteril: sterilWithCounts };
}
