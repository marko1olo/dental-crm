import type { ClinicLegalRequisites } from "@dental/shared";

/**
 * Demo-only clinic legal requisites for showcase / preset patient cabinet profiles.
 * Never use outside explicit `isDemoShowcaseMode()` or demo preset modules.
 */
export const DEMO_CLINIC_LEGAL_REQUISITES: ClinicLegalRequisites = {
	clinicFullName: "Общество с ограниченной ответственностью «ДЕНТЕ СТОМАТОЛОГИЯ»",
	clinicBrandName: "DENTE Стоматологическая Клиника",
	clinicAddress: "",
	clinicPhone: "+7 (495) 777-22-33",
	clinicEmail: "info@dente-clinic.ru",
	clinicInn: "7707441122",
	clinicKpp: "770701001",
	clinicOgrn: "1217700554433",
	medicalLicenseNumber: "ЛО41-01137-77/00368421",
	medicalLicenseDate: "12 октября 2021 г.",
	medicalLicenseIssuer: "Департамент здравоохранения города Москвы",
	chiefDoctorFullName: "Барабаш Сергей Владимирович",
};
