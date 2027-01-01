import React, { useRef, useState } from "react";
import type { WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { getCurrencyInputMeta } from "../../../i18n/formatDisplayMoney";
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
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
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
		<div className="p-2.5 rounded-lg bg-[var(--paper)] border border-[var(--line)] flex items-center justify-between gap-2">
			<span className="text-[var(--muted)]">{label}</span>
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
				<span className="text-[var(--muted)]">%</span>
			</div>
		</div>
	);
};

const Row: React.FC<{
	label: string;
	value: number;
	onChange: (v: number) => void;
	unit: string;
	currencyCode: WorldCurrencyCode;
	placeholder: string;
	width?: string;
	ariaLabel: string;
}> = ({
	label, value, onChange, unit, currencyCode, placeholder, width = "w-20", ariaLabel,
}) => (
	<div className="p-2.5 rounded-lg bg-[var(--paper)] border border-[var(--line)] flex items-center justify-between gap-2">
		<span className="text-[var(--muted)]">{label}</span>
		<div className="flex items-center gap-1">
			<StrictNumericDraftInput
				mode="rubles"
				currencyCode={currencyCode}
				value={value}
				onValidChange={onChange}
				placeholder={placeholder}
				containerClassName={`${width} shrink-0`}
				className="text-right font-bold"
				aria-label={ariaLabel}
			/>
			<span className="text-[var(--muted)]">{unit}</span>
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
	currencyCode,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const inputMeta = getCurrencyInputMeta(effectiveCurrency);
	return (
	<div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs pt-1">
		{compensationModel === "piece_rate" && (
			<>
				<Row label="Вычет лаборатории ЗТЛ:" value={labDeductionsRub} onChange={onSetLabDeductionsRub} unit={inputMeta.symbol} currencyCode={effectiveCurrency} placeholder={inputMeta.placeholder} ariaLabel="Вычет ЗТЛ" />
				<PercentRow label="Сдельная ставка врача:" value={commissionPct} onChange={onSetCommissionPct} ariaLabel="Процентная ставка" />
			</>
		)}
		{compensationModel === "chair_rental" && (
			<>
				<Row label="Стоимость аренды смены:" value={fixedRentRub} onChange={onSetFixedRentRub} unit={inputMeta.symbol} currencyCode={effectiveCurrency} placeholder={inputMeta.placeholder} ariaLabel="Фиксированная аренда смены" />
				<Row label="Вычет ЗТЛ / материалов:" value={labDeductionsRub} onChange={onSetLabDeductionsRub} unit={inputMeta.symbol} currencyCode={effectiveCurrency} placeholder={inputMeta.placeholder} ariaLabel="Вычет ЗТЛ и материалов" />
			</>
		)}
		{compensationModel === "salary_plus_bonus" && (
			<>
				<Row label="Оклад за выход:" value={baseSalaryRub} onChange={onSetBaseSalaryRub} unit={inputMeta.symbol} currencyCode={effectiveCurrency} placeholder={inputMeta.placeholder} ariaLabel="Базовый оклад за выход" />
				<PercentRow label="Бонус от услуг:" value={commissionPct} onChange={onSetCommissionPct} ariaLabel="Процент бонуса" />
			</>
		)}
	</div>
	);
};
