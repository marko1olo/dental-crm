import React from "react";
import type { ProcedureRuleModalState } from "../MaterialBomsRuleModal.js";
import type { MaterialBomWarehouseItem } from "./materialBomTypes.js";
import { DenteSelect } from "../../ui/index.js";

export interface MaterialBomsFormSelectsProps {
	readonly modalState: ProcedureRuleModalState;
	readonly availableServices: readonly { id: string; code?: string | null; title: string }[];
	readonly warehouseItems: readonly MaterialBomWarehouseItem[];
	readonly onChangeModalState: (next: ProcedureRuleModalState) => void;
	readonly serviceError?: string | undefined;
	readonly inventoryItemError?: string | undefined;
}

export const MaterialBomsFormSelects: React.FC<MaterialBomsFormSelectsProps> = ({
	modalState,
	availableServices,
	warehouseItems,
	onChangeModalState,
	serviceError,
	inventoryItemError,
}) => {
	return (
		<>
			<div className="material-boms-form-group">
				<label className="material-boms-form-label">Услуга прейскуранта *</label>
				<DenteSelect
					testId="material-bom-service-select"
					error={serviceError}
					options={availableServices.map((s) => ({
						value: s.id,
						label: `${s.code ? `[${s.code}] ` : ""}${s.title}`,
					}))}
					placeholder="Выберите услугу из прейскуранта"
					value={modalState.serviceId}
					onChange={(serviceId) =>
						onChangeModalState({ ...modalState, serviceId })
					}
				/>
			</div>

			<div className="material-boms-form-group">
				<label className="material-boms-form-label">Складской материал *</label>
				<DenteSelect
					testId="material-bom-item-select"
					error={inventoryItemError}
					options={warehouseItems.map((it) => ({
						value: it.id,
						label: `${it.name} (остаток: ${it.stockQuantity} ${it.unit || "шт."}, ${Number(it.unitCostRub || 0)} ₽)`,
					}))}
					placeholder="Выберите материал на складе"
					value={modalState.inventoryItemId}
					onChange={(inventoryItemId) =>
						onChangeModalState({
							...modalState,
							inventoryItemId,
						})
					}
				/>
			</div>
		</>
	);
};

export default MaterialBomsFormSelects;
