import {
	kopecksToRubles,
	rublesToKopecks,
	type DentalSpecialty,
	type ServiceCatalogItem,
	type ServiceCategory,
} from "@dental/shared";
import {
	normalizeCategoryToBackend,
	getSpecialtyForCategory,
} from "../catalog/pricelistCatalogData";
import { clientLogger } from "../../services/logging/clientLogger";
import { isPlainRecord } from "../../lib/apiResponseHandler";

export interface CatalogSyncFailedItem {
	readonly title: string;
	readonly code: string;
	readonly error: string;
}

export interface CatalogSyncResult {
	readonly saved: number;
	readonly failed: number;
	readonly failedItems: readonly CatalogSyncFailedItem[];
}

interface CatalogCacheEntry {
	readonly id: string;
}

export interface SyncableCatalogItemInput {
	readonly id?: string | undefined;
	readonly code?: string | undefined;
	readonly code804n?: string | undefined;
	readonly serviceCode?: string | undefined;
	readonly catalogCode?: string | undefined;
	readonly standardCode?: string | undefined;
	readonly regulatoryCode?: string | undefined;
	readonly title?: string | undefined;
	readonly commercialTitle?: string | undefined;
	readonly statutoryTitle804n?: string | undefined;
	readonly name?: string | undefined;
	readonly category?: string | undefined;
	readonly specialty?: string | undefined;
	readonly basePriceRub?: number | undefined;
	readonly priceRub?: number | undefined;
	readonly priceKopecks?: number | undefined;
	readonly basePriceKopecks?: number | undefined;
	readonly materialsCostRub?: number | undefined;
	readonly materialCostRub?: number | undefined;
	readonly costKopecks?: number | undefined;
	readonly costRub?: number | undefined;
	readonly durationMinutes?: number | undefined;
	readonly durationMin?: number | undefined;
	readonly estimatedDurationMin?: number | undefined;
	readonly active?: boolean | undefined;
	readonly isActive?: boolean | undefined;
	readonly taxDeductible?: boolean | undefined;
}

export interface CatalogMutationPayload {
	title: string;
	code: string;
	category: ServiceCategory;
	specialty: DentalSpecialty;
	basePriceRub: number;
	materialsCostRub?: number;
	durationMinutes: number;
	taxDeductible: boolean;
	active: boolean;
}

function normalizeTitleKey(title: string): string {
	return title
		.toLowerCase()
		.replace(/ё/g, "е")
		.replace(/[«»""''„“]/g, '"')
		.replace(/[\u00A0\s]+/g, " ")
		.trim();
}

function extractItemCode(item: SyncableCatalogItemInput): string {
	return (
		item.code ||
		item.code804n ||
		item.serviceCode ||
		item.catalogCode ||
		item.standardCode ||
		item.regulatoryCode ||
		""
	).trim().toUpperCase();
}

function extractItemTitle(item: SyncableCatalogItemInput): string {
	return (
		item.title ||
		item.commercialTitle ||
		item.name ||
		item.statutoryTitle804n ||
		""
	).trim();
}

function extractItemPriceRub(item: SyncableCatalogItemInput): number {
	if (typeof item.basePriceRub === "number" && Number.isFinite(item.basePriceRub)) {
		return kopecksToRubles(rublesToKopecks(item.basePriceRub));
	}
	if (typeof item.priceRub === "number" && Number.isFinite(item.priceRub)) {
		return kopecksToRubles(rublesToKopecks(item.priceRub));
	}
	if (typeof item.priceKopecks === "number" && Number.isFinite(item.priceKopecks)) {
		return kopecksToRubles(item.priceKopecks);
	}
	if (typeof item.basePriceKopecks === "number" && Number.isFinite(item.basePriceKopecks)) {
		return kopecksToRubles(item.basePriceKopecks);
	}
	return 0;
}

function extractItemMaterialsCostRub(item: SyncableCatalogItemInput): number {
	if (typeof item.materialsCostRub === "number" && Number.isFinite(item.materialsCostRub)) {
		return kopecksToRubles(rublesToKopecks(item.materialsCostRub));
	}
	if (typeof item.materialCostRub === "number" && Number.isFinite(item.materialCostRub)) {
		return kopecksToRubles(rublesToKopecks(item.materialCostRub));
	}
	if (typeof item.costKopecks === "number" && Number.isFinite(item.costKopecks)) {
		return kopecksToRubles(item.costKopecks);
	}
	if (typeof item.costRub === "number" && Number.isFinite(item.costRub)) {
		return kopecksToRubles(rublesToKopecks(item.costRub));
	}
	return 0;
}

