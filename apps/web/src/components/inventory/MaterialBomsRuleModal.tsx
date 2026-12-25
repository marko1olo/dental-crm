/**
 * MaterialBomsRuleModal.tsx — Модальное окно создания и редактирования нормы списания BOM.
 * (Мандаты 8b <= 120 строк, 8d 0 эмодзи, 8e Doctor Autonomy, Max Modal Depth = 1).
 */

import { type ClinicalMarketMaterialItem } from "@dental/shared";
import React, { useState } from "react";
import { showToast } from "../GlobalToast";
import { ResponsiveModalSurface } from "../ui/index.js";
import { MaterialBomsQuickCatalogContent } from "./MaterialBomsQuickCatalogModal.js";
import { MaterialBomsRuleForm } from "./bomModules/MaterialBomsRuleForm.js";
import type { MaterialBomWarehouseItem } from "./bomModules/materialBomTypes.js";

export interface ProcedureRuleModalState {
	isOpen: boolean;
	ruleId?: string | undefined;
	serviceId: string;
	inventoryItemId: string;
	quantityToDeduct: string;
}

export interface MaterialBomsRuleModalProps {
	readonly modalState: ProcedureRuleModalState | null;
	readonly availableServices: readonly { id: string; code?: string | null; title: string }[];
	readonly warehouseItems: readonly MaterialBomWarehouseItem[];
	readonly isSaving: boolean;
	readonly onClose: () => void;
	readonly onSave: (e: React.FormEvent) => void;
	readonly onChangeModalState: (next: ProcedureRuleModalState) => void;
}

export function MaterialBomsRuleModal({
	modalState,
	availableServices,
	warehouseItems,
	isSaving,
	onClose,
	onSave,
	onChangeModalState,
}: MaterialBomsRuleModalProps) {
	const [isCatalogOpen, setIsCatalogOpen] = useState(false);

	if (!modalState?.isOpen) return null;

	const handleSelectFromMarketCatalog = (material: ClinicalMarketMaterialItem) => {
		const query = material.nameRu.toLowerCase();
		const brand = material.brandName.toLowerCase();
		const matchedItem = warehouseItems.find((it) => {
			const n = it.name.toLowerCase();
			return n.includes(brand) || n.includes(material.id.toLowerCase()) || query.includes(n);
		});

		onChangeModalState({
			...modalState,
			inventoryItemId: matchedItem ? matchedItem.id : modalState.inventoryItemId,
			quantityToDeduct: "1",
		});

		if (matchedItem) {
			showToast(`Выбран материал: ${matchedItem.name} (1 ${material.defaultUnit})`, "success");
		} else {
			showToast(`Установлена норма: 1 ${material.defaultUnit} (${material.nameRu})`, "info");
		}
		setIsCatalogOpen(false);
	};

	const handleCloseModal = () => {
		setIsCatalogOpen(false);
		onClose();
	};

	return (
		<ResponsiveModalSurface
			open={modalState.isOpen}
			onClose={handleCloseModal}
			title={
				isCatalogOpen
					? "Каталог клинических материалов"
					: modalState.ruleId
						? "Изменить норму списания"
						: "Привязать материал к услуге"
			}
			size={isCatalogOpen ? "lg" : "md"}
			testId="material-boms-rule-modal"
		>
			{isCatalogOpen ? (
				<MaterialBomsQuickCatalogContent
					onClose={() => setIsCatalogOpen(false)}
					onBack={() => setIsCatalogOpen(false)}
					onSelectMaterial={handleSelectFromMarketCatalog}
				/>
			) : (
				<MaterialBomsRuleForm
					modalState={modalState}
					availableServices={availableServices}
					warehouseItems={warehouseItems}
					isSaving={isSaving}
					onSave={onSave}
					onClose={handleCloseModal}
					onChangeModalState={onChangeModalState}
					onOpenCatalog={() => setIsCatalogOpen(true)}
				/>
			)}
		</ResponsiveModalSurface>
	);
}

export default MaterialBomsRuleModal;
