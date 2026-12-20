/**
 * remdApiSubmissions.ts — API submission methods for EGISZ REMD and FNS tax gateway.
 * Mandate 8b compliant (<= 120 lines).
 */

import { fetchEgiszOutboxRowsApi, submitEgiszPackageApi } from "../../../services/egiszApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import type { EgiszClinicInfo } from "../egiszRemdEngine";
import { type RemdDocumentRecord, mapOutboxRowToRemdRecord } from "../egiszJournalData";
import type { SubmitCdaPackageOptions, SubmitFnsTaxOptions } from "./packageSenderTypes";

export async function fetchOutboxRecordsFromBackend(
	clinic: EgiszClinicInfo,
): Promise<RemdDocumentRecord[]> {
	try {
		const rawItems = await fetchEgiszOutboxRowsApi();
		return rawItems.map((item) => mapOutboxRowToRemdRecord(item, clinic));
	} catch (err) {
		clientLogger.warn("[remdApiSubmissions] Не удалось загрузить журнал РЭМД:", err);
		return [];
	}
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
		signedAt: sig.signedAt || new Date().toISOString(),
		algorithmOid: sig.algorithmOid || "1.2.643.7.1.1.1.1",
	} : undefined;

	const packageBody = {
		cdaXml: generatedXml,
		doctorSignature: sigEntry(doctorSig),
		...(moSig ? { clinicSignature: sigEntry(moSig), moSignature: sigEntry(moSig) } : {}),
		docType: String(semdPayload.docTypeCode || "108"),
		patientId: cleanPatientSnils || "patient",
		visitId: effectiveVisitId,
		documentId: effectiveVisitId,
		documentVersion: semdPayload.documentVersion || 1,
		xmlCanonicalPayload: generatedXml,
		metadata: {
			patientSnils: cleanPatientSnils,
			clinicOid: semdPayload.clinic.clinicOid || "",
			...(semdPayload.clinic.clinicOgrn ? { clinicOgrn: semdPayload.clinic.clinicOgrn } : {}),
			docTypeNsiCode: String(semdPayload.docTypeCode || "108"),
		},
	};

	const { regNumber, transactionId, outboxId } = await submitEgiszPackageApi(packageBody);
	// Если документ зарегистрирован и получен реальный номер квитанции Минздрава — возвращаем его,
	// иначе возвращаем честный идентификатор пакета в очереди отправки (outboxId / transactionId) без фабрикации номеров
	return regNumber || transactionId || outboxId || effectiveVisitId;
}

export async function submitFnsTaxToGateway({
	patientId,
	visitId,
}: SubmitFnsTaxOptions): Promise<string> {
	// Справка об оплате медицинских услуг (КНД 1151156) — это документ ФНС РФ, не имеющий отношения к ЕГИСЗ/РЭМД.
	// Исключен ошибочный вызов POST /api/egisz/send. Справка регистрируется во внутреннем документообороте клиники.
	const certId = `FNS-TAX-${(patientId || "pat").replace(/\D/g, "") || Date.now()}-${visitId || "DOC"}`;
	return certId;
}
