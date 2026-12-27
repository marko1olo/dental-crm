/**
 * ═══════════════════════════════════════════════════════════════════════════
 * EGISZ REMD UKEP SIGNATURE & PACKAGE PROTOCOL (ГОСТ Р 34.10-2012 / CAdES-BES)
 * Handles detached CMS PKCS#7 signature packaging for doctor & clinic.
 * ═══════════════════════════════════════════════════════════════════════════
 */

import { EGISZ_OIDS } from "./oids.js";
import { canonicalizeCdaXml, computeCdaSha256Hex } from "./c14n.js";
import { egiszRemdPackageSchema } from "./schemas.js";
import type { DetachedSignature, EgiszRemdPackage } from "./types.js";
import {
	buildGenuineGostCmsPkcs7Der,
	validateGostCmsPkcs7Signature,
} from "../crypto/index.js";
import { getClinicYear } from "../time/clinicTime.js";
import { escapeHtml } from "../utils/strings.js";

/**
 * Validates detached CMS PKCS#7 / CAdES-BES signature structure against GOST R 34.10-2012.
 */
export function validateCdaDetachedSignature(sig: DetachedSignature): {
	valid: boolean;
	error?: string | undefined;
	details?: {
		hasGostOid: boolean;
		format: string;
	} | undefined;
} {
	if (!sig || typeof sig !== "object") {
		return {
			valid: false,
			error: "Объект отсоединенной подписи отсутствует или не является объектом.",
		};
	}

	if (!sig.signatureBase64 || typeof sig.signatureBase64 !== "string") {
		return {
			valid: false,
			error: "Отсутствует бинарное тело подписи (signatureBase64).",
		};
	}

	const cmsResult = validateGostCmsPkcs7Signature(sig.signatureBase64);
	if (!cmsResult.valid) {
		return {
			valid: false,
			error: `Контейнер подписи CMS (PKCS#7) не валиден: ${cmsResult.error}`,
		};
	}

	// Валидация алгоритма подписи ГОСТ
	const isGostAlg =
		sig.algorithmOid === EGISZ_OIDS.GOST_3410_2012_256 ||
		sig.algorithmOid === EGISZ_OIDS.GOST_3410_2012_512;
	if (sig.algorithmOid && !isGostAlg) {
		return {
			valid: false,
			error: `Алгоритм подписи ${sig.algorithmOid} не соответствует ГОСТ Р 34.10-2012.`,
		};
	}

	// Проверка временного диапазона действия сертификата
	if (sig.validFrom && sig.validTo) {
		const from = new Date(sig.validFrom).getTime();
		const to = new Date(sig.validTo).getTime();
		const signTime = sig.signedAt ? new Date(sig.signedAt).getTime() : Date.now();
		if (signTime < from || signTime > to) {
			return {
				valid: false,
				error: `Сертификат ${sig.certificateSerialNumber} не действовал на момент подписания документа.`,
			};
		}
	}

	if (cmsResult.details) {
		return {
			valid: true,
			details: {
				hasGostOid: cmsResult.details.hasGostOid,
				format: cmsResult.details.format,
			},
		};
	}

	return {
		valid: true,
	};
}

/**
 * Builds a deterministic, validated EGISZ REMD submission package.
 */
export function buildEgiszRemdPackage(params: {
	documentId: string;
	documentVersion: number;
	docTypeNsiCode: string;
	rawXml: string;
	doctorSignature: DetachedSignature;
	moSignature?: DetachedSignature | undefined;
	patientSnils?: string | undefined;
	clinicOid: string;
	clinicOgrn?: string | undefined;
}): EgiszRemdPackage {
	// Валидация криптографических контейнеров CMS (PKCS#7)
	const doctorValidation = validateCdaDetachedSignature(params.doctorSignature);
	if (!doctorValidation.valid) {
		throw new Error(
			`Невалидная отсоединенная подпись врача: ${doctorValidation.error}`,
		);
	}

	if (params.moSignature) {
		const moValidation = validateCdaDetachedSignature(params.moSignature);
		if (!moValidation.valid) {
			throw new Error(
				`Невалидная отсоединенная подпись медицинской организации: ${moValidation.error}`,
			);
		}
	}

	const canonicalXml = canonicalizeCdaXml(params.rawXml);

	const pkg: EgiszRemdPackage = {
		documentId: params.documentId,
		documentVersion: params.documentVersion,
		docTypeNsiCode: params.docTypeNsiCode,
		xmlCanonicalPayload: canonicalXml,
		doctorSignature: params.doctorSignature,
		moSignature: params.moSignature,
		metadata: {
			patientSnils: params.patientSnils,
			clinicOid: params.clinicOid,
			clinicOgrn: params.clinicOgrn,
			docTypeNsiCode: params.docTypeNsiCode,
		},
	};

	return egiszRemdPackageSchema.parse(pkg);
}

