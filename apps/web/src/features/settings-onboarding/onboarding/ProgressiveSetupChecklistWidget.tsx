import React, { useState } from "react";
import { CheckCircle2, ChevronRight, Circle, Rocket, X } from "lucide-react";
import type { OnboardingV2ChecklistResponse } from "@dental/shared";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { safeLocalStorageGetItem, safeLocalStorageSetItem } from "../../../lib/safeLocalStorage";
import { useAppStore } from "../../../store/appStore";
import { useModalOrchestratorStore } from "../../../store/modalOrchestratorStore";
import { clientLogger } from "../../../services/logging/clientLogger";
import { DenteBadge, DenteButton, DenteCard } from "../../../components/ui";
import { canManageClinicChecklist } from "./onboardingV2Types";
import {
	useOnboardingChecklistQuery,
	useOnboardingMyProgressQuery,
	usePatchOnboardingProgressMutation,
} from "./useOnboardingV2Queries";

const WIDGET_DISMISSED_KEY = "widget_dismissed";
const WIDGET_LOCAL_DISMISSED_STORAGE_KEY = "dente_setup_checklist_dismissed";

export interface ProgressiveSetupChecklistWidgetProps {
	readonly role: string | null | undefined;
	readonly variant: "sidebar" | "settings";
	readonly collapsed?: boolean | undefined;
	readonly initialChecklist?: OnboardingV2ChecklistResponse | null | undefined;
	readonly forceVisible?: boolean | undefined;
}

