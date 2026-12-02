import React from "react";
import { Package, Plus } from "lucide-react";
import type { StageServicesTableProps } from "../splitCatalog/splitCatalogTypes";
import { StageServicesTableHeader } from "./StageServicesTableHeader";
import { StageServicesTableRow } from "./StageServicesTableRow";
import { StageServicesTableFooter } from "./StageServicesTableFooter";
import { DenteButton } from "../../ui/DenteButton";

export { type StageServicesTableProps } from "../splitCatalog/splitCatalogTypes";

export const StageServicesTable: React.FC<StageServicesTableProps> = ({
	stage,
	doctors,
	onUpdateItemQuantity,
	onRemoveItem,
	onAssignDoctorToItem,
	onAddItemToStage,
	onStartStage,
	onPayStage,
	className = "",
}) => {
	return (
		<div className={`stage-services-table-wrap ${className}`.trim()} data-testid={`stage-services-table-${stage.stageNumber}`}>
			<StageServicesTableHeader />

			{stage.items.length === 0 ? (
				<div className="stage-table-empty" data-testid="stage-table-empty">
					<Package size={24} className="stage-empty-icon" />
					<div className="stage-empty-title">В этом этапе пока нет назначенных услуг</div>
					<div className="stage-empty-desc">
						Выберите услугу из каталога слева для добавления в смету или примените клинический пакет
					</div>
					{onAddItemToStage && (
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={() => onAddItemToStage(stage)}
							className="stage-empty-add-btn"
							data-testid="stage-empty-add-btn"
							leftIcon={<Plus className="w-3.5 h-3.5" />}
						>
							Открыть каталог услуг...
						</DenteButton>
					)}
				</div>
			) : (
				<div className="stage-table-body divide-y divide-[var(--line,#e2e8f0)]">
					{stage.items.map((item) => (
						<StageServicesTableRow
							key={item.id}
							item={item}
							doctors={doctors}
							onUpdateItemQuantity={onUpdateItemQuantity}
							onRemoveItem={onRemoveItem}
							onAssignDoctorToItem={onAssignDoctorToItem}
						/>
					))}
				</div>
			)}

			<StageServicesTableFooter
				stage={stage}
				onAddItemToStage={onAddItemToStage}
				onStartStage={onStartStage}
				onPayStage={onPayStage}
			/>
		</div>
	);
};

export default StageServicesTable;
