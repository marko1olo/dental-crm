import { FileText, Layers, Truck } from "lucide-react";
import type React from "react";
import { DenteButton } from "../ui/index.js";

export interface WarehouseStockAlertsActionsProps {
	readonly onOpenWaybills?: (() => void) | undefined;
	readonly onOpenBatchTracking?: (() => void) | undefined;
	readonly onOpenInventoryAudit?: (() => void) | undefined;
}

export const WarehouseStockAlertsActions: React.FC<
	WarehouseStockAlertsActionsProps
> = ({ onOpenWaybills, onOpenBatchTracking, onOpenInventoryAudit }) => (
	<div className="flex items-center gap-1.5 flex-wrap sm:flex-nowrap shrink-0">
		{onOpenWaybills && (
			<DenteButton
				variant="secondary"
				size="sm"
				leftIcon={<Truck strokeWidth={1.75} />}
				onClick={onOpenWaybills}
				data-testid="alert-action-open-waybills"
				title="Оприходовать накладную поставщика и закрыть дефицит"
			>
				Приход накладной
			</DenteButton>
		)}
		{onOpenBatchTracking && (
			<DenteButton
				variant="secondary"
				size="sm"
				leftIcon={<Layers strokeWidth={1.75} />}
				onClick={onOpenBatchTracking}
				data-testid="alert-action-open-batches"
				title="Партионный учёт и контроль сроков годности FEFO"
			>
				Партии FEFO
			</DenteButton>
		)}
		{onOpenInventoryAudit && (
			<DenteButton
				variant="secondary"
				size="sm"
				leftIcon={<FileText strokeWidth={1.75} />}
				onClick={onOpenInventoryAudit}
				data-testid="alert-action-open-audit"
				title="Провести инвентаризацию и сверку остатков"
			>
				Инвентаризация
			</DenteButton>
		)}
	</div>
);
