/**
 * ═══════════════════════════════════════════════════════════════════════════
 * FNS STATUTORY MEDICAL TAX DEDUCTION XML GENERATOR & EDI ENGINE
 * Form KND 1151156 / Electronic XML Format KND 1184043 (UT_SVOPLMEDUSL 5.01)
 * ═══════════════════════════════════════════════════════════════════════════
 * Canonical backward-compatible facade delegating to modular DAG in ./ndfl/
 */

export * from "./ndfl/index.js";
export type * from "./ndfl/index.js";

import {
	buildFnsKnd1151156Xml as baseBuildFnsKnd1151156Xml,
	FNS_XML_DEFAULT_SOFTWARE_VERSION,
	FNS_XML_FORMAT_VERSION,
	generateFnsNdflPrintHtml as baseGenerateFnsNdflPrintHtml,
	generateFnsFileNameAndId,
	preflightValidatePayload as basePreflightValidatePayload,
	type FnsKinshipCode,
	type FnsNdflXmlResult,
	type FnsPreflightIssue,
	type FnsNdflPrintSigningOptions,
	type FnsTaxPayload,
} from "./ndfl/index.js";
import { formatDateIsoInTimeZone, resolveClinicTimeZone } from "../time/clinicTime.js";

function toYmdInClinicTz(raw: string, clinicTimezone?: string | null): string {
	const trimmed = raw.trim();
	if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
		return trimmed;
	}
	return formatDateIsoInTimeZone(trimmed, resolveClinicTimeZone(clinicTimezone));
}

export type FnsNdflXmlPayload = Omit<FnsTaxPayload, "patient" | "expenses"> & {
	patient: Partial<FnsTaxPayload["patient"]> & { kinshipCode?: string | undefined };
	expenses?: Partial<FnsTaxPayload["expenses"]> | undefined;
	filePrefix?: string | undefined;
};

function toFnsKinshipCode(value: unknown): FnsKinshipCode {
	switch (value) {
		case "1":
		case "2":
		case "3":
		case "4":
		case "5":
			return value;
		default:
			return "1";
	}
}

export function normalizeFnsPayload(raw: FnsTaxPayload | FnsNdflXmlPayload): FnsTaxPayload {
	const rawPatient = raw.patient;
	const rawKinship =
		rawPatient && "patientKinshipCode" in rawPatient
			? rawPatient.patientKinshipCode
			: rawPatient && "kinshipCode" in rawPatient
				? rawPatient.kinshipCode
				: undefined;
	const kinship: FnsKinshipCode = toFnsKinshipCode(rawKinship);

	return {
		...raw,
		filePrefix: ("filePrefix" in raw && typeof raw.filePrefix === "string" && raw.filePrefix) ? raw.filePrefix : "UT_SVOPLMEDUSL",
		patient: {
			...(raw.patient || {}),
			patientKinshipCode: kinship,
		},
		expenses: raw.expenses || {},
		receipts: raw.receipts || [],
	};
}

export function generateFnsNdflXml(
	payload: FnsTaxPayload | FnsNdflXmlPayload,
	customUuid?: string,
): FnsNdflXmlResult {
	return baseBuildFnsKnd1151156Xml(normalizeFnsPayload(payload), customUuid);
}

export function generateFnsNdflPrintHtml(
	payload: FnsTaxPayload | FnsNdflXmlPayload,
	signingOptions?: FnsNdflPrintSigningOptions | boolean | undefined,
): string {
	return baseGenerateFnsNdflPrintHtml(normalizeFnsPayload(payload), signingOptions);
}

export function preflightValidatePayload(
	payload: FnsTaxPayload | FnsNdflXmlPayload,
): FnsPreflightIssue[] {
	return basePreflightValidatePayload(normalizeFnsPayload(payload));
}

export function generateFnsFileName(
	taxOfficeCode: string,
	senderInn: string,
	senderKpp: string | undefined,
	documentDate: string,
	customUuid?: string,
): { fileName: string; fileId: string; uuid: string } {
	return generateFnsFileNameAndId(
		taxOfficeCode,
		senderInn,
		senderKpp,
		documentDate,
		customUuid,
		"UT_SVOPLMEDUSL",
	);
}

import type {
	TaxDeductionCertificateParams,
	TaxDeductionBatchParams,
} from "../finance/tax/types.js";
import { TAX_DEDUCTION_RELATIONSHIP_MAP } from "../finance/tax/constants.js";
import {
	calculateTaxDeductionSummary,
	normalizePaymentsForTaxCertificate,
} from "../finance/tax/calculation.js";
import { resolveTaxDeductionCategoryShared } from "../finance/tax/classification.js";
import { rublesToKopecks } from "../money.js";
import { resolveFnsIdentityDocTypeCode } from "./fnsIdentityDocument.js";

