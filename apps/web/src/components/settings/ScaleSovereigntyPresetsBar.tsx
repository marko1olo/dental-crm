/**
 * apps/web/src/components/settings/ScaleSovereigntyPresetsBar.tsx
 *
 * Стартовые профили масштаба («Личная практика», «Небольшая клиника», «Клиника или сеть»):
 *  1. Личная практика (1–2 кресла, один врач или с ассистентом).
 *  2. Небольшая клиника (2–4 кресла, команда врачей).
 *  3. Клиника или сеть (несколько кабинетов или филиалов).
 *
 * Mandate 8b: Строго <= 800 строк (текущий объем ~220 строк).
 * Mandate 8d: Ноль мультяшных эмодзи (строго Lucide иконки).
 * Mandate 8e / 8s: Scale Sovereignty (от одного кресла до сети клиник без тупиков).
 */

import { type SovereignScalePresetId } from "@dental/shared";
import {
	Building2,
	CheckCircle2,
	Flame,
	Info,
	Layers,
	Loader2,
	Network,
	Sparkles,
	User,
	X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useIsMobile } from "../../hooks/useIsMobile";
import {
	CLINIC_PROFILE_ARCHETYPES,
	CLINIC_PROFILE_FLEXIBILITY_NOTE,
} from "../../lib/clinicProfileCatalog";
import { useAppStore } from "../../store/appStore";
import { useOnboardingStore } from "../../store/onboardingStore";
import { useSettingsStore } from "../../store/settingsStore";
import { clinicProfileDraftFromProfile } from "../../utils/clinicProfileUtils";
import { DenteButton, DenteSegmented } from "../ui";
import {
	useWorkspaceProfileStore,
	type WorkspaceFeatureFlags,
} from "../../hooks/useWorkspaceProfile";
import {
	applyScalePresetStores,
	buildScalePresetAppliedMessage,
	patchClinicScalePresetRequest,
	type ExtraChairsConflictDetails,
} from "../onboarding/scalePresetsModules/scalePresetsStoreApplier";
import {
	SovereignPresetConfirmModal,
	type ScalePresetApplyOptions,
} from "../onboarding/scalePresetsModules/SovereignPresetConfirmModal";
import { SOVEREIGN_PRESETS } from "../onboarding/scalePresetsModules/scalePresetsTypesAndConstants";
import { actionFailureToast } from "../../lib/panelStateText";
import { showToast } from "../GlobalToast";
import { useShallow } from "zustand/react/shallow";

export interface ScalePresetOption {
	id: "solo_therapist" | "family_clinic" | "enterprise";
	title: string;
	mobileLabel: string;
	subtitle: string;
	badge: string;
	icon: React.ComponentType<{ size?: number; className?: string }>;
	targetAudience: string;
	chairsCount: string;
	keyFeatures: string[];
	excludedFeatures?: string[];
	customFlags: Partial<WorkspaceFeatureFlags>;
}

