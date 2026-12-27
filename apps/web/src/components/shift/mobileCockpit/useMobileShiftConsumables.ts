import { useState, useCallback } from "react";
import { defaultClinicI18nStore, useTranslation } from "../../../i18n";
import { buildOrgScopedStorageKey } from "../../../lib/orgScope";
import { safeLocalStorageGetItem, safeLocalStorageSetItem } from "../../../lib/safeLocalStorage";
import { logger } from "../../../utils/logger";
import { showToast } from "../../GlobalToast";
import type { MobileShiftConsumableItem } from "./types";

function buildDefaultMobileShiftConsumables(): MobileShiftConsumableItem[] {
	const t = defaultClinicI18nStore.t;
	return [
		{ id: "mat-articaine", name: t("nav.shiftMobileMatAnesthetic"), category: t("nav.shiftMobileMatAnestheticCat"), unitName: t("nav.shiftMobileMatAnestheticUnit"), deductedCount: 4, stockRemaining: 46 },
		{ id: "mat-composite", name: t("nav.shiftMobileMatComposite"), category: t("nav.shiftMobileMatCompositeCat"), unitName: t("nav.shiftMobileMatCompositeUnit"), deductedCount: 2, stockRemaining: 6 },
		{ id: "mat-kraft-pack", name: t("nav.shiftMobileMatKraft"), category: t("nav.shiftMobileMatKraftCat"), unitName: t("nav.shiftMobileMatKraftUnit"), deductedCount: 5, stockRemaining: 25 },
		{ id: "mat-gloves", name: t("nav.shiftMobileMatGloves"), category: t("nav.shiftMobileMatGlovesCat"), unitName: t("nav.shiftMobileMatGlovesUnit"), deductedCount: 6, stockRemaining: 94 },
	];
}

export const DEFAULT_MOBILE_SHIFT_CONSUMABLES: readonly MobileShiftConsumableItem[] =
	buildDefaultMobileShiftConsumables();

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
	return buildDefaultMobileShiftConsumables();
}

export function useMobileShiftConsumables() {
	const { t } = useTranslation("nav");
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
		showToast(
			delta > 0 ? t("nav.shiftMobileConsumableIncreased") : t("nav.shiftMobileConsumableAdjusted"),
			"info",
			1500,
		);
	}, [t]);

	return { consumables, handleAdjustConsumable };
}
