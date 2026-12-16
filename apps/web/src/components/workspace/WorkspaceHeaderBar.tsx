/**
 * WorkspaceHeaderBar.tsx
 *
 * DENTE CRM — Interactive Workspace Header Bar, Doctor First-Run Chip & Knowledge Navigation
 *
 * Authorities:
 * - Mandate 8d: 7 Deadly Sins of UI (1 single toolbar row 32-36px, zero clutter).
 * - Mandate 8e: Doctor Autonomy (1-click workflows, non-blocking guided quest).
 * - Mandate 8l: Guided Interactive Onboarding & Game Tour Inquisitor.
 * - Mandate 8n: Solo Doctor & Small Clinic Sovereignty (0-click defaults, Esc dismiss).
 */

import React, { useEffect, useState } from "react";
import {
	BookOpen,
	CheckCircle2,
	GraduationCap,
	Keyboard,
} from "lucide-react";
import {
	DENTE_TOUR_STORAGE_KEY,
	type QuestProgressState,
	type QuestTrackId,
	loadQuestProgress,
} from "./ClinicalQuestTourEngine";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { DenteButton } from "../ui/DenteButton";
import { onClinicEvent } from "../../lib/clinicEventBus";
import { useModalOrchestratorStore } from "../../store/modalOrchestratorStore";

export interface DoctorQuestHeaderChipProps {
	readonly className?: string;
	readonly defaultTrackId?: QuestTrackId;
	readonly onStartTour?: ((trackId: QuestTrackId) => void) | undefined;
}

/**
 * Checks if the current browser session is a doctor's first uncompleted visit.
 */
export function isDoctorFirstVisit(): boolean {
	if (typeof window === "undefined" || !window.localStorage) return false;
	const legacyDismissed = window.localStorage.getItem(DENTE_TOUR_STORAGE_KEY) === "true";
	if (legacyDismissed) return false;
	const progress = loadQuestProgress();
	return !progress.isDismissedPermanently && !progress.tracksProgress.solo_doctor.completed;
}

/**
 * Triggers doctor clinical tour launch via decoupled global event.
 */
export function launchDoctorQuest(trackId: QuestTrackId = "solo_doctor"): void {
	if (typeof window === "undefined") return;
	emitClinicEvent("ui:start-doctor-tour", { trackId });
}

/**
 * Triggers knowledge hub modal open via decoupled global event.
 */
export function openKnowledgeHub(tab?: string): void {
	if (typeof window === "undefined") return;
	useModalOrchestratorStore.getState().openStudio({
		kind: "knowledge_base",
		...(tab ? { initialTab: tab } : {}),
	});
}

/**
 * Elegant 1-click chip for starting / resuming the guided doctor quest.
 * Sits directly in the clinic topbar with zero blocking modal barriers.
 */
export const DoctorQuestHeaderChip: React.FC<DoctorQuestHeaderChipProps> = React.memo(({
	className = "",
	defaultTrackId = "solo_doctor",
	onStartTour,
}) => {
	const [progress, setProgress] = useState<QuestProgressState>(() => loadQuestProgress());

	useEffect(() => {
		const handleProgressSync = () => {
			setProgress(loadQuestProgress());
		};

		const unsubClinicEv_0 = onClinicEvent("ui:quest-progress-updated", () => { handleProgressSync(); });
		const unsubClinicEv_1 = onClinicEvent("ui:start-doctor-tour", () => { handleProgressSync(); });
		window.addEventListener("storage", handleProgressSync);

		return () => {
			unsubClinicEv_0();
			unsubClinicEv_1();
			window.removeEventListener("storage", handleProgressSync);
		};
	}, []);

	const isCompleted = progress.tracksProgress.solo_doctor?.completed;
	const currentStepNum = progress.currentStepIndex + 1;
	const totalSteps = 4; // Solo doctor track steps

	const handleClick = () => {
		if (onStartTour) {
			onStartTour(defaultTrackId);
		} else {
			launchDoctorQuest(defaultTrackId);
		}
	};

	return (
		<DenteButton
			id="topbar-doctor-quest-btn"
			data-testid="topbar-doctor-quest-chip"
			type="button"
			variant="secondary"
			size="sm"
			leftIcon={
				isCompleted ? (
					<CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" aria-hidden="true" />
				) : (
					<GraduationCap className="w-3.5 h-3.5 text-[var(--teal,#0d9488)] shrink-0" aria-hidden="true" />
				)
			}
			onClick={handleClick}
			className={`topbar-quest-button ${className}`}
			style={
				isCompleted
					? undefined
					: {
							backgroundColor: "var(--teal-soft,rgba(13,148,136,0.14))",
							borderColor: "var(--teal-surface,rgba(13,148,136,0.35))",
							color: "var(--teal,#0d9488)",
							fontWeight: 600,
						}
			}
			title={
				isCompleted
					? "Квест врача пройден (4/4). Кликните для повторного прохождения или смены трека"
					: `Интерактивный квест врача (3 мин) — шаг ${currentStepNum}/${totalSteps}. Нажмите для запуска (Esc — пауза)`
			}
			aria-label="Интерактивный квест врача (3 мин)"
		>
			<span className="inline-flex items-center gap-1.5">
				<span className="hidden xl:inline text-xs font-semibold whitespace-nowrap">
					{isCompleted ? "Квест врача ✓" : "Квест врача (3 мин)"}
				</span>
				<span className="hidden md:inline xl:hidden text-xs font-semibold whitespace-nowrap">
					{isCompleted ? "Квест ✓" : "Квест (3 мин)"}
				</span>
				<span className="inline md:hidden text-xs font-semibold whitespace-nowrap">
					{isCompleted ? "Квест ✓" : "Квест"}
				</span>

				{!isCompleted && currentStepNum > 1 && (
					<span className="px-1.5 py-0.2 rounded-full text-[9px] font-bold bg-[var(--teal,#0d9488)] text-white">
						{currentStepNum}/{totalSteps}
					</span>
				)}
			</span>
		</DenteButton>
	);
});