export const SCALE_PRESETS: ScalePresetOption[] = [
	{
		id: "solo_therapist",
		title: CLINIC_PROFILE_ARCHETYPES.solo_doctor.title,
		mobileLabel: CLINIC_PROFILE_ARCHETYPES.solo_doctor.mobileLabel,
		subtitle: CLINIC_PROFILE_ARCHETYPES.solo_doctor.subtitle,
		badge: CLINIC_PROFILE_ARCHETYPES.solo_doctor.badge,
		icon: User,
		targetAudience: CLINIC_PROFILE_ARCHETYPES.solo_doctor.recommendationText,
		chairsCount: CLINIC_PROFILE_ARCHETYPES.solo_doctor.chairsRangeLabel,
		keyFeatures: [
			"Приём пациентов и зубная формула",
			"Быстрый расчёт и планы лечения",
			"Медицинская карта и печать согласий",
			"Простой календарь с возможностью добавить кресла",
		],
		excludedFeatures: [
			"Без лишних складских разделов",
			"Без зарплатных ведомостей",
			"Без воронки маркетинга и обращений",
		],
		customFlags: {
			hasAssistants: false,
			hasMultipleChairs: false,
			hasDentalLab: false,
			hasInsuranceCoPay: false,
			hasPayrollModule: false,
			hasMarketingModule: false,
			hasAnalyticsModule: false,
			hasInventoryModule: false,
			hasOrthodontics: false,
			hasGnathology: false,
			hasTasks: false,
			hasCsoScanner: false,
			hasLeadsKanban: false,
			hasOmnichannel: false,
			hasClinicalRules: false,
			hasEngineeringStatus: false,
			numberOfDoctors: 1,
		},
	},
	{
		id: "family_clinic",
		title: CLINIC_PROFILE_ARCHETYPES.standard_clinic.title,
		mobileLabel: CLINIC_PROFILE_ARCHETYPES.standard_clinic.mobileLabel,
		subtitle: CLINIC_PROFILE_ARCHETYPES.standard_clinic.subtitle,
		badge: CLINIC_PROFILE_ARCHETYPES.standard_clinic.badge,
		icon: Building2,
		targetAudience: CLINIC_PROFILE_ARCHETYPES.standard_clinic.recommendationText,
		chairsCount: CLINIC_PROFILE_ARCHETYPES.standard_clinic.chairsRangeLabel,
		keyFeatures: [
			"Сетка расписания по креслам и врачам",
			"Касса и расчёты с пациентами",
			"Складской учёт материалов и остатков",
			"Зарплаты и комиссии персонала",
			"WhatsApp и SMS напоминания о визитах",
		],
		excludedFeatures: [
			"Без сложных контакт-центров",
			"Без многофилиальной маршрутизации",
		],
		customFlags: {
			hasAssistants: true,
			hasMultipleChairs: true,
			hasDentalLab: true,
			hasInsuranceCoPay: true,
			hasInstallments: true,
			hasOrthodontics: true,
			hasTasks: true,
			hasReclamations: true,
			hasPediatricMode: true,
			hasPayrollModule: true,
			hasMarketingModule: true,
			hasAnalyticsModule: true,
			hasInventoryModule: true,
			hasOmnichannel: true,
			hasClinicalRules: true,
			numberOfDoctors: 4,
		},
	},
	{
		id: "enterprise",
		title: CLINIC_PROFILE_ARCHETYPES.network_center.title,
		mobileLabel: CLINIC_PROFILE_ARCHETYPES.network_center.mobileLabel,
		subtitle: CLINIC_PROFILE_ARCHETYPES.network_center.subtitle,
		badge: CLINIC_PROFILE_ARCHETYPES.network_center.badge,
		icon: Network,
		targetAudience: CLINIC_PROFILE_ARCHETYPES.network_center.recommendationText,
		chairsCount: CLINIC_PROFILE_ARCHETYPES.network_center.chairsRangeLabel,
		keyFeatures: [
			"Несколько филиалов и общий контакт-центр",
			"Стерилизационная и журналы автоклавирования",
			"Воронка обращений",
			"Клинические протоколы и журнал действий",
			"Лабораторные наряд-заказы и сроки",
		],
		customFlags: {
			hasAssistants: true,
			hasMultipleChairs: true,
			hasDentalLab: true,
			hasInsuranceCoPay: true,
			hasInstallments: true,
			hasOrthodontics: true,
			hasGnathology: true,
			hasTasks: true,
			hasReclamations: true,
			hasPediatricMode: true,
			hasPayrollModule: true,
			hasMarketingModule: true,
			hasAnalyticsModule: true,
			hasInventoryModule: true,
			hasCsoScanner: true,
			hasLeadsKanban: true,
			hasOmnichannel: true,
			hasClinicalRules: true,
			hasEngineeringStatus: true,
			numberOfDoctors: 10,
		},
	},
];

const SCALE_ID_BY_WORKSPACE_ID: Readonly<Record<ScalePresetOption["id"], SovereignScalePresetId>> = {
	solo_therapist: "solo_doctor",
	family_clinic: "standard_clinic",
	enterprise: "network_center",
};

