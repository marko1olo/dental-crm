import { and, asc, eq } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { formatKopecksToRub, formatKopecksToRubles, isValidUuid, safeParseKopecks } from "@dental/shared";
import { requireSafeKopecksNumber } from "../../../../core/safeJson.js";
import { withTenantWriteCtx, type TenantDb } from "../../../../db/rls.js";
import {
	auditEvents,
	treatmentPlanItemsNew,
	treatmentPlans,
} from "../../../../db/schema.js";
import { extractIdempotencyKey } from "../../../../utils/httpIdempotency.js";
import { resolveVerifiedActorUserId } from "../../../../security/resolveVerifiedActorUserId.js";
import { TreatmentPlanRouteError } from "../../treatmentPlanRouteError.js";
import { calculateEffectivePlanDiscount } from "../treatmentPlanTotalsCalculator.js";
import { updateTreatmentPlanSchema } from "./schemas.js";
import {
	assertPlanStatusTransitionAllowed,
	transitionTreatmentPlanStatusTx,
} from "./treatmentPlanStatusMachine.js";

function readStringRouteParam(params: unknown, key: string): string {
	if (typeof params !== "object" || params === null) return "";
	const raw = Reflect.get(params, key);
	return typeof raw === "string" ? raw : "";
}

/**
 * updateTreatmentPlanHandler.ts — Редактирование реквизитов и режима скидок плана лечения.
 * Мандат 8b/8zi: компактный изолированный хэндлер мутаций с синхронным пересчетом копеечных итогов.
 */
