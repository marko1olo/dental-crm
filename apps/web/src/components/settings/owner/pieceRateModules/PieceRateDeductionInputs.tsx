/**
 * PieceRateDeductionInputs.tsx
 *
 * Ввод удержаний по ЗТЛ, материалам и гарантированного оклада за смены.
 * Модуль декомпозирован согласно Мандату 8b (строго <= 120 строк).
 */

import React from "react";
import { StrictNumericDraftInput } from "../../StrictNumericDraftInput";

export interface PieceRateDeductionInputsProps {
	readonly labCostRub: number;
	readonly setLabCostRub: (val: number) => void;
	readonly labDeductionPct: number;
	readonly setLabDeductionPct: (val: number) => void;

	readonly materialCostRub: number;
	readonly setMaterialCostRub: (val: number) => void;
	readonly materialDeductionPct: number;
	readonly setMaterialDeductionPct: (val: number) => void;

	readonly baseSalaryRub: number;
	readonly setBaseSalaryRub: (val: number) => void;
}

export const PieceRateDeductionInputs: React.FC<PieceRateDeductionInputsProps> = ({
	labCostRub,
	setLabCostRub,
	labDeductionPct,
	setLabDeductionPct,
	materialCostRub,
	setMaterialCostRub,
	materialDeductionPct,
	setMaterialDeductionPct,
	baseSalaryRub,
	setBaseSalaryRub,
}) => {
	return (
		<div className="p-3.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-3">
			<span className="text-xs font-bold text-[var(--ink)] block">
				Расходы и удержания с врача:
			</span>

			{/* Лаборатория ЗТЛ */}
			<div className="grid grid-cols-12 gap-2 items-start">
				<span className="col-span-4 text-xs font-medium text-[var(--ink)] pt-2">Заказ-наряды ЗТЛ:</span>
				<div className="col-span-5">
					<StrictNumericDraftInput
						mode="rubles"
						value={labCostRub}
						onValidChange={setLabCostRub}
						rightSlot={<span className="text-[10px] text-[var(--muted)]">₽</span>}
						aria-label="Заказ-наряды ЗТЛ"
					/>
				</div>
				<div className="col-span-3">
					<StrictNumericDraftInput
						mode="percent"
						value={labDeductionPct}
						onValidChange={setLabDeductionPct}
						rightSlot={<span className="text-[10px] text-[var(--muted)]">%</span>}
						aria-label="Вычет ЗТЛ %"
					/>
				</div>
			</div>

			{/* Материалы */}
			<div className="grid grid-cols-12 gap-2 items-start">
				<span className="col-span-4 text-xs font-medium text-[var(--ink)] pt-2">Расходные материалы:</span>
				<div className="col-span-5">
					<StrictNumericDraftInput
						mode="rubles"
						value={materialCostRub}
						onValidChange={setMaterialCostRub}
						rightSlot={<span className="text-[10px] text-[var(--muted)]">₽</span>}
						aria-label="Расходные материалы"
					/>
				</div>
				<div className="col-span-3">
					<StrictNumericDraftInput
						mode="percent"
						value={materialDeductionPct}
						onValidChange={setMaterialDeductionPct}
						rightSlot={<span className="text-[10px] text-[var(--muted)]">%</span>}
						aria-label="Вычет материалов %"
					/>
				</div>
			</div>

			{/* Гарантированный оклад */}
			<div className="grid grid-cols-12 gap-2 items-start pt-1 border-t border-[var(--line)]">
				<span className="col-span-4 text-xs font-medium text-[var(--ink)] pt-2">Гарант за смены (оклад):</span>
				<div className="col-span-8">
					<StrictNumericDraftInput
						mode="rubles"
						value={baseSalaryRub}
						onValidChange={setBaseSalaryRub}
						placeholder="0 ₽"
						rightSlot={<span className="text-[10px] text-[var(--muted)]">₽</span>}
						aria-label="Гарант за смены (оклад)"
					/>
				</div>
			</div>
		</div>
	);
};
