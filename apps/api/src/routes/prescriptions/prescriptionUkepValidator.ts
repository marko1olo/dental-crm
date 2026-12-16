import crypto from "node:crypto";
import {
	extractGostCmsMetadata,
	validateCertificateStatus,
	validateGostCmsPkcs7Signature,
} from "@dental/shared";
import type { z } from "zod";
import type { electronicPrescriptionItems, electronicPrescriptions } from "../../db/schema.js";
import type { signUkepBodySchema } from "./prescriptionSchemas.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";

const logger = createApiLogger("prescriptionUkepValidator");

type SignUkepBody = z.infer<typeof signUkepBodySchema>;

/**
 * [S68-01 P0] Канонический SHA-256 хэш рецепта: детерминированный JSON
 * неизменяемых клинических полей рецепта и позиций назначения. Эталон для
 * привязки УКЭП к документу — подпись обязана покрывать ровно этот payload.
 */
export function computePrescriptionCanonicalSha256(
	doc: typeof electronicPrescriptions.$inferSelect,
	items: ReadonlyArray<typeof electronicPrescriptionItems.$inferSelect>,
): string {
	const stableStringify = (value: unknown): string => {
		if (Array.isArray(value)) {
			return `[${value.map(stableStringify).join(",")}]`;
		}
		if (value instanceof Date) {
			return JSON.stringify(value.toISOString());
		}
		if (value && typeof value === "object") {
			const entries = Object.entries(value as Record<string, unknown>)
				.filter(([, v]) => v !== undefined)
				.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
			return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
		}
		return JSON.stringify(value ?? null);
	};

	const canonical = {
		prescriptionId: doc.id,
		patientId: doc.patientId,
		visitId: doc.visitId,
		formType: doc.formType,
		validityPeriod: doc.validityPeriod,
		isSpecialChronicIndication: doc.isSpecialChronicIndication,
		chronicDispenseFrequencyNotes: doc.chronicDispenseFrequencyNotes,
		patientFullName: doc.patientFullName,
		patientCardNumber: doc.patientCardNumber,
		doctorFullName: doc.doctorFullName,
		clinicalDiagnosisDescription: doc.clinicalDiagnosisDescription,
		issuedAt: doc.issuedAt ? doc.issuedAt.toISOString() : null,
		expiresAt: doc.expiresAt ? doc.expiresAt.toISOString() : null,
		items: [...items]
			.sort((a, b) => a.itemIndex - b.itemIndex)
			.map((item) => ({
				itemIndex: item.itemIndex,
				innLatin: item.innLatin,
				tradeName: item.tradeName,
				dosageFormLatin: item.dosageFormLatin,
				dosageDoseConcentration: item.dosageDoseConcentration,
				dispenseInstructionLatin: item.dispenseInstructionLatin,
				signatureDirectionRussian: item.signatureDirectionRussian,
				quantityPackages: item.quantityPackages,
				durationDays: item.durationDays,
				frequencyTimesPerDay: item.frequencyTimesPerDay,
				mealRelation: item.mealRelation,
			})),
	};

	return crypto.createHash("sha256").update(stableStringify(canonical), "utf8").digest("hex");
}

export interface UkepValidationResult {
	readonly valid: boolean;
	readonly statusCode?: number;
	readonly error?: string;
	readonly errorCode?: string;
	readonly message?: string;
	readonly meta?: {
		readonly certificateSerialNumber: string;
		readonly certificateThumbprint?: string;
		readonly certificateIssuer: string;
		readonly certificateValidFrom: string;
		readonly certificateValidTo?: string;
		readonly doctorSnils?: string;
		readonly signatureAlgorithm: string;
		readonly egiszDocumentId?: string;
		readonly signedAt: string;
	};
}

export function validateUkepSignaturePayload(
	data: SignUkepBody,
	expectedPrescriptionCanonicalSha256Hex: string,
): UkepValidationResult {
	// [S68-01 P0] Fail-closed: подпись УКЭП обязана быть привязана к каноническому
	// хэшу рецепта, вычисленному на сервере. Без эталонного хэша проверка запрещена.
	const sigValidation = validateGostCmsPkcs7Signature(
		data.pkcs7Signature,
		expectedPrescriptionCanonicalSha256Hex,
		{
			requireCryptographicVerification: true,
		},
	);
	if (!sigValidation.valid) {
		return {
			valid: false,
			statusCode: 400,
			error: "SignatureVerificationFailed",
			errorCode: sigValidation.errorCode ?? "SignatureVerificationFailed",
			message: `Предоставленная подпись не является корректной отсоединенной подписью CMS (PKCS#7) по ГОСТ Р 34.10-2012. ${sigValidation.error}`,
		};
	}

	const certStatus = validateCertificateStatus({
		validFrom: data.certificateValidFrom,
		validTo: data.certificateValidTo,
		signedAt: new Date().toISOString(),
		certificateSerialNumber: data.certificateSerialNumber,
	});
	if (!certStatus.valid) {
		return {
			valid: false,
			statusCode: 400,
			error: certStatus.errorCode ?? "InvalidCertificateStatus",
			...(certStatus.error ? { message: certStatus.error } : {}),
		};
	}

	let certSerial = data.certificateSerialNumber;
	let certValidFrom = data.certificateValidFrom;
	let certValidTo = data.certificateValidTo;

	if (!certSerial) {
		try {
			const derBuffer = Buffer.from(data.pkcs7Signature, "base64");
			const meta = extractGostCmsMetadata(derBuffer);
			if (meta.certificateSerialNumber) certSerial = meta.certificateSerialNumber;
			if (!certValidFrom && meta.validFromIso) certValidFrom = meta.validFromIso;
			if (!certValidTo && meta.validToIso) certValidTo = meta.validToIso;
		} catch (err) {
			logger.debug(
				{ err: safeLogError(err) },
				"Failed to parse PKCS#7 DER metadata during UKEP signature validation",
			);
		}
	}

	if (!certSerial) {
		return {
			valid: false,
			statusCode: 400,
			error: "MissingCertificateSerialNumber",
			message: "Не удалось определить серийный номер сертификата врача из подписи PKCS#7. Передайте certificateSerialNumber явно или используйте валидный контейнер CAdES.",
		};
	}

	return {
		valid: true,
		meta: {
			certificateSerialNumber: certSerial,
			...(data.certificateThumbprint ? { certificateThumbprint: data.certificateThumbprint } : {}),
			certificateIssuer: data.certificateIssuer || "Головной УЦ Минцифры России (ГОСТ Р 34.10-2012)",
			certificateValidFrom: certValidFrom || new Date().toISOString(),
			...(certValidTo ? { certificateValidTo: certValidTo } : {}),
			...(data.doctorSnils ? { doctorSnils: data.doctorSnils } : {}),
			signatureAlgorithm: data.signatureAlgorithm || "ГОСТ Р 34.10-2012 (256 бит)",
			...(data.egiszDocumentId ? { egiszDocumentId: data.egiszDocumentId } : {}),
			signedAt: new Date().toISOString(),
		},
	};
}
