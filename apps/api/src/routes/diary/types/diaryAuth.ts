export interface DiarySignerPrincipalExtra {
	readonly clinicalRole?: string | null | undefined;
	readonly canSignMedicalRecords?: boolean | undefined;
	readonly isMedicalWorker?: boolean | undefined;
}

const CLINICAL_SIGNER_ROLES = new Set([
	"doctor",
	"owner",
	"head_doctor",
	"chief_doctor",
	"chiefdoctor",
	"cmo",
	"therapist",
	"surgeon",
	"orthopedist",
	"orthodontist",
	"periodontist",
	"implantologist",
	"hygienist",
	"radiologist",
]);

/**
 * Проверяет, имеет ли пользователь право подписывать, блокировать и исправлять дневник приёма.
 * Согласовано с политикой врачебной тайны (medicalSecrecyWarden):
 * - явный isMedicalWorker === false закрывает подписание/ревизию;
 * - голая роль "admin" без клинической роли / canSignMedicalRecords НЕ приравнивается к врачу.
 */
export function isDoctorOrClinicalSigner(
	role: string,
	extra?: DiarySignerPrincipalExtra | undefined,
): boolean {
	const normalized = (role || "").trim().toLowerCase();
	if (extra?.isMedicalWorker === false) {
		return false;
	}
	if (CLINICAL_SIGNER_ROLES.has(normalized)) {
		return true;
	}
	if (normalized === "admin") {
		const clinicalRole = extra?.clinicalRole?.trim().toLowerCase() ?? "";
		return Boolean(
			extra?.canSignMedicalRecords === true ||
			(clinicalRole && CLINICAL_SIGNER_ROLES.has(clinicalRole)),
		);
	}
	return false;
}
