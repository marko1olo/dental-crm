import React from "react";
import { Calendar, ClipboardCheck, Monitor } from "lucide-react";
import { useTranslation } from "../../../i18n";
import { DenteButton } from "../../ui";

export interface DoctorShiftVisitsHeaderProps {
	readonly count: number;
	readonly onOpenQueueBoardModal?: (() => void) | undefined;
	readonly onOpenSchedule?: (() => void) | undefined;
}

export const DoctorShiftVisitsHeader: React.FC<DoctorShiftVisitsHeaderProps> = ({
	count,
	onOpenQueueBoardModal,
	onOpenSchedule,
}) => {
	const { t } = useTranslation("nav");
	return (
	<div className="today-schedule-header">
		<h3 style={{ color: "var(--ink)", margin: 0, display: "flex", alignItems: "center", gap: "8px", fontSize: "14px", fontWeight: 700 }}>
			<ClipboardCheck size={16} aria-hidden="true" /> {t("nav.shiftVisitsHeaderTitle")}
		</h3>
		<div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
			<span className="today-schedule-count" style={{ fontSize: "12px", fontWeight: 600, color: "var(--muted)" }}>
				{t("nav.shiftVisitsCount", { count })}
			</span>
			{onOpenQueueBoardModal && (
				<DenteButton
					type="button"
					variant="secondary"
					onClick={onOpenQueueBoardModal}
					title={t("nav.shiftVisitsQueueBoardTitle")}
					data-testid="btn-open-today-queue-board"
					leftIcon={<Monitor className="w-4 h-4 shrink-0" aria-hidden="true" />}
				>
					<span>{t("nav.shiftVisitsQueueBoardBtn")}</span>
				</DenteButton>
			)}
			{onOpenSchedule && (
				<DenteButton
					type="button"
					variant="secondary"
					onClick={onOpenSchedule}
					title={t("nav.shiftVisitsOpenScheduleTitle")}
					leftIcon={<Calendar className="w-4 h-4 shrink-0" aria-hidden="true" />}
				>
					<span>{t("nav.shiftHeroGoScheduleBtn")}</span>
				</DenteButton>
			)}
		</div>
	</div>
	);
};