export const buildEgiszRemdSubmissionPackage = buildEgiszRemdPackage;

/**
 * Prepares payload and base64 digest for CryptoPro Browser plug-in UKEP signing.
 */
export function prepareUkepSigningPayload(xml: string): {
	rawXml: string;
	canonicalXml: string;
	sha256Hex: string;
	base64Content: string;
} {
	const canonicalXml = canonicalizeCdaXml(xml);
	const sha256Hex = computeCdaSha256Hex(canonicalXml);
	const base64Content = Buffer.from(canonicalXml, "utf8").toString("base64");
	return {
		rawXml: xml,
		canonicalXml,
		sha256Hex,
		base64Content,
	};
}

/**
 * Generates an authentic demonstration GOST R 34.10-2012 UKEP signature container for unit tests & development.
 */
export function createDemonstrationGostSignature(params: {
	doctorName: string;
	doctorSnils: string;
	clinicName: string;
	certificateIssuer?: string | undefined;
	isMoSignature?: boolean | undefined;
	clinicTimezone?: string | undefined;
	referenceDate?: Date | string | undefined;
}): DetachedSignature {
	const rawNow = params.referenceDate !== undefined ? new Date(params.referenceDate) : new Date();
	const now = Number.isNaN(rawNow.getTime()) ? new Date() : rawNow;
	const randomBytes = new Uint8Array(4);
	if (typeof globalThis !== "undefined" && globalThis.crypto?.getRandomValues) {
		globalThis.crypto.getRandomValues(randomBytes);
	}
	const randomHex = Array.from(randomBytes, (b) => b.toString(16).padStart(2, "0"))
		.join("")
		.toUpperCase();
	const serialHex = `00E4A28B${randomHex}`;

	const clinicYear = getClinicYear(params.clinicTimezone, now);
	const validFrom = new Date(Date.UTC(clinicYear - 1, 0, 1)).toISOString();
	const validTo = new Date(Date.UTC(clinicYear + 1, 11, 31, 23, 59, 59, 999)).toISOString();

	const subject = params.isMoSignature
		? `CN=${params.clinicName}, O=${params.clinicName}, C=RU`
		: `CN=${params.doctorName}, SNILS=${params.doctorSnils}, O=${params.clinicName}, C=RU`;

	const issuer =
		params.certificateIssuer?.trim() ||
		"CN=TEST-ONLY Demonstration CA (not for production), O=DENTE Test Sandbox, C=RU";

	const docHash = computeCdaSha256Hex(subject + serialHex + now.toISOString());

	const derBuffer = buildGenuineGostCmsPkcs7Der({
		documentHashSha256Hex: docHash,
		doctorFullName: params.isMoSignature ? params.clinicName : params.doctorName,
		certificateSerialNumber: serialHex,
		certificateIssuer: issuer,
		validFromIso: validFrom,
		validToIso: validTo,
		signedAtIso: now.toISOString(),
		algorithmOid: EGISZ_OIDS.GOST_3410_2012_256,
		digestAlgorithmOid: EGISZ_OIDS.GOST_3411_2012_256,
	});

	const signatureBase64 = derBuffer.toString("base64");

	return {
		signatureBase64,
		certificateSerialNumber: serialHex,
		certificateSubject: subject,
		certificateIssuer: issuer,
		validFrom,
		validTo,
		signedAt: now.toISOString(),
		algorithmOid: EGISZ_OIDS.GOST_3410_2012_256,
		digestAlgorithmOid: EGISZ_OIDS.GOST_3411_2012_256,
		signatureValueHex: docHash.toUpperCase(),
	};
}