export async function handleUpdateTreatmentPlan(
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
	const parsed = updateTreatmentPlanSchema.safeParse(request.body);
	if (!parsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректные параметры обновления плана лечения.",
			issues: parsed.error.issues,
		});
	}

	const data = parsed.data;

	const run = async (executor: TenantDb) => {
		const [existing] = await executor
			.select()
			.from(treatmentPlans)
			.where(and(eq(treatmentPlans.id, id), eq(treatmentPlans.organizationId, organizationId)))
			.orderBy(asc(treatmentPlans.id))
			.for("update")
			.limit(1);

		if (!existing) {
			return null;
		}

		const targetStatus = data.status;
		const statusIsChanging = targetStatus !== undefined && targetStatus !== existing.status;
		const now = new Date();

		if (existing.status === "Completed" || existing.status === "archived") {
			assertPlanStatusTransitionAllowed(existing.status, "Draft");
		}
		if (statusIsChanging && targetStatus) {
			assertPlanStatusTransitionAllowed(existing.status, targetStatus);
			if (
				existing.status === "Approved" &&
				(targetStatus === "Draft" || targetStatus === "Active" || targetStatus === "Rejected")
			) {
				// guardAndRollbackApprovedPlanInTx выполнится внутри transitionTreatmentPlanStatusTx
				// (исключаем двойной прогон и гарантируем единый audit/WS для voidedInvoiceIds).
			}
		}

		const updatePayload: Partial<typeof treatmentPlans.$inferInsert> = {
			updatedAt: now,
		};
		if (data.name !== undefined) updatePayload.name = data.name;
		if (data.title !== undefined) updatePayload.title = data.title;
		if (data.diagnosisIcd10 !== undefined) updatePayload.diagnosisIcd10 = data.diagnosisIcd10;
		if (data.diagnosisTitle !== undefined) updatePayload.diagnosisTitle = data.diagnosisTitle;
		if (data.discountMode !== undefined) updatePayload.discountMode = data.discountMode;
		if (data.planDiscountPercent !== undefined) updatePayload.planDiscountPercent = data.planDiscountPercent;
		if (data.isInstallment !== undefined) updatePayload.isInstallment = data.isInstallment;
		if (data.installmentMonths !== undefined) updatePayload.installmentMonths = data.installmentMonths;
		if (data.downPaymentKopecks !== undefined) {
			updatePayload.downPaymentKopecks =
				data.downPaymentKopecks !== null ? BigInt(data.downPaymentKopecks) : null;
		}
		if (data.monthlyPaymentKopecks !== undefined) {
			updatePayload.monthlyPaymentKopecks =
				data.monthlyPaymentKopecks !== null ? BigInt(data.monthlyPaymentKopecks) : null;
		}
		if (data.curatorId !== undefined) updatePayload.curatorId = data.curatorId;
		if (data.curatorName !== undefined) updatePayload.curatorName = data.curatorName;
		if (data.curatorFunnelStage !== undefined) updatePayload.curatorFunnelStage = data.curatorFunnelStage;
		if (data.curatorNextContactDate !== undefined) updatePayload.curatorNextContactDate = data.curatorNextContactDate;
		if (data.curatorNotes !== undefined) updatePayload.curatorNotes = data.curatorNotes;

		// Мандат 8bm: Синхронный пересчет копеечных итогов плана при изменении параметров скидок
		const isDiscountTouched =
			data.discountMode !== undefined ||
			data.planDiscountPercent !== undefined ||
			data.planDiscountRub !== undefined;

		if (isDiscountTouched) {
			const items = await executor
				.select()
				.from(treatmentPlanItemsNew)
				.where(
					and(
						eq(treatmentPlanItemsNew.planId, id),
						eq(treatmentPlanItemsNew.organizationId, organizationId),
					),
				);

			let baseTotalKopecks = 0;
			if (items.length > 0) {
				for (const it of items) {
					const qty = Math.max(1, it.quantity || 1);
					const storedPriceKop =
						it.priceKopecks != null
							? requireSafeKopecksNumber(
									it.priceKopecks,
									"treatment_plan_items_new.price_kopecks",
								)
							: 0;
					const priceKop =
						storedPriceKop > 0
							? storedPriceKop
							: (safeParseKopecks(it.price) ?? 0);
					const storedDiscKop =
						it.discountKopecks != null
							? requireSafeKopecksNumber(
									it.discountKopecks,
									"treatment_plan_items_new.discount_kopecks",
								)
							: 0;
					const discKop =
						storedDiscKop > 0
							? storedDiscKop
							: (safeParseKopecks(it.discount) ?? 0);
					baseTotalKopecks += Math.max(0, priceKop * qty - discKop);
				}
			} else {
				const existingNetKop =
					existing.totalPriceKopecks != null
						? requireSafeKopecksNumber(
								existing.totalPriceKopecks,
								"treatment_plans.total_price_kopecks",
							)
						: 0;
				const existingDiscKop =
					existing.planDiscountKopecks != null
						? requireSafeKopecksNumber(
								existing.planDiscountKopecks,
								"treatment_plans.plan_discount_kopecks",
							)
						: 0;
				baseTotalKopecks =
					existingNetKop > 0 || existingDiscKop > 0
						? existingNetKop + existingDiscKop
						: (safeParseKopecks(existing.totalPrice) ?? 0);
			}

			const hasExplicitPercent = data.planDiscountPercent !== undefined;
			const hasExplicitRub = data.planDiscountRub !== undefined;
			const resolvedDiscountMode = data.discountMode ?? existing.discountMode ?? "plan_fixed";
			let effectivePercent = 0;
			let effectiveRub = 0;
			let effectivePlanDiscountKopecks: number | undefined;

			if (hasExplicitPercent && !hasExplicitRub) {
				// Смена % (включая сброс 10% -> 0%) НЕ должна воскрешать старые planDiscountKopecks.
				effectivePercent = data.planDiscountPercent ?? 0;
			} else if (hasExplicitRub && !hasExplicitPercent) {
				effectiveRub = data.planDiscountRub ?? 0;
				updatePayload.planDiscountPercent = 0;
			} else if (hasExplicitPercent && hasExplicitRub) {
				effectivePercent = data.planDiscountPercent ?? 0;
				effectiveRub = data.planDiscountRub ?? 0;
			} else {
				const existingDiscKopSafe =
					existing.planDiscountKopecks != null
						? requireSafeKopecksNumber(
								existing.planDiscountKopecks,
								"treatment_plans.plan_discount_kopecks",
							)
						: 0;
				const existingPercent = Number(existing.planDiscountPercent ?? 0);
				if (data.discountMode === "none") {
					updatePayload.planDiscountPercent = 0;
				} else if (existingDiscKopSafe > 0 && existingPercent === 0) {
					effectivePlanDiscountKopecks = existingDiscKopSafe;
				} else if (existingPercent > 0) {
					effectivePercent = existingPercent;
				}
			}

			const effective = calculateEffectivePlanDiscount({
				baseTotalKopecks,
				discountMode: resolvedDiscountMode,
				planDiscountPercent: effectivePercent,
				planDiscountRub: effectiveRub,
				...(effectivePlanDiscountKopecks !== undefined
					? { planDiscountKopecks: effectivePlanDiscountKopecks }
					: {}),
			});

			updatePayload.totalPriceKopecks = BigInt(effective.finalTotalKopecks);
			updatePayload.planDiscountKopecks = BigInt(effective.discountKopecks);
			updatePayload.totalPrice = formatKopecksToRubles(effective.finalTotalKopecks);
		}

		const [updatedAfterFields] = await executor
			.update(treatmentPlans)
			.set(updatePayload)
			.where(
				and(
					eq(treatmentPlans.id, id),
					eq(treatmentPlans.organizationId, organizationId),
					eq(treatmentPlans.status, existing.status),
				),
			)
			.returning();

		if (!updatedAfterFields) {
			throw new TreatmentPlanRouteError(
				409,
				"PlanStatusConflict",
				"Статус плана лечения изменился параллельным запросом. Обновите страницу и повторите действие.",
			);
		}

		let updated = updatedAfterFields;
		const actorUserId = await resolveVerifiedActorUserId(
			executor,
			organizationId,
			actorUserIdParam,
			request,
		);

		if (updated && statusIsChanging && targetStatus) {
			// Guard executed right inside transitionTreatmentPlanStatusTx while holding FOR UPDATE lock.
			const transition = await transitionTreatmentPlanStatusTx(executor, {
				organizationId,
				planId: id,
				targetStatus,
				actorUserId,
				emitPlanUpdatedEvent: true,
				log: request.log,
				now,
			});
			if (!transition.notFound) {
				updated = transition.updatedPlan;
			}
		}

		if (updated) {
			const totalKopSafe = requireSafeKopecksNumber(
				updated.totalPriceKopecks,
				"treatment_plans.total_price_kopecks",
			);
			await executor.insert(auditEvents).values({
				organizationId,
				actorUserId,
				entityType: "treatment_plan",
				entityId: id,
				action: "TREATMENT_PLAN_UPDATED",
				reason: `План лечения «${updated.name || updated.title}» обновлен (сумма: ${formatKopecksToRub(totalKopSafe)})`,
			});
		}

		return updated;
	};

	const updatedPlan = tx ? await run(tx) : await withTenantWriteCtx(organizationId, run);

	if (!updatedPlan) {
		throw new TreatmentPlanRouteError(
			404,
			"TreatmentPlanNotFound",
			"План лечения не найден.",
		);
	}

	return reply.code(200).send({
		success: true,
		plan: updatedPlan,
	});
}
