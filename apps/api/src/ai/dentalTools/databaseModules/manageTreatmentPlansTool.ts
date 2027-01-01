/**
 * manageTreatmentPlansTool.ts — Domain multiplexer for multi-stage treatment plans,
 * three-tier alternatives, canonical clinical bundles, approval/status transitions, and invoice linking.
 * Strictly uses BIGINT *Kopecks and `allocateGlobalDiscountCents` (Mandate 8bm).
 */

import { allocateGlobalDiscountCents, isDemoOrganizationId, kopecksToNumericString } from "@dental/shared";
import {
	CANONICAL_CLINICAL_BUNDLES,
	resolveServicePriceAgainstCatalog,
	type ClinicalBundleItemTemplate,
} from "@dental/shared/clinical/bundles";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";
import {
	patientInvoices,
	patients,
	treatmentPlanItemsNew,
	treatmentPlanStages,
	treatmentPlans,
} from "../../../db/schema.js";
import {
	loadCatalogMatchesForBundle,
	type BundleCatalogLookup,
} from "../../../routes/clinicalBundlesRoutes.js";
import { isDemoShowcaseMode } from "../../../security/bypass.js";
import {
	createOpenAIToolDefinition,
	type DentalToolContext,
	type DentalToolEntry,
} from "../types.js";
import { withToolTenantDb } from "./dbTypes.js";
import {
	buildNotFoundOutcome,
	buildValidationOutcome,
	checkToolPermissionWithOverrides,
	checkTwoPhaseConfirmation,
	formatMoney,
	readActionName,
	resolvePatientId,
} from "./domainToolGuards.js";

const READ_ACTIONS = new Set(["list_plans", "get_plan", "list_bundles"]);
const HARD_LOCK_ACTIONS = new Set(["update_plan_status", "delete_item", "apply_bundle", "link_plan_invoice"]);

function resolveAiBundleItemPrice(
	item: ClinicalBundleItemTemplate,
	lookup: BundleCatalogLookup,
	isDemo: boolean,
): {
	readonly priceId: string;
	readonly priceKopecks: bigint;
	readonly requiresManualPricing: boolean;
} {
	const catalogRows = Array.from(
		new Set([
			...lookup.byCode.values(),
			...lookup.byOrder804n.values(),
			...lookup.byTitle.values(),
		]),
	);
	const resolved = resolveServicePriceAgainstCatalog(
		{
			id: item.id,
			serviceCode: item.serviceCode,
			nomenclatureCode: item.code804n || item.serviceCode,
			code804n: item.code804n || item.serviceCode,
			title: item.name,
			defaultPriceKopecks: item.defaultPriceKopecks,
			defaultPriceRub: item.defaultPriceRub,
			requiredByDefault: item.defaultSelected !== false,
			category: item.category,
		},
		catalogRows,
		{ isDemoMode: isDemo },
	);
	return {
		priceId: resolved.priceId ?? item.serviceCode,
		priceKopecks: BigInt(Math.round(resolved.priceKopecks)),
		requiresManualPricing: resolved.requiresManualPricing,
	};
}

