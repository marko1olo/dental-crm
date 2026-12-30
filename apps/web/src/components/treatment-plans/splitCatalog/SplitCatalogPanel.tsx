import React, { useMemo, useState } from "react";
import { Search, Sparkles } from "lucide-react";
import type { CatalogServiceLookupItem } from "../treatmentPlanPricingEngine";
import { loadCanonicalPricelist } from "../../catalog/pricelistCatalogData";
import type { SplitCatalogCategoryGroup, SplitCatalogPanelProps } from "./splitCatalogTypes";
import { SplitCatalogToothQuickBar } from "./SplitCatalogToothQuickBar";
import { SplitCatalogCategoryAccordion } from "./SplitCatalogCategoryAccordion";
import { DenteButton } from "../../ui/DenteButton";
import { DenteInput } from "../../ui/DenteInput";

export const SplitCatalogPanel: React.FC<SplitCatalogPanelProps> = ({
	catalog,
	activeStageNumber,
	activeStageTitle,
	selectedTooth,
	onSelectTooth,
	onAddServiceToStage,
	onApplyBundle,
	stageItemCountsMap,
	organizationId,
	className = "",
}) => {
	const [searchQuery, setSearchQuery] = useState("");
	const [categoryFilter, setCategoryFilter] = useState("all");

	const effectiveCatalog = useMemo<CatalogServiceLookupItem[]>(() => {
		if (Array.isArray(catalog) && catalog.length > 0) return catalog;
		const activeItems = loadCanonicalPricelist(organizationId);
		return activeItems.map((p) => ({
			id: p.id,
			title: p.commercialTitle,
			category: p.category,
			basePriceRub: p.basePriceRub,
			code: p.code804n,
			order804nCode: p.code804n,
			active: p.isActive && !p.isArchived,
		}));
	}, [catalog, organizationId]);

	const availableCategories = useMemo(() => Array.from(new Set(effectiveCatalog.map((it) => it.category).filter(Boolean) as string[])).sort(), [effectiveCatalog]);

	const filteredGroups = useMemo<SplitCatalogCategoryGroup[]>(() => {
		const q = searchQuery.trim().toLowerCase();
		const items = effectiveCatalog.filter((item) => {
			if (categoryFilter !== "all" && item.category !== categoryFilter) return false;
			if (!q) return true;
			return (item.title || "").toLowerCase().includes(q) || (item.code || item.order804nCode || "").toLowerCase().includes(q);
		});
		const map: Record<string, CatalogServiceLookupItem[]> = {};
		items.forEach((it) => {
			const cat = it.category || "Общие услуги";
			if (!map[cat]) map[cat] = [];
			map[cat].push(it);
		});
		return Object.keys(map).sort().map((cat) => ({ categoryName: cat, services: map[cat] ?? [] }));
	}, [effectiveCatalog, searchQuery, categoryFilter]);

	return (
		<div className={`split-catalog-panel ${className}`.trim()} data-testid="split-catalog-panel">
			<div className="split-catalog-header">
				<div className="split-catalog-title-row">
					<div className="split-catalog-title">Каталог услуг клиники</div>
					<span className="split-catalog-target-stage-badge" title="Целевой этап для добавления">
						В Этап {activeStageNumber}: {activeStageTitle}
					</span>
				</div>
				<DenteInput
					value={searchQuery}
					onChange={(e) => setSearchQuery(e.target.value)}
					onClear={searchQuery ? () => setSearchQuery("") : undefined}
					placeholder="Поиск услуги или кода A16.07..."
					leftIcon={<Search className="w-4 h-4" />}
					data-testid="split-catalog-search-input"
				/>
				{availableCategories.length > 0 && (
					<div className="split-catalog-category-chips">
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={() => setCategoryFilter("all")}
							className={`split-cat-chip sm:!h-7 ${categoryFilter === "all" ? "active !bg-[var(--teal-soft)] !text-[var(--primary-text)] !border-[var(--teal-border)]" : ""}`}
						>
							Все ({effectiveCatalog.length})
						</DenteButton>
						{availableCategories.map((cat) => (
							<DenteButton
								key={cat}
								variant="secondary"
								size="sm"
								onClick={() => setCategoryFilter(cat)}
								className={`split-cat-chip sm:!h-7 ${categoryFilter === cat ? "active !bg-[var(--teal-soft)] !text-[var(--primary-text)] !border-[var(--teal-border)]" : ""}`}
							>
								{cat}
							</DenteButton>
						))}
					</div>
				)}
			</div>

			<SplitCatalogToothQuickBar selectedTooth={selectedTooth} onSelectTooth={onSelectTooth} />

			{onApplyBundle && (
				<div className="split-catalog-bundles-bar">
					<span className="split-bundle-label">Быстрые пакеты:</span>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => onApplyBundle("hygiene_turnkey", selectedTooth ?? undefined)}
						className="split-bundle-btn sm:!h-7"
						data-testid="bundle-quick-hygiene"
						leftIcon={<Sparkles className="w-3 h-3 text-[var(--primary-text)]" />}
					>
						Профгигиена
					</DenteButton>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => onApplyBundle("caries_light", selectedTooth ?? undefined)}
						className="split-bundle-btn sm:!h-7"
						data-testid="bundle-quick-caries"
						leftIcon={<Sparkles className="w-3 h-3 text-[var(--primary-text)]" />}
					>
						Кариес под ключ
					</DenteButton>
				</div>
			)}

			<div className="split-catalog-scroll-body">
				<SplitCatalogCategoryAccordion
					groups={filteredGroups}
					onAddService={(srv) => onAddServiceToStage(srv, selectedTooth)}
					stageItemCountsMap={stageItemCountsMap}
				/>
			</div>
		</div>
	);
};
