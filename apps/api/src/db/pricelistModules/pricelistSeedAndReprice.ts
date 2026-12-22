import {
	type ServiceCatalogItem,
	basisPointsFromPercent,
	kopecksToRubles,
	rublesToKopecks,
} from "@dental/shared";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { BASELINE_804N_PRICELIST_SERVICES } from "../../services/clinical/statutoryCatalogs.js";
import { withSavepoint, withTenantWriteCtx, type TenantDb } from "../rls.js";
import * as schema from "../schema.js";
import {
	projectServiceCatalogRows,
	projectSingleServiceCatalogRow,
	useInMemory,
} from "./pricelistReadQueries.js";
import {
	ServiceCatalogStorageDisabledError,
	createServiceCatalogItemInDb,
	moneyColumns,
} from "./pricelistWriteMutations.js";

const logger = createApiLogger("pricelistQuery");

/**
 * Наполнение прейскуранта клиники базовым набором по Приказу Минздрава РФ № 804н (30 услуг).
 */
export async function seedBaseline804nServicesInDb(
	organizationId: string,
	options: { replace?: boolean } = {},
	externalTx?: TenantDb,
): Promise<{
	success: true;
	createdCount: number;
	skippedCount: number;
	totalBaseline: number;
	items: ServiceCatalogItem[];
}> {
	if (useInMemory()) throw new ServiceCatalogStorageDisabledError();

	const runSeed = async (tx: TenantDb) => {
		const existingRows = await tx
			.select()
			.from(schema.serviceCatalogItems)
			.where(eq(schema.serviceCatalogItems.organizationId, organizationId));
		const existingCatalog = projectServiceCatalogRows(existingRows).items;
		const existingCodes = new Set(
			existingCatalog
				.map((item) => (item.code || "").trim().toUpperCase())
				.filter(Boolean),
		);
		const existingTitles = new Set(
			existingCatalog.map((item) => item.title.trim().toLowerCase()),
		);

		if (options.replace && existingCatalog.length > 0) {
			await tx
				.update(schema.serviceCatalogItems)
				.set({ isActive: false })
				.where(eq(schema.serviceCatalogItems.organizationId, organizationId));
			existingCodes.clear();
			existingTitles.clear();
		}

		const createdItems: ServiceCatalogItem[] = [];
		let skippedCount = 0;

		for (const baseline of BASELINE_804N_PRICELIST_SERVICES) {
			const normCode = baseline.code.trim().toUpperCase();
			const normTitle = baseline.title.trim().toLowerCase();

			if (
				!options.replace &&
				(existingCodes.has(normCode) || existingTitles.has(normTitle))
			) {
				skippedCount++;
				continue;
			}

			try {
				const item = await withSavepoint(tx, async (spTx) =>
					createServiceCatalogItemInDb(
						organizationId,
						{
							code: baseline.code,
							order804nCode: baseline.code,
							title: baseline.title,
							category: baseline.category,
							specialty: baseline.specialty,
							basePriceRub: baseline.basePriceRub,
							durationMinutes: baseline.durationMinutes,
							taxDeductible: baseline.taxDeductible,
							active: baseline.active,
						},
						spTx,
					),
				);
				createdItems.push(item);
				existingCodes.add(normCode);
				existingTitles.add(normTitle);
			} catch (err) {
				const pgCode = isPlainRecord(err)
					? typeof err.code === "string"
						? err.code
						: isPlainRecord(err.cause) && typeof err.cause.code === "string"
							? err.cause.code
							: undefined
					: undefined;
				if (pgCode !== "23505") {
					throw err;
				}
				skippedCount++;
				logger.warn(
					{
						err: safeLogError(err),
						organizationId,
						serviceCode: baseline.code,
					},
					"Пропущена дублирующая услуга базового каталога 804н",
				);
			}
		}

		return {
			success: true as const,
			createdCount: createdItems.length,
			skippedCount,
			totalBaseline: BASELINE_804N_PRICELIST_SERVICES.length,
			items: createdItems,
		};
	};
	return externalTx ? await runSeed(externalTx) : await withTenantWriteCtx(organizationId, runSeed);
}

export type PriceRoundingRule = "none" | "round_10" | "round_50" | "round_100";
export type BulkPriceRoundingRule = PriceRoundingRule | "round_500";

export interface BatchRepriceOptions {
	readonly percentChange?: number | undefined;
	readonly fixedRubChange?: number | undefined;
	readonly roundMode?: PriceRoundingRule | undefined;
	readonly category?: string | undefined;
	readonly specialty?: string | undefined;
	readonly serviceIds?: readonly string[] | undefined;
}

export interface BatchRepriceResult {
	readonly success: true;
	readonly updatedCount: number;
	readonly items: ServiceCatalogItem[];
}

