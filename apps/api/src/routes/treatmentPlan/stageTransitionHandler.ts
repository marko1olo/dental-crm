import { and, asc, eq } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { isValidUuid } from "@dental/shared";
import { withTenantWriteCtx, type TenantDb } from "../../db/rls.js";
import { treatmentPlans } from "../../db/schema.js";
import { resolveVerifiedActorUserId } from "../../security/resolveVerifiedActorUserId.js";
import { TreatmentPlanRouteError } from "./treatmentPlanRouteError.js";
import {
	isTreatmentPlanStatus,
	transitionTreatmentPlanStatusTx,
	type TreatmentPlanStatus,
} from "./handlers/mutations/treatmentPlanStatusMachine.js";

export const stageTransitionSchema = z.object({
	targetStage: z
		.enum([
			"requires_budget",
			"awaiting_decision",
			"no_appointment",
			"in_progress_abandoned",
			"completed",
		])
		.optional(),
	status: z.enum(["Draft", "Active", "Approved", "Completed", "Rejected"]).optional(),
	reason: z.string().max(255).optional(),
}).strict();

function readStringRouteParam(params: unknown, key: string): string {
	if (typeof params !== "object" || params === null) return "";
	const raw = Reflect.get(params, key);
	return typeof raw === "string" ? raw : "";
}

export async function handleStageTransition(
	request: FastifyRequest,
	reply: FastifyReply,
	organizationId: string,
	tx?: TenantDb,
	planIdParam?: string,
	actorUserIdParam?: string | null | undefined,
) {
	const id = (planIdParam ?? readStringRouteParam(request.params, "id")).trim();
	if (!isValidUuid(id)) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректный идентификатор плана лечения.",
		});
	}
	const parsed = stageTransitionSchema.safeParse(request.body);
	if (!parsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректные параметры перемещения плана лечения: " + parsed.error.issues.map((i) => i.message).join("; "),
			issues: parsed.error.issues,
		});
	}

	const { targetStage, status, reason } = parsed.data;

	const run = async (executor: TenantDb) => {
		const [existing] = await executor
			.select({
				id: treatmentPlans.id,
				name: treatmentPlans.name,
				status: treatmentPlans.status,
			})
			.from(treatmentPlans)
			.where(and(eq(treatmentPlans.id, id), eq(treatmentPlans.organizationId, organizationId)))
			.orderBy(asc(treatmentPlans.id))
			.for("update")
			.limit(1);

		if (!existing) {
			return { kind: "not_found" as const };
		}

		let targetStatus: TreatmentPlanStatus;
		if (status && isTreatmentPlanStatus(status)) {
			targetStatus = status;
		} else if (targetStage) {
			switch (targetStage) {
				case "requires_budget":
					targetStatus = "Draft";
					break;
				case "awaiting_decision":
					targetStatus = "Active";
					break;
				case "no_appointment":
					targetStatus = "Approved";
					break;
				case "in_progress_abandoned":
					targetStatus = isTreatmentPlanStatus(existing.status) ? existing.status : "Active";
					break;
				case "completed":
					targetStatus = "Completed";
					break;
				default:
					targetStatus = "Active";
			}
		} else {
			targetStatus = isTreatmentPlanStatus(existing.status) ? existing.status : "Active";
		}

		const actorUserId = await resolveVerifiedActorUserId(
			executor,
			organizationId,
			actorUserIdParam,
			request,
		);

		const transition = await transitionTreatmentPlanStatusTx(executor, {
			organizationId,
			planId: id,
			targetStatus,
			curatorFunnelStage: targetStage,
			auditAction: "TREATMENT_PLAN_STAGE_TRANSITION",
			auditReason: `План лечения «${existing.name}» перемещён в статус ${targetStatus} (этап: ${targetStage || "custom"})${reason ? `: ${reason}` : ""}`,
			actorUserId,
			emitPlanUpdatedEvent: true,
			log: request.log,
		});

		if (transition.notFound) {
			return { kind: "not_found" as const };
		}

		const { updatedPlan: plan, createdInvoice: invoice, voidedInvoiceIds } = transition;

		const responsePayload: Record<string, unknown> = {
			success: true,
			status: targetStatus,
			newStage: targetStage,
			newStatus: targetStatus,
			plan,
			invoice,
			createdInvoice: invoice,
			...(voidedInvoiceIds.length > 0 ? { voidedInvoiceIds } : {}),
		};

		return { responsePayload, plan };
	};

	const result = tx ? await run(tx) : await withTenantWriteCtx(organizationId, run);

	if (result && "kind" in result && result.kind === "not_found") {
		throw new TreatmentPlanRouteError(
			404,
			"TreatmentPlanNotFound",
			"План лечения не найден.",
		);
	}

	if (!result || !("plan" in result) || !result.plan) {
		return reply.code(500).send({
			error: "UpdateFailed",
			message: "Не удалось переместить план лечения",
		});
	}

	return reply.code(200).send(result.responsePayload);
}