function parseFioParts(fullName: string) {
	const parts = (fullName || "").trim().split(/\s+/);
	return {
		family: parts[0] || "",
		given: parts[1] || "",
		patronymic: parts.slice(2).join(" ") || undefined,
	};
}

export function mapCertificateParamsToFnsTaxPayload(
	params: TaxDeductionCertificateParams,
	filePrefix: "UT_SVOPLMEDUSL" | "NO_MEDOPL" = "UT_SVOPLMEDUSL",
): FnsTaxPayload {
	const rel = TAX_DEDUCTION_RELATIONSHIP_MAP[params.payer.relationship] || TAX_DEDUCTION_RELATIONSHIP_MAP.patient;
	const isSamePerson = rel.samePatientFlag === "1";

	const payerFio = parseFioParts(params.payer.fullName);
	const patientFio = isSamePerson ? payerFio : parseFioParts(params.patient.fullName);

	const summary = calculateTaxDeductionSummary(params.payments, params.clinicTimezone);
	const targetYear = summary.yearsSummary.find((y) => y.taxYear === params.taxYear) || {
		code01Kopecks: 0,
		code02Kopecks: 0,
		totalKopecks: 0,
	};

	const yearPayments = normalizePaymentsForTaxCertificate(
		params.payments,
		params.taxYear,
		params.clinicTimezone,
	);
	const docDate = toYmdInClinicTz(params.issueDateIso, params.clinicTimezone);
	const isIp = params.clinic.isSoleProprietor ?? (params.clinic.inn.replace(/\D/g, "").length === 12);

	const rawTaxOfficeCode = (params.taxOfficeCode ?? "").replace(/\D/g, "");
	const derivedTaxOfficeCode = /^\d{4}$/.test(rawTaxOfficeCode) ? rawTaxOfficeCode : "";

	const payerSeriesAndNumber = `${params.payer.identityDocumentSeries ? params.payer.identityDocumentSeries + " " : ""}${params.payer.identityDocumentNumber ?? ""}`.trim();
	const payerIdentityResolved = params.payer.identityDocumentNumber
		? resolveFnsIdentityDocTypeCode(payerSeriesAndNumber, params.payer.identityDocumentType)
		: null;
	if (payerIdentityResolved && !payerIdentityResolved.ok) {
		throw new Error(payerIdentityResolved.error);
	}

	const patientSeriesAndNumber = `${params.patient.identityDocumentSeries ? params.patient.identityDocumentSeries + " " : ""}${params.patient.identityDocumentNumber ?? ""}`.trim();
	const patientIdentityResolved = params.patient.identityDocumentNumber
		? resolveFnsIdentityDocTypeCode(patientSeriesAndNumber, params.patient.identityDocumentType)
		: null;
	if (patientIdentityResolved && !patientIdentityResolved.ok) {
		throw new Error(patientIdentityResolved.error);
	}

	return {
		filePrefix,
		taxInspectionCode: derivedTaxOfficeCode,
		documentDate: docDate,
		taxYear: params.taxYear,
		documentNumber: params.certificateNumber || "1",
		certificateKind: "1",
		clinic: {
			inn: params.clinic.inn,
			kpp: params.clinic.kpp,
			ogrn: params.clinic.ogrn || "",
			name: params.clinic.legalName || "",
			isIndividualEntrepreneur: isIp,
			ipFullName: isIp ? parseFioParts(params.clinic.chiefDoctorName || params.clinic.legalName) : undefined,
			license: params.clinic.licenseNumber
				? {
						number: params.clinic.licenseNumber,
						date: params.clinic.licenseDate || docDate,
				  }
				: undefined,
		},
		payer: {
			inn: params.payer.inn,
			snils: params.payer.snils,
			birthDate: params.payer.birthDate ? toYmdInClinicTz(params.payer.birthDate, params.clinicTimezone) : "",
			fullName: payerFio,
			identityDocument: payerIdentityResolved?.ok && payerIdentityResolved.doc
				? {
						docTypeCode: payerIdentityResolved.doc.docTypeCode,
						seriesAndNumber: payerIdentityResolved.doc.seriesAndNumber,
						issueDate: params.payer.identityDocumentIssueDate,
						issuedBy: params.payer.identityDocumentIssuedBy,
				  }
				: undefined,
		},
		patient: {
			patientKinshipCode: toFnsKinshipCode(rel.code),
			fullName: patientFio,
			birthDate: params.patient.birthDate ? toYmdInClinicTz(params.patient.birthDate, params.clinicTimezone) : undefined,
			inn: params.patient.inn,
			snils: params.patient.snils,
			identityDocument: patientIdentityResolved?.ok && patientIdentityResolved.doc
				? {
						docTypeCode: patientIdentityResolved.doc.docTypeCode,
						seriesAndNumber: patientIdentityResolved.doc.seriesAndNumber,
				  }
				: undefined,
		},
		expenses: {
			code1AmountKopecks: targetYear.code01Kopecks,
			code2AmountKopecks: targetYear.code02Kopecks,
		},
		receipts: yearPayments.map((p, idx) => ({
			id: p.id || `rec-${idx + 1}`,
			receiptNumber: p.receiptNumber || String(idx + 1),
			fiscalDocumentNumber: p.fiscalDocumentNumber || String(idx + 1),
			fiscalSign: p.fiscalSign || "",
			receiptDate: toYmdInClinicTz(p.dateIso, params.clinicTimezone),
			serviceName: p.serviceName,
			code804n: p.code804n,
			deductionCode:
				p.taxCode === "2" || p.taxCode === "1"
					? p.taxCode
					: resolveTaxDeductionCategoryShared(p.code804n, p.serviceName) === "2"
						? "2"
						: "1",
			amountRub: p.amountRub,
			amountKopecks: p.amountKopecks ?? rublesToKopecks(p.amountRub),
		})),
		signatory: {
			signatoryRole: params.signer?.signerType === "2" ? "2" : "1",
			fullName: parseFioParts(params.signer?.fullName || params.clinic.chiefDoctorName || ""),
		},
	};
}

