/**
 * apps/web/src/components/settings/clinicTabModules/ClinicGeneralInfoSection.tsx
 *
 * Clinic account header, scale preset synchronization, and general info.
 * Mandates 8b, 8c, 8d, 8e, 8n: Solo doctor focus, desktop density, <= 500 lines.
 */

import React from "react";
import type { ClinicMode } from "@dental/shared";
import {
	getClinicProfileLabelByScaleId,
	isLegacyDefaultClinicName,
} from "../../../lib/clinicProfileCatalog";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { resolveEffectiveClinicTimezone } from "../../../lib/effectiveClinicTimezone";
import { formatFriendlyTimeZoneLabel } from "../../../utils/dateTimeUtils";
import { SovereignScalePresetsCard } from "../../onboarding/SovereignScalePresetsCard";
import type { ClinicCapabilities } from "../../../hooks/useClinicCapabilities";

export interface ClinicGeneralInfoSectionProps {
	dashboard?: {
		clinicSettings?: {
			profile?: {
				clinicName?: string;
				legalName?: string;
				address?: string;
				timezone?: string;
				mode?: ClinicMode | string;
			};
		};
		[key: string]: unknown;
	} | null | undefined;
	clinicProfileDraft: Record<string, unknown>;
	capabilities: ClinicCapabilities;
	changeClinicMode?: ((mode: ClinicMode) => void) | undefined;
	hideScalePresets?: boolean | undefined;
}

export const ClinicGeneralInfoSection: React.FC<ClinicGeneralInfoSectionProps> = ({
	dashboard,
	clinicProfileDraft,
	capabilities,
	changeClinicMode,
	hideScalePresets = true,
}) => {
	const clinicLocale = useClinicLocale();
	// 08U: one_chair (1 кабинет с командой) != solo_doctor (личный приём без команды).
	const isOneChairCustomMode = capabilities.isOneChair && !capabilities.isSoloDoctor;
	const presetDefaultClinicName = isOneChairCustomMode
		? "1 кресло с командой"
		: getClinicProfileLabelByScaleId(capabilities.scalePreset);

	const clinicDraftName = typeof clinicProfileDraft?.clinicName === "string" ? clinicProfileDraft.clinicName : "";
	const clinicDraftLegal = typeof clinicProfileDraft?.legalName === "string" ? clinicProfileDraft.legalName : "";
	const clinicDraftAddress = typeof clinicProfileDraft?.address === "string" ? clinicProfileDraft.address : "";
	const clinicDraftTimezone = typeof clinicProfileDraft?.timezone === "string" ? clinicProfileDraft.timezone : "";

	const rawClinicName =
		(dashboard?.clinicSettings?.profile?.clinicName ?? clinicDraftName).trim();

	const synchronizedClinicName = isLegacyDefaultClinicName(rawClinicName)
		? presetDefaultClinicName
		: rawClinicName;

	const displayedLegalName =
		dashboard?.clinicSettings?.profile?.legalName?.trim() ||
		clinicDraftLegal.trim() ||
		"";

	const displayedAddress =
		dashboard?.clinicSettings?.profile?.address?.trim() ||
		clinicDraftAddress.trim() ||
		"Адрес не указан";

	const rawTimezone = resolveEffectiveClinicTimezone({
		dashboardProfileTimezone: dashboard?.clinicSettings?.profile?.timezone,
		draftProfileTimezone: clinicDraftTimezone,
	});

	const displayedTimezone = formatFriendlyTimeZoneLabel(rawTimezone, clinicLocale.staffUiLocale);

	return (
		<div className="space-y-4">
			{/* 0. Scale Sovereignty Presets (Solo Doctor, 1-3 Chairs, Network) */}
			{!hideScalePresets && (
				<SovereignScalePresetsCard
					compactMode={true}
					hideHeader={false}
					onPresetApplied={(presetId) => {
						const targetMode: ClinicMode =
							presetId === "solo_doctor"
								? "solo_doctor"
								: presetId === "standard_clinic"
									? "small_clinic"
									: "network_clinic";
						if (typeof changeClinicMode === "function") {
							changeClinicMode(targetMode);
						}
					}}
				/>
			)}

			{/* Clinic Account Header */}
			<div className="clinic-config-head flex flex-col sm:flex-row items-start justify-between gap-4 w-full p-4 rounded-2xl bg-[var(--paper-soft)] border border-[var(--line)]">
				<div className="min-w-0 max-w-full">
					<p className="eyebrow text-xs font-bold text-[var(--muted)]">Аккаунт клиники</p>
					<h2 className="text-xl sm:text-2xl font-bold leading-tight break-words text-[var(--ink)] m-0 mt-0.5">
						{synchronizedClinicName}
					</h2>
					<p className="text-xs sm:text-sm text-[var(--muted)] leading-normal break-words mt-1 m-0">
						{displayedLegalName ? `${displayedLegalName} · ` : ""}
						{displayedAddress} ·{" "}
						<span data-timezone={rawTimezone} title={rawTimezone}>
							{displayedTimezone}
						</span>
					</p>
				</div>
				<div className="flex items-center gap-2 shrink-0">
					<span className="bg-[var(--teal-surface)] text-[var(--primary-text)] text-xs font-semibold px-3.5 py-1.5 rounded-full whitespace-nowrap shrink-0">
						{presetDefaultClinicName}
					</span>
				</div>
			</div>
		</div>
	);
};

export default ClinicGeneralInfoSection;
