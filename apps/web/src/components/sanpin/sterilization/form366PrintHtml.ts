/**
 * Thin adapter delegating sterilization PSO print requests to the canonical
 * SSOT generator in `../pso/psoAzopyramPrintHtml`.
 * Zero `DEFAULT_CLINIC_REQUISITES` fallback — empty requisites remain honestly empty.
 */
import {
	generatePsoAzopyramPrintHtml as generateCanonicalPsoAzopyramPrintHtml,
	mapPsoTestRecordsToPrintDocumentParams,
	type PsoClinicRequisitesInput,
	type PsoTestRecordPrintInput,
} from "../pso/psoAzopyramPrintHtml.js";

export function generatePsoAzopyramPrintHtml(
	records: readonly PsoTestRecordPrintInput[],
	clinicInfo?: PsoClinicRequisitesInput,
	clinicTimezone?: string,
): string {
	return generateCanonicalPsoAzopyramPrintHtml(
		mapPsoTestRecordsToPrintDocumentParams(records, clinicInfo, { clinicTimezone }),
	);
}

export { generatePsoAzopyramPrintHtml as generatePso366PrintHtml };
