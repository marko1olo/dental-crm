/**
 * DENTE Dental CRM — State Hook for Price Diff Panes & Service Mapping
 * Unified SSOT Presentation & Calculation Module (Mandates 8b, 8zi, 8e, 8n)
 */

import { useMemo, useState } from "react";
import { kopecksToRubles, rublesToKopecks } from "@dental/shared";
import type {
	ExistingCatalogReference,
	IngestedMappingItem,
	PriceMappingDiffFilterTab,
} from "../types";

export type ExtendedDiffFilter =
	| PriceMappingDiffFilterTab
	| "changed"
	| "unchanged";

export interface ItemPriceDiffResult {
	readonly oldPriceRub: number | null;
	readonly oldPriceKopecks: number | null;
	readonly newPriceRub: number | null;
	readonly newPriceKopecks: number | null;
	readonly deltaRub: number | null;
	readonly deltaKopecks: number | null;
	readonly deltaPercent: number | null;
	readonly trend: "increase" | "decrease" | "same" | "new" | "unknown";
}

/**
 * Calculates exact price delta in integer kopecks and rubles.
 * Immune to IEEE 754 floating-point rounding errors and preserves missing (null) prices honestly.
 */
export function calculateItemPriceDiff(item: IngestedMappingItem): ItemPriceDiffResult {
	const hasNewPriceRub = typeof item.priceRub === "number" && Number.isFinite(item.priceRub);
	const hasNewPriceKopecks =
		typeof item.priceKopecks === "number" && Number.isFinite(item.priceKopecks);
	const hasExisting =
		typeof item.matchedExistingPriceRub === "number" &&
		Number.isFinite(item.matchedExistingPriceRub);
	const oldPriceRub = hasExisting ? Math.max(0, item.matchedExistingPriceRub) : null;
	const oldPriceKopecks = oldPriceRub !== null ? rublesToKopecks(oldPriceRub) : null;

	if (!hasNewPriceRub && !hasNewPriceKopecks) {
		return {
			oldPriceRub,
			oldPriceKopecks,
			newPriceRub: null,
			newPriceKopecks: null,
			deltaRub: null,
			deltaKopecks: null,
			deltaPercent: null,
			trend: "unknown",
		};
	}

	const newPriceRub = hasNewPriceRub
		? Math.max(0, item.priceRub)
		: Math.max(0, kopecksToRubles(item.priceKopecks));
	const newPriceKopecks = hasNewPriceKopecks
		? Math.max(0, Math.round(item.priceKopecks))
		: rublesToKopecks(newPriceRub);

	if (oldPriceRub === null || oldPriceKopecks === null || item.suggestedAction === "create_new") {
		return {
			oldPriceRub: null,
			oldPriceKopecks: null,
			newPriceRub,
			newPriceKopecks,
			deltaRub: newPriceRub,
			deltaKopecks: newPriceKopecks,
			deltaPercent: 100,
			trend: "new",
		};
	}

	const deltaRub = newPriceRub - oldPriceRub;
	const deltaKopecks = newPriceKopecks - oldPriceKopecks;
	const deltaPercent = oldPriceRub > 0 ? Math.round((deltaRub / oldPriceRub) * 100) : 0;

	let trend: ItemPriceDiffResult["trend"] = "same";
	if (deltaRub > 0) {
		trend = "increase";
	} else if (deltaRub < 0) {
		trend = "decrease";
	}

	return {
		oldPriceRub,
		oldPriceKopecks,
		newPriceRub,
		newPriceKopecks,
		deltaRub,
		deltaKopecks,
		deltaPercent,
		trend,
	};
}

export interface UsePriceDiffPanesStateParams {
	readonly items: readonly IngestedMappingItem[];
	readonly existingCatalog?: readonly ExistingCatalogReference[] | undefined;
}

