/**
 * apps/web/src/components/billing/installments/InstallmentsPresetCreatorSubView.tsx
 *
 * New 0% installment plan creation panel for PatientInstallmentsModal.
 */

import React from "react";
import { Check, Plus } from "lucide-react";
import {
	basisPointsFromPercent,
	kopecksSub,
	percentageOfKopecks,
	rublesToKopecks,
	splitKopecks,
	toExactKopecks,
} from "@dental/shared";
import { DenteButton, DenteMoney, DenteSelect } from "../../ui";
import { TREATMENT_INSTALLMENT_PRESETS, type TreatmentPresetType } from "../installmentsEngine.js";

interface InstallmentsPresetCreatorSubViewProps {
	readonly selectedPreset: TreatmentPresetType;
	readonly setSelectedPreset: (p: TreatmentPresetType) => void;
	readonly newTotalRubles: number;
	readonly setNewTotalRubles: (r: number) => void;
	readonly newDownPaymentPercent: number;
	readonly setNewDownPaymentPercent: (p: number) => void;
	readonly newMonthsCount: number;
	readonly setNewMonthsCount: (m: number) => void;
	readonly onCancel: () => void;
	readonly onCreatePlan: () => void;
}

function isTreatmentPresetType(val: string): val is TreatmentPresetType {
	return val in TREATMENT_INSTALLMENT_PRESETS;
}

const PRESET_OPTIONS = [
	{ value: "aligners", label: "Элайнеры Spark (360 000 ₽)" },
	{ value: "all_on_4", label: "All-on-4 Straumann (450 000 ₽)" },
	{ value: "braces", label: "Брекеты Damon Q (240 000 ₽)" },
	{ value: "total_rehab", label: "Тотальный цирконий (600 000 ₽)" },
] as const;

const DOWN_PAYMENT_OPTIONS = [
	{ value: "20", label: "20%" },
	{ value: "30", label: "30% (Стандарт)" },
	{ value: "40", label: "40%" },
	{ value: "50", label: "50% (Половина)" },
] as const;

const MONTHS_OPTIONS = [
	{ value: "3", label: "3 месяца" },
	{ value: "6", label: "6 месяцев" },
	{ value: "10", label: "10 месяцев" },
	{ value: "12", label: "12 месяцев (1 год)" },
	{ value: "18", label: "18 месяцев" },
	{ value: "24", label: "24 месяца (2 года)" },
] as const;

export const InstallmentsPresetCreatorSubView: React.FC<InstallmentsPresetCreatorSubViewProps> = ({
	selectedPreset,
	setSelectedPreset,
	newTotalRubles,
	setNewTotalRubles,
	newDownPaymentPercent,
	setNewDownPaymentPercent,
	newMonthsCount,
	setNewMonthsCount,
	onCancel,
	onCreatePlan,
}) => {
	const safeTotalRubles = Number.isFinite(newTotalRubles) ? Math.max(0, newTotalRubles) : 0;
	const safeDownPaymentPercent = Number.isFinite(newDownPaymentPercent)
		? Math.max(0, Math.min(100, newDownPaymentPercent))
		: 0;
	const totalKopecks = rublesToKopecks(safeTotalRubles);
	const downPaymentKopecks = percentageOfKopecks(totalKopecks, basisPointsFromPercent(safeDownPaymentPercent));
	const remainingKopecks = kopecksSub(totalKopecks, downPaymentKopecks);
	const [monthlyKopecks] = newMonthsCount > 0 ? splitKopecks(remainingKopecks, newMonthsCount) : [toExactKopecks(0)];

	return (
		<div className="p-4 bg-[var(--paper-soft)] border-b border-[var(--line)]" data-testid="section-create-preset">
			<div className="flex items-center justify-between mb-3">
				<span className="font-bold text-xs tracking-normal text-[var(--ink)] flex items-center gap-1.5">
					<Plus className="w-3.5 h-3.5 text-[var(--primary)]" />
					<span>Оформление нового договора рассрочки (0%)</span>
				</span>
				<DenteButton variant="ghost" size="sm" onClick={onCancel} clinicalAutonomy>
					Отмена
				</DenteButton>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-4 gap-3 mb-3">
				<DenteSelect
					label="Тип лечения"
					value={selectedPreset}
					onChange={(val) => {
						if (isTreatmentPresetType(val)) {
							setSelectedPreset(val);
							const cfg = TREATMENT_INSTALLMENT_PRESETS[val];
							setNewTotalRubles(cfg.totalRubles);
							setNewDownPaymentPercent(cfg.downPaymentPercent);
							setNewMonthsCount(cfg.months);
						}
					}}
					options={[...PRESET_OPTIONS]}
				/>

				<div className="flex flex-col gap-1.5">
					<label className="text-xs font-medium leading-4 text-[var(--ink-2)]">Сумма договора (₽)</label>
					<input
						type="number"
						value={newTotalRubles}
						onChange={(e) => setNewTotalRubles(Number(e.target.value))}
						className="w-full h-9 px-3 text-xs font-mono font-bold rounded-lg border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] outline-none"
					/>
				</div>

				<DenteSelect
					label="1-й взнос (%)"
					value={String(newDownPaymentPercent)}
					onChange={(val) => setNewDownPaymentPercent(Number(val))}
					options={[...DOWN_PAYMENT_OPTIONS]}
				/>

				<DenteSelect
					label="Срок рассрочки (мес)"
					value={String(newMonthsCount)}
					onChange={(val) => setNewMonthsCount(Number(val))}
					options={[...MONTHS_OPTIONS]}
				/>
			</div>

			<div className="flex items-center justify-between flex-wrap gap-2 pt-2">
				<span className="text-xs text-[var(--ink-muted)] inline-flex items-center gap-1">
					Ежемесячный платеж составит:{" "}
					<strong className="text-[var(--ink)] inline-flex items-center">
						<DenteMoney kopecks={monthlyKopecks} size="xs" />
						<span>/мес</span>
					</strong>
				</span>
				<DenteButton
					variant="primary"
					size="sm"
					onClick={onCreatePlan}
					clinicalAutonomy
					data-testid="btn-confirm-create-plan"
					leftIcon={<Check className="w-3.5 h-3.5" />}
				>
					Сформировать график платежей
				</DenteButton>
			</div>
		</div>
	);
};
