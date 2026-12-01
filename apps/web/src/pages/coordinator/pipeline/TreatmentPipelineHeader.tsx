import * as React from "react";
import { Columns, Layers, List, Plus, RefreshCw, ShieldAlert } from "lucide-react";
import { useIsMobile } from "../../../hooks/useIsMobile";
import { useAppStore } from "../../../store/appStore";
import type { PipelineViewMode } from "./types";

export interface TreatmentPipelineHeaderProps {
	dropoutRiskCount: number;
	isRunningDropout: boolean;
	isLoading: boolean;
	viewMode: PipelineViewMode;
	onViewModeChange: (mode: PipelineViewMode) => void;
	onRunDropoutPrevention: () => void;
	onRefresh: () => void;
}

export const TreatmentPipelineHeader: React.FC<TreatmentPipelineHeaderProps> = ({
	dropoutRiskCount,
	isRunningDropout,
	isLoading,
	viewMode,
	onViewModeChange,
	onRunDropoutPrevention,
	onRefresh,
}) => {
	const isMobile = useIsMobile(768);
	const isCompactScreen = useIsMobile(640);

	return (
		<div className="flex items-center justify-between gap-2 sm:gap-3 pb-2.5 sm:pb-3 border-b border-[var(--line)]">
			{/* Title and single-line subtitle */}
			<div className="space-y-0.5 min-w-0">
				<div className="flex items-center gap-1.5 sm:gap-2">
					<Layers className="w-5 h-5 sm:w-6 sm:h-6 text-[var(--primary)] shrink-0" />
					<h1 className="text-sm sm:text-xl font-bold tracking-tight text-[var(--text)] whitespace-nowrap truncate">
						{isCompactScreen ? "Воронка" : "Воронка планов лечения"}
					</h1>
				</div>
				{!isCompactScreen && (
					<p
						className="text-xs text-[var(--muted)] truncate"
						title="Оперативный контроль смет, возвращаемости и защита от отвала пациентов"
					>
						Оперативный контроль смет, возвращаемости и сроков
					</p>
				)}
			</div>

			{/* Actions toolbar: 1 Primary CTA on desktop ("Новый план"); on mobile Primary CTA moves to Thumb Zone */}
			<div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
				{/* Drop-out prevention button: hidden on mobile when 0 risks (VAP-R1-0066) */}
				{(!isMobile || dropoutRiskCount > 0) && (
					<button
						type="button"
						onClick={() => {
							if (!isRunningDropout) onRunDropoutPrevention();
						}}
						className={`h-11 md:h-9 min-h-[44px] md:min-h-[36px] px-3 sm:px-3.5 rounded-lg border text-sm font-medium transition inline-flex items-center gap-2 shrink-0 cursor-pointer ${
							dropoutRiskCount > 0
								? "bg-[var(--warning-soft)] text-[var(--warning-ink)] border-[var(--warning-line)]"
								: "bg-[var(--paper)] hover:bg-[var(--paper-soft)] text-[var(--ink)] border-[var(--line)]"
						}`}
						aria-label="Анти-отвал (14–21д)"
						title="Проверить зависшие планы (>14 дней без записи) и создать задачи на звонок куратора"
						data-testid="pipeline-dropout-prevention-btn"
					>
						<ShieldAlert className={`w-4 h-4 shrink-0 ${isRunningDropout ? "animate-spin" : ""}`} />
						{!isCompactScreen && <span>Анти-отвал (14–21д)</span>}
						{dropoutRiskCount > 0 && (
							<span className="px-1.5 py-0.5 rounded-full text-xs font-mono bg-[var(--warning)] text-white font-medium leading-none tabular-nums">
								{dropoutRiskCount}
							</span>
						)}
					</button>
				)}

				{/* Mandate 8am: Single Primary CTA in desktop header (mobile uses Thumb Zone bar) */}
				{!isMobile && (
					<button
						type="button"
						onClick={() => useAppStore.getState().setCurrentView("patients")}
						className="primary-button bg-[var(--primary)] text-white hover:bg-[var(--primary-hover)] h-9 min-h-[36px] px-3.5 rounded-lg text-sm font-medium transition inline-flex items-center gap-2 shadow-sm shrink-0 cursor-pointer"
						title="Перейти к пациентам для составления нового плана"
						data-testid="pipeline-new-plan-btn"
					>
						<Plus className="w-4 h-4 shrink-0" />
						<span>Новый план</span>
					</button>
				)}

				{/* Desktop View Mode Switcher (Apple Segmented Control, unified rounded-lg / h-9) */}
				<div className="hidden md:flex items-center gap-1 p-1 h-9 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] shadow-xs">
					<button
						type="button"
						onClick={() => onViewModeChange("horizontal")}
						className={`h-7 px-3 rounded-lg text-xs transition flex items-center gap-1.5 cursor-pointer ${
							viewMode === "horizontal"
								? "bg-[var(--paper)] text-[var(--ink)] font-medium shadow-xs"
								: "bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]"
						}`}
						title="Горизонтальный режим дорожек (просторные карточки)"
						data-testid="pipeline-view-mode-horizontal"
					>
						<List className="w-3.5 h-3.5 shrink-0" />
						<span>Горизонтальный</span>
					</button>
					<button
						type="button"
						onClick={() => onViewModeChange("kanban")}
						className={`h-7 px-3 rounded-lg text-xs transition flex items-center gap-1.5 cursor-pointer ${
							viewMode === "kanban"
								? "bg-[var(--paper)] text-[var(--ink)] font-medium shadow-xs"
								: "bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]"
						}`}
						title="Режим колонок (Канбан)"
						data-testid="pipeline-view-mode-kanban"
					>
						<Columns className="w-3.5 h-3.5 shrink-0" />
						<span>Колонки</span>
					</button>
				</div>

				{/* Refresh Button (compact icon on mobile, h-9 rounded-lg with label on desktop) */}
				<button
					type="button"
					onClick={() => {
						if (!isLoading) onRefresh();
					}}
					aria-label="Обновить воронку"
					title="Обновить воронку"
					className="flex h-11 w-11 md:w-auto md:h-9 min-h-[44px] md:min-h-[36px] md:px-3.5 rounded-lg border border-[var(--line)] bg-[var(--paper)] hover:bg-[var(--paper-soft)] text-xs font-medium transition items-center justify-center gap-1.5 shadow-xs cursor-pointer shrink-0"
					data-testid="pipeline-refresh-btn"
				>
					<RefreshCw className={`w-4 h-4 md:w-3.5 md:h-3.5 shrink-0 ${isLoading ? "animate-spin" : ""}`} />
					{!isMobile && <span>Обновить</span>}
				</button>
			</div>
		</div>
	);
};
