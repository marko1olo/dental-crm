/**
 * apps/api/src/routes/pricelist/batchPricelistCommitService.ts
 *
 * Канонический сервис транзакционной фиксации пакетного импорта прейскуранта,
 * распознанных сканов и сырого прайса с защитой от 23505 на partial UNIQUE
 * индексе `service_catalog_items_org_active_code_uniq` (DDL 0357).
 * Мандаты: 8bf (Единый SSOT, Анти-Дубликат), 8bo (Неделимость ACID через tx/SAVEPOINT),
 * 8bm (Копейки), 8e (Автономия врача), DEF-23-01..DEF-23-04.
 */

import { and, eq, inArray, sql } from "drizzle-orm";
import { withSavepoint, withTenantWriteCtx, type TenantDb } from "../../db/rls.js";
import {
	createServiceCatalogItemInDb,
	updateServiceCatalogItemInDb,
} from "../../db/pricelistQuery.js";
import { serviceCatalogItems } from "../../db/schema.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import {
	normalizeCategory,
	normalizeSpecialty,
} from "./serviceCategoryNormalizer.js";
import type { PricelistBatchImportBody, ScanAndImportItem } from "./types.js";

export interface CommitMutationStats {
	createdCount: number;
	updatedCount: number;
	skippedCount: number;
}

export class PricelistDuplicateCodeConflictError extends Error {
	readonly statusCode = 409;
	readonly errorCode = "PricelistDuplicateCodeConflict";
	readonly conflictingCodes: readonly string[];

	constructor(conflictingCodes: readonly string[]) {
		const uniqueCodes = Array.from(new Set(conflictingCodes.map((c) => c.trim()).filter(Boolean)));
		const sample = uniqueCodes.slice(0, 10).join(", ");
		super(
			uniqueCodes.length > 0
				? `В активном прейскуранте уже есть услуги с дублирующимися кодами: ${sample}. Выберите стратегию «Обновить существующие» или «Пропустить дубли», либо измените коды.`
				: "Обнаружен дубликат активного кода услуги в прейскуранте.",
		);
		this.name = "PricelistDuplicateCodeConflictError";
		this.conflictingCodes = uniqueCodes;
	}
}

export function extractPgErrorCode(err: unknown): string | undefined {
	if (!isPlainRecord(err)) return undefined;
	if (typeof err.code === "string") return err.code;
	if (isPlainRecord(err.cause) && typeof err.cause.code === "string") {
		return err.cause.code;
	}
	return undefined;
}

interface NormalizedCommitItem {
	readonly internalCode: string;
	readonly normCode: string;
	readonly statutoryOrder804nCode: string | null;
	readonly title: string;
	readonly basePriceRub: number;
	readonly materialsCostRub?: number | undefined;
	readonly category: ReturnType<typeof normalizeCategory>;
	readonly specialty: ReturnType<typeof normalizeSpecialty>;
	readonly durationMinutes: number;
	readonly matchedExistingServiceId: string | null;
	readonly prefersUpdate: boolean;
}

const DEFAULT_CATEGORY_DURATION_MIN = 30;
const LOOKUP_CHUNK_SIZE = 500;

function normalizeServiceCodeKey(raw: string | null | undefined): string {
	return (raw ?? "").trim().toUpperCase();
}

async function preloadActiveCatalogIdsByCode(
	tx: TenantDb,
	orgId: string,
	normCodes: readonly string[],
): Promise<{
	activeIdByNormCode: Map<string, string>;
	activeNormCodeById: Map<string, string>;
}> {
	const activeIdByNormCode = new Map<string, string>();
	const activeNormCodeById = new Map<string, string>();
	const uniqueCodes = Array.from(new Set(normCodes.filter((c) => c.length > 0)));
	const normExpr = sql`upper(btrim(${serviceCatalogItems.code}))`;

	for (let i = 0; i < uniqueCodes.length; i += LOOKUP_CHUNK_SIZE) {
		const chunk = uniqueCodes.slice(i, i + LOOKUP_CHUNK_SIZE);
		const rows = await tx
			.select({
				id: serviceCatalogItems.id,
				code: serviceCatalogItems.code,
			})
			.from(serviceCatalogItems)
			.where(
				and(
					eq(serviceCatalogItems.organizationId, orgId),
					eq(serviceCatalogItems.isActive, true),
					inArray(normExpr, chunk),
				),
			);
		for (const row of rows) {
			const norm = normalizeServiceCodeKey(row.code);
			if (norm) {
				activeIdByNormCode.set(norm, row.id);
				activeNormCodeById.set(row.id, norm);
			}
		}
	}
	return { activeIdByNormCode, activeNormCodeById };
}

