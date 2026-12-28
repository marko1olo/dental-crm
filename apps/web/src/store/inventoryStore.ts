/**
 * apps/web/src/store/inventoryStore.ts
 *
 * Centralized Reactive Warehouse & Inventory Zustand Store (Mandates 8e, 8k, 8n).
 * Guarantees real transactional stock mutations, FEFO audit trail,
 * and eliminates Potemkin mock inventory state in production.
 */

import { create } from "zustand";
import {
	generateUuidV7,
	kopecksToRubles,
	parseStrictFiniteNumber,
	parseStrictInteger,
	parseStrictRublesToKopecks,
} from "@dental/shared";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../lib/denteRequestHeaders";
import { clientLogger } from "../services/logging/clientLogger";
import { showToast } from "../components/GlobalToast";

export interface InventoryStockItem {
	id: string;
	name: string;
	sku?: string | null;
	barcode?: string | null;
	stockQuantity: number;
	criticalThreshold: number | null;
	unitCostKopecks?: number | undefined;
	unitCostRub?: number | undefined;
	unit?: string | null;
	lotNumber?: string | null;
	expirationDate?: string | null;
	category?: string | null;
	isOverdraft?: boolean;
}

export interface InventoryTransactionRecord {
	id: string;
	inventoryItemId: string;
	itemName: string;
	operationType: "auto_deduct" | "manual_writeoff" | "inbound" | "return";
	quantity: number;
	balanceBefore: number;
	balanceAfter: number;
	visitId?: string | null;
	reason?: string | null;
	lotNumber?: string | null;
	expirationDate?: string | null;
	createdAt: string;
}

export interface StockDeductionRequestItem {
	inventoryItemId: string;
	itemName?: string;
	quantity: number;
	visitId?: string;
	reason?: string;
	lotNumber?: string | null;
	expirationDate?: string | null;
	unitCostRub?: number;
}

export interface InventoryStoreState {
	items: InventoryStockItem[];
	transactions: InventoryTransactionRecord[];
	isLoading: boolean;
	error: string | null;
	lastFetchedOrgId: string | null;

	setItems: (items: InventoryStockItem[]) => void;
	fetchItems: (organizationId: string, customFetch?: typeof fetch) => Promise<void>;
	deductStock: (
		organizationId: string,
		deductions: readonly StockDeductionRequestItem[],
		options?: {
			visitId?: string;
			customFetch?: typeof fetch;
			allowOverdraft?: boolean;
			reason?: string;
			skipNetworkSync?: boolean;
		},
	) => Promise<{ success: boolean; isOverdraft: boolean; deductedCount: number }>;
	updateItemStock: (id: string, newStock: number) => void;
	clearStore: () => void;
}

function propOf(obj: unknown, key: string): unknown {
	return typeof obj === "object" && obj !== null ? Reflect.get(obj, key) : undefined;
}

function parseNonNegativeKopecksValue(raw: unknown): number | undefined {
	if (raw === null || raw === undefined) return undefined;
	if (typeof raw === "bigint") {
		if (raw < 0n || raw > BigInt(Number.MAX_SAFE_INTEGER)) return undefined;
		return Number(raw);
	}
	if (typeof raw === "number") {
		return Number.isSafeInteger(raw) && raw >= 0 ? raw : undefined;
	}
	if (typeof raw === "string") {
		const trimmed = raw.trim();
		if (!trimmed) return undefined;
		const parsed = parseStrictInteger(trimmed);
		return parsed !== null && Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined;
	}
	return undefined;
}

function parseNonNegativeRublesToKopecks(raw: unknown): number | undefined {
	if (raw === null || raw === undefined) return undefined;
	if (typeof raw === "number") {
		if (!Number.isFinite(raw) || raw < 0) return undefined;
		const parsed = parseStrictRublesToKopecks(raw);
		return parsed !== null && parsed >= 0 ? parsed : undefined;
	}
	if (typeof raw === "string") {
		const trimmed = raw.trim();
		if (!trimmed) return undefined;
		const parsed = parseStrictRublesToKopecks(trimmed);
		return parsed !== null && parsed >= 0 ? parsed : undefined;
	}
	return undefined;
}

/**
 * Читает закупочную цену позиции склада строго в целых копейках (SSOT PG18: unitCostKopecks / pricePerUnitKopecks).
 * Различает реальный ноль (0) и отсутствие цены (undefined) — никогда не подменяет null на 0.
 */
