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

import React, { useState } from "react";
import { Sparkles } from "lucide-react";
import { generateUuidV7 } from "@dental/shared";
import { useOnboardingStore } from "../../store/onboardingStore";
import { useAppStore } from "../../store/appStore";
import { useSettingsStore } from "../../store/settingsStore";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders";
import { clientLogger } from "../../services/logging/clientLogger";
import { clinicProfileDraftFromProfile } from "../../utils/clinicProfileUtils";
import { showToast } from "../GlobalToast";
import {
	SOVEREIGN_PRESETS,
	type SovereignPresetDefinition,
	type SovereignPresetId,
} from "./scalePresetsModules/scalePresetsTypesAndConstants";
import { SovereignPresetCardItem } from "./scalePresetsModules/SovereignPresetCardItem";
import { SovereignPresetConfirmModal } from "./scalePresetsModules/SovereignPresetConfirmModal";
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

	const activePresetId: SovereignPresetId =
		effectiveMode === "solo_doctor" || effectiveMode === "one_chair"
			? "solo_doctor"
			: effectiveMode === "network_clinic"
				? "network_center"
				: "standard_clinic";

	const executeApplyPreset = async (
		presetId: SovereignPresetId,
		confirmResetExtraChairs: boolean,
	) => {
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
			showToast(`Формат «${preset.title}» уже активен в вашей клинике`, "info");
			return;
		}
		setConfirmingPreset(preset);
	};

	return (
		<div className="sovereign-presets-wrapper my-3" data-testid="sovereign-presets-card">
			{!hideHeader && (
				<div className="flex items-center justify-between gap-3 mb-3">
					<div className="flex items-center gap-2 min-w-0">
						<div className="w-7 h-7 rounded-lg bg-teal-500/10 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0">
							<Sparkles size={16} aria-hidden="true" />
						</div>
						<div className="min-w-0">
							<h4 className="m-0 text-sm font-bold text-[var(--ink)] flex flex-wrap items-center gap-2">
								<span>Быстрый старт профиля клиники</span>
								<span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-[var(--primary-soft)] text-[var(--primary-text)] whitespace-nowrap shrink-0">
									Готовые пресеты
								</span>
							</h4>
							<p className="m-0 text-xs text-[var(--muted)]">
								Автоматическая настройка кресел, расписания, кассы и протоколов под масштаб клиники
							</p>
						</div>
					</div>
				</div>
			)}

			<div className="grid grid-cols-1 md:grid-cols-3 gap-3">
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

			<SovereignPresetConfirmModal
				confirmingPreset={confirmingPreset}
				currentPresetId={activePresetId}
				isApplying={activeApplyingId !== null}
				onClose={() => setConfirmingPreset(null)}
				onConfirm={(preset, confirmResetExtraChairs) =>
					void executeApplyPreset(preset.id, confirmResetExtraChairs)
				}
			/>
		</div>
	);
}
