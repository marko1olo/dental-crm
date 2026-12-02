import React, { useMemo } from "react";
import { ResponsiveModalSurface } from "../ui/index.js";
import type { InventoryItem } from "./useInventoryLogic.js";
import { InventoryStockAdjustForm } from "./InventoryStockAdjustForm.js";
import { InventoryStockAdjustTypeToggle } from "./InventoryStockAdjustTypeToggle.js";

export interface InventoryStockAdjustModalProps {
	readonly adjustingItem: InventoryItem | null;
	readonly onClose: () => void;
	readonly adjustType: "in" | "out";
	readonly setAdjustType: (type: "in" | "out") => void;
	readonly adjustAmount: string;
	readonly setAdjustAmount: (amount: string) => void;
	readonly onAdjustSubmit: (e: React.FormEvent) => void;
	readonly isAdjusting: boolean;
}

/**
 * Модальное окно ручной корректировки остатков (приход / списание / мягкий овердрафт)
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
}) => {
	const {
		adjustHasAmount,
		adjustResultQuantity,
		adjustExceedsStock,
	} = useMemo(() => {
		if (!adjustingItem) {
			return { adjustHasAmount: false, adjustResultQuantity: 0, adjustExceedsStock: false };
		}
		const parsed = Number.parseInt(adjustAmount, 10);
		const hasAmt = Number.isFinite(parsed) && parsed > 0;
		const delta = (adjustType === "in" ? 1 : -1) * (hasAmt ? parsed : 0);
		const resultQty = adjustingItem.stockQuantity + delta;
		return {
			adjustHasAmount: hasAmt,
			adjustResultQuantity: resultQty,
			adjustExceedsStock: Boolean(adjustType === "out" && resultQty < 0),
		};
	}, [adjustAmount, adjustType, adjustingItem]);

	if (!adjustingItem) return null;

	return (
		<ResponsiveModalSurface
			open={Boolean(adjustingItem)}
			onClose={onClose}
			title={adjustType === "in" ? "Приход на склад" : "Списание со склада"}
			subtitle={adjustingItem.name}
			size="sm"
			testId="inventory-stock-adjust-modal"
		>
			<div className="space-y-4">
				<p className="text-xs text-[var(--ink-muted)]">
					Текущий остаток:{" "}
					<strong className="text-[var(--ink)] font-mono tabular-nums">
						{adjustingItem.stockQuantity} {adjustingItem.unit || "шт."}
					</strong>
				</p>

				<InventoryStockAdjustTypeToggle adjustType={adjustType} setAdjustType={setAdjustType} />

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
				/>
			</div>
		</ResponsiveModalSurface>
	);
};

export default InventoryStockAdjustModal;