export const ProgressiveSetupChecklistWidget: React.FC<ProgressiveSetupChecklistWidgetProps> = ({
	role,
	variant,
	collapsed = false,
	initialChecklist,
	forceVisible = false,
}) => {
	const [locallyHidden, setLocallyHidden] = useState(
		() => safeLocalStorageGetItem(WIDGET_LOCAL_DISMISSED_STORAGE_KEY) === "true",
	);
	const [expandedSteps, setExpandedSteps] = useState(false);
	const setCurrentView = useAppStore((s) => s.setCurrentView);
	const openModal = useModalOrchestratorStore((s) => s.open);

	const allowed = canManageClinicChecklist(role);
	const isDemo = isDemoShowcaseMode();

	const checklistQuery = useOnboardingChecklistQuery(
		allowed && !isDemo && !initialChecklist,
	);
	const progressQuery = useOnboardingMyProgressQuery(allowed && !isDemo && !initialChecklist);
	const patchProgress = usePatchOnboardingProgressMutation();

	if (!allowed) {
		return null;
	}

	const checklist = initialChecklist ?? checklistQuery.data;
	if (!forceVisible && (locallyHidden || isDemo)) {
		return null;
	}

	const dismissedKeys = progressQuery.data?.checklistDismissedKeys ?? [];
	if (!forceVisible && dismissedKeys.includes(WIDGET_DISMISSED_KEY)) {
		return null;
	}

	if (!checklist || checklist.items.length === 0) {
		return null;
	}

	const completedCount = checklist.items.filter((item) => item.completed).length;
	const totalCount = checklist.items.length;

	if (
		!forceVisible &&
		(checklist.onboardingCompleted || completedCount >= totalCount)
	) {
		// F33/ON-5: серверный факт onboardingCompleted — единственный источник
		// «запуск завершён»; виджет — проекция факта. Локальный флаг больше не
		// обязателен: при незакрытом серверном флаге виджет закрывается, как
		// только факт говорит «всё» (все шаги сделаны).
		return null;
	}

	const handleNavigateItem = (href: string) => {
		const normalized = href.replace(/^\/+/, "");
		if (normalized.startsWith("settings")) {
			setCurrentView("settings");
			if (typeof window !== "undefined") window.location.hash = normalized;
			return;
		}
		if (normalized === "patients") {
			setCurrentView("patients");
			if (typeof window !== "undefined") window.location.hash = "patients";
			return;
		}
		openModal({ kind: "rapid_onboarding" });
	};

	const handleDismissWidget = () => {
		setLocallyHidden(true);
		safeLocalStorageSetItem(WIDGET_LOCAL_DISMISSED_STORAGE_KEY, "true");
		const nextKeys = Array.from(new Set([...dismissedKeys, WIDGET_DISMISSED_KEY]));
		void patchProgress.mutateAsync({ checklistDismissedKeys: nextKeys }).catch((err: unknown) => {
			clientLogger.warn("[ProgressiveSetupChecklistWidget] Failed to persist dismissal", err);
		});
	};

	if (variant === "sidebar") {
		return (
			<div
				className="flex w-full justify-center"
				data-testid="setup-checklist-sidebar-pill"
			>
				<DenteButton
					variant="secondary"
					size="sm"
					fullWidth={!collapsed}
					onClick={() => openModal({ kind: "rapid_onboarding" })}
					className={
						collapsed
							? "setup-checklist-sidebar-btn dente-tablet-touch-target"
							: "setup-checklist-sidebar-btn justify-between px-2.5 gap-2 [&>span.truncate]:flex-1 [&>span.truncate]:text-left dente-tablet-touch-target"
					}
					title={`Запуск клиники: ${completedCount} из ${totalCount}`}
					aria-label={`Запуск клиники: ${completedCount} из ${totalCount}`}
					leftIcon={<Rocket className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />}
					rightIcon={
						!collapsed ? (
							<ChevronRight className="setup-checklist-chevron w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
						) : undefined
					}
				>
					{!collapsed ? `Запуск: ${completedCount} из ${totalCount}` : undefined}
				</DenteButton>
			</div>
		);
	}

	return (
		<div
			className="mb-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] px-3.5 py-2.5 space-y-2.5"
			data-testid="setup-checklist-settings-widget"
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex items-center gap-2 min-w-0">
					<Rocket className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
					<span className="text-sm font-semibold text-[var(--ink)]">
						Запуск клиники: {completedCount} из {totalCount}
					</span>
					<DenteBadge tone={completedCount >= totalCount ? "success" : "accent"}>
						{checklist.completionPercent}%
					</DenteBadge>
				</div>
				<div className="flex items-center gap-1.5 shrink-0">
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={() => setExpandedSteps((v) => !v)}
					>
						{expandedSteps ? "Скрыть шаги" : "Показать шаги"}
					</DenteButton>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => openModal({ kind: "rapid_onboarding" })}
						data-testid="setup-checklist-open-wizard-btn"
					>
						Открыть мастер
					</DenteButton>
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={handleDismissWidget}
						aria-label="Скрыть подсказку запуска"
						title="Скрыть навсегда"
						data-testid="setup-checklist-dismiss-btn"
					>
						<X className="w-4 h-4 shrink-0" />
					</DenteButton>
				</div>
			</div>

			{expandedSteps ? (
				<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-1 border-t border-[var(--line)]">
					{checklist.items.map((item) => (
						<DenteButton
							key={item.key}
							type="button"
							variant="secondary"
							onClick={() => handleNavigateItem(item.href)}
							className="h-auto min-h-[44px] w-full text-left rounded-xl bg-[var(--paper)] px-3 py-2 justify-between gap-2 min-w-0"
							data-testid={`setup-checklist-item-${item.key}`}
						>
							<span className="flex items-center justify-between gap-2 w-full min-w-0">
								<span className="flex items-center gap-2 min-w-0">
									{item.completed ? (
										<CheckCircle2 className="w-4 h-4 text-[var(--ok-fg)] shrink-0" />
									) : (
										<Circle className="w-4 h-4 text-[var(--ink-muted)] shrink-0" />
									)}
									<span
										className={[
											"text-xs truncate",
											item.completed ? "text-[var(--ink-muted)] line-through" : "text-[var(--ink)] font-medium",
										].join(" ")}
									>
										{item.title}
									</span>
								</span>
								<ChevronRight className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
							</span>
						</DenteButton>
					))}
				</div>
			) : null}
		</div>
	);
};
