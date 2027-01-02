import React, { useCallback, useEffect, useState } from "react";
import {
	DEFAULT_CLINIC_TIMEZONE,
	DEFAULT_SCHEDULE_DRAFT,
	STARTER_15_ESSENTIAL_DENTAL_SERVICES,
	type ClinicPublicLookupResponse,
	type OnboardingV2CompleteBody,
} from "@dental/shared";
import { CLINIC_MATERIAL_STACK_SETTING_KEY } from "@dental/shared/settings";
import { ArrowLeft, ArrowRight, Sparkles, Zap } from "lucide-react";
import { getCachedActiveStaffUser } from "../../../services/offline/offlineStorage";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	safeLocalStorageGetItem,
	safeLocalStorageSetItem,
} from "../../../lib/safeLocalStorage";
import { setupInitClinicApi } from "../../../services/authApi";
import {
	clinicQueryKeys,
	resolveActiveClinicQueryOrgId,
	useSafeClinicQueryClient,
} from "../../../lib/query/index.js";
import { saveSettingsBatchItemsApi } from "../../../services/settingsApi";
import { useAppStore } from "../../../store/appStore";
import { useWorkspaceProfileStore } from "../../../hooks/useWorkspaceProfile";
import { clientLogger } from "../../../services/logging/clientLogger";
import { detectBrowserClinicTimezone } from "../../../utils/browserTimezone";
import { startDoctorTour } from "../../../components/workspace/DoctorClinicalTrainingTour";
import { resolveQuestTrackForRole } from "../../../components/workspace/trainingTourModules/questCatalogTracks";
import { showToast } from "../../../components/GlobalToast";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { DenteBadge, DenteButton, ResponsiveModalSurface } from "../../../components/ui";
import {
	ClinicLaunchStep1Profile,
} from "./ClinicLaunchStep1Profile";
import { ClinicLaunchStep2Services } from "./ClinicLaunchStep2Services";
import {
	ClinicLaunchStep3TeamAndLaunch,
	ClinicLaunchSuccessScreen,
	type DetectedHardwareSummary,
} from "./ClinicLaunchStep3TeamAndLaunch";
import { ClinicLaunchWizardForkScreen } from "./ClinicLaunchWizardForkScreen";
import { PreLoginTopologyStep } from "./PreLoginTopologyStep";
import {
	getTopologyModeLabel,
	readSavedTopologyProfile,
} from "./preLoginTopologyStorage";
import { inferRussianTimezoneFromClinicRequisites } from "./onboardingV2Api";
import type {
	LaunchScaleMode,
	OnboardingV2AiPreviewResponse,
	OnboardingV2CompleteResponse,
	WizardChairDraft,
	WizardEditableService,
	WizardProfileDraft,
	WizardScheduleDraft,
	WizardScreen,
	WizardStaffInviteDraft,
} from "./onboardingV2Types";
import {
	useClinicInnLookupMutation,
	useCompleteOnboardingMutation,
	useOnboardingAiPreviewMutation,
	usePatchOnboardingProgressMutation,
	useTrainingSandboxMutations,
} from "./useOnboardingV2Queries";
import {
	buildInitialEditableServices,
	parseClinicLaunchPrompt,
	type ClinicSpecialtyFilter,
} from "./wizardAiPreviewParser";
import {
	EMPTY_MATERIAL_STACK_DRAFT,
	buildClinicMaterialStackPayload,
	hasAnyMaterialStackDraftValue,
	type ClinicMaterialStackDraft,
	type ClinicMaterialStackFieldKey,
} from "../sections/clinical/clinicMaterialStackForm.js";

export const LAUNCH_WIZARD_COLLAPSED_STORAGE_KEY = "dente_launch_wizard_collapsed";

export interface ClinicLaunchWizardProps {
	readonly open?: boolean | undefined;
	readonly onClose: () => void;
	readonly onFinished?: ((result: OnboardingV2CompleteResponse) => void) | undefined;
	readonly initialScreen?: WizardScreen | undefined;
}

function resolveDefaultClinicName(mode: LaunchScaleMode): string {
	if (mode === "solo_doctor") {
		const cached = getCachedActiveStaffUser();
		const fullName =
			cached && typeof cached === "object" && "fullName" in cached && typeof cached.fullName === "string"
				? cached.fullName.trim()
				: "";
		const surname = fullName.split(/\s+/)[0] || "";
		if (surname && !["доктор", "главврач", "владелец", "owner"].includes(surname.toLowerCase())) {
			return `Кабинет доктора ${surname}`;
		}
		return "Кабинет доктора";
	}
	return "Стоматологическая клиника";
}

