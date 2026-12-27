import React from "react";
import { Printer, Receipt, ShieldCheck } from "lucide-react";
import { useTranslation } from "../../../i18n";
import { DenteButton } from "../../ui";

export interface DoctorShiftCashHeaderProps {
	readonly onPrintStatement: () => void;
}

export const DoctorShiftCashHeader: React.FC<DoctorShiftCashHeaderProps> = ({
	onPrintStatement,
}) => {
	const { t } = useTranslation("nav");
	return (
	<div
		style={{
			display: "flex",
			alignItems: "center",
			justifyContent: "space-between",
			gap: "10px",
			flexWrap: "wrap",
		}}
	>
		<div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0 }}>
			<div
				style={{
					width: "34px",
					height: "34px",
					borderRadius: "8px",
					background: "var(--teal-surface, rgba(13, 148, 136, 0.1))",
					color: "var(--primary-text, var(--primary))",
					display: "flex",
					alignItems: "center",
					justifyContent: "center",
					flexShrink: 0,
				}}
			>
				<Receipt size={17} aria-hidden="true" />
			</div>
			<div style={{ minWidth: 0 }}>
				<h3 style={{ margin: 0, fontSize: "14px", fontWeight: 700, color: "var(--ink)", lineHeight: 1.25 }}>
					{t("nav.shiftCashHeaderTitle")}
				</h3>
				<p style={{ margin: "1px 0 0", fontSize: "12px", color: "var(--muted)", lineHeight: 1.35 }}>
					{t("nav.shiftCashHeaderSubtitle")}
				</p>
			</div>
		</div>

		<div style={{ display: "flex", alignItems: "center", gap: "8px", flexShrink: 0 }}>
			<span
				className="status-pill status-in_treatment"
				style={{
					fontSize: "11px",
					fontWeight: 700,
					display: "inline-flex",
					alignItems: "center",
					gap: "4px",
				}}
			>
				<ShieldCheck size={12} aria-hidden="true" />
				{t("nav.shiftCashOnlineBadge")}
			</span>
			<DenteButton
				type="button"
				variant="secondary"
				onClick={onPrintStatement}
				title={t("nav.shiftCashStatementTitle")}
				data-testid="btn-print-cash-statement"
				leftIcon={<Printer className="w-4 h-4 shrink-0" aria-hidden="true" />}
			>
				<span>{t("nav.shiftCashStatementBtn")}</span>
			</DenteButton>
		</div>
	</div>
	);
};