async function findActiveServiceIdByNormCode(
	tx: TenantDb,
	orgId: string,
	normCode: string,
): Promise<string | null> {
	if (!normCode) return null;
	const [row] = await tx
		.select({ id: serviceCatalogItems.id })
		.from(serviceCatalogItems)
		.where(
			and(
				eq(serviceCatalogItems.organizationId, orgId),
				eq(serviceCatalogItems.isActive, true),
				sql`upper(btrim(${serviceCatalogItems.code})) = ${normCode}`,
			),
		)
		.limit(1);
	return row?.id ?? null;
}

function trackActiveCodeMapping(
	activeIdByNormCode: Map<string, string>,
	activeNormCodeById: Map<string, string>,
	serviceId: string,
	nextNormCode: string,
	isActive: boolean,
): void {
	const prevNorm = activeNormCodeById.get(serviceId);
	if (prevNorm && prevNorm !== nextNormCode && activeIdByNormCode.get(prevNorm) === serviceId) {
		activeIdByNormCode.delete(prevNorm);
	}
	if (isActive && nextNormCode) {
		activeIdByNormCode.set(nextNormCode, serviceId);
		activeNormCodeById.set(serviceId, nextNormCode);
	} else {
		activeNormCodeById.delete(serviceId);
	}
}

async function commitNormalizedItemsInTx(
	tx: TenantDb,
	orgId: string,
	items: readonly NormalizedCommitItem[],
	collisionStrategy: "update_existing" | "skip_duplicates" | "create_new",
): Promise<CommitMutationStats> {
	// Wrap the whole batch in a SAVEPOINT so throwing PricelistDuplicateCodeConflictError
	// rolls back every partial insert/update even when called inside defineTenantMutation's outer TX.
	return withSavepoint(tx, async (batchTx) => {
		let createdCount = 0;
		let updatedCount = 0;
		let skippedCount = 0;

		const { activeIdByNormCode, activeNormCodeById } = await preloadActiveCatalogIdsByCode(
			batchTx,
			orgId,
			items.map((item) => item.normCode),
		);

		// Preflight duplicate detection for create_new before executing any writes
		if (collisionStrategy === "create_new") {
			const seenInBatch = new Set<string>();
			const conflictingCodes: string[] = [];
			for (const item of items) {
				if (!item.normCode) continue;
				if (activeIdByNormCode.has(item.normCode) || seenInBatch.has(item.normCode)) {
					conflictingCodes.push(item.internalCode);
				} else {
					seenInBatch.add(item.normCode);
				}
			}
			if (conflictingCodes.length > 0) {
				throw new PricelistDuplicateCodeConflictError(conflictingCodes);
			}
		}

		for (const item of items) {
			const existingActiveIdByCode = item.normCode
				? activeIdByNormCode.get(item.normCode)
				: undefined;

			if (
				collisionStrategy === "skip_duplicates" &&
				(item.matchedExistingServiceId || existingActiveIdByCode)
			) {
				skippedCount++;
				continue;
			}

			const updateTargetId =
				collisionStrategy === "update_existing"
					? (item.matchedExistingServiceId ?? existingActiveIdByCode)
					: item.prefersUpdate
						? (item.matchedExistingServiceId ?? existingActiveIdByCode)
						: undefined;

			if (updateTargetId) {
				try {
					const updated = await withSavepoint(batchTx, (spTx) =>
						updateServiceCatalogItemInDb(
							orgId,
							updateTargetId,
							{
								code: item.internalCode,
								order804nCode: item.statutoryOrder804nCode,
								title: item.title,
								basePriceRub: item.basePriceRub,
								...(item.materialsCostRub !== undefined
									? { materialsCostRub: item.materialsCostRub }
									: {}),
								category: item.category,
								specialty: item.specialty,
								durationMinutes: item.durationMinutes,
							},
							spTx,
						),
					);
					trackActiveCodeMapping(
						activeIdByNormCode,
						activeNormCodeById,
						updated.id,
						item.normCode,
						updated.active,
					);
					updatedCount++;
					continue;
				} catch (err) {
					if (extractPgErrorCode(err) === "23505") {
						throw new PricelistDuplicateCodeConflictError([item.internalCode]);
					}
					throw err;
				}
			}

			if (collisionStrategy === "create_new" && existingActiveIdByCode) {
				throw new PricelistDuplicateCodeConflictError([item.internalCode]);
			}

			try {
				const created = await withSavepoint(batchTx, (spTx) =>
					createServiceCatalogItemInDb(
						orgId,
						{
							code: item.internalCode,
							order804nCode: item.statutoryOrder804nCode,
							title: item.title,
							category: item.category,
							specialty: item.specialty,
							basePriceRub: item.basePriceRub,
							...(item.materialsCostRub !== undefined
								? { materialsCostRub: item.materialsCostRub }
								: {}),
							durationMinutes: item.durationMinutes,
							taxDeductible: true,
							active: true,
						},
						spTx,
					),
				);
				trackActiveCodeMapping(
					activeIdByNormCode,
					activeNormCodeById,
					created.id,
					item.normCode,
					created.active,
				);
				createdCount++;
			} catch (err) {
				if (extractPgErrorCode(err) !== "23505") {
					throw err;
				}
				if (collisionStrategy === "skip_duplicates") {
					skippedCount++;
					continue;
				}
				if (collisionStrategy === "update_existing") {
					const racedId = await findActiveServiceIdByNormCode(batchTx, orgId, item.normCode);
					if (!racedId) {
						throw new PricelistDuplicateCodeConflictError([item.internalCode]);
					}
					const updated = await withSavepoint(batchTx, (spTx) =>
						updateServiceCatalogItemInDb(
							orgId,
							racedId,
							{
								code: item.internalCode,
								order804nCode: item.statutoryOrder804nCode,
								title: item.title,
								basePriceRub: item.basePriceRub,
								...(item.materialsCostRub !== undefined
									? { materialsCostRub: item.materialsCostRub }
									: {}),
								category: item.category,
								specialty: item.specialty,
								durationMinutes: item.durationMinutes,
							},
							spTx,
						),
					);
					trackActiveCodeMapping(
						activeIdByNormCode,
						activeNormCodeById,
						updated.id,
						item.normCode,
						updated.active,
					);
					updatedCount++;
					continue;
				}
				throw new PricelistDuplicateCodeConflictError([item.internalCode]);
			}
		}

		return { createdCount, updatedCount, skippedCount };
	});
}

