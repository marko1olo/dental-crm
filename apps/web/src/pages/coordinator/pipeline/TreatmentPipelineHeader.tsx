import * as React from "react";
import { Columns, Layers, List, Plus, RefreshCw, ShieldAlert } from "lucide-react";
import { DenteButton } from "../../../components/ui/DenteButton";
import { DenteSegmented } from "../../../components/ui/DenteSegmented";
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
					<DenteButton
						variant="secondary"
						size="md"
						onClick={() => {
							if (!isRunningDropout) onRunDropoutPrevention();
						}}
						className={
							dropoutRiskCount > 0
								? "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-fg)]/60"
								: ""
						}
						aria-label="Риск отмены (14–21 д.)"
						title="Проверить зависшие планы (>14 дней без записи) и создать задачи на звонок куратора"
						data-testid="pipeline-dropout-prevention-btn"
						leftIcon={<ShieldAlert className={`w-4 h-4 shrink-0 ${isRunningDropout ? "animate-spin" : ""}`} />}
					>
						{!isCompactScreen && <span>Риск отмены (14–21 д.)</span>}
						{dropoutRiskCount > 0 && (
							<span className="px-1.5 py-0.5 rounded-full text-xs font-mono bg-[var(--paper)] text-[var(--warn-fg)] border border-[var(--warn-fg)]/55 font-semibold leading-none tabular-nums">
								{dropoutRiskCount}
							</span>
						)}
					</DenteButton>
				)}

				{/* Mandate 8am: Single Primary CTA in desktop header (mobile uses Thumb Zone bar) */}
				{!isMobile && (
					<DenteButton
						variant="primary"
						size="md"
						className="primary-button"
						onClick={() => useAppStore.getState().setCurrentView("patients")}
						title="Перейти к пациентам для составления нового плана"
						data-testid="pipeline-new-plan-btn"
						leftIcon={<Plus className="w-4 h-4 shrink-0" />}
					>
						Новый план
					</DenteButton>
				)}

				{/* Desktop View Mode Switcher */}
				<div className="hidden md:flex">
					<DenteSegmented
						ariaLabel="Режим отображения воронки"
						size="sm"
						value={viewMode}
						onChange={onViewModeChange}
						options={[
							{
								value: "horizontal",
								label: "Горизонтальный",
								icon: <List className="w-3.5 h-3.5 shrink-0" />,
								testId: "pipeline-view-mode-horizontal",
							},
							{
								value: "kanban",
								label: "Колонки",
								icon: <Columns className="w-3.5 h-3.5 shrink-0" />,
								testId: "pipeline-view-mode-kanban",
							},
						]}
					/>
				</div>

				{/* Refresh Button */}
				<DenteButton
					variant="secondary"
					size="md"
					onClick={() => {
						if (!isLoading) onRefresh();
					}}
					aria-label="Обновить воронку"
					title="Обновить воронку"
					data-testid="pipeline-refresh-btn"
					leftIcon={<RefreshCw className={`w-4 h-4 md:w-3.5 md:h-3.5 shrink-0 ${isLoading ? "animate-spin" : ""}`} />}
				>
					{!isMobile ? "Обновить" : null}
				</DenteButton>
			</div>
		</div>
	);
};
