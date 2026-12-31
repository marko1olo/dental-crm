import { and, asc, eq, inArray, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import { generateUuidV7, multiplyKopecksFractional } from "@dental/shared";
import { evaluateClinicalRulesInDb } from "../../../../db/clinicalQuery.js";
import type { TenantDb } from "../../../../db/rls.js";
import {
	patientInvoices,
	payments,
	serviceCatalogItems,
	treatmentItems,
	treatmentPlans,
} from "../../../../db/schema.js";
import { chargeLineKopecks, rublesFromKopecks } from "../../../../money/patientDebt.js";
import {
	LEDGER_STATUSES_OWNED_BY_PLAN,
	UUID_SHAPE,
} from "../../../odontogram/types.js";
import { TreatmentPlanRouteError } from "../../treatmentPlanRouteError.js";
import {
	batchSyncUpdateTreatmentItems,
	chunkBatchRows,
	type TreatmentItemSyncUpdateRow,
} from "./treatmentPlanBatchUpdate.js";

export interface SyncPlanLedgerItemInput {
	treatmentPlanItemId?: string | null | undefined;
	priceId?: string | null | undefined;
	name?: string | null | undefined;
	toothNumber?: number | null | undefined;
	quantity: number;
	price: number;
	discount: number;
	discountPercent?: number | undefined;
	discountKopecks?: number | bigint | undefined;
	priceKopecks?: number | bigint | undefined;
	unitPriceKopecks?: number | undefined;
	totalPriceKopecks?: number | undefined;
	phase?: number | undefined;
	isAuto?: boolean | undefined;
	isCustom?: boolean | undefined;
	doctorId?: string | null | undefined;
}

export interface SyncPlanLedgerParams {
	organizationId: string;
	patientId: string;
	savedPlanId: string;
	items: SyncPlanLedgerItemInput[];
	patientSignature?: string | null | undefined;
	allowClinicalBlockerOverride?: boolean | undefined;
	clinicalBlockerOverrideReason?: string | null | undefined;
	logger?: { warn: (obj: unknown, msg: string) => void } | undefined;
}

/**
 * syncUpsertPlanLedgerItems — Синхронизация книги лечения (treatment_items) при сохранении/ревизии плана.
 * Мандаты 8b, 8e: целостный финансовый контур, детерминированные слоты и учет клинических правил.
 */
export async function syncUpsertPlanLedgerItems(
	tx: TenantDb,
	params: SyncPlanLedgerParams,
): Promise<void> {
	const {
		organizationId,
		patientId,
		savedPlanId,
		items,
		patientSignature,
		allowClinicalBlockerOverride,
		clinicalBlockerOverrideReason,
		logger,
	} = params;

	const ownedRows = await tx
		.select({
			id: treatmentItems.id,
			status: treatmentItems.status,
			visitId: treatmentItems.visitId,
			treatmentPlanItemId: treatmentItems.treatmentPlanItemId,
		})
		.from(treatmentItems)
		.where(
			and(
				eq(treatmentItems.organizationId, organizationId),
				eq(treatmentItems.patientId, patientId),
				eq(treatmentItems.treatmentPlanId, savedPlanId),
			),
		);

	const existingByPlanItemId = new Map<string, (typeof ownedRows)[0]>();
	for (const row of ownedRows) {
		if (row.treatmentPlanItemId && row.status !== "cancelled") {
			const key = row.treatmentPlanItemId.toLowerCase();
			const prev = existingByPlanItemId.get(key);
			const isProtected =
				row.visitId !== null || !LEDGER_STATUSES_OWNED_BY_PLAN.has(row.status);
			if (!prev || isProtected) {
				existingByPlanItemId.set(key, row);
			}
		}
	}

	const usedRowIds = new Set<string>();

	if (items.length === 0) {
		// Аннулируем все незавершенные позиции пустого плана
		const obsoleteRows = ownedRows.filter(
			(row) => row.visitId === null && LEDGER_STATUSES_OWNED_BY_PLAN.has(row.status),
		);
		if (obsoleteRows.length > 0) {
			await tx
				.update(treatmentItems)
				.set({ status: "cancelled" })
				.where(
					and(
						eq(treatmentItems.organizationId, organizationId),
						inArray(treatmentItems.id, obsoleteRows.map((r) => r.id)),
					),
				);
		}
		return;
	}

	const priceIdCandidates = [
		...new Set(
			items
				.map((item) => item.priceId)
				.filter((priceId): priceId is string => Boolean(priceId && UUID_SHAPE.test(priceId))),
		),
	];
	const codeCandidates = [
		...new Set(
			items
				.map((item) => item.priceId?.trim().toUpperCase())
				.filter((id): id is string => Boolean(id && !UUID_SHAPE.test(id) && id.length > 0)),
		),
	];
	const titleCandidates = [
		...new Set(
			items
				.map((item) => item.name?.trim().toLowerCase().replace(/ё/g, "е"))
				.filter((t): t is string => Boolean(t && t.length > 0)),
		),
	];

	const orConditions: SQL<unknown>[] = [];
	if (priceIdCandidates.length > 0) {
		orConditions.push(inArray(serviceCatalogItems.id, priceIdCandidates));
	}
	if (codeCandidates.length > 0) {
		orConditions.push(inArray(sql`upper(btrim(${serviceCatalogItems.code}))`, codeCandidates));
		orConditions.push(inArray(sql`upper(btrim(${serviceCatalogItems.order804nCode}))`, codeCandidates));
	}
	if (titleCandidates.length > 0) {
		orConditions.push(
			inArray(sql`lower(replace(btrim(${serviceCatalogItems.title}), 'ё', 'е'))`, titleCandidates),
		);
	}

	const matchedServices = orConditions.length > 0
		? await tx
				.select({
					id: serviceCatalogItems.id,
					code: serviceCatalogItems.code,
					order804nCode: serviceCatalogItems.order804nCode,
					title: serviceCatalogItems.title,
				})
				.from(serviceCatalogItems)
				.where(
					and(
						eq(serviceCatalogItems.organizationId, organizationId),
						or(...orConditions),
					),
				)
		: [];

	const serviceLookup = new Map<string, string>();
	for (const svc of matchedServices) {
		serviceLookup.set(svc.id.toLowerCase(), svc.id);
		if (svc.code) serviceLookup.set(svc.code.trim().toLowerCase(), svc.id);
		if (svc.order804nCode) serviceLookup.set(svc.order804nCode.trim().toLowerCase(), svc.id);
		if (svc.title) serviceLookup.set(svc.title.trim().toLowerCase().replace(/ё/g, "е"), svc.id);
	}

	const knownServiceIds = new Set<string>(matchedServices.map((row) => row.id));

	const completedItems = await tx
		.select({ serviceId: treatmentItems.serviceId })
		.from(treatmentItems)
		.where(
			and(
				eq(treatmentItems.organizationId, organizationId),
				eq(treatmentItems.patientId, patientId),
				eq(treatmentItems.status, "completed"),
			),
		);

	const evaluation = await evaluateClinicalRulesInDb(organizationId, {
		patientId,
		serviceIds: Array.from(knownServiceIds),
		completedServiceIds: completedItems
			.map((r) => r.serviceId)
			.filter((id): id is string => Boolean(id)),
		enforceBlockers: false,
	}, tx);

	const blockingRule = evaluation.evaluations.find(
		(e) => !e.resolved && e.severity === "blocker",
	);
	if (blockingRule) {
		logger?.warn(
			{
				patientId,
				planId: savedPlanId,
				blockingRule: blockingRule.message,
				overrideReason: clinicalBlockerOverrideReason ?? "Переопределение клинических ограничений",
			},
			`[Автономия врача] План лечения сохранен под ответственность врача: ${blockingRule.message}`,
		);
	}

	const ledgerStatus: "proposed" | "approved" = patientSignature ? "approved" : "proposed";

	const toInsert: (typeof treatmentItems.$inferInsert)[] = [];
	const toUpdate: TreatmentItemSyncUpdateRow[] = [];

	for (const item of items) {
		const unitPriceKopNum = item.unitPriceKopecks != null
			? Math.round(item.unitPriceKopecks)
			: chargeLineKopecks({
				patientId,
				status: ledgerStatus,
				unitPriceRub: item.price,
				quantity: 1,
				discountRub: 0,
			});
		const discountKopNum = item.discountKopecks != null
			? Number(item.discountKopecks)
			: chargeLineKopecks({
				patientId,
				status: ledgerStatus,
				unitPriceRub: item.discount || 0,
				quantity: 1,
				discountRub: 0,
			});
		const lineTotalKopNum = item.totalPriceKopecks != null
			? Math.round(item.totalPriceKopecks)
			: item.priceKopecks != null
				? Number(item.priceKopecks)
				: Math.max(0, multiplyKopecksFractional(unitPriceKopNum, item.quantity) - discountKopNum);

		const resolvedServiceId =
			(item.priceId ? serviceLookup.get(item.priceId.trim().toLowerCase()) : null) ||
			(item.name ? serviceLookup.get(item.name.trim().toLowerCase().replace(/ё/g, "е")) : null) ||
			(item.priceId && knownServiceIds.has(item.priceId) ? item.priceId : null);

		// DEF-PLAN-02 / Мандат 8bm: Честный Line Total в копейках для treatment_items.priceKopecks (со скидкой)
		const lineTotalKopecks = lineTotalKopNum;
		const unitPriceKopecks = unitPriceKopNum;
		const discountKopecks = discountKopNum;

		let existingRow: (typeof ownedRows)[0] | undefined;
		let rowId: string | undefined;

		const planItemIdKey = item.treatmentPlanItemId ? item.treatmentPlanItemId.toLowerCase() : null;
		if (planItemIdKey) {
			const candidate = existingByPlanItemId.get(planItemIdKey);
			if (candidate) {
				if (candidate.visitId !== null || !LEDGER_STATUSES_OWNED_BY_PLAN.has(candidate.status)) {
					// Строка уже привязана к приёму или вышла из-под владения плана — не дублируем и не перезаписываем
					usedRowIds.add(candidate.id.toLowerCase());
					continue;
				}
				existingRow = candidate;
				rowId = candidate.id;
			}
		}

		if (!rowId) {
			rowId = generateUuidV7();
		}

		usedRowIds.add(rowId.toLowerCase());

		if (existingRow && existingRow.visitId === null && LEDGER_STATUSES_OWNED_BY_PLAN.has(existingRow.status)) {
			// Накапливаем обновления для единого параметризованного батча UPDATE ... FROM (VALUES ...)
			toUpdate.push({
				id: existingRow.id,
				serviceId: resolvedServiceId,
				toothCode:
					item.toothNumber === null || item.toothNumber === undefined
						? null
						: String(item.toothNumber),
				title: item.name?.trim() || item.priceId || "Индивидуальная услуга",
				quantity: String(item.quantity),
				priceKopecks: lineTotalKopecks,
				unitPriceKopecks: unitPriceKopecks,
				discountKopecks: discountKopecks,
				status: ledgerStatus,
				plannedDoctorUserId: item.doctorId ?? null,
				treatmentPlanItemId: item.treatmentPlanItemId ?? null,
			});
		} else {
			toInsert.push({
				id: rowId,
				organizationId,
				patientId,
				treatmentPlanId: savedPlanId,
				treatmentPlanItemId: item.treatmentPlanItemId ?? null,
				visitId: null,
				serviceId: resolvedServiceId,
				toothCode:
					item.toothNumber === null || item.toothNumber === undefined
						? null
						: String(item.toothNumber),
				title: item.name?.trim() || item.priceId || "Индивидуальная услуга",
				quantity: String(item.quantity),
				priceKopecks: BigInt(lineTotalKopecks),
				unitPriceKopecks: BigInt(unitPriceKopecks),
				discountKopecks: BigInt(discountKopecks),
				status: ledgerStatus,
				plannedDoctorUserId: item.doctorId ?? null,
				notes: null,
			});
		}
	}

	if (toUpdate.length > 0) {
		await batchSyncUpdateTreatmentItems(tx, organizationId, toUpdate);
	}

	if (toInsert.length > 0) {
		for (const chunk of chunkBatchRows(toInsert)) {
			await tx.insert(treatmentItems).values(chunk);
		}
	}

	// DEF-PLAN-03 / Red Team: Ликвидация слепого DELETE в книге лечения.
	// Аннулируем (status: "cancelled") все строки плана, удаленные из сметы, с сохранением истории.
	const obsoleteRows = ownedRows.filter(
		(row) =>
			row.visitId === null &&
			LEDGER_STATUSES_OWNED_BY_PLAN.has(row.status) &&
			!usedRowIds.has(row.id.toLowerCase()),
	);

	if (obsoleteRows.length > 0) {
		const obsoleteIds = obsoleteRows.map((r) => r.id);
		for (const chunkIds of chunkBatchRows(obsoleteIds)) {
			await tx
				.update(treatmentItems)
				.set({
					status: "cancelled",
				})
				.where(
					and(
						eq(treatmentItems.organizationId, organizationId),
						inArray(treatmentItems.id, chunkIds),
					),
				);
		}
	}
}

export interface CancelRejectedPlanTierLedgerParams {
	organizationId: string;
	patientId: string;
	approvedPlanId: string;
	planGroupId?: string | null | undefined;
}

/**
 * cancelRejectedPlanTierLedgerItems — При смене тарифа или утверждении альтернативного плана
 * аннулирует (status: "cancelled") все незавершенные позиции отвергнутых вариантов из той же группы планов.
 * Мандаты 8b, 8e: целостность книги лечения (treatment_items) и предотвращение задвоения услуг.
 */
export async function cancelRejectedPlanTierLedgerItems(
	tx: TenantDb,
	params: CancelRejectedPlanTierLedgerParams,
): Promise<number> {
	const { organizationId, patientId, approvedPlanId } = params;

	let planGroupId = params.planGroupId;
	if (!planGroupId) {
		const [currentPlan] = await tx
			.select({ planGroupId: treatmentPlans.planGroupId })
			.from(treatmentPlans)
			.where(
				and(
					eq(treatmentPlans.id, approvedPlanId),
					eq(treatmentPlans.organizationId, organizationId),
				),
			)
			.limit(1);
		planGroupId = currentPlan?.planGroupId ?? null;
	}

	if (!planGroupId) {
		return 0;
	}

	// 1. Находим и блокируем все отвергнутые планы в той же группе в детерминированном порядке
	const siblingPlans = await tx
		.select({ id: treatmentPlans.id })
		.from(treatmentPlans)
		.where(
			and(
				eq(treatmentPlans.organizationId, organizationId),
				eq(treatmentPlans.patientId, patientId),
				eq(treatmentPlans.planGroupId, planGroupId),
				ne(treatmentPlans.id, approvedPlanId),
			),
		)
		.orderBy(asc(treatmentPlans.id))
		.for("update");

	if (siblingPlans.length === 0) {
		return 0;
	}

	const siblingIds = siblingPlans.map((p) => p.id);

	// 1а. Не даём молча отклонить тариф, если по нему уже есть выполненные позиции
	const completedSiblingItems = await tx
		.select({ id: treatmentItems.id })
		.from(treatmentItems)
		.where(
			and(
				eq(treatmentItems.organizationId, organizationId),
				eq(treatmentItems.patientId, patientId),
				inArray(treatmentItems.treatmentPlanId, siblingIds),
				eq(treatmentItems.status, "completed"),
			),
		)
		.limit(1);

	if (completedSiblingItems.length > 0) {
		throw new TreatmentPlanRouteError(
			409,
			"PlanTierHasCompletedItems",
			"Нельзя переключить тариф: по предыдущему варианту плана уже есть выполненные процедуры. Сначала завершите расчёт или оформите корректировку.",
		);
	}

	// 1б. Блокируем переключение при оплаченном счёте старого тарифа; неоплаченные счета старого тарифа аннулируем
	const siblingInvoices = await tx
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
				inArray(patientInvoices.treatmentPlanId, siblingIds),
				notInArray(patientInvoices.status, ["voided", "cancelled"]),
			),
		)
		.orderBy(asc(patientInvoices.id))
		.limit(100)
		.for("update");

	if (siblingInvoices.length > 0) {
		const siblingInvoiceIds = siblingInvoices.map((inv) => inv.id);
		const paidRows = await tx
			.select({ id: payments.id })
			.from(payments)
			.where(
				and(
					eq(payments.organizationId, organizationId),
					inArray(payments.invoiceId, siblingInvoiceIds),
					eq(payments.status, "paid"),
				),
			)
			.limit(1);

		const hasPaidSiblingInvoice =
			paidRows.length > 0 ||
			siblingInvoices.some(
				(inv) =>
					inv.status === "paid" ||
					inv.status === "partially_paid" ||
					inv.paidAt !== null,
			);

		if (hasPaidSiblingInvoice) {
			throw new TreatmentPlanRouteError(
				409,
				"PlanTierHasPaidInvoice",
				"Нельзя переключить тариф: по предыдущему варианту плана уже есть оплаченный или частично оплаченный счёт. Сначала оформите возврат или перенос оплаты.",
			);
		}

		await tx
			.update(patientInvoices)
			.set({
				status: "voided",
				updatedAt: new Date(),
				isSynced: false,
				version: sql`${patientInvoices.version} + 1`,
			})
			.where(
				and(
					eq(patientInvoices.organizationId, organizationId),
					inArray(patientInvoices.id, siblingInvoiceIds),
				),
			);
	}

	// 2. Помечаем отвергнутые альтернативные планы как Rejected
	await tx
		.update(treatmentPlans)
		.set({
			alternativeStatus: "declined",
			status: "Rejected",
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(treatmentPlans.organizationId, organizationId),
				inArray(treatmentPlans.id, siblingIds),
			),
		);

	// 3. Аннулируем все незавершенные позиции отвергнутых тарифов в treatment_items
	const updated = await tx
		.update(treatmentItems)
		.set({
			status: "cancelled",
		})
		.where(
			and(
				eq(treatmentItems.organizationId, organizationId),
				eq(treatmentItems.patientId, patientId),
				inArray(treatmentItems.status, ["proposed", "approved"]),
				sql`${treatmentItems.visitId} IS NULL`,
				inArray(treatmentItems.treatmentPlanId, siblingIds),
			),
		)
		.returning({ id: treatmentItems.id });

	return updated.length;
}
