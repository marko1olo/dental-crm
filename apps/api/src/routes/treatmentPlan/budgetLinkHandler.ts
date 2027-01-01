import { createHash } from "node:crypto";
import { and, eq, isNull, ne } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { onTenantTxCommit, withTenantWriteCtx, type TenantDb } from "../../db/rls.js";
import { auditEvents, portalBudgetTokens, treatmentPlans } from "../../db/schema.js";
import { PortalBudgetService } from "../../services/portalBudgetService.js";
import { wsBroker } from "../../services/websocketBroker.js";
import { isValidUuid } from "@dental/shared";
import { resolveVerifiedActorUserId } from "../../security/resolveVerifiedActorUserId.js";
import { TreatmentPlanRouteError } from "./treatmentPlanRouteError.js";

function readStringRouteParam(params: unknown, key: string): string {
	if (typeof params !== "object" || params === null) return "";
	const raw = Reflect.get(params, key);
	return typeof raw === "string" ? raw : "";
}

export async function handleCreateBudgetLink(
	request: FastifyRequest,
	reply: FastifyReply,
	organizationId: string,
	tx?: TenantDb,
	planIdParam?: string,
	actorUserIdParam?: string | null | undefined,
) {
	const planId = (planIdParam ?? readStringRouteParam(request.params, "id")).trim();
	if (!planId || !isValidUuid(planId)) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Идентификатор плана лечения должен быть валидным UUID.",
		});
	}

	const run = async (executor: TenantDb) => {
		const [plan] = await executor
			.select({
				id: treatmentPlans.id,
				name: treatmentPlans.name,
				status: treatmentPlans.status,
				patientId: treatmentPlans.patientId,
				doctorId: treatmentPlans.doctorId,
			})
			.from(treatmentPlans)
			.where(and(eq(treatmentPlans.id, planId), eq(treatmentPlans.organizationId, organizationId)))
			.limit(1);

		if (!plan) {
			return null;
		}

		// F41 (R21 P2): регенерация по запросу гасит прежние активные ссылки плана —
		// старая ссылка деактивируется (410), выпускается новая со сроком (TTL из сервиса).
		// Уже подписанные сметы не трогаем — подпись юридически значима.
		await executor
			.update(portalBudgetTokens)
			.set({ status: "revoked", validUntil: new Date(), updatedAt: new Date() })
			.where(
				and(
					eq(portalBudgetTokens.planId, plan.id),
					eq(portalBudgetTokens.organizationId, organizationId),
					ne(portalBudgetTokens.status, "revoked"),
					isNull(portalBudgetTokens.signedAt),
				),
			);

		const gen = await PortalBudgetService.generateBudgetPortalToken({
			planId: plan.id,
			organizationId,
			patientId: plan.patientId,
			doctorId: plan.doctorId || undefined,
			authMethod: "phone_last4",
			tx: executor,
		});

		const shareUrl = gen.shareUrl;
		const tokenHashPrefix = createHash("sha256")
			.update(gen.token, "utf8")
			.digest("hex")
			.slice(0, 12);
		const tokenMasked = `...${gen.token.slice(-6)}`;

		const actorUserId = await resolveVerifiedActorUserId(
			executor,
			organizationId,
			actorUserIdParam,
			request,
		);

		await executor.insert(auditEvents).values({
			organizationId,
			actorUserId,
			entityType: "treatment_plan",
			entityId: plan.id,
			action: "BUDGET_LINK_GENERATED",
			reason: `Выпущена публичная ссылка на смету (ref: ${tokenMasked}, hash: ${tokenHashPrefix}, действует до ${gen.expiresAt ?? "не указано"})`,
		});

		onTenantTxCommit(() => {
			wsBroker.broadcastToOrganization(organizationId, {
				type: "TREATMENT_PLAN_BUDGET_LINK_CREATED",
				payload: {
					planId: plan.id,
					tokenHashPrefix,
					tokenMasked,
					expiresAt: gen.expiresAt,
				},
			});
		});

		return {
			success: true,
			token: gen.token,
			shareUrl,
			publicUrl: shareUrl,
			expiresAt: gen.expiresAt,
		};
	};

	const result = tx ? await run(tx) : await withTenantWriteCtx(organizationId, run);
	if (!result) {
		throw new TreatmentPlanRouteError(
			404,
			"TreatmentPlanNotFound",
			"План лечения не найден.",
		);
	}

	return reply.code(200).send(result);
}
