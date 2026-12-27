import React from "react";
import { Briefcase } from "lucide-react";
import { useTranslation } from "../../../i18n";
import { DenteButton } from "../../ui";
import type { DoctorShiftFinancialMode } from "./shiftControlBarTypes";

export interface DoctorShiftFinancialModeToggleProps {
	readonly financialMode?: DoctorShiftFinancialMode | undefined;
	readonly onChangeFinancialMode?: ((mode: DoctorShiftFinancialMode) => void) | undefined;
	readonly className?: string | undefined;
}

export const DoctorShiftFinancialModeToggle: React.FC<DoctorShiftFinancialModeToggleProps> = React.memo(
	({ financialMode = "piece_rate", onChangeFinancialMode, className = "" }) => {
		const { t } = useTranslation("nav");
		if (!onChangeFinancialMode) return null;
		const isChairRental = financialMode === "chair_rental";

		return (
			<div
				className={`shift-financial-mode-toggle ${className}`.trim()}
				role="tablist"
				aria-label={t("nav.shiftFinModeAria")}
				style={{
					display: "inline-flex",
					alignItems: "center",
					background: "var(--paper-soft)",
					border: "1px solid var(--line)",
					borderRadius: "8px",
					padding: "2px",
					gap: "2px",
				}}
				data-testid="shift-financial-mode-toggle"
			>
				<DenteButton
					type="button"
					variant={!isChairRental ? "secondary" : "ghost"}
					size="sm"
					role="tab"
					aria-selected={!isChairRental}
					onClick={() => onChangeFinancialMode("piece_rate")}
					data-testid="shift-mode-piece-rate"
					leftIcon={<Briefcase className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>{t("nav.shiftFinModePieceRate")}</span>
				</DenteButton>
			</div>
		);
	},
);

DoctorShiftFinancialModeToggle.displayName = "DoctorShiftFinancialModeToggle";
