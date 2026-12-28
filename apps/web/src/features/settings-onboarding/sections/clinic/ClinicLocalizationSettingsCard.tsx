import React, { useEffect, useMemo, useRef, useState } from "react";
import { Globe, Languages } from "lucide-react";
import {
	findCountryCompliancePack,
	findCurrencySpec,
	formatClinicTime,
	formatPersonFullName,
	formatToothForDisplay,
	type CountryCode,
	type DateFormatStyle,
	type NameOrderStyle,
	type TimeFormatStyle,
	type ToothNotation,
	type WorldCurrencyCode,
} from "@dental/shared/intl";
import { showToast } from "../../../../components/GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteMoney,
	DenteSegmented,
	DenteSelect,
	DenteStatusBanner,
	type DenteSegmentedOption,
} from "../../../../components/ui";
import {
	applyCountryDefaultsToDraft,
	buildCountrySelectOptions,
	buildCurrencySelectOptions,
	buildToothNotationSegmentedOptions,
	buildUiLocaleSelectOptions,
	ClinicalLtrBoundary,
	resolveSupportedUiLocale,
	saveClinicLocalizationSettings,
	useClinicLocale,
	type SupportedUiLocale,
	UI_LOCALE_METADATA,
} from "../../../../i18n";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { selectActiveBranchId, useClinicShellStore } from "../../../../store/useClinicShellStore";

interface ClinicLocalizationDraft {
	readonly countryCode: CountryCode;
	readonly clinicDefaultLocale: SupportedUiLocale;
	readonly patientPreferredLocale: SupportedUiLocale;
	readonly currencyCode: WorldCurrencyCode;
	readonly toothNotation: ToothNotation;
	readonly timeFormatStyle: TimeFormatStyle;
	readonly dateFormatStyle: DateFormatStyle;
	readonly nameOrderStyle: NameOrderStyle;
	readonly clinicTimeZone: string;
}

const SAMPLE_AMOUNT_MINOR = 1_250_000n;
const SAMPLE_TEETH_FDI = [16, 21, 36] as const;
const SAMPLE_TIME_INSTANT = new Date("2026-06-15T11:30:00.000Z");

function getSamplePersonPartsForLocale(locale: SupportedUiLocale): { firstName: string; lastName: string } {
	if (locale === "ar-AE") return { firstName: "أحمد", lastName: "المنصور" };
	if (locale === "en-US" || locale === "de-DE" || locale === "es-ES" || locale === "uz-Latn-UZ") {
		return { firstName: "Anna", lastName: "Weber" };
	}
	return { firstName: "Анна", lastName: "Белова" };
}

export function formatFriendlyTimeZoneLabel(timeZone: string, locale: SupportedUiLocale): string {
	try {
		const offsetParts = new Intl.DateTimeFormat([locale], {
			timeZone,
			timeZoneName: "shortOffset",
		}).formatToParts(SAMPLE_TIME_INSTANT);
		const rawOffset = offsetParts.find((part) => part.type === "timeZoneName")?.value ?? "";
		const utcOffset = rawOffset.replace(/^GMT/, "UTC");
		let zoneName = "";
		try {
			const nameParts = new Intl.DateTimeFormat([locale], {
				timeZone,
				timeZoneName: "longGeneric",
			}).formatToParts(SAMPLE_TIME_INSTANT);
			zoneName = nameParts.find((part) => part.type === "timeZoneName")?.value ?? "";
		} catch (nameErr) {
			clientLogger.warn("[ClinicLocalizationSettingsCard] longGeneric timezone unavailable", nameErr, {
				module: "settings",
				timeZone,
				locale,
			});
		}
		let isolatedOffset = "";
		if (utcOffset) {
			const offsetMatch = utcOffset.match(/^(.*?)([+\-\u2212]\d+(?::\d+)?)$/);
			if (offsetMatch) {
				const prefix = (offsetMatch[1] ?? "").trim();
				const signed = offsetMatch[2] ?? "";
				if (/^(?:UTC|GMT)$/i.test(prefix)) {
					isolatedOffset = `\u2066${prefix}${signed}\u2069`;
				} else if (prefix) {
					isolatedOffset = `${prefix} \u2066${signed}\u2069`;
				} else {
					isolatedOffset = `\u2066${signed}\u2069`;
				}
			} else {
				isolatedOffset = `\u2066${utcOffset}\u2069`;
			}
		}
		if (zoneName && isolatedOffset) return `${zoneName} (${isolatedOffset})`;
		return zoneName || isolatedOffset || timeZone;
	} catch (err) {
		clientLogger.warn("[ClinicLocalizationSettingsCard] Failed to format timezone label", err, {
			module: "settings",
			timeZone,
			locale,
		});
		return timeZone;
	}
}

