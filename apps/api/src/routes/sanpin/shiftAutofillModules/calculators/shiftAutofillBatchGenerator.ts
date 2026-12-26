import type { sterilizationLogs } from "../../../../db/schema.js";
import { generateDailySterilAndPsoRows } from "./shiftAutofillSterilAndPsoBatch.js";

export function generateMonthBatchRows(params: {
	workingDates: string[];
	organizationId: string;
	operatorId: string | null;
}) {
	const { workingDates, organizationId, operatorId } = params;

	const allSterilRows: Array<typeof sterilizationLogs.$inferInsert> = [];

	for (const dateStr of workingDates) {
		const { sterilRows } = generateDailySterilAndPsoRows(dateStr, organizationId, operatorId);
		allSterilRows.push(...sterilRows);
	}

	return { allSterilRows };
}
