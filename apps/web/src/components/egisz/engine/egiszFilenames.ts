/**
 * egiszFilenames.ts — Standardized EGISZ SEMD and FNS Tax XML Filename generators
 */

import { formatHl7DateTime } from "@dental/shared/cda";
import { DEFAULT_CLINIC_TIMEZONE, formatDateIsoInTimeZone, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import type { EgiszDentalCdaPayload } from "../cdaR2/cdaTypes";
import type { FnsTaxCertificatePayload } from "../cdaR2/fnsTaxTypes";

export function generateEgiszXmlFilename(payload: EgiszDentalCdaPayload): string {
	const docCode = payload.docTypeCode || "105";
	const cleanOid = (payload.clinic.clinicOid || "1.2.643.5.1.13.13.12.2").replace(/[^\d.]/g, "_");
	const dateStr = formatHl7DateTime(payload.encounterDate || new Date(), false);
	const docId = (payload.patient.cardNumber || "DOC").replace(/[^\w-]/g, "_");
	return `SEMD_${docCode}_${cleanOid}_${dateStr}_${docId}.xml`;
}

export function generateFnsTaxXmlFilename(
	payload: FnsTaxCertificatePayload,
	clinicTimezone?: string | null,
): string {
	const rawInn = (payload.clinic.inn || "").trim().replace(/[^\d]/g, "");
	const inn = rawInn || "NO_INN";
	const candidateTz = clinicTimezone?.trim();
	const resolvedTz = candidateTz && isValidIanaTimeZone(candidateTz) ? candidateTz : DEFAULT_CLINIC_TIMEZONE;
	let dateStr: string;
	if (typeof payload.documentDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(payload.documentDate.trim())) {
		dateStr = payload.documentDate.trim().replaceAll("-", "");
	} else {
		const docDate = payload.documentDate instanceof Date ? payload.documentDate : new Date(payload.documentDate);
		const validDate = Number.isNaN(docDate.getTime()) ? new Date() : docDate;
		dateStr = formatDateIsoInTimeZone(validDate, resolvedTz).replaceAll("-", "");
	}
	const docNum = (payload.documentNumber || "1").replace(/[^\w-]/g, "_");
	return `UT_SPROPLMED_${inn}_${dateStr}_${docNum}.xml`;
}
