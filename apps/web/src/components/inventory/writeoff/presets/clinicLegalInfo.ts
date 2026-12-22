import { isDemoShowcaseMode } from "../../../../utils/demoModeEngine.js";

export interface ClinicLegalInfo {
	readonly clinicNameRu: string;
	readonly okpoCode: string;
	readonly ogrn: string;
	readonly inn: string;
	readonly kpp: string;
	readonly addressRu: string;
	readonly chiefDoctorFullName: string;
	readonly chiefDoctorPosition: string;
	readonly headNurseFullName: string;
	readonly headNursePosition: string;
}

export const EMPTY_CLINIC_LEGAL_INFO: ClinicLegalInfo = {
	clinicNameRu: "",
	okpoCode: "",
	ogrn: "",
	inn: "",
	kpp: "",
	addressRu: "",
	chiefDoctorFullName: "",
	chiefDoctorPosition: "Главный врач",
	headNurseFullName: "",
	headNursePosition: "Главная медицинская сестра",
};

const DEMO_CLINIC_LEGAL_INFO: ClinicLegalInfo = {
	clinicNameRu: "ООО «Стоматологическая клиника ДЕНТЕ»",
	okpoCode: "49201948",
	ogrn: "1187746123456",
	inn: "7704456789",
	kpp: "770401001",
	addressRu: "",
	chiefDoctorFullName: "Кузнецов Михаил Сергеевич",
	chiefDoctorPosition: "Главный врач",
	headNurseFullName: "Смирнова Анна Викторовна",
	headNursePosition: "Главная медицинская сестра",
};

export function getDefaultClinicLegalInfo(
	includeDemo: boolean = isDemoShowcaseMode(),
): ClinicLegalInfo {
	return includeDemo ? DEMO_CLINIC_LEGAL_INFO : EMPTY_CLINIC_LEGAL_INFO;
}

export const DEFAULT_CLINIC_LEGAL_INFO: ClinicLegalInfo = new Proxy(
	EMPTY_CLINIC_LEGAL_INFO,
	{
		get(_target, prop) {
			return Reflect.get(getDefaultClinicLegalInfo(), prop);
		},
		has(_target, prop) {
			return Reflect.has(getDefaultClinicLegalInfo(), prop);
		},
		ownKeys() {
			return Reflect.ownKeys(getDefaultClinicLegalInfo());
		},
		getOwnPropertyDescriptor(_target, prop) {
			return Reflect.getOwnPropertyDescriptor(getDefaultClinicLegalInfo(), prop);
		},
	},
);
