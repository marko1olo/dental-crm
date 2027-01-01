import React from "react";
import { ArrowUpRight, BookOpen, CheckCircle2, Play, Sparkles } from "lucide-react";
import type { OnboardingV2ChecklistResponse } from "@dental/shared";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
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
import { DenteButton, ResponsiveModalSurface } from "../../../components/ui";
import {
	useOnboardingChecklistQuery,
	usePatchOnboardingProgressMutation,
	useTrainingSandboxMutations,
} from "./useOnboardingV2Queries";

const STEP_CHECKLIST_KEY_MAP: Readonly<Record<string, string>> = {
	owner_pricelist_team: "pricelist",
	owner_rbac_roles: "team_invites",
	owner_revenue_load: "first_patient",
	owner_backups: "clinic_profile",
	solo_schedule: "chairs_schedule",
	solo_quick_booking: "first_patient",
	solo_cashbox: "cashbox_kkm",
	solo_backup_helper: "clinic_profile",
	admin_booking: "chairs_schedule",
	admin_cashbox_split: "cashbox_kkm",
	accountant_cash_shifts: "cashbox_kkm",
};

function lowercaseLeadingChar(text: string): string {
	if (!text) return text;
	const first = text.charAt(0);
	const second = text.charAt(1);
	if (second && second === second.toUpperCase() && second !== second.toLowerCase()) {
		return text;
	}
	return first.toLowerCase() + text.slice(1);
}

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
	readonly checklistOverride?: OnboardingV2ChecklistResponse | null | undefined;
	readonly completedStepIds?: readonly string[] | undefined;
}

