import React from "react";
import { ArrowUpRight, BookOpen, CheckCircle2, Play, Sparkles } from "lucide-react";
import { staffRoleLabels } from "../../../workspaceUiLabels";
import { startDoctorTour } from "../../../components/workspace/DoctorClinicalTrainingTour";
import { resolveQuestTrackForRole } from "../../../components/workspace/trainingTourModules/questCatalogTracks";
import type { QuestTrackId } from "../../../components/workspace/trainingTourModules/trainingTourTypes";
import {
	type RoleOnboardingStep,
	getRoleOnboardingTrack,
	pluralizeOnboardingSteps,
} from "../../../components/onboarding/roleOnboardingCatalog";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { useModalOrchestratorStore } from "../../../store/modalOrchestratorStore";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../../components/GlobalToast";
import { DenteBadge, DenteButton, DenteCard, ResponsiveModalSurface } from "../../../components/ui";
import {
	usePatchOnboardingProgressMutation,
	useTrainingSandboxMutations,
} from "./useOnboardingV2Queries";

export interface RoleWelcomeProfile {
	readonly roleId: string;
	readonly title: string;
	readonly homeLabel: string;
	readonly actions: readonly string[];
	readonly steps: readonly RoleOnboardingStep[];
	readonly supportsSandbox: boolean;
	readonly trackId: QuestTrackId;
}

const SANDBOX_ENABLED_ROLES = new Set([
	"owner",
	"head_doctor",
	"chief_doctor",
	"senior_admin",
	"admin",
	"manager",
	"administrator",
	"registrar",
	"doctor",
	"solo_doctor",
	"assistant",
	"curator",
]);

const ROLE_HOME_LABELS: Readonly<Record<string, string>> = {
	solo_doctor: "Мои приёмы и расписание",
	owner: "Сводка клиники и расписание",
	head_doctor: "Расписание и клинический контроль",
	chief_doctor: "Расписание и клинический контроль",
	senior_admin: "Расписание и стойка администратора",
	admin: "Расписание и стойка администратора",
	manager: "Операционная сводка и расписание",
	administrator: "Расписание стойки",
	registrar: "Расписание стойки",
	doctor: "Мои приёмы сегодня",
	assistant: "Расписание моего кабинета",
	senior_nurse: "Склад и журнал автоклавирования",
	accountant: "Финансы и кассовые смены",
	curator: "Планы лечения и сопровождение",
	marketer: "Обращения и рассылки",
	lab_technician: "Наряды зуботехнической лаборатории",
	dental_technician: "Наряды зуботехнической лаборатории",
	call_center_operator: "Обращения и запись на приём",
	system_admin: "Оборудование, рабочие места и копии",
};

const ROLE_TITLES: Readonly<Record<string, string>> = {
	solo_doctor: "Соло-врач",
	owner: staffRoleLabels.owner,
	head_doctor: staffRoleLabels.head_doctor,
	chief_doctor: staffRoleLabels.head_doctor,
	senior_admin: staffRoleLabels.senior_admin,
	admin: staffRoleLabels.admin,
	manager: staffRoleLabels.manager,
	administrator: staffRoleLabels.administrator,
	registrar: staffRoleLabels.registrar,
	doctor: staffRoleLabels.doctor,
	assistant: staffRoleLabels.assistant,
	senior_nurse: staffRoleLabels.senior_nurse,
	accountant: staffRoleLabels.accountant,
	curator: staffRoleLabels.curator,
	marketer: "Маркетолог",
	lab_technician: "Зубной техник",
	dental_technician: "Зубной техник",
	call_center_operator: "Оператор колл-центра",
	system_admin: "Системный администратор",
};

export function resolveRoleWelcomeProfile(
	role: string | null | undefined,
	clinicMode?: string | null,
): RoleWelcomeProfile {
	const normalized = role?.trim().toLowerCase() || "doctor";
	const isSolo =
		normalized === "solo_doctor" ||
		((clinicMode === "solo_doctor" || clinicMode === "one_chair") &&
			(normalized === "doctor" || normalized === "owner"));
	const roleId = isSolo ? "solo_doctor" : normalized;
	const track = getRoleOnboardingTrack(roleId, clinicMode);

	return {
		roleId,
		title: ROLE_TITLES[roleId] ?? track.roleLabel,
		homeLabel: ROLE_HOME_LABELS[roleId] ?? "Рабочая область DENTE",
		actions: track.steps.map((step) => `${step.title} — ${step.description}`),
		steps: track.steps,
		supportsSandbox: SANDBOX_ENABLED_ROLES.has(roleId),
		trackId: resolveQuestTrackForRole(roleId, clinicMode),
	};
}

export interface RoleWelcomeSheetProps {
	readonly open: boolean;
	readonly onClose: () => void;
	readonly role: string | null | undefined;
	readonly clinicMode?: string | null | undefined;
	readonly staffName?: string | null | undefined;
	readonly onStartedTour?: ((trackId: QuestTrackId) => void) | undefined;
}

