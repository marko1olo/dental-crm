/**
 * StrictNumericDraftInput.tsx — Единый управляемый числовой/денежный инпут (SSOT)
 * поверх `apps/web/src/utils/strictNumberParsing.ts`.
 *
 * Принимает пробелы и запятые из 1С/Excel ("15 000", "1 250,50", "12,5"),
 * никогда не обнуляет сумму при опечатке ("abc", "-50") и выводит понятную ошибку под `DenteInput`.
 */

import React, { useRef, useState } from "react";
import type { WorldCurrencyCode } from "@dental/shared";
import {
	getCurrencyInputMeta,
	parseNonNegativeMajorDraft,
} from "../../i18n/formatDisplayMoney";
import { parseStrictFiniteNumber } from "../../utils/strictNumberParsing";
import { DenteInput } from "../ui";

export type StrictPercentDraftResult =
	| { readonly kind: "empty" }
	| { readonly kind: "valid"; readonly percent: number }
	| { readonly kind: "invalid" };

export function parseStrictPercentDraft(raw: string): StrictPercentDraftResult {
	if (raw.trim() === "") return { kind: "empty" };
	const parsed = parseStrictFiniteNumber(raw);
	if (parsed === null || parsed < 0 || parsed > 100) {
		return { kind: "invalid" };
	}
	return { kind: "valid", percent: parsed };
}

export interface StrictNumericDraftInputProps {
	readonly id?: string | undefined;
	readonly label?: string | undefined;
	readonly value: number;
	readonly mode: "rubles" | "percent";
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly onValidChange: (nextValue: number) => void;
	readonly onValidationChange?: ((hasError: boolean) => void) | undefined;
	readonly placeholder?: string | undefined;
	readonly rightSlot?: React.ReactNode | undefined;
	readonly "aria-label"?: string | undefined;
	readonly "data-testid"?: string | undefined;
	readonly containerClassName?: string | undefined;
	readonly className?: string | undefined;
}

const PERCENT_ERROR_TEXT = "Укажите процент от 0 до 100, например 25 или 12,5.";

export const StrictNumericDraftInput: React.FC<StrictNumericDraftInputProps> = ({
	id,
	label,
	value,
	mode,
	currencyCode,
	onValidChange,
	onValidationChange,
	placeholder,
	rightSlot,
	"aria-label": ariaLabel,
	"data-testid": dataTestId,
	containerClassName,
	className,
}) => {
	const inputMeta = getCurrencyInputMeta(currencyCode);
	const amountErrorText = `Введите сумму цифрами, например ${inputMeta.example}.`;
	const initialStr = Number.isFinite(value) ? String(value) : "";
	const [rawInput, setRawInput] = useState<string>(initialStr);
	const [lastSyncedProp, setLastSyncedProp] = useState<number>(value);
	const [validationError, setValidationError] = useState<string | null>(null);
	const lastCommittedRef = useRef<number>(value);

	if (value !== lastSyncedProp) {
		setLastSyncedProp(value);
		if (value !== lastCommittedRef.current) {
			lastCommittedRef.current = value;
			setRawInput(Number.isFinite(value) ? String(value) : "");
			setValidationError(null);
			onValidationChange?.(false);
		}
	}

	const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const nextRaw = e.target.value;
		setRawInput(nextRaw);

		if (mode === "rubles") {
			const parsed = parseNonNegativeMajorDraft(nextRaw, currencyCode);
			if (parsed.kind === "empty") {
				setValidationError(null);
				onValidationChange?.(false);
				lastCommittedRef.current = 0;
				onValidChange(0);
				return;
			}
			if (parsed.kind === "valid") {
				setValidationError(null);
				onValidationChange?.(false);
				lastCommittedRef.current = parsed.majorAmount;
				onValidChange(parsed.majorAmount);
				return;
			}
			setValidationError(amountErrorText);
			onValidationChange?.(true);
			return;
		}

		const parsedPct = parseStrictPercentDraft(nextRaw);
		if (parsedPct.kind === "empty") {
			setValidationError(null);
			onValidationChange?.(false);
			lastCommittedRef.current = 0;
			onValidChange(0);
			return;
		}
		if (parsedPct.kind === "valid") {
			setValidationError(null);
			onValidationChange?.(false);
			lastCommittedRef.current = parsedPct.percent;
			onValidChange(parsedPct.percent);
			return;
		}
		setValidationError(PERCENT_ERROR_TEXT);
		onValidationChange?.(true);
	};

	return (
		<DenteInput
			id={id}
			label={label}
			type="text"
			inputMode={mode === "percent" ? "decimal" : inputMeta.inputMode}
			value={rawInput}
			onChange={handleChange}
			error={validationError ?? undefined}
			placeholder={placeholder}
			rightSlot={rightSlot}
			aria-label={ariaLabel}
			data-testid={dataTestId}
			containerClassName={containerClassName}
			className={className}
		/>
	);
};
