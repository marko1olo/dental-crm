import { and, asc, eq } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { formatKopecksToRub, formatKopecksToRubles, isValidUuid, kopecksToRubles, rublesToKopecks } from "@dental/shared";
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

		const updatePayload: Partial<typeof treatmentPlans.$inferInsert> = {
			updatedAt: new Date(),
		};
		if (data.name !== undefined) updatePayload.name = data.name;
		if (data.title !== undefined) updatePayload.title = data.title;
		if (data.diagnosisIcd10 !== undefined) updatePayload.diagnosisIcd10 = data.diagnosisIcd10;
		if (data.diagnosisTitle !== undefined) updatePayload.diagnosisTitle = data.diagnosisTitle;
		if (data.status !== undefined) updatePayload.status = data.status;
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
					const priceKop =
						it.priceKopecks != null && Number(it.priceKopecks) > 0
							? Number(it.priceKopecks)
							: rublesToKopecks(Number(it.price || 0));
					const discKop =
						it.discountKopecks != null && Number(it.discountKopecks) > 0
							? Number(it.discountKopecks)
							: rublesToKopecks(Number(it.discount || 0));
					baseTotalKopecks += Math.max(0, priceKop * qty - discKop);
				}
			} else {
				const existingBaseKop =
					existing.totalPriceKopecks != null && Number(existing.totalPriceKopecks) > 0
						? Number(existing.totalPriceKopecks) + Number(existing.planDiscountKopecks || 0)
						: rublesToKopecks(Number(existing.totalPrice || 0));
				baseTotalKopecks = existingBaseKop;
			}

			const effective = calculateEffectivePlanDiscount({
				baseTotalKopecks,
				discountMode: data.discountMode ?? existing.discountMode ?? "plan_fixed",
				planDiscountPercent: Number(
					data.planDiscountPercent !== undefined
						? data.planDiscountPercent
						: existing.planDiscountPercent ?? 0,
				),
				planDiscountRub: Number(
					data.planDiscountRub !== undefined
						? data.planDiscountRub
						: kopecksToRubles(Number(existing.planDiscountKopecks ?? 0)),
				),
			});

			updatePayload.totalPriceKopecks = BigInt(effective.finalTotalKopecks);
			updatePayload.planDiscountKopecks = BigInt(effective.discountKopecks);
			updatePayload.totalPrice = formatKopecksToRubles(effective.finalTotalKopecks);
		}

		const [updated] = await executor
			.update(treatmentPlans)
			.set(updatePayload)
			.where(and(eq(treatmentPlans.id, id), eq(treatmentPlans.organizationId, organizationId)))
			.returning();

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
				action: "TREATMENT_PLAN_UPDATED",
				reason: `План лечения «${updated.name || updated.title}» обновлен (сумма: ${formatKopecksToRub(updated.totalPriceKopecks ? Number(updated.totalPriceKopecks) : rublesToKopecks(Number(updated.totalPrice || 0)))})`,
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
