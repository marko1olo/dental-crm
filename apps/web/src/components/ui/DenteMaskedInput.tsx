import React, { useCallback, useEffect, useRef, useState } from "react";
import { findCountryCompliancePack, normalizeInternationalPhoneToE164 } from "@dental/shared";
import { activeStaffUiLocaleState } from "../../i18n/activeLocaleState";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import { getSamplePhoneForCountry } from "../../i18n/phoneSample";
import { DenteInput, type DenteInputProps } from "./DenteInput";

export type DenteInputMaskKind = "phone" | "money" | "date" | "snils" | "inn" | "oms";

/**
 * Извлекает 10 национальных цифр РФ-номера (или 7 + 10 цифр).
 * Поддерживает вставку "+7 (916) 123-45-67", "89161234567", "9161234567", "79161234567".
 */
export function extractRfPhoneNationalDigits(raw: string): string {
	const digitsOnly = raw.replace(/\D/g, "");
	if (!digitsOnly) return "";
	if (digitsOnly.length === 11 && (digitsOnly.startsWith("7") || digitsOnly.startsWith("8"))) {
		return digitsOnly.slice(1, 11);
	}
	if (digitsOnly.length > 11 && (digitsOnly.startsWith("7") || digitsOnly.startsWith("8"))) {
		return digitsOnly.slice(1, 11);
	}
	if (digitsOnly.length > 1 && digitsOnly.startsWith("8") && digitsOnly.length <= 10) {
		return digitsOnly.slice(1, 11);
	}
	return digitsOnly.slice(0, 10);
}

/**
 * Форматирует телефон РФ в вид `+7 (916) 123-45-67`.
 */
export function formatRfPhoneMask(raw: string): string {
	const nat = extractRfPhoneNationalDigits(raw);
	if (!nat) return "";
	let out = "+7";
	if (nat.length > 0) {
		out += ` (${nat.slice(0, 3)}`;
	}
	if (nat.length >= 3) {
		out += ")";
	}
	if (nat.length > 3) {
		out += ` ${nat.slice(3, 6)}`;
	}
	if (nat.length > 6) {
		out += `-${nat.slice(6, 8)}`;
	}
	if (nat.length > 8) {
		out += `-${nat.slice(8, 10)}`;
	}
	return out;
}

/**
 * Возвращает полный E.164-совместимый телефон `+79161234567` при наличии 10 национальных цифр.
 */
export function toRfPhoneE164(raw: string): string {
	const nat = extractRfPhoneNationalDigits(raw);
	return nat ? `+7${nat}` : "";
}

export function formatDateMask(raw: string): string {
	const d = raw.replace(/\D/g, "").slice(0, 8);
	if (!d) return "";
	if (d.length <= 2) return d;
	if (d.length <= 4) return `${d.slice(0, 2)}.${d.slice(2)}`;
	return `${d.slice(0, 2)}.${d.slice(2, 4)}.${d.slice(4, 8)}`;
}

