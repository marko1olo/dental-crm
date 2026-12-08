import React, { useMemo } from "react";
import { Globe, Languages } from "lucide-react";
import {
	CURRENCY_SPECS,
	type TimeFormatStyle,
	type ToothNotation,
	type WorldCurrencyCode,
} from "@dental/shared/intl";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteMoney,
	DenteSegmented,
	DenteSelect,
	type DenteSegmentedOption,
	type DenteSelectOption,
} from "../components/ui";
import {
	ClinicalLtrBoundary,
	useClinicLocale,
	useToothNotation,
} from "./ClinicLocaleContext";
import {
	SUPPORTED_UI_LOCALES,
	type SupportedUiLocale,
	UI_LOCALE_METADATA,
} from "./types";

const PREVIEW_CURRENCIES: readonly WorldCurrencyCode[] = [
	"RUB",
	"KZT",
	"UZS",
	"USD",
	"EUR",
	"AED",
	"KWD",
	"JPY",
];

const SAMPLE_CLINICAL_TEETH_FDI = [18, 16, 11, 21, 26, 36, 46, 55] as const;

const SAMPLE_PATIENT = {
	lastName: "Воронова",
	firstName: "Елена",
	middleName: "Павловна",
	phone: "+971501234567",
} as const;

const SAMPLE_PATIENT_INTL = {
	lastName: "Al-Mansoori",
	firstName: "Layla",
	phone: "+971501234567",
} as const;

const SAMPLE_APPOINTMENT_ISO = "2026-12-08T14:30:00Z";
const SAMPLE_ESTIMATE_MINOR = 1485250n;

function getConsistentSamplePatient(patientLocale: SupportedUiLocale) {
	const useCisCyrillic = patientLocale === "ru-RU" || patientLocale === "kk-KZ";
	return useCisCyrillic ? SAMPLE_PATIENT : SAMPLE_PATIENT_INTL;
}

export interface ClinicLocaleSwitcherPanelProps {
	readonly className?: string | undefined;
	readonly onApplyPreset?: (() => void) | undefined;
	readonly showPrimaryCta?: boolean | undefined;
}

/**
 * Reusable localization & tooth notation control panel built strictly on @/components/ui.
 * Demonstrates live dual-locale rendering (staff workspace vs patient estimate)
 * and anatomical LTR protection for dental tooth formulas.
 */
