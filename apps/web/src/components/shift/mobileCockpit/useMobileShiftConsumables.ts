import { useState, useCallback } from "react";
import { buildOrgScopedStorageKey } from "../../../lib/orgScope";
import { safeLocalStorageGetItem, safeLocalStorageSetItem } from "../../../lib/safeLocalStorage";
import { logger } from "../../../utils/logger";
import { showToast } from "../../GlobalToast";
import type { MobileShiftConsumableItem } from "./types";

export const DEFAULT_MOBILE_SHIFT_CONSUMABLES: readonly MobileShiftConsumableItem[] = [
	{ id: "mat-articaine", name: "Анестетик артикаиновый 4% с эпинефрином 1:100 000", category: "Анестезия", unitName: "карпул", deductedCount: 4, stockRemaining: 46 },
	{ id: "mat-composite", name: "Нанокомпозит светоотверждаемый универсальный", category: "Композит", unitName: "доз", deductedCount: 2, stockRemaining: 6 },
	{ id: "mat-kraft-pack", name: "Крафт-пакет базовый терапевтический", category: "Стерилизация", unitName: "наборов", deductedCount: 5, stockRemaining: 25 },
	{ id: "mat-gloves", name: "Перчатки смотровые нитриловые M", category: "Расходные материалы", unitName: "пар", deductedCount: 6, stockRemaining: 94 },
];

export function resolveMobileShiftConsumablesStorageKey(explicitOrgId?: string | null): string {
	return buildOrgScopedStorageKey("dente_mobile_shift_consumables", explicitOrgId);
}

export function readStoredMobileShiftConsumables(explicitOrgId?: string | null): MobileShiftConsumableItem[] {
	try {
		const saved = safeLocalStorageGetItem(resolveMobileShiftConsumablesStorageKey(explicitOrgId));
		if (saved) {
			const parsed: unknown = JSON.parse(saved);
			if (Array.isArray(parsed) && parsed.length > 0) return parsed;
		}
	} catch (err) {
		logger.warn("[useMobileShiftConsumables] Failed to read saved consumables:", err);
	}
	return [...DEFAULT_MOBILE_SHIFT_CONSUMABLES];
}

export function useMobileShiftConsumables() {
	const [consumables, setConsumables] = useState<MobileShiftConsumableItem[]>(() => readStoredMobileShiftConsumables());

	const handleAdjustConsumable = useCallback((id: string, delta: number) => {
		setConsumables((prev) => {
			const updated = prev.map((item) => {
				if (item.id === id) {
					return {
						...item,
						deductedCount: Math.max(0, item.deductedCount + delta),
						stockRemaining: Math.max(0, item.stockRemaining - delta),
					};
				}
				return item;
			});
			try {
				safeLocalStorageSetItem(resolveMobileShiftConsumablesStorageKey(), JSON.stringify(updated));
			} catch (err) {
				logger.warn("[useMobileShiftConsumables] Failed to persist consumables:", err);
			}
			return updated;
		});
		showToast(delta > 0 ? "Списание увеличено" : "Списание скорректировано", "info", 1500);
	}, []);

	return { consumables, handleAdjustConsumable };
}
