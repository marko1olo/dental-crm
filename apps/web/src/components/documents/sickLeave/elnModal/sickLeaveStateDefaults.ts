import type {
	SickLeaveFormState,
	SickLeavePatientData,
	IncapacityPeriod,
} from "../sickLeaveElnEngine";
import {
	calculateSickLeaveDates,
	generateElnNumber,
} from "../sickLeaveElnEngine";
import { useDocumentBrandingStore } from "../../../../store/documentBrandingStore";
import type { SickLeaveElnModalProps } from "./types";

export function createInitialSickLeaveState(props: SickLeaveElnModalProps, todayStr: string) {
	const initDates = calculateSickLeaveDates(todayStr, 5);
	const initialPeriod: IncapacityPeriod = {
		id: 'p-1',
		dateFrom: initDates.dateFrom,
		dateTo: initDates.dateTo,
		doctorSpecialty: props.initialDoctorSpecialty || 'Врач-стоматолог-хирург',
		doctorFio: props.initialDoctorFio || '',
		doctorSnils: props.initialDoctorSnils || '',
		doctorRole: 'attending'
	};

	// Реквизиты клиники — только из настроек тенанта (documentBrandingStore, S76 [CLINIC]);
	// нет данных — честные пустые поля, врач видит, что реквизиты не заполнены в настройках.
	// getState(): снапшот на момент создания черновика — createInitialSickLeaveState не React-хук.
	const branding = useDocumentBrandingStore.getState();
	const initialForm: SickLeaveFormState = {
		elnNumber: generateElnNumber(),
		issueDate: todayStr,
		isDuplicate: false,
		reasonCode: '01',
		regimeType: 'ambulatory',
		icd10Code: props.initialIcd10Code || 'K10.2',
		diagnosisText: props.initialDiagnosisText || 'Острый гнойный периостит нижней челюсти',
		periods: [initialPeriod],
		closingCode: '31',
		workResumeDate: initDates.workResumeDate,
		isVkRequired: false,
		organizationName: branding.clinicLegalName?.trim() || branding.clinicName?.trim() || "",
		organizationOgrn: branding.clinicOgrn?.trim() || "",
		organizationAddress: branding.clinicAddress?.trim() || "",
		medicalLicenceNumber: branding.licenseNumber?.trim() || ""
	};

	const initialPatient: SickLeavePatientData = {
		patientFio: props.initialPatientName || '',
		patientBirthDate: props.initialPatientBirthDate || '',
		patientGender: props.initialPatientGender || 'male',
		patientSnils: props.initialPatientSnils || '',
		patientOmsNumber: '',
		patientPassport: '',
		employerName: props.initialEmployerName || '',
		isPrimaryWorkplace: true,
		patientPhone: ''
	};

	return { initialForm, initialPatient };
}
