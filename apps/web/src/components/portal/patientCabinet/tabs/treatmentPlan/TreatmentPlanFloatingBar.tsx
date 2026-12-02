import React from "react";
import { Calendar } from "lucide-react";
import { DenteButton } from "../../../../ui/DenteButton";

interface TreatmentPlanFloatingBarProps {
	readonly nextStageTitle?: string | undefined;
	readonly onBookAppointment: () => void;
}

export const TreatmentPlanFloatingBar: React.FC<TreatmentPlanFloatingBarProps> = ({
	nextStageTitle,
	onBookAppointment,
}) => {
	return (
		<div
			className="pc-floating-bottom-bar"
			style={{
				position: "sticky",
				bottom: 0,
				left: 0,
				right: 0,
				padding: "12px 16px",
				paddingBottom: "max(12px, env(safe-area-inset-bottom))",
				backgroundColor: "var(--paper-card, var(--paper-strong))",
				backdropFilter: "blur(20px)",
				WebkitBackdropFilter: "blur(20px)",
				borderTop: "1px solid var(--line)",
				display: "flex",
				alignItems: "center",
				justifyContent: "space-between",
				gap: "12px",
				zIndex: 50,
				marginTop: "16px",
				borderRadius: "16px 16px 0 0",
				boxShadow: "0 -4px 16px rgba(0, 0, 0, 0.06)",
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
				variant="primary"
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