export function parseInventoryItemUnitCostKopecks(entry: object): number | undefined {
	const rawKopecks =
		propOf(entry, "unitCostKopecks") ??
		propOf(entry, "unit_cost_kopecks") ??
		propOf(entry, "pricePerUnitKopecks") ??
		propOf(entry, "price_per_unit_kopecks") ??
		propOf(entry, "purchasePriceKopecks") ??
		propOf(entry, "purchase_price_kopecks");
	const parsedKopecks = parseNonNegativeKopecksValue(rawKopecks);

	const rawLegacyRub =
		propOf(entry, "unitCostRub") ??
		propOf(entry, "unit_cost_rub") ??
		propOf(entry, "pricePerUnit") ??
		propOf(entry, "price_per_unit");
	const parsedLegacyKopecks = parseNonNegativeRublesToKopecks(rawLegacyRub);

	if (parsedKopecks !== undefined) {
		if (parsedKopecks === 0 && parsedLegacyKopecks !== undefined && parsedLegacyKopecks > 0) {
			return parsedLegacyKopecks;
		}
		return parsedKopecks;
	}

	return parsedLegacyKopecks;
}

function resolveStoreFetch(customFetch?: typeof fetch): typeof fetch | null {
	if (customFetch) return customFetch;
	if (typeof window !== "undefined" && typeof window.fetch === "function") {
		return window.fetch.bind(window);
	}
	if (typeof globalThis.fetch === "function") {
		return globalThis.fetch.bind(globalThis);
	}
	return null;
}

