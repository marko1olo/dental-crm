import crypto from "node:crypto";
import { getClinicDayBoundsUtc } from "@dental/shared/time/clinicTime";
import {
	parseStrictFiniteNumber,
	resolveValidIanaTimeZone,
	wallClockToUtcInTimeZone,
} from "@dental/shared";
import { and, eq, gte, lt, sql } from "drizzle-orm";
import type { TenantDb } from "../../../../db/rls.js";
import {
	sterilizationLogs,
} from "../../../../db/schema.js";
import { clinicTimeZone } from "../../../../services/reports/managerReports/timezone.js";
import { evaluateAutoclaveCycle } from "../../sterilizationModules/sterilizationCycleEngine.js";
import {
	getShiftSterilizationRecords,
	normalizePackagingType,
} from "../shiftAutofillCalculators.js";
import type { AutofillMonthInput, AutofillShiftInput } from "../shiftAutofillSchemas.js";
import { chunkBatchRows } from "../../../../routes/treatmentPlan/handlers/mutations/treatmentPlanBatchUpdate.js";

function dateKeyInClinicTz(date: Date, tz: string): string {
	const parts = new Intl.DateTimeFormat("en-CA", {
		timeZone: tz,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).formatToParts(date);
	const y = parts.find((p) => p.type === "year")?.value ?? "1970";
	const m = parts.find((p) => p.type === "month")?.value ?? "01";
	const d = parts.find((p) => p.type === "day")?.value ?? "01";
	return `${y}-${m}-${d}`;
}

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
	insertedSteril: Array<(typeof sterilizationLogs.$inferSelect) & { packagedItemsCount: number }>;
	insertedDates: string[];
	skippedDates: string[];
}> {
	const { organizationId, body, operatorId, todayStr } = params;
	const tz = resolveValidIanaTimeZone(await clinicTimeZone(organizationId, tx));

	// Поддержка пакетного массива смен batchDays (ретроспективное сохранение смен: 11N -> ~10 SQL round-trips!)
	if (Array.isArray(body.batchDays) && body.batchDays.length > 0) {
		const workingDays = body.batchDays.filter(
			(d) => readProp(d, "isWorkingDay") !== false,
		);
		const daysToProcess = workingDays.length > 0 ? workingDays : body.batchDays;

		const dayEntries = daysToProcess.map((d) => {
			const dayDateStr = readStringOrFallback(d, "date", todayStr);
			return {
				raw: d,
				dayDateStr,
				bounds: getClinicDayBoundsUtc(dayDateStr, tz),
			};
		});

		const uniqueSortedDateKeys = Array.from(
			new Set(dayEntries.map((e) => e.dayDateStr)),
		).sort((a, b) => a.localeCompare(b));

		// Детерминированная пачечная блокировка дат в 1 SQL (вместо N advisory locks в цикле)
		if (uniqueSortedDateKeys.length > 0) {
			await tx.execute(
				sql`SELECT pg_advisory_xact_lock(hashtextextended(v.lock_key, 0)) FROM (VALUES ${sql.join(
					uniqueSortedDateKeys.map((k) => sql`(${`${organizationId}:sanpin_autofill:${k}`}::text)`),
					sql`, `,
				)}) AS v(lock_key) ORDER BY v.lock_key ASC`,
			);
		}

		// 1 range SELECT для sterilization
		let minStartUtc = dayEntries[0]?.bounds.startUtc;
		let maxEndUtc = dayEntries[0]?.bounds.endUtc;
		for (const e of dayEntries) {
			if (!minStartUtc || e.bounds.startUtc < minStartUtc) minStartUtc = e.bounds.startUtc;
			if (!maxEndUtc || e.bounds.endUtc > maxEndUtc) maxEndUtc = e.bounds.endUtc;
		}

		const existingSterilDates = new Set<string>();
		if (minStartUtc && maxEndUtc) {
			const existingSterilRows = await tx
				.select({ timestamp: sterilizationLogs.timestamp })
				.from(sterilizationLogs)
				.where(
					and(
						eq(sterilizationLogs.organizationId, organizationId),
						gte(sterilizationLogs.timestamp, minStartUtc),
						lt(sterilizationLogs.timestamp, maxEndUtc),
					),
				);
			for (const r of existingSterilRows) {
				if (r.timestamp) existingSterilDates.add(dateKeyInClinicTz(new Date(r.timestamp), tz));
			}
		}

		const sterilValues: Array<typeof sterilizationLogs.$inferInsert> = [];
		const insertedDates: string[] = [];
		const skippedDates: string[] = [];
		for (const { raw: d, dayDateStr, bounds } of dayEntries) {
			if (!existingSterilDates.has(dayDateStr)) {
				existingSterilDates.add(dayDateStr);
				insertedDates.push(dayDateStr);
				const dayTimestamp =
					wallClockToUtcInTimeZone(dayDateStr, 12, 0, tz) ?? bounds.startUtc;
				const cyclesCountRaw = Number(readProp(d, "autoclaveCyclesCount") ?? 1);
				const cyclesCount = Number.isFinite(cyclesCountRaw) ? Math.max(1, cyclesCountRaw) : 1;
				const tempRaw = parseStrictFiniteNumber(readProp(d, "autoclaveTemperature"));
				const pressRaw = parseStrictFiniteNumber(readProp(d, "autoclavePressure"));
				const durRaw = parseStrictFiniteNumber(readProp(d, "autoclaveDuration"));
				const rawPoints5 = readProp(d, "points5Passed");
				const rawChemInd = readProp(d, "chemicalIndicator5Verified");
				const hasExplicitIndicator = typeof rawPoints5 === "boolean" || typeof rawChemInd === "boolean";
				const passedInd = hasExplicitIndicator
					? rawPoints5 !== false && rawChemInd !== false
					: false;
				const bioResult = readProp(d, "biologicalTestResult");
				const hasMeasuredParams = tempRaw !== null && pressRaw !== null && durRaw !== null && hasExplicitIndicator;
				const cycleStatus: "draft" | "passed" | "failed" = hasMeasuredParams
					? evaluateAutoclaveCycle({
							temperatureCelsius: tempRaw,
							pressureBar: pressRaw,
							durationMin: durRaw,
							passedIndicator: passedInd,
							...(typeof bioResult === "string" ? { biologicalTestResult: bioResult } : {}),
						}).status
					: hasExplicitIndicator && !passedInd
						? "failed"
						: "draft";
				const rawPackaging = readProp(d, "packagingType");
				const explicitAutoclaveId = typeof body.autoclaveId === "string" && body.autoclaveId.trim() ? body.autoclaveId.trim() : null;
				for (let c = 1; c <= cyclesCount; c++) {
					const rawRegimeTitle = readProp(d, "autoclaveRegimeTitle");
					const trimmedItemsDesc = typeof rawRegimeTitle === "string" ? rawRegimeTitle.trim() : "";
					const rawModelName = readProp(d, "sterilizerModelName");
					const trimmedModelName = typeof rawModelName === "string" ? rawModelName.trim() : "";
					sterilValues.push({
						organizationId,
						deviceName: trimmedModelName || explicitAutoclaveId || "",
						autoclaveId: explicitAutoclaveId,
						cycleNumber: c,
						itemsDescription: trimmedItemsDesc || null,
						packagingType:
							typeof rawPackaging === "string" && rawPackaging.trim().length > 0
								? normalizePackagingType(rawPackaging)
								: null,
						temperatureCelsius: tempRaw !== null ? String(tempRaw) : null,
						pressureBar: pressRaw !== null ? String(pressRaw) : null,
						durationMin: durRaw !== null ? Math.round(durRaw) : null,
						indicatorType: "class5_integrating",
						cycleMode: "B",
						passedIndicator: passedInd,
						status: cycleStatus,
						barcode: `DNT-STER-${dayDateStr.replace(/-/g, "")}-${c}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`,
						operatorId,
						timestamp: dayTimestamp,
					});
				}
			} else if (!skippedDates.includes(dayDateStr)) {
				skippedDates.push(dayDateStr);
			}
		}

		const sterilRows: Array<typeof sterilizationLogs.$inferSelect> = [];
		for (const chunk of chunkBatchRows(sterilValues)) {
			const rows = await tx.insert(sterilizationLogs).values(chunk).returning();
			sterilRows.push(...rows);
		}

		const rawBatchPackCount = body.packagedItemsCount === undefined ? Number.NaN : Number(body.packagedItemsCount);
		const safeBatchPackCount =
			Number.isFinite(rawBatchPackCount) && rawBatchPackCount > 0 ? Math.floor(rawBatchPackCount) : 0;
		const sterilWithCounts = sterilRows.map((row) =>
			Object.assign(row, { packagedItemsCount: safeBatchPackCount }),
		);

		return { insertedSteril: sterilWithCounts, insertedDates, skippedDates };
	}

	// Одиночная смена: дедупликация по (organizationId, todayStr)
	await tx.execute(
		sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${organizationId}:sanpin_autofill:${todayStr}`}, 0))`,
	);
	const todayBounds = getClinicDayBoundsUtc(todayStr, tz);

	const rawAutoclaveCycles = body.autoclaveCycles ?? body.autoclaveCycle ?? body.form257 ?? body.sterilizationRecords;
	const autoclaveCycles = getShiftSterilizationRecords(body.sterilizationRecords, rawAutoclaveCycles);

	// Журнал автоклавирования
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
							const tempRaw = parseStrictFiniteNumber(f.actualTemperatureCelsius ?? readProp(f, "temperatureCelsius") ?? readProp(f, "temperatureC"));
							const pressRaw = parseStrictFiniteNumber(f.actualPressureBar ?? f.pressureBar);
							const durRaw = parseStrictFiniteNumber(f.actualExposureMinutes ?? readProp(f, "durationMin") ?? f.exposureMinutes);
							const rawInd5 = readProp(f, "chemicalIndicator5Verified");
							const rawIndCtrl = readProp(f, "chemicalIndicatorControlPassed");
							const rawPassedInd = readProp(f, "passedIndicator");
							const hasExplicitIndicator =
								typeof rawInd5 === "boolean" ||
								typeof rawIndCtrl === "boolean" ||
								typeof rawPassedInd === "boolean";
							const passedInd = hasExplicitIndicator
								? rawInd5 !== false && rawIndCtrl !== false && rawPassedInd !== false
								: false;
							const bioResult = readProp(f, "biologicalTestResult");
							const hasMeasuredParams = tempRaw !== null && pressRaw !== null && durRaw !== null && hasExplicitIndicator;
							const cycleStatus: "draft" | "passed" | "failed" = hasMeasuredParams
								? evaluateAutoclaveCycle({
										temperatureCelsius: tempRaw,
										pressureBar: pressRaw,
										durationMin: durRaw,
										passedIndicator: passedInd,
										...(typeof bioResult === "string" ? { biologicalTestResult: bioResult } : {}),
									}).status
								: hasExplicitIndicator && !passedInd
									? "failed"
									: "draft";
							const explicitAutoclaveId =
								typeof f.sterilizerId === "string" && f.sterilizerId.trim()
									? f.sterilizerId.trim()
									: typeof body.autoclaveId === "string" && body.autoclaveId.trim()
										? body.autoclaveId.trim()
										: null;
							const trimmedDeviceName =
								typeof f.sterilizerBrandModel === "string" ? f.sterilizerBrandModel.trim() : "";
							const rawItemsDesc = f.itemsDescriptionRu || f.itemsDescription || f.sterilizedPacksSummary || "";
							const trimmedItemsDesc = typeof rawItemsDesc === "string" ? rawItemsDesc.trim() : "";
							return {
								organizationId,
								deviceName: trimmedDeviceName || explicitAutoclaveId || "",
								autoclaveId: explicitAutoclaveId,
								cycleNumber: Number(f.cycleNumber) || idx + 1,
								itemsDescription: trimmedItemsDesc || null,
								packagingType:
									typeof f.packagingType === "string" && f.packagingType.trim().length > 0
										? normalizePackagingType(f.packagingType)
										: null,
								temperatureCelsius: tempRaw !== null ? String(tempRaw) : null,
								pressureBar: pressRaw !== null ? String(pressRaw) : null,
								durationMin: durRaw !== null ? Math.round(durRaw) : null,
								indicatorType: "class5_integrating",
								cycleMode: "B",
								passedIndicator: passedInd,
								status: cycleStatus,
								barcode: `DNT-STER-${todayStr.replace(/-/g, "")}-${idx + 1}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`,
								operatorId,
								timestamp: wallClockToUtcInTimeZone(todayStr, 12, 0, tz) ?? todayBounds.startUtc,
							};
						}),
					)
					.returning();

	const sterilWithCounts = sterilRows.map((row, idx) => {
		const f = autoclaveCycles[idx];
		const rawPackCount = f?.packagedItemsCount ?? f?.count ?? body.packagedItemsCount;
		const packCount = rawPackCount === undefined ? Number.NaN : Number(rawPackCount);
		return Object.assign(row, {
			packagedItemsCount: Number.isFinite(packCount) && packCount > 0 ? Math.floor(packCount) : 0,
		});
	});

	return {
		insertedSteril: sterilWithCounts,
		insertedDates: sterilRows.length > 0 ? [todayStr] : [],
		skippedDates: existingSterilToday && !body.forceOverwrite ? [todayStr] : [],
	};
}