export function generateFnsTaxDeductionXml(params: TaxDeductionCertificateParams): {
	fileName: string;
	fileId: string;
	xmlContent: string;
} {
	const payload = mapCertificateParamsToFnsTaxPayload(params, "UT_SVOPLMEDUSL");
	const res = baseBuildFnsKnd1151156Xml(payload);
	return {
		fileName: res.fileName,
		fileId: res.fileId,
		xmlContent: res.xmlContent,
	};
}

export function generateFnsNoMedoplXml(params: TaxDeductionCertificateParams): {
	fileName: string;
	fileId: string;
	xmlContent: string;
} {
	const payload = mapCertificateParamsToFnsTaxPayload(params, "NO_MEDOPL");
	const res = baseBuildFnsKnd1151156Xml(payload);
	return {
		fileName: res.fileName,
		fileId: res.fileId,
		xmlContent: res.xmlContent,
	};
}

export function generateFnsTaxDeductionBatchXml(batch: TaxDeductionBatchParams): {
	fileName: string;
	fileId: string;
	xmlContent: string;
	certificatesCount: number;
} {
	const primaryCert = batch.certificates?.[0];
	if (!primaryCert) {
		throw new Error("Пакет налоговых справок пуст");
	}
	const primaryPayload = mapCertificateParamsToFnsTaxPayload(primaryCert, "UT_SVOPLMEDUSL");
	const firstRes = baseBuildFnsKnd1151156Xml(primaryPayload);

	if (batch.certificates.length === 1) {
		return {
			fileName: firstRes.fileName,
			fileId: firstRes.fileId,
			xmlContent: firstRes.xmlContent,
			certificatesCount: 1,
		};
	}

	const docBlocks: string[] = [];
	for (const cert of batch.certificates) {
		const payload = mapCertificateParamsToFnsTaxPayload(cert, "UT_SVOPLMEDUSL");
		const res = baseBuildFnsKnd1151156Xml(payload);
		const match = res.xmlContent.match(/<Документ[\s\S]*?<\/Документ>/);
		if (!match) {
			throw new Error(
				`Не удалось извлечь блок <Документ> для справки № ${cert.certificateNumber || "без номера"} при формировании пакета ФНС`,
			);
		}
		docBlocks.push(match[0]);
	}

	const batchXml = `<?xml version="1.0" encoding="UTF-8"?>\n<Файл ИдФайл="${firstRes.fileId}" ВерсПрог="${FNS_XML_DEFAULT_SOFTWARE_VERSION}" ВерсФорм="${FNS_XML_FORMAT_VERSION}">\n${docBlocks.join("\n")}\n</Файл>`;

	return {
		fileName: firstRes.fileName,
		fileId: firstRes.fileId,
		xmlContent: batchXml,
		certificatesCount: batch.certificates.length,
	};
}