/**
 * ACID-транзакционная фиксация элементов пакетного импорта с сохранением внутренних кодов клиники.
 */
export async function commitBatchImportItems(
	orgId: string,
	items: PricelistBatchImportBody["items"],
	collisionStrategy: "update_existing" | "skip_duplicates" | "create_new",
	externalTx?: TenantDb,
): Promise<CommitMutationStats> {
	if (!items || items.length === 0) {
		return { createdCount: 0, updatedCount: 0, skippedCount: 0 };
	}

	const normalized: NormalizedCommitItem[] = items.map((item) => {
		const category = normalizeCategory(item.category);
		const specialty = normalizeSpecialty(item.specialty);
		// DEF-23-03: сохраняем внутренний артикул клиники, не затирая его кодом 804н; без кода оставляем ""
		// (partial UNIQUE индекс разрешает несколько услуг с пустым кодом вместо фантомного A16.07.002).
		const rawInternalCode = item.code?.trim() || item.serviceCode?.trim() || "";
		const statutoryOrder804nCode =
			item.order804nCode && item.order804nCode.trim().length > 0
				? item.order804nCode.trim()
				: null;
		const internalCode = rawInternalCode || statutoryOrder804nCode || "";
		return {
			internalCode,
			normCode: normalizeServiceCodeKey(internalCode),
			statutoryOrder804nCode,
			title: item.title,
			basePriceRub: item.priceRub,
			materialsCostRub: item.costRub,
			category,
			specialty,
			durationMinutes: item.durationMinutes || DEFAULT_CATEGORY_DURATION_MIN,
			matchedExistingServiceId: item.matchedExistingServiceId ?? null,
			prefersUpdate: item.suggestedAction === "update_existing",
		};
	});

	const runCommit = (tx: TenantDb) =>
		commitNormalizedItemsInTx(tx, orgId, normalized, collisionStrategy);
	return externalTx ? await runCommit(externalTx) : await withTenantWriteCtx(orgId, runCommit);
}

/**
 * ACID-транзакционная фиксация распознанных строк скана прейскуранта.
 */
export async function commitScanAndImportItems(
	orgId: string,
	itemsToCommit: ScanAndImportItem[],
	collisionStrategy: "update_existing" | "skip_duplicates" | "create_new",
): Promise<CommitMutationStats> {
	if (!itemsToCommit || itemsToCommit.length === 0) {
		return { createdCount: 0, updatedCount: 0, skippedCount: 0 };
	}

	const normalized: NormalizedCommitItem[] = itemsToCommit.map((item) => {
		const category = normalizeCategory(item.category);
		const specialty = normalizeSpecialty(item.specialty);
		const rawInternalCode = item.code?.trim() || item.serviceCode?.trim() || "";
		const statutoryOrder804nCode =
			item.code804n && item.code804n.trim().length > 0 ? item.code804n.trim() : null;
		const internalCode = rawInternalCode || statutoryOrder804nCode || "";
		return {
			internalCode,
			normCode: normalizeServiceCodeKey(internalCode),
			statutoryOrder804nCode,
			title: item.cleanedTitle,
			basePriceRub: item.priceRub,
			category,
			specialty,
			durationMinutes: item.durationMinutes || DEFAULT_CATEGORY_DURATION_MIN,
			matchedExistingServiceId: item.matchedExistingServiceId ?? null,
			prefersUpdate:
				item.suggestedAction === "update_existing" ||
				item.suggestedAction === "link_existing",
		};
	});

	return await withTenantWriteCtx(orgId, (tx) =>
		commitNormalizedItemsInTx(tx, orgId, normalized, collisionStrategy),
	);
}
