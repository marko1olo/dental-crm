import { and, asc, eq, inArray, notInArray, or, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { isValidUuid, kopecksToRubles } from "@dental/shared";
import { onTenantTxCommit, withTenantWriteCtx, type TenantDb } from "../../db/rls.js";
import {
	auditEvents,
	patientInvoices,
	payments,
	treatmentItems,
	treatmentPlans,
} from "../../db/schema.js";
import { wsBroker } from "../../services/websocketBroker.js";
import { cancelRejectedPlanTierLedgerItems } from "./handlers/mutations/planLedgerSync.js";
import { resolveVerifiedActorUserId } from "../../security/resolveVerifiedActorUserId.js";
import { TreatmentPlanRouteError } from "./treatmentPlanRouteError.js";
import {
	createInvoiceForApprovedPlan,
	type CreatedInvoiceSummary,
} from "./handlers/mutations/statusTreatmentPlanHandler.js";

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

	const VALID_STATUSES = ["Draft", "Active", "Approved", "Completed", "Rejected"] as const;
	type TreatmentPlanStatus = (typeof VALID_STATUSES)[number];
	function isValidStatus(val: string): val is TreatmentPlanStatus {
		return VALID_STATUSES.some((s) => s === val);
	}

	const run = async (executor: TenantDb) => {
		const [existing] = await executor
			.select()
			.from(treatmentPlans)
			.where(and(eq(treatmentPlans.id, id), eq(treatmentPlans.organizationId, organizationId)))
			.orderBy(asc(treatmentPlans.id))
			.for("update")
			.limit(1);

		if (!existing) {
			return { kind: "not_found" as const };
		}

		let targetStatus: TreatmentPlanStatus;
		if (status && isValidStatus(status)) {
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
					targetStatus = "Active";
					break;
				case "completed":
					targetStatus = "Completed";
					break;
				default:
					targetStatus = "Active";
			}
		} else {
			targetStatus = isValidStatus(existing.status) ? existing.status : "Active";
		}

		const now = new Date();
		const updatePayload: Partial<typeof treatmentPlans.$inferInsert> = {
			status: targetStatus,
			updatedAt: now,
		};
		if (targetStage) {
			updatePayload.curatorFunnelStage = targetStage;
		}
		if (targetStatus === "Approved" && !existing.approvedAt) {
			updatePayload.approvedAt = now;
		}

		const isRollingBackApproved =
			existing.status === "Approved" &&
			(targetStatus === "Draft" || targetStatus === "Active" || targetStatus === "Rejected");
		let voidedInvoiceIds: string[] = [];

		if (isRollingBackApproved) {
			const linkedInvoices = await executor
				.select({
					id: patientInvoices.id,
					status: patientInvoices.status,
					paidAt: patientInvoices.paidAt,
				})
				.from(patientInvoices)
				.where(
					and(
						eq(patientInvoices.organizationId, organizationId),
						eq(patientInvoices.patientId, existing.patientId),
						eq(patientInvoices.treatmentPlanId, id),
						notInArray(patientInvoices.status, ["voided", "cancelled"]),
					),
				)
				.orderBy(asc(patientInvoices.id))
				.limit(100)
				.for("update");

			if (linkedInvoices.length > 0) {
				const invoiceIds = linkedInvoices.map((inv) => inv.id);
				const paidRows = await executor
					.select({ id: payments.id })
					.from(payments)
					.where(
						and(
							eq(payments.organizationId, organizationId),
							inArray(payments.invoiceId, invoiceIds),
							eq(payments.status, "paid"),
						),
					)
					.limit(1);

				const hasPaidInvoice =
					paidRows.length > 0 ||
					linkedInvoices.some(
						(inv) =>
							inv.status === "paid" ||
							inv.status === "partially_paid" ||
							inv.paidAt !== null,
					);

				if (hasPaidInvoice) {
					throw new TreatmentPlanRouteError(
						409,
						"PlanHasPaidInvoice",
						"Нельзя откатить утверждённый план: по нему уже есть оплаченный или частично оплаченный счёт. Сначала оформите возврат.",
					);
				}

				const voided = await executor
					.update(patientInvoices)
					.set({
						status: "voided",
						updatedAt: now,
						isSynced: false,
						version: sql`${patientInvoices.version} + 1`,
					})
					.where(
						and(
							eq(patientInvoices.organizationId, organizationId),
							inArray(patientInvoices.id, invoiceIds),
						),
					)
					.returning({ id: patientInvoices.id });
				voidedInvoiceIds = voided.map((v) => v.id);
			}

			const rollbackItemStatus = targetStatus === "Rejected" ? "cancelled" : "proposed";
			await executor
				.update(treatmentItems)
				.set({
					status: rollbackItemStatus,
				})
				.where(
					and(
						eq(treatmentItems.organizationId, organizationId),
						eq(treatmentItems.patientId, existing.patientId),
						eq(treatmentItems.status, "approved"),
						sql`${treatmentItems.visitId} IS NULL`,
						or(
							eq(treatmentItems.treatmentPlanId, id),
							sql`${treatmentItems.treatmentPlanItemId} IN (SELECT id FROM treatment_plan_items_new WHERE plan_id = ${id} AND organization_id = ${organizationId})`,
						),
					),
				);
		}

		const [plan] = await executor
			.update(treatmentPlans)
			.set(updatePayload)
			.where(and(eq(treatmentPlans.id, id), eq(treatmentPlans.organizationId, organizationId)))
			.returning();

		if (!plan) {
			return null;
		}

		let invoice: CreatedInvoiceSummary | null = null;

		if (targetStatus === "Approved") {
			await executor
				.update(treatmentItems)
				.set({
					status: "approved",
					treatmentPlanId: id,
				})
				.where(
					and(
						eq(treatmentItems.organizationId, organizationId),
						eq(treatmentItems.patientId, existing.patientId),
						eq(treatmentItems.status, "proposed"),
						or(
							eq(treatmentItems.treatmentPlanId, id),
							sql`${treatmentItems.treatmentPlanItemId} IN (SELECT id FROM treatment_plan_items_new WHERE plan_id = ${id} AND organization_id = ${organizationId})`,
						),
					),
				);

			await cancelRejectedPlanTierLedgerItems(executor, {
				organizationId,
				patientId: existing.patientId,
				approvedPlanId: id,
				planGroupId: existing.planGroupId,
			});

			invoice = await createInvoiceForApprovedPlan(executor, {
				organizationId,
				patientId: existing.patientId,
				planId: id,
				planName: plan.name || "Комплексный план лечения",
				planTotalPriceRub: kopecksToRubles(plan.totalPriceKopecks ?? 0n),
				discountMode: plan.discountMode,
				planDiscountPercent: plan.planDiscountPercent ? Number(plan.planDiscountPercent) : 0,
				planDiscountRub: kopecksToRubles(plan.planDiscountKopecks ?? 0n),
				planDiscountKopecks: plan.planDiscountKopecks != null ? BigInt(plan.planDiscountKopecks) : null,
				totalPriceKopecks: plan.totalPriceKopecks != null ? BigInt(plan.totalPriceKopecks) : null,
			});
		}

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
			action: "TREATMENT_PLAN_STAGE_TRANSITION",
			reason: `План лечения «${plan.name}» перемещён в статус ${targetStatus} (этап: ${targetStage || "custom"})${reason ? `: ${reason}` : ""}`,
		});

		const patientId = existing.patientId;
		onTenantTxCommit(() => {
			wsBroker.broadcastToOrganization(organizationId, {
				type: "TREATMENT_PLAN_UPDATED",
				payload: {
					planId: id,
					status: targetStatus,
					stage: targetStage,
					updatedAt: now.toISOString(),
				},
			});

			for (const voidedInvoiceId of voidedInvoiceIds) {
				wsBroker.broadcastToOrganization(organizationId, {
					type: "INVOICE_UPDATED",
					payload: {
						invoiceId: voidedInvoiceId,
						patientId,
						status: "voided",
					},
				});
			}

			if (invoice) {
				wsBroker.broadcastToOrganization(organizationId, {
					type: "INVOICE_CREATED",
					payload: {
						invoiceId: invoice.id,
						invoiceNumber: invoice.invoiceNumber,
						patientId,
						patientName: invoice.patientName,
						totalAmountRub: invoice.totalAmountRub,
						status: "draft",
					},
				});
			}
		});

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
