import React from "react";
import { Gauge } from "lucide-react";
import { useTranslation } from "../../../i18n";
import { DenteButton } from "../../ui";

export interface ShiftIntelligenceHeaderProps {
	readonly showAnalytics: boolean;
	readonly onToggleAnalytics: () => void;
}

export const ShiftIntelligenceHeader: React.FC<ShiftIntelligenceHeaderProps> = ({
	showAnalytics,
	onToggleAnalytics,
}) => {
	const { t } = useTranslation("nav");
	return (
	<div
		style={{
			display: "flex",
			alignItems: "center",
			justifyContent: "space-between",
			gap: "12px",
			flexWrap: "wrap",
		}}
	>
		<div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0 }}>
			<div
				style={{
					width: "32px",
					height: "32px",
					borderRadius: "9px",
					background: "var(--teal-soft)",
					color: "var(--primary-text, var(--primary))",
					display: "flex",
					alignItems: "center",
					justifyContent: "center",
					flexShrink: 0,
				}}
			>
				<Gauge size={16} aria-hidden="true" />
			</div>
			<div style={{ minWidth: 0 }}>
				<h4 style={{ margin: 0, fontSize: "14px", fontWeight: 700, color: "var(--ink)", wordBreak: "break-word", lineHeight: 1.25 }}>
					{t("nav.shiftSecondaryIntelTab")}
				</h4>
				<p style={{ margin: "1px 0 0", fontSize: "12px", color: "var(--ink-2)", fontWeight: 500, wordBreak: "break-word", lineHeight: 1.35 }}>
					{t("nav.shiftIntelSubtitle")}
				</p>
			</div>
		</div>
		<DenteButton
			variant="secondary"
			type="button"
			aria-expanded={showAnalytics}
			onClick={onToggleAnalytics}
		>
			{showAnalytics ? t("nav.shiftIntelHideAnalytics") : t("nav.shiftIntelShowAnalytics")}
		</DenteButton>
	</div>
	);
};