function buildDefaultChairsForScale(mode: LaunchScaleMode): WizardChairDraft[] {
	if (mode === "solo_doctor") {
		return [{ id: "chair-1", name: "Кабинет 1 (Терапия)", roomNumber: "1" }];
	}
	if (mode === "small_clinic") {
		return [
			{ id: "chair-1", name: "Кресло 1 (Терапия)", roomNumber: "1" },
			{ id: "chair-2", name: "Кресло 2 (Хирургия)", roomNumber: "2" },
		];
	}
	return [
		{ id: "chair-1", name: "Кресло 1 (Терапия)", roomNumber: "1" },
		{ id: "chair-2", name: "Кресло 2 (Хирургия)", roomNumber: "2" },
		{ id: "chair-3", name: "Кресло 3 (Ортопедия)", roomNumber: "3" },
		{ id: "chair-4", name: "Кресло 4 (Ортодонтия)", roomNumber: "4" },
	];
}

const PRESERVED_CORE_SERVICE_CODES = new Set<string>(
	STARTER_15_ESSENTIAL_DENTAL_SERVICES.filter(
		(svc) => svc.category === "consultation" || svc.category === "imaging",
	).map((svc) => svc.code),
);

export function toggleSpecialtyPreservingManualServices(
	prevServices: readonly WizardEditableService[],
	spec: ClinicSpecialtyFilter,
	wasSelected: boolean,
): WizardEditableService[] {
	return prevServices.map((svc) => {
		if (PRESERVED_CORE_SERVICE_CODES.has(svc.code) || svc.category === "consultation") {
			return svc.selected ? svc : { ...svc, selected: true };
		}
		if (svc.category !== spec) {
			return svc;
		}
		return { ...svc, selected: !wasSelected };
	});
}

export function buildClinicLaunchSchedulePayload(schedule: WizardScheduleDraft): {
	readonly workdayStart: string;
	readonly workdayEnd: string;
	readonly workingDays: number[];
	readonly defaultVisitMinutes: number;
} {
	return {
		workdayStart: schedule.workdayStart,
		workdayEnd: schedule.workdayEnd,
		workingDays: [...schedule.workingDays],
		defaultVisitMinutes: schedule.defaultVisitMinutes,
	};
}

export function shouldRedirectQuickStartToSetupInit(staffToken: string | null | undefined): boolean {
	return !staffToken || !staffToken.trim();
}

export function buildClinicLaunchCompletePayload(params: {
	readonly scaleMode: LaunchScaleMode;
	readonly profile: WizardProfileDraft;
	readonly chairs: readonly WizardChairDraft[];
	readonly schedule?: WizardScheduleDraft | undefined;
	readonly services: readonly WizardEditableService[];
	readonly staff: readonly WizardStaffInviteDraft[];
	readonly fallbackClinicName?: string | undefined;
}): OnboardingV2CompleteBody {
	const clinicName =
		params.profile.name.trim() ||
		params.fallbackClinicName?.trim() ||
		resolveDefaultClinicName(params.scaleMode);
	const selectedServicesList = params.services
		.filter((s) => s.selected)
		.map((s) => ({
			code: s.code,
			title: s.title,
			category: s.category,
			specialty: s.specialty,
			basePriceKopecks: s.basePriceKopecks,
			durationMinutes: s.durationMinutes,
		}));

	return {
		profile: {
			name: clinicName,
			...(params.profile.legalName.trim() ? { legalName: params.profile.legalName.trim() } : {}),
			...(params.profile.inn.trim() ? { inn: params.profile.inn.replace(/\D/g, "") } : {}),
			...(params.profile.kpp.trim() ? { kpp: params.profile.kpp.replace(/\D/g, "") } : {}),
			...(params.profile.ogrn.trim() ? { ogrn: params.profile.ogrn.replace(/\D/g, "") } : {}),
			phone: params.profile.phone.trim(),
			...(params.profile.address.trim() ? { address: params.profile.address.trim() } : {}),
			timezone: params.profile.timezone || DEFAULT_CLINIC_TIMEZONE,
		},
		mode: params.scaleMode,
		chairs: params.chairs.map((c) => ({
			name: c.name.trim() || "Кабинет 1",
			...(c.roomNumber.trim() ? { roomNumber: c.roomNumber.trim() } : {}),
		})),
		...(params.schedule ? { schedule: buildClinicLaunchSchedulePayload(params.schedule) } : {}),
		selectedServices: selectedServicesList,
		staff: params.staff.map((member) => ({
			fullName: member.fullName,
			role: member.role,
			specialty: member.specialty,
			...(member.phone.trim() ? { phone: member.phone.trim() } : {}),
			...(member.email.trim() ? { email: member.email.trim() } : {}),
		})),
	};
}

