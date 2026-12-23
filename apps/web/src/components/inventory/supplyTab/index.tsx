import React from "react";
import { useWarehouseSupplyData } from "./useWarehouseSupplyData.js";
import { WarehouseSupplyTabView } from "./WarehouseSupplyTabView.js";

export * from "./supplyViewModel.js";
export {
	useWarehouseSupplyData,
	type UseWarehouseSupplyDataResult,
} from "./useWarehouseSupplyData.js";
export {
	SupplyForecastSection,
	SupplyOrdersSection,
	SupplySuppliersSection,
} from "./SupplySectionViews.js";
export {
	WarehouseSupplyTabView,
	type WarehouseSupplyTabViewProps,
} from "./WarehouseSupplyTabView.js";

export interface WarehouseSupplyTabProps {
	readonly organizationId: string;
	readonly isSoloDoctor?: boolean | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly onOpenWaybills?: (() => void) | undefined;
	readonly onOpenStock?: (() => void) | undefined;
}

export const WarehouseSupplyTab: React.FC<WarehouseSupplyTabProps> = ({
	organizationId,
	isSoloDoctor,
	clinicTimezone,
	onOpenWaybills,
	onOpenStock,
}) => {
	const {
		bundle,
		onlyDeficit,
		isRefreshing,
		isGeneratingOrders,
		refresh,
		toggleOnlyDeficit,
		generateSuggestedOrders,
		createSupplier,
		updateSupplier,
		upsertSkuMapping,
	} = useWarehouseSupplyData(organizationId);

	return (
		<WarehouseSupplyTabView
			bundle={bundle}
			onlyDeficit={onlyDeficit}
			isRefreshing={isRefreshing}
			isGeneratingOrders={isGeneratingOrders}
			isSoloDoctor={isSoloDoctor}
			clinicTimezone={clinicTimezone}
			onRefresh={refresh}
			onToggleOnlyDeficit={toggleOnlyDeficit}
			onGenerateSuggestedOrders={generateSuggestedOrders}
			onCreateSupplier={createSupplier}
			onUpdateSupplier={updateSupplier}
			onUpsertSkuMapping={upsertSkuMapping}
			onOpenWaybills={onOpenWaybills}
			onOpenStock={onOpenStock}
		/>
	);
};

export default WarehouseSupplyTab;