export function usePriceDiffPanesState({
	items,
	existingCatalog = [],
}: UsePriceDiffPanesStateParams) {
	const [filterTab, setFilterTab] = useState<ExtendedDiffFilter>("all");
	const [searchTerm, setSearchTerm] = useState("");
	const [selectedCategory, setSelectedCategory] = useState<string>("all");
	const [activeMobileView, setActiveMobileView] = useState<"split" | "source" | "target">("split");

	// Precompute diff calculations map for O(1) row lookups
	const diffMap = useMemo(() => {
		const map = new Map<string, ItemPriceDiffResult>();
		for (const item of items) {
			map.set(item.id, calculateItemPriceDiff(item));
		}
		return map;
	}, [items]);

	// Extract unique categories for quick navigation chips
	const categories = useMemo(() => {
		const set = new Set<string>();
		for (const item of items) {
			if (item.category) set.add(item.category);
		}
		return Array.from(set).sort();
	}, [items]);

	// Comprehensive statistics with integer kopeck sums
	const stats = useMemo(() => {
		let total = items.length;
		let approvedCount = 0;
		let exactCount = 0;
		let newCount = 0;
		let updateCount = 0;
		let attentionCount = 0;
		let increasedCount = 0;
		let decreasedCount = 0;
		let unchangedCount = 0;
		let totalConfidence = 0;
		let totalDeltaKopecks = 0;

		for (const it of items) {
			if (it.isApproved) approvedCount++;
			if (it.confidenceKind === "exact_code") exactCount++;
			if (it.suggestedAction === "create_new") newCount++;
			if (it.suggestedAction === "update_existing" || it.suggestedAction === "link_existing") {
				updateCount++;
			}
			if (it.confidence < 0.7) attentionCount++;
			totalConfidence += it.confidence;

			const diff = diffMap.get(it.id);
			if (diff) {
				if (diff.trend === "increase") increasedCount++;
				else if (diff.trend === "decrease") decreasedCount++;
				else if (diff.trend === "same") unchangedCount++;
				if (diff.deltaKopecks !== null) {
					totalDeltaKopecks += diff.deltaKopecks;
				}
			}
		}

		const avgConfidence = total > 0 ? Math.round((totalConfidence / total) * 100) : 0;
		const totalDeltaRub = Math.round(kopecksToRubles(totalDeltaKopecks));

		return {
			total,
			approvedCount,
			exactCount,
			newCount,
			updateCount,
			attentionCount,
			increasedCount,
			decreasedCount,
			unchangedCount,
			avgConfidence,
			totalDeltaRub,
			totalDeltaKopecks,
		};
	}, [items, diffMap]);

	// Filtered list based on search, filter tab, and category
	const filteredItems = useMemo(() => {
		const cleanSearch = searchTerm.trim().toLowerCase();

		return items.filter((item) => {
			if (selectedCategory !== "all" && item.category !== selectedCategory) {
				return false;
			}

			const diff = diffMap.get(item.id);

			if (filterTab === "new" && item.suggestedAction !== "create_new") return false;
			if (
				filterTab === "update" &&
				item.suggestedAction !== "update_existing" &&
				item.suggestedAction !== "link_existing"
			) {
				return false;
			}
			if (filterTab === "attention" && item.confidence >= 0.7) return false;
			if (filterTab === "changed" && (!diff || (diff.trend !== "increase" && diff.trend !== "decrease"))) {
				return false;
			}
			if (filterTab === "unchanged" && diff?.trend !== "same") return false;

			if (cleanSearch) {
				const matchCode = item.code804n.toLowerCase().includes(cleanSearch);
				const matchTitle = item.cleanedTitle.toLowerCase().includes(cleanSearch);
				const matchRaw = item.rawLine.toLowerCase().includes(cleanSearch);
				const matchStatutory = item.statutoryTitle804n.toLowerCase().includes(cleanSearch);
				if (!matchCode && !matchTitle && !matchRaw && !matchStatutory) return false;
			}

			return true;
		});
	}, [items, filterTab, selectedCategory, searchTerm, diffMap]);

	return {
		filterTab,
		setFilterTab,
		searchTerm,
		setSearchTerm,
		selectedCategory,
		setSelectedCategory,
		categories,
		activeMobileView,
		setActiveMobileView,
		stats,
		filteredItems,
		diffMap,
		existingCatalog,
	};
}
