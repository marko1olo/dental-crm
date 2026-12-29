/**
 * useClinicalSemdState.ts — Sub-hook managing Dental SEMD (Order 947n / 804n) clinical payload.
 * Mandate 8b compliant (<= 120 lines).
 */

import { useMemo, useState } from "react";
import {
	type EgiszClinicInfo,
	type EgiszDentalCdaPayload,
	type EgiszDentalSemdCode,
	type EgiszDiagnosisItem,
	type EgiszDoctorInfo,
	type EgiszPatientInfo,
	type EgiszProcedureItem,
	type GostSignatureInfo,
	runEgisz043uPreflight,
} from "../egiszRemdEngine";

const EMPTY_EGISZ_CLINIC: EgiszClinicInfo = {
	clinicName: "",
	clinicOid: "",
	clinicOgrn: "",
	clinicInn: "",
	clinicAddress: "",
	clinicPhone: "",
};

const EMPTY_EGISZ_DOCTOR: EgiszDoctorInfo = {
	doctorFullName: "",
	doctorSnils: "",
	doctorPosition: "",
	doctorPositionCode: "",
};

const EMPTY_EGISZ_PATIENT: EgiszPatientInfo = {
	patientId: "",
	cardNumber: "",
	patientFullName: "",
	patientBirthDate: "",
	patientGender: "male",
};

export function createEmptySemdDiagnosis(
	isPrimary: boolean,
	tooth?: number | undefined,
): EgiszDiagnosisItem {
	return {
		icd10Code: "",
		icd10Name: "",
		isPrimary,
		...(tooth !== undefined ? { tooth } : {}),
		surfaces: [],
	};
}

export function createEmptySemdProcedure(
	tooth?: number | undefined,
): EgiszProcedureItem {
	return {
		code: "",
		name: "",
		...(tooth !== undefined ? { tooth } : {}),
		quantity: 1,
	};
}

function resolveInitialSemdCode(code: string | undefined): EgiszDentalSemdCode {
	if (code === "101" || code === "102" || code === "303" || code === "302" || code === "105") {
		return code;
	}
	return "105";
}

export function useClinicalSemdState(
	effectivePayload?: Partial<EgiszDentalCdaPayload>,
	doctorSig?: GostSignatureInfo,
	moSig?: GostSignatureInfo,
	initialVisitId?: string,
) {
	const [semdDocCode, setSemdDocCode] = useState<EgiszDentalSemdCode>(resolveInitialSemdCode(effectivePayload?.docTypeCode));
	const [clinic] = useState<EgiszClinicInfo>(effectivePayload?.clinic || EMPTY_EGISZ_CLINIC);
	const [doctor, setDoctor] = useState<EgiszDoctorInfo>(effectivePayload?.doctor || EMPTY_EGISZ_DOCTOR);
	const [patient, setPatient] = useState<EgiszPatientInfo>(effectivePayload?.patient || EMPTY_EGISZ_PATIENT);

	const [complaints, setComplaints] = useState<string>(effectivePayload?.complaints || "");
	const [anamnesisMorbi, setAnamnesisMorbi] = useState<string>(effectivePayload?.anamnesisMorbi || "");
	const [anamnesisVitae] = useState<string>(effectivePayload?.anamnesisVitae || "");
	const [toothStates, setToothStates] = useState<Record<number, string>>(effectivePayload?.toothStates || {});
	const [toothSurfaces] = useState<Record<number, string[]>>(effectivePayload?.toothSurfaces || {});
	const [diagnoses, setDiagnoses] = useState<EgiszDiagnosisItem[]>(effectivePayload?.diagnoses || []);
	const [procedures, setProcedures] = useState<EgiszProcedureItem[]>(effectivePayload?.procedures || []);
	const [treatmentDesc] = useState<string>(effectivePayload?.treatmentProtocolDescription || "");
	const [recommendations] = useState<string>(effectivePayload?.recommendations || "");
	const [nextVisitDate] = useState<string>(effectivePayload?.nextVisitDate ? String(effectivePayload.nextVisitDate) : "");
	const [selectedTooth, setSelectedTooth] = useState<number | null>(null);

	const resolvedDocUuid = useMemo(() => {
		if (effectivePayload?.documentUuid && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(effectivePayload.documentUuid)) {
			return effectivePayload.documentUuid;
		}
		const rawVisitId =
			initialVisitId ??
			(effectivePayload && "visitId" in effectivePayload
				? Reflect.get(effectivePayload, "visitId")
				: undefined);
		const payloadVisitId = typeof rawVisitId === "string" ? rawVisitId : undefined;
		if (payloadVisitId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(payloadVisitId)) {
			return payloadVisitId;
		}
		return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
			? crypto.randomUUID()
			: "";
	}, [effectivePayload, initialVisitId]);

	const semdPayload: EgiszDentalCdaPayload = useMemo(() => ({
		docTypeCode: semdDocCode,
		documentUuid: resolvedDocUuid,
		documentVersion: 1,
		encounterDate: new Date().toISOString(),
		clinic, doctor, patient, complaints, anamnesisMorbi, anamnesisVitae,
		toothStates, toothSurfaces, diagnoses, procedures,
		treatmentProtocolDescription: treatmentDesc,
		recommendations, nextVisitDate, doctorSignature: doctorSig, moSignature: moSig,
	}), [semdDocCode, resolvedDocUuid, clinic, doctor, patient, complaints, anamnesisMorbi, anamnesisVitae, toothStates, toothSurfaces, diagnoses, procedures, treatmentDesc, recommendations, nextVisitDate, doctorSig, moSig]);

	const cdaPreflightReport = useMemo(() => runEgisz043uPreflight(semdPayload), [semdPayload]);

	const handleUpdateToothStatus = (toothNum: number, statusKey: string) => setToothStates((prev) => ({ ...prev, [toothNum]: statusKey }));
	const handleAddDiagnosis = () => setDiagnoses((prev) => [...prev, createEmptySemdDiagnosis(prev.length === 0, selectedTooth ?? undefined)]);
	const handleRemoveDiagnosis = (index: number) => setDiagnoses((prev) => prev.filter((_, i) => i !== index));
	const handleAddProcedure = () => setProcedures((prev) => [...prev, createEmptySemdProcedure(selectedTooth ?? undefined)]);
	const handleRemoveProcedure = (index: number) => setProcedures((prev) => prev.filter((_, i) => i !== index));

	return {
		semdDocCode, setSemdDocCode, clinic, doctor, setDoctor, patient, setPatient,
		complaints, setComplaints, anamnesisMorbi, setAnamnesisMorbi, anamnesisVitae,
		toothStates, setToothStates, toothSurfaces, diagnoses, procedures, treatmentDesc,
		recommendations, nextVisitDate, selectedTooth, setSelectedTooth, semdPayload,
		cdaPreflightReport, handleUpdateToothStatus, handleAddDiagnosis, handleRemoveDiagnosis,
		handleAddProcedure, handleRemoveProcedure,
	};
}