export const RoleWelcomeSheet: React.FC<RoleWelcomeSheetProps> = ({
	open,
	onClose,
	role,
	clinicMode,
	staffName,
	onStartedTour,
}) => {
	const profile = resolveRoleWelcomeProfile(role, clinicMode);
	const patchProgress = usePatchOnboardingProgressMutation();
	const { activateMutation: activateSandbox } = useTrainingSandboxMutations();

	const handleAlreadyFamiliar = async () => {
		try {
			await patchProgress.mutateAsync({
				status: "completed",
			});
		} catch (err: unknown) {
			clientLogger.warn("[RoleWelcomeSheet] Failed to mark welcome dismissed", err);
		}
		onClose();
	};

	const handleStartTourAndSandbox = async () => {
		try {
			if (profile.supportsSandbox) {
				await activateSandbox.mutateAsync();
			}
			await patchProgress.mutateAsync({
				status: "in_progress",
			});
		} catch (err: unknown) {
			clientLogger.warn("[RoleWelcomeSheet] Failed to activate sandbox/progress", err);
			showToast("Запускаем интерактивный тур без учебной карточки", "info");
		}
		startDoctorTour(profile.trackId);
		onStartedTour?.(profile.trackId);
		onClose();
	};

	const handleOpenStep = (step: RoleOnboardingStep) => {
		navigateClinicHash({
			view: step.targetView,
			...(step.targetSubTab ? { subTab: step.targetSubTab } : {}),
			preserveParams: true,
		});
		onClose();
	};

	const handleOpenArticle = (step: RoleOnboardingStep) => {
		onClose();
		useModalOrchestratorStore.getState().openStudio({
			kind: "knowledge_base",
			initialTab: step.articleId,
		});
	};

	const footer = (
		<div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2 w-full">
			<DenteButton
				variant="secondary"
				size="md"
				onClick={() => void handleAlreadyFamiliar()}
				disabled={activateSandbox.isPending}
				className="max-sm:w-full"
				data-testid="role-welcome-familiar-btn"
			>
				Скрыть подсказки
			</DenteButton>
			<DenteButton
				variant="primary"
				size="md"
				loading={activateSandbox.isPending}
				onClick={() => void handleStartTourAndSandbox()}
				leftIcon={<Play className="w-4 h-4 shrink-0" />}
				className="max-sm:w-full"
				data-testid="role-welcome-start-tour-btn"
			>
				{profile.supportsSandbox ? "Открыть учебную карточку" : "Перейти к работе"}
			</DenteButton>
		</div>
	);

	return (
		<ResponsiveModalSurface
			open={open}
			onClose={() => void handleAlreadyFamiliar()}
			title={staffName ? `Добро пожаловать, ${staffName}` : `С чего начать · ${profile.title}`}
			subtitle={`Стартовый экран: ${profile.homeLabel}`}
			size="lg"
			testId="role-welcome-sheet"
			headerActions={<DenteBadge tone="accent">{profile.title}</DenteBadge>}
			footer={footer}
		>
			<div className="space-y-3" data-testid="role-welcome-body">
				<DenteCard
					padding="md"
					title={`${pluralizeOnboardingSteps(profile.steps.length)} для вашей роли`}
					subtitle="Открывайте нужный экран сразу или посмотрите короткую инструкцию со схемой"
				>
					<ol className="m-0 p-0 list-none space-y-2.5">
						{profile.steps.map((step, idx) => (
							<li
								key={step.id}
								data-testid={`role-welcome-step-${step.id}`}
								className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 space-y-2"
							>
								<div className="flex items-start gap-2.5">
									<CheckCircle2 className="w-4 h-4 text-[var(--primary-text)] shrink-0 mt-0.5" aria-hidden="true" />
									<div className="min-w-0 flex-1 space-y-0.5">
										<div className="text-sm font-semibold text-[var(--ink)]">
											{idx + 1}. {step.title}
										</div>
										<p className="m-0 text-xs text-[var(--ink-muted)] leading-relaxed">
											{step.description}
										</p>
									</div>
								</div>
								<div className="flex flex-wrap items-center gap-2 pl-6">
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										onClick={() => handleOpenStep(step)}
										rightIcon={<ArrowUpRight className="w-3.5 h-3.5 shrink-0" />}
										data-testid={`role-welcome-open-${step.id}`}
									>
										Открыть
									</DenteButton>
									<DenteButton
										type="button"
										variant="ghost"
										size="sm"
										onClick={() => handleOpenArticle(step)}
										leftIcon={<BookOpen className="w-3.5 h-3.5 shrink-0" />}
										className="text-[var(--primary-text)]"
										data-testid={`role-welcome-help-${step.id}`}
									>
										Как это работает
									</DenteButton>
								</div>
							</li>
						))}
					</ol>
				</DenteCard>

				{profile.supportsSandbox ? (
					<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-[var(--ink-muted)]">
						<Sparkles className="w-4 h-4 text-[var(--primary-text)] shrink-0 mt-0.5" aria-hidden="true" />
						<span>
							Учебная карточка создаёт пробного пациента отдельно от кассы и отчётов. Её можно удалить в любой момент.
						</span>
					</div>
				) : null}
			</div>
		</ResponsiveModalSurface>
	);
};
