/**
 * PrescriptionCustomDrugForm.tsx — Add Custom Formulated Drug
 * Allows prescribing medications outside the default dental catalog.
 */

import React from "react";
import { DenteButton } from "../ui/DenteButton";
import { DenteInput } from "../ui/DenteInput";

export interface PrescriptionCustomDrugFormProps {
	readonly isAddingCustom: boolean;
	readonly customTradeName: string;
	readonly onCustomTradeNameChange: (val: string) => void;
	readonly customLatinRp: string;
	readonly onCustomLatinRpChange: (val: string) => void;
	readonly customDispense: string;
	readonly onCustomDispenseChange: (val: string) => void;
	readonly customSigna: string;
	readonly onCustomSignaChange: (val: string) => void;
	readonly onAddCustomDrug: () => void;
}

export const PrescriptionCustomDrugForm: React.FC<
	PrescriptionCustomDrugFormProps
> = ({
	isAddingCustom,
	customTradeName,
	onCustomTradeNameChange,
	customLatinRp,
	onCustomLatinRpChange,
	customDispense,
	onCustomDispenseChange,
	customSigna,
	onCustomSignaChange,
	onAddCustomDrug,
}) => {
	if (!isAddingCustom) return null;

	return (
		<div className="p-3 rounded-xl border border-[var(--primary)] bg-[var(--primary-soft)] flex flex-col gap-2">
			<div className="text-xs font-bold text-[var(--ink)]">
				Добавление нестандартного препарата:
			</div>
			<DenteInput
				type="text"
				placeholder="Торговое название (напр. Нимесил)..."
				value={customTradeName}
				onChange={(e) => onCustomTradeNameChange(e.target.value)}
				className="bg-[var(--paper)] text-xs"
			/>
			<DenteInput
				type="text"
				placeholder="Латинская пропись (Rp.: Nimesulidi 100 mg)..."
				value={customLatinRp}
				onChange={(e) => onCustomLatinRpChange(e.target.value)}
				className="bg-[var(--paper)] text-xs"
			/>
			<div className="flex gap-2">
				<div className="w-1/2">
					<DenteInput
						type="text"
						placeholder="Отпуск (D.t.d. N 10)..."
						value={customDispense}
						onChange={(e) => onCustomDispenseChange(e.target.value)}
						className="bg-[var(--paper)] text-xs"
					/>
				</div>
				<div className="w-1/2">
					<DenteInput
						type="text"
						placeholder="Сигнатура (S. Внутрь по 1 пак. 2 р/д)..."
						value={customSigna}
						onChange={(e) => onCustomSignaChange(e.target.value)}
						className="bg-[var(--paper)] text-xs"
					/>
				</div>
			</div>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={onAddCustomDrug}
				className="secondary-button self-end"
			>
				Добавить в рецепт
			</DenteButton>
		</div>
	);
};
