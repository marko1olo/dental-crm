import type { sterilizationLogs } from "../../../../db/schema.js";
import { generateDailySterilAndPsoRows } from "./shiftAutofillSterilAndPsoBatch.js";

export function generateMonthBatchRows(params: {
	workingDates: string[];
	organizationId: string;
	operatorId: string | null;
	timeZone?: string | undefined;
}) {
	const { workingDates, organizationId, operatorId, timeZone } = params;

	const allSterilRows: Array<typeof sterilizationLogs.$inferInsert> = [];

	for (const dateStr of workingDates) {
		const { sterilRows } = generateDailySterilAndPsoRows(dateStr, organizationId, operatorId, timeZone);
		allSterilRows.push(...sterilRows);
	}

	return { allSterilRows };
}
