import type { CryptoProCertificate } from "../../../utils/cryptoPro";
import { postUkepDocumentSignature } from "../services/documentsApiClient";

export async function submitUkepSignature(
	documentId: string,
	signature: string,
	selectedCert: CryptoProCertificate,
): Promise<Response> {
	const certIssuer = selectedCert.issuerName?.trim();
	const certValidFrom = selectedCert.validFrom?.trim();
	const certValidTo = selectedCert.validTo?.trim();
	return postUkepDocumentSignature(documentId, {
		pkcs7Signature: signature,
		certificateSerialNumber: selectedCert.serialNumber,
		certificateSubject: selectedCert.subjectName,
		...(certIssuer ? { certificateIssuer: certIssuer } : {}),
		...(certValidFrom ? { validFrom: certValidFrom } : {}),
		...(certValidTo ? { validTo: certValidTo } : {}),
		signedAt: new Date().toISOString(),
		signatureType: "ukep",
	});
}
