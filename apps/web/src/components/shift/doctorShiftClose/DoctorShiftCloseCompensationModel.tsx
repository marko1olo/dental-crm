import React from "react";
import { Calculator } from "lucide-react";
import { money } from "../../../AppHelpers";
import { DenteSegmented } from "../../ui";
import type { DoctorShiftStats } from "../controlBarModules/shiftControlBarTypes";
import type { DoctorShiftCompensationModel as CompensationModelType } from "./doctorShiftCloseTypes";
import { DoctorShiftCompensationInputs } from "./DoctorShiftCompensationInputs";

export interface DoctorShiftCloseCompensationModelProps {
	readonly shiftStats: DoctorShiftStats;
	readonly compensationModel: CompensationModelType;
	readonly onSetCompensationModel: (model: CompensationModelType) => void;
	readonly commissionPct: number | null;
	readonly onSetCommissionPct: (pct: number | null) => void;
	readonly commissionRateConfigured?: boolean | undefined;
	readonly labDeductionsRub: number;
	readonly onSetLabDeductionsRub: (rub: number) => void;
	readonly fixedRentRub: number;
	readonly onSetFixedRentRub: (rub: number) => void;
	readonly baseSalaryRub: number;
	readonly onSetBaseSalaryRub: (rub: number) => void;
	readonly calculatedPayoutRub: number;
}

export const DoctorShiftCloseCompensationModel: React.FC<DoctorShiftCloseCompensationModelProps> = ({
	shiftStats,
	compensationModel,
	onSetCompensationModel,
	commissionPct,
	onSetCommissionPct,
	commissionRateConfigured,
	labDeductionsRub,
	onSetLabDeductionsRub,
	fixedRentRub,
	onSetFixedRentRub,
	baseSalaryRub,
	onSetBaseSalaryRub,
	calculatedPayoutRub,
}) => {
	const revenueRub = shiftStats.totalRevenueRub;
	const netBaseAfterLab = Math.max(0, revenueRub - labDeductionsRub);
	const isRateConfigured = commissionRateConfigured ?? commissionPct !== null;

	return (
		<div className="border border-[var(--line)] rounded-xl p-3.5 sm:p-4 bg-[var(--paper-soft)] space-y-3">
			<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
				<span className="text-xs font-semibold text-[var(--ink)] flex items-center gap-1.5">
					<Calculator className="w-3.5 h-3.5 text-[var(--primary-text)]" /> Модель расчёта заработка
				</span>
				<DenteSegmented<CompensationModelType>
					size="sm"
					value={compensationModel}
					onChange={onSetCompensationModel}
					ariaLabel="Модель начисления смены"
					options={[
						{
							value: "piece_rate",
							label: "Сдельщина (% от услуг)",
							testId: "shift-model-piece-rate",
						},
						{
							value: "chair_rental",
							label: "Аренда кресла (фикс)",
							testId: "shift-model-chair-rental",
						},
						{
							value: "salary_plus_bonus",
							label: "Оклад + %",
							testId: "shift-model-salary-bonus",
						},
					]}
				/>
			</div>

			<DoctorShiftCompensationInputs
				compensationModel={compensationModel}
				commissionPct={commissionPct}
				onSetCommissionPct={onSetCommissionPct}
				labDeductionsRub={labDeductionsRub}
				onSetLabDeductionsRub={onSetLabDeductionsRub}
				fixedRentRub={fixedRentRub}
				onSetFixedRentRub={onSetFixedRentRub}
				baseSalaryRub={baseSalaryRub}
				onSetBaseSalaryRub={onSetBaseSalaryRub}
			/>

			<div className="pt-2 border-t border-[var(--line)]">
				<div className="flex items-center justify-between mb-1">
					<span className="text-xs font-semibold text-[var(--ink)]">
						Начисленный заработок врача за смену
					</span>
					<span className="text-xs font-semibold px-2 py-0.5 rounded-md bg-[var(--paper)] text-[var(--primary-text)] border border-[var(--line)]">
						{compensationModel === "chair_rental"
							? "Аренда кресла (Соло)"
							: compensationModel === "salary_plus_bonus"
								? isRateConfigured
									? `Оклад ${money(baseSalaryRub)} + ${commissionPct}%`
									: `Оклад ${money(baseSalaryRub)} · ставка не задана`
								: isRateConfigured
									? `Ставка ${commissionPct}%`
									: "Ставка не задана"}
					</span>
				</div>
				<div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-1">
					<span className="text-xs text-[var(--muted)]">
						{compensationModel === "chair_rental"
							? `Чистая выручка ${money(revenueRub)} - аренда ${money(fixedRentRub)} - ЗТЛ ${money(labDeductionsRub)}`
							: !isRateConfigured && compensationModel === "piece_rate"
								? "Укажите ставку врача, чтобы рассчитать начисление"
								: labDeductionsRub > 0
									? `Сдельная база за вычетом ЗТЛ: ${money(netBaseAfterLab)}`
									: "Чистая сдельная база (без ЗТЛ и материалов)"}
					</span>
					<span className="dente-money font-sans tabular-nums text-right text-xl sm:text-2xl font-extrabold text-[var(--ink)]" data-testid="shift-close-calculated-payout">
						{money(calculatedPayoutRub)}
					</span>
				</div>
			</div>
		</div>
	);
};
