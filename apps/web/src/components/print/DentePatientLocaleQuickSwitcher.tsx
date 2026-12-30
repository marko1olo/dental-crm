import React, { useEffect, useMemo, useRef, useState } from "react";
import type { Patient } from "@dental/shared";
import { BookmarkCheck, Languages } from "lucide-react";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext.js";
import { isSupportedUiLocale, type SupportedUiLocale } from "../../i18n/types.js";
import { useSafeClinicQueryClient } from "../../lib/query/index.js";
import { clientLogger } from "../../services/logging/clientLogger.js";
import { useAppStore } from "../../store/appStore.js";
import { showToast } from "../GlobalToast.js";
import { DenteButton, DenteSelect, type DenteSelectOption } from "../ui/index.js";
import {
	resolvePatientPreferredLocale,
	savePatientPreferredLocale,
} from "./patientLocalePersistence.js";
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
	{ value: "es-ES", label: "ES", nativeLabel: "Español" },
	{ value: "ar-AE", label: "AR", nativeLabel: "العربية" },
] as const;

export interface DentePatientLocaleQuickSwitcherProps {
	readonly compact?: boolean | undefined;
	readonly showLabel?: boolean | undefined;
	readonly showActiveNativeBadge?: boolean | undefined;
	readonly syncCurrencyWithLocale?: boolean | undefined;
	readonly patientId?: string | null | undefined;
	readonly savedPreferredLocale?: SupportedUiLocale | null | undefined;
	readonly onPatientLocaleSaved?: ((patient: Patient) => void) | undefined;
	readonly onLocaleChange?: ((locale: SupportedUiLocale) => void) | undefined;
	readonly className?: string | undefined;
	readonly testIdPrefix?: string | undefined;
}

/**
 * One-tap patient document language switcher (`RU | EN | KK | UZ | DE | ES | AR`) for
 * treatment estimate & clinical print previews. Updates `patientPreferredLocale`
 * without altering the clinician's `staffUiLocale`, and optionally offers a quiet
 * inline save control when a patient card is active.
 */
export const DentePatientLocaleQuickSwitcher: React.FC<
	DentePatientLocaleQuickSwitcherProps
> = ({
	compact = false,
	showLabel = true,
	showActiveNativeBadge: _showActiveNativeBadge = false,
	syncCurrencyWithLocale = false,
	patientId = null,
	savedPreferredLocale,
	onPatientLocaleSaved,
	onLocaleChange,
	className = "",
	testIdPrefix = "patient-locale-switch",
}) => {
	const {
		store,
		staffUiLocale,
		clinicDefaultLocale,
		patientPreferredLocale,
		patientDirection,
		setPatientPreferredLocale,
		t,
	} = useClinicLocale();
	const queryClient = useSafeClinicQueryClient();
	const trimmedPatientId = typeof patientId === "string" ? patientId.trim() : "";
	const storeSavedLocale = useAppStore((state) => {
		if (!trimmedPatientId) return null;
		const matched = state.dashboard?.patients?.find(
			(item) => item.id === trimmedPatientId,
		);
		return matched ? resolvePatientPreferredLocale(matched) : null;
	});
	const [optimisticSavedState, setOptimisticSavedState] = useState<{
		readonly patientId: string;
		readonly locale: SupportedUiLocale | null;
	} | null>(null);
	const [explicitlyChangedForPatientId, setExplicitlyChangedForPatientId] =
		useState<string | null>(null);
	const [isSaving, setIsSaving] = useState(false);
	const isMountedRef = useRef(true);

	useEffect(() => {
		isMountedRef.current = true;
		return () => {
			isMountedRef.current = false;
		};
	}, []);

	useEffect(() => {
		setIsSaving(false);
		setExplicitlyChangedForPatientId(null);
		setOptimisticSavedState((prev) =>
			prev && prev.patientId === trimmedPatientId ? prev : null,
		);
	}, [trimmedPatientId]);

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
		"Язык бланка",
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
		if (trimmedPatientId) {
			setExplicitlyChangedForPatientId(trimmedPatientId);
		}
		void setPatientPreferredLocale(nextValue, {
			syncFormatDefaults: syncCurrencyWithLocale,
		}).catch((err: unknown) => {
			clientLogger.warn("[DentePatientLocaleQuickSwitcher] Failed to switch patient locale:", err);
		});
		onLocaleChange?.(nextValue);
	};

	const baseSavedLocale =
		savedPreferredLocale !== undefined ? savedPreferredLocale : storeSavedLocale;
	const effectiveSavedLocale =
		optimisticSavedState && optimisticSavedState.patientId === trimmedPatientId
			? optimisticSavedState.locale
			: baseSavedLocale;
	const hasUnsavedPatientLocale =
		Boolean(trimmedPatientId) &&
		(effectiveSavedLocale !== null
			? patientPreferredLocale !== effectiveSavedLocale
			: patientPreferredLocale !== clinicDefaultLocale ||
				explicitlyChangedForPatientId === trimmedPatientId);

	const handleSavePatientLocale = async () => {
		if (!trimmedPatientId || isSaving) return;
		const previousSavedLocale = effectiveSavedLocale;
		const targetLocale = patientPreferredLocale;
		setIsSaving(true);
		try {
			const result = await savePatientPreferredLocale({
				patientId: trimmedPatientId,
				preferredLocale: targetLocale,
				queryClient,
			});
			if (!result.ok) {
				showToast(result.message, "error", 4500);
				return;
			}
			const savedLocale = resolvePatientPreferredLocale(result.patient) ?? targetLocale;
			if (isMountedRef.current) {
				setOptimisticSavedState({
					patientId: trimmedPatientId,
					locale: savedLocale,
				});
				setExplicitlyChangedForPatientId(null);
			}
			onPatientLocaleSaved?.(result.patient);
			showToast(
				"Язык бланков сохранён в карточке пациента",
				"success",
				4000,
				{
					label: "Отменить",
					onAction: () => {
						void savePatientPreferredLocale({
							patientId: trimmedPatientId,
							preferredLocale: previousSavedLocale,
							queryClient,
						}).then((undoResult) => {
							if (!undoResult.ok) {
								showToast(undoResult.message, "error", 4000);
								return;
							}
							if (isMountedRef.current) {
								setOptimisticSavedState({
									patientId: trimmedPatientId,
									locale: previousSavedLocale,
								});
							}
							onPatientLocaleSaved?.(undoResult.patient);
							const revertUiLocale = previousSavedLocale ?? clinicDefaultLocale;
							void setPatientPreferredLocale(revertUiLocale, {
								syncFormatDefaults: syncCurrencyWithLocale,
							}).catch((err: unknown) => {
								clientLogger.warn("[DentePatientLocaleQuickSwitcher] Failed to revert patient locale:", err);
							});
						});
					},
				},
			);
		} finally {
			if (isMountedRef.current) {
				setIsSaving(false);
			}
		}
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
						className="w-3.5 h-3.5 shrink-0 text-[var(--primary-text)]"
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

			{hasUnsavedPatientLocale ? (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					leftIcon={<BookmarkCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
					onClick={() => {
						void handleSavePatientLocale();
					}}
					aria-busy={isSaving}
					data-testid={`${testIdPrefix}-save-btn`}
					title="Запомнить язык бланков в карточке пациента"
					className="max-md:min-h-[44px] shrink-0 whitespace-nowrap"
				>
					{isSaving ? "Сохраняем…" : "Запомнить"}
				</DenteButton>
			) : null}
		</div>
	);
};

DentePatientLocaleQuickSwitcher.displayName = "DentePatientLocaleQuickSwitcher";
