import React, { useMemo, useState } from "react";
import {
	kopecksToRubles,
	rublesToKopecks,
	type ServiceCatalogItem,
} from "@dental/shared";
import {
	kopecksToRublesExact,
	normalizeCategoryFromBackend,
	parseRublesToKopecks,
	type PricelistStudioItem,
} from "../../catalog/pricelistCatalogData";
import { BulkPriceAdjusterSheet } from "../../catalog/pricelist/BulkPriceAdjusterSheet";
import { PricelistStudioTableView } from "../../catalog/pricelist/PricelistStudioTableView";
import { showToast } from "../../GlobalToast";
import { PriceImportModal } from "./PriceImportModal";
import { PricesCatalogTable } from "./PricesCatalogTable";
import { PricesFilterToolbar } from "./PricesFilterToolbar";
import {
	deduplicateActiveServiceCatalog,
	type useSettingsPricesLogic,
} from "./useSettingsPricesLogic";

interface Props {
	prices: ReturnType<typeof useSettingsPricesLogic>;
	serviceCategoryLabels: Record<string, string>;
	specialtyLabels: Record<string, string>;
	onOpenAiImportTab?: (() => void) | undefined;
}

function mapCatalogItemToStudioItem(item: ServiceCatalogItem): PricelistStudioItem {
	const priceKopecks =
		typeof item.priceKopecks === "number" && Number.isFinite(item.priceKopecks)
			? Math.round(item.priceKopecks)
			: rublesToKopecks(item.basePriceRub ?? item.priceRub ?? 0);
	const rawCode = item.standardCode || item.catalogCode || item.order804nCode || item.code || "—";
	const rawIsBundle = "isBundle" in item ? Boolean(Reflect.get(item, "isBundle")) : false;
	return {
		id: item.id,
		code: rawCode,
		serviceCode: item.code || rawCode,
		regulatoryCode: item.order804nCode || item.code,
		title: item.title,
		category: normalizeCategoryFromBackend(item.category),
		priceKopecks,
		costKopecks: rublesToKopecks(item.materialsCostRub ?? 0),
		durationMin: item.durationMinutes || 30,
		isActive: item.isActive !== false && item.active !== false,
		isBundle: rawIsBundle,
	};
}

