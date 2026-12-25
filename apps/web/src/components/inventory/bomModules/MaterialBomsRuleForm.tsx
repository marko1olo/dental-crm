import { Sparkles } from "lucide-react";
import React, { useState } from "react";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui/index.js";
import type { ProcedureRuleModalState } from "../MaterialBomsRuleModal.js";
import type { MaterialBomWarehouseItem } from "./materialBomTypes.js";
import { MaterialBomsFormSelects } from "./MaterialBomsFormSelects.js";
import { MaterialBomsQuantityGroup } from "./MaterialBomsQuantityGroup.js";

export interface MaterialBomsRuleFormProps {
	readonly modalState: ProcedureRuleModalState;
	readonly availableServices: readonly { id: string; code?: string | null; title: string }[];
	readonly warehouseItems: readonly MaterialBomWarehouseItem[];
	readonly isSaving: boolean;
	readonly onSave: (e: React.FormEvent) => void;
	readonly onClose: () => void;
	readonly onChangeModalState: (next: ProcedureRuleModalState) => void;
	readonly onOpenCatalog: () => void;
	readonly initialShowRequiredErrors?: boolean | undefined;
}

export interface SubmitMaterialBomsRuleParams {
	readonly modalState: Pick<ProcedureRuleModalState, "serviceId" | "inventoryItemId">;
	readonly preventDefault: () => void;
	readonly setShowRequiredErrors: (next: boolean) => void;
	readonly onSave: () => void;
	readonly focusTarget?: ((testId: string) => void) | undefined;
}

export function submitMaterialBomsRuleSelection({
	modalState,
	preventDefault,
	setShowRequiredErrors,
	onSave,
	focusTarget,
}: SubmitMaterialBomsRuleParams): boolean {
	const missingService = !modalState.serviceId;
	const missingItem = !modalState.inventoryItemId;
	if (missingService || missingItem) {
		preventDefault();
		setShowRequiredErrors(true);
		showToast(
			missingService && missingItem
				? "Выберите услугу прейскуранта и складской материал"
				: missingService
					? "Выберите услугу из прейскуранта"
					: "Выберите складской материал на складе",
			"error",
		);
		const focusTestId = missingService ? "material-bom-service-select" : "material-bom-item-select";
		if (focusTarget) {
			focusTarget(focusTestId);
		} else if (typeof document !== "undefined" && typeof document.querySelector === "function") {
			const el = document.querySelector(`[data-testid="${focusTestId}"]`);
			if (el instanceof HTMLElement) {
				el.focus({ preventScroll: true });
			}
		}
		return false;
	}
	onSave();
	return true;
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
	initialShowRequiredErrors = false,
}) => {
	const [showRequiredErrors, setShowRequiredErrors] = useState(initialShowRequiredErrors);

	const handleSubmit = (e: React.FormEvent) => {
		submitMaterialBomsRuleSelection({
			modalState,
			preventDefault: () => e.preventDefault(),
			setShowRequiredErrors,
			onSave: () => onSave(e),
		});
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
