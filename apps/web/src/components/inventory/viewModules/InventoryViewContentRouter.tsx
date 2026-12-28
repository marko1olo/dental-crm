import React, { useMemo } from "react";
import { InventoryServiceUsagePanel } from "../../InventoryServiceUsagePanel.js";
import { WarehouseWaybillsTab } from "../WarehouseWaybillsTab.js";
import { WarehouseInventoryTab } from "../WarehouseInventoryTab.js";
import { WarehouseSupplyTab } from "../supplyTab/index.js";
import { NetworkStockTransfersTab } from "../../../features/network-hq/NetworkStockTransfersTab.js";
import { InventoryBatchFefoPanel } from "../../InventoryBatchFefoPanel.js";
import { WarehouseStockAlertsBar } from "../WarehouseStockAlertsBar.js";
import { InventoryStockTable, type WarehouseStockItem } from "../WarehouseStockTable.js";
import type { InventoryItem } from "../useInventoryLogic.js";
import type { InventoryStockAdjustMode } from "../InventoryStockAdjustTypeToggle.js";
import { inventoryItemFromServer } from "../inventoryDataMappers.js";
import type { WarehouseInventoryAuditDocument } from "../warehouseInventoryEngine.js";
import type { sliceDomList } from "../../../utils/domVirtualizationHelper.js";

export interface InventoryViewContentRouterProps {
	readonly activeSubTab: string;
	readonly stockViewMode: "standard" | "fefo";
	readonly organizationId: string;
	readonly items: readonly InventoryItem[];
	readonly rulesList: readonly unknown[];
	readonly isLoading: boolean;
	readonly loadError: string | null;
	readonly searchQuery: string;
	readonly categoryFilteredItems?: readonly InventoryItem[] | undefined;
	readonly inventorySlice: ReturnType<typeof sliceDomList<InventoryItem>>;
	readonly setDisplayLimit: React.Dispatch<React.SetStateAction<number>>;
	readonly fetchItems: () => Promise<void> | void;
	readonly getHeaders: (h?: Record<string, string>) => Record<string, string>;
	readonly handleApplyInventoryAudit: (doc: WarehouseInventoryAuditDocument) => Promise<void>;
	readonly openEditModal: (it: InventoryItem) => void;
	readonly openAddModal: () => void;
	readonly setAdjustingItem: (it: InventoryItem | null) => void;
	readonly setAdjustType: (t: InventoryStockAdjustMode) => void;
	readonly setAdjustAmount: (a: string) => void;
	readonly handleDeleteItem: (id: string, name: string) => void;
	readonly setIsAcceptanceWaybillsOpen: (b: boolean) => void;
	readonly setIsWarehouseManagerOpen: (b: boolean) => void;
	readonly setIsInventoryAuditOpen: (b: boolean) => void;
	readonly setIsClinicalWriteoffOpen: (b: boolean) => void;
	readonly handleQuickWriteoffCarpules: () => Promise<unknown> | void;
	readonly onOpenBatchTracking?: (() => void) | undefined;
	readonly onOpenStock?: (() => void) | undefined;
	readonly isSoloDoctor?: boolean | undefined;
}

