/**
 * apps/web/src/components/onboarding/RoleOnboardingPanel.tsx
 *
 * Слой 2 Онбординга 2.0: глубокий интерактивный чеклист «Освоение программы» по роли (Wave W81, 08T §2.1).
 * - 5–8 практических сценариев своей роли (0 чужих модулей, 0px кассы для doctor, 0px командных модулей для solo_doctor).
 * - У каждого шага: «Показать на экране» (переход + мягкий маячок без затемнения), «Открыть разбор» (статья БЗ) и «Уже знаю».
 * - Фикс VC-15: мобильная шапка (390x844) с flex-wrap, whitespace-nowrap shrink-0 на счётчике «0 из 7» и аккуратным прогресс-баром.
 * - Ноль блокировок (8e): панель сворачивается и скрывается без преград, ни один CTA не disabled.
 */

import React, { useMemo, useState } from "react";
import { ArrowRight, BookOpen, Check, CheckCircle2, ChevronDown, Circle, Eye, Play, Sparkles, X } from "lucide-react";
import { navigateClinicHash } from "../../router/hashRouteBus";
import { safeLocalStorageGetItem, safeLocalStorageSetItem } from "../../lib/safeLocalStorage";
import { clientLogger } from "../../services/logging/clientLogger";
import { useModalOrchestratorStore } from "../../store/modalOrchestratorStore";
import { DenteBadge, DenteButton } from "../ui";
import {
	type RoleOnboardingStep,
	getRoleOnboardingTrack,
} from "./roleOnboardingCatalog";
import { triggerSoftScreenBeacon } from "./SoftScreenBeacon";

export const ROLE_ONBOARDING_DISMISSED_KEY = "dente_role_onboarding_panel_dismissed";
export const ROLE_ONBOARDING_KNOWN_STEPS_KEY = "dente_role_onboarding_known_steps_v1";

function readLocallyKnownSteps(): Set<string> {
	const raw = safeLocalStorageGetItem(ROLE_ONBOARDING_KNOWN_STEPS_KEY);
	if (!raw) return new Set();
	try {
		const parsed: unknown = JSON.parse(raw);
		if (Array.isArray(parsed)) {
			return new Set(parsed.filter((item): item is string => typeof item === "string"));
		}
	} catch (err: unknown) {
		clientLogger.warn("[RoleOnboardingPanel] Failed to parse known onboarding steps", err);
		return new Set();
	}
	return new Set();
}

function writeLocallyKnownSteps(stepIds: ReadonlySet<string>): void {
	safeLocalStorageSetItem(ROLE_ONBOARDING_KNOWN_STEPS_KEY, JSON.stringify(Array.from(stepIds)));
}

export interface RoleOnboardingPanelProps {
	readonly role: string | null | undefined;
	readonly clinicMode?: string | null | undefined;
	readonly completedStepIds?: readonly string[] | undefined;
	readonly defaultCollapsed?: boolean | undefined;
	readonly forceVisible?: boolean | undefined;
	readonly frameless?: boolean | undefined;
	readonly showDismissButton?: boolean | undefined;
	readonly showCollapseButton?: boolean | undefined;
	readonly compactCards?: boolean | undefined;
	readonly collapsibleOnMobileDefaultCollapsed?: boolean | undefined;
	readonly collapseDesktopStepsByDefault?: boolean | undefined;
	readonly onOpenStep?: ((step: RoleOnboardingStep) => void) | undefined;
	readonly onOpenArticle?: ((articleId: RoleOnboardingStep["articleId"]) => void) | undefined;
	readonly onDismiss?: (() => void) | undefined;
	readonly className?: string | undefined;
}

