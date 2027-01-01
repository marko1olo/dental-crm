import React, { Suspense, useCallback, useMemo, useState } from "react";
import type { Chair } from "@dental/shared";
import { ArrowLeft, Loader2 } from "lucide-react";
import { lazyWithRetry } from "../lib/lazyWithRetry.js";
import { DenteButton, DenteModalLoadingFallback, DenteSelect, DenteSkeleton } from "./ui/index.js";
import { useIsMobile } from "../hooks/useIsMobile.js";
import { useClinicCapabilities } from "../hooks/useClinicCapabilities.js";
import { useAppStore } from "../store/appStore.js";
import { parseStrictFiniteNumber } from "../utils/strictNumberParsing.js";
import { useInventoryLogic } from "./inventory/useInventoryLogic.js";
import { navigateClinicHash } from "../router/hashRouteBus.js";
import { parseInventorySubTab, type InventorySubTab } from "./inventory/useInventoryRules.js";
import { InventoryTopToolbar } from "./inventory/InventoryTopToolbar.js";
import {
	useInventoryViewCategories, INVENTORY_CATEGORIES, type InventoryCategoryFilter,
} from "./inventory/viewModules/useInventoryViewCategories.js";
import { useInventoryViewAudit } from "./inventory/viewModules/useInventoryViewAudit.js";
import {
	InventoryLocationScopeBar,
	InventoryScopedEmptyState,
} from "./inventory/viewModules/InventoryLocationScopeBar.js";
import { useInventoryLocationScope } from "./inventory/viewModules/useInventoryLocationScope.js";
import { InventoryViewMobileLayout } from "./inventory/viewModules/InventoryViewMobileLayout.js";
import { InventoryViewContentRouter } from "./inventory/viewModules/InventoryViewContentRouter.js";
import { InventoryViewModalsContainer } from "./inventory/viewModules/InventoryViewModalsContainer.js";
import {
	WarehouseStockTable,
	InventoryStockTable,
	StockBalanceTable,
} from "./inventory/WarehouseStockTable.js";

const SterilizationBatchCycleModal = lazyWithRetry(() =>
	import("./sanpin/SterilizationBatchCycleModal.js").then((m) => ({
		default: m.SterilizationBatchCycleModal,
	})),
);

export { INVENTORY_CATEGORIES, type InventoryCategoryFilter };
export {
	WarehouseStockTable,
	InventoryStockTable,
	StockBalanceTable,
};
export {
	InboundWaybillModal,
	WarehouseInboundInvoiceModal,
	InventoryInboundInvoiceModal,
} from "./inventory/InboundWaybillModal.js";
export {
	ConsumablesBatchWriteoffModal,
	BatchWriteoffModal,
	WarehouseBatchWriteoffModal,
	ShiftBatchWriteoffModal,
	ShiftBatchDeductionModal,
} from "./inventory/ConsumablesBatchWriteoffModal.js";
export { WarehouseInventoryAuditModal } from "./inventory/WarehouseInventoryAuditModal.js";
export * from "./InventoryBatchFefoPanel.js";
export * from "./InventoryServiceUsagePanel.js";
export * from "./inventory/InventoryOperationsMenu.js";
export * from "./inventory/InventoryItemFormModal.js";
export * from "./inventory/InventoryStockAdjustModal.js";
export * from "./inventory/InventoryExternalModals.js";
export * from "./inventory/MobileInventoryGroupedList.js";
export * from "./inventory/InventoryTopToolbar.js";
export * from "./inventory/WarehouseWaybillsTab.js";
export * from "./inventory/WarehouseInventoryTab.js";

export interface InventoryViewProps {
	readonly organizationId: string;
	readonly profileModeOverride?: string | null | undefined;
	readonly chairsOverride?: readonly Chair[] | undefined;
}

