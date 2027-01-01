import { createHash } from "node:crypto";
import {
	buildFnsKnd1151156Xml,
	cleanDigits,
	encodeFnsXmlWindows1251,
	findUnencodableWindows1251Chars,
	parseFio,
	preflightValidatePayload,
	validateFnsNdflXmlStructure,
	type FnsKinshipCode,
	type FnsTaxPayload,
	type TaxSubmissionChannel,
} from "@dental/shared";
import yazl from "yazl";
import { MedLegalDomainError } from "../signingEngine/types.js";
import { parseIdentityDocString } from "./taxDeductionPayer.pure.js";
import type {
	BuiltValidatedTaxXml,
	ClinicProfileSnapshot,
} from "./taxDeductionTypes.js";

export function buildFnsPayloadForSubmission(params: {
	certificateNumber: string;
	issuedDateIso: string;
	taxYear: number;
	taxInspectionCode: string;
	certificateKind: "1" | "2" | "3";
	correctionNumber: number;
	clinicProfile: ClinicProfileSnapshot;
	payerFullName: string;
	payerInn: string | null;
	payerBirthDate: string;
	payerIdentityDocument: string | null;
	payerIdentityDocumentType?: string | null | undefined;
	patientKinshipCode: FnsKinshipCode;
	patientFullName: string;
	patientBirthDate: string;
	patientInn: string | null;
	patientIdentityDocument: string | null;
	patientIdentityDocumentType?: string | null | undefined;
	code1Kopecks: number;
	code2Kopecks: number;
}): FnsTaxPayload {
	const clinicInn = cleanDigits(params.clinicProfile.inn);
	const clinicDirector = params.clinicProfile.signatoryName?.trim() || "";
	const clinicName =
		params.clinicProfile.legalName?.trim() ||
		params.clinicProfile.clinicName?.trim() ||
		"";
	const parsedPayerDoc = parseIdentityDocString(
		params.payerIdentityDocument,
		params.payerIdentityDocumentType,
	);
	if (params.payerIdentityDocument?.trim() && !parsedPayerDoc) {
		throw new MedLegalDomainError(
			409,
			"AmbiguousIdentityDocumentType",
			"Не удалось однозначно определить код вида документа налогоплательщика для XML КНД 1151156. Укажите допустимый код ФНС (21, 03, 07, 10, 12, 14 или 91).",
		);
	}
	const parsedPatientDoc =
		params.patientKinshipCode !== "1"
			? parseIdentityDocString(
					params.patientIdentityDocument,
					params.patientIdentityDocumentType,
				)
			: undefined;
	if (
		params.patientKinshipCode !== "1" &&
		params.patientIdentityDocument?.trim() &&
		!parsedPatientDoc
	) {
		throw new MedLegalDomainError(
			409,
			"AmbiguousIdentityDocumentType",
			"Не удалось однозначно определить код вида документа пациента для XML КНД 1151156. Укажите допустимый код ФНС (21, 03, 07, 10, 12, 14 или 91).",
		);
	}

	return {
		documentNumber: cleanDigits(params.certificateNumber) || "1",
		documentDate: params.issuedDateIso,
		taxYear: params.taxYear,
		taxInspectionCode: params.taxInspectionCode,
		certificateKind: params.certificateKind,
		correctionNumber: params.correctionNumber,
		filePrefix: "UT_SVOPLMEDUSL",
		clinic: {
			inn: clinicInn,
			kpp: params.clinicProfile.kpp
				? cleanDigits(params.clinicProfile.kpp)
				: undefined,
			ogrn: cleanDigits(params.clinicProfile.ogrn),
			name: clinicName,
			isIndividualEntrepreneur: clinicInn.length === 12,
			ipFullName:
				clinicInn.length === 12 && clinicDirector
					? parseFio(clinicDirector)
					: undefined,
			directorName: clinicDirector,
			license: params.clinicProfile.medicalLicenseNumber
				? {
						number: params.clinicProfile.medicalLicenseNumber,
						date: params.clinicProfile.medicalLicenseIssuedAt ?? "",
					}
				: undefined,
		},
		payer: {
			fullName: parseFio(params.payerFullName),
			inn: params.payerInn ?? undefined,
			birthDate: params.payerBirthDate,
			identityDocument: parsedPayerDoc,
		},
		patient: {
			patientKinshipCode: params.patientKinshipCode,
			fullName:
				params.patientKinshipCode !== "1"
					? parseFio(params.patientFullName)
					: undefined,
			birthDate:
				params.patientKinshipCode !== "1" ? params.patientBirthDate : undefined,
			inn:
				params.patientKinshipCode !== "1"
					? params.patientInn ?? undefined
					: undefined,
			identityDocument: parsedPatientDoc,
		},
		expenses: {
			code1AmountKopecks: params.code1Kopecks,
			code2AmountKopecks: params.code2Kopecks,
		},
		signatory: {
			signatoryRole: "1",
			fullName: parseFio(clinicDirector),
		},
	};
}