DoctorQuestHeaderChip.displayName = "DoctorQuestHeaderChip";

export interface ClinicLearningTopButtonProps {
	readonly className?: string;
	readonly onOpen?: (() => void) | undefined;
}

/**
 * Topbar button for opening the Knowledge Base Hub modal.
 */
export const ClinicLearningTopButton: React.FC<ClinicLearningTopButtonProps> = React.memo(({
	className = "",
	onOpen,
}) => {
	const handleClick = () => {
		if (onOpen) {
			onOpen();
		} else {
			openKnowledgeHub();
		}
	};

	return (
		<DenteButton
			id="topbar-learning-hub-btn"
			data-testid="topbar-learning-hub-btn"
			type="button"
			variant="secondary"
			size="sm"
			leftIcon={<BookOpen className="w-4 h-4 text-[var(--teal,#0d9488)] shrink-0" aria-hidden="true" />}
			onClick={handleClick}
			className={`topbar-learning-button ${className}`}
			style={{
				backgroundColor: "var(--teal-soft,rgba(13,148,136,0.1))",
				borderColor: "var(--teal-surface,rgba(13,148,136,0.3))",
				color: "var(--teal,#0d9488)",
				fontWeight: 600,
			}}
			title="База знаний и иллюстрированные руководства DENTE (F1)"
			aria-label="База знаний и обучение (F1)"
		>
			<span className="inline-flex items-center gap-1.5">
				<span className="hidden xl:inline text-xs">Обучение</span>
				<kbd className="hidden 2xl:inline px-1 py-0.2 text-[9px] font-mono rounded bg-[var(--paper,#ffffff)] border border-[var(--line,#e2e8f0)] text-[var(--muted,#64748b)]">
					F1
				</kbd>
			</span>
		</DenteButton>
	);
});

ClinicLearningTopButton.displayName = "ClinicLearningTopButton";

export interface WorkspaceHeaderBarProps {
	readonly clinicName?: string;
	readonly onOpenKnowledgeHub?: () => void;
	readonly onStartTour?: (trackId: QuestTrackId) => void;
	readonly onOpenShortcuts?: () => void;
}

/**
 * Composite Workspace Header Bar providing first-run onboarding triggers and hotkey guidance.
 */
export const WorkspaceHeaderBar: React.FC<WorkspaceHeaderBarProps> = React.memo(({
	clinicName = "Клиника DENTE",
	onOpenKnowledgeHub,
	onStartTour,
	onOpenShortcuts,
}) => {
	return (
		<header
			className="workspace-header-bar flex items-center justify-between gap-3 px-3 h-11 border-b border-[var(--line,#e2e8f0)] bg-[var(--paper,#ffffff)] text-[var(--ink,#0f172a)] font-sans"
			role="banner"
			data-testid="workspace-header-bar"
		>
			<div className="flex items-center gap-2 min-w-0">
				<h1 className="text-sm font-bold truncate leading-tight m-0 text-[var(--ink,#0f172a)]">
					{clinicName}
				</h1>
			</div>

			<div className="flex items-center gap-2">
				<DoctorQuestHeaderChip onStartTour={onStartTour} />
				<ClinicLearningTopButton onOpen={onOpenKnowledgeHub} />

				{onOpenShortcuts && (
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						leftIcon={<Keyboard size={15} />}
						onClick={onOpenShortcuts}
						title="Шпаргалка горячих клавиш (?)"
						aria-label="Шпаргалка горячих клавиш"
					/>
				)}
			</div>
		</header>
	);
});

WorkspaceHeaderBar.displayName = "WorkspaceHeaderBar";
