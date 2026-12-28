import React from "react";
import { DenteButton, DenteInput, DenteStatusBanner } from "../ui/index.js";
import type { InventoryItem } from "./useInventoryLogic.js";
import type { InventoryStockAdjustMode } from "./InventoryStockAdjustTypeToggle.js";

export interface InventoryStockAdjustFormProps {
	readonly adjustingItem: InventoryItem;
	readonly adjustType: InventoryStockAdjustMode;
	readonly adjustAmount: string;
	readonly setAdjustAmount: (amount: string) => void;
	readonly onAdjustSubmit: (e: React.FormEvent) => void;
	readonly isAdjusting: boolean;
	readonly adjustHasAmount: boolean;
	readonly adjustResultQuantity: number;
	readonly adjustExceedsStock: boolean;
	readonly adjustError?: string | null | undefined;
	readonly adjustReason?: string | undefined;
	readonly setAdjustReason?: ((reason: string) => void) | undefined;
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
	adjustError = null,
	adjustReason = "",
	setAdjustReason,
}) => {
	return (
		<form onSubmit={onAdjustSubmit} className="flex flex-col gap-3">
			<DenteInput
				id="inv-adjust-amount"
				type="number"
				min="0.001"
				step="any"
				required
				label={`Количество (${adjustingItem.unit || "шт."})`}
				value={adjustAmount}
				onChange={(e) => setAdjustAmount(e.target.value)}
				className="text-center font-bold font-sans tabular-nums"
			/>

			{adjustType === "storno" && setAdjustReason && (
				<DenteInput
					id="inv-adjust-storno-reason"
					type="text"
					label="Причина возврата (необязательно)"
					placeholder="Например: ошибочное списание на приёме"
					value={adjustReason}
					onChange={(e) => setAdjustReason(e.target.value)}
					data-testid="input-storno-reason"
				/>
			)}

			{adjustHasAmount && !adjustError && (
				<p className="text-xs text-center text-[var(--ink-muted)]">
					Будет:{" "}
					<strong
						className={`font-sans tabular-nums ${
							adjustExceedsStock ? "text-[var(--danger)]" : "text-[var(--ink)]"
						}`}
					>
						{adjustResultQuantity} {adjustingItem.unit || "шт."}
						{adjustExceedsStock ? " (дефицит)" : ""}
					</strong>
				</p>
			)}

			{adjustError && (
				<div role="alert" data-testid="adjust-stock-error-banner">
					<DenteStatusBanner
						tone="warning"
						message={adjustError}
						detail="Остаток на складе не изменён."
					/>
				</div>
			)}

			{adjustExceedsStock && !adjustError && (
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
				variant={adjustType === "out" ? "destructive" : "primary"}
				size="md"
				fullWidth
				loading={isAdjusting}
				data-testid="btn-submit-inventory-adjust"
			>
				{adjustType === "in"
					? "Оприходовать"
					: adjustType === "storno"
						? "Вернуть на склад"
						: adjustExceedsStock
							? "Списать (с дефицитом)"
							: "Списать"}
			</DenteButton>
		</form>
	);
};

export default InventoryStockAdjustForm;
