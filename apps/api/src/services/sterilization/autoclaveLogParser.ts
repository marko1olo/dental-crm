/**
 * autoclaveLogParser.ts — Idempotent Batch Import for Melag / W&H Lisa / Euronda Autoclave Logs (H5 / GAP-05)
 */

import crypto from "node:crypto";
import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicWallClockParts,
	resolveValidIanaTimeZone,
	type AutoclaveImportRequest,
	type AutoclaveImportResult,
	type AutoclaveVendor,
	type ParsedAutoclaveCycleSummary,
} from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import { type TenantDb, withTenantWriteCtx } from "../../db/rls.js";
import * as schema from "../../db/schema.js";

const MAX_AUTOCLAVE_LOG_BYTES = 12 * 1024 * 1024;

function isValidCalendarDateTime(
	year: number,
	month: number,
	day: number,
	hour: number,
	minute: number,
	second: number,
): boolean {
	if (
		month < 1 ||
		month > 12 ||
		day < 1 ||
		day > 31 ||
		hour < 0 ||
		hour > 23 ||
		minute < 0 ||
		minute > 59 ||
		second < 0 ||
		second > 59
	) {
		return false;
	}
	const probe = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
	return (
		probe.getUTCFullYear() === year &&
		probe.getUTCMonth() === month - 1 &&
		probe.getUTCDate() === day
	);
}

function zonedLocalDateTimeToUtc(
	year: number,
	month: number,
	day: number,
	hour: number,
	minute: number,
	second: number,
	ianaTz: string,
): Date {
	const targetUtcMs = Date.UTC(year, month - 1, day, hour, minute, second, 0);
	let candidateMs = targetUtcMs;
	for (let iter = 0; iter < 4; iter += 1) {
		const wall = getClinicWallClockParts(new Date(candidateMs), ianaTz);
		const wallAsUtcMs = Date.UTC(
			wall.year,
			wall.month - 1,
			wall.day,
			wall.hour,
			wall.minute,
			wall.second,
			0,
		);
		const diffMs = wallAsUtcMs - targetUtcMs;
		if (diffMs === 0) break;
		candidateMs -= diffMs;
	}
	return new Date(candidateMs);
}

function detectAutoclaveVendor(
	rawText: string,
	fileName: string,
	explicitVendor?: AutoclaveVendor,
): AutoclaveVendor {
	if (explicitVendor) return explicitVendor;
	const lower = `${fileName}\n${rawText.slice(0, 1024)}`.toLowerCase();
	if (lower.includes("melag") || lower.includes("vacuklav") || fileName.toLowerCase().endsWith(".pro")) {
		return "melag";
	}
	if (lower.includes("w&h") || lower.includes("lisa") || lower.includes("wh_lisa")) {
		return "wh_lisa";
	}
	if (lower.includes("euronda") || lower.includes("e9") || lower.includes("e10")) {
		return "euronda";
	}
	return "generic";
}

function extractSerialNumber(rawText: string): string {
	const m = rawText.match(/(?:Serial(?:\s*No\.?|Number)?|S\/N|SN|Серийный\s*№?)\s*[:=;\s]+([A-Za-z0-9_-]{4,40})/i);
	return m?.[1]?.trim() ?? "";
}

function parseNumericField(raw: string | undefined, fallback: number): number {
	if (!raw) return fallback;
	const normalized = raw.replace(",", ".").replace(/[^\d.-]/g, "");
	const n = Number.parseFloat(normalized);
	return Number.isFinite(n) ? n : fallback;
}

