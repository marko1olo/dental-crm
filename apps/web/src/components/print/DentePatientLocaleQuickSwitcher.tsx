import React, { useEffect, useMemo } from "react";
import { Languages } from "lucide-react";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext.js";
import { isSupportedUiLocale, type SupportedUiLocale } from "../../i18n/types.js";
import { clientLogger } from "../../services/logging/clientLogger.js";
import { DenteSelect, type DenteSelectOption } from "../ui/index.js";
import { resolvePrintI18nText } from "./printLocaleHelper.js";

export interface PatientLocaleQuickOption {
	readonly value: SupportedUiLocale;
	readonly label: string;
	readonly nativeLabel: string;
}

export const PATIENT_LOCALE_QUICK_OPTIONS: readonly PatientLocaleQuickOption[] = [
	{ value: "ru-RU", label: "RU", nativeLabel: "Русский" },
	{ value: "en-US", label: "EN", nativeLabel: "English" },
	{ value: "kk-KZ", label: "KK", nativeLabel: "Қазақша" },
	{ value: "uz-Latn-UZ", label: "UZ", nativeLabel: "Oʻzbekcha" },
	{ value: "de-DE", label: "DE", nativeLabel: "Deutsch" },
	{ value: "ar-AE", label: "AR", nativeLabel: "العربية" },
] as const;

export interface DentePatientLocaleQuickSwitcherProps {
	readonly compact?: boolean | undefined;
	readonly showLabel?: boolean | undefined;
	readonly showActiveNativeBadge?: boolean | undefined;
	readonly syncCurrencyWithLocale?: boolean | undefined;
	readonly onLocaleChange?: ((locale: SupportedUiLocale) => void) | undefined;
	readonly className?: string | undefined;
	readonly testIdPrefix?: string | undefined;
}

/**
 * One-tap patient document language switcher (`RU | EN | KK | UZ | DE | AR`) for
 * treatment estimate & clinical print previews. Updates `patientPreferredLocale`
 * without altering the clinician's `staffUiLocale`.
 */
export const DentePatientLocaleQuickSwitcher: React.FC<
	DentePatientLocaleQuickSwitcherProps
> = ({
	compact = false,
	showLabel = true,
	showActiveNativeBadge: _showActiveNativeBadge = false,
	syncCurrencyWithLocale = false,
	onLocaleChange,
	className = "",
	testIdPrefix = "patient-locale-switch",
}) => {
	const {
		store,
		staffUiLocale,
		patientPreferredLocale,
		patientDirection,
		setPatientPreferredLocale,
		t,
	} = useClinicLocale();

	useEffect(() => {
		if (!store.isLocaleLoaded(staffUiLocale)) {
			void store.preloadNamespace(staffUiLocale, "print").catch((err: unknown) => {
				clientLogger.warn("[DentePatientLocaleQuickSwitcher] Failed to preload staff print dictionary:", err);
			});
		}
		if (!store.isLocaleLoaded(patientPreferredLocale)) {
			void store.preloadNamespace(patientPreferredLocale, "print").catch((err: unknown) => {
				clientLogger.warn("[DentePatientLocaleQuickSwitcher] Failed to preload patient print dictionary:", err);
			});
		}
	}, [store, staffUiLocale, patientPreferredLocale]);

	const guestLanguageLabel = resolvePrintI18nText(
		t,
		"print.guestLanguageLabel",
		"Язык гостя",
	);
	const guestLanguageHint = resolvePrintI18nText(
		t,
		"print.guestLanguageHint",
		"Меняет язык и направление печатного бланка пациента",
	);

	const selectOptions = useMemo<readonly DenteSelectOption[]>(
		() =>
			PATIENT_LOCALE_QUICK_OPTIONS.map((opt) => ({
				value: opt.value,
				label: opt.nativeLabel,
			})),
		[],
	);

	const handleSelectLocale = (nextValue: string) => {
		if (!isSupportedUiLocale(nextValue)) return;
		void setPatientPreferredLocale(nextValue, {
			syncFormatDefaults: syncCurrencyWithLocale,
		}).catch((err: unknown) => {
			clientLogger.warn("[DentePatientLocaleQuickSwitcher] Failed to switch patient locale:", err);
		});
		onLocaleChange?.(nextValue);
	};

	const hasHiddenOverride = /\bhidden\b/.test(className);
	return (
		<div
			className={[
				"no-print flex-wrap items-center gap-2 min-w-0 max-w-full",
				hasHiddenOverride ? "" : "inline-flex",
				className,
			]
				.filter(Boolean)
				.join(" ")}
			data-no-print="true"
			data-testid={`${testIdPrefix}-container`}
			data-patient-locale={patientPreferredLocale}
			data-patient-dir={patientDirection}
			title={guestLanguageHint}
		>
			{showLabel ? (
				<span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--ink-muted)] whitespace-nowrap shrink-0">
					<Languages
						className="w-3.5 h-3.5 shrink-0 text-[var(--primary)]"
						aria-hidden="true"
					/>
					<span>{guestLanguageLabel}</span>
				</span>
			) : null}

			<div className={compact ? "w-[148px] shrink-0" : "w-[168px] shrink-0"}>
				<DenteSelect
					options={selectOptions}
					value={patientPreferredLocale}
					onChange={handleSelectLocale}
					ariaLabel={guestLanguageLabel}
					testId={`${testIdPrefix}-select`}
				/>
			</div>
		</div>
	);
};

DentePatientLocaleQuickSwitcher.displayName = "DentePatientLocaleQuickSwitcher";
