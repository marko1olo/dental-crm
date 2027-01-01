import {
	REORDER_COVER_DAYS,
	REORDER_LOOKBACK_DAYS,
	computeInventoryReorderSuggestion,
	formatDateKeyInTimeZone,
	formatShortEntityCode,
	parseStrictFiniteNumber,
	resolveCostKopecks,
	type GenerateSuggestedPurchaseOrdersInput,
} from "@dental/shared";
import { and, asc, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import type { TenantDb } from "../../db/client.js";
import {
	appointments,
	chairs,
	clinics,
	inventoryItems,
	inventorySuppliers,
	purchaseOrderItems,
	purchaseOrders,
	treatmentItems,
} from "../../db/schema.js";
import {
	DEFAULT_LEAD_TIME_DAYS,
	aggregateNetInventoryConsumption,
	aggregateOpenPurchaseOrderUnits,
	loadSupplierProcurementContext,
	resolveInventorySafetyStock,
} from "../inventory/inventoryConsumptionSql.js";
import {
	findDbProcedureItems,
	resolveServiceMeta,
} from "../inventory/fefoModules/procedureBomResolver.js";
import { clinicTimeZone, DEFAULT_CLINIC_TIME_ZONE } from "../reports/managerReports/timezone.js";
import { requireSafeKopecksNumber } from "../../core/safeJson.js";
import { createApiLogger } from "../../observability/logger.js";
import { SupplyEdoDomainError } from "./supplyEdoErrors.js";

const logger = createApiLogger("procurementForecastService");

const USAGE_LOOKBACK_DAYS = 30;
const UPCOMING_BOM_HORIZON_DAYS = 14;

export interface ProcurementForecastRow {
	inventoryItemId: string;
	inventoryItemName: string;
	sku: string | null;
	unit: string;
	currentStock: number;
	criticalThreshold: number;
	avgDailyUsage30d: number;
	upcomingBom14d: number;
	leadTimeDays: number;
	reorderPointUnits: number;
	deficitBaseUnits: number;
	suggestedOrderPacks: number;
	suggestedOrderBaseUnits: number;
	preferredSupplierId: string | null;
	preferredSupplierName: string | null;
	preferredSupplierSku: string | null;
	packMultiplier: number;
	estimatedUnitCostKopecks: number;
	estimatedLineTotalKopecks: number;
}

export async function computeProcurementForecast(
	tx: TenantDb,
	organizationId: string,
	filters: {
		clinicId?: string | undefined;
		supplierId?: string | undefined;
		onlyDeficit?: boolean | undefined;
		limit?: number | undefined;
	},
): Promise<{
	generatedAtIso: string;
	clinicId: string | null;
	inventoryScope: "organization";
	items: ProcurementForecastRow[];
}> {
	if (filters.clinicId) {
		const [branch] = await tx
			.select({ id: clinics.id })
			.from(clinics)
			.where(and(eq(clinics.id, filters.clinicId), eq(clinics.organizationId, organizationId)))
			.limit(1);
		if (!branch) {
			throw new SupplyEdoDomainError(404, "ClinicNotFound", "Филиал не найден в текущей клинике.");
		}
	}

	const items = await tx
		.select()
		.from(inventoryItems)
		.where(eq(inventoryItems.organizationId, organizationId))
		.orderBy(asc(inventoryItems.name), asc(inventoryItems.id))
		.limit(2000);

	if (items.length === 0) {
		return {
			generatedAtIso: new Date().toISOString(),
			clinicId: filters.clinicId ?? null,
			inventoryScope: "organization",
			items: [],
		};
	}

	const now = new Date();
	const primaryLookbackFrom = new Date(
		now.getTime() - REORDER_LOOKBACK_DAYS * 24 * 60 * 60 * 1000,
	);
	const secondaryLookbackFrom = new Date(
		now.getTime() - USAGE_LOOKBACK_DAYS * 24 * 60 * 60 * 1000,
	);
	const upcomingTo = new Date(
		now.getTime() + UPCOMING_BOM_HORIZON_DAYS * 24 * 60 * 60 * 1000,
	);

	// 1. Исторический нетто-расход (90 дн. + срез 30 дн. внутри PG18 через GROUP BY / FILTER, с учётом сторно) — строго последовательно внутри одной TX
	const { primaryByItemId: usage90dByItemId, secondaryByItemId: usage30dByItemId } =
		await aggregateNetInventoryConsumption(tx, organizationId, {
			primaryCutoffDate: primaryLookbackFrom,
			secondaryCutoffDate: secondaryLookbackFrom,
		});
	const onOrderByItemId = await aggregateOpenPurchaseOrderUnits(tx, organizationId);
	const { supplierById, mappingByItemId } = await loadSupplierProcurementContext(
		tx,
		organizationId,
		{
			supplierIdFilter: filters.supplierId,
		},
	);

	// 2. Подтверждённые записи на ближайшие 14 дней + BOM согласованных/в работе услуг (без proposed-тарифов)
	// NOTE (schema limitation — DDL 0365+ candidate): `appointments` has no own `clinic_id` column,
	// so `filters.clinicId` scopes via `innerJoin(chairs)` on `chairs.clinicId`. Appointments with
	// `chairId IS NULL` cannot be attributed to a specific branch and are omitted from branch-scoped forecasts.
	const upcomingAppts = filters.clinicId
		? await tx
				.select({
					id: appointments.id,
					patientId: appointments.patientId,
				})
				.from(appointments)
				.innerJoin(
					chairs,
					and(
						eq(chairs.id, appointments.chairId),
						eq(chairs.organizationId, organizationId),
					),
				)
				.where(
					and(
						eq(appointments.organizationId, organizationId),
						eq(chairs.clinicId, filters.clinicId),
						inArray(appointments.status, ["planned", "confirmed", "arrived"]),
						gte(appointments.startsAt, now),
						lte(appointments.startsAt, upcomingTo),
						eq(appointments.isTrainingSandbox, false),
					),
				)
				.orderBy(asc(appointments.startsAt), asc(appointments.id))
				.limit(5000)
		: await tx
				.select({
					id: appointments.id,
					patientId: appointments.patientId,
				})
				.from(appointments)
				.where(
					and(
						eq(appointments.organizationId, organizationId),
						inArray(appointments.status, ["planned", "confirmed", "arrived"]),
						gte(appointments.startsAt, now),
						lte(appointments.startsAt, upcomingTo),
						eq(appointments.isTrainingSandbox, false),
					),
				)
				.orderBy(asc(appointments.startsAt), asc(appointments.id))
				.limit(5000);

	const upcomingPatientIds = Array.from(
		new Set(
			upcomingAppts
				.map((a) => a.patientId)
				.filter((p): p is string => Boolean(p)),
		),
	);

	const upcomingBomByItemId = new Map<string, number>();
	if (upcomingPatientIds.length > 0) {
		const plannedItems = await tx
			.select({
				patientId: treatmentItems.patientId,
				serviceId: treatmentItems.serviceId,
				quantity: treatmentItems.quantity,
			})
			.from(treatmentItems)
			.where(
				and(
					eq(treatmentItems.organizationId, organizationId),
					inArray(treatmentItems.patientId, upcomingPatientIds),
					isNull(treatmentItems.visitId),
					// Exclude "proposed" so alternative 3-tier plans (economy/optimum/premium) are not summed together
					inArray(treatmentItems.status, ["approved", "in_progress"]),
				),
			)
			.orderBy(asc(treatmentItems.id))
			.limit(10000);

		const serviceBomCache = new Map<
			string,
			Array<{ inventoryItemId: string; quantity: number }>
		>();

		for (const planned of plannedItems) {
			if (!planned.serviceId) continue;
			const parsedQty =
				planned.quantity === null || planned.quantity === undefined
					? 1
					: parseStrictFiniteNumber(planned.quantity);
			if (parsedQty === null || parsedQty <= 0) {
				logger.warn(
					{ organizationId, serviceId: planned.serviceId, rawQuantity: planned.quantity },
					"[procurementForecastService] Skipping planned treatment item with invalid quantity",
				);
				continue;
			}
			const svcQty = parsedQty;
			let bom = serviceBomCache.get(planned.serviceId);
			if (!bom) {
				const meta = await resolveServiceMeta(
					tx,
					organizationId,
					planned.serviceId,
				);
				const resolved = await findDbProcedureItems(
					tx,
					organizationId,
					planned.serviceId,
					meta,
					1,
				);
				bom = resolved.map((r) => ({
					inventoryItemId: r.inventoryItemId,
					quantity: r.quantity,
				}));
				serviceBomCache.set(planned.serviceId, bom);
			}
			for (const b of bom) {
				upcomingBomByItemId.set(
					b.inventoryItemId,
					(upcomingBomByItemId.get(b.inventoryItemId) ?? 0) + b.quantity * svcQty,
				);
			}
		}
	}

	// 3. Предпочтительные поставщики, упаковка и расчёт ROP по единому SSOT (@dental/shared + inventoryConsumptionSql)
	const rows: ProcurementForecastRow[] = [];
	for (const item of items) {
		const mapping = mappingByItemId.get(item.id);
		if (filters.supplierId && !mapping) continue;

		const supplier = mapping ? supplierById.get(mapping.supplierId) : undefined;
		const leadTimeDays = supplier?.leadTimeDays ?? DEFAULT_LEAD_TIME_DAYS;
		const packMultiplier =
			mapping && mapping.packMultiplier > 0 ? mapping.packMultiplier : 1;

		const safeCurrentStock =
			parseStrictFiniteNumber(item.currentQty ?? item.stockQuantity) ?? 0;
		const safetyStock = resolveInventorySafetyStock(item.criticalThreshold, item.minQty);

		const total90d = usage90dByItemId.get(item.id) ?? 0;
		const total30d = usage30dByItemId.get(item.id) ?? 0;
		const avgDailyUsage30d = Number((total30d / USAGE_LOOKBACK_DAYS).toFixed(4));
		const upcomingBom14d = Math.max(
			0,
			Number((upcomingBomByItemId.get(item.id) ?? 0).toFixed(4)),
		);
		const onOrder = onOrderByItemId.get(item.id) ?? 0;

		const resolvedCostKop =
			mapping && mapping.lastUnitCostKopecks > 0n
				? mapping.lastUnitCostKopecks
				: resolveCostKopecks(
						item.unitCostKopecks,
						undefined,
						item.pricePerUnitKopecks,
						item.pricePerUnit,
					);
		const safeUnitCostKopBig = resolvedCostKop > 0n ? resolvedCostKop : 0n;
		const estimatedUnitCostKopecks = requireSafeKopecksNumber(
			safeUnitCostKopBig,
			"procurementForecast.estimatedUnitCostKopecks",
		);

		const suggestion = computeInventoryReorderSuggestion(
			{
				inventoryItemId: item.id,
				itemName: item.name,
				category: item.category ?? "material",
				unit: item.unit ?? "шт.",
				stockQuantity: safeCurrentStock,
				minQuantity: safetyStock,
				usage90d: total90d,
				onOrder,
				leadTimeDays,
				supplierId: supplier?.id ?? null,
				supplierName: supplier?.name ?? null,
				unitPriceRub: 0,
				unitPriceKopecks: estimatedUnitCostKopecks,
			},
			{
				lookbackDays: REORDER_LOOKBACK_DAYS,
				coverDays: REORDER_COVER_DAYS,
			},
		);

		// Keep upcomingBom14d as an explicit demand term rather than polluting minQuantity / safetyStock
		const reorderPointUnits = suggestion.reorderPoint + upcomingBom14d;
		const deficitBaseUnits = Math.max(0, Math.ceil(reorderPointUnits - suggestion.availableQuantity));
		const coverUnits = Math.ceil(suggestion.dailyUsage * REORDER_COVER_DAYS);
		const targetOrderUnits =
			deficitBaseUnits > 0
				? Math.max(
						suggestion.suggestedQuantity,
						Math.ceil(reorderPointUnits + coverUnits - suggestion.availableQuantity),
					)
				: suggestion.suggestedQuantity;
		const suggestedOrderPacks =
			targetOrderUnits <= 0
				? 0
				: Math.max(1, Math.ceil(targetOrderUnits / packMultiplier));
		const suggestedOrderBaseUnits =
			suggestedOrderPacks <= 0 ? 0 : Math.ceil(suggestedOrderPacks * packMultiplier);

		if (filters.onlyDeficit && !suggestion.needsReorder && deficitBaseUnits <= 0) {
			continue;
		}

		if (!Number.isSafeInteger(suggestedOrderBaseUnits) || suggestedOrderBaseUnits < 0) {
			throw new RangeError(
				`procurementForecast.suggestedOrderBaseUnits must be a non-negative safe integer, got ${String(suggestedOrderBaseUnits)}`,
			);
		}
		const estimatedLineTotalKopecksBig =
			BigInt(suggestedOrderBaseUnits) * safeUnitCostKopBig;
		const estimatedLineTotalKopecks = requireSafeKopecksNumber(
			estimatedLineTotalKopecksBig,
			"procurementForecast.estimatedLineTotalKopecks",
		);

		rows.push({
			inventoryItemId: item.id,
			inventoryItemName: item.name,
			sku: item.sku ?? null,
			unit: item.unit ?? "шт.",
			currentStock: safeCurrentStock,
			criticalThreshold: safetyStock,
			avgDailyUsage30d,
			upcomingBom14d,
			leadTimeDays,
			reorderPointUnits,
			deficitBaseUnits,
			suggestedOrderPacks,
			suggestedOrderBaseUnits,
			preferredSupplierId: supplier?.id ?? null,
			preferredSupplierName: supplier?.name ?? null,
			preferredSupplierSku: mapping?.supplierSku ?? null,
			packMultiplier,
			estimatedUnitCostKopecks,
			estimatedLineTotalKopecks,
		});
	}

	rows.sort((a, b) => b.deficitBaseUnits - a.deficitBaseUnits);
	const limited =
		filters.limit !== undefined ? rows.slice(0, filters.limit) : rows;

	return {
		generatedAtIso: now.toISOString(),
		clinicId: filters.clinicId ?? null,
		inventoryScope: "organization",
		items: limited,
	};
}

export async function generateSuggestedPurchaseOrders(
	tx: TenantDb,
	organizationId: string,
	actorUserId: string | null,
	input: GenerateSuggestedPurchaseOrdersInput,
): Promise<{
	createdOrders: Array<{
		id: string;
		orderNumber: string;
		supplierId: string;
		supplierName: string;
		status: string;
		totalKopecks: number;
		itemsCount: number;
	}>;
}> {
	const forecast = await computeProcurementForecast(tx, organizationId, {
		...(input.clinicId ? { clinicId: input.clinicId } : {}),
		...(input.supplierId ? { supplierId: input.supplierId } : {}),
		onlyDeficit: true,
	});

	const filterItemSet = input.itemIds?.length ? new Set(input.itemIds) : null;
	const deficitRows = forecast.items.filter(
		(row) => !filterItemSet || filterItemSet.has(row.inventoryItemId),
	);

	if (deficitRows.length === 0) {
		return { createdOrders: [] };
	}

	let fallbackSupplierId = input.supplierId ?? null;
	let fallbackSupplierName = "Основной поставщик";
	if (!fallbackSupplierId) {
		const [firstSupplier] = await tx
			.select()
			.from(inventorySuppliers)
			.where(
				and(
					eq(inventorySuppliers.organizationId, organizationId),
					eq(inventorySuppliers.isActive, true),
				),
			)
			.orderBy(asc(inventorySuppliers.createdAt), asc(inventorySuppliers.id))
			.limit(1);

		if (!firstSupplier) {
			throw new SupplyEdoDomainError(
				400,
				"NoActiveSupplier",
				"Добавьте хотя бы одного активного поставщика перед формированием заявок.",
			);
		}
		fallbackSupplierId = firstSupplier.id;
		fallbackSupplierName = firstSupplier.name;
	} else {
		const [sup] = await tx
			.select()
			.from(inventorySuppliers)
			.where(
				and(
					eq(inventorySuppliers.organizationId, organizationId),
					eq(inventorySuppliers.id, fallbackSupplierId),
				),
			)
			.limit(1);
		if (!sup) {
			throw new SupplyEdoDomainError(404, "SupplierNotFound", "Поставщик не найден.");
		}
		fallbackSupplierName = sup.name;
	}

	let clinicId = input.clinicId ?? null;
	if (!clinicId) {
		const [firstClinic] = await tx
			.select({ id: clinics.id })
			.from(clinics)
			.where(eq(clinics.organizationId, organizationId))
			.orderBy(asc(clinics.createdAt))
			.limit(1);
		clinicId = firstClinic?.id ?? null;
	}

	const groupedBySupplier = new Map<
		string,
		{ supplierName: string; rows: ProcurementForecastRow[] }
	>();
	for (const row of deficitRows) {
		const supId = row.preferredSupplierId ?? fallbackSupplierId;
		const supName = row.preferredSupplierName ?? fallbackSupplierName;
		const bucket = groupedBySupplier.get(supId);
		if (bucket) {
			bucket.rows.push(row);
		} else {
			groupedBySupplier.set(supId, { supplierName: supName, rows: [row] });
		}
	}

	const tz = (await clinicTimeZone(organizationId, tx)) ?? DEFAULT_CLINIC_TIME_ZONE;
	const dateTag = formatDateKeyInTimeZone(new Date(), tz).replace(/-/g, "");
	const createdOrders: Array<{
		id: string;
		orderNumber: string;
		supplierId: string;
		supplierName: string;
		status: string;
		totalKopecks: number;
		itemsCount: number;
	}> = [];

	let seq = 1;
	for (const [supId, group] of groupedBySupplier.entries()) {
		const totalKopecksBig = group.rows.reduce(
			(sum, r) => sum + BigInt(r.estimatedLineTotalKopecks),
			0n,
		);
		const totalKopecks = requireSafeKopecksNumber(
			totalKopecksBig,
			"purchaseOrder.totalKopecks",
		);
		const orderNumber = `PO-${dateTag}-${String(seq).padStart(2, "0")}-${formatShortEntityCode(supId, 4)}`;
		seq += 1;

		const [po] = await tx
			.insert(purchaseOrders)
			.values({
				organizationId,
				clinicId,
				supplierId: supId,
				orderNumber,
				status: "suggested",
				totalKopecks: totalKopecksBig,
				notes:
					input.notes ??
					"Автоматическая заявка по точке заказа (расход 90 дн., срез 30 дн. и подтверждённые приёмы 14 дн.)",
				createdByUserId: actorUserId,
			})
			.returning();

		if (!po) continue;

		await tx.insert(purchaseOrderItems).values(
			group.rows.map((r) => ({
				organizationId,
				purchaseOrderId: po.id,
				inventoryItemId: r.inventoryItemId,
				supplierSku: r.preferredSupplierSku,
				itemTitle: r.inventoryItemName,
				orderedPacks: r.suggestedOrderPacks,
				packMultiplier: r.packMultiplier,
				orderedBaseUnits: r.suggestedOrderBaseUnits,
				receivedBaseUnits: 0,
				unitCostKopecks: BigInt(r.estimatedUnitCostKopecks),
				lineTotalKopecks: BigInt(r.estimatedLineTotalKopecks),
			})),
		);

		createdOrders.push({
			id: po.id,
			orderNumber: po.orderNumber,
			supplierId: supId,
			supplierName: group.supplierName,
			status: po.status,
			totalKopecks,
			itemsCount: group.rows.length,
		});
	}

	return { createdOrders };
}