function extractItemDuration(item: SyncableCatalogItemInput): number {
	if (typeof item.durationMinutes === "number" && item.durationMinutes > 0) {
		return item.durationMinutes;
	}
	if (typeof item.durationMin === "number" && item.durationMin > 0) {
		return item.durationMin;
	}
	if (typeof item.estimatedDurationMin === "number" && item.estimatedDurationMin > 0) {
		return item.estimatedDurationMin;
	}
	return 30;
}

export async function syncPricelistItemsToCatalog({
	items,
	existingServices,
	createServiceCatalogItem,
	updateServiceCatalogItem,
}: {
	readonly items: readonly SyncableCatalogItemInput[];
	readonly existingServices: readonly ServiceCatalogItem[];
	readonly createServiceCatalogItem?:
		| ((payload: CatalogMutationPayload) => Promise<unknown>)
		| undefined;
	readonly updateServiceCatalogItem?:
		| ((id: string, payload: CatalogMutationPayload) => Promise<unknown>)
		| undefined;
}): Promise<CatalogSyncResult> {
	const existingByCode = new Map<string, CatalogCacheEntry>();
	const existingByTitle = new Map<string, CatalogCacheEntry>();

	for (const s of existingServices) {
		const id = s.id?.trim();
		if (!id) continue;
		const normCode = s.code?.trim().toUpperCase();
		if (normCode) existingByCode.set(normCode, { id });
		const normTitle = normalizeTitleKey(s.title || "");
		if (normTitle) existingByTitle.set(normTitle, { id });
	}

	let saved = 0;
	const failedItems: CatalogSyncFailedItem[] = [];

	for (const item of items) {
		const itemCode = extractItemCode(item);
		const itemTitle = extractItemTitle(item);
		const itemLabel = itemTitle || "Без названия";
		const normTitle = normalizeTitleKey(itemTitle);

		const existing =
			(itemCode ? existingByCode.get(itemCode) : undefined) ??
			(normTitle ? existingByTitle.get(normTitle) : undefined);

		const rawCategory = item.category || "therapy";
		const category = normalizeCategoryToBackend(rawCategory);
		const specialty = (
			item.specialty && item.specialty !== "anesthesiologist"
				? item.specialty
				: getSpecialtyForCategory(rawCategory)
		) as DentalSpecialty;

		const exactBasePriceRub = extractItemPriceRub(item);
		const materialsCostRub = extractItemMaterialsCostRub(item);
		const durationMinutes = extractItemDuration(item);
		const active = item.active !== false && item.isActive !== false;

		const payload: CatalogMutationPayload = {
			title: itemTitle || "Стоматологическая услуга",
			code: itemCode,
			category,
			specialty,
			basePriceRub: exactBasePriceRub,
			materialsCostRub,
			durationMinutes,
			taxDeductible: item.taxDeductible !== false,
			active,
		};

		try {
			let persistedId: string | null = null;
			if (existing?.id) {
				if (!updateServiceCatalogItem) {
					throw new Error("Недоступно обновление существующей услуги");
				}
				const res = await updateServiceCatalogItem(existing.id, payload);
				if (res === null || res === false || res === undefined) {
					throw new Error("Сервер не сохранил обновление услуги");
				}
				persistedId =
					isPlainRecord(res) && typeof res.id === "string" && res.id.trim().length > 0
						? res.id.trim()
						: existing.id;
			} else {
				if (!createServiceCatalogItem) {
					throw new Error("Недоступно создание новой услуги");
				}
				const res = await createServiceCatalogItem(payload);
				if (
					isPlainRecord(res) &&
					typeof res.id === "string" &&
					res.id.trim().length > 0
				) {
					persistedId = res.id.trim();
				} else {
					throw new Error("Сервер не подтвердил сохранение услуги");
				}
			}

			// Cache only real persisted IDs to prevent duplicate creation on repeated rows in the same batch
			const entry: CatalogCacheEntry = { id: persistedId };
			if (itemCode) existingByCode.set(itemCode, entry);
			if (normTitle) existingByTitle.set(normTitle, entry);
			saved += 1;
		} catch (err) {
			const errorMessage =
				err instanceof Error && err.message.trim().length > 0
					? err.message.trim()
					: "Не удалось сохранить услугу";
			clientLogger.error(
				"Failed to sync catalog item",
				{ itemTitle: itemLabel, itemCode, err },
				{ module: "catalogSyncHelper" },
			);
			failedItems.push({
				title: itemLabel,
				code: itemCode,
				error: errorMessage,
			});
		}
	}

	return {
		saved,
		failed: failedItems.length,
		failedItems,
	};
}
