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
import { BookOpen, Check, CheckCircle2, Circle, Eye, Sparkles, X } from "lucide-react";
import { navigateClinicHash } from "../../router/hashRouteBus";
import { safeLocalStorageGetItem, safeLocalStorageSetItem } from "../../lib/safeLocalStorage";
import { clientLogger } from "../../services/logging/clientLogger";
import { useModalOrchestratorStore } from "../../store/modalOrchestratorStore";
import { ClinicalHelpHotkeyBadge } from "../help/helpCatalog/ClinicalHelpHotkeyBadge";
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
			className={`rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3.5 sm:p-4 space-y-3 ${className}`.trim()}
		>
			{/* VC-15 fix: двухстрочная адаптивная шапка — счётчик «0 из 7» всегда whitespace-nowrap shrink-0 */}
			<div className="space-y-2">
				<div className="flex items-start justify-between gap-2">
					<div className="flex items-start gap-2 min-w-0 flex-1">
						<Sparkles
							className="w-4 h-4 text-[var(--primary-text)] shrink-0 mt-0.5"
							aria-hidden="true"
						/>
						<h3 className="m-0 text-sm font-semibold text-[var(--ink)] leading-snug break-words">
							{track.headline}
						</h3>
					</div>

					<div className="flex items-center gap-1 shrink-0">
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
							aria-label="Скрыть чеклист освоения"
							title="Скрыть чеклист (можно вернуть в справке)"
							data-testid="role-onboarding-dismiss-btn"
							leftIcon={<X className="w-4 h-4 shrink-0" />}
						/>
					</div>
				</div>

				<div className="flex flex-wrap items-center gap-2">
					<DenteBadge tone="accent" className="shrink-0">
						{track.roleLabel}
					</DenteBadge>
					<span
						data-testid="role-onboarding-counter"
						className="text-xs text-[var(--ink-muted)] font-mono tabular-nums whitespace-nowrap shrink-0"
					>
						{completedCount} из {track.steps.length}
					</span>
					<div
						className="flex-1 min-w-[96px] h-1.5 rounded-full bg-[var(--paper-soft)] border border-[var(--line)] overflow-hidden"
						aria-hidden="true"
					>
						<div
							className="h-full bg-[var(--primary)] transition-all duration-200"
							style={{ width: `${progressPct}%` }}
						/>
					</div>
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
								data-completed={isDone ? "true" : "false"}
								className={[
									"rounded-xl border p-3 flex flex-col justify-between gap-2.5 min-w-0 transition-colors",
									isDone
										? "border-[var(--success)]/40 bg-[var(--ok-bg)]/35"
										: "border-[var(--line)] bg-[var(--paper-soft)]",
								].join(" ")}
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
										<div className="flex flex-wrap items-center gap-1.5">
											<span className="text-sm font-semibold text-[var(--ink)] leading-snug">
												{index + 1}. {step.title}
											</span>
											{step.hotkey ? (
												<ClinicalHelpHotkeyBadge hotkey={step.hotkey} />
											) : null}
										</div>
										<p className="m-0 text-xs text-[var(--ink-muted)] leading-relaxed">
											{step.description}
										</p>
									</div>
								</div>

								<div className="flex flex-wrap items-center gap-1.5 pt-0.5">
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										onClick={() => handleShowOnScreen(step)}
										leftIcon={<Eye className="w-3.5 h-3.5 shrink-0" />}
										data-testid={`role-onboarding-open-${step.id}`}
									>
										Показать на экране
									</DenteButton>
									<DenteButton
										type="button"
										variant="ghost"
										size="sm"
										onClick={() => handleOpenArticle(step)}
										leftIcon={<BookOpen className="w-3.5 h-3.5 shrink-0" />}
										className="text-[var(--primary-text)]"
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
										className={isDone ? "text-[var(--success)] ml-auto" : "ml-auto"}
										data-testid={`role-onboarding-known-${step.id}`}
									>
										{isDone ? "Освоено" : "Уже знаю"}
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