export const RoleOnboardingPanel: React.FC<RoleOnboardingPanelProps> = React.memo(({
	role,
	clinicMode,
	completedStepIds = [],
	defaultCollapsed = false,
	forceVisible = false,
	frameless = false,
	showDismissButton = true,
	showCollapseButton = true,
	compactCards = false,
	collapsibleOnMobileDefaultCollapsed = false,
	collapseDesktopStepsByDefault = false,
	onOpenStep,
	onOpenArticle,
	onDismiss,
	className = "",
}) => {
	const [dismissed, setDismissed] = useState(
		() => !forceVisible && safeLocalStorageGetItem(ROLE_ONBOARDING_DISMISSED_KEY) === "true",
	);
	const [collapsed, setCollapsed] = useState(defaultCollapsed);
	const [mobileStepsExpanded, setMobileStepsExpanded] = useState(false);
	const [desktopStepsExpanded, setDesktopStepsExpanded] = useState(!collapseDesktopStepsByDefault);
	const [localKnownSteps, setLocalKnownSteps] = useState<Set<string>>(() =>
		readLocallyKnownSteps(),
	);

	const track = useMemo(() => getRoleOnboardingTrack(role, clinicMode), [role, clinicMode]);
	const completedSet = useMemo(() => {
		const merged = new Set<string>(completedStepIds);
		for (const id of localKnownSteps) {
			merged.add(id);
		}
		return merged;
	}, [completedStepIds, localKnownSteps]);

	const completedCount = track.steps.filter((step) => completedSet.has(step.id)).length;
	const progressPct =
		track.steps.length > 0 ? Math.round((completedCount / track.steps.length) * 100) : 0;
	const firstIncompleteIndex = track.steps.findIndex((step) => !completedSet.has(step.id));
	const activeStepIndex = firstIncompleteIndex >= 0 ? firstIncompleteIndex : -1;
	const activeStep = activeStepIndex >= 0 ? track.steps[activeStepIndex] ?? null : null;

	if (dismissed && !forceVisible) {
		return null;
	}

	const handleShowOnScreen = (step: RoleOnboardingStep) => {
		if (onOpenStep) {
			onOpenStep(step);
		} else {
			navigateClinicHash({
				view: step.targetView,
				...(step.targetSubTab ? { subTab: step.targetSubTab } : {}),
				preserveParams: true,
			});
		}
		triggerSoftScreenBeacon({
			id: step.id,
			title: step.title,
			description: step.beaconText ?? step.description,
			targetSelector: step.targetSelector,
			articleId: step.articleId,
		});
	};

	const handleOpenArticle = (step: RoleOnboardingStep) => {
		if (onOpenArticle) {
			onOpenArticle(step.articleId);
			return;
		}
		useModalOrchestratorStore.getState().openStudio({
			kind: "knowledge_base",
			initialTab: step.articleId,
		});
	};

	const handleToggleKnown = (stepId: string) => {
		setLocalKnownSteps((prev) => {
			const next = new Set(prev);
			if (next.has(stepId)) {
				next.delete(stepId);
			} else {
				next.add(stepId);
			}
			writeLocallyKnownSteps(next);
			return next;
		});
	};

	const handleDismiss = () => {
		setDismissed(true);
		safeLocalStorageSetItem(ROLE_ONBOARDING_DISMISSED_KEY, "true");
		onDismiss?.();
	};

	return (
		<section
			aria-label={track.headline}
			data-testid={`role-onboarding-panel-${track.key}`}
			className={`${
				frameless
					? compactCards
						? "space-y-2"
						: "space-y-3"
					: "rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3.5 sm:p-4 space-y-3"
			} ${className}`.trim()}
		>
			{/* Компактная шапка без дубля × рядом со «Свернуть» */}
			<div className="space-y-1.5">
				<div className="flex items-center justify-between gap-2">
					<div className="flex items-center gap-2 min-w-0 flex-1">
						<Sparkles
							className="w-4 h-4 text-[var(--primary-text)] shrink-0"
							aria-hidden="true"
						/>
						<h3 className="m-0 text-sm font-semibold text-[var(--ink)] leading-snug break-words">
							{track.headline}
						</h3>
					</div>

					{showCollapseButton || showDismissButton ? (
						<div className="flex items-center gap-1 shrink-0">
							{showCollapseButton ? (
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => setCollapsed((prev) => !prev)}
									className="max-md:min-h-[44px]"
									data-testid="role-onboarding-toggle-btn"
								>
									{collapsed ? "Развернуть" : "Свернуть"}
								</DenteButton>
							) : null}
							{showDismissButton ? (
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={handleDismiss}
									aria-label="Скрыть чеклист освоения"
									title="Скрыть чеклист (можно вернуть в справке)"
									className="max-md:min-h-[44px] max-md:min-w-[44px]"
									data-testid="role-onboarding-dismiss-btn"
									leftIcon={<X className="w-4 h-4 shrink-0" />}
								/>
							) : null}
						</div>
					) : null}
				</div>

				<div className="flex flex-wrap items-center gap-2">
					<DenteBadge
						tone="neutral"
						className="shrink-0 border-[var(--line)] bg-[var(--paper-soft)] text-[var(--ink-muted)]"
					>
						{track.roleLabel}
					</DenteBadge>
					<span
						data-testid="role-onboarding-counter"
						className="text-xs text-[var(--ink-muted)] font-sans tabular-nums whitespace-nowrap shrink-0"
					>
						{completedCount} из {track.steps.length}
					</span>
					<div
						className={`flex-1 ${collapsibleOnMobileDefaultCollapsed ? "min-w-[48px]" : "min-w-[96px]"} h-2 rounded-full bg-[var(--line-strong)]/70 overflow-hidden`}
						aria-hidden="true"
					>
						<div
							className="h-full bg-[var(--primary)] transition-all duration-200"
							style={{ width: `${progressPct}%` }}
						/>
					</div>
					{collapsibleOnMobileDefaultCollapsed ? (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => setMobileStepsExpanded((prev) => !prev)}
							aria-expanded={mobileStepsExpanded}
							data-testid="role-onboarding-mobile-toggle-btn"
							className="md:hidden min-h-[44px] h-11 px-3 shadow-none shrink-0"
							rightIcon={
								<ChevronDown
									className={`w-4 h-4 shrink-0 transition-transform duration-150 ${mobileStepsExpanded ? "rotate-180" : ""}`}
									aria-hidden="true"
								/>
							}
						>
							{mobileStepsExpanded ? "Скрыть шаги" : "Показать шаги"}
						</DenteButton>
					) : null}
					{collapseDesktopStepsByDefault ? (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => setDesktopStepsExpanded((prev) => !prev)}
							aria-expanded={desktopStepsExpanded}
							data-testid="role-onboarding-desktop-toggle-btn"
							className="hidden md:inline-flex shrink-0 text-[var(--primary-text)]"
							rightIcon={
								<ChevronDown
									className={`w-4 h-4 shrink-0 transition-transform duration-150 ${desktopStepsExpanded ? "rotate-180" : ""}`}
									aria-hidden="true"
								/>
							}
						>
							{desktopStepsExpanded ? "Скрыть шаги" : "Все шаги"}
						</DenteButton>
					) : null}
				</div>
				{activeStep && (collapsibleOnMobileDefaultCollapsed || collapseDesktopStepsByDefault) ? (
					<div
						className={[
							"items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2",
							collapsibleOnMobileDefaultCollapsed && collapseDesktopStepsByDefault
								? !mobileStepsExpanded && !desktopStepsExpanded
									? "flex"
									: !mobileStepsExpanded
										? "flex md:hidden"
										: !desktopStepsExpanded
											? "hidden md:flex"
											: "hidden"
								: collapsibleOnMobileDefaultCollapsed && !mobileStepsExpanded
									? "flex md:hidden"
									: collapseDesktopStepsByDefault && !desktopStepsExpanded
										? "hidden md:flex"
										: "hidden",
						].join(" ")}
						data-testid="role-onboarding-next-step-strip"
					>
						<div className="min-w-0 flex-1">
							<div className="text-xs font-semibold text-[var(--ink)] truncate">
								{activeStepIndex + 1}. {activeStep.title}
							</div>
						</div>
						<DenteButton
							type="button"
							variant="primary"
							size="sm"
							onClick={() => handleShowOnScreen(activeStep)}
							leftIcon={<Play className="w-3.5 h-3.5 shrink-0" />}
							className="shrink-0 max-md:min-h-[44px] max-md:h-11"
							data-testid="role-onboarding-next-step-cta"
						>
							Начать шаг
						</DenteButton>
					</div>
				) : null}
			</div>

			{!collapsed && !(collapsibleOnMobileDefaultCollapsed && !mobileStepsExpanded && collapseDesktopStepsByDefault && !desktopStepsExpanded) ? (
				<ol
					className={[
						"m-0 p-0 list-none",
						collapsibleOnMobileDefaultCollapsed && !mobileStepsExpanded ? "hidden" : "flex flex-col",
						collapseDesktopStepsByDefault && !desktopStepsExpanded ? "md:hidden" : "md:grid md:grid-cols-2",
						compactCards ? "gap-1.5" : "gap-2",
					].join(" ")}
				>
					{track.steps.map((step, index) => {
						const isDone = completedSet.has(step.id);
						const isActiveStep = !isDone && index === activeStepIndex;
						return (
							<li
								key={step.id}
								data-testid={`role-onboarding-step-${step.id}`}
								data-completed={isDone ? "true" : "false"}
								className={[
									compactCards
										? "rounded-xl px-2.5 py-2 flex flex-col justify-between gap-1 min-w-0 transition-colors"
										: "rounded-xl p-2.5 sm:p-3 flex flex-col justify-between gap-2 min-w-0 transition-colors",
									isDone
										? "bg-[var(--ok-bg)]/45 border border-[var(--ok-border)]"
										: isActiveStep
											? "bg-[var(--paper-soft)] border border-[var(--primary)]"
											: "bg-[var(--paper-soft)] border border-transparent",
								].join(" ")}
							>
								<div className="flex items-start gap-2 min-w-0">
									{isDone ? (
										<CheckCircle2
											className="w-4 h-4 text-[var(--success)] shrink-0 mt-0.5"
											aria-hidden="true"
										/>
									) : (
										<Circle
											className={`w-4 h-4 shrink-0 mt-0.5 ${isActiveStep ? "text-[var(--primary-text)]" : "text-[var(--ink-muted)]"}`}
											aria-hidden="true"
										/>
									)}
									<div className="min-w-0 flex-1 space-y-0.5">
										<div className="flex flex-wrap items-center gap-1.5">
											<span className="text-sm font-semibold text-[var(--ink)] leading-snug">
												{index + 1}. {step.title}
											</span>
										</div>
										<p className="m-0 text-xs text-[var(--ink-muted)] leading-snug">
											{step.description}
										</p>
									</div>
								</div>

								{compactCards ? (
									<div className="flex items-center gap-2">
										{isActiveStep ? (
											<DenteButton
												type="button"
												variant="primary"
												size="sm"
												onClick={() => handleShowOnScreen(step)}
												leftIcon={<Play className="w-3.5 h-3.5 shrink-0" />}
												className="flex-1 min-w-0 justify-center max-md:min-h-[44px] max-md:h-11"
												data-testid={`role-onboarding-open-${step.id}`}
											>
												Начать шаг
											</DenteButton>
										) : (
											<DenteButton
												type="button"
												variant="secondary"
												size="sm"
												onClick={() => handleShowOnScreen(step)}
												leftIcon={<ArrowRight className="w-3.5 h-3.5 shrink-0" />}
												className="flex-1 min-w-0 justify-center max-md:min-h-[44px] max-md:h-11"
												data-testid={`role-onboarding-open-${step.id}`}
											>
												Открыть шаг
											</DenteButton>
										)}
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											onClick={() => handleToggleKnown(step.id)}
											leftIcon={<Check className={`w-4 h-4 shrink-0 ${isDone ? "text-[var(--success)]" : "text-current"}`} />}
											aria-pressed={isDone}
											aria-label={isDone ? "Изучено" : "Отметить пройденным"}
											title={isDone ? "Пройдено — нажмите, чтобы снять отметку" : "Отметить пройденным"}
											className="w-8 h-8 min-w-[32px] min-h-[32px] max-md:w-11 max-md:h-11 max-md:min-w-[44px] max-md:min-h-[44px] shrink-0"
											data-testid={`role-onboarding-known-${step.id}`}
										/>
									</div>
								) : (
									<div className="flex flex-col gap-1">
										{isActiveStep ? (
											<DenteButton
												type="button"
												variant="primary"
												size="sm"
												onClick={() => handleShowOnScreen(step)}
												leftIcon={<Play className="w-3.5 h-3.5 shrink-0" />}
												className="w-full justify-center max-md:min-h-[44px] max-md:h-11"
												data-testid={`role-onboarding-open-${step.id}`}
											>
												Начать шаг
											</DenteButton>
										) : (
											<DenteButton
												type="button"
												variant="secondary"
												size="sm"
												onClick={() => handleShowOnScreen(step)}
												leftIcon={<Eye className="w-3.5 h-3.5 shrink-0" />}
												className="w-fit max-md:w-full max-md:justify-center max-md:min-h-[44px] max-md:h-11"
												data-testid={`role-onboarding-open-${step.id}`}
											>
												Показать на экране
											</DenteButton>
										)}
										<div className="flex flex-wrap items-center justify-between gap-2">
											<DenteButton
												type="button"
												variant="ghost"
												size="sm"
												onClick={() => handleOpenArticle(step)}
												leftIcon={<BookOpen className="w-3.5 h-3.5 shrink-0" />}
												className="text-[var(--primary-text)] px-2 max-md:min-h-[44px]"
												data-testid={`role-onboarding-help-${step.id}`}
											>
												Открыть разбор
											</DenteButton>
											<DenteButton
												type="button"
												variant="ghost"
												size="sm"
												onClick={() => handleToggleKnown(step.id)}
												leftIcon={<Check className="w-3.5 h-3.5 shrink-0" />}
												className={`px-2 max-md:min-h-[44px] ${isDone ? "text-[var(--success)]" : "text-[var(--ink-muted)]"}`}
												data-testid={`role-onboarding-known-${step.id}`}
											>
												{isDone ? "Изучено" : "Отметить пройденным"}
											</DenteButton>
										</div>
									</div>
								)}
							</li>
						);
					})}
				</ol>
			) : null}
		</section>
	);
});

RoleOnboardingPanel.displayName = "RoleOnboardingPanel";
