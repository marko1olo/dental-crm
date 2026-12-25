import {
	CANONICAL_5STAGE_LAB_PIPELINE,
	CANONICAL_7STAGE_LAB_PIPELINE,
	ROLE_METADATA_REGISTRY,
	generateUuidV7,
	isValidUuid,
	labPipelineStageKeySchema,
	normalizeStaffRoleStrict,
} from "@dental/shared";
import { and, asc, eq } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { TenantTxRunner } from "../../../core/routeFactories.js";
import { onTenantTxCommit, type TenantDb, withTenantWriteCtx } from "../../../db/rls.js";
import { labOrderEvents, labOrders, users } from "../../../db/schema.js";
import { getRequestIdentity } from "../../../security/identity.js";
import { requireVerifiedPrincipal } from "../../../security/unifiedAuthPerimeter.js";
import { wsBroker } from "../../../services/websocketBroker.js";
import { extractIdempotencyKey } from "../../../utils/httpIdempotency.js";
import { evaluateLabClinicalAccess } from "../ordersCrudRoutes.js";

export type ResolvedLabEventActorType =
	| "clinic_doctor"
	| "clinic_assistant"
	| "dental_technician"
	| "clinic_staff";

export interface ResolvedLabEventActor {
	readonly actorId: string | null;
	readonly actorType: ResolvedLabEventActorType;
	readonly actorName: string;
}

export function resolveLabActorTypeForRole(
	rawRole: string | null | undefined,
): ResolvedLabEventActorType {
	const normalized = (rawRole ?? "").trim().toLowerCase();
	if (
		normalized === "assistant" ||
		normalized === "senior_nurse" ||
		normalized === "nurse" ||
		normalized === "head_nurse"
	) {
		return "clinic_assistant";
	}
	if (normalized === "dental_technician" || normalized === "lab_technician") {
		return "dental_technician";
	}
	const granular = normalizeStaffRoleStrict(normalized);
	if (granular === "doctor" || granular === "head_doctor" || granular === "owner") {
		return "clinic_doctor";
	}
	return "clinic_staff";
}

export async function resolveLabEventActor(
	request: FastifyRequest,
	tx: TenantDb,
	orgId: string,
	fallbackRole?: string | null,
): Promise<ResolvedLabEventActor> {
	const identity = getRequestIdentity(request);
	const reqUser = request.user;
	const rawRole = identity.role ?? reqUser?.role ?? fallbackRole ?? null;
	const actorType = resolveLabActorTypeForRole(rawRole);

	const rawUserId =
		identity.userId ?? (typeof reqUser?.id === "string" ? reqUser.id : null);
	const actorId = rawUserId && isValidUuid(rawUserId) ? rawUserId : null;

	const tokenFullName =
		typeof identity.fullName === "string" && identity.fullName.trim().length > 0
			? identity.fullName.trim()
			: typeof reqUser?.fullName === "string" && reqUser.fullName.trim().length > 0
				? reqUser.fullName.trim()
				: null;

	if (tokenFullName) {
		return { actorId, actorType, actorName: tokenFullName };
	}

	if (actorId) {
		const [userRow] = await tx
			.select({ fullName: users.fullName })
			.from(users)
			.where(and(eq(users.id, actorId), eq(users.organizationId, orgId)))
			.limit(1);
		if (userRow?.fullName && userRow.fullName.trim().length > 0) {
			return { actorId, actorType, actorName: userRow.fullName.trim() };
		}
	}

	const granularRole = normalizeStaffRoleStrict(rawRole);
	const roleTitle = granularRole ? ROLE_METADATA_REGISTRY[granularRole].title : null;
	return {
		actorId,
		actorType,
		actorName: roleTitle ?? "Кабинет клиники",
	};
}

const pipelineStageBodySchema = z.object({
	stage: labPipelineStageKeySchema,
	notes: z.string().trim().max(1000).optional().nullable(),
	scheduledDate: z.string().optional().nullable(),
}).strict();

type PipelineStageDefinition = {
	shortTitleRu: string;
	titleRu: string;
	id: string;
	step: number;
	descriptionRu: string;
	badgeClass: string;
	iconName: string;
};

const PIPELINE_STAGE_MAP = new Map<string, PipelineStageDefinition>([
	...Object.entries(CANONICAL_5STAGE_LAB_PIPELINE),
	...Object.entries(CANONICAL_7STAGE_LAB_PIPELINE),
]);

