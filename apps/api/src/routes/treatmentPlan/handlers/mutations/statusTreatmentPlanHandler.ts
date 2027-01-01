import { and, asc, eq, or, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { formatKopecksToRubles, isValidUuid, kopecksToRubles } from "@dental/shared";
import { requireSafeKopecksNumber } from "../../../../core/safeJson.js";
import { onTenantTxCommit, withTenantWriteCtx, type TenantDb } from "../../../../db/rls.js";
import {
	auditEvents,
	treatmentItems,
	treatmentPlans,
} from "../../../../db/schema.js";
import { wsBroker } from "../../../../services/websocketBroker.js";
import { extractIdempotencyKey } from "../../../../utils/httpIdempotency.js";
import { resolveVerifiedActorUserId } from "../../../../security/resolveVerifiedActorUserId.js";
import { TreatmentPlanRouteError } from "../../treatmentPlanRouteError.js";
import {
	createInvoiceForApprovedPlan,
	type CreatedInvoiceSummary,
} from "./planApprovedInvoiceService.js";
import { cancelRejectedPlanTierLedgerItems } from "./planLedgerSync.js";
import { updateTreatmentPlanStatusSchema } from "./schemas.js";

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
		const [planToLock] = await executor
			.select()
			.from(treatmentPlans)
			.where(and(eq(treatmentPlans.id, id), eq(treatmentPlans.organizationId, organizationId)))
			.orderBy(asc(treatmentPlans.id))
			.for("no key update")
			.limit(1);

		if (!planToLock) {
			return { notFound: true as const, approvedPlan: null, createdInvoice: null };
		}

		let invoice: CreatedInvoiceSummary | null = null;
		const [updated] = await executor
			.update(treatmentPlans)
			.set({
				status: "Approved",
				approvedAt: planToLock.approvedAt ?? new Date(),
				alternativeTier: explicitSelectedTier ?? planToLock.alternativeTier ?? null,
				updatedAt: new Date(),
			})
			.where(and(eq(treatmentPlans.id, id), eq(treatmentPlans.organizationId, organizationId)))
			.returning();

		if (updated) {
			await executor
				.update(treatmentItems)
				.set({
					status: "approved",
					treatmentPlanId: id,
				})
				.where(
					and(
						eq(treatmentItems.organizationId, organizationId),
						eq(treatmentItems.patientId, planToLock.patientId),
						eq(treatmentItems.status, "proposed"),
						or(
							eq(treatmentItems.treatmentPlanId, id),
							sql`${treatmentItems.treatmentPlanItemId} IN (SELECT id FROM treatment_plan_items_new WHERE plan_id = ${id} AND organization_id = ${organizationId})`,
						),
					),
				);

			await cancelRejectedPlanTierLedgerItems(executor, {
				organizationId,
				patientId: planToLock.patientId,
				approvedPlanId: id,
				planGroupId: planToLock.planGroupId,
			});

			const approvedTotalKopecksSafe = requireSafeKopecksNumber(
				updated.totalPriceKopecks,
				"treatment_plans.total_price_kopecks",
			);
			const approvedDiscountKopecksSafe = requireSafeKopecksNumber(
				updated.planDiscountKopecks,
				"treatment_plans.plan_discount_kopecks",
			);

			invoice = await createInvoiceForApprovedPlan(executor, {
				organizationId,
				patientId: planToLock.patientId,
				planId: id,
				planName: updated.name || "Комплексный план лечения",
				planTotalPriceRub: kopecksToRubles(approvedTotalKopecksSafe),
				discountMode: updated.discountMode,
				planDiscountPercent: updated.planDiscountPercent ? Number(updated.planDiscountPercent) : 0,
				planDiscountRub: kopecksToRubles(approvedDiscountKopecksSafe),
				planDiscountKopecks: updated.planDiscountKopecks != null ? BigInt(updated.planDiscountKopecks) : null,
				totalPriceKopecks: updated.totalPriceKopecks != null ? BigInt(updated.totalPriceKopecks) : null,
			});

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
				entityId: id,
				action: "TREATMENT_PLAN_APPROVED",
				reason: `План лечения «${updated.name}» утверждён (сумма: ${formatKopecksToRubles(approvedTotalKopecksSafe)})`,
			});
		}

		if (invoice) {
			const createdInv = invoice;
			const targetPatientId = planToLock.patientId;
			onTenantTxCommit(() => {
				try {
					wsBroker.broadcastToOrganization(organizationId, {
						type: "INVOICE_CREATED",
						payload: {
							invoiceId: createdInv.id,
							invoiceNumber: createdInv.invoiceNumber,
							patientId: targetPatientId,
							patientName: createdInv.patientName,
							totalAmountRub: createdInv.totalAmountRub,
							status: "draft",
						},
					});
				} catch (wsErr) {
					request.log.warn({ err: wsErr }, "WebSocket broadcast failed for INVOICE_CREATED from plan approval");
				}
			});
		}

		return { notFound: false as const, approvedPlan: updated, createdInvoice: invoice, patientId: planToLock.patientId };
	};

	const approveResult = tx ? await runApprove(tx) : await withTenantWriteCtx(organizationId, runApprove);

	if (approveResult.notFound) {
		throw new TreatmentPlanRouteError(
			404,
			"TreatmentPlanNotFound",
			"План лечения не найден.",
		);
	}

	const { approvedPlan, createdInvoice } = approveResult;

	if (!approvedPlan) {
		return reply.code(500).send({
			error: "ApproveFailed",
			message: "Не удалось утвердить план лечения",
		});
	}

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
	const isApproved = status.toLowerCase() === "approved";
	const selectedTier = parsed.data.selectedTier || parsed.data.alternativeTier;

	const runStatus = async (executor: TenantDb) => {
		let invoice: CreatedInvoiceSummary | null = null;
		const [planToLock] = await executor
			.select()
			.from(treatmentPlans)
			.where(and(eq(treatmentPlans.id, id), eq(treatmentPlans.organizationId, organizationId)))
			.orderBy(asc(treatmentPlans.id))
			.for("no key update")
			.limit(1);

		if (!planToLock) {
			return { notFound: true as const, updatedPlan: null, createdInvoice: null };
		}

		const [updated] = await executor
			.update(treatmentPlans)
			.set({
				status,
				...(isApproved ? { approvedAt: planToLock.approvedAt ?? new Date() } : {}),
				...(selectedTier ? { alternativeTier: selectedTier } : {}),
				updatedAt: new Date(),
			})
			.where(and(eq(treatmentPlans.id, id), eq(treatmentPlans.organizationId, organizationId)))
			.returning();

		if (updated && isApproved) {
			await executor
				.update(treatmentItems)
				.set({
					status: "approved",
					treatmentPlanId: id,
				})
				.where(
					and(
						eq(treatmentItems.organizationId, organizationId),
						eq(treatmentItems.patientId, planToLock.patientId),
						eq(treatmentItems.status, "proposed"),
						or(
							eq(treatmentItems.treatmentPlanId, id),
							sql`${treatmentItems.treatmentPlanItemId} IN (SELECT id FROM treatment_plan_items_new WHERE plan_id = ${id} AND organization_id = ${organizationId})`,
						),
					),
				);

			await cancelRejectedPlanTierLedgerItems(executor, {
				organizationId,
				patientId: planToLock.patientId,
				approvedPlanId: id,
				planGroupId: planToLock.planGroupId,
			});

			invoice = await createInvoiceForApprovedPlan(executor, {
				organizationId,
				patientId: planToLock.patientId,
				planId: id,
				planName: updated.name || "Комплексный план лечения",
				planTotalPriceRub: kopecksToRubles(
					requireSafeKopecksNumber(
						updated.totalPriceKopecks,
						"treatment_plans.total_price_kopecks",
					),
				),
				discountMode: updated.discountMode,
				planDiscountPercent: updated.planDiscountPercent ? Number(updated.planDiscountPercent) : 0,
				planDiscountRub: kopecksToRubles(
					requireSafeKopecksNumber(
						updated.planDiscountKopecks,
						"treatment_plans.plan_discount_kopecks",
					),
				),
				planDiscountKopecks: updated.planDiscountKopecks != null ? BigInt(updated.planDiscountKopecks) : null,
				totalPriceKopecks: updated.totalPriceKopecks != null ? BigInt(updated.totalPriceKopecks) : null,
			});
		}

		if (updated) {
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
				entityId: id,
				action: isApproved ? "TREATMENT_PLAN_APPROVED" : "TREATMENT_PLAN_STATUS_CHANGED",
				reason: `Статус плана лечения «${updated.name || updated.title}» изменен на «${status}»`,
			});
		}

		if (invoice) {
			const createdInv = invoice;
			const targetPatientId = planToLock.patientId;
			onTenantTxCommit(() => {
				try {
					wsBroker.broadcastToOrganization(organizationId, {
						type: "INVOICE_CREATED",
						payload: {
							invoiceId: createdInv.id,
							invoiceNumber: createdInv.invoiceNumber,
							patientId: targetPatientId,
							patientName: createdInv.patientName,
							totalAmountRub: createdInv.totalAmountRub,
							status: "draft",
						},
					});
				} catch (wsErr) {
					request.log.warn({ err: wsErr }, "WebSocket broadcast failed for INVOICE_CREATED from plan status change");
				}
			});
		}

		return { notFound: false as const, updatedPlan: updated, createdInvoice: invoice, patientId: planToLock.patientId };
	};

	const statusResult = tx ? await runStatus(tx) : await withTenantWriteCtx(organizationId, runStatus);

	if (statusResult.notFound) {
		throw new TreatmentPlanRouteError(
			404,
			"TreatmentPlanNotFound",
			"План лечения не найден.",
		);
	}

	const { updatedPlan, createdInvoice } = statusResult;

	if (!updatedPlan) {
		return reply.code(500).send({
			error: "UpdateStatusFailed",
			message: "Не удалось обновить статус плана лечения.",
		});
	}

	return reply.code(200).send({
		success: true,
		plan: updatedPlan,
		invoice: createdInvoice,
		createdInvoice,
	});
}
