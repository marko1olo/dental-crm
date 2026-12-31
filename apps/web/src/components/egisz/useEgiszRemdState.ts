/**
 * useEgiszRemdState.ts — Dental SEMD & FNS Tax payload state, XML, and preflight computations.
 * Mandate 8b compliant (<= 120 lines). Decomposed into ./remdState/
 */

import { useMemo } from "react";
import { buildFnsKnd1151156Xml } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, formatDateIsoInTimeZone } from "@dental/shared/time/clinicTime";
import { isPlainRecord } from "../../lib/apiResponseHandler";
import {
	parseClinicInfo,
	parseDiagnosesList,
	parseDoctorInfo,
	parsePatientInfo,
	parseProceduresList,
	parseToothStatesRecord,
	parseToothSurfacesRecord,
} from "./journalData/outboxRowMapper";
import {
	type EgiszDentalCdaPayload,
	generateEgiszDentalCdaXml,
	generateFnsTaxCertificatePrintHtml,
	generateForm043uPrintHtml,
	validateXmlStructure,
} from "./egiszRemdEngine";
import type { UseEgiszRemdStateProps } from "./remdState/remdStateTypes";
import { useClinicalSemdState } from "./remdState/useClinicalSemdState";
import { useFnsTaxState } from "./remdState/useFnsTaxState";

function parseXmlDocTypeCode(raw: unknown): EgiszDentalCdaPayload["docTypeCode"] | undefined {
	switch (raw) {
		case "101":
		case "102":
		case "105":
		case "302":
		case "303":
		case "108":
			return raw;
		default:
			return undefined;
	}
}

function toPartialCdaPayload(raw: unknown): { payload: Partial<EgiszDentalCdaPayload> | undefined; visitId: string | undefined } {
	if (!isPlainRecord(raw)) return { payload: undefined, visitId: undefined };
	const docTypeCode = parseXmlDocTypeCode(raw.docTypeCode);
	const encounterRaw = raw.encounterDate;
	const nextVisitRaw = raw.nextVisitDate;
	const clinic = parseClinicInfo(raw.clinic);
	const doctor = parseDoctorInfo(raw.doctor);
	const patient = parsePatientInfo(raw.patient);
	const toothStates = parseToothStatesRecord(raw.toothStates);
	const toothSurfaces = parseToothSurfacesRecord(raw.toothSurfaces);
	const diagnoses = parseDiagnosesList(raw.diagnoses);
	const procedures = parseProceduresList(raw.procedures);
	const encounterDate =
		typeof encounterRaw === "string" || encounterRaw instanceof Date ? encounterRaw : undefined;
	const nextVisitDate =
		typeof nextVisitRaw === "string" || nextVisitRaw instanceof Date ? nextVisitRaw : undefined;
	return {
		visitId: typeof raw.visitId === "string" ? raw.visitId : undefined,
		payload: {
			...(docTypeCode !== undefined ? { docTypeCode } : {}),
			...(typeof raw.documentUuid === "string" ? { documentUuid: raw.documentUuid } : {}),
			...(typeof raw.documentVersion === "number" ? { documentVersion: raw.documentVersion } : {}),
			...(encounterDate !== undefined ? { encounterDate } : {}),
			...(clinic !== undefined ? { clinic } : {}),
			...(doctor !== undefined ? { doctor } : {}),
			...(patient !== undefined ? { patient } : {}),
			...(typeof raw.complaints === "string" ? { complaints: raw.complaints } : {}),
			...(typeof raw.anamnesisMorbi === "string" ? { anamnesisMorbi: raw.anamnesisMorbi } : {}),
			...(typeof raw.anamnesisVitae === "string" ? { anamnesisVitae: raw.anamnesisVitae } : {}),
			...(toothStates !== undefined ? { toothStates } : {}),
			...(toothSurfaces !== undefined ? { toothSurfaces } : {}),
			...(diagnoses !== undefined ? { diagnoses } : {}),
			...(procedures !== undefined ? { procedures } : {}),
			...(typeof raw.treatmentProtocolDescription === "string"
				? { treatmentProtocolDescription: raw.treatmentProtocolDescription }
				: {}),
			...(typeof raw.recommendations === "string" ? { recommendations: raw.recommendations } : {}),
			...(nextVisitDate !== undefined ? { nextVisitDate } : {}),
		},
	};
}

export type { UseEgiszRemdStateProps } from "./remdState/remdStateTypes";