export function buildValidatedTaxXml(params: {
	payload: FnsTaxPayload;
	xmlEncoding: "windows-1251" | "UTF-8";
}): BuiltValidatedTaxXml {
	const clinicInnDigits = cleanDigits(params.payload.clinic.inn);
	const isLegalEntity =
		!params.payload.clinic.isIndividualEntrepreneur &&
		clinicInnDigits.length !== 12;
	if (
		isLegalEntity &&
		!(
			params.payload.clinic.name?.trim() ||
			params.payload.clinic.organizationName?.trim()
		)
	) {
		throw new MedLegalDomainError(
			409,
			"TaxPayloadPreflightFailed",
			"Для XML КНД 1151156 укажите наименование клиники в настройках организации.",
		);
	}

	const preflightIssues = preflightValidatePayload(params.payload);
	const preflightErrors = preflightIssues.filter((i) => i.severity === "error");
	if (preflightErrors.length > 0) {
		throw new MedLegalDomainError(
			409,
			"TaxPayloadPreflightFailed",
			preflightErrors.map((e) => `${e.field}: ${e.message}`).join("; "),
			{ issues: preflightErrors },
		);
	}

	const xmlResult = buildFnsKnd1151156Xml(params.payload, undefined, {
		encoding: params.xmlEncoding,
	});
	const xsdResult = validateFnsNdflXmlStructure(xmlResult.xmlContent);
	if (!xsdResult.isValid) {
		throw new MedLegalDomainError(
			409,
			"TaxXmlXsdValidationFailed",
			`XML КНД 1184043 5.01 не прошёл валидацию XSD: ${xsdResult.errors.join("; ")}`,
			{ errors: xsdResult.errors },
		);
	}

	if (params.xmlEncoding === "windows-1251") {
		const badChars = findUnencodableWindows1251Chars(xmlResult.xmlContent);
		if (badChars.length > 0) {
			throw new MedLegalDomainError(
				409,
				"TaxXmlWindows1251EncodingError",
				`XML содержит символы вне кодировки Windows-1251: ${badChars.join(", ")}`,
				{ badChars },
			);
		}
	}

	const xmlBytes =
		params.xmlEncoding === "windows-1251"
			? Buffer.from(encodeFnsXmlWindows1251(xmlResult.xmlContent))
			: Buffer.from(xmlResult.xmlContent, "utf-8");
	const xmlSha256 = createHash("sha256").update(xmlBytes).digest("hex");

	return {
		fileName: xmlResult.fileName,
		xmlContent: xmlResult.xmlContent,
		xmlBytes,
		xmlSha256,
	};
}

export function buildTksZipManifestBuffer(params: {
	xmlEncoding: "windows-1251" | "UTF-8";
	taxYear: number;
	correctionNumber: number;
	xmlFileName: string;
	xmlSha256: string;
	signatureAttached: boolean;
	tksChannel: TaxSubmissionChannel;
	tksReceiptId: string | null;
}): Buffer {
	return Buffer.from(
		JSON.stringify(
			{
				knd: "1184043",
				printForm: "1151156",
				xsdVersion: "5.01",
				encoding: params.xmlEncoding,
				taxYear: params.taxYear,
				correctionNumber: params.correctionNumber,
				xmlFileName: `${params.xmlFileName}.xml`,
				xmlSha256: params.xmlSha256,
				signatureFileName: params.signatureAttached
					? `${params.xmlFileName}.xml.sig`
					: null,
				tksChannel: params.tksChannel,
				tksReceiptId: params.tksReceiptId,
				generatedAt: new Date().toISOString(),
			},
			null,
			2,
		),
		"utf-8",
	);
}

export function packZipBuffers(
	entries: Array<{ name: string; content: Buffer }>,
): Promise<Buffer> {
	return new Promise((resolve, reject) => {
		const zip = new yazl.ZipFile();
		const chunks: Buffer[] = [];
		zip.outputStream.on("data", (chunk: Buffer) => chunks.push(chunk));
		zip.outputStream.on("error", (err: Error) => reject(err));
		zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
		for (const entry of entries) {
			zip.addBuffer(entry.content, entry.name);
		}
		zip.end();
	});
}