const ALL_MOBILE_SUBTAB_OPTIONS: readonly { readonly value: InventorySubTab; readonly label: string }[] = [
	{ value: "inventory", label: "Остатки склада" },
	{ value: "supply", label: "Закупки" },
	{ value: "waybills", label: "Накладные" },
	{ value: "audit", label: "Ревизия" },
	{ value: "rules", label: "Нормы списания" },
	{ value: "transfers", label: "Перемещения" },
];

export function getMobileInventorySubtabOptions(
	isSoloDoctor: boolean,
): readonly { readonly value: InventorySubTab; readonly label: string }[] {
	if (!isSoloDoctor) return ALL_MOBILE_SUBTAB_OPTIONS;
	return ALL_MOBILE_SUBTAB_OPTIONS.filter(
		(option) => option.value !== "transfers" && option.value !== "supply",
	);
}

export function createMobileStornoOpener(params: {
	readonly itemsCount: number;
	readonly openPicker: () => void;
}): (() => void) | undefined {
	if (params.itemsCount <= 0) return undefined;
	return () => {
		params.openPicker();
	};
}

const InventoryViewInner: React.FC<InventoryViewProps> = ({
	organizationId,
	profileModeOverride,
	chairsOverride,
}) => {
	const inv = useInventoryLogic(organizationId);
	const { items, isLoading, loadError, activeSubTab, setActiveSubTab, rulesList, searchQuery, setSearchQuery,
		showModal, setShowModal, editingItem, formData, setFormData, confirmDialog, setConfirmDialog,
		adjustingItem, setAdjustingItem, adjustAmount, setAdjustAmount, adjustReason, setAdjustReason, adjustType, setAdjustType,
		adjustError, isAdjustingStock, isSavingItem, fetchItems, handleQuickWriteoffStandardKit, handleQuickWriteoffCarpules,
		isWritingOffCarpules, handleQuickWriteoffAnestheticCarpule, handleQuickWriteoffSterilizationKit,
		handleQuickWriteoffShiftBundle, handleQuickWriteoffVisitBundle, openAddModal, openEditModal,
		handleSaveItem, handleDeleteItem, handleAdjustStock, filteredItems, totalValue, lowStockCount,
		totalItems, getHeaders } = inv;

	// 3 Канонических SSOT стейта модалок (Мандаты 8e, 8n, 8am, 8x)
	const [isInboundWaybillOpen, setIsInboundWaybillOpen] = useState(false);
	const [isBatchWriteoffOpen, setIsBatchWriteoffOpen] = useState(false);
	const [isInventoryAuditOpen, setIsInventoryAuditOpen] = useState(false);

	// Вспомогательные переключатели
	const [isSterilizationCycleOpen, setIsSterilizationCycleOpen] = useState(false);
	const [isMdlpScanningOpen, setIsMdlpScanningOpen] = useState(false);
	const [isOpsMenuOpen, setIsOpsMenuOpen] = useState(false);
	const [isStornoPickerOpen, setIsStornoPickerOpen] = useState(false);
	const [stockViewMode, setStockViewMode] = useState<"standard" | "fefo">("standard");

	const storeProfileMode = useAppStore((s) => s.dashboard?.clinicSettings?.profile?.mode);
	const storeChairs = useAppStore((s) => s.dashboard?.clinicSettings?.chairs);
	const profileMode =
		profileModeOverride ?? inv.dashboard?.clinicSettings?.profile?.mode ?? storeProfileMode;
	const clinicChairs =
		chairsOverride ?? inv.dashboard?.clinicSettings?.chairs ?? storeChairs ?? [];
	const { isSoloDoctor } = useClinicCapabilities(profileMode);

	const {
		locationScope,
		setLocationScope,
		selectedChairId,
		setSelectedChairId,
		resetLocationScope,
		activeChairs,
		showLocationScope,
		showChairSelector,
		locationScopeCounts,
		locationScopedItems,
		mobileLocationScopedItems,
	} = useInventoryLocationScope({
		organizationId,
		items: filteredItems,
		allItems: items,
		chairs: clinicChairs,
		isSoloDoctor,
	});

	const handleOpenSupply = useCallback(() => {
		setActiveSubTab("supply");
		navigateClinicHash({ view: "inventory", subTab: "supply", preserveParams: true });
	}, [setActiveSubTab]);

	const { auditInitialDoc, handleApplyInventoryAudit } = useInventoryViewAudit(organizationId, items, getHeaders, fetchItems);
	const { selectedCategory, setSelectedCategory, setDisplayLimit, categoryFilteredItems, inventorySlice } = useInventoryViewCategories(locationScopedItems, searchQuery, activeSubTab);
	const isMobile = useIsMobile(768);
	const showScopedEmptyState =
		!isLoading &&
		!loadError &&
		activeSubTab === "inventory" &&
		showLocationScope &&
		locationScope !== "all" &&
		locationScopedItems.length === 0 &&
		filteredItems.length > 0;
	const isInitialLoadError = Boolean(loadError && items.length === 0);
	const locationScopeBarElement = showLocationScope ? (
		<InventoryLocationScopeBar
			locationScope={locationScope}
			onChangeLocationScope={setLocationScope}
			counts={locationScopeCounts}
			chairs={activeChairs}
			selectedChairId={selectedChairId}
			onChangeSelectedChairId={setSelectedChairId}
			showChairSelector={showChairSelector}
			isLoadError={isInitialLoadError}
		/>
	) : null;

	const stockMap = useMemo(() => {
		const map: Record<string, number> = {};
		for (const it of items) {
			const qty = parseStrictFiniteNumber(it.stockQuantity);
			if (qty !== null) {
				map[it.id] = qty;
			}
		}
		return map;
	}, [items]);

	const extModalProps = useMemo(
		() => ({
			isInboundWaybillOpen,
			onCloseInboundWaybill: () => setIsInboundWaybillOpen(false),
			isAcceptanceWaybillsOpen: isInboundWaybillOpen,
			onCloseAcceptanceWaybills: () => setIsInboundWaybillOpen(false),
			isInboundInvoiceModalOpen: isInboundWaybillOpen,
			onCloseInboundInvoiceModal: () => setIsInboundWaybillOpen(false),
			isBatchWriteoffOpen,
			onCloseBatchWriteoff: () => setIsBatchWriteoffOpen(false),
			isClinicalWriteoffOpen: isBatchWriteoffOpen,
			onCloseClinicalWriteoff: () => setIsBatchWriteoffOpen(false),
			isProcedureDeductionOpen: false,
			onCloseProcedureDeduction: () => setIsBatchWriteoffOpen(false),
			isWarehouseManagerOpen: false,
			onCloseWarehouseManager: () => setIsBatchWriteoffOpen(false),
			isInventoryAuditOpen,
			onCloseInventoryAudit: () => setIsInventoryAuditOpen(false),
			onOpenInventoryAudit: () => setIsInventoryAuditOpen(true),
			onApplyInventoryAudit: handleApplyInventoryAudit,
			isMdlpDisposalOpen: isMdlpScanningOpen,
			onCloseMdlpDisposal: () => setIsMdlpScanningOpen(false),
			isMdlpScanningOpen,
			onCloseMdlpScanning: () => setIsMdlpScanningOpen(false),
			onOpenMdlpScanning: () => setIsMdlpScanningOpen(true),
			isDeductingMaterials: false,
			setIsDeductingMaterials: () => {},
		}),
		[
			isInboundWaybillOpen,
			isBatchWriteoffOpen,
			isInventoryAuditOpen,
			handleApplyInventoryAudit,
			isMdlpScanningOpen,
		],
	);

	if (isMobile && activeSubTab === "inventory") {
		if (isLoading && !loadError && items.length === 0) {
			return (
				<div
					className="p-4 space-y-3 h-full bg-[var(--paper)]"
					role="status"
					aria-live="polite"
					aria-label="Загружаем остатки склада"
					data-testid="mobile-inventory-loading-skeleton"
				>
					<div className="flex items-center gap-2 text-sm font-medium text-[var(--ink-muted)]">
						<Loader2 className="w-4 h-4 shrink-0 animate-spin text-[var(--primary-text)]" aria-hidden="true" />
						<span>Загружаем остатки склада</span>
					</div>
					<div className="space-y-2.5">
						<DenteSkeleton variant="row" />
						<DenteSkeleton variant="row" />
						<DenteSkeleton variant="row" />
						<DenteSkeleton variant="row" />
					</div>
				</div>
			);
		}
		return (
			<InventoryViewMobileLayout
				items={showLocationScope ? mobileLocationScopedItems : items}
				organizationId={organizationId}
				loadError={loadError}
				onRetry={() => void fetchItems()}
				locationScopeHeader={locationScopeBarElement}
				locationScopedEmptyState={
					showScopedEmptyState ? (
						<InventoryScopedEmptyState
							locationScope={locationScope}
							totalClinicItems={filteredItems.length}
							onResetScope={resetLocationScope}
						/>
					) : undefined
				}
				searchQuery={searchQuery}
				setSearchQuery={setSearchQuery}
				selectedCategory={selectedCategory}
				setSelectedCategory={setSelectedCategory}
				openEditModal={openEditModal}
				openAddModal={openAddModal}
				setIsInboundInvoiceModalOpen={setIsInboundWaybillOpen}
				setIsAcceptanceWaybillsOpen={setIsInboundWaybillOpen}
				handleQuickWriteoffCarpules={handleQuickWriteoffCarpules}
				isWritingOffCarpules={isWritingOffCarpules}
				fetchItems={fetchItems}
				getHeaders={getHeaders}
				showModal={showModal}
				setShowModal={setShowModal}
				editingItem={editingItem}
				formData={formData}
				setFormData={setFormData}
				handleSaveItem={handleSaveItem}
				isSavingItem={isSavingItem}
				confirmDialog={confirmDialog}
				setConfirmDialog={setConfirmDialog}
				externalModalsProps={extModalProps}
				auditInitialDoc={auditInitialDoc}
				isShiftDeductionOpen={isBatchWriteoffOpen}
				setIsShiftDeductionOpen={setIsBatchWriteoffOpen}
				onOpenShiftDeduction={() => setIsBatchWriteoffOpen(true)}
				onOpenSupply={isSoloDoctor ? undefined : handleOpenSupply}
				onOpenStorno={createMobileStornoOpener({
					itemsCount: items.length,
					openPicker: () => setIsStornoPickerOpen(true),
				})}
				isStornoPickerOpen={isStornoPickerOpen}
				setIsStornoPickerOpen={setIsStornoPickerOpen}
				adjustingItem={adjustingItem}
				setAdjustingItem={setAdjustingItem}
				adjustType={adjustType}
				setAdjustType={setAdjustType}
				adjustAmount={adjustAmount}
				setAdjustAmount={setAdjustAmount}
				adjustReason={adjustReason}
				setAdjustReason={setAdjustReason}
				adjustError={adjustError}
				handleAdjustStock={handleAdjustStock}
				isAdjustingStock={isAdjustingStock}
			/>
		);
	}

	const MOBILE_SUBTAB_OPTIONS = getMobileInventorySubtabOptions(isSoloDoctor);

	const handleSelectSubTab = (val: string): InventorySubTab => parseInventorySubTab(val) ?? "inventory";

	return (
		<div className="w-full h-full flex flex-col overflow-hidden bg-[var(--paper)] text-[var(--ink)] max-w-full overflow-x-clip">
			{isMobile ? (
				<div
					className="px-3 py-2 bg-[var(--paper)] border-b border-[var(--line)] flex items-center justify-between gap-2 shrink-0 w-full max-w-full overflow-x-clip"
					data-testid="mobile-inventory-subtab-header"
				>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => setActiveSubTab("inventory")}
						leftIcon={<ArrowLeft className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
						className="min-h-[44px] shrink-0 px-2"
						data-testid="mobile-inventory-back-to-stock-btn"
					>
						Склад
					</DenteButton>
					<div className="flex-1 min-w-0 max-w-[230px]">
						<DenteSelect
							ariaLabel="Раздел склада"
							value={activeSubTab}
							onChange={(val) => setActiveSubTab(handleSelectSubTab(val))}
							options={[...MOBILE_SUBTAB_OPTIONS]}
							testId="mobile-inventory-subtab-select"
						/>
					</div>
				</div>
			) : (
				<InventoryTopToolbar
					activeSubTab={activeSubTab}
					setActiveSubTab={setActiveSubTab}
					stockViewMode={stockViewMode}
					setStockViewMode={setStockViewMode}
					itemsCount={items.length}
					rulesCount={rulesList.length}
					totalItems={totalItems}
					lowStockCount={lowStockCount}
					totalValue={totalValue}
					searchQuery={searchQuery}
					setSearchQuery={setSearchQuery}
					isWritingOffCarpules={isWritingOffCarpules}
					handleQuickWriteoffCarpules={(options?: unknown) => {
						type CarpuleOptions = NonNullable<Parameters<typeof handleQuickWriteoffCarpules>[0]>;
						const isCarpuleOptions = (val: unknown): val is CarpuleOptions =>
							Boolean(val && typeof val === "object");
						return isCarpuleOptions(options)
							? handleQuickWriteoffCarpules(options)
							: handleQuickWriteoffCarpules();
					}}
					isOpsMenuOpen={isOpsMenuOpen}
					setIsOpsMenuOpen={setIsOpsMenuOpen}
					setIsAcceptanceWaybillsOpen={() => setIsInboundWaybillOpen(true)}
					setIsWarehouseManagerOpen={() => setIsBatchWriteoffOpen(true)}
					setIsMdlpScanningOpen={() => setIsMdlpScanningOpen(true)}
					setIsClinicalWriteoffOpen={() => setIsBatchWriteoffOpen(true)}
					setIsProcedureDeductionOpen={() => setIsBatchWriteoffOpen(true)}
					setIsInventoryAuditOpen={setIsInventoryAuditOpen}
					setIsMdlpDisposalOpen={() => setIsMdlpScanningOpen(true)}
					onOpenShiftDeductionModal={() => setIsBatchWriteoffOpen(true)}
					onOpenSterilizationCycleModal={() => setIsSterilizationCycleOpen(true)}
					onOpenProtocolDeduction={() => setIsBatchWriteoffOpen(true)}
					handleQuickWriteoffStandardKit={handleQuickWriteoffStandardKit}
					handleQuickWriteoffAnestheticCarpule={handleQuickWriteoffAnestheticCarpule}
					handleQuickWriteoffSterilizationKit={handleQuickWriteoffSterilizationKit}
					handleQuickWriteoffVisitBundle={handleQuickWriteoffVisitBundle}
					handleQuickWriteoffShiftBundle={handleQuickWriteoffShiftBundle}
					setIsInboundInvoiceModalOpen={() => setIsInboundWaybillOpen(true)}
					openAddModal={openAddModal}
					selectedCategory={selectedCategory}
					onSelectCategory={(catId) => {
						const matched = INVENTORY_CATEGORIES.find((cat) => cat.id === catId);
						if (matched) setSelectedCategory(matched.id);
					}}
					categoryOptions={INVENTORY_CATEGORIES}
				/>
			)}

			{activeSubTab === "inventory" && locationScopeBarElement}

			<div className="p-2 flex-1 flex flex-col min-h-0 overflow-hidden w-full">
				{showScopedEmptyState ? (
					<InventoryScopedEmptyState
						locationScope={locationScope}
						totalClinicItems={filteredItems.length}
						onResetScope={resetLocationScope}
					/>
				) : (
					<InventoryViewContentRouter
					activeSubTab={activeSubTab}
					stockViewMode={stockViewMode}
					organizationId={organizationId}
					items={items}
					rulesList={rulesList}
					isLoading={isLoading}
					loadError={loadError}
					searchQuery={searchQuery}
					categoryFilteredItems={categoryFilteredItems}
					inventorySlice={inventorySlice}
					setDisplayLimit={setDisplayLimit}
					fetchItems={fetchItems}
					getHeaders={getHeaders}
					handleApplyInventoryAudit={handleApplyInventoryAudit}
					openEditModal={openEditModal}
					openAddModal={openAddModal}
					setAdjustingItem={setAdjustingItem}
					setAdjustType={setAdjustType}
					setAdjustAmount={setAdjustAmount}
					handleDeleteItem={handleDeleteItem}
					setIsAcceptanceWaybillsOpen={() => setIsInboundWaybillOpen(true)}
					setIsWarehouseManagerOpen={() => setIsBatchWriteoffOpen(true)}
					setIsInventoryAuditOpen={setIsInventoryAuditOpen}
					setIsClinicalWriteoffOpen={() => setIsBatchWriteoffOpen(true)}
					handleQuickWriteoffCarpules={handleQuickWriteoffCarpules}
					onOpenBatchTracking={() => setStockViewMode("fefo")}
					onOpenStock={() => setActiveSubTab("inventory")}
					isSoloDoctor={isSoloDoctor}
				/>
				)}
			</div>

			<InventoryViewModalsContainer
				organizationId={organizationId}
				items={items}
				showModal={showModal}
				setShowModal={setShowModal}
				editingItem={editingItem}
				formData={formData}
				setFormData={setFormData}
				handleSaveItem={handleSaveItem}
				isSavingItem={isSavingItem}
				adjustingItem={adjustingItem}
				setAdjustingItem={setAdjustingItem}
				adjustType={adjustType}
				setAdjustType={setAdjustType}
				adjustAmount={adjustAmount}
				setAdjustAmount={setAdjustAmount}
				adjustReason={adjustReason}
				setAdjustReason={setAdjustReason}
				adjustError={adjustError}
				handleAdjustStock={handleAdjustStock}
				isAdjustingStock={isAdjustingStock}
				confirmDialog={confirmDialog}
				setConfirmDialog={setConfirmDialog}
				auditInitialDoc={auditInitialDoc}
				externalModalsProps={extModalProps}
				isShiftDeductionOpen={isBatchWriteoffOpen}
				setIsShiftDeductionOpen={setIsBatchWriteoffOpen}
				isConsumablesDeductionOpen={false}
				setIsConsumablesDeductionOpen={() => {}}
				stockMap={stockMap}
				fetchItems={fetchItems}
				getHeaders={getHeaders}
				handleQuickWriteoffCarpules={handleQuickWriteoffCarpules}
				isInboundWaybillOpen={isInboundWaybillOpen}
				setIsInboundWaybillOpen={setIsInboundWaybillOpen}
				isBatchWriteoffOpen={isBatchWriteoffOpen}
				setIsBatchWriteoffOpen={setIsBatchWriteoffOpen}
				onOpenSupply={handleOpenSupply}
			/>

			{isSterilizationCycleOpen && (
				<Suspense fallback={<DenteModalLoadingFallback />}>
					<SterilizationBatchCycleModal
						isOpen={isSterilizationCycleOpen}
						onClose={() => setIsSterilizationCycleOpen(false)}
						onCycleCompleted={() => fetchItems()}
					/>
				</Suspense>
			)}
		</div>
	);
};

export const InventoryView = React.memo(InventoryViewInner);
export const WarehouseView = InventoryView;
export default InventoryView;