function parseIsoOrRussianDate(raw: string | undefined, timeZone: string): string {
	if (!raw) return new Date().toISOString();
	const trimmed = raw.trim();
	const ru = trimmed.match(/^(\d{2})\.(\d{2})\.(\d{4})(?:[\sT]+(\d{2}):(\d{2})(?::(\d{2}))?)?$/);
	if (ru) {
		const dd = Number(ru[1]);
		const mm = Number(ru[2]);
		const yyyy = Number(ru[3]);
		const hh = ru[4] !== undefined ? Number(ru[4]) : 12;
		const min = ru[5] !== undefined ? Number(ru[5]) : 0;
		const sec = ru[6] !== undefined ? Number(ru[6]) : 0;
		if (isValidCalendarDateTime(yyyy, mm, dd, hh, min, sec)) {
			return zonedLocalDateTimeToUtc(yyyy, mm, dd, hh, min, sec, timeZone).toISOString();
		}
		return new Date().toISOString();
	}
	const localIso = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})(?:[\sT]+(\d{2}):(\d{2})(?::(\d{2}))?)?$/);
	if (localIso) {
		const yyyy = Number(localIso[1]);
		const mm = Number(localIso[2]);
		const dd = Number(localIso[3]);
		const hh = localIso[4] !== undefined ? Number(localIso[4]) : 12;
		const min = localIso[5] !== undefined ? Number(localIso[5]) : 0;
		const sec = localIso[6] !== undefined ? Number(localIso[6]) : 0;
		if (isValidCalendarDateTime(yyyy, mm, dd, hh, min, sec)) {
			return zonedLocalDateTimeToUtc(yyyy, mm, dd, hh, min, sec, timeZone).toISOString();
		}
		return new Date().toISOString();
	}
	const ts = Date.parse(trimmed);
	return Number.isNaN(ts) ? new Date().toISOString() : new Date(ts).toISOString();
}

export function parseAutoclaveLogContent(params: {
	readonly rawText: string;
	readonly fileName: string;
	readonly vendor?: AutoclaveVendor | undefined;
	readonly timeZone?: string | undefined;
}): {
	readonly vendor: AutoclaveVendor;
	readonly autoclaveSerial: string;
	readonly cycles: ParsedAutoclaveCycleSummary[];
} {
	const timeZone = resolveValidIanaTimeZone(params.timeZone, DEFAULT_CLINIC_TIMEZONE);
	const vendor = detectAutoclaveVendor(
		params.rawText,
		params.fileName,
		params.vendor,
	);
	const autoclaveSerial = extractSerialNumber(params.rawText);
	const lines = params.rawText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
	const cycles: ParsedAutoclaveCycleSummary[] = [];

	// Block/line parser supporting Melag .pro key=value blocks, W&H Lisa CSV, and Euronda logs
	if (vendor === "wh_lisa" || lines.some((l) => l.includes(";") && /\d+[.,]\d/.test(l))) {
		for (const line of lines) {
			if (/^(cycle|date|program|номер|дата)/i.test(line)) continue;
			const cols = line.split(";").map((c) => c.trim());
			if (cols.length < 4) continue;
			const cycleNum = Number.parseInt(cols[0]?.replace(/\D/g, "") || "", 10);
			if (!Number.isFinite(cycleNum) || cycleNum <= 0) continue;
			const programName = cols[1] || "Universal 134";
			const tempC = parseNumericField(cols[2], 134);
			const pressureBar = parseNumericField(cols[3], 2.1);
			const holdingMin = parseNumericField(cols[4], 5);
			const startedAt = parseIsoOrRussianDate(cols[5], timeZone);
			const statusRaw = (cols[6] || "OK").toLowerCase();
			const failed =
				statusRaw.includes("fail") ||
				statusRaw.includes("err") ||
				statusRaw.includes("брак");
			const isTest = /bowie|dick|helix|vacuum/i.test(programName);
			cycles.push({
				cycleNumber: cycleNum,
				programName,
				temperatureC: tempC,
				pressureBar,
				holdingMinutes: holdingMin,
				startedAt,
				result: failed ? "failed" : "passed",
				isBowieDickOrHelixTest: isTest,
			});
		}
	}

	if (cycles.length === 0) {
		// Key-Value / Melag .pro / Euronda multi-line or single-cycle record parser
		let cycleNumber = 0;
		let programName = "Universal-B 134";
		let temperatureC = 134;
		let pressureBar = 2.1;
		let holdingMinutes = 5;
		let startedAt = new Date().toISOString();
		let failed = false;

		const flushBlock = () => {
			if (cycleNumber > 0) {
				cycles.push({
					cycleNumber,
					programName,
					temperatureC,
					pressureBar,
					holdingMinutes,
					startedAt,
					result: failed ? "failed" : "passed",
					isBowieDickOrHelixTest: /bowie|dick|helix|vacuum/i.test(programName),
				});
			}
		};

		for (const line of lines) {
			const kv = line.match(/^([A-Za-zА-Яа-я0-9_.\s/-]{2,32})\s*[:=]\s*(.+)$/);
			if (!kv) continue;
			const key = (kv[1] ?? "").trim().toLowerCase();
			const val = (kv[2] ?? "").trim();
			if (/^(cycle|batch|заряд|цикл)/.test(key)) {
				const num = Number.parseInt(val.replace(/\D/g, ""), 10);
				if (Number.isFinite(num) && num > 0) {
					if (cycleNumber > 0 && num !== cycleNumber) {
						flushBlock();
						failed = false;
						startedAt = new Date().toISOString();
					}
					cycleNumber = num;
				}
			} else if (/^(program|программа|mode)/.test(key)) {
				programName = val.slice(0, 80);
			} else if (/^(temp|температура)/.test(key)) {
				temperatureC = parseNumericField(val, 134);
			} else if (/^(press|давление)/.test(key)) {
				pressureBar = parseNumericField(val, 2.1);
			} else if (/^(hold|steril.*time|экспозиция|time)/.test(key)) {
				holdingMinutes = parseNumericField(val, 5);
			} else if (/^(date|start|время|дата)/.test(key)) {
				startedAt = parseIsoOrRussianDate(val, timeZone);
			} else if (/^(result|status|результат|итог)/.test(key)) {
				const lower = val.toLowerCase();
				failed =
					lower.includes("fail") ||
					lower.includes("error") ||
					lower.includes("abort") ||
					lower.includes("брак");
			}
		}

		if (cycleNumber > 0) {
			flushBlock();
		} else if (lines.length > 0) {
			cycles.push({
				cycleNumber: 1,
				programName,
				temperatureC,
				pressureBar,
				holdingMinutes,
				startedAt,
				result: /fail|error|abort|брак/i.test(params.rawText) ? "failed" : "passed",
				isBowieDickOrHelixTest: /bowie|dick|helix|vacuum/i.test(params.rawText),
			});
		}
	}

	return { vendor, autoclaveSerial, cycles };
}

