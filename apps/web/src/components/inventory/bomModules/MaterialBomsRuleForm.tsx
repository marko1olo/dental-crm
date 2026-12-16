import { Sparkles } from "lucide-react";
import React, { useState } from "react";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui/index.js";
import type { ProcedureRuleModalState } from "../MaterialBomsRuleModal.js";
import type { InventoryItem } from "../useInventoryLogic.js";
import { MaterialBomsFormSelects } from "./MaterialBomsFormSelects.js";
import { MaterialBomsQuantityGroup } from "./MaterialBomsQuantityGroup.js";

export interface MaterialBomsRuleFormProps {
	readonly modalState: ProcedureRuleModalState;
	readonly availableServices: readonly { id: string; code?: string | null; title: string }[];
	readonly warehouseItems: readonly InventoryItem[];
	readonly isSaving: boolean;
	readonly onSave: (e: React.FormEvent) => void;
	readonly onClose: () => void;
	readonly onChangeModalState: (next: ProcedureRuleModalState) => void;
	readonly onOpenCatalog: () => void;
}

export const MaterialBomsRuleForm: React.FC<MaterialBomsRuleFormProps> = ({
	modalState,
	availableServices,
	warehouseItems,
	isSaving,
	onSave,
	onClose,
	onChangeModalState,
	onOpenCatalog,
}) => {
	const [showRequiredErrors, setShowRequiredErrors] = useState(false);

	const handleSubmit = (e: React.FormEvent) => {
		const missingService = !modalState.serviceId;
		const missingItem = !modalState.inventoryItemId;
		if (missingService || missingItem) {
			e.preventDefault();
			setShowRequiredErrors(true);
			showToast(
				missingService && missingItem
					? "Выберите услугу прейскуранта и складской материал"
					: missingService
						? "Выберите услугу из прейскуранта"
						: "Выберите складской материал на складе",
				"error",
			);
			if (typeof document !== "undefined" && typeof document.querySelector === "function") {
				const focusTestId = missingService ? "material-bom-service-select" : "material-bom-item-select";
				const focusTarget = document.querySelector(`[data-testid="${focusTestId}"]`);
				if (focusTarget instanceof HTMLElement) {
					focusTarget.focus({ preventScroll: true });
				}
			}
			return;
		}
		onSave(e);
	};

	return (
		<form onSubmit={handleSubmit}>
			<div className="material-boms-modal-body">
				<div className="mb-3">
					<DenteButton
						variant="secondary"
						size="md"
						fullWidth
						leftIcon={<Sparkles strokeWidth={1.75} />}
						onClick={onOpenCatalog}
					>
						Каталог типовых материалов (имплантация, эндодонтия, реставрация)
					</DenteButton>
				</div>

				<MaterialBomsFormSelects
					modalState={modalState}
					availableServices={availableServices}
					warehouseItems={warehouseItems}
					onChangeModalState={onChangeModalState}
					serviceError={showRequiredErrors && !modalState.serviceId ? "Выберите услугу из прейскуранта" : undefined}
					inventoryItemError={showRequiredErrors && !modalState.inventoryItemId ? "Выберите материал на складе" : undefined}
				/>

				<MaterialBomsQuantityGroup
					modalState={modalState}
					onChangeModalState={onChangeModalState}
				/>
			</div>

			<div className="material-boms-modal-footer flex items-center justify-end gap-2">
				<DenteButton variant="secondary" size="md" onClick={onClose}>
					Отмена
				</DenteButton>
				<DenteButton
					type="submit"
					variant="primary"
					size="md"
					loading={isSaving}
				>
					{isSaving ? "Сохраняем..." : "Сохранить норму"}
				</DenteButton>
			</div>
		</form>
	);
};

export default MaterialBomsRuleForm;
