import type { Patient } from "@dental/shared";
import { useMemo } from "react";
import { isPlainRecord, readOptionalStringProp } from "../../../utils/typeGuards";
import type { TaxPaymentRecord } from "../taxCertificateEngine";

export function useCatalogModalsData(
	patient?: Patient | null | undefined,
	mappedTaxPayments?: TaxPaymentRecord[] | undefined,
) {
	const patientDetails = isPlainRecord(patient) ? patient["details"] : undefined;
	const effectivePatientInn =
		patient?.administrativeProfile?.taxpayerInn ??
		readOptionalStringProp(patient, "inn") ??
		readOptionalStringProp(patientDetails, "inn") ??
		"";

	const effectivePatientSnils =
		patient?.administrativeProfile?.snils ??
		readOptionalStringProp(patient, "snils") ??
		readOptionalStringProp(patientDetails, "snils") ??
		"";

	const sanitizedPayments = useMemo(() => {
		if (!mappedTaxPayments) return undefined;
		return mappedTaxPayments.map((p, idx) => ({
			...p,
			receiptNumber: p.receiptNumber ?? `ФЧ-${idx + 1}`,
			fiscalDocumentNumber: p.fiscalDocumentNumber ?? `${501 + idx}`,
			fiscalSign: p.fiscalSign ?? `${88776655 + idx}`,
		}));
	}, [mappedTaxPayments]);

	return {
		effectivePatientInn,
		effectivePatientSnils,
		sanitizedPayments,
	};
}
