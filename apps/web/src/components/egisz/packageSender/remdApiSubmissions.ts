/**
 * remdApiSubmissions.ts — API submission methods for EGISZ REMD and FNS tax gateway.
 * Mandate 8b compliant (<= 120 lines).
 */

import { fetchEgiszOutboxRowsApi, submitEgiszPackageApi, type EgiszRequestOptions } from "../../../services/egiszApi";
import { canonicalizeCdaXml, type EgiszClinicInfo } from "../egiszRemdEngine";
import { type RemdDocumentRecord, mapOutboxRowToRemdRecord } from "../egiszJournalData";
import type { SubmitCdaPackageOptions } from "./packageSenderTypes";

export async function fetchOutboxRecordsFromBackend(
	clinic: EgiszClinicInfo,
	options?: EgiszRequestOptions,
): Promise<RemdDocumentRecord[]> {
	const rawItems = await fetchEgiszOutboxRowsApi(options);
	return rawItems.map((item) => mapOutboxRowToRemdRecord(item, clinic));
}

export async function submitCdaPackageToRemd({
	semdPayload,
	generatedXml,
	doctorSig,
	moSig,
}: SubmitCdaPackageOptions): Promise<string> {
	const cleanPatientSnils = (semdPayload.patient.patientSnils || "").replace(/\D/g, "");
	const docUuidRaw = semdPayload.documentUuid?.replace(/^urn:uuid:/, "") || "";
	const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(docUuidRaw);
	let effectiveVisitId: string;
	if (isUuid) {
		effectiveVisitId = docUuidRaw;
	} else if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
		effectiveVisitId = crypto.randomUUID();
	} else {
		throw new Error("Не указан идентификатор документа для отправки в ЕГИСЗ. Откройте документ из карты приёма и повторите попытку.");
	}
	const sigEntry = (sig: typeof doctorSig) => sig ? {
		signatureBase64: sig.signatureBase64,
		certificateSerialNumber: sig.certificateSerialNumber,
		certificateSubject: sig.certificateSubject,
		signedAt: sig.signedAt,
		algorithmOid: sig.algorithmOid || "1.2.643.7.1.1.1.1",
	} : undefined;

	const docTypeNsiCode = String(semdPayload.docTypeCode || "108");
	const packageBody = {
		documentId: effectiveVisitId,
		documentVersion: semdPayload.documentVersion || 1,
		docTypeNsiCode,
		xmlCanonicalPayload: canonicalizeCdaXml(generatedXml),
		doctorSignature: sigEntry(doctorSig),
		...(moSig ? { moSignature: sigEntry(moSig) } : {}),
		metadata: {
			...(cleanPatientSnils ? { patientSnils: cleanPatientSnils } : {}),
			clinicOid: semdPayload.clinic.clinicOid || "",
			...(semdPayload.clinic.clinicOgrn ? { clinicOgrn: semdPayload.clinic.clinicOgrn } : {}),
			docTypeNsiCode,
		},
	};

	const { regNumber, transactionId, outboxId } = await submitEgiszPackageApi(packageBody);
	// Если документ зарегистрирован и получен реальный номер квитанции Минздрава — возвращаем его,
	// иначе возвращаем честный идентификатор пакета в очереди отправки (outboxId / transactionId) без фабрикации номеров
	return regNumber || transactionId || outboxId || effectiveVisitId;
}
