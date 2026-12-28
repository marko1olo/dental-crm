import {
	fetchInventoryAlertsApi,
	type InventoryAlertsResponse,
} from "../../services/inventoryApi.js";
import { clientLogger } from "../../services/logging/clientLogger.js";
import { parseStrictFiniteNumber } from "../../utils/strictNumberParsing.js";
import { getFefoTrafficLight } from "./fefoTrafficLight.js";
import type { InventoryItem } from "./useInventoryLogic.js";

export type { InventoryAlertsResponse };

export async function loadWarehouseAlertsSummary(
	signal?: AbortSignal,
): Promise<InventoryAlertsResponse> {
	return fetchInventoryAlertsApi(signal ? { signal } : undefined);
}

export interface WarehouseStockAlertsBarProps {
	readonly items: readonly InventoryItem[];
	readonly onOpenWaybills?: (() => void) | undefined;
	readonly onOpenBatchTracking?: (() => void) | undefined;
	readonly onOpenInventoryAudit?: (() => void) | undefined;
	readonly className?: string | undefined;
	readonly referenceDate?: string | Date | undefined;
}

export interface WarehouseStockAlertMetrics {
	readonly lowStockCount: number;
	readonly zeroStockCount: number;
	readonly zeroStockNoThresholdCount: number;
	readonly overdraftCount: number;
	readonly expiredCount: number;
	readonly expiringSoonCount: number;
	readonly hasAlerts: boolean;
}

export type StockAlertCandidateItem = Omit<
	InventoryItem,
	"stockQuantity" | "criticalThreshold"
> & {
	readonly stockQuantity: number | string;
	readonly criticalThreshold?: number | string | null | undefined;
};

export function calculateWarehouseStockAlertMetrics(
	items: readonly StockAlertCandidateItem[],
	referenceDate?: string | Date | undefined,
): WarehouseStockAlertMetrics {
	let lowStockCount = 0;
	let zeroStockCount = 0;
	let zeroStockNoThresholdCount = 0;
	let overdraftCount = 0;
	let expiredCount = 0;
	let expiringSoonCount = 0;

	for (const item of items) {
		const qty = parseStrictFiniteNumber(item.stockQuantity);
		const parsedThreshold = parseStrictFiniteNumber(item.criticalThreshold);
		const threshold =
			parsedThreshold !== null && parsedThreshold > 0 ? parsedThreshold : null;

		if (qty === null) {
			if (
				item.stockQuantity !== null &&
				item.stockQuantity !== undefined &&
				String(item.stockQuantity).trim() !== ""
			) {
				clientLogger.warn("[warehouseStockAlertsEngine] Повреждённый остаток позиции склада", {
					itemId: item.id,
					stockQuantity: String(item.stockQuantity),
				});
			}
		} else if (qty < 0) {
			overdraftCount++;
		} else if (qty === 0) {
			if (threshold !== null) {
				zeroStockCount++;
			} else {
				zeroStockNoThresholdCount++;
			}
		} else if (threshold !== null && qty <= threshold) {
			lowStockCount++;
		}

		if (item.expirationDate) {
			const fefo = getFefoTrafficLight(item.expirationDate, referenceDate);
			if (fefo.status === "red") {
				expiredCount++;
			} else if (fefo.status === "yellow") {
				expiringSoonCount++;
			}
		}
	}

	return {
		lowStockCount,
		zeroStockCount,
		zeroStockNoThresholdCount,
		overdraftCount,
		expiredCount,
		expiringSoonCount,
		hasAlerts:
			lowStockCount > 0 ||
			zeroStockCount > 0 ||
			overdraftCount > 0 ||
			expiredCount > 0 ||
			expiringSoonCount > 0,
	};
}
