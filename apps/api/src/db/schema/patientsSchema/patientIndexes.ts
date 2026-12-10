import { isNotNull, sql } from "drizzle-orm";
import { index, type pgTable } from "drizzle-orm/pg-core";

type ExtraColumn = NonNullable<Parameters<NonNullable<Parameters<typeof pgTable>[2]>>[0][string]>;

export interface PatientTableColumns {
	readonly id: ExtraColumn;
	readonly organizationId: ExtraColumn;
	readonly createdAt: ExtraColumn;
	readonly fullName: ExtraColumn;
	readonly phone: ExtraColumn;
	readonly status: ExtraColumn;
	readonly familyGroupId: ExtraColumn;
	readonly mergedIntoPatientId: ExtraColumn;
	readonly homeClinicId?: ExtraColumn;
}

/**
 * Индексы базовой таблицы patients (PostgreSQL 18).
 * Оптимизированы для строгой мультитенантности (tenant_id / organization_id),
 * фильтрации по статусу, быстрого поиска по номеру телефона
 * и триграммного pg_trgm GIN поиска по ФИО, контактам и документам.
 */
export function getPatientTableIndexes(table: PatientTableColumns) {
	return {
		idxPatientsOrgCreatedDesc: index("idx_patients_org_created_desc").on(
			table.organizationId,
			table.createdAt.desc(),
		),
		idxPatientsFullNameTrgm: index("idx_patients_full_name_trgm").using(
			"gin",
			sql`${table.fullName} gin_trgm_ops`,
		),
		idxPatientsPhoneTrgm: index("idx_patients_phone_trgm").using(
			"gin",
			sql`${table.phone} gin_trgm_ops`,
		),
		idxPatientsPhoneDigitsTrgm: index("idx_patients_phone_digits_trgm").using(
			"gin",
			sql`(regexp_replace(coalesce(${table.phone}, ''), '\\D', '', 'g')) gin_trgm_ops`,
		),
		idxPatientsSearchTrgmGin: index("idx_patients_search_trgm_gin").using(
			"gin",
			sql`(coalesce(${table.fullName}, '') || ' ' || coalesce(${table.phone}, '') || ' ' || regexp_replace(coalesce(${table.phone}, ''), '\\D', '', 'g') || ' ' || coalesce(email, '') || ' ' || coalesce(public.dente_date_iso_immutable(birth_date), '') || ' ' || coalesce(administrative_profile->>'snils', '') || ' ' || coalesce(administrative_profile->>'insurancePolicyNumber', '') || ' ' || coalesce(administrative_profile->>'cardNumber', '') || ' ' || cast(${table.id} as text)) gin_trgm_ops`,
		),
		idxPatientsOrgPhone: index("idx_patients_org_phone").on(
			table.organizationId,
			table.phone,
		),
		idxPatientsOrgStatus: index("idx_patients_org_status").on(
			table.organizationId,
			table.status,
		),
		idxPatientsFamilyGroup: index("idx_patients_family_group_id").on(
			table.familyGroupId,
		),
		patientsMergedIntoIdx: index("patients_merged_into_idx")
			.on(table.mergedIntoPatientId)
			.where(isNotNull(table.mergedIntoPatientId)),
		...(table.homeClinicId
			? {
					idxPatientsHomeClinicId: index("idx_patients_home_clinic_id").on(
						table.homeClinicId,
					),
				}
			: {}),
	};
}
