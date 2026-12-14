import { and, eq } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { basisPointsFromPercent, kopecksToRubles, rublesToKopecks, percentageOfKopecks, toExactKopecks } from "@dental/shared";
import { withSavepoint, withTenantWriteCtx, type TenantDb } from "../../../../db/rls.js";
import {
	auditEvents,
	patients,
	treatmentPlanItemsNew,
	treatmentPlanStages,
	treatmentPlans,
} from "../../../../db/schema.js";
import { debtNumericText } from "../../../../money/patientDebt.js";
import { syncUpsertPlanLedgerItems, type SyncPlanLedgerItemInput } from "./planLedgerSync.js";
import { createTreatmentPlanSchema } from "./schemas.js";

const treatmentPlanIdempotencyBodySchema = z
	.object({
		idempotencyKey: z.string().optional(),
		clientMutationId: z.string().optional(),
	})
	.passthrough();

/**
 * handleCreateTreatmentPlan — Создание клинического плана лечения и этапов (SSOT).
 * Мандаты 8b, 8e: план лечения — это клиническая смета, черновик не искажает отчёт дебиторки.
 */
export async function handleCreateTreatmentPlan(
	request: FastifyRequest,
	reply: FastifyReply,
	organizationId: string,
	tx?: TenantDb,
) {
	const headerIdem =
		typeof request.headers?.["idempotency-key"] === "string"
			? request.headers["idempotency-key"]
			: typeof request.headers?.["x-idempotency-key"] === "string"
				? request.headers["x-idempotency-key"]
				: undefined;
	const parsedIdemBody = treatmentPlanIdempotencyBodySchema.safeParse(request.body);
	const rawIdempotencyKey =
		headerIdem ??
		(parsedIdemBody.success
			? (parsedIdemBody.data.idempotencyKey ?? parsedIdemBody.data.clientMutationId)
			: undefined);

	const idempotencyKey = typeof rawIdempotencyKey === "string" ? rawIdempotencyKey.trim() : undefined;
	if (idempotencyKey) {
		reply.header("Idempotency-Key", idempotencyKey);
	}

	const parsed = createTreatmentPlanSchema.safeParse(request.body);
	if (!parsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректные данные для создания плана лечения.",
			issues: parsed.error.issues,
		});
	}

	const data = parsed.data;

	// Нормализация этапов и элементов: поддержка как вложенных stages, так и плоских items
	let effectiveStages = data.stages;
	if (effectiveStages.length === 0 && data.items.length > 0) {
		const phaseMap = new Map<number, typeof data.items>();
		for (const it of data.items) {
			const ph = it.phase || 1;
			let bucket = phaseMap.get(ph);
			if (!bucket) {
				bucket = [];
				phaseMap.set(ph, bucket);
			}
			bucket.push(it);
		}
		effectiveStages = Array.from(phaseMap.entries())
			.sort(([a], [b]) => a - b)
			.map(([phase, items]) => ({
				stageOrder: phase,
				stageName: `Этап ${phase}`,
				completionPercentage: 0,
				items,
			}));
	}

	let itemsTotalKopecks = 0;
	if (effectiveStages.length > 0) {
		for (const st of effectiveStages) {
			for (const it of st.items) {
				const unitKopecks = typeof it.unitPriceKopecks === "number" && it.unitPriceKopecks > 0
					? Math.round(it.unitPriceKopecks)
					: rublesToKopecks(it.price);
				const discountKopecks = rublesToKopecks(it.discount);
				const lineTotal = typeof it.totalPriceKopecks === "number" && it.totalPriceKopecks >= 0
					? Math.round(it.totalPriceKopecks)
					: Math.max(0, unitKopecks * it.quantity - discountKopecks);
				itemsTotalKopecks += lineTotal;
			}
		}
	}

	// Мандат 8bm: Итоговая стоимость рассчитывается детерминированно из позиций в копейках.
	// Запрещено перетирать итог клиентским float totalPriceRub, если в плане есть позиции!
	let totalKopecks: number;
	let computedPlanDiscountKopecks = 0;
	if (itemsTotalKopecks > 0) {
		let discountedKopecks = itemsTotalKopecks;
		if (typeof data.planDiscountRub === "number" && data.planDiscountRub > 0) {
			computedPlanDiscountKopecks = Math.min(itemsTotalKopecks, rublesToKopecks(data.planDiscountRub));
			discountedKopecks = Math.max(0, discountedKopecks - computedPlanDiscountKopecks);
		} else if (typeof data.planDiscountPercent === "number" && data.planDiscountPercent > 0) {
			const basisPoints = basisPointsFromPercent(data.planDiscountPercent);
			computedPlanDiscountKopecks = Math.min(
				itemsTotalKopecks,
				percentageOfKopecks(toExactKopecks(discountedKopecks), basisPoints),
			);
			discountedKopecks = Math.max(0, discountedKopecks - computedPlanDiscountKopecks);
		}
		totalKopecks = discountedKopecks;
	} else if (typeof data.totalPriceRub === "number" && data.totalPriceRub > 0) {
		totalKopecks = rublesToKopecks(data.totalPriceRub);
	} else {
		totalKopecks = 0;
	}
	const calculatedTotalRub = kopecksToRubles(totalKopecks);

	const runCreate = async (executor: TenantDb) => {
		const [patient] = await executor
			.select({ id: patients.id, fullName: patients.fullName })
			.from(patients)
			.where(and(eq(patients.id, data.patientId), eq(patients.organizationId, organizationId)))
			.limit(1);

		if (!patient) {
			return null;
		}
		const [newPlan] = await executor
			.insert(treatmentPlans)
			.values({
				...(data.id ? { id: data.id } : {}),
				organizationId,
				patientId: data.patientId,
				doctorId: data.doctorId || null,
				name: data.name,
				title: data.title || data.name,
				diagnosisIcd10: data.diagnosisIcd10 || null,
				diagnosisTitle: data.diagnosisTitle || null,
				status: "Draft",
				totalPrice: debtNumericText(totalKopecks),
				totalPriceKopecks: BigInt(totalKopecks),
				planDiscountKopecks: BigInt(computedPlanDiscountKopecks),
				discountMode: data.discountMode,
				planDiscountPercent: data.planDiscountPercent,
				isInstallment: data.isInstallment ?? false,
				installmentMonths: data.installmentMonths ?? null,
				downPaymentKopecks:
					data.downPaymentKopecks !== undefined && data.downPaymentKopecks !== null
						? BigInt(data.downPaymentKopecks)
						: null,
				monthlyPaymentKopecks:
					data.monthlyPaymentKopecks !== undefined && data.monthlyPaymentKopecks !== null
						? BigInt(data.monthlyPaymentKopecks)
						: null,
				planGroupId: data.planGroupId ?? null,
				groupName: data.groupName ?? null,
				isAlternative: data.isAlternative ?? false,
				alternativeTier: data.alternativeTier ?? null,
				alternativeStatus: data.alternativeStatus ?? "proposed",
				declinedReason: data.declinedReason ?? null,
				priceFreezePolicy: data.priceFreezePolicy ?? "standard_30_days",
				patientSignature: data.patientSignature ?? null,
				version: 1,
				isSynced: false,
			})
			.returning();

		if (!newPlan) {
			throw new Error("Не удалось создать план лечения в транзакции");
		}

		const createdStages: Array<typeof treatmentPlanStages.$inferSelect> = [];
		const createdItems: Array<typeof treatmentPlanItemsNew.$inferSelect> = [];
		const allItemsFlat: SyncPlanLedgerItemInput[] = [];

		if (effectiveStages.length > 0) {
			const stagesToInsert = effectiveStages.map((st) => ({
				organizationId,
				planId: newPlan.id,
				stageOrder: st.stageOrder,
				stageName: st.stageName,
				completionPercentage: st.completionPercentage,
			}));

			const createdStagesRows = await executor
				.insert(treatmentPlanStages)
				.values(stagesToInsert)
				.returning();

			createdStages.push(...createdStagesRows);

			const stageIdByOrder = new Map<number, string>();
			for (const cs of createdStagesRows) {
				stageIdByOrder.set(cs.stageOrder, cs.id);
			}

			const itemsToInsert: Array<typeof treatmentPlanItemsNew.$inferInsert> = [];
			const itemMetaList: Array<{ item: (typeof effectiveStages)[0]["items"][0]; stageOrder: number }> = [];

			for (const st of effectiveStages) {
				const resolvedStageId = stageIdByOrder.get(st.stageOrder) ?? null;

				for (const item of st.items) {
					const itemPriceKopecks = typeof item.unitPriceKopecks === "number" && item.unitPriceKopecks > 0
						? Math.round(item.unitPriceKopecks)
						: rublesToKopecks(item.price);
					const itemDiscountKopecks = rublesToKopecks(item.discount);

					itemsToInsert.push({
						organizationId,
						planId: newPlan.id,
						stageId: resolvedStageId,
						toothNumber: item.toothNumber ?? null,
						priceId: item.priceId || (item.isCustom ? "custom" : "service-item"),
						name: item.name ?? null,
						quantity: item.quantity,
						price: debtNumericText(itemPriceKopecks),
						discount: debtNumericText(itemDiscountKopecks),
						priceKopecks: BigInt(itemPriceKopecks),
						discountKopecks: BigInt(itemDiscountKopecks),
						commissionKopecks: 0n,
						phase: st.stageOrder,
						isBundle: item.isBundle,
						doctorId: item.doctorId || data.doctorId || null,
					});
					itemMetaList.push({ item, stageOrder: st.stageOrder });
				}
			}

			if (itemsToInsert.length > 0) {
				const createdItemsRows = await executor
					.insert(treatmentPlanItemsNew)
					.values(itemsToInsert)
					.returning();

				createdItems.push(...createdItemsRows);

				for (let i = 0; i < createdItemsRows.length; i++) {
					const createdItem = createdItemsRows[i];
					const meta = itemMetaList[i];
					if (meta) {
						const itemPriceKopecks = typeof meta.item.unitPriceKopecks === "number" && meta.item.unitPriceKopecks > 0
							? Math.round(meta.item.unitPriceKopecks)
							: rublesToKopecks(meta.item.price);
						const itemDiscountKopecks = rublesToKopecks(meta.item.discount);
						const lineTotalKopecks = typeof meta.item.totalPriceKopecks === "number" && meta.item.totalPriceKopecks >= 0
							? Math.round(meta.item.totalPriceKopecks)
							: Math.max(0, itemPriceKopecks * meta.item.quantity - itemDiscountKopecks);

						allItemsFlat.push({
							...meta.item,
							treatmentPlanItemId: createdItem?.id ?? null,
							phase: meta.stageOrder,
							isAuto: meta.item.isBundle,
							unitPriceKopecks: itemPriceKopecks,
							totalPriceKopecks: lineTotalKopecks,
							priceKopecks: lineTotalKopecks,
							discountKopecks: itemDiscountKopecks,
						});
					}
				}
			}
		}

		if (allItemsFlat.length > 0) {
			await syncUpsertPlanLedgerItems(executor, {
				organizationId,
				patientId: data.patientId,
				savedPlanId: newPlan.id,
				items: allItemsFlat,
				patientSignature: null,
				logger: request.log,
			});
		}

		try {
			await withSavepoint(executor, async (spTx) => {
				await spTx.insert(auditEvents).values({
					organizationId,
					actorUserId: null,
					entityType: "treatment_plan",
					entityId: newPlan.id,
					action: "TREATMENT_PLAN_CREATED",
					reason: `Создан план комплексного лечения «${newPlan.name}» на сумму ${calculatedTotalRub} ₽`,
				});
			});
		} catch (auditErr) {
			request.log.warn({ err: auditErr }, "Не удалось записать аудит создания плана лечения");
		}

		const responsePayload: Record<string, unknown> = {
			success: true,
			treatmentPlan: {
				...newPlan,
				totalPriceRub: calculatedTotalRub,
			},
			stages: createdStages,
			itemsCount: createdItems.length,
		};

		return responsePayload;
	};

	const result = tx ? await runCreate(tx) : await withTenantWriteCtx(organizationId, runCreate);

	if (!result) {
		return reply.code(404).send({
			error: "PatientNotFound",
			message: "Пациент не найден в базе вашей клиники.",
		});
	}

	return reply.code(201).send(result);
}
