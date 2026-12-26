import { sterilizationLogs } from "../../../../db/schema.js";
import {
	calculateMonthWorkingDates,
	generateMonthBatchRows,
} from "../shiftAutofillCalculators.js";
import type { DatabaseTransaction, MonthAutofillParams } from "./executeShiftAutofillTransaction.js";
import { chunkBatchRows } from "../../../../routes/treatmentPlan/handlers/mutations/treatmentPlanBatchUpdate.js";
import { clinicTimeZone } from "../../../../services/reports/managerReports/timezone.js";

export async function executeMonthAutofillTransaction(
	tx: DatabaseTransaction,
	params: MonthAutofillParams,
): Promise<{
	insertedSterilCount: number;
	insertedPsoCount: number;
	workingDaysCount: number;
	monthLabelRu: string;
}> {
	const { organizationId, body, operatorId } = params;
	const tz = await clinicTimeZone(organizationId, tx);
	const { workingDates, monthLabelRu } = calculateMonthWorkingDates(
		body.year,
		body.month,
		tz,
	);

	const batchRows = generateMonthBatchRows({
		workingDates,
		organizationId,
		operatorId,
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
		monthLabelRu,
	};
}