export const ClinicLaunchWizard: React.FC<ClinicLaunchWizardProps> = ({
	open = true,
	onClose,
	onFinished,
	initialScreen = "fork",
}) => {
	const [screen, setScreen] = useState<WizardScreen>(initialScreen);
	const [savedTopologyMode, setSavedTopologyMode] = useState(
		() => readSavedTopologyProfile()?.mode ?? "solo_local",
	);
	const [scaleMode, setScaleMode] = useState<LaunchScaleMode>("solo_doctor");
	const [selectedSpecialties, setSelectedSpecialties] = useState<ClinicSpecialtyFilter[]>([
		"therapy",
		"hygiene",
	]);
	const [profile, setProfile] = useState<WizardProfileDraft>(() => ({
		name: "",
		legalName: "",
		inn: "",
		kpp: "",
		ogrn: "",
		phone: "",
		address: "",
		timezone: detectBrowserClinicTimezone(),
	}));
	const [schedule, setSchedule] = useState<WizardScheduleDraft>({
		workdayStart: DEFAULT_SCHEDULE_DRAFT.workdayStart,
		workdayEnd: DEFAULT_SCHEDULE_DRAFT.workdayEnd,
		workingDays: [...DEFAULT_SCHEDULE_DRAFT.workingDays],
		defaultVisitMinutes: DEFAULT_SCHEDULE_DRAFT.defaultVisitMinutes,
	});
	const [chairs, setChairs] = useState<WizardChairDraft[]>(() => buildDefaultChairsForScale("solo_doctor"));
	const [services, setServices] = useState<WizardEditableService[]>(() =>
		buildInitialEditableServices(["therapy", "hygiene"]),
	);
	const [staff, setStaff] = useState<WizardStaffInviteDraft[]>([]);
	const [materialStackDraft, setMaterialStackDraft] = useState<ClinicMaterialStackDraft>(
		EMPTY_MATERIAL_STACK_DRAFT,
	);

	const [aiPromptText, setAiPromptText] = useState("");
	const [aiPreviewResult, setAiPreviewResult] = useState<OnboardingV2AiPreviewResponse | null>(null);
	const [aiPreviewError, setAiPreviewError] = useState<string | null>(null);

	const [lookupResponse, setLookupResponse] = useState<ClinicPublicLookupResponse | null>(null);
	const [lookupError, setLookupError] = useState<string | null>(null);
	const [submitError, setSubmitError] = useState<string | null>(null);
	const [completeResult, setCompleteResult] = useState<OnboardingV2CompleteResponse | null>(null);
	const [credentialsCopied, setCredentialsCopied] = useState(false);
	const [confirmClosePinsOpen, setConfirmClosePinsOpen] = useState(false);

	const [detectedLegacyCrmName, setDetectedLegacyCrmName] = useState<string | null>(null);
	const [detectedHardware, setDetectedHardware] = useState<DetectedHardwareSummary[]>([]);
	const [setupInitEmail, setSetupInitEmail] = useState("");
	const [setupInitPassword, setSetupInitPassword] = useState("");
	const [setupInitOwnerName, setSetupInitOwnerName] = useState("");
	const [setupInitOwnerPin, setSetupInitOwnerPin] = useState("");
	const [isRunningSetupInit, setIsRunningSetupInit] = useState(false);
	const [setupInitError, setSetupInitError] = useState<string | null>(null);
	const [setupInitDoneOrgId, setSetupInitDoneOrgId] = useState<string | null>(null);
	const [autoOpenSetupInit, setAutoOpenSetupInit] = useState(false);

	const queryClient = useSafeClinicQueryClient();
	const aiPreviewMutation = useOnboardingAiPreviewMutation();
	const innLookupMutation = useClinicInnLookupMutation();
	const completeMutation = useCompleteOnboardingMutation();
	const patchProgressMutation = usePatchOnboardingProgressMutation();
	const { activateMutation: activateSandboxMutation } = useTrainingSandboxMutations();

	const setAppView = useAppStore((s) => s.setCurrentView);
	const setClinicProfileDraft = useAppStore((s) => s.setClinicProfileDraft);
	const setFlag = useWorkspaceProfileStore((s) => s.setFlag);

	useEffect(() => {
		if (!open || typeof window === "undefined") return;
		const bridge = window.denteDesktopNative;
		if (!bridge) return;
		let cancelled = false;

		if (typeof bridge.detectLocalLegacyCrms === "function") {
			void bridge
				.detectLocalLegacyCrms()
				.then((found) => {
					if (!cancelled && Array.isArray(found) && found.length > 0) {
						const first = found[0];
						if (first) {
							setDetectedLegacyCrmName(first.titleRu || first.vendor || null);
						}
					}
				})
				.catch((err: unknown) => {
					clientLogger.warn("[ClinicLaunchWizard] detectLocalLegacyCrms failed", err);
				});
		}

		if (typeof bridge.detectDentalHardware === "function") {
			void bridge
				.detectDentalHardware()
				.then((devices) => {
					if (!cancelled && Array.isArray(devices) && devices.length > 0) {
						setDetectedHardware(
							devices.slice(0, 6).map((d) => ({
								presetId: d.presetId,
								name: d.name,
								vendor: d.vendor,
							})),
						);
					}
				})
				.catch((err: unknown) => {
					clientLogger.warn("[ClinicLaunchWizard] detectDentalHardware failed", err);
				});
		}

		return () => {
			cancelled = true;
		};
	}, [open]);

	const hasUncopiedPins =
		screen === "success" &&
		Boolean(
			completeResult?.pendingCredentials?.some(
				(cred) => !cred.redacted && Boolean(cred.tempPin?.trim()),
			),
		) &&
		!credentialsCopied;

	const handleSafeWizardClose = useCallback(
		(onProceed: () => void) => {
			if (hasUncopiedPins && !confirmClosePinsOpen) {
				setConfirmClosePinsOpen(true);
				return;
			}
			setConfirmClosePinsOpen(false);
			onProceed();
		},
		[hasUncopiedPins, confirmClosePinsOpen],
	);

	const handleCollapseWithoutSkip = useCallback(() => {
		handleSafeWizardClose(() => {
			safeLocalStorageSetItem(LAUNCH_WIZARD_COLLAPSED_STORAGE_KEY, "true");
			const hasStaffSession = Boolean(safeLocalStorageGetItem(DENTE_STAFF_TOKEN_KEY));
			if (hasStaffSession) {
				void patchProgressMutation
					.mutateAsync({
						status: "in_progress",
						completedStepsJson: [screen],
					})
					.catch((err: unknown) => {
						clientLogger.warn("[ClinicLaunchWizard] Failed to persist collapsed progress", err);
					});
			}
			onClose();
		});
	}, [handleSafeWizardClose, onClose, patchProgressMutation, screen]);

	const handleChangeScaleMode = (nextMode: LaunchScaleMode) => {
		setScaleMode(nextMode);
		setChairs(buildDefaultChairsForScale(nextMode));
	};

	const handleToggleSpecialty = (spec: ClinicSpecialtyFilter) => {
		const exists = selectedSpecialties.includes(spec);
		const nextSpecs = exists
			? selectedSpecialties.filter((s) => s !== spec)
			: [...selectedSpecialties, spec];
		setSelectedSpecialties(nextSpecs);
		setServices((prev) => toggleSpecialtyPreservingManualServices(prev, spec, exists));
	};

	const handleLookupByInn = async () => {
		setLookupError(null);
		const digits = profile.inn.replace(/\D/g, "");
		if (!digits && !profile.name.trim()) {
			setLookupError("Укажите ИНН или название клиники для поиска реквизитов.");
			return;
		}
		try {
			const res = await innLookupMutation.mutateAsync({
				inn: digits || undefined,
				clinicName: profile.name.trim() || undefined,
			});
			setLookupResponse(res);
			const first = res.suggestions[0];
			if (first?.fields) {
				handleApplyLookupSuggestion(first.fields);
			}
		} catch (err: unknown) {
			setLookupError(
				err instanceof Error ? err.message : "Не удалось получить реквизиты по ИНН.",
			);
		}
	};

	const handleApplyLookupSuggestion = (fields: Record<string, unknown>) => {
		const nextInn = typeof fields.inn === "string" ? fields.inn : profile.inn;
		const nextAddress = typeof fields.address === "string" ? fields.address : profile.address;
		const nextName =
			typeof fields.clinicName === "string" && fields.clinicName.trim()
				? fields.clinicName.trim()
				: typeof fields.legalName === "string" && fields.legalName.trim()
					? fields.legalName.trim()
					: profile.name;
		const nextLegalName =
			typeof fields.legalName === "string" && fields.legalName.trim()
				? fields.legalName.trim()
				: profile.legalName;
		const nextKpp = typeof fields.kpp === "string" ? fields.kpp : profile.kpp;
		const nextOgrn = typeof fields.ogrn === "string" ? fields.ogrn : profile.ogrn;
		const inferredTimezone = inferRussianTimezoneFromClinicRequisites(
			nextInn,
			nextAddress,
			profile.timezone,
		);

		setProfile((prev) => ({
			...prev,
			name: nextName,
			legalName: nextLegalName,
			inn: nextInn,
			kpp: nextKpp,
			ogrn: nextOgrn,
			address: nextAddress,
			timezone: inferredTimezone,
		}));
	};

	const handleRunAiPreview = async () => {
		setAiPreviewError(null);
		if (!aiPromptText.trim()) {
			setAiPreviewError("Опишите клинику одной фразой, например: «Кабинет в Москве, 1 кресло, с 9 до 20».");
			return;
		}
		const parsed = parseClinicLaunchPrompt(aiPromptText);
		try {
			const preview = await aiPreviewMutation.mutateAsync(parsed.aiPreviewRequest);
			setAiPreviewResult(preview);
			setScaleMode(parsed.mode);
			setSelectedSpecialties(parsed.specialties);
			setProfile((prev) => ({
				...prev,
				name: preview.clinicName,
				inn: parsed.inn ?? prev.inn,
				timezone: preview.timezone,
			}));
			setChairs(
				preview.chairs.map((name, idx) => ({
					id: `chair-ai-${idx + 1}`,
					name,
					roomNumber: String(idx + 1),
				})),
			);
			setSchedule((prev) => ({
				...prev,
				workdayStart: `${String(parsed.workStartHour).padStart(2, "0")}:00`,
				workdayEnd: `${String(parsed.workEndHour).padStart(2, "0")}:00`,
			}));
			setStaff(parsed.staff);
		} catch (err: unknown) {
			setAiPreviewError(
				err instanceof Error ? err.message : "Не удалось собрать план настройки.",
			);
		}
	};

	const buildCompletePayload = (overrideScale?: LaunchScaleMode): OnboardingV2CompleteBody => {
		const effectiveMode = overrideScale ?? scaleMode;
		return buildClinicLaunchCompletePayload({
			scaleMode: effectiveMode,
			profile,
			chairs,
			schedule,
			services,
			staff,
		});
	};

	const handleRunInitialClinicSetup = async () => {
		const trimmedClinicName = profile.name.trim() || resolveDefaultClinicName(scaleMode);
		const trimmedEmail = setupInitEmail.trim();
		const trimmedPassword = setupInitPassword.trim();
		const trimmedPin = setupInitOwnerPin.trim();
		if (!trimmedEmail || trimmedPassword.length < 8) {
			setSetupInitError("Укажите почту администратора и пароль не короче 8 символов.");
			return;
		}
		setIsRunningSetupInit(true);
		setSetupInitError(null);
		try {
			const res = await setupInitClinicApi({
				clinicName: trimmedClinicName,
				email: trimmedEmail,
				password: trimmedPassword,
				...(setupInitOwnerName.trim() ? { ownerName: setupInitOwnerName.trim() } : {}),
				...(trimmedPin ? { ownerPin: trimmedPin } : {}),
			});
			safeLocalStorageSetItem(DENTE_CLINIC_TOKEN_KEY, res.clinicToken);
			setSetupInitDoneOrgId(res.organizationId);
			setSetupInitPassword("");
			showToast("Учётная запись клиники создана", "success", 4000);
		} catch (err: unknown) {
			clientLogger.warn("[ClinicLaunchWizard] Initial clinic setup failed", err, {
				module: "ClinicLaunchWizard",
			});
			const msg =
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось выполнить первичную инициализацию клиники. Проверьте данные и повторите попытку.";
			setSetupInitError(msg);
			showToast(msg, "error", 5000);
		} finally {
			setIsRunningSetupInit(false);
		}
	};

	const handleCompleteSubmit = async (overrideScale?: LaunchScaleMode, redirectScheduleImmediately = false) => {
		setSubmitError(null);
		try {
			const payload = buildCompletePayload(overrideScale);
			const result = await completeMutation.mutateAsync(payload);
			setFlag("onboardingCompleted", true);
			setFlag("workspacePreset", result.mode);
			setFlag("hasMultipleChairs", result.chairsCount > 1);
			setFlag("hasAssistants", result.mode !== "solo_doctor");
			setFlag("hasDentalLab", result.mode !== "solo_doctor");
			setFlag("hasPayrollModule", result.mode !== "solo_doctor");
			setFlag("hasMarketingModule", result.mode !== "solo_doctor");
			setFlag("hasAnalyticsModule", result.mode !== "solo_doctor");
			setFlag("hasInventoryModule", true);
			setClinicProfileDraft((prev) => ({
				...prev,
				clinicName: payload.profile.name,
				...(payload.profile.legalName ? { legalName: payload.profile.legalName } : {}),
				...(payload.profile.inn ? { inn: payload.profile.inn } : {}),
				...(payload.profile.kpp ? { kpp: payload.profile.kpp } : {}),
				...(payload.profile.ogrn ? { ogrn: payload.profile.ogrn } : {}),
				...(payload.profile.phone ? { phone: payload.profile.phone } : {}),
				...(payload.profile.address ? { address: payload.profile.address } : {}),
				timezone: payload.profile.timezone || prev.timezone,
				workdayStart: schedule.workdayStart,
				workdayEnd: schedule.workdayEnd,
				workingDays: [...schedule.workingDays],
				defaultVisitMinutes: String(schedule.defaultVisitMinutes),
			}));

			await queryClient.invalidateQueries({
				queryKey: clinicQueryKeys.settings.all(resolveActiveClinicQueryOrgId()),
			});

			showToast("Клиника готова к работе", "success", 3500);
			if (hasAnyMaterialStackDraftValue(materialStackDraft)) {
				try {
					const stackPayload = buildClinicMaterialStackPayload(materialStackDraft);
					await saveSettingsBatchItemsApi(
						[
							{
								scopeType: "org",
								key: CLINIC_MATERIAL_STACK_SETTING_KEY,
								value: stackPayload,
							},
						],
						"onboarding_wizard",
					);
					await queryClient.invalidateQueries({
						queryKey: clinicQueryKeys.settings.all(resolveActiveClinicQueryOrgId()),
					});
				} catch (stackErr: unknown) {
					clientLogger.warn(
						"[ClinicLaunchWizard] Failed to persist optional clinic material stack after onboarding",
						stackErr,
						{ module: "ClinicLaunchWizard" },
					);
					showToast(
						"Клиника запущена, но материалы клиники не сохранились. Заполнить их можно в разделе «Настройки → Медкарта и прайс-лист».",
						"warning",
						6000,
					);
				}
			}
			onFinished?.(result);
			if (redirectScheduleImmediately) {
				setAppView("schedule");
				navigateClinicHash({ view: "schedule", preserveParams: true });
				onClose();
				return;
			}
			setCredentialsCopied(false);
			setConfirmClosePinsOpen(false);
			setCompleteResult(result);
			setScreen("success");
		} catch (err: unknown) {
			const message =
				err instanceof Error ? err.message : "Не удалось сохранить настройки клиники.";
			setSubmitError(message);
			showToast(message, "error", 5000);
		}
	};

	const handleOpenOmniMigrator = () => {
		setAppView("settings");
		navigateClinicHash({ view: "settings", subTab: "imports", preserveParams: true });
		handleCollapseWithoutSkip();
	};

	const handleStartSandboxFromSuccess = async () => {
		try {
			await activateSandboxMutation.mutateAsync();
			const trackId = resolveQuestTrackForRole(
				scaleMode === "solo_doctor" ? "solo_doctor" : "owner",
				scaleMode,
			);
			startDoctorTour(trackId);
			setAppView("patients");
			navigateClinicHash({ view: "patients", preserveParams: true });
			onClose();
		} catch (err: unknown) {
			const message =
				err instanceof Error ? err.message : "Не удалось создать учебную карточку.";
			showToast(message, "error", 4500);
		}
	};

	const modalTitle =
		screen === "step0_topology"
			? "Шаг 0: Режим работы компьютера"
			: screen === "fork"
				? "Быстрый запуск клиники"
				: screen === "step1_profile"
					? "Шаг 1 из 3: Профиль и масштаб"
					: screen === "step2_pricelist"
						? "Шаг 2 из 3: Прейскурант и приём"
						: screen === "step3_team"
							? "Шаг 3 из 3: Команда и запуск"
							: "Клиника готова к работе";

	const modalFooter = (() => {
		if (screen === "step0_topology") {
			return null;
		}
		if (screen === "fork") {
			return (
				<div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2 w-full">
					<DenteButton
						variant="ghost"
						size="md"
						onClick={handleCollapseWithoutSkip}
						className="max-sm:w-full"
						data-testid="clinic-launch-collapse-btn"
					>
						Продолжить позже
					</DenteButton>
					<DenteButton
						variant="primary"
						size="md"
						onClick={() => setScreen("step1_profile")}
						rightIcon={<ArrowRight className="w-4 h-4 shrink-0" />}
						className="max-sm:w-full"
						data-testid="clinic-launch-start-wizard-btn"
					>
						Настроить клинику
					</DenteButton>
				</div>
			);
		}
		if (screen === "step1_profile") {
			return (
				<div className="flex flex-wrap items-center justify-between gap-2 w-full">
					<DenteButton
						variant="secondary"
						size="md"
						onClick={() => setScreen("fork")}
						leftIcon={<ArrowLeft className="w-4 h-4 shrink-0" />}
					>
						Назад
					</DenteButton>
					<DenteButton
						variant="primary"
						size="md"
						onClick={() => setScreen("step2_pricelist")}
						rightIcon={<ArrowRight className="w-4 h-4 shrink-0" />}
						data-testid="clinic-launch-next-step2-btn"
					>
						Далее: прейскурант
					</DenteButton>
				</div>
			);
		}
		if (screen === "step2_pricelist") {
			return (
				<div className="flex flex-wrap items-center justify-between gap-2 w-full">
					<DenteButton
						variant="secondary"
						size="md"
						onClick={() => setScreen("step1_profile")}
						leftIcon={<ArrowLeft className="w-4 h-4 shrink-0" />}
					>
						Назад
					</DenteButton>
					<DenteButton
						variant="primary"
						size="md"
						onClick={() => setScreen("step3_team")}
						rightIcon={<ArrowRight className="w-4 h-4 shrink-0" />}
						data-testid="clinic-launch-next-step3-btn"
					>
						Далее: команда и запуск
					</DenteButton>
				</div>
			);
		}
		if (screen === "step3_team") {
			return (
				<div className="flex flex-wrap items-center justify-between gap-2 w-full">
					<DenteButton
						variant="secondary"
						size="md"
						onClick={() => setScreen("step2_pricelist")}
						disabled={completeMutation.isPending}
						leftIcon={<ArrowLeft className="w-4 h-4 shrink-0" />}
					>
						Назад
					</DenteButton>
					<DenteButton
						variant="primary"
						size="md"
						loading={completeMutation.isPending}
						onClick={() => void handleCompleteSubmit()}
						leftIcon={<Zap className="w-4 h-4 shrink-0" />}
						data-testid="clinic-launch-complete-btn"
					>
						Запустить клинику
					</DenteButton>
				</div>
			);
		}
		return (
			<div className="flex flex-wrap items-center justify-end gap-2 w-full">
				<DenteButton
					variant="primary"
					size="md"
					onClick={() =>
						handleSafeWizardClose(() => {
							setAppView("schedule");
							navigateClinicHash({ view: "schedule", preserveParams: true });
							onClose();
						})
					}
					data-testid="clinic-launch-go-schedule-btn"
				>
					Открыть расписание
				</DenteButton>
			</div>
		);
	})();

	return (
		<ResponsiveModalSurface
			open={open}
			onClose={handleCollapseWithoutSkip}
			title={modalTitle}
			subtitle="Настройка занимает до 3 минут и не ограничивает доступ к приёму"
			size="lg"
			testId="clinic-launch-wizard"
			headerActions={
				screen === "step1_profile" || screen === "step2_pricelist" || screen === "step3_team" ? (
					<DenteBadge tone="accent" icon={<Sparkles className="w-3 h-3" />}>
						{screen === "step1_profile" ? "1 / 3" : screen === "step2_pricelist" ? "2 / 3" : "3 / 3"}
					</DenteBadge>
				) : undefined
			}
			footer={modalFooter}
		>
			{screen === "step0_topology" ? (
				<PreLoginTopologyStep
					compact
					initialMode={savedTopologyMode}
					onComplete={(saved) => {
						setSavedTopologyMode(saved.mode);
						if (saved.mode === "solo_local") {
							handleChangeScaleMode("solo_doctor");
						} else if (saved.mode === "lan_server") {
							handleChangeScaleMode("small_clinic");
						} else if (saved.mode === "cloud_hybrid") {
							handleChangeScaleMode("clinic");
						}
						setScreen("fork");
					}}
					onBack={() => setScreen("fork")}
				/>
			) : null}

			{screen === "fork" ? (
				<ClinicLaunchWizardForkScreen
					aiPromptText={aiPromptText}
					onChangeAiPromptText={setAiPromptText}
					onRunAiPreview={() => void handleRunAiPreview()}
					isAiPreviewLoading={aiPreviewMutation.isPending}
					aiPreviewError={aiPreviewError}
					aiPreviewResult={aiPreviewResult}
					onEditAiPreviewInWizard={() => setScreen("step1_profile")}
					onApplyAiPreview={() => void handleCompleteSubmit()}
					isApplyingAi={completeMutation.isPending}
					submitError={submitError}
					onRetrySubmit={() => void handleCompleteSubmit()}
					onStartStepByStep={() => setScreen("step1_profile")}
					onOpenOmniMigrator={handleOpenOmniMigrator}
					onQuickInstantStart={() => {
						const staffToken = safeLocalStorageGetItem(DENTE_STAFF_TOKEN_KEY);
						if (shouldRedirectQuickStartToSetupInit(staffToken)) {
							setAutoOpenSetupInit(true);
							setSetupInitError(
								"Для быстрого запуска нужен вход сотрудника. Если клиника новая, создайте учётную запись ниже.",
							);
							setScreen("step3_team");
							return;
						}
						void handleCompleteSubmit("solo_doctor", true);
					}}
					isQuickStarting={completeMutation.isPending}
					detectedLegacyCrmName={detectedLegacyCrmName}
					activeTopologyLabel={getTopologyModeLabel(savedTopologyMode)}
					onOpenTopologyStep={() => setScreen("step0_topology")}
				/>
			) : null}

			{screen === "step1_profile" ? (
				<ClinicLaunchStep1Profile
					scaleMode={scaleMode}
					onChangeScaleMode={handleChangeScaleMode}
					profile={profile}
					onChangeProfile={(patch) => setProfile((prev) => ({ ...prev, ...patch }))}
					selectedSpecialties={selectedSpecialties}
					onToggleSpecialty={handleToggleSpecialty}
					onLookupByInn={() => void handleLookupByInn()}
					isLookupLoading={innLookupMutation.isPending}
					lookupError={lookupError}
					lookupResponse={lookupResponse}
					onApplyLookupSuggestion={handleApplyLookupSuggestion}
				/>
			) : null}

			{screen === "step2_pricelist" ? (
				<ClinicLaunchStep2Services
					scaleMode={scaleMode}
					schedule={schedule}
					onChangeSchedule={(patch) => setSchedule((prev) => ({ ...prev, ...patch }))}
					onToggleWorkingDay={(day) =>
						setSchedule((prev) => {
							const has = prev.workingDays.includes(day);
							if (has && prev.workingDays.length <= 1) return prev;
							const next = has
								? prev.workingDays.filter((d) => d !== day)
								: [...prev.workingDays, day].sort((a, b) => a - b);
							return { ...prev, workingDays: next };
						})
					}
					services={services}
					onToggleService={(code) =>
						setServices((prev) =>
							prev.map((s) => (s.code === code ? { ...s, selected: !s.selected } : s)),
						)
					}
					onUpdateServicePriceKopecks={(code, priceKopecks) =>
						setServices((prev) =>
							prev.map((s) => (s.code === code ? { ...s, basePriceKopecks: priceKopecks } : s)),
						)
					}
					onSelectAllServices={() =>
						setServices((prev) => prev.map((s) => ({ ...s, selected: true })))
					}
					onDeselectAllServices={() =>
						setServices((prev) => prev.map((s) => ({ ...s, selected: false })))
					}
				/>
			) : null}

			{screen === "step3_team" ? (
				<ClinicLaunchStep3TeamAndLaunch
					scaleMode={scaleMode}
					chairs={chairs}
					onAddChair={(name) =>
						setChairs((prev) => [
							...prev,
							{ id: `chair-${Date.now()}-${prev.length + 1}`, name, roomNumber: String(prev.length + 1) },
						])
					}
					onRenameChair={(id, name) =>
						setChairs((prev) => prev.map((c) => (c.id === id ? { ...c, name } : c)))
					}
					onRemoveChair={(id) =>
						setChairs((prev) => (prev.length > 1 ? prev.filter((c) => c.id !== id) : prev))
					}
					staff={staff}
					onAddStaffMember={(member) =>
						setStaff((prev) => [...prev, { ...member, id: `staff-${Date.now()}-${prev.length}` }])
					}
					onRemoveStaffMember={(id) =>
						setStaff((prev) => prev.filter((m) => m.id !== id))
					}
					detectedHardware={detectedHardware}
					submitError={submitError}
					onRetrySubmit={() => void handleCompleteSubmit()}
					setupInitEmail={setupInitEmail}
					onChangeSetupInitEmail={setSetupInitEmail}
					setupInitPassword={setupInitPassword}
					onChangeSetupInitPassword={setSetupInitPassword}
					setupInitOwnerName={setupInitOwnerName}
					onChangeSetupInitOwnerName={setSetupInitOwnerName}
					setupInitOwnerPin={setupInitOwnerPin}
					onChangeSetupInitOwnerPin={setSetupInitOwnerPin}
					isRunningSetupInit={isRunningSetupInit}
					setupInitError={setupInitError}
					setupInitCompleted={Boolean(setupInitDoneOrgId)}
					defaultShowSetupInit={autoOpenSetupInit}
					onRunInitialClinicSetup={() => void handleRunInitialClinicSetup()}
					materialStackDraft={materialStackDraft}
					onChangeMaterialStackField={(key: ClinicMaterialStackFieldKey, value: string) =>
						setMaterialStackDraft((prev) => ({ ...prev, [key]: value }))
					}
					onResetMaterialStackDraft={() => setMaterialStackDraft(EMPTY_MATERIAL_STACK_DRAFT)}
				/>
			) : null}

			{screen === "success" && completeResult ? (
				<>
					{confirmClosePinsOpen ? (
						<div
							role="alertdialog"
							aria-label="Несохранённые PIN-коды"
							data-testid="clinic-launch-unsaved-pins-warning"
							className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--warn-border)] bg-[var(--warn-bg)] px-3 py-2.5 text-xs text-[var(--warn-fg)]"
						>
							<span>Вы ещё не скопировали временные PIN-коды сотрудников. Закрыть окно?</span>
							<div className="flex items-center gap-2 shrink-0">
								<DenteButton variant="secondary" size="sm" onClick={() => setConfirmClosePinsOpen(false)}>
									Остаться
								</DenteButton>
								<DenteButton
									variant="destructive"
									size="sm"
									onClick={() => {
										setConfirmClosePinsOpen(false);
										setCredentialsCopied(true);
										setAppView("schedule");
										navigateClinicHash({ view: "schedule", preserveParams: true });
										onClose();
									}}
								>
									Закрыть без копирования
								</DenteButton>
							</div>
						</div>
					) : null}
					<ClinicLaunchSuccessScreen
						result={completeResult}
						clinicProfile={profile}
						doctorFullName={
							staff.find((member) => member.role === "doctor")?.fullName ||
							(() => {
								const cached = getCachedActiveStaffUser();
								return cached && typeof cached === "object" && "fullName" in cached && typeof cached.fullName === "string"
									? cached.fullName.trim()
									: "";
							})()
						}
						onCredentialsCopiedChange={(copied) => {
							setCredentialsCopied(copied);
							if (copied) setConfirmClosePinsOpen(false);
						}}
						onOpenDocumentsSection={() =>
							handleSafeWizardClose(() => {
								setAppView("documents");
								navigateClinicHash({ view: "documents", preserveParams: true });
								onClose();
							})
						}
						onStartTrainingSandbox={() =>
							handleSafeWizardClose(() => void handleStartSandboxFromSuccess())
						}
						isStartingSandbox={activateSandboxMutation.isPending}
						sandboxError={
							activateSandboxMutation.error instanceof Error
								? activateSandboxMutation.error.message
								: null
						}
					/>
				</>
			) : null}
		</ResponsiveModalSurface>
	);
};
