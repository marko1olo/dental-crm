import { Calendar } from "lucide-react";
import React, { useMemo } from "react";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../../i18n/formatDisplayMoney";
import { VirtualizedTimeline } from "../../common/VirtualizedTimeline";
import { HistoryTimelineCard } from "./HistoryTimelineCard";
import type { ClinicalVisitItem, HistoryTimelineGroup } from "./types";

export type VirtualTimelineEntry =
	| { readonly type: "month-header"; readonly id: string; readonly group: HistoryTimelineGroup }
	| { readonly type: "visit-card"; readonly id: string; readonly visit: ClinicalVisitItem };

interface PatientTimelineScrollerProps {
	readonly groupedByMonth: readonly HistoryTimelineGroup[];
	readonly expandedVisitIds: ReadonlySet<string>;
	readonly onToggleAccordion: (id: string) => void;
	readonly onExtractRecord?: ((v: ClinicalVisitItem) => void) | undefined;
	readonly onExtract043?: ((v: ClinicalVisitItem) => void) | undefined;
	readonly onAddToTreatmentPlan: (v: ClinicalVisitItem) => void;
	readonly onNavigateToVisit?: ((visitId: string) => void) | undefined;
	readonly onOpenDetailDrawer: (v: ClinicalVisitItem) => void;
}

export function PatientTimelineScroller({
	groupedByMonth,
	expandedVisitIds,
	onToggleAccordion,
	onExtractRecord,
	onExtract043,
	onAddToTreatmentPlan,
	onNavigateToVisit,
	onOpenDetailDrawer,
}: PatientTimelineScrollerProps) {
	const clinicLocale = useClinicLocale();
	const moneyOpts = {
		currencyCode: clinicLocale.currencyCode,
		locale: clinicLocale.staffUiLocale,
		trimWholeFraction: true,
	};
	const timelineEntries = useMemo<VirtualTimelineEntry[]>(() => {
		const entries: VirtualTimelineEntry[] = [];
		for (const group of groupedByMonth) {
			entries.push({ type: "month-header", id: `month-hdr-${group.monthKey}`, group });
			for (const visit of group.items) {
				entries.push({ type: "visit-card", id: visit.id, visit });
			}
		}
		return entries;
	}, [groupedByMonth]);

	return (
		<VirtualizedTimeline<VirtualTimelineEntry>
			items={timelineEntries}
			estimateHeight={110}
			overscan={2}
			threshold={8}
			getItemKey={(entry) => entry.id}
			dataTestId="timeline-virtualized-scroller"
			renderItem={(entry) => {
				if (entry.type === "month-header") {
					const count = entry.group.items.length;
					const badge = count === 1 ? "визит" : count < 5 ? "визита" : "визитов";
					return (
						<div className="clinical-month-group mb-1.5" data-testid={`timeline-month-group-${entry.group.monthKey}`}>
							<div className="clinical-month-header">
								<div className="clinical-month-title">
									<Calendar className="w-3.5 h-3.5 text-[var(--teal-text)]" />
									<span>{entry.group.monthNameRu}</span>
									<span className="clinical-month-badge">{count} {badge}</span>
								</div>
								<div className="dente-money text-[11px] font-sans tabular-nums font-bold text-[var(--ink)]">
									{formatMajorDisplayMoney(entry.group.totalAmountRub, moneyOpts)}
								</div>
							</div>
						</div>
					);
				}

				return (
					<div className="mb-2">
						<HistoryTimelineCard
							visit={entry.visit}
							isExpanded={expandedVisitIds.has(entry.visit.id)}
							onToggle={() => onToggleAccordion(entry.visit.id)}
							onExtractRecord={onExtractRecord}
							onExtract043={onExtract043}
							onAddToTreatmentPlan={onAddToTreatmentPlan}
							onNavigateToVisit={onNavigateToVisit}
							onOpenDetailDrawer={onOpenDetailDrawer}
						/>
					</div>
				);
			}}
		/>
	);
}
