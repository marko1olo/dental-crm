import React, { useMemo, useRef, useState } from "react";
import { Languages } from "lucide-react";
import type { ToothNotation } from "@dental/shared/intl";
import { showToast } from "../../../../components/GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteSegmented,
	DenteSelect,
	DenteStatusBanner,
} from "../../../../components/ui";
import {
	buildToothNotationSegmentedOptions,
	buildUiLocaleSelectOptions,
	resolveSupportedUiLocale,
	savePersonalLocalizationSettings,
	useClinicLocale,
	type SupportedUiLocale,
	UI_LOCALE_METADATA,
} from "../../../../i18n";
import { clientLogger } from "../../../../services/logging/clientLogger";

interface PendingPersonalSave {
	readonly staffUiLocale?: SupportedUiLocale | undefined;
	readonly toothNotation?: ToothNotation | undefined;
}

/**
 * Personal interface language & tooth notation card mounted in Settings -> Profile.
 * Accessible to every staff role (doctor, assistant, registrar, curator, owner).
 * Persists user-scoped preferences via `PUT /api/settings/v2/batch` (`scopeType: "user"`).
 */
export const ProfileLanguageSettingsCard: React.FC = () => {
	const {
		staffUiLocale,
		clinicDefaultLocale,
		toothNotation,
		setStaffUiLocale,
		setToothNotation,
		t,
	} = useClinicLocale();

	const [isSaving, setIsSaving] = useState(false);
	const [saveError, setSaveError] = useState<string | null>(null);
	const lastFailedSaveRef = useRef<PendingPersonalSave | null>(null);

	const localeOptions = useMemo(() => buildUiLocaleSelectOptions(), []);
	const notationOptions = useMemo(
		() => buildToothNotationSegmentedOptions(t, "profile-locale-notation"),
		[t],
	);

	const persistPersonalChange = async (payload: PendingPersonalSave) => {
		setSaveError(null);
		setIsSaving(true);
		try {
			await savePersonalLocalizationSettings(payload);
			lastFailedSaveRef.current = null;
			showToast(t("settings.personalLanguageSavedToast"), "success");
		} catch (err: unknown) {
			lastFailedSaveRef.current = payload;
			clientLogger.warn("[ProfileLanguageSettingsCard] Failed to save personal locale", err, {
				module: "settings",
				staffUiLocale: payload.staffUiLocale,
				toothNotation: payload.toothNotation,
			});
			setSaveError(t("settings.localizationSaveError"));
		} finally {
			setIsSaving(false);
		}
	};

	const handleSelectLocale = (nextRaw: string) => {
		const nextLocale = resolveSupportedUiLocale(nextRaw, staffUiLocale);
		void setStaffUiLocale(nextLocale, { syncFormatDefaults: true });
		void persistPersonalChange({ staffUiLocale: nextLocale });
	};

	const handleSelectNotation = (nextNotation: ToothNotation) => {
		setToothNotation(nextNotation);
		void persistPersonalChange({ toothNotation: nextNotation });
	};

	const handleRetry = () => {
		const pending = lastFailedSaveRef.current ?? {
			staffUiLocale,
			toothNotation,
		};
		void persistPersonalChange(pending);
	};

	const activeShortCode = UI_LOCALE_METADATA[staffUiLocale].shortCode;
	const differsFromClinicDefault = staffUiLocale !== clinicDefaultLocale;

	return (
		<DenteCard
			title={t("settings.personalLanguageCardTitle")}
			subtitle={t("settings.personalLanguageCardSubtitle")}
			data-testid="profile-language-settings-card"
			className="dente-rtl-shell max-md:p-3"
			headerActions={
				<DenteBadge tone="accent" icon={<Languages className="w-3 h-3 shrink-0" />}>
					{activeShortCode}
				</DenteBadge>
			}
		>
			<div className="space-y-3.5 min-w-0">
				{saveError ? (
					<DenteStatusBanner
						tone="warning"
						message={saveError}
						actionLabel={t("common.retry")}
						onAction={handleRetry}
					/>
				) : null}

				<div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 items-end min-w-0">
					<DenteSelect
						testId="profile-locale-select"
						label={t("common.languageLabel")}
						value={staffUiLocale}
						options={localeOptions}
						onChange={handleSelectLocale}
					/>

					<div className="flex flex-col gap-1.5 min-w-0">
						<span className="text-xs font-medium text-[var(--ink-2)]">
							{t("settings.personalToothNotationTitle")}
						</span>
						<DenteSegmented
							size="sm"
							className="w-fit max-w-full"
							ariaLabel={t("settings.personalToothNotationTitle")}
							value={toothNotation}
							onChange={handleSelectNotation}
							options={notationOptions}
						/>
					</div>
				</div>

				{differsFromClinicDefault ? (
					<div className="flex items-center justify-end pt-2 border-t border-[var(--line-subtle)]">
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							loading={isSaving}
							onClick={() => handleSelectLocale(clinicDefaultLocale)}
							data-testid="profile-locale-reset-default-btn"
							className="max-md:min-h-[44px]"
						>
							{t("settings.useClinicDefaultLanguage")}
						</DenteButton>
					</div>
				) : null}
			</div>
		</DenteCard>
	);
};
