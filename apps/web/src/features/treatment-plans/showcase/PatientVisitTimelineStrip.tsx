import React from "react";
import { CalendarDays, Clock } from "lucide-react";
import { DenteBadge } from "../../../components/ui/DenteBadge";
import { DenteButton } from "../../../components/ui/DenteButton";
import { DenteMoney } from "../../../components/ui/DenteMoney";
import type { PatientShowcaseTimelineVisit } from "./types";

export interface PatientVisitTimelineStripProps {
	readonly visits: readonly PatientShowcaseTimelineVisit[];
	readonly summaryText: string;
	readonly selectedStageId: string | null;
	readonly selectedTooth: string | null;
	readonly onSelectStage: (stageId: string | null) => void;
}

export const PatientVisitTimelineStrip: React.FC<PatientVisitTimelineStripProps> = ({
	visits,
	summaryText,
	selectedStageId,
	selectedTooth,
	onSelectStage,
}) => {
	if (visits.length === 0) {
		return null;
	}

	return (
		<section
			data-testid="patient-visit-timeline-strip"
			className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-2 sm:p-2.5 space-y-1.5"
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex items-center gap-2 min-w-0">
					<CalendarDays className="w-4 h-4 text-[var(--brand-ink-accent,var(--brand-primary,var(--primary)))] shrink-0" />
					<h3 className="text-sm font-semibold text-[var(--ink)] m-0">
						Понятный маршрут лечения
					</h3>
				</div>
				<span data-testid="timeline-summary-badge">
					<DenteBadge tone="success">
						{summaryText}
					</DenteBadge>
				</span>
			</div>

			<div
				className={`grid grid-cols-1 gap-2 ${
					visits.length === 4 ? "md:grid-cols-2 lg:grid-cols-4" : "md:grid-cols-3"
				}`}
			>
				{visits.map((visit) => {
					const matchesTooth = Boolean(
						selectedTooth && visit.toothNumbers.includes(selectedTooth),
					);
					const isSelected = selectedStageId === visit.stageId || matchesTooth;

					return (
						<DenteButton
							key={visit.stageId}
							variant="ghost"
							size="md"
							multiline
							fullWidth
							type="button"
							onClick={() =>
								onSelectStage(selectedStageId === visit.stageId ? null : visit.stageId)
							}
							aria-pressed={isSelected}
							className={`text-left rounded-xl p-2 sm:p-2.5 border transition-colors min-h-[44px] flex flex-col justify-between gap-1 ${
								isSelected
									? "border-2 border-[var(--brand-ink-accent,var(--brand-primary,var(--primary)))] bg-[var(--paper-soft)]"
									: "border border-[var(--line)] bg-[var(--paper)] hover:bg-[var(--paper-soft)]"
							}`}
						>
							<div className="space-y-1 w-full">
								<div className="flex items-center justify-between gap-2">
									<span className="text-xs font-semibold text-[var(--brand-ink-accent,var(--brand-primary,var(--primary)))] inline-flex items-center gap-1">
										Визит {visit.visitNumber}
									</span>
									<span className="text-xs text-[var(--ink-muted)] inline-flex items-center gap-1 shrink-0">
										<Clock className="w-3 h-3 shrink-0" />
										{visit.durationLabel}
									</span>
								</div>

								<div className="text-sm font-semibold text-[var(--ink)] leading-snug">
									{visit.title}
								</div>

								{visit.itemsSummary.length > 0 && (
									<ul className="space-y-0.5 text-xs text-[var(--ink-muted)] list-none m-0 p-0">
										{visit.itemsSummary.slice(0, 3).map((summary, i) => (
											<li key={`${visit.stageId}-sum-${i}`} className="leading-snug break-words whitespace-normal">
												• {summary.replace(/\s*\(E\.max\)/gi, "").replace(/\bE\.max\b/gi, "прессованная керамика")}
											</li>
										))}
									</ul>
								)}
							</div>

							<div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[var(--line-subtle)] w-full">
								<div className="flex flex-wrap gap-1">
									{visit.toothNumbers.slice(0, 4).map((t) => (
										<span
											key={`${visit.stageId}-t-${t}`}
											className="px-1.5 py-0.5 rounded bg-[var(--paper-soft)] border border-[var(--line)] text-[11px] font-mono text-[var(--ink-muted)]"
										>
											{t}
										</span>
									))}
								</div>
								{visit.totalKopecks > 0 && (
									<DenteMoney
										kopecks={visit.totalKopecks}
										size="sm"
										className="text-xs font-semibold text-[var(--ink)]"
									/>
								)}
							</div>
						</DenteButton>
					);
				})}
			</div>
		</section>
	);
};
