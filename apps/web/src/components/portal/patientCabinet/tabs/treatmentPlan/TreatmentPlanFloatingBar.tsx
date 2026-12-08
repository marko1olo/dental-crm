import React from "react";
import { Calendar } from "lucide-react";
import { DenteButton } from "../../../../ui/DenteButton";

interface TreatmentPlanFloatingBarProps {
	readonly nextStageTitle?: string | undefined;
	readonly isPlanApproved?: boolean | undefined;
	readonly onBookAppointment: () => void;
}

export const TreatmentPlanFloatingBar: React.FC<TreatmentPlanFloatingBarProps> = ({
	nextStageTitle,
	isPlanApproved = false,
	onBookAppointment,
}) => {
	return (
		<div
			className="pc-floating-bottom-bar"
			style={{
				padding: "14px 16px",
				backgroundColor: "var(--pc-surface)",
				border: "1px solid var(--pc-border)",
				display: "flex",
				alignItems: "center",
				justifyContent: "space-between",
				flexWrap: "wrap",
				gap: "12px",
				marginTop: "8px",
				borderRadius: "12px",
			}}
			data-testid="treatment-plan-floating-bar"
		>
			<div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
				<span style={{ fontSize: "12px", color: "var(--muted)", fontWeight: 600 }}>
					Следующий этап
				</span>
				<strong style={{ fontSize: "13px", color: "var(--ink)", lineHeight: 1.2, wordBreak: "break-word" }}>
					{nextStageTitle || "Курс завершён"}
				</strong>
			</div>

			<DenteButton
				variant={isPlanApproved ? "primary" : "secondary"}
				size="lg"
				onClick={onBookAppointment}
				data-testid="book-next-stage-btn"
				leftIcon={<Calendar className="w-4 h-4 shrink-0" />}
			>
				Записаться на этап
			</DenteButton>
		</div>
	);
};
