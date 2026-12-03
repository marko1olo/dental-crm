import React from "react";
import { Calendar, CalendarPlus } from "lucide-react";
import { DenteButton } from "../../ui";

export interface DoctorShiftVisitsEmptyStateProps {
	readonly hasAnyAppointments: boolean;
	readonly totalCount: number;
	readonly onResetFilter: () => void;
	readonly onOpenSchedule?: (() => void) | undefined;
}

export const DoctorShiftVisitsEmptyState: React.FC<DoctorShiftVisitsEmptyStateProps> = ({
	hasAnyAppointments,
	totalCount,
	onResetFilter,
	onOpenSchedule,
}) => {
	if (hasAnyAppointments) {
		return (
			<div
				className="compact-schedule-empty-card"
				style={{
					padding: "14px",
					borderRadius: "10px",
					background: "var(--paper-soft, rgba(0,0,0,0.02))",
					border: "1px solid var(--line)",
					textAlign: "center",
					fontSize: "12.5px",
					color: "var(--muted)",
				}}
			>
				В этой очереди сейчас нет пациентов.{" "}
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					className="text-[var(--primary-text,var(--primary))] underline"
					onClick={onResetFilter}
				>
					Показать все записи ({totalCount})
				</DenteButton>
			</div>
		);
	}

	return (
		<div
			className="compact-schedule-empty-card"
			style={{
				display: "flex",
				flexDirection: "column",
				gap: "10px",
				padding: "14px",
				borderRadius: "12px",
				background: "var(--paper-soft, rgba(0,0,0,0.02))",
				border: "1px solid var(--line)",
			}}
		>
			<div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0 }}>
				<div
					style={{
						width: "32px",
						height: "32px",
						borderRadius: "8px",
						background: "var(--teal-surface)",
						color: "var(--primary-text, var(--primary))",
						display: "flex",
						alignItems: "center",
						justifyContent: "center",
						flexShrink: 0,
					}}
				>
					<Calendar size={16} aria-hidden="true" />
				</div>
				<div style={{ minWidth: 0 }}>
					<strong style={{ display: "block", fontSize: "13px", fontWeight: 700, color: "var(--ink)", lineHeight: 1.25 }}>
						На сегодня записей нет
					</strong>
					<span style={{ display: "block", fontSize: "11.5px", color: "var(--muted)", lineHeight: 1.35 }}>
						Свободный день. Запишите пациента — запись сразу появится здесь.
					</span>
				</div>
			</div>
			<div>
				{onOpenSchedule && (
					<DenteButton
						variant="secondary"
						type="button"
						onClick={onOpenSchedule}
						leftIcon={<CalendarPlus aria-hidden="true" className="w-4 h-4 shrink-0" />}
					>
						<span>Открыть расписание</span>
					</DenteButton>
				)}
			</div>
		</div>
	);
};