export async function handleUpdatePipelineStage(
	request: FastifyRequest,
	reply: FastifyReply,
	ctx?: { organizationId?: string; tx?: TenantDb; runWriteTx?: TenantTxRunner },
) {
	let orgId = ctx?.organizationId;
	if (!orgId) {
		const principal = await requireVerifiedPrincipal(request, reply, "clinical.write", {
			allowClinicTokenWithoutStaff: true,
		});
		if (!principal) return;
		orgId = principal.organizationId;
	}

	const { staffRole, evalAccess } = evaluateLabClinicalAccess(request);
	if (!evalAccess.hasClinicalAccess) {
		return reply.code(403).send({
			error: "PermissionDenied",
			permission: "clinical.lab_order.write",
			role: staffRole,
			message: `Отказ в обновлении клинического этапа ЗТЛ: ${evalAccess.reason}`,
		});
	}

	const rawIdempotencyKey = extractIdempotencyKey(request);

	let idempotencyKey = rawIdempotencyKey?.trim();
	if (!idempotencyKey) {
		idempotencyKey = generateUuidV7();
	} else if (!isValidUuid(idempotencyKey)) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7).",
		});
	}
	if (typeof reply.header === "function") {
		reply.header("Idempotency-Key", idempotencyKey);
	}

	const rawId =
		typeof request.params === "object" && request.params !== null && "id" in request.params
			? request.params.id
			: undefined;
	const id = typeof rawId === "string" ? rawId : "";
	if (!isValidUuid(id)) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректный идентификатор заказа ЗТЛ (ожидается UUID).",
		});
	}
	const parsed = pipelineStageBodySchema.safeParse(request.body);
	if (!parsed.success) {
		return reply.code(400).send({
			error: "InvalidPipelineStage",
			message: "Недопустимый этап зуботехнического цикла (ожидается канонический этап ЗТЛ).",
		});
	}

	const { stage, notes, scheduledDate } = parsed.data;
	const stageDef =
		PIPELINE_STAGE_MAP.get(stage) ||
		{ id: stage, step: 1, titleRu: stage, shortTitleRu: stage, descriptionRu: "", badgeClass: "", iconName: "layers" };

	const runStageTx = async (tx: TenantDb) => {
		const [existing] = await tx
			.select()
			.from(labOrders)
			.where(and(eq(labOrders.id, id), eq(labOrders.organizationId, orgId)))
			.orderBy(asc(labOrders.id))
			.for("update")
			.limit(1);

		if (!existing) return { kind: "not_found" as const };
		if (existing.isLockedInstalled || existing.status === "completed" || existing.status === "cancelled") {
			return { kind: "locked_or_terminal" as const, currentStatus: existing.status };
		}

		let dbStatus = existing.status;
		if (stage === "impression_scan") dbStatus = "sent";
		else if (stage === "cad_modeling" || stage === "framework_production") dbStatus = "in_progress";
		else if (stage === "framework_fitting") dbStatus = "fitting";
		else if (stage === "ceramic_glazing" || stage === "ceramic_layering") dbStatus = "in_progress";
		else if (stage === "otk_control") dbStatus = "ready";
		else if (stage === "clinic_delivery" || stage === "ready_fixation") dbStatus = "ready_in_clinic";

		const now = new Date();
		const [updated] = await tx
			.update(labOrders)
			.set({
				status: dbStatus,
				stage: stage,
				clinicalNotes: notes ? `${existing.clinicalNotes ? `${existing.clinicalNotes}\n` : ""}[${stageDef.shortTitleRu}]: ${notes}` : existing.clinicalNotes,
				dueDate: scheduledDate ? new Date(scheduledDate) : existing.dueDate,
				updatedAt: now,
			})
			.where(and(eq(labOrders.id, id), eq(labOrders.organizationId, orgId)))
			.returning();

		const actor = await resolveLabEventActor(request, tx, orgId, staffRole);

		await tx.insert(labOrderEvents).values({
			organizationId: orgId,
			labOrderId: id,
			milestone: stage,
			actorType: actor.actorType,
			actorId: actor.actorId,
			actorName: actor.actorName,
			notes: notes ?? null,
		});

		return { kind: "ok" as const, updated };
	};
	const result = ctx?.tx
		? await runStageTx(ctx.tx)
		: await (ctx?.runWriteTx ?? ((fn) => withTenantWriteCtx(orgId, fn)))(runStageTx);

	if (result.kind === "not_found") {
		return reply.code(404).send({
			error: "LabOrderNotFound",
			message: "Заказ-наряд ЗТЛ не найден.",
		});
	}
	if (result.kind === "locked_or_terminal") {
		return reply.code(409).send({
			error: "InvalidStateTransition",
			message: `Нельзя перевести закрытый заказ ЗТЛ из статуса «${result.currentStatus}» на этап «${stage}».`,
		});
	}

	onTenantTxCommit(() => {
		wsBroker.broadcastToOrganization(orgId, {
			type: "LAB_ORDER_UPDATED",
			payload: { orderId: id, stage },
		});
	});

	return reply.send({
		success: true,
		data: result.updated,
		stage,
		stageDefinition: stageDef,
		order: result.updated,
	});
}