export interface BulkPriceAdjustOptions {
	readonly percentChange?: number | undefined;
	readonly fixedKopecksChange?: number | undefined;
	readonly roundMode?: BulkPriceRoundingRule | undefined;
	readonly category?: string | undefined;
	readonly specialty?: string | undefined;
	readonly serviceIds?: readonly string[] | undefined;
	readonly dryRun?: boolean | undefined;
}

export interface BulkPriceAdjustPreviewItem {
	readonly id: string;
	readonly code: string;
	readonly title: string;
	readonly category: string;
	readonly oldPriceKopecks: number;
	readonly newPriceKopecks: number;
	readonly deltaKopecks: number;
}

export interface BulkPriceAdjustResult {
	readonly success: true;
	readonly dryRun: boolean;
	readonly updatedCount: number;
	readonly previewCount: number;
	readonly preview: BulkPriceAdjustPreviewItem[];
	readonly items: ServiceCatalogItem[];
}

/**
 * Целочисленная индексация цены строго в копейках (BIGINT) без float-погрешностей.
 */
export function computeBulkAdjustedKopecks(
	currentPriceKopecks: number,
	options: {
		percentChange?: number | undefined;
		fixedKopecksChange?: number | undefined;
		roundMode?: BulkPriceRoundingRule | undefined;
	},
): number {
	const safeBase = Number.isFinite(currentPriceKopecks)
		? Math.max(0, Math.round(currentPriceKopecks))
		: 0;
	let nextKop = safeBase;

	if (options.percentChange !== undefined && Number.isFinite(options.percentChange)) {
		const absBasisPoints = BigInt(basisPointsFromPercent(Math.abs(options.percentChange)));
		const baseBig = BigInt(nextKop);
		const deltaBig = (baseBig * absBasisPoints + 5_000n) / 10_000n;
		const adjusted = options.percentChange >= 0 ? baseBig + deltaBig : baseBig - deltaBig;
		nextKop = adjusted > 0n ? Number(adjusted) : 0;
	}

	if (options.fixedKopecksChange !== undefined && Number.isFinite(options.fixedKopecksChange)) {
		nextKop = Math.max(0, nextKop + Math.round(options.fixedKopecksChange));
	}

	const stepKopecks =
		options.roundMode === "round_10"
			? 1_000
			: options.roundMode === "round_50"
				? 5_000
				: options.roundMode === "round_100"
					? 10_000
					: options.roundMode === "round_500"
						? 50_000
						: 0;

	if (stepKopecks > 0) {
		nextKop = Math.max(0, Math.round(nextKop / stepKopecks) * stepKopecks);
	}

	return nextKop;
}

function normalizePricelistCategoryFilter(category?: string): string | undefined {
	if (!category || category === "all") return undefined;
	switch (category) {
		case "orthopedics":
			return "prosthetics";
		case "diagnostics":
			return "imaging";
		case "implantology":
			return "surgery";
		case "pediatric":
			return "therapy";
		default:
			return category;
	}
}

export function computeRepricedAmount(
	currentPriceRub: number,
	percentChange?: number,
	fixedRubChange?: number,
	roundMode?: PriceRoundingRule,
): number {
	let currentPriceKopecks = rublesToKopecks(Math.max(0, currentPriceRub));

	if (percentChange !== undefined && Number.isFinite(percentChange)) {
		const bp = basisPointsFromPercent(Math.abs(percentChange));
		const deltaKopecks = Math.round((currentPriceKopecks * bp) / 10_000);
		currentPriceKopecks =
			percentChange >= 0
				? currentPriceKopecks + deltaKopecks
				: Math.max(0, currentPriceKopecks - deltaKopecks);
	}

	if (fixedRubChange !== undefined && Number.isFinite(fixedRubChange)) {
		const deltaKopecks = rublesToKopecks(Math.abs(fixedRubChange));
		currentPriceKopecks =
			fixedRubChange >= 0
				? currentPriceKopecks + deltaKopecks
				: Math.max(0, currentPriceKopecks - deltaKopecks);
	}

	switch (roundMode) {
		case "round_10":
			return kopecksToRubles(Math.round(currentPriceKopecks / 1000) * 1000);
		case "round_50":
			return kopecksToRubles(Math.round(currentPriceKopecks / 5000) * 5000);
		case "round_100":
			return kopecksToRubles(Math.round(currentPriceKopecks / 10000) * 10000);
		case "none":
		default:
			return kopecksToRubles(currentPriceKopecks);
	}
}

/**
 * Массовая индексация цен прейскуранта в ACID-транзакции (BIGINT копейки, ORDER BY id ASC FOR UPDATE).
 */