export function ScaleSovereigntyPresetsBar() {
	const store = useWorkspaceProfileStore(useShallow((s) => s));
	const { profile, setOperationalMode, updateProfile, updateSchedule } =
		useOnboardingStore(
			useShallow((s) => ({
				profile: s.profile,
				setOperationalMode: s.setOperationalMode,
				updateProfile: s.updateProfile,
				updateSchedule: s.updateSchedule,
			})),
		);
	const isMobile = useIsMobile(768);
	const [applyingId, setApplyingId] = useState<string | null>(null);
	const [confirmingScaleId, setConfirmingScaleId] = useState<SovereignScalePresetId | null>(null);
	const [extraChairsConflict, setExtraChairsConflict] =
		useState<ExtraChairsConflictDetails | null>(null);
	const [preservedNotice, setPreservedNotice] = useState<string | null>(null);

	const activePresetId =
		store.workspacePreset === "solo"
			? "solo_therapist"
			: store.workspacePreset === "clinic"
				? "family_clinic"
				: store.workspacePreset;
	const clinicMode = useSettingsStore((s) => s.clinicMode);
	const currentScaleId: SovereignScalePresetId | null =
		clinicMode === "one_chair"
			? null
			: activePresetId === "solo_therapist"
				? "solo_doctor"
				: activePresetId === "enterprise"
					? "network_center"
					: "standard_clinic";
	const [mobileSelectedId, setMobileSelectedId] = useState<ScalePresetOption["id"]>(
		activePresetId === "solo_therapist" ||
			activePresetId === "family_clinic" ||
			activePresetId === "enterprise"
			? activePresetId
			: "solo_therapist",
	);

	useEffect(() => {
		if (
			activePresetId === "solo_therapist" ||
			activePresetId === "family_clinic" ||
			activePresetId === "enterprise"
		) {
			setMobileSelectedId(activePresetId);
		}
	}, [activePresetId]);

	const closeConfirmModal = () => {
		setConfirmingScaleId(null);
		setExtraChairsConflict(null);
	};

	const executeApplyPreset = async (
		scaleId: SovereignScalePresetId,
		options: ScalePresetApplyOptions,
	) => {
		setApplyingId(scaleId);
		try {
			const result = await patchClinicScalePresetRequest(
				{
					preset: scaleId,
					confirmResetExtraChairs: options.confirmResetExtraChairs,
					deactivateExtraChairs: options.deactivateExtraChairs,
					applySchedule: options.applySchedule,
					hideUnlistedModules: options.hideUnlistedModules,
				},
				"ScaleSovereigntyPresetsBar",
			);

			if (!result.ok) {
				if (result.kind === "extra_chairs_conflict") {
					setExtraChairsConflict(result.conflict);
					return;
				}
				showToast(result.message, "error");
				return;
			}

			const { serverMeta } = result;
			const targetMode =
				scaleId === "solo_doctor"
					? "solo_doctor"
					: scaleId === "network_center"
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
				if (typeof appStore.setClinicProfileDraft === "function") {
					appStore.setClinicProfileDraft(
						clinicProfileDraftFromProfile({
							...appStore.dashboard.clinicSettings.profile,
							mode: targetMode,
						}),
					);
				}
			}

			await applyScalePresetStores(scaleId, {
				clinicName: profile.clinicName,
				applySchedule: options.applySchedule,
				hideUnlistedModules: options.hideUnlistedModules,
				skipToast: true,
				setOperationalMode,
				updateProfile,
				updateSchedule,
			});

			const notice = buildScalePresetAppliedMessage(scaleId, serverMeta);
			setPreservedNotice(notice.tone === "info" ? notice.message : null);
			showToast(notice.message, notice.tone);
			closeConfirmModal();
		} catch (error) {
			const errStatus =
				typeof error === "object" &&
				error !== null &&
				"status" in error &&
				typeof error.status === "number"
					? error.status
					: null;
			showToast(
				actionFailureToast("Ошибка переключения масштаба", errStatus),
				"error",
			);
		} finally {
			setApplyingId(null);
		}
	};

	const handleApplyPreset = (preset: ScalePresetOption) => {
		setExtraChairsConflict(null);
		setConfirmingScaleId(SCALE_ID_BY_WORKSPACE_ID[preset.id]);
	};

	const renderPresetCard = (preset: ScalePresetOption) => {
		const Icon = preset.icon;
		const mappedScaleId = SCALE_ID_BY_WORKSPACE_ID[preset.id];
		const isActive = currentScaleId !== null && activePresetId === preset.id;
		const isApplying = applyingId === mappedScaleId;

		return (
			<div
				key={preset.id}
				className={`relative flex flex-col justify-between p-4 rounded-xl border transition-all ${
					isActive
						? "bg-[var(--paper-card)] border-[var(--primary)] shadow-xs"
						: "bg-[var(--paper-card)] border-[var(--line)] hover:border-[var(--line-strong)]"
				}`}
			>
				<div>
					<div className="flex items-start gap-2.5 mb-2.5">
						<div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink-muted)]">
							<Icon size={18} />
						</div>
						<div className="min-w-0 flex-1">
							<h4 className="m-0 text-sm font-bold text-[var(--ink)] leading-snug">
								{preset.title}
							</h4>
							<div className="text-xs text-[var(--ink-muted)] mt-0.5 leading-snug">
								{preset.subtitle}
							</div>
						</div>
					</div>

					<p className="m-0 mb-3 text-xs text-[var(--ink-muted)] leading-snug">
						{preset.targetAudience}
					</p>

					<div className="space-y-1 mb-3 text-xs">
						{preset.keyFeatures.map((feat) => (
							<div
								key={feat}
								className="flex items-start gap-1.5 text-[var(--ink)] text-xs leading-snug"
							>
								<CheckCircle2
									size={13}
									className="text-[var(--primary-text)] shrink-0 mt-0.5"
								/>
								<span>{feat}</span>
							</div>
						))}
					</div>

					{preset.excludedFeatures && (
						<div className="space-y-1 mb-4 text-xs opacity-75">
							{preset.excludedFeatures.map((feat) => (
								<div
									key={feat}
									className="flex items-start gap-1.5 text-[var(--ink-muted)] text-xs leading-snug"
								>
									<span className="text-[var(--ink-muted)] font-bold shrink-0">
										—
									</span>
									<span>{feat}</span>
								</div>
							))}
						</div>
					)}
				</div>

				<DenteButton
					type="button"
					variant="secondary"
					onClick={() => handleApplyPreset(preset)}
					disabled={isActive || isApplying}
					className={`w-full mt-2 max-md:min-h-[44px] ${
						isActive
							? "bg-[var(--primary-soft)] text-[var(--primary-text)] border-transparent"
							: "text-[var(--ink)] hover:bg-[var(--paper-soft)]"
					}`}
				>
					{isApplying ? (
						<>
							<Loader2 size={14} className="w-4 h-4 animate-spin" />
							<span>Применяем</span>
						</>
					) : isActive ? (
						<>
							<CheckCircle2 size={14} className="w-4 h-4 text-[var(--primary-text)]" />
							<span>Выбран</span>
						</>
					) : (
						<>
							<Flame size={14} className="w-4 h-4" />
							<span>Выбрать профиль</span>
						</>
					)}
				</DenteButton>
			</div>
		);
	};

	const activeMobilePreset =
		SCALE_PRESETS.find((preset) => preset.id === mobileSelectedId) ?? SCALE_PRESETS[0];

	return (
		<div className="mb-6 rounded-2xl border border-[var(--line)] bg-[var(--paper-soft)] p-4 sm:p-5">
			<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4 pb-3 border-b border-[var(--line)]">
				<div className="flex items-start gap-2.5">
					<div className="w-8 h-8 shrink-0 rounded-xl bg-[var(--paper-card)] border border-[var(--line-subtle)] text-[var(--primary-text)] flex items-center justify-center mt-0.5">
						<Sparkles size={18} />
					</div>
					<div>
						<h3 className="m-0 text-base font-semibold text-[var(--ink)]">
							Стартовый профиль клиники
						</h3>
						<p className="m-0 text-xs text-[var(--ink-muted)] mt-0.5">
							{CLINIC_PROFILE_FLEXIBILITY_NOTE}
						</p>
					</div>
				</div>
			</div>

			{preservedNotice && (
				<div
					role="status"
					className="mb-3 flex items-start gap-2 rounded-xl border border-[var(--line)] bg-[var(--paper-card)] px-3 py-2.5 text-xs text-[var(--ink)]"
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

			{isMobile && activeMobilePreset ? (
				<div className="space-y-3" data-testid="scale-presets-bar-mobile-segmented">
					<DenteSegmented
						fullWidth
						mobileLayout="grid3"
						ariaLabel="Выбор стартового профиля клиники"
						value={mobileSelectedId}
						onChange={setMobileSelectedId}
						options={SCALE_PRESETS.map((preset) => ({
							value: preset.id,
							label: preset.mobileLabel,
							testId: `scale-bar-segment-${preset.id}`,
						}))}
					/>
					{renderPresetCard(activeMobilePreset)}
				</div>
			) : (
				<div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
					{SCALE_PRESETS.map(renderPresetCard)}
				</div>
			)}

			<SovereignPresetConfirmModal
				confirmingPreset={
					confirmingScaleId
						? SOVEREIGN_PRESETS.find((p) => p.id === confirmingScaleId) ?? null
						: null
				}
				currentPresetId={currentScaleId}
				extraChairsConflict={extraChairsConflict}
				isApplying={applyingId !== null}
				onClose={closeConfirmModal}
				onConfirm={(preset, options) => void executeApplyPreset(preset.id, options)}
			/>
		</div>
	);
}
