import { withTenantWriteCtx, type TenantDb } from "../../../db/rls.js";
import {
	applyLabOrderMutationTx,
	type LabOrderMutationActor,
	type LabOrderMutationResult,
	type NormalizedLabOrderMutationInput,
} from "../ordersCrudModules/labOrderMutationCore.js";
import type { LabPortalTokenSecurityDeps } from "../portalModules/labPortalTokenSecurity.js";
import type { LabOrderPatchBody } from "./labOrderPatchSchema.js";

export type PatchDbResult = LabOrderMutationResult;
export type LabOrderPatchActor = LabOrderMutationActor;

function toNormalizedPatchInput(
	body: LabOrderPatchBody,
	targetStatus: string | undefined,
): NormalizedLabOrderMutationInput {
	const providedKeys = Object.entries(body)
		.filter(([, value]) => value !== undefined)
		.map(([key]) => key);
	const effectiveDueDate =
		body.dueDate !== undefined ? body.dueDate : body.deliveryDate;

	return {
		providedKeys,
		rawTargetStatus: targetStatus,
		rawStatusField: body.status,
		stage: body.stage,
		fittingAppointmentId: body.fittingAppointmentId,
		laboratoryId: body.laboratoryId,
		dueDateRaw: effectiveDueDate,
		replaceClinicalNotes: body.clinicalNotes,
		appendNoteText: body.notes,
		frameworkTrialDate: body.frameworkTrialDate,
		ceramicTrialDate: body.ceramicTrialDate,
		labComments: body.labComments,
		attachedImageUrl: body.attachedImageUrl,
		isWarrantyFlag: Boolean(body.isWarranty) || Boolean(body.isRemake),
		explicitIsWarranty: body.isWarranty,
		warrantyLiabilityType: body.warrantyLiabilityType,
		remakeReason: body.remakeReason,
		expressMode: body.expressMode,
		defaultEventNotes: `Смена этапа: ${body.stage || targetStatus || ""}`,
	};
}

export async function executeLabOrderPatchTx(
	tx: TenantDb,
	orgId: string,
	id: string,
	body: LabOrderPatchBody,
	targetStatus: string | undefined,
	securityDeps?: LabPortalTokenSecurityDeps,
	actor?: LabOrderPatchActor,
): Promise<PatchDbResult> {
	return applyLabOrderMutationTx(
		tx,
		orgId,
		id,
		toNormalizedPatchInput(body, targetStatus),
		securityDeps,
		actor,
	);
}

export async function executeLabOrderPatch(
	orgId: string,
	id: string,
	body: LabOrderPatchBody,
	targetStatus: string | undefined,
	actor?: LabOrderPatchActor,
): Promise<PatchDbResult> {
	return await withTenantWriteCtx(orgId, async (tx) => {
		return executeLabOrderPatchTx(tx, orgId, id, body, targetStatus, undefined, actor);
	});
}
