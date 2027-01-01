import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { isValidUuid } from "@dental/shared";
import { withTenantWriteCtx, type TenantDb } from "../../../../db/rls.js";
import { extractIdempotencyKey } from "../../../../utils/httpIdempotency.js";
import { resolveVerifiedActorUserId } from "../../../../security/resolveVerifiedActorUserId.js";
import { TreatmentPlanRouteError } from "../../treatmentPlanRouteError.js";
import {
	createInvoiceForApprovedPlan,
	type CreatedInvoiceSummary,
} from "./planApprovedInvoiceService.js";
import { updateTreatmentPlanStatusSchema } from "./schemas.js";
import {
	approveTreatmentPlanTx,
	transitionTreatmentPlanStatusTx,
} from "./treatmentPlanStatusMachine.js";

export type { CreatedInvoiceSummary };
export { createInvoiceForApprovedPlan };

const approveTreatmentPlanBodySchema = z.object({
	selectedTier: z.string().trim().optional(),
	alternativeTier: z.string().trim().optional(),
}).strict();

function readStringRouteParam(params: unknown, key: string): string {
	if (typeof params !== "object" || params === null) return "";
	const raw = Reflect.get(params, key);
	return typeof raw === "string" ? raw : "";
}

/**
 * statusTreatmentPlanHandler.ts — Утверждение, смена статуса и жизненный цикл плана лечения.
 * Мандат 8b/8zi: строгое транзакционное управление статусами с обновлением книги лечения.
 */
export async function handleApproveTreatmentPlan(
	request: FastifyRequest,
	reply: FastifyReply,
	organizationId: string,
	tx?: TenantDb,
	planIdParam?: string,
	actorUserIdParam?: string | null | undefined,
) {
	const idempotencyKey = extractIdempotencyKey(request);
	if (idempotencyKey) {
		if (!isValidUuid(idempotencyKey)) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7).",
			});
		}
		reply.header("Idempotency-Key", idempotencyKey);
	}

	const id = (planIdParam ?? readStringRouteParam(request.params, "id")).trim();
	if (!isValidUuid(id)) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректный идентификатор плана лечения.",
		});
	}

	const parsed = approveTreatmentPlanBodySchema.safeParse(request.body ?? {});
	if (!parsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректные параметры утверждения плана лечения.",
			issues: parsed.error.issues,
		});
	}
	const explicitSelectedTier =
		(parsed.data.selectedTier && parsed.data.selectedTier.length > 0 ? parsed.data.selectedTier : undefined) ||
		(parsed.data.alternativeTier && parsed.data.alternativeTier.length > 0 ? parsed.data.alternativeTier : undefined);

	const runApprove = async (executor: TenantDb) => {
		const actorUserId = await resolveVerifiedActorUserId(
			executor,
			organizationId,
			actorUserIdParam,
			request,
		);
		return approveTreatmentPlanTx(executor, {
			organizationId,
			planId: id,
			selectedTier: explicitSelectedTier,
			actorUserId,
			log: request.log,
		});
	};

	const approveResult = tx ? await runApprove(tx) : await withTenantWriteCtx(organizationId, runApprove);

	if (approveResult.notFound) {
		throw new TreatmentPlanRouteError(
			404,
			"TreatmentPlanNotFound",
			"План лечения не найден.",
		);
	}

	const { updatedPlan: approvedPlan, createdInvoice } = approveResult;

	return reply.code(200).send({
		success: true,
		plan: approvedPlan,
		invoice: createdInvoice,
		createdInvoice,
	});
}

export async function handleUpdateTreatmentPlanStatus(
	request: FastifyRequest,
	reply: FastifyReply,
	organizationId: string,
	tx?: TenantDb,
	planIdParam?: string,
	actorUserIdParam?: string | null | undefined,
) {
	const idempotencyKey = extractIdempotencyKey(request);
	if (idempotencyKey) {
		if (!isValidUuid(idempotencyKey)) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7).",
			});
		}
		reply.header("Idempotency-Key", idempotencyKey);
	}

	const id = (planIdParam ?? readStringRouteParam(request.params, "id")).trim();
	if (!isValidUuid(id)) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректный идентификатор плана лечения.",
		});
	}

	const parsed = updateTreatmentPlanStatusSchema.safeParse(request.body);
	if (!parsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректные параметры статуса плана лечения: " + parsed.error.issues.map((i) => i.message).join("; "),
			issues: parsed.error.issues,
		});
	}
	const status = parsed.data.status;
	const selectedTier = parsed.data.selectedTier || parsed.data.alternativeTier;

	const runStatus = async (executor: TenantDb) => {
		const actorUserId = await resolveVerifiedActorUserId(
			executor,
			organizationId,
			actorUserIdParam,
			request,
		);
		return transitionTreatmentPlanStatusTx(executor, {
			organizationId,
			planId: id,
			targetStatus: status,
			selectedTier,
			actorUserId,
			auditAction: status === "Approved" ? "TREATMENT_PLAN_APPROVED" : "TREATMENT_PLAN_STATUS_CHANGED",
			log: request.log,
		});
	};

	const statusResult = tx ? await runStatus(tx) : await withTenantWriteCtx(organizationId, runStatus);

	if (statusResult.notFound) {
		throw new TreatmentPlanRouteError(
			404,
			"TreatmentPlanNotFound",
			"План лечения не найден.",
		);
	}

	const { updatedPlan, createdInvoice, voidedInvoiceIds } = statusResult;

	return reply.code(200).send({
		success: true,
		plan: updatedPlan,
		invoice: createdInvoice,
		createdInvoice,
		...(voidedInvoiceIds.length > 0 ? { voidedInvoiceIds } : {}),
	});
}