export const ClinicLocaleSwitcherPanel: React.FC<ClinicLocaleSwitcherPanelProps> = ({
	className = "",
	onApplyPreset,
	showPrimaryCta = true,
}) => {
	const {
		staffUiLocale,
		patientPreferredLocale,
		currencyCode,
		patientCurrencyCode,
		clinicTimeZone,
		timeFormatStyle,
		patientDirection,
		t,
		tPatient,
		formatDateTime,
		formatPersonName,
		formatPhone,
		setStaffUiLocale,
		setPatientPreferredLocale,
		setCurrencyCode,
		setPatientCurrencyCode,
		setTimeFormatStyle,
	} = useClinicLocale();

	const { notation, setNotation, formatTooth } = useToothNotation();

	const localeOptions: readonly DenteSelectOption[] = useMemo(
		() =>
			SUPPORTED_UI_LOCALES.map((loc) => {
				const meta = UI_LOCALE_METADATA[loc];
				return {
					value: loc,
					label: `${meta.nativeLabel} (${meta.shortCode})`,
					description: `${meta.defaultCurrency} • ${meta.defaultTimeZone}`,
				};
			}),
		[],
	);

	const currencyOptions: readonly DenteSelectOption[] = useMemo(
		() =>
			PREVIEW_CURRENCIES.map((code) => {
				const spec = CURRENCY_SPECS[code];
				return {
					value: code,
					label: `${spec.code} (${spec.symbol})`,
					description:
						staffUiLocale === "ru-RU" ? spec.nameRu : spec.nameEn,
				};
			}),
		[staffUiLocale],
	);

	const notationOptions: readonly DenteSegmentedOption<ToothNotation>[] = useMemo(
		() => [
			{
				value: "fdi",
				label: t("clinical.notationFdi"),
				shortLabel: "FDI",
				testId: "i18n-notation-fdi",
			},
			{
				value: "universal",
				label: t("clinical.notationUniversal"),
				shortLabel: "Universal",
				testId: "i18n-notation-universal",
			},
			{
				value: "palmer",
				label: t("clinical.notationPalmer"),
				shortLabel: "Palmer",
				testId: "i18n-notation-palmer",
			},
		],
		[t],
	);

	const timeOptions: readonly DenteSegmentedOption<TimeFormatStyle>[] = useMemo(
		() => [
			{
				value: "24h",
				label: t("settings.timeFormat24h"),
				testId: "i18n-time-24h",
			},
			{
				value: "12h",
				label: t("settings.timeFormat12h"),
				testId: "i18n-time-12h",
			},
		],
		[t],
	);

	const handleStaffLocaleChange = (nextLocale: string) => {
		void setStaffUiLocale(nextLocale as SupportedUiLocale, {
			syncFormatDefaults: true,
		});
	};

	const handlePatientLocaleChange = (nextLocale: string) => {
		void setPatientPreferredLocale(nextLocale as SupportedUiLocale, {
			syncFormatDefaults: true,
		});
	};

	const activeSamplePatient = getConsistentSamplePatient(patientPreferredLocale);
	const patientDisplayName = formatPersonName(activeSamplePatient, { forPatient: true });
	const staffPatientName = formatPersonName(activeSamplePatient, { forPatient: false });

	const staffVisitDate = formatDateTime(SAMPLE_APPOINTMENT_ISO, { forPatient: false });
	const patientVisitDate = formatDateTime(SAMPLE_APPOINTMENT_ISO, { forPatient: true });
	const patientMeta = UI_LOCALE_METADATA[patientPreferredLocale];

	return (
		<div className={["dente-rtl-shell flex flex-col gap-4 min-w-0", className].filter(Boolean).join(" ")}>
			<DenteCard
				title={t("settings.title")}
				subtitle={t("settings.subtitle")}
				headerActions={
					<div className="flex flex-wrap items-center gap-2">
						<DenteBadge tone="accent" icon={<Globe className="w-3 h-3" />}>
							{UI_LOCALE_METADATA[staffUiLocale].shortCode}
						</DenteBadge>
						<DenteBadge tone="info" icon={<Languages className="w-3 h-3" />}>
							{patientMeta.shortCode}
						</DenteBadge>
					</div>
				}
			>
				<div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 min-w-0">
					<DenteSelect
						testId="i18n-staff-locale-select"
						label={t("settings.staffLocaleTitle")}
						value={staffUiLocale}
						options={localeOptions}
						onChange={handleStaffLocaleChange}
					/>
					<DenteSelect
						testId="i18n-patient-locale-select"
						label={t("settings.patientLocaleTitle")}
						value={patientPreferredLocale}
						options={localeOptions}
						onChange={handlePatientLocaleChange}
					/>
					<DenteSelect
						testId="i18n-currency-select"
						label={t("common.currencyLabel")}
						value={currencyCode}
						options={currencyOptions}
						onChange={(next) => {
							const code = next as WorldCurrencyCode;
							setCurrencyCode(code);
							setPatientCurrencyCode(code);
						}}
					/>
				</div>

				<div className="mt-4 pt-4 border-t border-[var(--line)] flex flex-col md:flex-row md:items-end justify-between gap-4 min-w-0">
					<div className="flex flex-col gap-1.5 min-w-0">
						<span className="text-xs font-medium text-[var(--ink-2)]">
							{t("settings.toothNotationTitle")}
						</span>
						<DenteSegmented
							ariaLabel={t("settings.toothNotationTitle")}
							options={notationOptions}
							value={notation}
							onChange={setNotation}
							size="sm"
						/>
					</div>

					<div className="flex flex-col gap-1.5 min-w-0">
						<span className="text-xs font-medium text-[var(--ink-2)]">
							{t("settings.timeFormatTitle")}
						</span>
						<DenteSegmented
							ariaLabel={t("settings.timeFormatTitle")}
							options={timeOptions}
							value={timeFormatStyle}
							onChange={setTimeFormatStyle}
							size="sm"
						/>
					</div>

					{showPrimaryCta ? (
						<DenteButton
							variant="primary"
							size="md"
							onClick={onApplyPreset}
							data-testid="i18n-apply-settings-cta"
						>
							{t("common.apply")}
						</DenteButton>
					) : null}
				</div>
			</DenteCard>

			<div className="grid grid-cols-1 lg:grid-cols-2 gap-4 min-w-0">
				<DenteCard
					title={t("clinical.title")}
					subtitle={`${t("common.timezoneLabel")}: ${clinicTimeZone}`}
				>
					<div className="flex flex-col gap-3 min-w-0">
						<div className="flex flex-wrap items-center justify-between gap-2 text-sm text-[var(--ink-2)]">
							<span data-testid="i18n-staff-patient-name" className="font-medium text-[var(--ink)]">
								{t("patients.patientGreeting", { patientName: staffPatientName })}
							</span>
							<span data-testid="i18n-staff-visit-time" className="text-xs text-[var(--ink-muted)]">
								{staffVisitDate}
							</span>
						</div>

						<ClinicalLtrBoundary
							data-testid="i18n-tooth-strip-ltr"
							className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]"
						>
							<div className="flex flex-wrap items-center gap-2">
								{SAMPLE_CLINICAL_TEETH_FDI.map((fdi) => (
									<span
										key={fdi}
										data-fdi={fdi}
										data-testid={`i18n-tooth-chip-${fdi}`}
										className="inline-flex items-center justify-center min-w-[44px] h-8 px-2 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-xs font-mono font-semibold text-[var(--ink)]"
									>
										{formatTooth(fdi)}
									</span>
								))}
							</div>
						</ClinicalLtrBoundary>

						<div className="flex flex-wrap items-center justify-between gap-2 pt-1">
							<span className="text-xs text-[var(--ink-muted)]">
								{t("patients.teethAffected", { count: 3 })}
							</span>
							<span className="text-xs text-[var(--ink-muted)]">
								{t("clinical.consentsCount", { count: 2 })}
							</span>
						</div>
					</div>
				</DenteCard>

				<DenteCard
					title={t("settings.dualLocalePreviewTitle")}
					subtitle={`${t("common.patientLanguageLabel")}: ${patientMeta.nativeLabel}`}
					headerActions={
						<DenteBadge tone="neutral">
							{patientCurrencyCode}
						</DenteBadge>
					}
				>
					<div
						dir={patientDirection}
						data-testid="i18n-patient-preview-surface"
						className="dente-logical-inset-card py-2 flex flex-col gap-3 min-w-0"
					>
						<div className="flex flex-wrap items-center justify-between gap-2">
							<span data-testid="i18n-patient-name" className="text-sm font-semibold text-[var(--ink)]">
								{patientDisplayName}
							</span>
							<span data-testid="i18n-patient-phone" className="text-xs font-mono text-[var(--ink-muted)]" dir="ltr">
								{formatPhone(SAMPLE_PATIENT.phone, patientMeta.countryCode)}
							</span>
						</div>

						<div className="text-xs text-[var(--ink-2)]">
							{tPatient("portal.upcomingVisit", {
								date: patientVisitDate.split(" ")[0] ?? patientVisitDate,
								time: patientVisitDate.split(" ").slice(1).join(" ") || patientVisitDate,
							})}
						</div>

						<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] flex flex-wrap items-center justify-between gap-3">
							<div className="flex flex-col gap-0.5 min-w-0">
								<span className="text-xs text-[var(--ink-muted)]">
									{tPatient("billing.totalDue")}
								</span>
								<span className="text-xs text-[var(--ink-2)]">
									{tPatient("billing.proceduresCount", { count: 3 })}
								</span>
							</div>
							<DenteMoney
								kopecks={SAMPLE_ESTIMATE_MINOR}
								currencyCode={patientCurrencyCode}
								locale={patientPreferredLocale}
								size="hero"
								emphasize="default"
							/>
						</div>

						<div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-end gap-2">
							<DenteButton variant="secondary" size="sm" className="w-full sm:w-auto">
								{tPatient("billing.printEstimate")}
							</DenteButton>
							<DenteButton variant="secondary" size="sm" className="w-full sm:w-auto">
								{tPatient("portal.approveEstimate")}
							</DenteButton>
						</div>
					</div>
				</DenteCard>
			</div>
		</div>
	);
};