export interface ClinicLocalizationSettingsCardProps {
	readonly organizationId?: string | undefined;
}

/**
 * Calm B2B clinic regional settings card ("Язык, страна и валюта") mounted in
 * Settings -> Clinic. Persists to PG18 SettingsV2 (`PUT /api/settings/v2/batch`),
 * hydrates `defaultClinicI18nStore` on save, and preserves draft + Retry on error.
 */
export const ClinicLocalizationSettingsCard: React.FC<ClinicLocalizationSettingsCardProps> = ({
	organizationId,
}) => {
	const {
		countryCode,
		clinicDefaultLocale,
		staffUiLocale,
		patientPreferredLocale,
		currencyCode,
		toothNotation,
		timeFormatStyle,
		dateFormatStyle,
		nameOrderStyle,
		clinicTimeZone,
		t,
	} = useClinicLocale();
	const activeBranchId = useClinicShellStore(selectActiveBranchId);

	const [draft, setDraft] = useState<ClinicLocalizationDraft>(() => ({
		countryCode,
		clinicDefaultLocale,
		patientPreferredLocale,
		currencyCode,
		toothNotation,
		timeFormatStyle,
		dateFormatStyle,
		nameOrderStyle,
		clinicTimeZone,
	}));
	const [isDirty, setIsDirty] = useState(false);
	const isDirtyRef = useRef(false);
	const [isSaving, setIsSaving] = useState(false);
	const [saveError, setSaveError] = useState<string | null>(null);

	useEffect(() => {
		if (isDirtyRef.current) return;
		setDraft({
			countryCode,
			clinicDefaultLocale,
			patientPreferredLocale,
			currencyCode,
			toothNotation,
			timeFormatStyle,
			dateFormatStyle,
			nameOrderStyle,
			clinicTimeZone,
		});
	}, [
		countryCode,
		clinicDefaultLocale,
		patientPreferredLocale,
		currencyCode,
		toothNotation,
		timeFormatStyle,
		dateFormatStyle,
		nameOrderStyle,
		clinicTimeZone,
	]);

	const countryOptions = useMemo(
		() => buildCountrySelectOptions(staffUiLocale),
		[staffUiLocale],
	);
	const localeOptions = useMemo(() => buildUiLocaleSelectOptions(), []);
	const currencyOptions = useMemo(
		() => buildCurrencySelectOptions(staffUiLocale),
		[staffUiLocale],
	);
	const notationOptions = useMemo(
		() => buildToothNotationSegmentedOptions(t, "clinic-locale-notation"),
		[t],
	);

	const timeOptions: readonly DenteSegmentedOption<TimeFormatStyle>[] = useMemo(
		() => [
			{
				value: "24h",
				label: t("settings.timeFormat24h"),
				testId: "clinic-locale-time-24h",
			},
			{
				value: "12h",
				label: t("settings.timeFormat12h"),
				testId: "clinic-locale-time-12h",
			},
		],
		[t],
	);

	const nameOrderOptions: readonly DenteSegmentedOption<NameOrderStyle>[] = useMemo(
		() => [
			{
				value: "family_first",
				label: t("settings.nameOrderFamilyFirst"),
				testId: "clinic-locale-name-family",
			},
			{
				value: "given_first",
				label: t("settings.nameOrderGivenFirst"),
				testId: "clinic-locale-name-given",
			},
		],
		[t],
	);

	const markDirty = (updater: (prev: ClinicLocalizationDraft) => ClinicLocalizationDraft) => {
		isDirtyRef.current = true;
		setIsDirty(true);
		setSaveError(null);
		setDraft(updater);
	};

	const handleCountryChange = (nextRaw: string) => {
		const pack = findCountryCompliancePack(nextRaw);
		if (!pack) return;
		const preset = applyCountryDefaultsToDraft(pack.countryCode);
		markDirty(() => preset);
	};

	const handleClinicLocaleChange = (nextRaw: string) => {
		const nextLocale = resolveSupportedUiLocale(nextRaw, draft.clinicDefaultLocale);
		markDirty((prev) => ({
			...prev,
			clinicDefaultLocale: nextLocale,
		}));
	};

	const handlePatientLocaleChange = (nextRaw: string) => {
		const nextLocale = resolveSupportedUiLocale(nextRaw, draft.patientPreferredLocale);
		markDirty((prev) => ({
			...prev,
			patientPreferredLocale: nextLocale,
		}));
	};

	const handleCurrencyChange = (nextRaw: string) => {
		const spec = findCurrencySpec(nextRaw);
		if (!spec) return;
		markDirty((prev) => ({
			...prev,
			currencyCode: spec.code,
		}));
	};

	const handleSave = async () => {
		setSaveError(null);
		setIsSaving(true);
		try {
			await saveClinicLocalizationSettings({
				...draft,
				organizationId,
				branchId: activeBranchId,
				syncCurrentStaffLocale: staffUiLocale === clinicDefaultLocale,
			});
			isDirtyRef.current = false;
			setIsDirty(false);
			showToast(t("settings.localizationSavedToast"), "success");
		} catch (err: unknown) {
			clientLogger.warn("[ClinicLocalizationSettingsCard] Failed to persist localization", err, {
				module: "settings",
				countryCode: draft.countryCode,
				currencyCode: draft.currencyCode,
			});
			setSaveError(t("settings.localizationSaveError"));
		} finally {
			setIsSaving(false);
		}
	};

	const activeLocaleShort = UI_LOCALE_METADATA[draft.clinicDefaultLocale].shortCode;
	const sampleTimeLabel = formatClinicTime(SAMPLE_TIME_INSTANT, {
		locale: staffUiLocale,
		timeZone: draft.clinicTimeZone,
		timeFormatStyle: draft.timeFormatStyle,
	});
	const sampleTimeZoneLabel = formatFriendlyTimeZoneLabel(draft.clinicTimeZone, staffUiLocale);
	const samplePersonName = formatPersonFullName(
		getSamplePersonPartsForLocale(staffUiLocale),
		draft.nameOrderStyle,
	);

	return (
		<DenteCard
			title={t("settings.clinicRegionCardTitle")}
			subtitle={t("settings.clinicRegionCardSubtitle")}
			data-testid="clinic-localization-settings-card"
			className="dente-rtl-shell max-md:p-3"
			headerActions={
				<div className="flex flex-wrap items-center gap-1.5">
					<DenteBadge tone="neutral" icon={<Globe className="w-3 h-3 shrink-0" />}>
						{draft.countryCode}
					</DenteBadge>
					<DenteBadge tone="neutral" icon={<Languages className="w-3 h-3 shrink-0" />}>
						{activeLocaleShort}
					</DenteBadge>
					<DenteBadge tone="accent">{draft.currencyCode}</DenteBadge>
				</div>
			}
		>
			<div className="space-y-4 min-w-0">
				{saveError ? (
					<DenteStatusBanner
						tone="warning"
						message={saveError}
						actionLabel={t("common.retry")}
						onAction={() => void handleSave()}
					/>
				) : null}

				<div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 min-w-0">
					<DenteSelect
						testId="clinic-locale-country-select"
						label={t("settings.countryPresetLabel")}
						hint={t("settings.countryDefaultsHint")}
						value={draft.countryCode}
						options={countryOptions}
						onChange={handleCountryChange}
					/>
					<DenteSelect
						testId="clinic-locale-default-select"
						label={t("settings.clinicDefaultLocaleTitle")}
						value={draft.clinicDefaultLocale}
						options={localeOptions}
						onChange={handleClinicLocaleChange}
					/>
					<DenteSelect
						testId="clinic-locale-currency-select"
						label={t("common.currencyLabel")}
						value={draft.currencyCode}
						options={currencyOptions}
						onChange={handleCurrencyChange}
					/>
				</div>

				<div className="grid grid-cols-1 md:grid-cols-2 gap-3 min-w-0 pt-3 border-t border-[var(--line-subtle)]">
					<DenteSelect
						testId="clinic-locale-patient-select"
						label={t("settings.patientLocaleTitle")}
						value={draft.patientPreferredLocale}
						options={localeOptions}
						onChange={handlePatientLocaleChange}
					/>

					<div className="flex flex-col gap-1.5 min-w-0">
						<span className="text-xs font-medium text-[var(--ink-2)]">
							{t("settings.toothNotationTitle")}
						</span>
						<DenteSegmented
							size="sm"
							className="w-fit max-w-full"
							ariaLabel={t("settings.toothNotationTitle")}
							value={draft.toothNotation}
							onChange={(next) =>
								markDirty((prev) => ({ ...prev, toothNotation: next }))
							}
							options={notationOptions}
						/>
					</div>
				</div>

				<div className="grid grid-cols-1 md:grid-cols-2 gap-3 min-w-0">
					<div className="flex flex-col gap-1.5 min-w-0">
						<span className="text-xs font-medium text-[var(--ink-2)]">
							{t("settings.timeFormatTitle")}
						</span>
						<DenteSegmented
							size="sm"
							className="w-fit max-w-full"
							ariaLabel={t("settings.timeFormatTitle")}
							value={draft.timeFormatStyle}
							onChange={(next) =>
								markDirty((prev) => ({ ...prev, timeFormatStyle: next }))
							}
							options={timeOptions}
						/>
					</div>

					<div className="flex flex-col gap-1.5 min-w-0">
						<span className="text-xs font-medium text-[var(--ink-2)]">
							{t("settings.nameOrderTitle")}
						</span>
						<DenteSegmented
							size="sm"
							className="w-fit max-w-full"
							ariaLabel={t("settings.nameOrderTitle")}
							value={draft.nameOrderStyle}
							onChange={(next) =>
								markDirty((prev) => ({ ...prev, nameOrderStyle: next }))
							}
							options={nameOrderOptions}
						/>
					</div>
				</div>

				<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 min-w-0">
					<div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[var(--ink-muted)] min-w-0">
						<span className="font-medium text-[var(--ink-2)]">
							{t("settings.sampleFormatLabel")}:
						</span>
						<DenteMoney
							kopecks={SAMPLE_AMOUNT_MINOR}
							currencyCode={draft.currencyCode}
							locale={draft.clinicDefaultLocale}
							size="sm"
						/>
						<ClinicalLtrBoundary
							data-testid="clinic-locale-tooth-sample"
							className="inline-flex items-center gap-1.5"
						>
							{SAMPLE_TEETH_FDI.map((fdi) => (
								<span
									key={fdi}
									className="inline-flex items-center justify-center px-1.5 py-0.5 rounded-md border border-[var(--line)] bg-[var(--paper)] font-mono text-[11px] font-semibold text-[var(--ink)]"
								>
									{formatToothForDisplay(fdi, draft.toothNotation)}
								</span>
							))}
						</ClinicalLtrBoundary>
						<span
							dir="ltr"
							data-testid="clinic-locale-time-sample"
							className="font-sans tabular-nums text-[11px] font-medium text-[var(--ink)] [unicode-bidi:isolate]"
						>
							{sampleTimeLabel}
						</span>
						<span
							data-testid="clinic-locale-person-sample"
							className="text-[11px] text-[var(--ink)]"
						>
							{samplePersonName}
						</span>
						<span
							data-testid="clinic-locale-timezone-sample"
							className="text-[11px] text-[var(--ink-muted)]"
						>
							{sampleTimeZoneLabel}
						</span>
					</div>

					<div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
						{isDirty ? (
							<DenteBadge tone="warning">
								{t("settings.unsavedChangesBadge")}
							</DenteBadge>
						) : null}
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={isSaving}
							onClick={() => void handleSave()}
							data-testid="clinic-locale-save-btn"
							className="max-md:min-h-[44px] w-full sm:w-auto"
						>
							{isSaving ? t("settings.savingChanges") : t("settings.saveLocalizationCta")}
						</DenteButton>
					</div>
				</div>

				{activeBranchId ? (
					<p className="m-0 text-xs text-[var(--ink-muted)]">
						{t("settings.activeBranchScopeHint")}
					</p>
				) : null}
			</div>
		</DenteCard>
	);
};
