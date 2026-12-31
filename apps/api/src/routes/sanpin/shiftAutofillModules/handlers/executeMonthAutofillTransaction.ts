import { resolveValidIanaTimeZone } from "@dental/shared";
import { getClinicDayBoundsUtc } from "@dental/shared/time/clinicTime";
import { and, eq, gte, lt, sql } from "drizzle-orm";
import { sterilizationLogs } from "../../../../db/schema.js";
import {
	calculateMonthWorkingDates,
	generateMonthBatchRows,
} from "../shiftAutofillCalculators.js";
import type { DatabaseTransaction, MonthAutofillParams } from "./executeShiftAutofillTransaction.js";
import { chunkBatchRows } from "../../../../routes/treatmentPlan/handlers/mutations/treatmentPlanBatchUpdate.js";
import { clinicTimeZone } from "../../../../services/reports/managerReports/timezone.js";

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

export async function executeMonthAutofillTransaction(
	tx: DatabaseTransaction,
	params: MonthAutofillParams,
): Promise<{
	insertedSterilCount: number;
	insertedPsoCount: number;
	workingDaysCount: number;
	skippedExistingDaysCount: number;
	insertedDates: string[];
	skippedDates: string[];
	monthLabelRu: string;
}> {
	const { organizationId, body, operatorId } = params;
	const tz = resolveValidIanaTimeZone(await clinicTimeZone(organizationId, tx));
	const { workingDates, monthLabelRu } = calculateMonthWorkingDates(
		body.year,
		body.month,
		tz,
	);

	const uniqueSortedDates = Array.from(new Set(workingDates)).sort((a, b) =>
		a.localeCompare(b),
	);

	if (uniqueSortedDates.length === 0) {
		return {
			insertedSterilCount: 0,
			insertedPsoCount: 0,
			workingDaysCount: 0,
			skippedExistingDaysCount: 0,
			insertedDates: [],
			skippedDates: [],
			monthLabelRu,
		};
	}

	// Единый ключ блокировки с executeShiftAutofillTransaction для исключения гонки дублей
	await tx.execute(
		sql`SELECT pg_advisory_xact_lock(hashtextextended(v.lock_key, 0)) FROM (VALUES ${sql.join(
			uniqueSortedDates.map((k) => sql`(${`${organizationId}:sanpin_autofill:${k}`}::text)`),
			sql`, `,
		)}) AS v(lock_key) ORDER BY v.lock_key ASC`,
	);

	let minStartUtc: Date | undefined;
	let maxEndUtc: Date | undefined;
	for (const dateStr of uniqueSortedDates) {
		const bounds = getClinicDayBoundsUtc(dateStr, tz);
		if (!minStartUtc || bounds.startUtc < minStartUtc) minStartUtc = bounds.startUtc;
		if (!maxEndUtc || bounds.endUtc > maxEndUtc) maxEndUtc = bounds.endUtc;
	}

	const existingSterilDates = new Set<string>();
	if (minStartUtc && maxEndUtc) {
		const existingRows = await tx
			.select({ timestamp: sterilizationLogs.timestamp })
			.from(sterilizationLogs)
			.where(
				and(
					eq(sterilizationLogs.organizationId, organizationId),
					gte(sterilizationLogs.timestamp, minStartUtc),
					lt(sterilizationLogs.timestamp, maxEndUtc),
				),
			);
		for (const row of existingRows) {
			if (row.timestamp) {
				existingSterilDates.add(dateKeyInClinicTz(new Date(row.timestamp), tz));
			}
		}
	}

	const insertedDates: string[] = [];
	const skippedDates: string[] = [];
	for (const dateStr of uniqueSortedDates) {
		if (existingSterilDates.has(dateStr)) {
			skippedDates.push(dateStr);
		} else {
			insertedDates.push(dateStr);
		}
	}

	if (insertedDates.length === 0) {
		return {
			insertedSterilCount: 0,
			insertedPsoCount: 0,
			workingDaysCount: workingDates.length,
			skippedExistingDaysCount: skippedDates.length,
			insertedDates: [],
			skippedDates,
			monthLabelRu,
		};
	}

	const batchRows = generateMonthBatchRows({
		workingDates: insertedDates,
		organizationId,
		operatorId,
		timeZone: tz,
	});

	const insertedSteril: Array<typeof sterilizationLogs.$inferSelect> = [];
	for (const chunk of chunkBatchRows(batchRows.allSterilRows)) {
		const rows = await tx.insert(sterilizationLogs).values(chunk).returning();
		insertedSteril.push(...rows);
	}

	return {
		insertedSterilCount: insertedSteril.length,
		insertedPsoCount: 0,
		workingDaysCount: workingDates.length,
		skippedExistingDaysCount: skippedDates.length,
		insertedDates,
		skippedDates,
		monthLabelRu,
	};
}