export const PricesCatalogSection: React.FC<Props> = ({
	prices,
	serviceCategoryLabels,
	specialtyLabels,
	onOpenAiImportTab,
}) => {
	const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
	const [isBulkAdjustOpen, setIsBulkAdjustOpen] = useState(false);
	const [editingPriceId, setEditingPriceId] = useState<string | null>(null);
	const [inlinePriceInput, setInlinePriceInput] = useState("");

	const isCatalogEmpty = useMemo(
		() => deduplicateActiveServiceCatalog(prices.typedServiceCatalog).length === 0,
		[prices.typedServiceCatalog],
	);

	const allStudioItems = useMemo(
		() => prices.typedServiceCatalog.map(mapCatalogItemToStudioItem),
		[prices.typedServiceCatalog],
	);

	const filteredStudioItems = useMemo(
		() => prices.filteredCatalog.map(mapCatalogItemToStudioItem),
		[prices.filteredCatalog],
	);

	const catalogById = useMemo(() => {
		const map = new Map<string, ServiceCatalogItem>();
		for (const item of prices.filteredCatalog) {
			map.set(item.id, item);
		}
		return map;
	}, [prices.filteredCatalog]);

	const handleToggleSelectItem = (id: string) => {
		setSelectedIds((prev) => {
			const next = new Set(prev);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	};

	const handleToggleSelectAll = (selectAll: boolean) => {
		setSelectedIds((prev) => {
			const next = new Set(prev);
			for (const item of filteredStudioItems) {
				if (selectAll) next.add(item.id);
				else next.delete(item.id);
			}
			return next;
		});
	};

	const handleInlinePriceSave = async (itemId: string) => {
		const nextKopecks = parseRublesToKopecks(inlinePriceInput);
		setEditingPriceId(null);
		if (nextKopecks <= 0) return;
		const existing = catalogById.get(itemId);
		if (!existing) return;
		const nextRub = kopecksToRubles(nextKopecks);
		const updateFn = prices.mergedProps.updateServiceCatalogItem;
		if (typeof updateFn === "function") {
			await updateFn(itemId, {
				title: existing.title,
				code: existing.code || "",
				category: existing.category,
				specialty: existing.specialty,
				basePriceRub: nextRub,
				durationMinutes: existing.durationMinutes || 30,
				taxDeductible: existing.taxDeductible !== false,
				active: existing.isActive !== false && existing.active !== false,
			});
			await prices.handleImportSuccess();
			showToast("Цена услуги обновлена", "success");
		}
	};

	return (
		<section className="pricelist-section-card" data-testid="unified-pricelist-section">
			<PricesFilterToolbar
				selectedCategoryFilter={prices.selectedCategoryFilter}
				onSelectCategoryFilter={prices.setSelectedCategoryFilter}
				searchQuery={prices.searchQuery}
				onSearchChange={prices.setSearchQuery}
				isCodesMenuOpen={prices.isCodesMenuOpen}
				setIsCodesMenuOpen={prices.setIsCodesMenuOpen}
				codesMenuRef={prices.codesMenuRef}
				is804nCodesMenuOpen={prices.is804nCodesMenuOpen}
				setIs804nCodesMenuOpen={prices.setIs804nCodesMenuOpen}
				codes804nMenuRef={prices.codes804nMenuRef}
				isSeedingBaseline={prices.isSeedingBaseline}
				onSeedStandardCatalog={prices.handleSeedStandardCatalog}
				onSeedBaseline804n={prices.handleSeedBaseline804n}
				onExportCsv={prices.handleExportCsv}
				isNativeScannerDropzoneOpen={prices.isNativeScannerDropzoneOpen}
				onToggleNativeScannerDropzone={() => prices.setIsNativeScannerDropzoneOpen((p) => !p)}
				onOpenServicePricelistModal={() => setIsBulkAdjustOpen(true)}
				onPrintPricelist={prices.handlePrintPricelist}
				onOpenBulkAdjust={() => setIsBulkAdjustOpen(true)}
				selectedCount={selectedIds.size}
				onOpenNewServiceModal={prices.openNewServiceModal}
				isCatalogEmpty={isCatalogEmpty}
				onOpenAiImportTab={onOpenAiImportTab}
			/>

			<PriceImportModal
				isDropzoneOpen={prices.isNativeScannerDropzoneOpen}
				onCloseDropzone={() => prices.setIsNativeScannerDropzoneOpen(false)}
				scannerMode={prices.scannerMode}
				setScannerMode={prices.setScannerMode}
				scannerDragOver={prices.scannerDragOver}
				setScannerDragOver={prices.setScannerDragOver}
				scannerFile={prices.scannerFile}
				scannerText={prices.scannerText}
				setScannerText={prices.setScannerText}
				scannerCollisionStrategy={prices.scannerCollisionStrategy}
				setScannerCollisionStrategy={prices.setScannerCollisionStrategy}
				isScanningPricelist={prices.isScanningPricelist}
				scannerError={prices.scannerError}
				nativeFileInputRef={prices.nativeFileInputRef}
				onProcessScannerFile={prices.handleProcessScannerFile}
				onRunScannerRequest={prices.runScannerRequest}
				isMappingDiffOpen={prices.isMappingDiffOpen}
				onCloseMappingDiff={() => prices.setIsMappingDiffOpen(false)}
				mappingDiffItems={prices.mappingDiffItems}
				setMappingDiffItems={prices.setMappingDiffItems}
				handleCommitPricelistDiff={prices.handleCommitPricelistDiff}
				isCommittingImport={prices.isCommittingImport}
				existingCatalogReferences={prices.existingCatalogReferences}
				onDirectFlatImport={prices.handleDirectFlatImport}
			/>

			{filteredStudioItems.length > 0 ? (
				<PricelistStudioTableView
					items={filteredStudioItems}
					searchQuery={prices.searchQuery}
					editingPriceId={editingPriceId}
					inlinePriceInput={inlinePriceInput}
					onStartEditPrice={(item) => {
						setEditingPriceId(item.id);
						setInlinePriceInput(kopecksToRublesExact(item.priceKopecks));
					}}
					onInlinePriceInputChange={setInlinePriceInput}
					onInlinePriceSave={(itemId) => void handleInlinePriceSave(itemId)}
					onCancelEditPrice={() => setEditingPriceId(null)}
					onOpenEdit={(item) => {
						const raw = catalogById.get(item.id);
						if (raw) prices.openEditServiceModal(raw);
					}}
					onToggleActive={(itemId) => void prices.handleDeleteService(itemId)}
					selectedIds={selectedIds}
					onToggleSelectItem={handleToggleSelectItem}
					onToggleSelectAll={handleToggleSelectAll}
				/>
			) : (
				<PricesCatalogTable
					groupedCatalog={prices.groupedCatalog}
					categoryLimits={prices.categoryLimits}
					setCategoryLimits={prices.setCategoryLimits}
					serviceCategoryLabels={serviceCategoryLabels}
					specialtyLabels={specialtyLabels}
					deletingServiceId={prices.deletingServiceId}
					onEditService={prices.openEditServiceModal}
					onDeleteService={prices.handleDeleteService}
					searchQuery={prices.searchQuery}
					selectedCategoryFilter={prices.selectedCategoryFilter}
					onResetFilters={prices.resetFilters}
					isSeedingBaseline={prices.isSeedingBaseline}
					onSeedBaseline={() => prices.handleSeedBaseline804n(false)}
					onAddNewService={prices.openNewServiceModal}
					onOpenScannerDropzone={() => prices.setIsNativeScannerDropzoneOpen(true)}
					onOpenAiImportTab={onOpenAiImportTab}
				/>
			)}

			<BulkPriceAdjusterSheet
				open={isBulkAdjustOpen}
				onClose={() => setIsBulkAdjustOpen(false)}
				allItems={allStudioItems}
				visibleCategoryItems={filteredStudioItems}
				selectedIds={Array.from(selectedIds)}
				activeCategory={prices.selectedCategoryFilter}
				onApplied={async () => {
					setSelectedIds(new Set());
					await prices.handleImportSuccess();
				}}
			/>
		</section>
	);
};