export function useEgiszRemdState({
	initialPayload,
	initialXmlPayload,
	initialFnsPayload,
	activeDocType,
	doctorSig,
	moSig,
}: UseEgiszRemdStateProps) {
	const parsedXml = toPartialCdaPayload(initialXmlPayload);
	const effectivePayload = initialPayload ?? parsedXml.payload;

	const clinical = useClinicalSemdState(effectivePayload, doctorSig, moSig, parsedXml.visitId);
	const fns = useFnsTaxState(initialFnsPayload, clinical.clinic, clinical.doctor, doctorSig, moSig);

	const generatedXml = useMemo(() => {
		if (activeDocType === "cda_semd") {
			return generateEgiszDentalCdaXml(clinical.semdPayload);
		}
		const p = fns.fnsPayload;
		const parseFio = (name: string) => {
			const parts = (name || "").trim().split(/\s+/);
			return { family: parts[0] || "", given: parts[1] || "", patronymic: parts.slice(2).join(" ") || undefined };
		};
		const code1Kop = p.payments.filter((x) => x.serviceCode !== "2").reduce((acc, x) => acc + (x.amountKopecks || 0), 0);
		const code2Kop = p.payments.filter((x) => x.serviceCode === "2").reduce((acc, x) => acc + (x.amountKopecks || 0), 0);
		const relCode: string | undefined = p.patient.relationshipCode;
		const patientKinshipCode: "1" | "2" | "3" | "4" | "5" =
			relCode === "2" || relCode === "3" || relCode === "4" || relCode === "5"
				? relCode
				: "1";
		const rawTaxOfficeDigits = (p.clinic.taxOfficeCode ?? "").replace(/\D/g, "");
		const taxInspectionCode = /^\d{4}$/.test(rawTaxOfficeDigits) ? rawTaxOfficeDigits : "";
		const fnsResult = buildFnsKnd1151156Xml({
			taxInspectionCode,
			documentDate: typeof p.documentDate === "string" ? p.documentDate.slice(0, 10) : formatDateIsoInTimeZone(p.documentDate, DEFAULT_CLINIC_TIMEZONE),
			taxYear: p.taxYear,
			documentNumber: p.documentNumber,
			clinic: {
				inn: p.clinic.inn,
				kpp: p.clinic.kpp,
				ogrn: p.clinic.ogrn,
				name: p.clinic.name,
				isIndividualEntrepreneur: p.clinic.inn.replace(/\D/g, "").length === 12,
			},
			payer: {
				fullName: parseFio(p.taxpayer.fullName),
				inn: p.taxpayer.inn,
				snils: p.taxpayer.snils,
				birthDate: p.taxpayer.birthDate || "",
			},
			patient: {
				patientKinshipCode,
				fullName: parseFio(p.patient.fullName),
				birthDate: p.patient.birthDate,
				snils: p.patient.snils,
			},
			expenses: {
				code1AmountKopecks: code1Kop,
				code2AmountKopecks: code2Kop,
			},
			signatory: {
				signatoryRole: "1",
				fullName: parseFio(p.signer.fullName),
			},
		});
		return fnsResult.xmlContent;
	}, [activeDocType, clinical.semdPayload, fns.fnsPayload]);

	const xmlValidation = useMemo(() => validateXmlStructure(generatedXml), [generatedXml]);
	const activePreflight = activeDocType === "cda_semd" ? clinical.cdaPreflightReport : fns.fnsPreflightReport;

	const printableHtml = useMemo(() => {
		return activeDocType === "cda_semd"
			? generateForm043uPrintHtml(clinical.semdPayload)
			: generateFnsTaxCertificatePrintHtml(fns.fnsPayload);
	}, [activeDocType, clinical.semdPayload, fns.fnsPayload]);

	return {
		semdDocCode: clinical.semdDocCode, setSemdDocCode: clinical.setSemdDocCode,
		clinic: clinical.clinic, doctor: clinical.doctor, setDoctor: clinical.setDoctor,
		patient: clinical.patient, setPatient: clinical.setPatient,
		complaints: clinical.complaints, setComplaints: clinical.setComplaints,
		anamnesisMorbi: clinical.anamnesisMorbi, setAnamnesisMorbi: clinical.setAnamnesisMorbi,
		anamnesisVitae: clinical.anamnesisVitae, toothStates: clinical.toothStates,
		setToothStates: clinical.setToothStates, toothSurfaces: clinical.toothSurfaces,
		diagnoses: clinical.diagnoses, procedures: clinical.procedures,
		treatmentDesc: clinical.treatmentDesc, recommendations: clinical.recommendations,
		nextVisitDate: clinical.nextVisitDate,
		taxDocNumber: fns.taxDocNumber, setTaxDocNumber: fns.setTaxDocNumber,
		taxYear: fns.taxYear, setTaxYear: fns.setTaxYear,
		taxpayerName: fns.taxpayerName, setTaxpayerName: fns.setTaxpayerName,
		taxpayerInn: fns.taxpayerInn, setTaxpayerInn: fns.setTaxpayerInn,
		taxpayerSnils: fns.taxpayerSnils, setTaxpayerSnils: fns.setTaxpayerSnils,
		taxpayerBirthDate: fns.taxpayerBirthDate, taxpayerPassport: fns.taxpayerPassport,
		taxPatientName: fns.taxPatientName, setTaxPatientName: fns.setTaxPatientName,
		taxPatientSnils: fns.taxPatientSnils, setTaxPatientSnils: fns.setTaxPatientSnils,
		taxRelCode: fns.taxRelCode, setTaxRelCode: fns.setTaxRelCode,
		taxPayments: fns.taxPayments, setTaxPayments: fns.setTaxPayments,
		taxSignerName: fns.taxSignerName, setTaxSignerName: fns.setTaxSignerName,
		taxSignerPos: fns.taxSignerPos,
		selectedTooth: clinical.selectedTooth, setSelectedTooth: clinical.setSelectedTooth,
		semdPayload: clinical.semdPayload, fnsPayload: fns.fnsPayload,
		cdaPreflightReport: clinical.cdaPreflightReport, fnsPreflightReport: fns.fnsPreflightReport,
		activePreflight, generatedXml, xmlValidation, printableHtml,
		handleUpdateToothStatus: clinical.handleUpdateToothStatus,
		handleAddDiagnosis: clinical.handleAddDiagnosis,
		handleRemoveDiagnosis: clinical.handleRemoveDiagnosis,
		handleAddProcedure: clinical.handleAddProcedure,
		handleRemoveProcedure: clinical.handleRemoveProcedure,
		handleAddTaxPayment: fns.handleAddTaxPayment,
		handleRemoveTaxPayment: fns.handleRemoveTaxPayment,
		handleUpdateTaxPaymentAmount: fns.handleUpdateTaxPaymentAmount,
	};
}