export function formatSnilsMask(raw: string): string {
	const d = raw.replace(/\D/g, "").slice(0, 11);
	if (!d) return "";
	if (d.length <= 3) return d;
	if (d.length <= 6) return `${d.slice(0, 3)}-${d.slice(3)}`;
	if (d.length <= 9) return `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
	return `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6, 9)} ${d.slice(9, 11)}`;
}

export function formatInnMask(raw: string): string {
	return raw.replace(/\D/g, "").slice(0, 12);
}

export function formatOmsMask(raw: string): string {
	const d = raw.replace(/\D/g, "").slice(0, 16);
	return d.replace(/(\d{4})(?=\d)/g, "$1 ").trim();
}

export function formatInternationalPhoneMask(raw: string): string {
	const trimmed = raw.trim();
	if (!trimmed) return "";
	const digits = trimmed.replace(/\D/g, "").slice(0, 15);
	if (!digits) return "";
	return `+${digits}`;
}

export function parseMoneyInputToKopecks(raw: string): number {
	const normalized = raw.replace(/\s+/g, "").replace(",", ".").replace(/[^0-9.]/g, "");
	if (!normalized) return 0;
	const parts = normalized.split(".");
	const wholeStr = parts[0] ?? "0";
	const fracStr = (parts[1] ?? "").slice(0, 2).padEnd(2, "0");
	const whole = Number.parseInt(wholeStr || "0", 10);
	const frac = Number.parseInt(fracStr || "0", 10);
	if (!Number.isFinite(whole) || !Number.isFinite(frac)) return 0;
	return whole * 100 + frac;
}

export function formatMoneyMask(raw: string): string {
	const cleaned = raw.replace(/\s+/g, "").replace(",", ".").replace(/[^0-9.]/g, "");
	if (!cleaned) return "";
	const dotIdx = cleaned.indexOf(".");
	const hasDot = dotIdx >= 0;
	const intPart = (hasDot ? cleaned.slice(0, dotIdx) : cleaned).replace(/^0+(?=\d)/, "");
	const decPart = hasDot ? cleaned.slice(dotIdx + 1).replace(/\./g, "").slice(0, 2) : "";
	const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
	return hasDot ? `${grouped || "0"}.${decPart}` : grouped;
}

export function applyInputMask(
	mask: DenteInputMaskKind,
	raw: string,
	countryCode?: string | undefined,
): string {
	const resolvedCountry = countryCode?.trim() || activeStaffUiLocaleState.countryCode || "RU";
	switch (mask) {
		case "phone":
			return resolvedCountry === "RU"
				? formatRfPhoneMask(raw)
				: formatInternationalPhoneMask(raw);
		case "date":
			return formatDateMask(raw);
		case "snils":
			return formatSnilsMask(raw);
		case "inn":
			return formatInnMask(raw);
		case "oms":
			return formatOmsMask(raw);
		case "money":
			return formatMoneyMask(raw);
	}
}

export interface DenteMaskedInputProps
	extends Omit<DenteInputProps, "value" | "onChange" | "type"> {
	readonly mask?: DenteInputMaskKind | undefined;
	readonly countryCode?: string | undefined;
	readonly value: string;
	readonly onValueChange: (formattedValue: string, rawDigits: string) => void;
	readonly onKopecksChange?: ((kopecks: number) => void) | undefined;
}

const DEFAULT_PLACEHOLDERS: Readonly<Record<DenteInputMaskKind, string>> = {
	phone: "+7 (___) ___-__-__",
	date: "ДД.ММ.ГГГГ",
	snils: "___-___-___ __",
	inn: "10 или 12 цифр ИНН",
	oms: "____ ____ ____ ____",
	money: "0.00",
};

/**
 * Каноническое поле с маской поверх DenteInput (F11-C):
 * - Умная вставка телефонов (+7 / 8 / 9xx...) с корректным Backspace через разделители
 * - Поддержка голосовой диктовки через props.onVoiceTrigger
 * - Отсутствие float-арифметики для денежной маски (точное вычисление в копейках)
 */
export const DenteMaskedInput = React.forwardRef<HTMLInputElement, DenteMaskedInputProps>(
	function DenteMaskedInput(
		{
			mask = "phone",
			countryCode,
			value,
			onValueChange,
			onKopecksChange,
			placeholder,
			onClear,
			onKeyDown,
			...rest
		},
		forwardedRef,
	) {
		const clinicLocale = useClinicLocale();
		const effectiveCountryCode = countryCode?.trim() || clinicLocale.countryCode || "RU";
		const resolvedPhonePlaceholder = (() => {
			if (effectiveCountryCode === "RU") return DEFAULT_PLACEHOLDERS.phone;
			const pack = findCountryCompliancePack(effectiveCountryCode);
			return pack ? getSamplePhoneForCountry(pack.countryCode) : "+___ __ ___ ____";
		})();
		const internalRef = useRef<HTMLInputElement | null>(null);
		const [displayValue, setDisplayValue] = useState<string>(() =>
			applyInputMask(mask, value, effectiveCountryCode),
		);

		useEffect(() => {
			setDisplayValue(applyInputMask(mask, value, effectiveCountryCode));
		}, [mask, value, effectiveCountryCode]);

		const setRefs = useCallback(
			(node: HTMLInputElement | null) => {
				internalRef.current = node;
				if (typeof forwardedRef === "function") {
					forwardedRef(node);
				} else if (forwardedRef) {
					forwardedRef.current = node;
				}
			},
			[forwardedRef],
		);

		const emitMasked = useCallback(
			(rawNext: string) => {
				const formatted = applyInputMask(mask, rawNext, effectiveCountryCode);
				let digits = formatted.replace(/\D/g, "");
				if (mask === "phone") {
					if (effectiveCountryCode === "RU") {
						digits = toRfPhoneE164(formatted);
					} else {
						const e164 = normalizeInternationalPhoneToE164(formatted, effectiveCountryCode);
						digits = e164 ?? (digits ? `+${digits}` : "");
					}
				}
				setDisplayValue(formatted);
				onValueChange(formatted, digits);
				if (mask === "money" && onKopecksChange) {
					onKopecksChange(parseMoneyInputToKopecks(formatted));
				}
			},
			[mask, effectiveCountryCode, onValueChange, onKopecksChange],
		);

		const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
			const inputVal = event.target.value;
			if (mask === "phone" && effectiveCountryCode === "RU") {
				const rawDigits = inputVal.replace(/\D/g, "");
				if (!rawDigits || rawDigits === "7") {
					if (displayValue.length > inputVal.length && displayValue === "+7 (") {
						emitMasked("");
						return;
					}
					if (!rawDigits) {
						emitMasked("");
						return;
					}
				}
			}
			emitMasked(inputVal);
		};

		const handlePaste = (event: React.ClipboardEvent<HTMLInputElement>) => {
			const pasted = event.clipboardData?.getData("text");
			if (!pasted) return;
			event.preventDefault();
			emitMasked(pasted);
		};

		const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
			if (event.key === "Backspace" && mask === "phone") {
				const el = internalRef.current;
				const start = el?.selectionStart ?? null;
				const end = el?.selectionEnd ?? null;
				if (start !== null && end !== null && start === end && start > 0) {
					const charBefore = displayValue.charAt(start - 1);
					if (charBefore && !/\d/.test(charBefore)) {
						if (effectiveCountryCode === "RU") {
							event.preventDefault();
							const nat = extractRfPhoneNationalDigits(displayValue);
							const trimmed = nat.slice(0, Math.max(0, nat.length - 1));
							emitMasked(trimmed);
							return;
						}
						if (start === displayValue.length && charBefore === "+") {
							event.preventDefault();
							emitMasked("");
							return;
						}
					}
				}
			}
			onKeyDown?.(event);
		};

		const handleClear = () => {
			setDisplayValue("");
			onValueChange("", "");
			if (mask === "money" && onKopecksChange) {
				onKopecksChange(0);
			}
			onClear?.();
		};

		return (
			<DenteInput
				{...rest}
				ref={setRefs}
				type={mask === "phone" ? "tel" : "text"}
				inputMode={mask === "money" ? "decimal" : "numeric"}
				value={displayValue}
				onChange={handleChange}
				onPaste={handlePaste}
				onKeyDown={handleKeyDown}
				onClear={displayValue ? handleClear : onClear}
				placeholder={
					placeholder ??
					(mask === "phone" ? resolvedPhonePlaceholder : DEFAULT_PLACEHOLDERS[mask])
				}
			/>
		);
	},
);
