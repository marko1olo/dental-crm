/**
 * apps/web/src/components/onboarding/SovereignScalePresetsCard.tsx
 *
 * 3-Click Sovereign Scale Presets (Личная практика, Небольшая клиника, Клиника или сеть).
 * Authorities:
 * - Mandate 8e: Doctor Autonomy (Zero barriers to solo doctors).
 * - Mandate 8d: Zero cartoon emojis, strictly Lucide SVG icons.
 * - Mandate 8n / 08U: Non-destructive orthogonal clinic presets.
 */

import React, { useEffect, useState } from "react";
import { Info, Sparkles, X } from "lucide-react";
import { useIsMobile } from "../../hooks/useIsMobile";
import { CLINIC_PROFILE_FLEXIBILITY_NOTE } from "../../lib/clinicProfileCatalog";
import { useOnboardingStore } from "../../store/onboardingStore";
import { useAppStore } from "../../store/appStore";
import { useSettingsStore } from "../../store/settingsStore";
import { clientLogger } from "../../services/logging/clientLogger";
import { clinicProfileDraftFromProfile } from "../../utils/clinicProfileUtils";
import { showToast } from "../GlobalToast";
import { DenteButton, DenteSegmented } from "../ui";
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
import {
	applyScalePresetStores,
	buildScalePresetAppliedMessage,
	patchClinicScalePresetRequest,
	type ExtraChairsConflictDetails,
} from "./scalePresetsModules/scalePresetsStoreApplier";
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
	const [extraChairsConflict, setExtraChairsConflict] =
		useState<ExtraChairsConflictDetails | null>(null);
	const [preservedNotice, setPreservedNotice] = useState<string | null>(null);

	const storedClinicMode =
		useSettingsStore((s) => s.clinicMode) ??
		useSettingsStore.getState().clinicMode;
	const dashboardClinicMode = useAppStore(
		(s) => s.dashboard?.clinicSettings?.profile?.mode,
	);

	const effectiveMode =
		storedClinicMode ?? dashboardClinicMode ?? profile.mode ?? "small_clinic";

	const isMobile = useIsMobile(768);
	// 08U: one_chair (1 кабинет с командой) ≠ solo_doctor (личный приём без команды).
	const activePresetId: SovereignPresetId | null =
		effectiveMode === "solo_doctor"
			? "solo_doctor"
			: effectiveMode === "one_chair"
				? null
				: effectiveMode === "network_clinic"
					? "network_center"
					: "standard_clinic";
	const [mobileSelectedPresetId, setMobileSelectedPresetId] =
		useState<SovereignPresetId>(activePresetId ?? "solo_doctor");
	const isOneChairCustomMode = effectiveMode === "one_chair" && activePresetId === null;

	useEffect(() => {
		if (activePresetId) {
			setMobileSelectedPresetId(activePresetId);
		}
	}, [activePresetId]);

	const closeConfirmModal = () => {
		setConfirmingPreset(null);
		setExtraChairsConflict(null);
	};

	const executeApplyPreset = async (
		presetId: SovereignPresetId,
		options: ScalePresetApplyOptions,
	) => {
		const {
			confirmResetExtraChairs,
			deactivateExtraChairs,
			applySchedule,
			hideUnlistedModules,
		} = options;
		setActiveApplyingId(presetId);
		try {
			const result = await patchClinicScalePresetRequest(
				{
					preset: presetId,
					confirmResetExtraChairs,
					deactivateExtraChairs,
					applySchedule,
					hideUnlistedModules,
				},
				"SovereignScalePresetsCard",
			);

			if (!result.ok) {
				if (result.kind === "extra_chairs_conflict") {
					setExtraChairsConflict(result.conflict);
					return;
				}
				showToast(result.message, "error");
				return;
			}

			const { serverMeta, updatedSettings } = result;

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
				skipToast: true,
				setOperationalMode,
				updateProfile,
				updateSchedule,
			});

			const notice = buildScalePresetAppliedMessage(presetId, serverMeta);
			setPreservedNotice(notice.tone === "info" ? notice.message : null);
			showToast(notice.message, notice.tone);

			onPresetApplied?.(presetId);
			closeConfirmModal();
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
		setExtraChairsConflict(null);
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

			{preservedNotice && (
				<div
					role="status"
					data-testid="scale-preset-preserved-notice"
					className="mb-3 flex items-start gap-2 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2.5 text-xs text-[var(--ink)]"
				>
					<Info size={15} className="text-[var(--primary-text)] shrink-0 mt-0.5" aria-hidden="true" />
					<p className="m-0 flex-1 min-w-0 leading-snug">{preservedNotice}</p>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						aria-label="Скрыть уведомление"
						leftIcon={<X size={14} aria-hidden="true" />}
						onClick={() => setPreservedNotice(null)}
						className="shrink-0 h-7 w-7 p-0 max-md:min-h-[44px] max-md:min-w-[44px]"
					/>
				</div>
			)}

			{isOneChairCustomMode && (
				<div
					role="status"
					data-testid="scale-preset-one-chair-notice"
					className="mb-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2 text-xs text-[var(--ink-muted)]"
				>
					Текущий режим: <strong className="font-semibold text-[var(--ink)]">1 кресло с командой</strong> (настроено вручную). Выберите профиль ниже, чтобы переключить стартовый набор.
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
				extraChairsConflict={extraChairsConflict}
				isApplying={activeApplyingId !== null}
				onClose={closeConfirmModal}
				onConfirm={(preset, options) =>
					void executeApplyPreset(preset.id, options)
				}
			/>
		</div>
	);
}
