import type { Appointment } from "@dental/shared";
import { Check } from "lucide-react";
import React from "react";
import type { QuickActionDef } from "./quickActionConfig";
import { DenteButton } from "../../ui";

export interface QuickActionStatusButtonsProps {
	actions: QuickActionDef[];
	effectiveStatus: Appointment["status"];
	optimisticNote: string | null;
	disabled: boolean;
	appointmentHasOpenVisit: boolean;
	activeVisitLockedAppointmentStatuses?: Set<Appointment["status"]> | undefined;
	compact: boolean;
	showLabels: boolean;
	onActionClick: (status: Appointment["status"], noteAppend?: string) => void;
}

export function QuickActionStatusButtons({
	actions,
	effectiveStatus,
	optimisticNote,
	disabled,
	appointmentHasOpenVisit,
	activeVisitLockedAppointmentStatuses,
	compact,
	showLabels,
	onActionClick,
}: QuickActionStatusButtonsProps) {
	return (
		<div className="flex items-center gap-1 flex-wrap min-w-0">
			<span className="text-xs font-semibold text-[var(--ink-muted)] px-1 select-none hidden lg:inline shrink-0">
				Статус:
			</span>
			{actions.map((action) => {
				const isCurrent =
					action.key === "late"
						? effectiveStatus === "no_show" &&
							(optimisticNote !== null
								? optimisticNote === "Опоздание"
								: action.noteAppend === "Опоздание")
						: effectiveStatus === action.targetStatus;
				const isLocked =
					appointmentHasOpenVisit &&
					action.targetStatus !== "completed" &&
					Boolean(
						activeVisitLockedAppointmentStatuses?.has(action.targetStatus),
					);

				const activeVariant =
					action.targetStatus === "completed"
						? "secondary"
						: action.targetStatus === "no_show" || action.targetStatus === "cancelled"
							? "destructive"
							: "primary";
				return (
					<DenteButton
						key={action.key}
						type="button"
						variant={isCurrent ? activeVariant : "secondary"}
						size="sm"
						disabled={false}
						aria-busy={disabled || undefined}
						aria-disabled={isLocked || undefined}
						onClick={(e) => {
							e.stopPropagation();
							if (disabled || isLocked) return;
							onActionClick(action.targetStatus, action.noteAppend);
						}}
						className={`quick-action-pill min-h-[44px] min-w-[44px] rounded-xl select-none duration-150 active:scale-95 aria-busy:opacity-50 aria-disabled:opacity-50 aria-disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-[var(--teal)] ${
							isCurrent
								? "shadow-2xs font-bold"
								: "hover:border-[var(--teal,var(--brand-primary))] hover:bg-[var(--paper-soft)] hover:text-[var(--teal,var(--brand-primary))]"
						}`}
						title={
							isLocked
								? "Статус заблокирован / зафиксирован: открыт активный визит"
								: action.title
						}
						aria-label={action.title}
						aria-pressed={isCurrent}
						leftIcon={action.icon}
						rightIcon={
							isCurrent ? (
								<Check size={12} className="ml-0.5 shrink-0 text-current opacity-90" />
							) : undefined
						}
					>
						{showLabels ? (compact ? action.shortLabel : action.label) : undefined}
					</DenteButton>
				);
			})}
		</div>
	);
}
