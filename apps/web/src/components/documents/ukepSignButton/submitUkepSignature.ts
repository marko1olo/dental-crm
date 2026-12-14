import type { CryptoProCertificate } from "../../../utils/cryptoPro";
import { postUkepDocumentSignature } from "../services/documentsApiClient";

export async function submitUkepSignature(
	documentId: string,
	signature: string,
	selectedCert: CryptoProCertificate,
): Promise<Response> {
	return postUkepDocumentSignature(documentId, {
		pkcs7Signature: signature,
		certificateSerialNumber: selectedCert.serialNumber,
		certificateSubject: selectedCert.subjectName,
		validFrom: selectedCert.validFrom,
		validTo: selectedCert.validTo,
		signatureType: "ukep",
	});
}
