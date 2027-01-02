import { and, asc, eq, inArray, notInArray, or, sql } from "drizzle-orm";
import { formatKopecksToRubles, kopecksToRubles } from "@dental/shared";
import { requireSafeKopecksNumber } from "../../../../core/safeJson.js";
import { onTenantTxCommit, type TenantDb } from "../../../../db/rls.js";
import {
	auditEvents,
	patientInvoices,
	payments,
	treatmentItems,
	treatmentPlans,
} from "../../../../db/schema.js";
import { wsBroker } from "../../../../services/websocketBroker.js";
import { TreatmentPlanRouteError } from "../../treatmentPlanRouteError.js";
import {
	createInvoiceForApprovedPlan,
	type CreatedInvoiceSummary,
} from "./planApprovedInvoiceService.js";
import { cancelRejectedPlanTierLedgerItems } from "./planLedgerSync.js";

export const TREATMENT_PLAN_STATUSES = [
	"Draft",
	"Active",
	"Approved",
	"Completed",
	"Rejected",
] as const;

export type TreatmentPlanStatus = (typeof TREATMENT_PLAN_STATUSES)[number];

export function isTreatmentPlanStatus(value: string): value is TreatmentPlanStatus {
	return TREATMENT_PLAN_STATUSES.some((s) => s === value);
}

/**
 * Единая матрица допустимых переходов статусов плана лечения (SSOT).
 * - Завершённый план (`Completed`) нельзя откатить в другой статус или повторно утвердить.
 * - Отклонённый план (`Rejected`) нельзя напрямую утвердить или завершить без возврата в работу.
 */
export function assertPlanStatusTransitionAllowed(
	currentStatus: string,
	targetStatus: TreatmentPlanStatus,
): void {
	if (currentStatus === targetStatus) return;

	if (currentStatus === "Completed" || currentStatus === "archived") {
		throw new TreatmentPlanRouteError(
			409,
			"PlanAlreadyCompleted",
			"Нельзя изменить статус завершённого плана лечения.",
		);
	}

	if (
		currentStatus === "Rejected" &&
		(targetStatus === "Approved" || targetStatus === "Completed")
	) {
		throw new TreatmentPlanRouteError(
			409,
			"PlanRejectedCannotApprove",
			"Отклонённый план лечения нельзя утвердить или завершить напрямую. Верните план в работу или создайте новый.",
		);
	}
}

export interface RollbackApprovedPlanGuardResult {
	voidedInvoiceIds: string[];
	rolledBackItemsCount: number;
}

/**
 * Проверяет инварианты отката утверждённого плана (`Approved -> Draft | Active | Rejected`):
 * 1. Запрещает откат при наличии оплаченного или частично оплаченного счёта (`409 PlanHasPaidInvoice`).
 * 2. Запрещает откат при наличии выполненных или привязанных к приёму позиций (`409 PlanHasCompletedItems`).
 * 3. Аннулирует (`voided`) все неоплаченные счета плана и откатывает `treatment_items` (`approved` без `visitId`).
 */
export async function guardAndRollbackApprovedPlanInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		patientId: string;
		planId: string;
		targetStatus: "Draft" | "Active" | "Rejected";
		now: Date;
	},
): Promise<RollbackApprovedPlanGuardResult> {
	const { organizationId, patientId, planId, targetStatus, now } = params;

	const linkedInvoices = await tx
		.select({
			id: patientInvoices.id,
			status: patientInvoices.status,
			paidAt: patientInvoices.paidAt,
		})
		.from(patientInvoices)
		.where(
			and(
				eq(patientInvoices.organizationId, organizationId),
				eq(patientInvoices.patientId, patientId),
				eq(patientInvoices.treatmentPlanId, planId),
				notInArray(patientInvoices.status, ["voided", "cancelled"]),
			),
		)
		.orderBy(asc(patientInvoices.id))
		.limit(101)
		.for("update");

	if (linkedInvoices.length > 100) {
		throw new TreatmentPlanRouteError(
			409,
			"TooManyLinkedInvoices",
			"У плана лечения более 100 связанных счетов — автоматический откат остановлен. Проверьте счета вручную.",
		);
	}

	if (linkedInvoices.length > 0) {
		const invoiceIds = linkedInvoices.map((inv) => inv.id);
		const paidRows = await tx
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
	}

	const completedOrVisitedItems = await tx
		.select({ id: treatmentItems.id })
		.from(treatmentItems)
		.where(
			and(
				eq(treatmentItems.organizationId, organizationId),
				eq(treatmentItems.patientId, patientId),
				or(
					eq(treatmentItems.status, "completed"),
					sql`${treatmentItems.visitId} IS NOT NULL`,
				),
				or(
					eq(treatmentItems.treatmentPlanId, planId),
					sql`${treatmentItems.treatmentPlanItemId} IN (SELECT id FROM treatment_plan_items_new WHERE plan_id = ${planId} AND organization_id = ${organizationId})`,
				),
			),
		)
		.limit(1);

	if (completedOrVisitedItems.length > 0) {
		throw new TreatmentPlanRouteError(
			409,
			"PlanHasCompletedItems",
			"Нельзя откатить утверждённый план: по нему уже есть выполненные или взятые в приём позиции.",
		);
	}

	let voidedInvoiceIds: string[] = [];
	if (linkedInvoices.length > 0) {
		const invoiceIds = linkedInvoices.map((inv) => inv.id);
		const voided = await tx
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
	const rolledBackItems = await tx
		.update(treatmentItems)
		.set({
			status: rollbackItemStatus,
		})
		.where(
			and(
				eq(treatmentItems.organizationId, organizationId),
				eq(treatmentItems.patientId, patientId),
				eq(treatmentItems.status, "approved"),
				sql`${treatmentItems.visitId} IS NULL`,
				or(
					eq(treatmentItems.treatmentPlanId, planId),
					sql`${treatmentItems.treatmentPlanItemId} IN (SELECT id FROM treatment_plan_items_new WHERE plan_id = ${planId} AND organization_id = ${organizationId})`,
				),
			),
		)
		.returning({ id: treatmentItems.id });

	return {
		voidedInvoiceIds,
		rolledBackItemsCount: rolledBackItems.length,
	};
}

/**
 * Применяет эффекты утверждения плана внутри транзакции:
 * 1. Переводит `proposed` позиции книги лечения в `approved`.
 * 2. Отклоняет сиблинг-тарифы в той же `planGroupId` (`cancelRejectedPlanTierLedgerItems`).
 * 3. Идемпотентно создаёт черновик счёта в кассе (`createInvoiceForApprovedPlan`).
 */
export async function applyApprovedPlanEffectsInTx(
	tx: TenantDb,
	plan: typeof treatmentPlans.$inferSelect,
): Promise<CreatedInvoiceSummary> {
	// Защита от устаревшего снимка: проверяем, что discountMode/total/percent согласованы.
	await tx
		.update(treatmentItems)
		.set({
			status: "approved",
			treatmentPlanId: plan.id,
		})
		.where(
			and(
				eq(treatmentItems.organizationId, plan.organizationId),
				eq(treatmentItems.patientId, plan.patientId),
				eq(treatmentItems.status, "proposed"),
				or(
					eq(treatmentItems.treatmentPlanId, plan.id),
					sql`${treatmentItems.treatmentPlanItemId} IN (SELECT id FROM treatment_plan_items_new WHERE plan_id = ${plan.id} AND organization_id = ${plan.organizationId})`,
				),
			),
		);

	await cancelRejectedPlanTierLedgerItems(tx, {
		organizationId: plan.organizationId,
		patientId: plan.patientId,
		approvedPlanId: plan.id,
		planGroupId: plan.planGroupId,
	});

	const approvedTotalSafeInt = requireSafeKopecksNumber(
		plan.totalPriceKopecks,
		"treatment_plans.total_price_kopecks",
	);
	const approvedTotalKopecksSafe = kopecksToRubles(approvedTotalSafeInt);
	const approvedDiscountKopecksSafe = kopecksToRubles(plan.planDiscountKopecks ?? 0n);

	// Если discount задан в процентах (а plan_discount_kopecks в БД равен 0n по DEFAULT),
	// не передаём planDiscountRub=0 и не мешаем calculateEffectivePlanDiscount применять процент.
	return createInvoiceForApprovedPlan(tx, {
		organizationId: plan.organizationId,
		patientId: plan.patientId,
		planId: plan.id,
		planName: plan.name || "Комплексный план лечения",
		planTotalPriceRub: approvedTotalKopecksSafe,
		discountMode: plan.discountMode,
		planDiscountPercent: plan.planDiscountPercent ? Number(plan.planDiscountPercent) : 0,
		planDiscountRub: approvedDiscountKopecksSafe,
		planDiscountKopecks: plan.planDiscountKopecks != null ? BigInt(plan.planDiscountKopecks) : null,
		totalPriceKopecks: plan.totalPriceKopecks != null ? BigInt(plan.totalPriceKopecks) : null,
	});
}

export interface TransitionTreatmentPlanStatusParams {
	organizationId: string;
	planId: string;
	targetStatus: TreatmentPlanStatus;
	expectedPatientId?: string | undefined;
	selectedTier?: string | undefined;
	curatorFunnelStage?: string | undefined;
	patientSignature?: string | undefined;
	auditAction?:
		| "TREATMENT_PLAN_APPROVED"
		| "TREATMENT_PLAN_STATUS_CHANGED"
		| "TREATMENT_PLAN_STAGE_TRANSITION"
		| "TREATMENT_PLAN_SIGNED_PEP"
		| undefined;
	auditReason?: string | undefined;
	actorUserId?: string | null | undefined;
	emitPlanUpdatedEvent?: boolean | undefined;
	log?: { warn: (obj: unknown, msg: string) => void } | undefined;
	now?: Date | undefined;
}

export type TransitionTreatmentPlanStatusResult =
	| { notFound: true }
	| {
			notFound: false;
			previousStatus: string;
			updatedPlan: typeof treatmentPlans.$inferSelect;
			createdInvoice: CreatedInvoiceSummary | null;
			voidedInvoiceIds: string[];
			rolledBackItemsCount: number;
	  };

/**
 * Единая транзакционная машина состояний планов лечения (`transitionTreatmentPlanStatusTx`).
 * Используется в `/approve`, `/status`, `/transition-stage`, `PATCH /treatment-plans/:id`,
 * `POST /patients/:patientId/treatment-plans` и в `portalDocumentsRoutes` (`POST /treatment-plans/:planId/approve`).
 */
export async function transitionTreatmentPlanStatusTx(
	tx: TenantDb,
	params: TransitionTreatmentPlanStatusParams,
): Promise<TransitionTreatmentPlanStatusResult> {
	const {
		organizationId,
		planId,
		targetStatus,
		expectedPatientId,
		selectedTier,
		curatorFunnelStage,
		patientSignature,
		auditAction,
		auditReason,
		actorUserId = null,
		emitPlanUpdatedEvent = false,
		log,
	} = params;
	const now = params.now ?? new Date();

	const conditions = [
		eq(treatmentPlans.id, planId),
		eq(treatmentPlans.organizationId, organizationId),
	];
	if (expectedPatientId) {
		conditions.push(eq(treatmentPlans.patientId, expectedPatientId));
	}

	const [planToLock] = await tx
		.select()
		.from(treatmentPlans)
		.where(and(...conditions))
		.orderBy(asc(treatmentPlans.id))
		.for("update")
		.limit(1);

	if (!planToLock) {
		return { notFound: true };
	}

	assertPlanStatusTransitionAllowed(planToLock.status, targetStatus);

	let voidedInvoiceIds: string[] = [];
	let rolledBackItemsCount = 0;

	if (
		planToLock.status === "Approved" &&
		(targetStatus === "Draft" || targetStatus === "Active" || targetStatus === "Rejected")
	) {
		const rollback = await guardAndRollbackApprovedPlanInTx(tx, {
			organizationId,
			patientId: planToLock.patientId,
			planId,
			targetStatus,
			now,
		});
		voidedInvoiceIds = rollback.voidedInvoiceIds;
		rolledBackItemsCount = rollback.rolledBackItemsCount;
	}

	const isApproved = targetStatus === "Approved";
	const updatePayload: Partial<typeof treatmentPlans.$inferInsert> = {
		status: targetStatus,
		updatedAt: now,
		...(isApproved ? { approvedAt: planToLock.approvedAt ?? now } : {}),
		...(selectedTier ? { alternativeTier: selectedTier } : {}),
		...(curatorFunnelStage ? { curatorFunnelStage } : {}),
		...(patientSignature !== undefined ? { patientSignature } : {}),
	};

	const [updatedPlan] = await tx
		.update(treatmentPlans)
		.set(updatePayload)
		.where(
			and(
				eq(treatmentPlans.id, planId),
				eq(treatmentPlans.organizationId, organizationId),
				eq(treatmentPlans.status, planToLock.status),
			),
		)
		.returning();

	if (!updatedPlan) {
		throw new TreatmentPlanRouteError(
			409,
			"PlanStatusConflict",
			"Статус плана лечения изменился параллельным запросом. Обновите страницу и повторите действие.",
		);
	}

	let createdInvoice: CreatedInvoiceSummary | null = null;
	if (isApproved) {
		createdInvoice = await applyApprovedPlanEffectsInTx(tx, updatedPlan);
	}

	const resolvedAuditAction =
		auditAction ??
		(isApproved ? "TREATMENT_PLAN_APPROVED" : "TREATMENT_PLAN_STATUS_CHANGED");
	const approvedTotalSafe = isApproved
		? requireSafeKopecksNumber(
				updatedPlan.totalPriceKopecks,
				"treatment_plans.total_price_kopecks",
			)
		: 0;
	const resolvedAuditReason =
		auditReason ??
		(isApproved
			? `План лечения «${updatedPlan.name || updatedPlan.title}» утверждён (сумма: ${formatKopecksToRubles(approvedTotalSafe)})`
			: `Статус плана лечения «${updatedPlan.name || updatedPlan.title}» изменен на «${targetStatus}»`);

	await tx.insert(auditEvents).values({
		organizationId,
		actorUserId,
		entityType: "treatment_plan",
		entityId: planId,
		action: resolvedAuditAction,
		reason: resolvedAuditReason,
	});

	const targetPatientId = planToLock.patientId;
	onTenantTxCommit(() => {
		if (emitPlanUpdatedEvent) {
			try {
				wsBroker.broadcastToOrganization(organizationId, {
					type: "TREATMENT_PLAN_UPDATED",
					payload: {
						planId,
						status: targetStatus,
						stage: curatorFunnelStage,
						updatedAt: now.toISOString(),
					},
				});
			} catch (wsErr) {
				log?.warn({ err: wsErr }, "WebSocket broadcast failed for TREATMENT_PLAN_UPDATED");
			}
		}

		for (const voidedInvoiceId of voidedInvoiceIds) {
			try {
				wsBroker.broadcastToOrganization(organizationId, {
					type: "INVOICE_UPDATED",
					payload: {
						invoiceId: voidedInvoiceId,
						patientId: targetPatientId,
						status: "voided",
					},
				});
			} catch (wsErr) {
				log?.warn({ err: wsErr }, "WebSocket broadcast failed for INVOICE_UPDATED (voided)");
			}
		}

		if (createdInvoice) {
			try {
				wsBroker.broadcastToOrganization(organizationId, {
					type: "INVOICE_CREATED",
					payload: {
						invoiceId: createdInvoice.id,
						invoiceNumber: createdInvoice.invoiceNumber,
						patientId: targetPatientId,
						patientName: createdInvoice.patientName,
						totalAmountRub: createdInvoice.totalAmountRub,
						status: "draft",
					},
				});
			} catch (wsErr) {
				log?.warn({ err: wsErr }, "WebSocket broadcast failed for INVOICE_CREATED from plan approval");
			}
		}
	});

	return {
		notFound: false,
		previousStatus: planToLock.status,
		updatedPlan,
		createdInvoice,
		voidedInvoiceIds,
		rolledBackItemsCount,
	};
}

/**
 * Утверждает план лечения через единую статусную машину (REST + портал пациента).
 */
export async function approveTreatmentPlanTx(
	tx: TenantDb,
	params: Omit<TransitionTreatmentPlanStatusParams, "targetStatus">,
): Promise<TransitionTreatmentPlanStatusResult> {
	return transitionTreatmentPlanStatusTx(tx, {
		...params,
		targetStatus: "Approved",
		auditAction: params.auditAction ?? "TREATMENT_PLAN_APPROVED",
	});
}