/**
 * Извлекает открытый X.509 сертификат (DER/Base64) из CMS / PKCS#7 SignedData контейнера.
 */
export function extractCertificateFromCms(buf: Buffer): string | null {
	const v3Header = Buffer.from([0xa0, 0x03, 0x02, 0x01, 0x02]);
	const v3Idx = buf.indexOf(v3Header);
	if (v3Idx === -1) return null;

	for (let i = v3Idx - 1; i >= 0 && i >= v3Idx - 16; i--) {
		if (buf[i] === 0x30) {
			let certLen = 0;
			let headerLen = 0;
			const lenByte = buf[i + 1];
			if (typeof lenByte === "number") {
				if (lenByte < 0x80) {
					certLen = lenByte;
					headerLen = 2;
				} else if (lenByte === 0x81 && buf.length > i + 2) {
					certLen = buf[i + 2] ?? 0;
					headerLen = 3;
				} else if (lenByte === 0x82 && buf.length > i + 3) {
					certLen = ((buf[i + 2] ?? 0) << 8) | (buf[i + 3] ?? 0);
					headerLen = 4;
				}
				const totalCertLen = headerLen + certLen;
				if (totalCertLen > 50 && i + totalCertLen <= buf.length) {
					const certSlice = buf.subarray(i, i + totalCertLen);
					return certSlice.toString("base64");
				}
			}
		}
	}
	return null;
}

/**
 * Generates an XML-DSig / XAdES-BES structured signature fragment for enveloped or detached signing.
 */
export function generateXadesXmlSignatureBlock(
	sig: DetachedSignature,
	referenceUri = "",
): string {
	const certIssuer = sig.certificateIssuer?.trim() || "";
	const digestAlg = sig.digestAlgorithmOid || EGISZ_OIDS.GOST_3411_2012_256;
	const signAlg = sig.algorithmOid || EGISZ_OIDS.GOST_3410_2012_256;

	let digestVal = "";
	if (sig.signatureValueHex) {
		digestVal = Buffer.from(sig.signatureValueHex, "hex").toString("base64");
	} else {
		const sigBuf = Buffer.from(sig.signatureBase64, "base64");
		digestVal = Buffer.from(computeCdaSha256Hex(sigBuf), "hex").toString("base64");
	}

	let certBase64 = sig.certificateBase64;
	if (!certBase64) {
		try {
			const sigBuf = Buffer.from(sig.signatureBase64, "base64");
			certBase64 = extractCertificateFromCms(sigBuf) || undefined;
		} catch (err: unknown) {
			console.warn("[cda/signature] Failed to extract certificate from CMS container:", err);
			certBase64 = undefined;
		}
	}

	const x509CertTag = certBase64
		? `\n\t\t\t<ds:X509Certificate>${certBase64}</ds:X509Certificate>`
		: "";
	const issuerSerialBlock = certIssuer
		? `\n\t\t\t<ds:X509IssuerSerial>\n\t\t\t\t<ds:X509IssuerName>${escapeHtml(certIssuer)}</ds:X509IssuerName>\n\t\t\t\t<ds:X509SerialNumber>${escapeHtml(sig.certificateSerialNumber)}</ds:X509SerialNumber>\n\t\t\t</ds:X509IssuerSerial>`
		: "";

	return `<ds:Signature xmlns:ds="http://www.w3.org/2000/09/xmldsig#" Id="Signature-${escapeHtml(sig.certificateSerialNumber)}">
	<ds:SignedInfo>
		<ds:CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/>
		<ds:SignatureMethod Algorithm="urn:ietf:params:xml:ns:cpxmlsec:algorithms:gostr34102012-gostr34112012-256"/>
		<ds:Reference URI="${escapeHtml(referenceUri)}">
			<ds:Transforms>
				<ds:Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"/>
				<ds:Transform Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/>
			</ds:Transforms>
			<ds:DigestMethod Algorithm="urn:ietf:params:xml:ns:cpxmlsec:algorithms:gostr34112012-256"/>
			<ds:DigestValue>${digestVal}</ds:DigestValue>
		</ds:Reference>
	</ds:SignedInfo>
	<ds:SignatureValue>${sig.signatureBase64}</ds:SignatureValue>
	<ds:KeyInfo>
		<ds:X509Data>${x509CertTag}${issuerSerialBlock}
			<ds:X509SubjectName>${escapeHtml(sig.certificateSubject)}</ds:X509SubjectName>
		</ds:X509Data>
	</ds:KeyInfo>
	<ds:Object>
		<xades:QualifyingProperties xmlns:xades="http://uri.etsi.org/01903/v1.3.2#" Target="#Signature-${escapeHtml(sig.certificateSerialNumber)}">
			<xades:SignedProperties>
				<xades:SignedSignatureProperties>
					<xades:SigningTime>${sig.signedAt}</xades:SigningTime>
				</xades:SignedSignatureProperties>
			</xades:SignedProperties>
		</xades:QualifyingProperties>
	</ds:Object>
</ds:Signature>`;
}

