/**
 * apps/web/src/components/onboarding/SovereignScalePresetsCard.tsx
 *
 * 3-Click Sovereign Scale Presets (Частный кабинет, Стандартная клиника, Сеть).
 * Authorities:
 * - Mandate 8e: Doctor Autonomy (Zero barriers to solo doctors on chair rental).
 * - Mandate 8d: 7 Deadly Sins of UI (Zero cartoon emojis, strictly Lucide SVG icons).
 * - Mandate 8n: Solo Doctor & Scale Sovereignty (Instant setup without dead ends).
 * - Anti-Monolith Invariant: Strictly <= 250 lines.
 */

import React, { useEffect, useState } from "react";
import { Sparkles } from "lucide-react";
import { generateUuidV7 } from "@dental/shared";
import { useIsMobile } from "../../hooks/useIsMobile";
import { CLINIC_PROFILE_FLEXIBILITY_NOTE } from "../../lib/clinicProfileCatalog";
import { useOnboardingStore } from "../../store/onboardingStore";
import { useAppStore } from "../../store/appStore";
import { useSettingsStore } from "../../store/settingsStore";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders";
import { clientLogger } from "../../services/logging/clientLogger";
import { clinicProfileDraftFromProfile } from "../../utils/clinicProfileUtils";
import { showToast } from "../GlobalToast";
import { DenteSegmented } from "../ui";
import {
	SOVEREIGN_PRESETS,
	type SovereignPresetDefinition,
	type SovereignPresetId,
} from "./scalePresetsModules/scalePresetsTypesAndConstants";
import { SovereignPresetCardItem } from "./scalePresetsModules/SovereignPresetCardItem";
import {
	SovereignPresetConfirmModal,
	type ScalePresetApplyOptions,
} from "./scalePresetsModules/SovereignPresetConfirmModal";
import { applyScalePresetStores } from "./scalePresetsModules/scalePresetsStoreApplier";
import { useShallow } from "zustand/react/shallow";

export type { SovereignPresetDefinition, SovereignPresetId };
export { SOVEREIGN_PRESETS };

export interface SovereignScalePresetsCardProps {
	onPresetApplied?: (presetId: SovereignPresetId) => void;
	compactMode?: boolean;
	hideHeader?: boolean;
	mode?: string | null;
}

