import type { PatientAdministrativeProfile } from "@dental/shared";
import { and, asc, eq } from "drizzle-orm";
import { patients as inMemoryPatients } from "../../sampleData.js";
import { normalizePatientAdministrativeProfile } from "../../utils/patientAdministrativeProfile.js";
import { withTenantWriteCtx } from "../rls.js";
import * as schema from "../schema.js";
import { useInMemory } from "./patientSearchCore.js";
import type { PatientConsentRecordInput } from "./types.js";

function toPlainObject(value: unknown): Record<string, unknown> {
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		return {};
	}
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(value)) {
		out[k] = v;
	}
	return out;
}

export async function recordPatientConsentInDb(
	organizationId: string,
	patientId: string,
	input: PatientConsentRecordInput,
) {
	const now = input.signedAt ? new Date(input.signedAt) : new Date();
	const consentKind = input.code || input.templateKey || "informed_consent";

	if (useInMemory()) {
		const patient = inMemoryPatients.find(
			(p) => p.id === patientId && p.organizationId === organizationId,
		);
		if (!patient) return null;

		const currentProfile = patient.administrativeProfile;
		const currentConsentAudit =
			(currentProfile?.consentSignatures as Record<string, unknown> | undefined) ?? {};
		const updatedAudit = {
			...currentConsentAudit,
			[consentKind]: {
				consentId: consentKind,
				...input,
				signedAtIso: now.toISOString(),
			},
		};
		patient.administrativeProfile = normalizePatientAdministrativeProfile({
			...(currentProfile ?? {}),
			consentSignatures: updatedAudit,
		});
		patient.updatedAt = now.toISOString();

		return {
			success: true,
			consentId: consentKind,
			integrityHash: input.integrityHash,
			signedAtIso: now.toISOString(),
		};
	}

	const saved = await withTenantWriteCtx(organizationId, async (tx) => {
		const [patientRow] = await tx
			.select()
			.from(schema.patients)
			.where(
				and(
					eq(schema.patients.id, patientId),
					eq(schema.patients.organizationId, organizationId),
				),
			)
			.orderBy(asc(schema.patients.id))
			.limit(1)
			.for("update");

		if (!patientRow) return false;

		const currentProfile = toPlainObject(patientRow.administrativeProfile);
		const currentConsentAudit = toPlainObject(
			Reflect.get(currentProfile, "consentSignatures"),
		);
		const updatedAudit = {
			...currentConsentAudit,
			[consentKind]: {
				consentId: consentKind,
				...input,
				signedAtIso: now.toISOString(),
			},
		};

		// 1. Insert into patientConsents table
		await tx.insert(schema.patientConsents).values({
			organizationId,
			patientId,
			kind: consentKind,
			grantedAt: now,
		});

		// 2. Update patient's administrativeProfile.consentSignatures
		await tx
			.update(schema.patients)
			.set({
				administrativeProfile: {
					...currentProfile,
					consentSignatures: updatedAudit,
				} as Partial<PatientAdministrativeProfile>,
				updatedAt: now,
			})
			.where(
				and(
					eq(schema.patients.id, patientId),
					eq(schema.patients.organizationId, organizationId),
				),
			);

		return true;
	});

	if (!saved) return null;

	return {
		success: true,
		consentId: consentKind,
		integrityHash: input.integrityHash,
		signedAtIso: now.toISOString(),
	};
}
