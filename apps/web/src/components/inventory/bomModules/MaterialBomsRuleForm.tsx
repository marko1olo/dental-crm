import { Sparkles } from "lucide-react";
import React from "react";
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
	return (
		<form onSubmit={onSave}>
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
