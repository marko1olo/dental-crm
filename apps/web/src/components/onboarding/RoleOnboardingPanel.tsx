/**
 * apps/web/src/components/onboarding/RoleOnboardingPanel.tsx
 *
 * Компактная отключаемая карточка «С чего начать» по роли сотрудника (Wave W81, 08T §2).
 * - Показывает ровно 3–4 шага своей роли (0 чужих модулей).
 * - Каждый шаг имеет кнопку «Открыть» (navigateClinicHash) и «Как это работает» (открывает статью БЗ).
 * - Ноль блокировок (8e): панель легко скрывается, ни один Primary CTA не disabled.
 * - Адаптив 390x844: тач-цели >=44px, 0px горизонтальный скролл.
 */

import React, { useMemo, useState } from "react";
import { ArrowUpRight, BookOpen, CheckCircle2, Circle, Sparkles, X } from "lucide-react";
import { navigateClinicHash } from "../../router/hashRouteBus";
import { safeLocalStorageGetItem, safeLocalStorageSetItem } from "../../lib/safeLocalStorage";
import { useModalOrchestratorStore } from "../../store/modalOrchestratorStore";
import { DenteBadge, DenteButton } from "../ui";
import {
	type RoleOnboardingStep,
	getRoleOnboardingTrack,
} from "./roleOnboardingCatalog";

export const ROLE_ONBOARDING_DISMISSED_KEY = "dente_role_onboarding_panel_dismissed";

export interface RoleOnboardingPanelProps {
	readonly role: string | null | undefined;
	readonly clinicMode?: string | null | undefined;
	readonly completedStepIds?: readonly string[] | undefined;
	readonly defaultCollapsed?: boolean | undefined;
	readonly forceVisible?: boolean | undefined;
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
	onOpenStep,
	onOpenArticle,
	onDismiss,
	className = "",
}) => {
	const [dismissed, setDismissed] = useState(
		() => !forceVisible && safeLocalStorageGetItem(ROLE_ONBOARDING_DISMISSED_KEY) === "true",
	);
	const [collapsed, setCollapsed] = useState(defaultCollapsed);

	const track = useMemo(() => getRoleOnboardingTrack(role, clinicMode), [role, clinicMode]);
	const completedSet = useMemo(() => new Set(completedStepIds), [completedStepIds]);
	const completedCount = track.steps.filter((step) => completedSet.has(step.id)).length;

	if (dismissed && !forceVisible) {
		return null;
	}

	const handleOpenStep = (step: RoleOnboardingStep) => {
		if (onOpenStep) {
			onOpenStep(step);
			return;
		}
		navigateClinicHash({
			view: step.targetView,
			...(step.targetSubTab ? { subTab: step.targetSubTab } : {}),
			preserveParams: true,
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

	const handleDismiss = () => {
		setDismissed(true);
		safeLocalStorageSetItem(ROLE_ONBOARDING_DISMISSED_KEY, "true");
		onDismiss?.();
	};

	return (
		<section
			aria-label={track.headline}
			data-testid={`role-onboarding-panel-${track.key}`}
			className={`rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3.5 sm:p-4 space-y-3 ${className}`.trim()}
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex items-center gap-2 min-w-0">
					<Sparkles className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
					<h3 className="m-0 text-sm font-semibold text-[var(--ink)]">
						{track.headline}
					</h3>
					<DenteBadge tone="accent">{track.roleLabel}</DenteBadge>
					<span className="text-xs text-[var(--ink-muted)] font-mono tabular-nums">
						{completedCount} из {track.steps.length}
					</span>
				</div>

				<div className="flex items-center gap-1.5 shrink-0">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => setCollapsed((prev) => !prev)}
						data-testid="role-onboarding-toggle-btn"
					>
						{collapsed ? "Развернуть" : "Свернуть"}
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={handleDismiss}
						aria-label="Скрыть подсказки"
						title="Скрыть подсказки (можно вернуть в справке)"
						data-testid="role-onboarding-dismiss-btn"
						leftIcon={<X className="w-4 h-4 shrink-0" />}
					/>
				</div>
			</div>

			{!collapsed ? (
				<ol className="m-0 p-0 list-none grid grid-cols-1 md:grid-cols-2 gap-2.5">
					{track.steps.map((step, index) => {
						const isDone = completedSet.has(step.id);
						return (
							<li
								key={step.id}
								data-testid={`role-onboarding-step-${step.id}`}
								className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 flex flex-col justify-between gap-2.5 min-w-0"
							>
								<div className="flex items-start gap-2.5 min-w-0">
									{isDone ? (
										<CheckCircle2
											className="w-4 h-4 text-[var(--success)] shrink-0 mt-0.5"
											aria-hidden="true"
										/>
									) : (
										<Circle
											className="w-4 h-4 text-[var(--ink-muted)] shrink-0 mt-0.5"
											aria-hidden="true"
										/>
									)}
									<div className="min-w-0 flex-1 space-y-1">
										<div className="text-sm font-semibold text-[var(--ink)] leading-snug">
											{index + 1}. {step.title}
										</div>
										<p className="m-0 text-xs text-[var(--ink-muted)] leading-relaxed">
											{step.description}
										</p>
									</div>
								</div>

								<div className="flex flex-wrap items-center gap-2 pt-0.5">
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										onClick={() => handleOpenStep(step)}
										rightIcon={<ArrowUpRight className="w-3.5 h-3.5 shrink-0" />}
										data-testid={`role-onboarding-open-${step.id}`}
									>
										Открыть
									</DenteButton>
									<DenteButton
										type="button"
										variant="ghost"
										size="sm"
										onClick={() => handleOpenArticle(step)}
										leftIcon={<BookOpen className="w-3.5 h-3.5 shrink-0" />}
										className="text-[var(--primary)]"
										data-testid={`role-onboarding-help-${step.id}`}
									>
										Как это работает
									</DenteButton>
								</div>
							</li>
						);
					})}
				</ol>
			) : null}
		</section>
	);
});

RoleOnboardingPanel.displayName = "RoleOnboardingPanel";