export const InventoryViewContentRouter: React.FC<InventoryViewContentRouterProps> = (props) => {
	const {
		activeSubTab, stockViewMode, organizationId, items, rulesList, isLoading, loadError,
		searchQuery, categoryFilteredItems, inventorySlice, fetchItems, getHeaders, handleApplyInventoryAudit,
		openEditModal, openAddModal, setAdjustingItem, setAdjustType, setAdjustAmount,
		handleDeleteItem, setIsAcceptanceWaybillsOpen, setIsWarehouseManagerOpen,
		setIsInventoryAuditOpen, setIsClinicalWriteoffOpen, handleQuickWriteoffCarpules,
		onOpenBatchTracking,
	} = props;

	const itemsById = useMemo(
		() => new Map(items.map((it) => [it.id, it])),
		[items],
	);

	const toInventoryItem = (item: WarehouseStockItem | string | null | undefined): InventoryItem => {
		if (!item) {
			return inventoryItemFromServer({});
		}
		if (typeof item === "string") {
			const found = itemsById.get(item);
			return found ?? inventoryItemFromServer({ id: item, name: item });
		}
		const found = itemsById.get(item.id);
		if (found) {
			return found;
		}
		return inventoryItemFromServer(item);
	};

	if (activeSubTab === "rules") {
		return <InventoryServiceUsagePanel organizationId={organizationId} inventoryItems={items} rulesList={rulesList} onRulesUpdated={fetchItems} getHeaders={getHeaders} />;
	}
	if (activeSubTab === "waybills") {
		return <WarehouseWaybillsTab organizationId={organizationId} inventoryItems={items} onRefreshStock={fetchItems} />;
	}
	if (activeSubTab === "audit") {
		return <WarehouseInventoryTab organizationId={organizationId} items={items} onRefresh={fetchItems} onApplyAudit={handleApplyInventoryAudit} />;
	}
	if (activeSubTab === "transfers") {
		return <NetworkStockTransfersTab inventoryItems={items} onRefreshStock={fetchItems} />;
	}
	if (activeSubTab === "supply") {
		return (
			<WarehouseSupplyTab
				organizationId={organizationId}
				isSoloDoctor={props.isSoloDoctor}
				onOpenStock={props.onOpenStock}
				onOpenWaybills={() => setIsAcceptanceWaybillsOpen(true)}
			/>
		);
	}
	if (stockViewMode === "fefo") {
		return (
			<div className="flex flex-col gap-2 flex-1 min-h-0 overflow-hidden">
				<WarehouseStockAlertsBar
					items={items}
					onOpenWaybills={() => setIsAcceptanceWaybillsOpen(true)}
					onOpenInventoryAudit={() => setIsInventoryAuditOpen(true)}
				/>
				<InventoryBatchFefoPanel
					items={items} isLoading={isLoading} organizationId={organizationId}
					onDeductItem={(item, qty) => { setAdjustingItem(item); setAdjustType("out"); setAdjustAmount(String(qty)); }}
					onReceiveItem={(item, qty) => { setAdjustingItem(item); setAdjustType("in"); setAdjustAmount(String(qty)); }}
					onSelectItem={(item) => openEditModal(item)}
					onWriteOffExpired={(item) => {
						const n = item?.name?.toLowerCase() || "";
						if (n.includes("артикаин") || n.includes("ультракаин") || n.includes("карпул")) handleQuickWriteoffCarpules();
						else setIsClinicalWriteoffOpen(true);
					}}
				/>
			</div>
		);
	}
	return (
		<div className="flex flex-col gap-2 flex-1 min-h-0 overflow-hidden">
			<WarehouseStockAlertsBar
				items={items}
				onOpenWaybills={() => setIsAcceptanceWaybillsOpen(true)}
				onOpenBatchTracking={onOpenBatchTracking}
				onOpenInventoryAudit={() => setIsInventoryAuditOpen(true)}
			/>
			<InventoryStockTable
				items={categoryFilteredItems ?? inventorySlice.visibleItems} isLoading={isLoading} organizationId={organizationId}
				searchQuery={searchQuery} loadError={loadError}
				onSelectItem={(item) => openEditModal(toInventoryItem(item))} onEditItem={(item) => openEditModal(toInventoryItem(item))}
				onDeductItem={(item) => { setAdjustingItem(toInventoryItem(item)); setAdjustType("out"); setAdjustAmount(""); }}
				onReceiveItem={(item) => { setAdjustingItem(toInventoryItem(item)); setAdjustType("in"); setAdjustAmount(""); }}
				onDeleteItem={(item) => handleDeleteItem(typeof item === "string" ? item : (item?.id ?? ""), typeof item === "string" ? item : (item?.name ?? ""))} onOpenWaybills={() => setIsAcceptanceWaybillsOpen(true)}
				onOpenAddModal={openAddModal} onOpenWarehouseManager={() => setIsWarehouseManagerOpen(true)}
				onOpenInventoryAudit={() => setIsInventoryAuditOpen(true)} onRetry={fetchItems}
				hideInternalToolbar={true}
			/>
		</div>
	);
};

export default InventoryViewContentRouter;