export const manageTreatmentPlansSchema = z.discriminatedUnion("action", [
	z.object({
		action: z.literal("list_plans"),
		patientId: z.string().uuid().optional(),
		limit: z.number().int().min(1).max(30).default(15),
	}).strict(),
	z.object({
		action: z.literal("get_plan"),
		planId: z.string().uuid(),
	}).strict(),
	z.object({
		action: z.literal("create_plan"),
		patientId: z.string().uuid().optional(),
		name: z.string().trim().min(2).max(200),
		diagnosisIcd10: z.string().trim().max(32).optional(),
		diagnosisTitle: z.string().trim().max(240).optional(),
		alternativeTier: z.enum(["economy", "optimum", "premium"]).optional(),
		planGroupId: z.string().uuid().optional(),
		groupName: z.string().trim().max(120).optional(),
		planDiscountKopecks: z.number().int().nonnegative().default(0),
		stages: z.array(z.object({
			stageName: z.string().trim().min(1).max(160),
			stageOrder: z.number().int().min(1).max(50).optional(),
		}).strict()).max(12).optional(),
		items: z.array(z.object({
			name: z.string().trim().min(1).max(240),
			priceId: z.string().trim().max(80).default("custom"),
			toothNumber: z.number().int().min(11).max(85).optional(),
			quantity: z.number().int().min(1).max(99).default(1),
			unitPriceKopecks: z.number().int().nonnegative(),
			discountKopecks: z.number().int().nonnegative().default(0),
			phase: z.number().int().min(1).max(20).default(1),
		}).strict()).max(50).optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("add_stage"),
		planId: z.string().uuid(),
		stageName: z.string().trim().min(1).max(160),
		stageOrder: z.number().int().min(1).max(50).optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("add_item"),
		planId: z.string().uuid(),
		stageId: z.string().uuid().optional(),
		name: z.string().trim().min(1).max(240),
		priceId: z.string().trim().max(80).default("custom"),
		toothNumber: z.number().int().min(11).max(85).optional(),
		quantity: z.number().int().min(1).max(99).default(1),
		unitPriceKopecks: z.number().int().nonnegative(),
		discountKopecks: z.number().int().nonnegative().default(0),
		phase: z.number().int().min(1).max(20).default(1),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("update_item"),
		planId: z.string().uuid(),
		itemId: z.string().uuid(),
		stageId: z.string().uuid().optional(),
		name: z.string().trim().min(1).max(240).optional(),
		toothNumber: z.number().int().min(11).max(85).optional(),
		quantity: z.number().int().min(1).max(99).optional(),
		unitPriceKopecks: z.number().int().nonnegative().optional(),
		discountKopecks: z.number().int().nonnegative().optional(),
		phase: z.number().int().min(1).max(20).optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("delete_item"),
		planId: z.string().uuid(),
		itemId: z.string().uuid(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("update_plan_status"),
		planId: z.string().uuid(),
		status: z.enum(["Draft", "Active", "Approved", "Completed", "Rejected"]),
		alternativeStatus: z.enum(["proposed", "selected", "declined"]).optional(),
		declinedReason: z.string().max(400).optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("list_bundles"),
		query: z.string().trim().max(120).optional(),
	}).strict(),
	z.object({
		action: z.literal("apply_bundle"),
		bundleId: z.string().trim().min(1).max(120),
		planId: z.string().uuid(),
		toothNumber: z.number().int().min(11).max(85).optional(),
		selectedItemIds: z.array(z.string().max(120)).max(50).optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("link_plan_invoice"),
		planId: z.string().uuid(),
		invoiceId: z.string().uuid(),
		confirmed: z.boolean().optional(),
	}).strict(),
]);

export type ManageTreatmentPlansInput = z.infer<typeof manageTreatmentPlansSchema>;

async function recomputePlanTotalInTx(
	tx: Parameters<Parameters<typeof withToolTenantDb>[1]>[0],
	orgId: string,
	planId: string,
): Promise<bigint> {
	const items = await tx
		.select({
			quantity: treatmentPlanItemsNew.quantity,
			priceKopecks: treatmentPlanItemsNew.priceKopecks,
			discountKopecks: treatmentPlanItemsNew.discountKopecks,
		})
		.from(treatmentPlanItemsNew)
		.where(
			and(
				eq(treatmentPlanItemsNew.organizationId, orgId),
				eq(treatmentPlanItemsNew.planId, planId),
			),
		);
	let total = 0n;
	for (const it of items) {
		const lineGross = it.priceKopecks * BigInt(Math.max(1, it.quantity));
		const lineNet = lineGross > it.discountKopecks ? lineGross - it.discountKopecks : 0n;
		total += lineNet;
	}
	await tx
		.update(treatmentPlans)
		.set({
			totalPriceKopecks: total,
			totalPrice: kopecksToNumericString(total),
			version: sql`${treatmentPlans.version} + 1`,
			updatedAt: new Date(),
		})
		.where(and(eq(treatmentPlans.id, planId), eq(treatmentPlans.organizationId, orgId)));
	return total;
}

export async function handleManageTreatmentPlans(
	args: ManageTreatmentPlansInput,
	context: DentalToolContext,
): Promise<unknown> {
	const orgId = context.organizationId;
	const isRead = READ_ACTIONS.has(args.action);
	const permDenied = await checkToolPermissionWithOverrides(
		context,
		isRead ? "clinical.read" : "clinical.write",
	);
	if (permDenied) return permDenied;

	switch (args.action) {
		case "list_bundles": {
			const q = args.query?.toLowerCase();
			const filtered = q
				? CANONICAL_CLINICAL_BUNDLES.filter(
						(b) =>
							b.title.toLowerCase().includes(q) ||
							b.id.toLowerCase().includes(q) ||
							b.category.toLowerCase().includes(q),
					)
				: CANONICAL_CLINICAL_BUNDLES;
			const isDemo = isDemoShowcaseMode() && isDemoOrganizationId(orgId);
			return withToolTenantDb(
				context,
				async (tx) => {
					const allItems = filtered.flatMap((b) =>
						b.items.filter((it) => it.defaultSelected !== false),
					);
					const catalogLookup = await loadCatalogMatchesForBundle(tx, orgId, allItems);
					let requiresManualCount = 0;
					const bundles = filtered.map((b) => {
						const defaultItems = b.items.filter((it) => it.defaultSelected !== false);
						let totalKopecks = 0n;
						const unresolvedServices: Array<{
							serviceCode: string;
							code804n: string;
							name: string;
						}> = [];
						for (const it of defaultItems) {
							const resolved = resolveAiBundleItemPrice(it, catalogLookup, isDemo);
							totalKopecks += resolved.priceKopecks;
							if (resolved.requiresManualPricing) {
								unresolvedServices.push({
									serviceCode: it.serviceCode,
									code804n: it.code804n || it.serviceCode,
									name: it.name,
								});
							}
						}
						const hasUnresolved = unresolvedServices.length > 0;
						if (hasUnresolved) requiresManualCount += 1;
						const hasCompletePrice = defaultItems.length > 0 && !hasUnresolved;
						const total = hasCompletePrice ? formatMoney(totalKopecks) : null;
						return {
							id: b.id,
							name: b.title,
							category: b.category,
							requiresTooth: b.requiresTooth,
							totalPriceKopecks: total ? total.kopecks : null,
							totalPriceFormatted: total ? total.formatted : null,
							matchedTotalPriceKopecks:
								totalKopecks > 0n
									? requireSafeKopecksNumber(totalKopecks, "matchedTotalPriceKopecks")
									: 0,
							requiresManualPricing: hasUnresolved,
							unresolvedServices,
							itemsCount: b.items.length,
						};
					});
					const priceNote =
						requiresManualCount > 0
							? ` Для ${requiresManualCount} из ${filtered.length} комплексов цены в прейскуранте не заполнены — требуется ручная оценка.`
							: "";
					return {
						success: true,
						count: filtered.length,
						requiresManualPricing: requiresManualCount > 0,
						bundles,
						message: `Доступно готовых клинических комплексов: ${filtered.length}.${priceNote}`,
					};
				},
				{ readOnly: true },
			);
		}

		case "list_plans": {
			const patientId = resolvePatientId(args.patientId, context);
			if (!patientId) return buildValidationOutcome("Укажите patientId или откройте карту пациента.");
			return withToolTenantDb(
				context,
				async (tx) => {
					const rows = await tx
						.select()
						.from(treatmentPlans)
						.where(
							and(
								eq(treatmentPlans.organizationId, orgId),
								eq(treatmentPlans.patientId, patientId),
							),
						)
						.orderBy(desc(treatmentPlans.updatedAt))
						.limit(args.limit);
					return {
						success: true,
						patientId,
						count: rows.length,
						plans: rows.map((p) => {
							const money = formatMoney(p.totalPriceKopecks);
							const disc = formatMoney(p.planDiscountKopecks);
							return {
								id: p.id,
								name: p.name,
								status: p.status,
								alternativeTier: p.alternativeTier,
								alternativeStatus: p.alternativeStatus,
								planGroupId: p.planGroupId,
								diagnosisIcd10: p.diagnosisIcd10,
								totalPriceKopecks: money.kopecks,
								totalPriceFormatted: money.formatted,
								planDiscountKopecks: disc.kopecks,
								planDiscountFormatted: disc.formatted,
								updatedAt: p.updatedAt.toISOString(),
							};
						}),
						message: `Найдено планов лечения: ${rows.length}.`,
					};
				},
				{ readOnly: true },
			);
		}

		case "get_plan": {
			return withToolTenantDb(
				context,
				async (tx) => {
					const [plan] = await tx
						.select()
						.from(treatmentPlans)
						.where(and(eq(treatmentPlans.id, args.planId), eq(treatmentPlans.organizationId, orgId)))
						.limit(1);
					if (!plan) return buildNotFoundOutcome("План лечения не найден в текущей клинике.");
					const stages = await tx
						.select()
						.from(treatmentPlanStages)
						.where(and(eq(treatmentPlanStages.planId, plan.id), eq(treatmentPlanStages.organizationId, orgId)))
						.orderBy(asc(treatmentPlanStages.stageOrder));
					const items = await tx
						.select()
						.from(treatmentPlanItemsNew)
						.where(and(eq(treatmentPlanItemsNew.planId, plan.id), eq(treatmentPlanItemsNew.organizationId, orgId)))
						.orderBy(asc(treatmentPlanItemsNew.phase), asc(treatmentPlanItemsNew.createdAt));
					const money = formatMoney(plan.totalPriceKopecks);
					return {
						success: true,
						patientId: plan.patientId,
						plan: {
							id: plan.id,
							name: plan.name,
							status: plan.status,
							alternativeTier: plan.alternativeTier,
							alternativeStatus: plan.alternativeStatus,
							totalPriceKopecks: money.kopecks,
							totalPriceFormatted: money.formatted,
							diagnosisIcd10: plan.diagnosisIcd10,
						},
						stages,
						items: items.map((it) => {
							const price = formatMoney(it.priceKopecks);
							const disc = formatMoney(it.discountKopecks);
							return {
								id: it.id,
								stageId: it.stageId,
								toothNumber: it.toothNumber,
								name: it.name,
								quantity: it.quantity,
								phase: it.phase,
								priceKopecks: price.kopecks,
								priceFormatted: price.formatted,
								discountKopecks: disc.kopecks,
								discountFormatted: disc.formatted,
							};
						}),
						message: `План «${plan.name}»: этапов ${stages.length}, позиций ${items.length}, итог ${money.formatted}.`,
					};
				},
				{ readOnly: true },
			);
		}

		case "create_plan": {
			const patientId = resolvePatientId(args.patientId, context);
			if (!patientId) return buildValidationOutcome("Укажите patientId для создания плана лечения.");
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`создание плана лечения «${args.name}»`,
			);
			if (guard) return guard;
			return withToolTenantDb(context, async (tx) => {
				const [pat] = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)))
					.limit(1);
				if (!pat) return buildNotFoundOutcome("Пациент не найден в текущей клинике.");

				const globalDiscKop = BigInt(args.planDiscountKopecks ?? 0);
				const [createdPlan] = await tx
					.insert(treatmentPlans)
					.values({
						organizationId: orgId,
						patientId,
						doctorId: context.doctorId ?? context.userId ?? null,
						title: args.name,
						name: args.name,
						diagnosisIcd10: args.diagnosisIcd10 ?? null,
						diagnosisTitle: args.diagnosisTitle ?? null,
						status: "Draft",
						isAlternative: Boolean(args.alternativeTier),
						alternativeTier: args.alternativeTier ?? null,
						planGroupId: args.planGroupId ?? null,
						groupName: args.groupName ?? null,
						planDiscountKopecks: globalDiscKop,
						totalPriceKopecks: 0n,
						totalPrice: "0",
					})
					.returning();
				if (!createdPlan) return buildNotFoundOutcome("Не удалось создать план лечения.");

				const stageRows: Array<{ id: string; stageOrder: number; stageName: string }> = [];
				if (args.stages && args.stages.length > 0) {
					for (let i = 0; i < args.stages.length; i++) {
						const s = args.stages[i];
						if (!s) continue;
						const [st] = await tx
							.insert(treatmentPlanStages)
							.values({
								organizationId: orgId,
								planId: createdPlan.id,
								stageOrder: s.stageOrder ?? i + 1,
								stageName: s.stageName,
							})
							.returning({
								id: treatmentPlanStages.id,
								stageOrder: treatmentPlanStages.stageOrder,
								stageName: treatmentPlanStages.stageName,
							});
						if (st) stageRows.push(st);
					}
				}

				const inputItems = args.items ?? [];
				const allocatedGlobal =
					globalDiscKop > 0n && inputItems.length > 0
						? allocateGlobalDiscountCents(
								inputItems.map((it, idx) => ({
									id: String(idx),
									amountCents: BigInt(it.unitPriceKopecks) * BigInt(it.quantity),
								})),
								globalDiscKop,
							)
						: new Map<string, bigint>();

				for (let i = 0; i < inputItems.length; i++) {
					const it = inputItems[i];
					if (!it) continue;
					const stage = stageRows.find((s) => s.stageOrder === it.phase) ?? stageRows[0];
					const unitKop = BigInt(it.unitPriceKopecks);
					const itemDiscKop = BigInt(it.discountKopecks ?? 0) + (allocatedGlobal.get(String(i)) ?? 0n);
					await tx.insert(treatmentPlanItemsNew).values({
						organizationId: orgId,
						planId: createdPlan.id,
						stageId: stage?.id ?? null,
						toothNumber: it.toothNumber ?? null,
						priceId: it.priceId,
						name: it.name,
						quantity: it.quantity,
						price: kopecksToNumericString(unitKop),
						discount: kopecksToNumericString(itemDiscKop),
						priceKopecks: unitKop,
						discountKopecks: itemDiscKop,
						phase: it.phase,
						doctorId: context.doctorId ?? context.userId ?? null,
					});
				}

				const finalTotal = await recomputePlanTotalInTx(tx, orgId, createdPlan.id);
				const money = formatMoney(finalTotal);
				return {
					success: true,
					patientId,
					planId: createdPlan.id,
					totalPriceKopecks: money.kopecks,
					totalPriceFormatted: money.formatted,
					stagesCount: stageRows.length,
					itemsCount: inputItems.length,
					message: `План лечения «${createdPlan.name}» создан на сумму ${money.formatted}.`,
				};
			});
		}

		case "add_stage": {
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`добавление этапа «${args.stageName}» в план лечения`,
			);
			if (guard) return guard;
			return withToolTenantDb(context, async (tx) => {
				const [plan] = await tx
					.select({ id: treatmentPlans.id, patientId: treatmentPlans.patientId })
					.from(treatmentPlans)
					.where(and(eq(treatmentPlans.id, args.planId), eq(treatmentPlans.organizationId, orgId)))
					.limit(1);
				if (!plan) return buildNotFoundOutcome("План лечения не найден в текущей клинике.");
				const existing = await tx
					.select({ stageOrder: treatmentPlanStages.stageOrder })
					.from(treatmentPlanStages)
					.where(and(eq(treatmentPlanStages.planId, plan.id), eq(treatmentPlanStages.organizationId, orgId)));
				const nextOrder = args.stageOrder ?? (existing.reduce((m, r) => Math.max(m, r.stageOrder), 0) + 1);
				const [stage] = await tx
					.insert(treatmentPlanStages)
					.values({
						organizationId: orgId,
						planId: plan.id,
						stageOrder: nextOrder,
						stageName: args.stageName,
					})
					.returning();
				return {
					success: true,
					patientId: plan.patientId,
					planId: plan.id,
					stage,
					message: `Этап «${args.stageName}» добавлен в план лечения.`,
				};
			});
		}

		case "add_item": {
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`добавление услуги «${args.name}» в план лечения`,
			);
			if (guard) return guard;
			return withToolTenantDb(context, async (tx) => {
				const [plan] = await tx
					.select({ id: treatmentPlans.id, patientId: treatmentPlans.patientId })
					.from(treatmentPlans)
					.where(and(eq(treatmentPlans.id, args.planId), eq(treatmentPlans.organizationId, orgId)))
					.limit(1);
				if (!plan) return buildNotFoundOutcome("План лечения не найден в текущей клинике.");
				const unitKop = BigInt(args.unitPriceKopecks);
				const discKop = BigInt(args.discountKopecks ?? 0);
				const [item] = await tx
					.insert(treatmentPlanItemsNew)
					.values({
						organizationId: orgId,
						planId: plan.id,
						stageId: args.stageId ?? null,
						toothNumber: args.toothNumber ?? null,
						priceId: args.priceId,
						name: args.name,
						quantity: args.quantity,
						price: kopecksToNumericString(unitKop),
						discount: kopecksToNumericString(discKop),
						priceKopecks: unitKop,
						discountKopecks: discKop,
						phase: args.phase,
						doctorId: context.doctorId ?? context.userId ?? null,
					})
					.returning({ id: treatmentPlanItemsNew.id });
				const total = await recomputePlanTotalInTx(tx, orgId, plan.id);
				const money = formatMoney(total);
				return {
					success: true,
					patientId: plan.patientId,
					planId: plan.id,
					itemId: item?.id,
					totalPriceKopecks: money.kopecks,
					totalPriceFormatted: money.formatted,
					message: `Позиция «${args.name}» добавлена. Итог плана: ${money.formatted}.`,
				};
			});
		}

		case "update_item": {
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				"обновление позиции в плане лечения",
			);
			if (guard) return guard;
			return withToolTenantDb(context, async (tx) => {
				const [existing] = await tx
					.select()
					.from(treatmentPlanItemsNew)
					.where(
						and(
							eq(treatmentPlanItemsNew.id, args.itemId),
							eq(treatmentPlanItemsNew.planId, args.planId),
							eq(treatmentPlanItemsNew.organizationId, orgId),
						),
					)
					.limit(1);
				if (!existing) return buildNotFoundOutcome("Позиция плана лечения не найдена в текущей клинике.");
				const patch: Partial<typeof treatmentPlanItemsNew.$inferInsert> = {};
				if (args.stageId !== undefined) patch.stageId = args.stageId;
				if (args.name !== undefined) patch.name = args.name;
				if (args.toothNumber !== undefined) patch.toothNumber = args.toothNumber;
				if (args.quantity !== undefined) patch.quantity = args.quantity;
				if (args.phase !== undefined) patch.phase = args.phase;
				if (args.unitPriceKopecks !== undefined) {
					const unitKop = BigInt(args.unitPriceKopecks);
					patch.priceKopecks = unitKop;
					patch.price = kopecksToNumericString(unitKop);
				}
				if (args.discountKopecks !== undefined) {
					const discKop = BigInt(args.discountKopecks);
					patch.discountKopecks = discKop;
					patch.discount = kopecksToNumericString(discKop);
				}
				await tx
					.update(treatmentPlanItemsNew)
					.set(patch)
					.where(
						and(
							eq(treatmentPlanItemsNew.id, args.itemId),
							eq(treatmentPlanItemsNew.organizationId, orgId),
						),
					);
				const total = await recomputePlanTotalInTx(tx, orgId, args.planId);
				const money = formatMoney(total);
				return {
					success: true,
					planId: args.planId,
					itemId: args.itemId,
					totalPriceKopecks: money.kopecks,
					totalPriceFormatted: money.formatted,
					message: `Позиция плана обновлена. Новый итог плана: ${money.formatted}.`,
				};
			});
		}

		case "delete_item": {
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				"удаление позиции из плана лечения",
			);
			if (guard) return guard;
			return withToolTenantDb(context, async (tx) => {
				const deleted = await tx
					.delete(treatmentPlanItemsNew)
					.where(
						and(
							eq(treatmentPlanItemsNew.id, args.itemId),
							eq(treatmentPlanItemsNew.planId, args.planId),
							eq(treatmentPlanItemsNew.organizationId, orgId),
						),
					)
					.returning({ id: treatmentPlanItemsNew.id, name: treatmentPlanItemsNew.name });
				if (deleted.length === 0) {
					return buildNotFoundOutcome("Позиция плана лечения не найдена в текущей клинике.");
				}
				const total = await recomputePlanTotalInTx(tx, orgId, args.planId);
				const money = formatMoney(total);
				return {
					success: true,
					planId: args.planId,
					deletedItemId: args.itemId,
					totalPriceKopecks: money.kopecks,
					totalPriceFormatted: money.formatted,
					message: `Позиция «${deleted[0]?.name ?? args.itemId}» удалена. Новый итог плана: ${money.formatted}.`,
				};
			});
		}

		case "update_plan_status": {
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`перевод плана лечения в статус «${args.status}»`,
			);
			if (guard) return guard;
			return withToolTenantDb(context, async (tx) => {
				const [updated] = await tx
					.update(treatmentPlans)
					.set({
						status: args.status,
						...(args.status === "Approved" ? { approvedAt: new Date() } : {}),
						...(args.alternativeStatus ? { alternativeStatus: args.alternativeStatus } : {}),
						...(args.declinedReason !== undefined ? { declinedReason: args.declinedReason } : {}),
						version: sql`${treatmentPlans.version} + 1`,
						updatedAt: new Date(),
					})
					.where(and(eq(treatmentPlans.id, args.planId), eq(treatmentPlans.organizationId, orgId)))
					.returning({
						id: treatmentPlans.id,
						patientId: treatmentPlans.patientId,
						name: treatmentPlans.name,
						status: treatmentPlans.status,
						alternativeStatus: treatmentPlans.alternativeStatus,
					});
				if (!updated) return buildNotFoundOutcome("План лечения не найден в текущей клинике.");
				return {
					success: true,
					patientId: updated.patientId,
					plan: updated,
					message: `План «${updated.name}» переведён в статус «${updated.status}».`,
				};
			});
		}

		case "apply_bundle": {
			const bundle = CANONICAL_CLINICAL_BUNDLES.find((b) => b.id === args.bundleId);
			if (!bundle) return buildNotFoundOutcome(`Клинический комплекс «${args.bundleId}» не найден.`);
			const selectedItems =
				args.selectedItemIds && args.selectedItemIds.length > 0
					? bundle.items.filter((it) => args.selectedItemIds?.includes(it.id))
					: bundle.items.filter((it) => it.defaultSelected !== false);
			if (selectedItems.length === 0) {
				return buildValidationOutcome("В выбранном клиническом комплексе не осталось позиций.");
			}
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`добавление клинического комплекса «${bundle.title}» в план лечения`,
			);
			if (guard) return guard;
			return withToolTenantDb(context, async (tx) => {
				const [plan] = await tx
					.select({ id: treatmentPlans.id, patientId: treatmentPlans.patientId })
					.from(treatmentPlans)
					.where(and(eq(treatmentPlans.id, args.planId), eq(treatmentPlans.organizationId, orgId)))
					.limit(1);
				if (!plan) return buildNotFoundOutcome("План лечения не найден в текущей клинике.");
				const tooth = bundle.requiresTooth ? args.toothNumber ?? bundle.defaultTooth : undefined;
				const isDemo = isDemoShowcaseMode() && isDemoOrganizationId(orgId);
				const catalogLookup = await loadCatalogMatchesForBundle(tx, orgId, selectedItems);
				const unresolvedServices: Array<{
					serviceCode: string;
					code804n: string;
					name: string;
				}> = [];
				for (const it of selectedItems) {
					const resolved = resolveAiBundleItemPrice(it, catalogLookup, isDemo);
					const unitKop = resolved.priceKopecks;
					if (resolved.requiresManualPricing) {
						unresolvedServices.push({
							serviceCode: it.serviceCode,
							code804n: it.code804n || it.serviceCode,
							name: it.name,
						});
					}
					await tx.insert(treatmentPlanItemsNew).values({
						organizationId: orgId,
						planId: plan.id,
						toothNumber: tooth ?? null,
						priceId: resolved.priceId,
						name: tooth ? `[Зуб ${tooth}] ${it.name}` : it.name,
						quantity: 1,
						price: kopecksToNumericString(unitKop),
						discount: "0.00",
						priceKopecks: unitKop,
						discountKopecks: 0n,
						phase: bundle.stageNumber,
						isBundle: true,
						doctorId: context.doctorId ?? context.userId ?? null,
					});
				}
				const total = await recomputePlanTotalInTx(tx, orgId, plan.id);
				const money = formatMoney(total);
				const hasUnresolved = unresolvedServices.length > 0;
				const unresolvedNames = unresolvedServices.map((u) => u.name).join(", ");
				const pricingNotice = hasUnresolved
					? unresolvedServices.length === selectedItems.length
						? ` Позиции добавлены без цены — заполните в прейскуранте или плане: ${unresolvedNames}.`
						: ` Без цены в прейскуранте (${unresolvedServices.length} из ${selectedItems.length}) — заполните в плане: ${unresolvedNames}.`
					: "";
				return {
					success: true,
					patientId: plan.patientId,
					planId: plan.id,
					bundleId: bundle.id,
					addedItemsCount: selectedItems.length,
					totalPriceKopecks: money.kopecks,
					totalPriceFormatted: money.formatted,
					requiresManualPricing: hasUnresolved,
					unresolvedServices,
					message: `Комплекс «${bundle.title}» (${selectedItems.length} поз.) добавлен в план. Итог: ${money.formatted}.${pricingNotice}`,
				};
			});
		}

		case "link_plan_invoice": {
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				"привязка счёта к плану лечения",
			);
			if (guard) return guard;
			return withToolTenantDb(context, async (tx) => {
				const [plan] = await tx
					.select({ id: treatmentPlans.id, patientId: treatmentPlans.patientId })
					.from(treatmentPlans)
					.where(and(eq(treatmentPlans.id, args.planId), eq(treatmentPlans.organizationId, orgId)))
					.limit(1);
				if (!plan) return buildNotFoundOutcome("План лечения не найден в текущей клинике.");
				const [updatedInv] = await tx
					.update(patientInvoices)
					.set({ treatmentPlanId: plan.id })
					.where(
						and(
							eq(patientInvoices.id, args.invoiceId),
							eq(patientInvoices.organizationId, orgId),
						),
					)
					.returning({ id: patientInvoices.id, status: patientInvoices.status });
				if (!updatedInv) return buildNotFoundOutcome("Счёт не найден в текущей клинике.");
				return {
					success: true,
					patientId: plan.patientId,
					planId: plan.id,
					invoiceId: updatedInv.id,
					message: "Счёт привязан к плану лечения.",
				};
			});
		}
	}
}

export const manageTreatmentPlansTool: DentalToolEntry<typeof manageTreatmentPlansSchema> = {
	name: "manage_treatment_plans",
	description:
		"Планы лечения и 3-тарифные сметы в копейках: список, чтение, создание с этапами и позициями, готовые клинические комплексы, смена статуса и привязка счёта.",
	titleRu: "Управление планами лечения и сметами",
	schema: manageTreatmentPlansSchema,
	destructive: true,
	isDestructiveForArgs: (raw) => !READ_ACTIONS.has(readActionName(raw)),
	isHardLockedForArgs: (raw) => HARD_LOCK_ACTIONS.has(readActionName(raw)),
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition(
		"manage_treatment_plans",
		"Чтение и создание планов лечения, этапов, позиций в копейках, клинических комплексов и привязка к счёту.",
		manageTreatmentPlansSchema,
	),
	handler: handleManageTreatmentPlans,
};