export async function importAutoclaveLogBatch(
	organizationId: string,
	input: AutoclaveImportRequest,
	existingTx?: TenantDb,
): Promise<AutoclaveImportResult> {
	const rawBuf = Buffer.from(input.contentBase64, "base64");
	if (rawBuf.length === 0) {
		throw new Error("Файл лога автоклава пуст.");
	}
	if (rawBuf.length > MAX_AUTOCLAVE_LOG_BYTES) {
		throw new Error("Размер файла лога автоклава превышает допустимый лимит (12 МБ).");
	}
	const sha256 = crypto.createHash("sha256").update(rawBuf).digest("hex");
	const rawText = rawBuf.toString("utf8");

	const runInTx = async (tx: TenantDb): Promise<AutoclaveImportResult> => {
		// Сериализуем конкурентный импорт одинакового файла внутри тенанта против TOCTOU 23505
		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtext(concat_ws(':', ${organizationId}::text, 'autoclave_import', ${sha256}::text)))`,
		);

		const [clinicRow] = await tx
			.select({ timezone: schema.clinics.timezone })
			.from(schema.clinics)
			.where(eq(schema.clinics.organizationId, organizationId))
			.limit(1);
		const clinicTz = resolveValidIanaTimeZone(clinicRow?.timezone, DEFAULT_CLINIC_TIMEZONE);
		const parsed = parseAutoclaveLogContent({
			rawText,
			fileName: input.sourceFileName,
			vendor: input.vendor,
			timeZone: clinicTz,
		});
		if (parsed.cycles.length === 0) {
			throw new Error("В файле лога автоклава не распознано ни одного цикла стерилизации.");
		}

		const [existingBatch] = await tx
			.select()
			.from(schema.autoclaveImportBatches)
			.where(
				and(
					eq(schema.autoclaveImportBatches.organizationId, organizationId),
					eq(schema.autoclaveImportBatches.sourceFileSha256, sha256),
				),
			)
			.limit(1);

		if (existingBatch) {
			return {
				batchId: existingBatch.id,
				vendor: detectAutoclaveVendor(rawText, existingBatch.sourceFileName, parsed.vendor),
				autoclaveSerial: existingBatch.autoclaveSerial,
				sourceFileSha256: existingBatch.sourceFileSha256,
				deduplicated: true,
				importedCyclesCount: existingBatch.importedCyclesCount,
				importedTestsCount: existingBatch.importedTestsCount,
				labelsPrintedCount: existingBatch.labelsPrintedCount,
				cycles: parsed.cycles,
			};
		}

		const autoclaveId =
			parsed.autoclaveSerial || input.sterilizerEquipmentId || parsed.vendor.toUpperCase();
		const dailyTestRows: Array<typeof schema.autoclaveDailyTests.$inferInsert> = [];
		const sterilizationLogRows: Array<typeof schema.sterilizationLogs.$inferInsert> = [];
		const deviceName =
			parsed.vendor === "melag"
				? "Melag Vacuklav"
				: parsed.vendor === "wh_lisa"
					? "W&H Lisa"
					: parsed.vendor === "euronda"
						? "Euronda E10"
						: "Автоклав";

		for (const cycle of parsed.cycles) {
			const parsedTs = new Date(cycle.startedAt);
			const cycleTimestamp = Number.isNaN(parsedTs.getTime()) ? new Date() : parsedTs;
			if (cycle.isBowieDickOrHelixTest) {
				dailyTestRows.push({
					organizationId,
					autoclaveId,
					testType: /vacuum/i.test(cycle.programName)
						? "vacuum_leak"
						: /helix/i.test(cycle.programName)
							? "helix_pcd"
							: "bowie_dick",
					cycleTemperatureCelsius: cycle.temperatureC.toFixed(2),
					cyclePressureBar: cycle.pressureBar.toFixed(2),
					colorChangeVerified: cycle.result === "passed",
					testResult: cycle.result,
					notes: `Автоимпорт ${parsed.vendor} (${input.sourceFileName})`,
					timestamp: cycleTimestamp,
				});
			} else {
				const barcode = `AC-${parsed.vendor.toUpperCase()}-${cycle.cycleNumber}-${sha256.slice(0, 6).toUpperCase()}`;
				const normalizedCycleMode =
					/\bS\b|class\s*s/i.test(cycle.programName)
						? "S"
						: /\bN\b|class\s*n/i.test(cycle.programName)
							? "N"
							: "B";
				sterilizationLogRows.push({
					organizationId,
					deviceName,
					autoclaveId,
					cycleNumber: cycle.cycleNumber,
					temperatureCelsius: cycle.temperatureC.toFixed(1),
					pressureBar: cycle.pressureBar.toFixed(2),
					itemsDescription: `Цикл ${cycle.cycleNumber}: ${cycle.programName}`,
					barcode,
					status: cycle.result,
					passedIndicator: cycle.result === "passed",
					cycleMode: normalizedCycleMode,
					durationMin: Math.max(1, Math.round(cycle.holdingMinutes)),
					timestamp: cycleTimestamp,
				});
			}
		}

		if (dailyTestRows.length > 0) {
			await tx.insert(schema.autoclaveDailyTests).values(dailyTestRows);
		}
		if (sterilizationLogRows.length > 0) {
			await tx.insert(schema.sterilizationLogs).values(sterilizationLogRows);
		}
		const importedCyclesCount = sterilizationLogRows.length;
		const importedTestsCount = dailyTestRows.length;

		const [batchRow] = await tx
			.insert(schema.autoclaveImportBatches)
			.values({
				organizationId,
				workstationId: input.workstationId ?? null,
				vendor: parsed.vendor,
				autoclaveSerial: parsed.autoclaveSerial,
				sourceFileName: input.sourceFileName,
				sourceFileSha256: sha256,
				importedCyclesCount,
				importedTestsCount,
				labelsPrintedCount: 0,
			})
			.returning();

		if (!batchRow) {
			throw new Error("Не удалось сохранить пакет автоимпорта автоклава");
		}

		return {
			batchId: batchRow.id,
			vendor: parsed.vendor,
			autoclaveSerial: parsed.autoclaveSerial,
			sourceFileSha256: sha256,
			deduplicated: false,
			importedCyclesCount,
			importedTestsCount,
			labelsPrintedCount: 0,
			cycles: parsed.cycles,
		};
	};

	return existingTx ? runInTx(existingTx) : withTenantWriteCtx(organizationId, runInTx);
}