export function SovereignScalePresetsCard({
	onPresetApplied,
	compactMode = false,
	hideHeader = false,
}: SovereignScalePresetsCardProps) {
	const { profile, setOperationalMode, updateProfile, updateSchedule } =
		useOnboardingStore(useShallow((s) => ({ profile: s.profile, setOperationalMode: s.setOperationalMode, updateProfile: s.updateProfile, updateSchedule: s.updateSchedule })));
	const [activeApplyingId, setActiveApplyingId] = useState<SovereignPresetId | null>(null);
	const [confirmingPreset, setConfirmingPreset] = useState<SovereignPresetDefinition | null>(null);

	const storedClinicMode =
		useSettingsStore((s) => s.clinicMode) ??
		useSettingsStore.getState().clinicMode;
	const dashboardClinicMode = useAppStore(
		(s) => s.dashboard?.clinicSettings?.profile?.mode,
	);

	const effectiveMode =
		storedClinicMode ?? dashboardClinicMode ?? profile.mode ?? "small_clinic";

	const isMobile = useIsMobile(768);
	const activePresetId: SovereignPresetId =
		effectiveMode === "solo_doctor" || effectiveMode === "one_chair"
			? "solo_doctor"
			: effectiveMode === "network_clinic"
				? "network_center"
				: "standard_clinic";
	const [mobileSelectedPresetId, setMobileSelectedPresetId] =
		useState<SovereignPresetId>(activePresetId);

	useEffect(() => {
		setMobileSelectedPresetId(activePresetId);
	}, [activePresetId]);

	const executeApplyPreset = async (
		presetId: SovereignPresetId,
		options: ScalePresetApplyOptions,
	) => {
		const {
			confirmResetExtraChairs,
			applySchedule,
			hideUnlistedModules,
		} = options;
		setActiveApplyingId(presetId);
		try {
			const response = await fetch("/api/settings/clinic/scale-preset", {
				method: "PATCH",
				headers: denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				}),
				body: JSON.stringify({
					preset: presetId,
					confirmResetExtraChairs,
				}),
			});

			let parsedPayload: unknown = null;
			try {
				parsedPayload = await response.json();
			} catch (jsonErr) {
				clientLogger.warn(
					"[ScalePreset] Unable to parse response JSON",
					jsonErr,
					{ module: "SovereignScalePresetsCard" },
				);
			}

			if (!response.ok) {
				const errObj =
					typeof parsedPayload === "object" && parsedPayload !== null
						? parsedPayload
						: null;
				const serverMessage =
					errObj &&
					"message" in errObj &&
					typeof errObj.message === "string" &&
					errObj.message.trim()
						? errObj.message
						: errObj &&
							  "error" in errObj &&
							  typeof errObj.error === "string" &&
							  errObj.error.trim()
							? errObj.error
							: `Не удалось переключить масштаб (код ${response.status})`;
				clientLogger.warn(
					`[ScalePreset] Server returned status ${response.status}`,
					{ status: response.status, serverMessage },
					{ module: "SovereignScalePresetsCard" },
				);
				showToast(serverMessage, "error");
				return;
			}

			const updatedSettings =
				typeof parsedPayload === "object" &&
				parsedPayload !== null &&
				"data" in parsedPayload
					? parsedPayload.data
					: parsedPayload;

			const targetMode =
				presetId === "solo_doctor"
					? "solo_doctor"
					: presetId === "network_center"
						? "network_clinic"
						: "small_clinic";

			const appStore = useAppStore.getState();
			if (appStore.dashboard) {
				appStore.setDashboard({
					...appStore.dashboard,
					clinicSettings: {
						...appStore.dashboard.clinicSettings,
						profile: {
							...appStore.dashboard.clinicSettings.profile,
							mode: targetMode,
						},
					},
				});
			}

			if (
				updatedSettings &&
				typeof updatedSettings === "object" &&
				"profile" in updatedSettings &&
				typeof appStore.setClinicProfileDraft === "function" &&
				appStore.dashboard?.clinicSettings?.profile
			) {
				appStore.setClinicProfileDraft(
					clinicProfileDraftFromProfile({
						...appStore.dashboard.clinicSettings.profile,
						mode: targetMode,
					}),
				);
			}

			await applyScalePresetStores(presetId, {
				clinicName: profile.clinicName,
				applySchedule,
				hideUnlistedModules,
				setOperationalMode,
				updateProfile,
				updateSchedule,
			});

			onPresetApplied?.(presetId);
			setConfirmingPreset(null);
		} catch (err) {
			clientLogger.error("[ScalePreset] Error applying preset", err, {
				module: "SovereignScalePresetsCard",
			});
			showToast("Не удалось сохранить смену масштаба на сервере", "error");
		} finally {
			setActiveApplyingId(null);
		}
	};

	const handleCardClick = (preset: SovereignPresetDefinition) => {
		if (preset.id === activePresetId) {
			showToast(`Профиль «${preset.title}» уже выбран`, "info");
			return;
		}
		setConfirmingPreset(preset);
	};

	const activeMobilePreset =
		SOVEREIGN_PRESETS.find((p) => p.id === mobileSelectedPresetId) ?? SOVEREIGN_PRESETS[0];

	return (
		<div className="sovereign-presets-wrapper my-3" data-testid="sovereign-presets-card">
			{!hideHeader && (
				<div className="flex items-start gap-2.5 mb-3">
					<div className="w-8 h-8 rounded-lg bg-[var(--teal-surface)] text-[var(--primary-text)] flex items-center justify-center shrink-0 mt-0.5">
						<Sparkles size={16} aria-hidden="true" />
					</div>
					<div className="min-w-0 flex-1 space-y-0.5">
						<h4 className="m-0 text-sm font-bold text-[var(--ink)]">
							Профиль клиники
						</h4>
						<p className="m-0 text-xs text-[var(--muted)] leading-relaxed">
							{CLINIC_PROFILE_FLEXIBILITY_NOTE}
						</p>
					</div>
				</div>
			)}

			{isMobile && activeMobilePreset ? (
				<div className="space-y-3" data-testid="sovereign-presets-mobile-segmented">
					<DenteSegmented
						fullWidth
						mobileLayout="grid3"
						ariaLabel="Выбор стартового профиля клиники"
						value={mobileSelectedPresetId}
						onChange={setMobileSelectedPresetId}
						options={SOVEREIGN_PRESETS.map((preset) => ({
							value: preset.id,
							label: preset.mobileLabel,
							testId: `preset-segment-${preset.id}`,
						}))}
					/>
					<div data-testid="sovereign-presets-mobile-active-card">
						<SovereignPresetCardItem
							key={activeMobilePreset.id}
							preset={activeMobilePreset}
							isSelected={activePresetId === activeMobilePreset.id}
							isApplying={activeApplyingId === activeMobilePreset.id}
							compactMode={compactMode}
							onSelect={handleCardClick}
						/>
					</div>
				</div>
			) : (
				<div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
					{SOVEREIGN_PRESETS.map((preset) => (
						<SovereignPresetCardItem
							key={preset.id}
							preset={preset}
							isSelected={activePresetId === preset.id}
							isApplying={activeApplyingId === preset.id}
							compactMode={compactMode}
							onSelect={handleCardClick}
						/>
					))}
				</div>
			)}

			<SovereignPresetConfirmModal
				confirmingPreset={confirmingPreset}
				currentPresetId={activePresetId}
				isApplying={activeApplyingId !== null}
				onClose={() => setConfirmingPreset(null)}
				onConfirm={(preset, options) =>
					void executeApplyPreset(preset.id, options)
				}
			/>
		</div>
	);
}
