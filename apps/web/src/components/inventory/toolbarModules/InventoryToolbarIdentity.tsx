import { ArrowLeftRight, ClipboardCheck, Clock, FileText, Package, ShoppingCart, Truck } from "lucide-react";
import React from "react";
import { useActiveBranchContext } from "../../../features/network-hq/useNetworkHqApi.js";
import { DenteSegmented, type DenteSegmentedOption } from "../../ui/index.js";
import type { InventorySubTab } from "../useInventoryRules.js";

export interface InventoryToolbarIdentityProps {
	readonly activeSubTab: InventorySubTab;
	readonly setActiveSubTab: (tab: InventorySubTab) => void;
	readonly stockViewMode: "standard" | "fefo";
	readonly setStockViewMode: (mode: "standard" | "fefo") => void;
	readonly itemsCount: number;
	readonly rulesCount: number;
}

type InventorySegmentKey = "items" | "fefo" | "waybills" | "audit" | "rules" | "supply" | "transfers";

export const InventoryToolbarIdentity: React.FC<InventoryToolbarIdentityProps> = ({
	activeSubTab, setActiveSubTab, stockViewMode, setStockViewMode, itemsCount, rulesCount,
}) => {
	const { isSoloDoctor, isMultiBranch } = useActiveBranchContext();
	// Вкладка «Перемещения» относится только к межфилиальным трансферам сети HQ.
	// Локальный разрез «Главный склад | У кресел | Весь запас» доступен в InventoryLocationScopeBar для любой клиники с >= 1 креслом.
	const showTransfersTab = !isSoloDoctor && isMultiBranch;

	const currentSegment: InventorySegmentKey =
		activeSubTab === "waybills"
			? "waybills"
			: activeSubTab === "audit"
				? "audit"
				: activeSubTab === "rules"
					? "rules"
					: activeSubTab === "supply" && !isSoloDoctor
						? "supply"
						: activeSubTab === "transfers" && showTransfersTab
							? "transfers"
							: stockViewMode === "fefo"
								? "fefo"
								: "items";

	const options: readonly DenteSegmentedOption<InventorySegmentKey>[] = [
		{ value: "items", label: "Остатки", icon: <Package strokeWidth={1.75} />, count: itemsCount },
		{ value: "fefo", label: "Сроки годности", icon: <Clock strokeWidth={1.75} /> },
		{ value: "waybills", label: "Приходные накладные", icon: <Truck strokeWidth={1.75} /> },
		{ value: "audit", label: "Инвентаризация", icon: <ClipboardCheck strokeWidth={1.75} /> },
		{ value: "rules", label: "Списание по приёму", icon: <FileText strokeWidth={1.75} />, count: rulesCount },
		...(!isSoloDoctor
			? [
					{
						value: "supply" as const,
						label: "Закупки",
						icon: <ShoppingCart strokeWidth={1.75} />,
						testId: "inventory-tab-supply",
					},
				]
			: []),
		...(showTransfersTab
			? [
					{
						value: "transfers" as const,
						label: "Перемещения",
						icon: <ArrowLeftRight strokeWidth={1.75} />,
						testId: "inventory-tab-network-transfers",
					},
				]
			: []),
	];

	const handleChange = (val: InventorySegmentKey) => {
		if (val === "items") {
			setActiveSubTab("inventory");
			setStockViewMode("standard");
		} else if (val === "fefo") {
			setActiveSubTab("inventory");
			setStockViewMode("fefo");
		} else {
			setActiveSubTab(val);
		}
	};

	return (
		<div className="flex items-center gap-2 sm:gap-2.5 flex-nowrap shrink-0 min-w-0 max-w-full">
			<div className="flex items-center gap-1.5 font-bold text-xs sm:text-sm text-[var(--ink)] shrink-0">
				<Package className="w-4 h-4 text-[var(--primary-text)] shrink-0" strokeWidth={1.75} />
				<span>Склад</span>
			</div>

			<DenteSegmented
				options={options}
				value={currentSegment}
				onChange={handleChange}
				size="sm"
				ariaLabel="Разделы склада"
			/>
		</div>
	);
};

export default InventoryToolbarIdentity;
