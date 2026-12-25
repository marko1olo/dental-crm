import React, { useRef, useState } from "react";
import {
	StrictNumericDraftInput,
	parseStrictPercentDraft,
} from "../../settings/StrictNumericDraftInput";
import { DenteInput } from "../../ui";
import type { DoctorShiftCompensationModel } from "./doctorShiftCloseTypes";

export interface DoctorShiftCompensationInputsProps {
	readonly compensationModel: DoctorShiftCompensationModel;
	readonly commissionPct: number | null;
	readonly onSetCommissionPct: (pct: number | null) => void;
	readonly labDeductionsRub: number;
	readonly onSetLabDeductionsRub: (rub: number) => void;
	readonly fixedRentRub: number;
	readonly onSetFixedRentRub: (rub: number) => void;
	readonly baseSalaryRub: number;
	readonly onSetBaseSalaryRub: (rub: number) => void;
}

const PERCENT_ERROR_TEXT = "Укажите процент от 0 до 100, например 25 или 12,5.";

const PercentRow: React.FC<{
	label: string;
	value: number | null;
	onChange: (v: number | null) => void;
	ariaLabel: string;
}> = ({ label, value, onChange, ariaLabel }) => {
	const initialStr = value !== null && Number.isFinite(value) ? String(value) : "";
	const [rawInput, setRawInput] = useState<string>(initialStr);
	const [lastSyncedProp, setLastSyncedProp] = useState<number | null>(value);
	const [validationError, setValidationError] = useState<string | null>(null);
	const lastCommittedRef = useRef<number | null>(value);

	if (!Object.is(value, lastSyncedProp)) {
		setLastSyncedProp(value);
		if (!Object.is(value, lastCommittedRef.current)) {
			lastCommittedRef.current = value;
			setRawInput(value !== null && Number.isFinite(value) ? String(value) : "");
			setValidationError(null);
		}
	}

	const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const nextRaw = e.target.value;
		setRawInput(nextRaw);
		const parsed = parseStrictPercentDraft(nextRaw);
		if (parsed.kind === "empty") {
			setValidationError(null);
			lastCommittedRef.current = null;
			onChange(null);
			return;
		}
		if (parsed.kind === "valid") {
			setValidationError(null);
			lastCommittedRef.current = parsed.percent;
			onChange(parsed.percent);
			return;
		}
		setValidationError(PERCENT_ERROR_TEXT);
	};

	return (
		<div className="p-2.5 rounded-lg bg-[var(--paper,#ffffff)] border border-[var(--line,#e2e8f0)] flex items-center justify-between gap-2">
			<span className="text-[var(--muted,#64748b)]">{label}</span>
			<div className="flex items-center gap-1">
				<DenteInput
					type="text"
					inputMode="decimal"
					value={rawInput}
					placeholder="Не задана"
					onChange={handleChange}
					error={validationError ?? undefined}
					containerClassName="w-24 shrink-0"
					className="text-right font-bold"
					aria-label={ariaLabel}
				/>
				<span className="text-[var(--muted,#64748b)]">%</span>
			</div>
		</div>
	);
};

const Row: React.FC<{ label: string; value: number; onChange: (v: number) => void; unit: "₽"; width?: string; ariaLabel: string }> = ({
	label, value, onChange, unit, width = "w-20", ariaLabel,
}) => (
	<div className="p-2.5 rounded-lg bg-[var(--paper,#ffffff)] border border-[var(--line,#e2e8f0)] flex items-center justify-between gap-2">
		<span className="text-[var(--muted,#64748b)]">{label}</span>
		<div className="flex items-center gap-1">
			<StrictNumericDraftInput
				mode="rubles"
				value={value}
				onValidChange={onChange}
				containerClassName={`${width} shrink-0`}
				className="text-right font-bold"
				aria-label={ariaLabel}
			/>
			<span className="text-[var(--muted,#64748b)]">{unit}</span>
		</div>
	</div>
);

export const DoctorShiftCompensationInputs: React.FC<DoctorShiftCompensationInputsProps> = ({
	compensationModel,
	commissionPct,
	onSetCommissionPct,
	labDeductionsRub,
	onSetLabDeductionsRub,
	fixedRentRub,
	onSetFixedRentRub,
	baseSalaryRub,
	onSetBaseSalaryRub,
}) => (
	<div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs pt-1">
		{compensationModel === "piece_rate" && (
			<>
				<Row label="Вычет лаборатории ЗТЛ:" value={labDeductionsRub} onChange={onSetLabDeductionsRub} unit="₽" ariaLabel="Вычет ЗТЛ" />
				<PercentRow label="Сдельная ставка врача:" value={commissionPct} onChange={onSetCommissionPct} ariaLabel="Процентная ставка" />
			</>
		)}
		{compensationModel === "chair_rental" && (
			<>
				<Row label="Стоимость аренды смены:" value={fixedRentRub} onChange={onSetFixedRentRub} unit="₽" ariaLabel="Фиксированная аренда смены" />
				<Row label="Вычет ЗТЛ / материалов:" value={labDeductionsRub} onChange={onSetLabDeductionsRub} unit="₽" ariaLabel="Вычет ЗТЛ и материалов" />
			</>
		)}
		{compensationModel === "salary_plus_bonus" && (
			<>
				<Row label="Оклад за выход:" value={baseSalaryRub} onChange={onSetBaseSalaryRub} unit="₽" ariaLabel="Базовый оклад за выход" />
				<PercentRow label="Бонус от услуг:" value={commissionPct} onChange={onSetCommissionPct} ariaLabel="Процент бонуса" />
			</>
		)}
	</div>
);