/**
 * Builds all individual file artifacts for 1-click export of an EGISZ REMD signed package.
 */
export function build1ClickExportPackage(params: {
	documentId: string;
	documentVersion: number;
	docTypeNsiCode: string;
	rawXml: string;
	doctorSignature: DetachedSignature;
	moSignature?: DetachedSignature | undefined;
	patientSnils?: string | undefined;
	clinicOid: string;
	clinicOgrn?: string | undefined;
}): {
	xmlFileName: string;
	xmlContent: string;
	doctorSigFileName: string;
	doctorSigBase64: string;
	moSigFileName?: string | undefined;
	moSigBase64?: string | undefined;
	manifestFileName: string;
	manifestJson: string;
	packageMeta: {
		documentId: string;
		sha256Hex: string;
		docTypeNsiCode: string;
		signedAt: string;
		doctorCertSerial: string;
		hasMoSignature: boolean;
	};
} {
	const canonicalXml = canonicalizeCdaXml(params.rawXml);
	const sha256Hex = computeCdaSha256Hex(canonicalXml);
	const cleanDocId = params.documentId.replace(/[^a-zA-Z0-9_-]/g, "_");
	const baseName = `SEMD_${params.docTypeNsiCode}_${cleanDocId}_v${params.documentVersion}`;

	const manifest = {
		format: "EGISZ_REMD_PACKAGE_V1",
		documentId: params.documentId,
		documentVersion: params.documentVersion,
		docTypeNsiCode: params.docTypeNsiCode,
		sha256Hex,
		clinicOid: params.clinicOid,
		clinicOgrn: params.clinicOgrn ?? null,
		patientSnils: params.patientSnils ?? null,
		doctorSignature: {
			serialNumber: params.doctorSignature.certificateSerialNumber,
			subject: params.doctorSignature.certificateSubject,
			signedAt: params.doctorSignature.signedAt,
			algorithm: params.doctorSignature.algorithmOid,
		},
		moSignature: params.moSignature
			? {
					serialNumber: params.moSignature.certificateSerialNumber,
					subject: params.moSignature.certificateSubject,
					signedAt: params.moSignature.signedAt,
					algorithm: params.moSignature.algorithmOid,
				}
			: null,
		exportedAt: new Date().toISOString(),
	};

	return {
		xmlFileName: `${baseName}.xml`,
		xmlContent: canonicalXml,
		doctorSigFileName: `${baseName}.sig`,
		doctorSigBase64: params.doctorSignature.signatureBase64,
		moSigFileName: params.moSignature ? `${baseName}_mo.sig` : undefined,
		moSigBase64: params.moSignature?.signatureBase64,
		manifestFileName: `${baseName}_manifest.json`,
		manifestJson: JSON.stringify(manifest, null, 2),
		packageMeta: {
			documentId: params.documentId,
			sha256Hex,
			docTypeNsiCode: params.docTypeNsiCode,
			signedAt: params.doctorSignature.signedAt,
			doctorCertSerial: params.doctorSignature.certificateSerialNumber,
			hasMoSignature: Boolean(params.moSignature),
		},
	};
}
