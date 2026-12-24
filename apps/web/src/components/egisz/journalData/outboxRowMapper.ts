/**
 * outboxRowMapper.ts — Normalizes backend outbox row into RemdDocumentRecord
 */

import { DEFAULT_CLINIC_TIMEZONE, formatDateIsoInTimeZone, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import type {
	EgiszClinicInfo,
	EgiszDentalCdaPayload,
	EgiszDentalSemdCode,
	EgiszDiagnosisItem,
	EgiszDoctorInfo,
	EgiszPatientInfo,
	EgiszProcedureItem,
	GostSignatureInfo,
} from "./../egiszRemdEngine";
import type { RemdDocumentRecord, RemdDocumentStatus, RemdRegistrationInfo, RemdValidationError } from "./journalDataTypes";

function readObj(obj: Record<string, unknown>, key: string): Record<string, unknown> {
	const val = obj[key];
	return isPlainRecord(val) ? val : {};
}

function readStr(obj: Record<string, unknown>, key: string): string {
	const val = obj[key];
	return typeof val === "string" ? val : "";
}

function readOptStr(obj: Record<string, unknown>, key: string): string | undefined {
	const val = obj[key];
	return typeof val === "string" ? val : undefined;
}

function parseJournalDocTypeCode(raw: unknown): EgiszDentalSemdCode | "108" | "1151156" {
	switch (raw) {
		case "101":
		case "102":
		case "105":
		case "302":
		case "303":
		case "108":
		case "1151156":
			return raw;
		default:
			return "108";
	}
}

function parseCdaDocTypeCode(raw: unknown): EgiszDentalCdaPayload["docTypeCode"] {
	switch (raw) {
		case "101":
		case "102":
		case "105":
		case "302":
		case "303":
		case "108":
			return raw;
		default:
			return "105";
	}
}

function parseErrorCategory(raw: unknown): RemdValidationError["errorCategory"] {
	switch (raw) {
		case "frmr":
		case "frmo":
		case "804n":
		case "icd10":
		case "crypto":
		case "schema":
		case "patient":
			return raw;
		default:
			return "schema";
	}
}

function parseValidationError(raw: unknown, fallbackAt: string): RemdValidationError | undefined {
	if (!isPlainRecord(raw)) return undefined;
	return {
		errorCode: readStr(raw, "errorCode") || "ERR_REMD_TRANSMISSION",
		errorCategory: parseErrorCategory(raw.errorCategory),
		errorMessage: readStr(raw, "errorMessage"),
		actionableHint: readStr(raw, "actionableHint"),
		occurredAt: readStr(raw, "occurredAt") || fallbackAt,
	};
}

function parseRegistrationInfo(raw: unknown, fallbackAt: string): RemdRegistrationInfo | undefined {
	if (!isPlainRecord(raw)) return undefined;
	return {
		remdDocId: readStr(raw, "remdDocId"),
		regNumber: readStr(raw, "regNumber"),
		registeredAt: readStr(raw, "registeredAt") || fallbackAt,
		registryOid: readStr(raw, "registryOid"),
		documentHashGost: readStr(raw, "documentHashGost"),
		channel: readStr(raw, "channel"),
	};
}

function parseGostSignature(raw: unknown): GostSignatureInfo | undefined {
	if (!isPlainRecord(raw)) return undefined;
	return {
		signatureBase64: readStr(raw, "signatureBase64"),
		certificateSerialNumber: readStr(raw, "certificateSerialNumber"),
		certificateSubject: readStr(raw, "certificateSubject"),
		certificateIssuer: readOptStr(raw, "certificateIssuer"),
		validFrom: readOptStr(raw, "validFrom"),
		validTo: readOptStr(raw, "validTo"),
		signedAt: readStr(raw, "signedAt"),
		algorithmOid: readStr(raw, "algorithmOid"),
		digestAlgorithmOid: readStr(raw, "digestAlgorithmOid"),
		signatureValueHex: readOptStr(raw, "signatureValueHex"),
	};
}

export function parseClinicInfo(raw: unknown): EgiszClinicInfo | undefined {
	if (!isPlainRecord(raw)) return undefined;
	return {
		clinicName: readStr(raw, "clinicName"),
		clinicOid: readStr(raw, "clinicOid"),
		clinicOgrn: readStr(raw, "clinicOgrn"),
		clinicInn: readStr(raw, "clinicInn"),
		clinicKpp: readOptStr(raw, "clinicKpp"),
		clinicAddress: readStr(raw, "clinicAddress"),
		clinicPhone: readStr(raw, "clinicPhone"),
		clinicEmail: readOptStr(raw, "clinicEmail"),
		chiefDoctorName: readOptStr(raw, "chiefDoctorName"),
		chiefDoctorSnils: readOptStr(raw, "chiefDoctorSnils"),
	};
}

export function parseDoctorInfo(raw: unknown): EgiszDoctorInfo | undefined {
	if (!isPlainRecord(raw)) return undefined;
	return {
		doctorFullName: readStr(raw, "doctorFullName"),
		doctorSnils: readStr(raw, "doctorSnils"),
		doctorPosition: readStr(raw, "doctorPosition"),
		doctorPositionCode: readStr(raw, "doctorPositionCode"),
		doctorPhone: readOptStr(raw, "doctorPhone"),
		doctorEmail: readOptStr(raw, "doctorEmail"),
	};
}

export function parsePatientInfo(raw: unknown): EgiszPatientInfo | undefined {
	if (!isPlainRecord(raw)) return undefined;
	return {
		patientId: readStr(raw, "patientId"),
		cardNumber: readStr(raw, "cardNumber"),
		patientFullName: readStr(raw, "patientFullName"),
		patientSnils: readOptStr(raw, "patientSnils"),
		patientBirthDate: readStr(raw, "patientBirthDate"),
		patientGender: readStr(raw, "patientGender") || "male",
		patientPolisOms: readOptStr(raw, "patientPolisOms"),
		patientPassport: readOptStr(raw, "patientPassport"),
		patientAddress: readOptStr(raw, "patientAddress"),
		patientPhone: readOptStr(raw, "patientPhone"),
		patientEmail: readOptStr(raw, "patientEmail"),
	};
}

export function parseToothStatesRecord(raw: unknown): Record<number, string> | undefined {
	if (!isPlainRecord(raw)) return undefined;
	const out: Record<number, string> = {};
	for (const [key, val] of Object.entries(raw)) {
		const toothNum = Number(key);
		if (Number.isFinite(toothNum) && typeof val === "string") {
			out[toothNum] = val;
		}
	}
	return out;
}

export function parseToothSurfacesRecord(raw: unknown): Record<number, string[]> | undefined {
	if (!isPlainRecord(raw)) return undefined;
	const out: Record<number, string[]> = {};
	for (const [key, val] of Object.entries(raw)) {
		const toothNum = Number(key);
		if (Number.isFinite(toothNum) && Array.isArray(val)) {
			out[toothNum] = val.filter((s): s is string => typeof s === "string");
		}
	}
	return out;
}

export function parseDiagnosesList(raw: unknown): EgiszDiagnosisItem[] | undefined {
	if (!Array.isArray(raw)) return undefined;
	const list: EgiszDiagnosisItem[] = [];
	for (const entry of raw) {
		if (!isPlainRecord(entry)) continue;
		const toothRaw = entry.tooth;
		list.push({
			icd10Code: readStr(entry, "icd10Code"),
			icd10Name: readStr(entry, "icd10Name"),
			diagnosisName: readOptStr(entry, "diagnosisName"),
			isPrimary: Boolean(entry.isPrimary),
			tooth: typeof toothRaw === "number" || typeof toothRaw === "string" ? toothRaw : undefined,
			surfaces: Array.isArray(entry.surfaces) ? entry.surfaces.filter((s): s is string => typeof s === "string") : undefined,
			clinicalDescription: readOptStr(entry, "clinicalDescription"),
		});
	}
	return list;
}

export function parseProceduresList(raw: unknown): EgiszProcedureItem[] | undefined {
	if (!Array.isArray(raw)) return undefined;
	const list: EgiszProcedureItem[] = [];
	for (const entry of raw) {
		if (!isPlainRecord(entry)) continue;
		const toothRaw = entry.tooth;
		const completedRaw = entry.completedAt;
		list.push({
			code: readStr(entry, "code"),
			name: readStr(entry, "name"),
			tooth: typeof toothRaw === "number" || typeof toothRaw === "string" ? toothRaw : undefined,
			surfaces: Array.isArray(entry.surfaces) ? entry.surfaces.filter((s): s is string => typeof s === "string") : undefined,
			quantity: typeof entry.quantity === "number" && Number.isFinite(entry.quantity) ? entry.quantity : undefined,
			completedAt: typeof completedRaw === "string" || completedRaw instanceof Date ? completedRaw : undefined,
		});
	}
	return list;
}

function parseCdaPayload(raw: unknown): EgiszDentalCdaPayload | undefined {
	if (!isPlainRecord(raw)) return undefined;
	const clinic = parseClinicInfo(raw.clinic);
	const doctor = parseDoctorInfo(raw.doctor);
	const patient = parsePatientInfo(raw.patient);
	if (!clinic || !doctor || !patient) return undefined;
	const encounterRaw = raw.encounterDate;
	const nextVisitRaw = raw.nextVisitDate;
	return {
		docTypeCode: parseCdaDocTypeCode(raw.docTypeCode),
		documentUuid: readOptStr(raw, "documentUuid"),
		documentVersion: typeof raw.documentVersion === "number" ? raw.documentVersion : undefined,
		encounterDate: typeof encounterRaw === "string" || encounterRaw instanceof Date ? encounterRaw : undefined,
		clinic,
		doctor,
		patient,
		complaints: readStr(raw, "complaints"),
		anamnesisMorbi: readOptStr(raw, "anamnesisMorbi"),
		anamnesisVitae: readOptStr(raw, "anamnesisVitae"),
		toothStates: parseToothStatesRecord(raw.toothStates) ?? {},
		toothSurfaces: parseToothSurfacesRecord(raw.toothSurfaces),
		diagnoses: parseDiagnosesList(raw.diagnoses) ?? [],
		procedures: parseProceduresList(raw.procedures) ?? [],
		treatmentProtocolDescription: readOptStr(raw, "treatmentProtocolDescription"),
		recommendations: readStr(raw, "recommendations"),
		nextVisitDate: typeof nextVisitRaw === "string" || nextVisitRaw instanceof Date ? nextVisitRaw : undefined,
		chiefDoctorSignature: typeof raw.chiefDoctorSignature === "boolean" ? raw.chiefDoctorSignature : undefined,
		doctorSignature: parseGostSignature(raw.doctorSignature),
		moSignature: parseGostSignature(raw.moSignature),
		clinicSignature: parseGostSignature(raw.clinicSignature),
	};
}

export function mapOutboxRowToRemdRecord(raw: unknown, clinicFallback?: unknown): RemdDocumentRecord {
	const item = isPlainRecord(raw) ? raw : {};
	const clinicObj = isPlainRecord(clinicFallback) ? clinicFallback : {};
	const rawPatient = readObj(item, "patient");
	const rawDoctor = readObj(item, "doctor");
	const rawClinic = readObj(item, "clinic");

	const patientName = readStr(item, "patientFullName") || readStr(rawPatient, "fullName") || readStr(item, "patientName") || "";
	const doctorName = readStr(item, "doctorFullName") || readStr(rawDoctor, "fullName") || readStr(item, "doctorName") || "";
	const id = String(item.id || `REMD-${Date.now()}`);
	const docTypeCode = parseJournalDocTypeCode(item.docTypeCode || item.docTypeNsiCode || item.docType || "108");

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

	const tzCandidate = (readStr(clinicObj, "clinicTimezone") || readStr(clinicObj, "timezone") || readStr(rawClinic, "timezone")).trim();
	const clinicTimezone = tzCandidate && isValidIanaTimeZone(tzCandidate) ? tzCandidate : DEFAULT_CLINIC_TIMEZONE;
	const createdAt = String(item.createdAt || new Date().toISOString());
	const updatedAt = String(item.updatedAt || createdAt);
	const parsedCreatedAt = new Date(createdAt);
	const fallbackEncounterDate = Number.isNaN(parsedCreatedAt.getTime())
		? ""
		: formatDateIsoInTimeZone(parsedCreatedAt, clinicTimezone);
	const encounterDate = String(item.encounterDate || fallbackEncounterDate);

	let validationError: RemdValidationError | undefined = parseValidationError(item.validationError, updatedAt);
	if (!validationError && (item.lastErrorMessage || item.lastErrorClass || status === "error" || status === "rejected_by_egisz")) {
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

	let registrationInfo: RemdRegistrationInfo | undefined = parseRegistrationInfo(item.registrationInfo, updatedAt);
	if (!registrationInfo && status === "registered" && (item.remdDocumentId || item.remdTransactionId || item.registrationNumber)) {
		registrationInfo = {
			remdDocId: String(item.remdDocumentId || id),
			regNumber: String(item.remdTransactionId || item.remdDocumentId || item.registrationNumber),
			registeredAt: updatedAt, registryOid: "1.2.643.5.1.13.13.11.1527",
			documentHashGost: String(item.payloadHashSha256 || ""), channel: "EGISZ_INTEGRATION_GATEWAY_V3",
		};
	}

	let doctorSignature: GostSignatureInfo | undefined = parseGostSignature(item.doctorSignature);
	if (!doctorSignature && item.doctorSignaturePkcs7) {
		doctorSignature = {
			signatureBase64: String(item.doctorSignaturePkcs7), certificateSerialNumber: String(item.doctorCertSerial || ""),
			certificateSubject: String(item.doctorCertSubject || doctorName), signedAt: String(item.doctorSignedAt || new Date().toISOString()),
			algorithmOid: "1.2.643.7.1.1.1.1", digestAlgorithmOid: "1.2.643.7.1.1.2.2",
		};
	}

	let moSignature: GostSignatureInfo | undefined = parseGostSignature(item.moSignature);
	if (!moSignature && item.moSignaturePkcs7) {
		moSignature = {
			signatureBase64: String(item.moSignaturePkcs7), certificateSerialNumber: String(item.moCertSerial || ""),
			certificateSubject: String(item.moCertSubject || rawClinic.name || clinicObj.clinicName || ""), signedAt: String(item.moSignedAt || new Date().toISOString()),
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
			name: String(rawClinic.name || clinicObj.clinicName || ""),
			oid: String(rawClinic.oid || clinicObj.clinicOid || ""),
			ogrn: String(rawClinic.ogrn || clinicObj.clinicOgrn || ""),
			inn: String(rawClinic.inn || clinicObj.clinicInn || ""),
		},
		status, doctorSignature, moSignature, clinicSignature: moSignature,
		cdaPayload: parseCdaPayload(item.cdaPayload),
		registrationInfo, validationError,
	};
}
