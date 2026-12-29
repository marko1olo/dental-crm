import {
	type ServiceCatalogItem,
	basisPointsFromPercent,
	kopecksToRubles,
	rublesToKopecks,
} from "@dental/shared";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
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
 * Наполнение прейскуранта клиники базовым набором по Приказу Минздрава РФ № 804н
 * (`BASELINE_804N_PRICELIST_SERVICES` из `@dental/shared`, 34 услуги).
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
			.where(eq(schema.serviceCatalogItems.organizationId, organizationId))
			.orderBy(
				desc(schema.serviceCatalogItems.isActive),
				asc(schema.serviceCatalogItems.id),
			);
		const existingCatalog = projectServiceCatalogRows(existingRows).items;
		const existingByCode = new Map<string, ServiceCatalogItem>();
		const existingByTitle = new Map<string, ServiceCatalogItem>();
		for (const item of existingCatalog) {
			const normCode = (item.code || "").trim().toUpperCase();
			const normTitle = item.title.trim().toLowerCase();
			// ORDER BY isActive DESC, id ASC: первая встреченная запись — активная (либо наименьший детерминированный id)
			if (normCode && !existingByCode.has(normCode)) {
				existingByCode.set(normCode, item);
			}
			if (normTitle && !existingByTitle.has(normTitle)) {
				existingByTitle.set(normTitle, item);
			}
		}

		if (options.replace && existingCatalog.length > 0) {
			await tx
				.update(schema.serviceCatalogItems)
				.set({ isActive: false })
				.where(eq(schema.serviceCatalogItems.organizationId, organizationId));
		}

		const createdItems: ServiceCatalogItem[] = [];
		let skippedCount = 0;

		for (const baseline of BASELINE_804N_PRICELIST_SERVICES) {
			const normCode = baseline.code.trim().toUpperCase();
			const normTitle = baseline.title.trim().toLowerCase();
			const existingMatch = existingByCode.get(normCode) ?? existingByTitle.get(normTitle);

			if (!options.replace && existingMatch) {
				if (!existingMatch.active) {
					await tx
						.update(schema.serviceCatalogItems)
						.set({ isActive: true })
						.where(
							and(
								eq(schema.serviceCatalogItems.id, existingMatch.id),
								eq(schema.serviceCatalogItems.organizationId, organizationId),
							),
						);
				}
				skippedCount++;
				continue;
			}

			if (options.replace && existingMatch) {
				const baseKopecks = rublesToKopecks(baseline.basePriceRub);
				const [reactivated] = await tx
					.update(schema.serviceCatalogItems)
					.set({
						code: baseline.code,
						order804nCode: baseline.code,
						title: baseline.title,
						category: baseline.category,
						specialty: baseline.specialty,
						basePriceKopecks: BigInt(baseKopecks),
						priceKopecks: BigInt(baseKopecks),
						durationMinutes: baseline.durationMinutes,
						taxDeductible: baseline.taxDeductible,
						isActive: baseline.active,
					})
					.where(
						and(
							eq(schema.serviceCatalogItems.id, existingMatch.id),
							eq(schema.serviceCatalogItems.organizationId, organizationId),
						),
					)
					.returning();
				if (reactivated) {
					createdItems.push(projectSingleServiceCatalogRow(reactivated));
					continue;
				}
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
				existingByCode.set(normCode, item);
				existingByTitle.set(normTitle, item);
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

		if (options.replace) {
			const baselineCodes = BASELINE_804N_PRICELIST_SERVICES.map((b) =>
				b.code.trim().toUpperCase(),
			);
			const baselineTitles = BASELINE_804N_PRICELIST_SERVICES.map((b) =>
				b.title.trim().toLowerCase(),
			);
			const baselineCodeSql =
				baselineCodes.length > 0
					? sql`upper(btrim(COALESCE(s.code, ''))) IN (${sql.join(baselineCodes.map((c) => sql`${c}`), sql`, `)})`
					: sql`false`;
			const baselineTitleSql =
				baselineTitles.length > 0
					? sql`lower(btrim(COALESCE(s.title, ''))) IN (${sql.join(baselineTitles.map((t) => sql`${t}`), sql`, `)})`
					: sql`false`;
			if (baselineCodes.length > 0 || baselineTitles.length > 0) {
				await tx.execute(sql`
					DELETE FROM service_catalog_items AS s
					WHERE s.organization_id = ${organizationId}::uuid
						AND s.is_active = false
						AND (${baselineCodeSql} OR ${baselineTitleSql})
						AND NOT EXISTS (
							SELECT 1 FROM treatment_items AS t
							WHERE t.organization_id = ${organizationId}::uuid AND t.service_id = s.id
						)
						AND NOT EXISTS (
							SELECT 1 FROM procedure_tech_cards AS p
							WHERE p.organization_id = ${organizationId}::uuid AND p.service_id = s.id
						)
						AND NOT EXISTS (
							SELECT 1 FROM procedure_material_rules AS m
							WHERE m.organization_id = ${organizationId}::uuid AND m.service_id = s.id
						)
						AND NOT EXISTS (
							SELECT 1 FROM clinic_service_price_overrides AS o
							WHERE o.organization_id = ${organizationId}::uuid AND o.service_id = s.id
						)
						AND NOT EXISTS (
							SELECT 1 FROM country_fiscal_codes AS c
							WHERE c.organization_id = ${organizationId}::uuid AND c.service_catalog_item_id = s.id
						)
						AND NOT EXISTS (
							SELECT 1 FROM patient_abonements AS a
							WHERE a.organization_id = ${organizationId}::uuid AND a.service_catalog_item_id = s.id
						)
				`);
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

const MAX_SAFE_KOPECKS = BigInt(Number.MAX_SAFE_INTEGER);
const MAX_ABS_PERCENT_CHANGE = 1_000;

function resolveRoundingStepKopecks(
	roundMode?: BulkPriceRoundingRule,
): bigint {
	switch (roundMode) {
		case "round_10":
			return 1_000n;
		case "round_50":
			return 5_000n;
		case "round_100":
			return 10_000n;
		case "round_500":
			return 50_000n;
		case "none":
		default:
			return 0n;
	}
}

/**
 * Целочисленная индексация цены строго в копейках (BIGINT) с half-up делением без float-погрешностей.
 */
export function computeBulkAdjustedKopecks(
	currentPriceKopecks: number,
	options: {
		percentChange?: number | undefined;
		fixedKopecksChange?: number | undefined;
		roundMode?: BulkPriceRoundingRule | undefined;
	},
): number {
	if (!Number.isFinite(currentPriceKopecks)) {
		throw new RangeError("Исходная цена в копейках должна быть конечным числом.");
	}
	const roundedBase = Math.round(currentPriceKopecks);
	if (!Number.isSafeInteger(roundedBase)) {
		throw new RangeError("Исходная цена в копейках превышает безопасный диапазон целых чисел.");
	}
	let adjusted = roundedBase > 0 ? BigInt(roundedBase) : 0n;

	if (options.percentChange !== undefined) {
		if (!Number.isFinite(options.percentChange)) {
			throw new RangeError("Процент изменения цены должен быть конечным числом.");
		}
		if (
			options.percentChange > MAX_ABS_PERCENT_CHANGE ||
			options.percentChange < -MAX_ABS_PERCENT_CHANGE
		) {
			throw new RangeError(
				`Процент изменения цены должен быть в диапазоне от -${MAX_ABS_PERCENT_CHANGE}% до ${MAX_ABS_PERCENT_CHANGE}%.`,
			);
		}
		if (options.percentChange <= -100) {
			adjusted = 0n;
		} else if (options.percentChange !== 0) {
			const absBasisPoints = BigInt(basisPointsFromPercent(Math.abs(options.percentChange)));
			const deltaBig = (adjusted * absBasisPoints + 5_000n) / 10_000n;
			adjusted =
				options.percentChange >= 0
					? adjusted + deltaBig
					: adjusted > deltaBig
						? adjusted - deltaBig
						: 0n;
		}
	}

	if (options.fixedKopecksChange !== undefined) {
		if (!Number.isFinite(options.fixedKopecksChange)) {
			throw new RangeError("Фиксированная корректировка в копейках должна быть конечным числом.");
		}
		const roundedFixed = Math.round(options.fixedKopecksChange);
		if (!Number.isSafeInteger(roundedFixed)) {
			throw new RangeError("Фиксированная корректировка в копейках превышает безопасный диапазон целых чисел.");
		}
		const next = adjusted + BigInt(roundedFixed);
		adjusted = next > 0n ? next : 0n;
	}

	const stepBig = resolveRoundingStepKopecks(options.roundMode);
	if (stepBig > 0n && adjusted > 0n) {
		adjusted = ((adjusted + stepBig / 2n) / stepBig) * stepBig;
	}

	if (adjusted > MAX_SAFE_KOPECKS) {
		throw new RangeError("Рассчитанная цена в копейках превышает безопасный диапазон целых чисел.");
	}

	return Number(adjusted);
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
	if (!Number.isFinite(currentPriceRub)) {
		throw new RangeError("Исходная цена в рублях должна быть конечным числом.");
	}
	const baseKopecks = currentPriceRub > 0 ? rublesToKopecks(currentPriceRub) : 0;
	if (fixedRubChange !== undefined && !Number.isFinite(fixedRubChange)) {
		throw new RangeError("Фиксированная корректировка в рублях должна быть конечным числом.");
	}
	const fixedKopecksChange =
		fixedRubChange !== undefined ? rublesToKopecks(fixedRubChange) : undefined;
	return kopecksToRubles(
		computeBulkAdjustedKopecks(baseKopecks, {
			percentChange,
			fixedKopecksChange,
			roundMode,
		}),
	);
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

	if (options.serviceIds !== undefined && options.serviceIds.length === 0) {
		return {
			success: true,
			dryRun: Boolean(options.dryRun),
			updatedCount: 0,
			previewCount: 0,
			preview: [],
			items: [],
		};
	}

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
