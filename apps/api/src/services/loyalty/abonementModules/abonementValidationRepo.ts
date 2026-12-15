import { and, asc, eq, inArray, or } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import {
	clinics,
	organizations,
	patientRelationships,
	patients,
} from "../../../db/schema.js";
import { resolveClinicLegalInnInTx } from "../../network/networkHelpers.js";
import { AbonementDomainError } from "./abonement.types.js";

export async function assertSellingClinicAndInnInTx(
	tx: TenantDb,
	orgId: string,
	sellingClinicId: string,
): Promise<{ clinicId: string; clinicName: string; sellingLegalInn: string }> {
	const [orgRow] = await tx
		.select({ inn: organizations.inn })
		.from(organizations)
		.where(eq(organizations.id, orgId))
		.limit(1);

	const [clinicRow] = await tx
		.select({ id: clinics.id, legalInn: clinics.legalInn, name: clinics.name })
		.from(clinics)
		.where(and(eq(clinics.id, sellingClinicId), eq(clinics.organizationId, orgId)))
		.orderBy(asc(clinics.id))
		.for("update")
		.limit(1);
	if (!clinicRow) {
		throw new AbonementDomainError(404, "ClinicNotFound", "Филиал продажи не найден");
	}

	const sellingLegalInn = await resolveClinicLegalInnInTx(
		tx,
		orgId,
		clinicRow.id,
		clinicRow.legalInn,
		orgRow?.inn,
	);
	if (!sellingLegalInn) {
		throw new AbonementDomainError(
			400,
			"LegalInnRequired",
			"Для продажи абонемента требуется ИНН юридического лица филиала",
		);
	}
	return { clinicId: clinicRow.id, clinicName: clinicRow.name, sellingLegalInn };
}

export async function assertPatientExistsInTx(
	tx: TenantDb,
	orgId: string,
	patientId: string,
): Promise<void> {
	const [patientRow] = await tx
		.select({ id: patients.id })
		.from(patients)
		.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)))
		.limit(1);
	if (!patientRow) {
		throw new AbonementDomainError(404, "PatientNotFound", "Пациент не найден");
	}
}

export async function assertFamilyAccessInTx(
	tx: TenantDb,
	orgId: string,
	ownerPatientId: string,
	targetPatientId: string,
	allowFamilyMembers: boolean,
): Promise<void> {
	if (targetPatientId === ownerPatientId) return;
	if (!allowFamilyMembers) {
		throw new AbonementDomainError(
			403,
			"FamilyRedemptionForbidden",
			"Семейное списание для этого абонемента запрещено",
		);
	}
	const [rel] = await tx
		.select({ id: patientRelationships.id })
		.from(patientRelationships)
		.where(
			and(
				eq(patientRelationships.organizationId, orgId),
				or(
					and(
						eq(patientRelationships.patientId, ownerPatientId),
						eq(patientRelationships.relatedPatientId, targetPatientId),
					),
					and(
						eq(patientRelationships.patientId, targetPatientId),
						eq(patientRelationships.relatedPatientId, ownerPatientId),
					),
				),
			),
		)
		.limit(1);
	if (!rel) {
		throw new AbonementDomainError(
			403,
			"PatientNotInFamilyGroup",
			"Пациент не подтверждён как член семьи владельца абонемента",
		);
	}
}

export async function lockClinicsAndVerifyInnInTx(
	tx: TenantDb,
	params: {
		orgId: string;
		sellingClinicId: string;
		sellingLegalInn: string;
		redeemingClinicId: string;
	},
): Promise<string> {
	const { orgId, sellingClinicId, sellingLegalInn, redeemingClinicId } = params;
	const clinicIds = Array.from(new Set([sellingClinicId, redeemingClinicId])).sort();
	const clinicRows = await tx
		.select({ id: clinics.id, legalInn: clinics.legalInn, name: clinics.name })
		.from(clinics)
		.where(and(eq(clinics.organizationId, orgId), inArray(clinics.id, clinicIds)))
		.orderBy(asc(clinics.id))
		.for("update");

	const redeemingClinic = clinicRows.find((c) => c.id === redeemingClinicId);
	if (!redeemingClinic) {
		throw new AbonementDomainError(
			404,
			"RedeemingClinicNotFound",
			"Филиал списания не найден",
		);
	}

	const [orgRow] = await tx
		.select({ inn: organizations.inn })
		.from(organizations)
		.where(eq(organizations.id, orgId))
		.limit(1);

	const redeemingLegalInn =
		(await resolveClinicLegalInnInTx(
			tx,
			orgId,
			redeemingClinic.id,
			redeemingClinic.legalInn,
			orgRow?.inn,
		)) ?? "";

	if (!redeemingLegalInn || redeemingLegalInn !== sellingLegalInn) {
		throw new AbonementDomainError(
			409,
			"CrossInnFiscalShield",
			"Списание авансового абонемента между разными юридическими лицами (ИНН) недоступно",
			{
				sellingLegalInn,
				redeemingLegalInn: redeemingLegalInn || null,
				sellingClinicId,
				redeemingClinicId,
			},
		);
	}

	return redeemingLegalInn;
}
