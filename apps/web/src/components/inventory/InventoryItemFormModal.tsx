/**
 * apps/web/src/components/inventory/InventoryItemFormModal.tsx
 *
 * Каноническая карточка материала склада и редактирования номенклатуры.
 * Построена на ResponsiveModalSurface, DenteButton, DenteInput, DenteStatusBanner.
 */

import React from "react";
import { Check } from "lucide-react";
import {
	DenteButton,
	DenteInput,
	DenteStatusBanner,
	ResponsiveModalSurface,
} from "../ui/index.js";
import type { InventoryItem } from "./useInventoryLogic.js";

export interface InventoryItemFormData {
	name: string;
	threshold: string;
	unitCostRub: string;
	lotNumber: string;
	expirationDate: string;
	sku: string;
	barcode: string;
}

export interface InventoryItemFormModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly editingItem: InventoryItem | null;
	readonly formData: InventoryItemFormData;
	readonly setFormData: React.Dispatch<React.SetStateAction<InventoryItemFormData>> | ((data: InventoryItemFormData) => void);
	readonly onSubmit: (e: React.FormEvent) => void;
	readonly isSaving: boolean;
}

export const InventoryItemFormModal: React.FC<InventoryItemFormModalProps> = ({
	isOpen,
	onClose,
	editingItem,
	formData,
	setFormData,
	onSubmit,
	isSaving,
}) => {
	const isNegativeOverdraft = Boolean(editingItem && Number(editingItem.stockQuantity ?? 0) < 0);
	const formId = "inv-item-form";

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title={editingItem ? "Карточка материала" : "Новый материал"}
			subtitle="Номенклатурный справочник склада"
			size="sm"
			testId="inventory-item-form-modal"
			footer={
				<div className="flex items-center justify-end gap-2.5 w-full">
					<DenteButton variant="secondary" size="md" onClick={onClose}>
						Отмена
					</DenteButton>
					<DenteButton
						type="submit"
						form={formId}
						variant="primary"
						size="md"
						loading={isSaving}
						leftIcon={<Check strokeWidth={1.75} />}
						data-testid="btn-save-inventory-item"
					>
						{isSaving ? "Сохранение..." : "Сохранить"}
					</DenteButton>
				</div>
			}
		>
			<DenteStatusBanner
				visible={isNegativeOverdraft}
				tone="warning"
				message={
					editingItem
						? `Текущий дефицит: ${editingItem.stockQuantity} ед. (мягкий овердрафт приёма)`
						: null
				}
				detail="Списание разрешено"
			/>

			<form id={formId} onSubmit={onSubmit} className="flex flex-col gap-3">
				<DenteInput
					id="inv-item-name"
					label="Наименование материала *"
					required
					value={formData.name}
					onChange={(e) => setFormData({ ...formData, name: e.target.value })}
					placeholder="Септанест, Filtek Ultimate, Нитриловые перчатки..."
					data-testid="inv-item-name-input"
				/>

				<div className="grid grid-cols-2 gap-3">
					<DenteInput
						id="inv-item-threshold"
						label="Мин. остаток (порог)"
						type="number"
						min="0"
						required
						value={formData.threshold}
						onChange={(e) => setFormData({ ...formData, threshold: e.target.value })}
						placeholder="5"
						data-testid="inv-item-threshold-input"
					/>
					<DenteInput
						id="inv-item-price"
						label="Цена за ед. (₽)"
						type="text"
						inputMode="decimal"
						value={formData.unitCostRub}
						onChange={(e) => setFormData({ ...formData, unitCostRub: e.target.value })}
						placeholder="1200"
						data-testid="inv-item-price-input"
					/>
				</div>

				<div className="grid grid-cols-2 gap-3">
					<DenteInput
						id="inv-item-lot"
						label="Партия (Lot)"
						type="text"
						value={formData.lotNumber}
						onChange={(e) => setFormData({ ...formData, lotNumber: e.target.value })}
						className="font-mono"
						placeholder="LOT-2026-X"
						data-testid="inv-item-lot-input"
					/>
					<DenteInput
						id="inv-item-exp"
						label="Срок годности (FEFO)"
						type="date"
						value={formData.expirationDate}
						onChange={(e) => setFormData({ ...formData, expirationDate: e.target.value })}
						className="font-mono"
						data-testid="inv-item-exp-input"
					/>
				</div>
			</form>
		</ResponsiveModalSurface>
	);
};

export default InventoryItemFormModal;
