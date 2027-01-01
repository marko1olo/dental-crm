import type { PatientAdministrativeProfile } from "@dental/shared";
import { and, asc, eq } from "drizzle-orm";
import { withTenantWriteCtx, type TenantDb } from "../../db/rls.js";
import { auditEvents, patients, treatmentPlans, users } from "../../db/schema.js";
import type { UpdateCuratorStagePayload } from "./curatorTypes.js";

export interface CuratorStageResult {
	readonly success: boolean;
	readonly error?: string;
}

async function applyCuratorStageInTx(
	tx: TenantDb,
	orgId: string,
	payload: UpdateCuratorStagePayload,
	actorUserId?: string | null,
): Promise<CuratorStageResult> {
	const [patient] = await tx
		.select({ id: patients.id, profile: patients.administrativeProfile })
		.from(patients)
		.where(and(eq(patients.id, payload.patientId), eq(patients.organizationId, orgId)))
		.orderBy(asc(patients.id))
		.for("no key update");

	if (!patient) {
		return { success: false, error: "PatientNotFound" };
	}

	if (payload.curatorId) {
		const [curator] = await tx
			.select({ id: users.id, isActive: users.isActive })
			.from(users)
			.where(and(eq(users.id, payload.curatorId), eq(users.organizationId, orgId)))
			.limit(1);
		if (!curator) {
			return { success: false, error: "CuratorNotFound" };
		}
		if (!curator.isActive) {
			return { success: false, error: "CuratorInactive" };
		}
	}

	if (payload.treatmentPlanId) {
		const [plan] = await tx
			.select({ id: treatmentPlans.id })
			.from(treatmentPlans)
			.where(
				and(
					eq(treatmentPlans.id, payload.treatmentPlanId),
					eq(treatmentPlans.organizationId, orgId),
					eq(treatmentPlans.patientId, payload.patientId),
				),
			)
			.limit(1);
		if (!plan) {
			return { success: false, error: "TreatmentPlanNotFound" };
		}
	}

	const existingProfile: Partial<PatientAdministrativeProfile> = patient.profile ?? {};
	const nowIso = new Date().toISOString();
	const existingPlanStages = existingProfile.curatorPlanStages ?? {};
	const prevForPlan = payload.treatmentPlanId ? existingPlanStages[payload.treatmentPlanId] : undefined;
	const prevStage = prevForPlan?.stage ?? existingProfile.curatorFunnelStage ?? null;
	const prevCuratorId = prevForPlan?.curatorId ?? existingProfile.curatorId ?? null;

	const updatedPlanStages: NonNullable<PatientAdministrativeProfile["curatorPlanStages"]> = {
		...existingPlanStages,
	};
	if (payload.treatmentPlanId) {
		updatedPlanStages[payload.treatmentPlanId] = {
			stage: payload.stage,
			updatedAt: nowIso,
			notes: payload.notes !== undefined ? payload.notes : (prevForPlan?.notes ?? null),
			curatorId: payload.curatorId !== undefined ? payload.curatorId : (prevForPlan?.curatorId ?? null),
		};
	}

	const updatedProfile: Partial<PatientAdministrativeProfile> = {
		...existingProfile,
		curatorFunnelStage: payload.stage,
		curatorStageUpdatedAt: nowIso,
		curatorPlanStages: updatedPlanStages,
		...(payload.notes !== undefined ? { curatorNotes: payload.notes } : {}),
		...(payload.curatorId !== undefined ? { curatorId: payload.curatorId } : {}),
	};

	await tx
		.update(patients)
		.set({ administrativeProfile: updatedProfile })
		.where(and(eq(patients.id, payload.patientId), eq(patients.organizationId, orgId)));

	await tx.insert(auditEvents).values({
		organizationId: orgId,
		actorUserId: actorUserId ?? null,
		entityType: payload.treatmentPlanId ? "treatment_plan" : "patient",
		entityId: payload.treatmentPlanId ?? payload.patientId,
		action: "curator.stage_updated",
		reason: JSON.stringify({
			patientId: payload.patientId,
			treatmentPlanId: payload.treatmentPlanId ?? null,
			fromStage: prevStage,
			toStage: payload.stage,
			prevCuratorId,
			curatorId: payload.curatorId !== undefined ? payload.curatorId : prevCuratorId,
			notesUpdated: payload.notes !== undefined,
		}),
	});

	return { success: true };
}

export async function persistCuratorStageInDb(
	orgId: string,
	payload: UpdateCuratorStagePayload,
	existingTx?: TenantDb,
	actorUserId?: string | null,
): Promise<CuratorStageResult> {
	if (existingTx) {
		return applyCuratorStageInTx(existingTx, orgId, payload, actorUserId);
	}
	return await withTenantWriteCtx(orgId, (tx) =>
		applyCuratorStageInTx(tx, orgId, payload, actorUserId),
	);
}