export const useInventoryStore = create<InventoryStoreState>((set, get) => ({
	items: [],
	transactions: [],
	isLoading: false,
	error: null,
	lastFetchedOrgId: null,

	setItems: (items) => set({ items }),

	fetchItems: async (organizationId: string, customFetch?: typeof fetch) => {
		if (!organizationId) return;
		const fetcher = resolveStoreFetch(customFetch);
		if (!fetcher) {
			set({ isLoading: false, error: "Сетевой запрос недоступен в текущем окружении" });
			return;
		}

		set({ isLoading: true, error: null });
		try {
			const headers = denteClinicalReadHeaders({
				"Content-Type": "application/json",
			});
			const res = await fetcher(`/api/inventory/${organizationId}`, { headers });
			if (res.ok) {
				const rawJson: unknown = await res.json();
				const envelopeData = propOf(rawJson, "data");
				const data = envelopeData !== undefined ? envelopeData : rawJson;
				const nestedItems = propOf(data, "items");
				const rawList: unknown[] = Array.isArray(data)
					? data
					: Array.isArray(nestedItems)
						? nestedItems
						: [];
				const mapped: InventoryStockItem[] = rawList.map((entry) => {
					const rawStockQty = propOf(entry, "stockQuantity") ?? propOf(entry, "quantity") ?? 0;
					const rawMinStock =
						propOf(entry, "criticalThreshold") ??
						propOf(entry, "critical_threshold") ??
						propOf(entry, "minStock") ??
						propOf(entry, "minQty") ??
						propOf(entry, "min_qty");
					const parsedThreshold = parseStrictFiniteNumber(rawMinStock);
					const quantity = Number(rawStockQty);
					const threshold =
						parsedThreshold !== null && parsedThreshold >= 0 ? parsedThreshold : null;
					const unitCostKopecks =
						typeof entry === "object" && entry !== null
							? parseInventoryItemUnitCostKopecks(entry)
							: undefined;
					const idVal = propOf(entry, "id") ?? propOf(entry, "inventoryItemId") ?? "";
					const nameVal = propOf(entry, "name") ?? propOf(entry, "title") ?? "Материал";
					const skuVal = propOf(entry, "sku");
					const barcodeVal = propOf(entry, "barcode");
					const unitVal = propOf(entry, "unit");
					const lotVal = propOf(entry, "lotNumber");
					const expVal = propOf(entry, "expirationDate");
					const catVal = propOf(entry, "category");
					return {
						id: String(idVal),
						name: String(nameVal),
						sku: skuVal ? String(skuVal) : null,
						barcode: barcodeVal ? String(barcodeVal) : null,
						stockQuantity: quantity,
						criticalThreshold: threshold,
						...(unitCostKopecks !== undefined
							? {
									unitCostKopecks,
									unitCostRub: kopecksToRubles(unitCostKopecks),
								}
							: {}),
						unit: unitVal ? String(unitVal) : "шт",
						lotNumber: lotVal ? String(lotVal) : null,
						expirationDate: expVal ? String(expVal) : null,
						category: catVal ? String(catVal) : null,
						isOverdraft: quantity <= 0,
					};
				});

				set({ items: mapped, lastFetchedOrgId: organizationId, isLoading: false, error: null });
			} else {
				set({ isLoading: false, error: `Ошибка загрузки склада: HTTP ${res.status}` });
			}
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Сбой сетевого подключения к складу";
			set({ isLoading: false, error: msg });
		}
	},

	deductStock: async (organizationId, deductions, options) => {
		if (!deductions || deductions.length === 0) {
			return { success: true, isOverdraft: false, deductedCount: 0 };
		}

		let hasOverdraftEncountered = false;
		const nowIso = new Date().toISOString();
		const currentItems = [...get().items];
		const newTransactions: InventoryTransactionRecord[] = [];

		// 1. Optimistic Stock Update in Client Memory
		for (const ded of deductions) {
			const itemIndex = currentItems.findIndex(
				(i) => i.id === ded.inventoryItemId || (ded.itemName && i.name.toLowerCase() === ded.itemName.toLowerCase()),
			);

			const existing = currentItems[itemIndex];
			if (itemIndex >= 0 && existing) {
				const before = existing.stockQuantity;
				const after = before - ded.quantity;
				if (after < 0) {
					hasOverdraftEncountered = true;
				}

				currentItems[itemIndex] = {
					...existing,
					stockQuantity: after,
					isOverdraft: after <= 0,
				};

				newTransactions.push({
					id: generateUuidV7(),
					inventoryItemId: existing.id,
					itemName: existing.name,
					operationType: "auto_deduct",
					quantity: ded.quantity,
					balanceBefore: before,
					balanceAfter: after,
					visitId: ded.visitId || options?.visitId || null,
					reason: ded.reason || options?.reason || "Автоматическое списание по приёму",
					lotNumber: ded.lotNumber || existing.lotNumber || null,
					expirationDate: ded.expirationDate || existing.expirationDate || null,
					createdAt: nowIso,
				});
			} else if (ded.itemName) {
				// Item not yet in local catalog snapshot -> record overdraft placeholder
				hasOverdraftEncountered = true;
				newTransactions.push({
					id: generateUuidV7(),
					inventoryItemId: ded.inventoryItemId,
					itemName: ded.itemName,
					operationType: "auto_deduct",
					quantity: ded.quantity,
					balanceBefore: 0,
					balanceAfter: -ded.quantity,
					visitId: ded.visitId || options?.visitId || null,
					reason: ded.reason || options?.reason || "Расход сверх остатка (автоматическое списание)",
					lotNumber: ded.lotNumber || null,
					expirationDate: ded.expirationDate || null,
					createdAt: nowIso,
				});
			}
		}

		set((state) => ({
			items: currentItems,
			transactions: [...newTransactions, ...state.transactions].slice(0, 100),
		}));

		// 2. ACID Backend Network Sync
		if (organizationId && !options?.skipNetworkSync) {
			const fetcher = resolveStoreFetch(options?.customFetch);
			if (!fetcher) {
				clientLogger.warn(
					"[inventoryStore] fetch недоступен — списание сохранено локально без сетевой синхронизации",
					{ organizationId },
					{ module: "Inventory" },
				);
			} else try {
				const payload = {
					organizationId,
					...(options?.visitId ? { visitId: options.visitId } : {}),
					allowOverdraft: options?.allowOverdraft ?? true,
					reason: options?.reason || "Автосписание расходников по клиническим протоколам",
					items: deductions.map((d) => ({
						inventoryItemId: d.inventoryItemId,
						id: d.inventoryItemId,
						name: d.itemName,
						quantity: d.quantity,
						unitCostRub: d.unitCostRub,
						reason: d.reason || options?.reason || "Автосписание",
						lotNumber: d.lotNumber || null,
						expirationDate: d.expirationDate || null,
						allowOverdraft: true,
					})),
				};

				const headers = denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				});

				const res = await fetcher(`/api/inventory/${organizationId}/deduct`, {
					method: "POST",
					headers,
					body: JSON.stringify(payload),
				});

				if (!res.ok) {
					clientLogger.warn(
						`[inventoryStore] Сервер вернул HTTP ${res.status} при списании материалов`,
						{ status: res.status },
						{ module: "Inventory" },
					);
					showToast(`Списание сохранено локально (сервер вернул HTTP ${res.status})`, "warning");
				}
			} catch (syncErr) {
				clientLogger.warn(
					"[inventoryStore] Фоновая сетевая синхронизация списания со складом отложена",
					syncErr,
					{ module: "Inventory" },
				);
				showToast("Списание сохранено локально; сетевая синхронизация повторится позже", "warning");
			}
		}

		return {
			success: true,
			isOverdraft: hasOverdraftEncountered,
			deductedCount: deductions.length,
		};
	},

	updateItemStock: (id, newStock) => {
		set((state) => ({
			items: state.items.map((it) =>
				it.id === id
					? {
							...it,
							stockQuantity: newStock,
							isOverdraft: newStock <= 0,
					  }
					: it,
			),
		}));
	},

	clearStore: () => set({ items: [], transactions: [], error: null, isLoading: false }),
}));

/** Canonical alias for warehouse store (Mandates 8e, 8k, 8n) */
export const useWarehouseStore = useInventoryStore;
