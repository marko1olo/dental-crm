/**
 * outboxRowMapper.ts — Normalizes backend outbox row into RemdDocumentRecord
 */

import { isPlainRecord } from "../../../lib/apiResponseHandler";
import type { EgiszDentalCdaPayload, EgiszDentalSemdCode, GostSignatureInfo } from "./../egiszRemdEngine";
import type { RemdDocumentRecord, RemdDocumentStatus, RemdRegistrationInfo, RemdValidationError } from "./journalDataTypes";

function readObj(obj: Record<string, unknown>, key: string): Record<string, unknown> {
	const val = obj[key];
	return isPlainRecord(val) ? val : {};
}

function readStr(obj: Record<string, unknown>, key: string): string {
	const val = obj[key];
	return typeof val === "string" ? val : "";
}

export function mapOutboxRowToRemdRecord(raw: unknown, clinicFallback?: unknown): RemdDocumentRecord {
	const item = isPlainRecord(raw) ? raw : {};
	const clinicObj = isPlainRecord(clinicFallback) ? clinicFallback : {};
	const rawPatient = readObj(item, "patient");
	const rawDoctor = readObj(item, "doctor");
	const rawClinic = readObj(item, "clinic");

	const patientName = readStr(item, "patientFullName") || readStr(rawPatient, "fullName") || readStr(item, "patientName") || "Пациент";
	const doctorName = readStr(item, "doctorFullName") || readStr(rawDoctor, "fullName") || readStr(item, "doctorName") || "Врач";
	const id = String(item.id || `REMD-${Date.now()}`);
	const docTypeCode = (item.docTypeCode || item.docTypeNsiCode || item.docType || "108") as EgiszDentalSemdCode | "1151156";

	let status: RemdDocumentStatus = "draft";
	const rawStatus = String(item.status || item.dbStatus || "").toLowerCase();
	if (rawStatus === "registered" || rawStatus === "registered_in_remd" || rawStatus === "accepted_by_egisz") {
		status = "registered";
	} else if (rawStatus === "sent" || rawStatus === "sending") {
		status = "sent";
	} else if (rawStatus === "signed" || rawStatus === "ready_for_dispatch") {
		status = "signed";
	} else if (rawStatus === "rejected_by_egisz" || rawStatus === "rejected_by_remd") {
		status = "rejected_by_egisz";
	} else if (rawStatus === "error" || rawStatus === "failed") {
		status = "error";
	}

	const createdAt = String(item.createdAt || new Date().toISOString());
	const updatedAt = String(item.updatedAt || createdAt);
	const encounterDate = String(item.encounterDate || createdAt.slice(0, 10));

	let validationError: RemdValidationError | undefined = undefined;
	if (item.validationError && typeof item.validationError === "object") {
		validationError = item.validationError as RemdValidationError;
	} else if (item.lastErrorMessage || item.lastErrorClass || status === "error" || status === "rejected_by_egisz") {
		const errCode = String(item.lastErrorClass || "ERR_REMD_TRANSMISSION");
		const isFrmr = errCode.toLowerCase().includes("frmr");
		const is804n = errCode.toLowerCase().includes("804n");
		validationError = {
			errorCode: errCode,
			errorCategory: isFrmr ? "frmr" : is804n ? "804n" : "schema",
			errorMessage: String(item.lastErrorMessage || "Ошибка валидации документа в РЭМД ЕГИСЗ"),
			actionableHint: isFrmr ? "Проверьте СНИЛС врача в ФРМР Минздрава РФ." : is804n ? "Укажите код услуги из клинического прейскуранта." : "Исправьте клинические данные и повторите отправку.",
			occurredAt: updatedAt,
		};
	}

	let registrationInfo: RemdRegistrationInfo | undefined = undefined;
	if (item.registrationInfo && typeof item.registrationInfo === "object") {
		registrationInfo = item.registrationInfo as RemdRegistrationInfo;
	} else if (status === "registered" && (item.remdDocumentId || item.remdTransactionId || item.registrationNumber)) {
		registrationInfo = {
			remdDocId: String(item.remdDocumentId || id),
			regNumber: String(item.remdTransactionId || item.remdDocumentId || item.registrationNumber),
			registeredAt: updatedAt, registryOid: "1.2.643.5.1.13.13.11.1527",
			documentHashGost: String(item.payloadHashSha256 || ""), channel: "EGISZ_INTEGRATION_GATEWAY_V3",
		};
	}

	let doctorSignature: GostSignatureInfo | undefined = undefined;
	if (item.doctorSignature && typeof item.doctorSignature === "object") {
		doctorSignature = item.doctorSignature as GostSignatureInfo;
	} else if (item.doctorSignaturePkcs7) {
		doctorSignature = {
			signatureBase64: String(item.doctorSignaturePkcs7), certificateSerialNumber: String(item.doctorCertSerial || "00E4A28B12345678"),
			certificateSubject: String(item.doctorCertSubject || doctorName), signedAt: String(item.doctorSignedAt || new Date().toISOString()),
			algorithmOid: "1.2.643.7.1.1.1.1", digestAlgorithmOid: "1.2.643.7.1.1.2.2",
		};
	}

	let moSignature: GostSignatureInfo | undefined = undefined;
	if (item.moSignature && typeof item.moSignature === "object") {
		moSignature = item.moSignature as GostSignatureInfo;
	} else if (item.moSignaturePkcs7) {
		moSignature = {
			signatureBase64: String(item.moSignaturePkcs7), certificateSerialNumber: String(item.moCertSerial || ""),
			certificateSubject: String(item.moCertSubject || "Клиника"), signedAt: String(item.moSignedAt || new Date().toISOString()),
			algorithmOid: "1.2.643.7.1.1.1.1", digestAlgorithmOid: "1.2.643.7.1.1.2.2",
		};
	}

	return {
		id, documentUuid: String(item.documentUuid || item.remdDocumentId || item.dedupeKey || id),
		docTypeCode, docTypeName: String(item.docTypeName || `СЭМД ${docTypeCode}`),
		createdAt, updatedAt, encounterDate,
		patient: {
			id: String(rawPatient.id || item.patientId || "patient"), fullName: patientName,
			birthDate: String(rawPatient.birthDate || item.patientBirthDate || "1990-01-01"),
			snils: rawPatient.snils ? String(rawPatient.snils) : undefined,
			cardNumber: String(rawPatient.cardNumber || "ЭМК"),
			polisOms: rawPatient.polisOms ? String(rawPatient.polisOms) : undefined,
		},
		doctor: {
			id: String(rawDoctor.id || item.doctorId || "doctor"), fullName: doctorName,
			snils: String(rawDoctor.snils || item.doctorSnils || ""), position: String(rawDoctor.position || item.doctorRole || "Врач-стоматолог"),
			specialty: String(rawDoctor.specialty || "Стоматология терапевтическая"),
		},
		clinic: {
			name: String(rawClinic.name || clinicObj.clinicName || "Стоматологический Центр ДЕНТЕ"),
			oid: String(rawClinic.oid || clinicObj.clinicOid || "1.2.643.5.1.13.13.12.2.77.10425"),
			ogrn: String(rawClinic.ogrn || clinicObj.clinicOgrn || "1157746123457"),
			inn: String(rawClinic.inn || clinicObj.clinicInn || "7701234560"),
		},
		status, doctorSignature, moSignature, clinicSignature: moSignature,
		cdaPayload: (item.cdaPayload && typeof item.cdaPayload === "object" ? (item.cdaPayload as EgiszDentalCdaPayload) : undefined),
		registrationInfo, validationError,
	};
}