export async function bulkAdjustPricelistInDb(
	tx: TenantDb,
	organizationId: string,
	options: BulkPriceAdjustOptions,
): Promise<BulkPriceAdjustResult> {
	if (useInMemory()) throw new ServiceCatalogStorageDisabledError();

	const targetServiceIdSet =
		options.serviceIds && options.serviceIds.length > 0
			? new Set(options.serviceIds)
			: null;
	const normalizedCategory = normalizePricelistCategoryFilter(options.category);

	const baseQuery = tx
		.select()
		.from(schema.serviceCatalogItems)
		.where(
			targetServiceIdSet
				? and(
						eq(schema.serviceCatalogItems.organizationId, organizationId),
						inArray(schema.serviceCatalogItems.id, [...targetServiceIdSet]),
					)
				: eq(schema.serviceCatalogItems.organizationId, organizationId),
		)
		.orderBy(asc(schema.serviceCatalogItems.id));

	const lockedRows = options.dryRun ? await baseQuery : await baseQuery.for("update");
	const currentCatalog = projectServiceCatalogRows(lockedRows).items;

	const matchedItems = currentCatalog.filter((item) => {
		if (targetServiceIdSet && !targetServiceIdSet.has(item.id)) return false;
		if (
			normalizedCategory &&
			item.category !== normalizedCategory &&
			item.category !== options.category
		) {
			return false;
		}
		if (
			options.specialty &&
			options.specialty !== "all" &&
			item.specialty !== options.specialty
		) {
			return false;
		}
		return true;
	});

	const preview: BulkPriceAdjustPreviewItem[] = [];
	const pendingUpdates: Array<{ id: string; newPriceKopecks: number }> = [];

	for (const item of matchedItems) {
		const oldPriceKopecks = item.priceKopecks ?? item.basePriceKopecks ?? 0;
		const newPriceKopecks = computeBulkAdjustedKopecks(oldPriceKopecks, {
			percentChange: options.percentChange,
			fixedKopecksChange: options.fixedKopecksChange,
			roundMode: options.roundMode,
		});
		preview.push({
			id: item.id,
			code: item.code,
			title: item.title,
			category: item.category,
			oldPriceKopecks,
			newPriceKopecks,
			deltaKopecks: newPriceKopecks - oldPriceKopecks,
		});
		if (newPriceKopecks !== oldPriceKopecks) {
			pendingUpdates.push({ id: item.id, newPriceKopecks });
		}
	}

	if (options.dryRun || pendingUpdates.length === 0) {
		return {
			success: true,
			dryRun: Boolean(options.dryRun),
			updatedCount: 0,
			previewCount: preview.length,
			preview,
			items: options.dryRun ? [] : matchedItems,
		};
	}

	const updatedItems: ServiceCatalogItem[] = [];
	const BATCH_SIZE = 200;
	for (let i = 0; i < pendingUpdates.length; i += BATCH_SIZE) {
		const chunk = pendingUpdates.slice(i, i + BATCH_SIZE);
		const valuesList = chunk.map(
			(u) => sql`(${u.id}::uuid, ${u.newPriceKopecks}::bigint)`,
		);
		await tx.execute(sql`
			UPDATE service_catalog_items AS sci
			SET
				price_kopecks = v.next_kopecks,
				base_price_kopecks = v.next_kopecks
			FROM (VALUES ${sql.join(valuesList, sql`, `)}) AS v(item_id, next_kopecks)
			WHERE sci.id = v.item_id
				AND sci.organization_id = ${organizationId}::uuid
		`);
	}

	const updatedIds = pendingUpdates.map((u) => u.id);
	const refreshedRows = await tx
		.select()
		.from(schema.serviceCatalogItems)
		.where(
			and(
				eq(schema.serviceCatalogItems.organizationId, organizationId),
				inArray(schema.serviceCatalogItems.id, updatedIds),
			),
		)
		.orderBy(asc(schema.serviceCatalogItems.id));
	updatedItems.push(...projectServiceCatalogRows(refreshedRows).items);

	return {
		success: true,
		dryRun: false,
		updatedCount: updatedItems.length,
		previewCount: preview.length,
		preview,
		items: updatedItems,
	};
}

/**
 * Пакетная переоценка услуг клиники в ACID-транзакции с сохранением точных копеек.
 */
export async function batchRepriceServicesInDb(
	organizationId: string,
	options: BatchRepriceOptions,
	externalTx?: TenantDb,
): Promise<BatchRepriceResult> {
	if (useInMemory()) throw new ServiceCatalogStorageDisabledError();

	const runReprice = async (tx: TenantDb) => {
		const fixedKopecksChange =
			options.fixedRubChange !== undefined
				? rublesToKopecks(options.fixedRubChange)
				: undefined;
		const res = await bulkAdjustPricelistInDb(tx, organizationId, {
			percentChange: options.percentChange,
			fixedKopecksChange,
			roundMode: options.roundMode,
			category: options.category,
			specialty: options.specialty,
			serviceIds: options.serviceIds,
			dryRun: false,
		});
		return {
			success: true as const,
			updatedCount: res.updatedCount,
			items: res.items,
		};
	};
	return externalTx ? await runReprice(externalTx) : await withTenantWriteCtx(organizationId, runReprice);
}
