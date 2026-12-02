import React from "react";
import { DenteButton, DenteInput, DenteStatusBanner } from "../ui/index.js";
import type { InventoryItem } from "./useInventoryLogic.js";

export interface InventoryStockAdjustFormProps {
	readonly adjustingItem: InventoryItem;
	readonly adjustType: "in" | "out";
	readonly adjustAmount: string;
	readonly setAdjustAmount: (amount: string) => void;
	readonly onAdjustSubmit: (e: React.FormEvent) => void;
	readonly isAdjusting: boolean;
	readonly adjustHasAmount: boolean;
	readonly adjustResultQuantity: number;
	readonly adjustExceedsStock: boolean;
}

export const InventoryStockAdjustForm: React.FC<InventoryStockAdjustFormProps> = ({
	adjustingItem,
	adjustType,
	adjustAmount,
	setAdjustAmount,
	onAdjustSubmit,
	isAdjusting,
	adjustHasAmount,
	adjustResultQuantity,
	adjustExceedsStock,
}) => {
	return (
		<form onSubmit={onAdjustSubmit} className="flex flex-col gap-3">
			<DenteInput
				id="inv-adjust-amount"
				type="number"
				min="1"
				required
				label={`Количество (${adjustingItem.unit || "шт."})`}
				value={adjustAmount}
				onChange={(e) => setAdjustAmount(e.target.value)}
				className="text-center font-bold font-mono tabular-nums"
			/>

			{adjustHasAmount && (
				<p className="text-xs text-center text-[var(--ink-muted)]">
					Будет:{" "}
					<strong
						className={`font-mono tabular-nums ${
							adjustExceedsStock ? "text-[var(--danger)]" : "text-[var(--ink)]"
						}`}
					>
						{adjustResultQuantity} {adjustingItem.unit || "шт."}
						{adjustExceedsStock ? " (дефицит)" : ""}
					</strong>
				</p>
			)}

			{adjustExceedsStock && (
				<div data-testid="adjust-stock-overdraft-warning">
					<DenteStatusBanner
						tone="warning"
						message="Списание с дефицитом"
						detail="Задержка оприходования накладной поставщика не блокирует оказание помощи."
					/>
				</div>
			)}

			<DenteButton
				type="submit"
				variant={adjustType === "in" ? "primary" : "destructive"}
				size="md"
				fullWidth
				loading={isAdjusting}
			>
				{adjustType === "in"
					? "Оприходовать"
					: adjustExceedsStock
						? "Списать (с дефицитом)"
						: "Списать"}
			</DenteButton>
		</form>
	);
};

export default InventoryStockAdjustForm;
