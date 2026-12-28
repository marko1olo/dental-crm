import React from "react";
import { AlertTriangle, Info } from "lucide-react";
import { VisitTimer } from "../VisitTimer";

export interface ChairsidePatientSubRowProps {
	activeAppointment?: { startsAt?: string | Date | null | undefined; [key: string]: unknown } | null | undefined;
	consolidatedAllergyChip?: string | null | undefined;
	testId?: string | undefined;
}

export const ChairsidePatientSubRow: React.FC<ChairsidePatientSubRowProps> = ({
	activeAppointment,
	consolidatedAllergyChip,
	testId = "mobile-chairside-workspace",
}) => {
	return (
		<div className="mobile-chairside-hud-sub-row">
			<div className="mobile-chairside-timer-wrap">
				<VisitTimer
					createdAt={activeAppointment?.startsAt ? String(activeAppointment.startsAt) : undefined}
				/>
			</div>

			{consolidatedAllergyChip ? (
				consolidatedAllergyChip.startsWith("Аллергия не уточнена") ? (
					<div
						className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink-muted)] text-xs font-medium leading-tight"
						data-testid={`${testId}-allergy-chip`}
						role="status"
						title="Аллергоанамнез не уточнён — при необходимости дополните в карте пациента"
					>
						<Info size={13} className="shrink-0 text-[var(--ink-muted)]" aria-hidden="true" />
						<span className="whitespace-nowrap">{consolidatedAllergyChip}</span>
					</div>
				) : (
					<div
						className="mobile-chairside-allergy-chip mobile-chairside-allergy-pulse inline-flex items-center gap-1 text-xs"
						data-testid={`${testId}-allergy-chip`}
						title={consolidatedAllergyChip}
					>
						<AlertTriangle size={13} className="shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
						<span className="mobile-chairside-allergy-text">{consolidatedAllergyChip}</span>
					</div>
				)
			) : null}
		</div>
	);
};
