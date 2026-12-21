import React from "react";
import { CalendarPlus, ClipboardCheck } from "lucide-react";
import { DenteButton } from "../../ui";

export interface DoctorShiftEmptyChairHeroProps {
	readonly todayAppointmentsCount: number;
	readonly onOpenSchedule: () => void;
}

export const DoctorShiftEmptyChairHero: React.FC<DoctorShiftEmptyChairHeroProps> = ({
	todayAppointmentsCount,
	onOpenSchedule,
}) => (
	<div
		className="compact-shift-empty-card"
		style={{
			display: "flex",
			flexDirection: "column",
			gap: "12px",
			padding: "4px 0 0",
		}}
	>
		<div style={{ display: "flex", alignItems: "center", gap: "12px", minWidth: 0 }}>
			<div
				style={{
					width: "36px",
					height: "36px",
					borderRadius: "10px",
					background: "var(--teal-surface)",
					color: "var(--primary-text, var(--primary))",
					display: "flex",
					alignItems: "center",
					justifyContent: "center",
					flexShrink: 0,
				}}
			>
				<ClipboardCheck size={18} aria-hidden="true" />
			</div>
			<div style={{ minWidth: 0 }}>
				<h3 style={{ margin: 0, fontSize: "13.5px", fontWeight: 700, color: "var(--ink)", lineHeight: 1.25 }}>
					Кресло свободно
				</h3>
				<p style={{ margin: "2px 0 0", fontSize: "12px", color: "var(--muted)", lineHeight: 1.35 }}>
					{todayAppointmentsCount > 0
						? "Все приёмы на сегодня завершены. Откройте расписание для записи на следующий день."
						: "На сегодня запланированных приёмов нет. Можно записать пациента или открыть расписание."}
				</p>
			</div>
		</div>

		<div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", paddingTop: "2px" }}>
			<DenteButton
				type="button"
				variant="primary"
				data-testid="btn-shift-hero-book-patient"
				onClick={onOpenSchedule}
				leftIcon={<CalendarPlus className="w-4 h-4 shrink-0" aria-hidden="true" />}
			>
				<span>Записать пациента</span>
			</DenteButton>
		</div>
	</div>
);
