import React, { useMemo } from "react";
import { parseStrictFiniteNumber } from "../../utils/strictNumberParsing.js";
import { DenteSelect, ResponsiveModalSurface } from "../ui/index.js";
import type { InventoryItem } from "./useInventoryLogic.js";
import { InventoryStockAdjustForm } from "./InventoryStockAdjustForm.js";
import {
	InventoryStockAdjustTypeToggle,
	type InventoryStockAdjustMode,
} from "./InventoryStockAdjustTypeToggle.js";

export interface InventoryStockAdjustModalProps {
	readonly adjustingItem: InventoryItem | null;
	readonly onClose: () => void;
	readonly adjustType: InventoryStockAdjustMode;
	readonly setAdjustType: (type: InventoryStockAdjustMode) => void;
	readonly adjustAmount: string;
	readonly setAdjustAmount: (amount: string) => void;
	readonly onAdjustSubmit: (e: React.FormEvent) => void;
	readonly isAdjusting: boolean;
	readonly adjustError?: string | null | undefined;
	readonly adjustReason?: string | undefined;
	readonly setAdjustReason?: ((reason: string) => void) | undefined;
	readonly availableItems?: readonly InventoryItem[] | undefined;
	readonly onSelectItem?: ((item: InventoryItem) => void) | undefined;
}

/**
 * Модальное окно ручной корректировки остатков (приход / списание / сторно)
 * (Мандаты 8b, 8d, 8e, 8n).
 */
export const InventoryStockAdjustModal: React.FC<InventoryStockAdjustModalProps> = ({
	adjustingItem,
	onClose,
	adjustType,
	setAdjustType,
	adjustAmount,
	setAdjustAmount,
	onAdjustSubmit,
	isAdjusting,
	adjustError = null,
	adjustReason = "",
	setAdjustReason,
	availableItems,
	onSelectItem,
}) => {
	const {
		adjustHasAmount,
		adjustResultQuantity,
		adjustExceedsStock,
	} = useMemo(() => {
		if (!adjustingItem) {
			return { adjustHasAmount: false, adjustResultQuantity: 0, adjustExceedsStock: false };
		}
		const parsed = parseStrictFiniteNumber(adjustAmount);
		const hasAmt = parsed !== null && parsed > 0;
		const sign = adjustType === "out" ? -1 : 1;
		const delta = sign * (hasAmt ? parsed : 0);
		const resultQty = Number((adjustingItem.stockQuantity + delta).toFixed(4));
		return {
			adjustHasAmount: hasAmt,
			adjustResultQuantity: resultQty,
			adjustExceedsStock: Boolean(adjustType === "out" && resultQty < 0),
		};
	}, [adjustAmount, adjustType, adjustingItem]);

	if (!adjustingItem) return null;

	const modalTitle =
		adjustType === "in"
			? "Приход на склад"
			: adjustType === "storno"
				? "Сторно списания"
				: "Списание со склада";

	const showItemPicker = Boolean(availableItems && availableItems.length > 1 && onSelectItem);

	return (
		<ResponsiveModalSurface
			open={Boolean(adjustingItem)}
			onClose={onClose}
			title={modalTitle}
			subtitle={showItemPicker ? undefined : adjustingItem.name}
			size="sm"
			testId="inventory-stock-adjust-modal"
		>
			<div className="flex flex-col gap-3.5">
				{showItemPicker && availableItems && onSelectItem && (
					<DenteSelect
						id="inv-adjust-item-picker"
						label="Материал со склада"
						value={adjustingItem.id}
						searchable
						searchPlaceholder="Поиск по названию"
						options={availableItems.map((it) => ({
							value: it.id,
							label: it.name,
							description: `Остаток: ${it.stockQuantity} ${it.unit || "шт."}`,
						}))}
						onChange={(nextId) => {
							const matched = availableItems.find((it) => it.id === nextId);
							if (matched) onSelectItem(matched);
						}}
						testId="select-inventory-adjust-item"
					/>
				)}

				<p className="text-xs text-[var(--ink-muted)]">
					Текущий остаток:{" "}
					<strong className="text-[var(--ink)] font-sans tabular-nums">
						{adjustingItem.stockQuantity} {adjustingItem.unit || "шт."}
					</strong>
				</p>

				<InventoryStockAdjustTypeToggle adjustType={adjustType} setAdjustType={setAdjustType} />

				{adjustType === "storno" && (
					<p className="text-xs text-[var(--ink-muted)] leading-snug pt-0.5 pb-0.5">
						Вернём выбранное количество на склад — операция отменит ошибочное списание.
					</p>
				)}

				<InventoryStockAdjustForm
					adjustingItem={adjustingItem}
					adjustType={adjustType}
					adjustAmount={adjustAmount}
					setAdjustAmount={setAdjustAmount}
					onAdjustSubmit={onAdjustSubmit}
					isAdjusting={isAdjusting}
					adjustHasAmount={adjustHasAmount}
					adjustResultQuantity={adjustResultQuantity}
					adjustExceedsStock={adjustExceedsStock}
					adjustError={adjustError}
					adjustReason={adjustReason}
					setAdjustReason={setAdjustReason}
				/>
			</div>
		</ResponsiveModalSurface>
	);
};

export default InventoryStockAdjustModal;