export const RoleWelcomeSheet: React.FC<RoleWelcomeSheetProps> = ({
	open,
	onClose,
	role,
	clinicMode,
	staffName,
	onStartedTour,
	checklistOverride,
	completedStepIds,
}) => {
	const profile = resolveRoleWelcomeProfile(role, clinicMode);
	const patchProgress = usePatchOnboardingProgressMutation();
	const { activateMutation: activateSandbox } = useTrainingSandboxMutations();
	const isDemo = isDemoShowcaseMode();
	const checklistQuery = useOnboardingChecklistQuery(
		open && !isDemo && checklistOverride === undefined && completedStepIds === undefined,
	);
	const activeChecklist = checklistOverride ?? checklistQuery.data ?? null;
	const completedChecklistKeys = new Set(
		(activeChecklist?.items ?? []).filter((item) => item.completed).map((item) => item.key),
	);
	const explicitCompletedSet = new Set(completedStepIds ?? []);
	const completedChecklistCount = (activeChecklist?.items ?? []).filter((item) => item.completed).length;
	const totalChecklistCount = activeChecklist?.items.length ?? 0;

	const isStepCompleted = (stepId: string): boolean => {
		if (explicitCompletedSet.has(stepId)) return true;
		const mappedKey = STEP_CHECKLIST_KEY_MAP[stepId];
		return Boolean(mappedKey && completedChecklistKeys.has(mappedKey));
	};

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
		<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 w-full">
			<DenteButton
				variant="secondary"
				size="md"
				onClick={() => void handleAlreadyFamiliar()}
				disabled={activateSandbox.isPending}
				className="max-sm:w-full max-sm:min-h-[44px]"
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
				className="max-sm:w-full max-sm:min-h-[44px]"
				data-testid="role-welcome-start-tour-btn"
			>
				{profile.supportsSandbox ? "Попробовать на тестовой карте" : "Перейти к работе"}
			</DenteButton>
		</div>
	);

	const sectionHeading =
		profile.roleId === "owner" || profile.roleId === "solo_doctor"
			? `${pluralizeOnboardingSteps(profile.steps.length)} запуска клиники`
			: `${pluralizeOnboardingSteps(profile.steps.length)} для старта`;

	return (
		<ResponsiveModalSurface
			open={open}
			onClose={() => void handleAlreadyFamiliar()}
			title={staffName ? `Добро пожаловать, ${staffName}` : `Быстрый старт: ${lowercaseLeadingChar(profile.title)}`}
			subtitle={`Стартовый экран: ${lowercaseLeadingChar(profile.homeLabel)}`}
			size="lg"
			testId="role-welcome-sheet"
			footer={footer}
		>
			<div className="space-y-3" data-testid="role-welcome-body">
				<div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
					<h3 className="m-0 text-sm font-semibold text-[var(--ink)]">
						{sectionHeading}
					</h3>
					{totalChecklistCount > 0 ? (
						<span className="text-xs font-medium text-[var(--ink-muted)] tabular-nums" data-testid="role-welcome-progress-summary">
							Запуск: {completedChecklistCount} из {totalChecklistCount}
						</span>
					) : (
						<span className="text-xs text-[var(--ink-muted)]">
							Нажмите на шаг, чтобы перейти к экрану
						</span>
					)}
				</div>

				<ol className="m-0 p-0 list-none rounded-xl border border-[var(--line)] bg-[var(--paper)] divide-y divide-[var(--line-subtle)] overflow-hidden">
					{profile.steps.map((step, idx) => {
						const completed = isStepCompleted(step.id);
						return (
							<li
								key={step.id}
								data-testid={`role-welcome-step-${step.id}`}
								data-step-completed={completed ? "true" : "false"}
								className="flex items-center gap-1.5 px-2 py-1.5 sm:px-2.5 sm:py-1.5 hover:bg-[var(--paper-soft)]/70 transition-colors"
							>
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									multiline
									onClick={() => handleOpenStep(step)}
									className="flex-1 min-w-0 h-auto min-h-[44px] sm:min-h-[40px] px-1.5 py-1 justify-start text-left rounded-lg hover:bg-transparent"
									data-testid={`role-welcome-open-${step.id}`}
								>
									<span className="flex items-center gap-2.5 w-full min-w-0">
										{completed ? (
											<CheckCircle2
												className="w-5 h-5 text-[var(--ok-fg)] shrink-0"
												aria-label="Выполнено"
												data-testid={`role-welcome-step-check-${step.id}`}
											/>
										) : (
											<span
												className="w-5 h-5 rounded-full border border-[var(--line-strong,var(--line))] bg-[var(--paper-soft)] text-[var(--ink-muted)] text-[11px] font-semibold inline-flex items-center justify-center shrink-0 tabular-nums"
												aria-hidden="true"
												data-testid={`role-welcome-step-num-${step.id}`}
											>
												{idx + 1}
											</span>
										)}
										<span className="min-w-0 flex-1 space-y-0.5">
											<span className="block text-sm font-medium text-[var(--ink)] leading-snug">
												{step.title}
											</span>
											<span className="block text-xs text-[var(--ink-muted)] leading-snug">
												{step.description}
											</span>
										</span>
										<ArrowUpRight className="w-4 h-4 text-[var(--ink-muted)] shrink-0" aria-hidden="true" />
									</span>
								</DenteButton>

								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => handleOpenArticle(step)}
									aria-label={`Как это работает: ${step.title}`}
									title="Как это работает"
									className="h-11 w-11 min-h-[44px] min-w-[44px] sm:h-8 sm:w-8 sm:min-h-[32px] sm:min-w-[32px] p-0 shrink-0 text-[var(--ink-muted)] hover:text-[var(--primary-text)]"
									data-testid={`role-welcome-help-${step.id}`}
									leftIcon={<BookOpen className="w-4 h-4 shrink-0" />}
								/>
							</li>
						);
					})}
				</ol>

				{profile.supportsSandbox ? (
					<div className="flex items-start gap-2 px-1 text-xs text-[var(--ink-muted)]">
						<Sparkles className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0 mt-0.5" aria-hidden="true" />
						<span>
							Тестовая карта создаёт пробного пациента отдельно от кассы и отчётов. Её можно удалить в любой момент.
						</span>
					</div>
				) : null}
			</div>
		</ResponsiveModalSurface>
	);
};
