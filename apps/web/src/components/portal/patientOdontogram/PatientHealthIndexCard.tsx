/**
 * DENTE CRM — Patient Health Index Card
 * Compliant with Mandate 8b (<= 120 lines).
 */

import React, { memo } from "react";
import { ShieldCheck } from "lucide-react";
import type { DentalHealthIndexResult } from "../patientCabinet/patientDentalFormulaEngine.js";

export interface PatientHealthIndexCardProps {
	readonly healthIndex: DentalHealthIndexResult;
}

export const PatientHealthIndexCard: React.FC<PatientHealthIndexCardProps> = memo(({ healthIndex }) => {
	const isExcellent = healthIndex.badgeStatus === "excellent";
	const accentColor = isExcellent ? "var(--pc-success-fg)" : "var(--pc-accent-text)";
	const accentLight = isExcellent ? "var(--pc-success-light, rgba(16, 185, 129, 0.14))" : "var(--pc-primary-light, rgba(13, 148, 136, 0.14))";
	const toothCountWord =
		healthIndex.totalTeeth % 10 === 1 && healthIndex.totalTeeth % 100 !== 11
			? "зуб"
			: healthIndex.totalTeeth % 10 >= 2 &&
				  healthIndex.totalTeeth % 10 <= 4 &&
				  (healthIndex.totalTeeth % 100 < 12 || healthIndex.totalTeeth % 100 > 14)
				? "зуба"
				: "зубов";

	return (
		<div
			className="pc-card dental-health-index-card"
			data-testid="dental-health-index-card"
			style={{
				backgroundColor: "var(--pc-surface)",
				border: "1px solid var(--pc-border)",
				borderRadius: "12px",
				padding: "8px 12px",
				display: "flex",
				flexDirection: "column",
				gap: "5px",
			}}
		>
			<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "6px" }}>
				<div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
					<ShieldCheck size={16} style={{ color: accentColor, flexShrink: 0 }} />
					<div style={{ display: "flex", alignItems: "baseline", flexWrap: "wrap", gap: "6px" }}>
						<strong style={{ fontSize: "13px", color: "var(--pc-text-main)" }}>
							Состояние полости рта
						</strong>
						<span style={{ fontSize: "12px", color: "var(--pc-text-muted)" }}>
							{healthIndex.statusLabelRu} &bull; {`${healthIndex.totalTeeth} ${toothCountWord}`}
						</span>
					</div>
				</div>

				<span
					data-testid="sanitation-percent-badge"
					style={{
						backgroundColor: accentLight,
						color: accentColor,
						border: "none",
						padding: "3px 9px",
						borderRadius: "9999px",
						fontWeight: 700,
						fontSize: "12px",
					}}
				>
					Здоровье зубов: {healthIndex.sanitationPercent}%
				</span>
			</div>

			<div
				data-testid="dental-health-summary-banner"
				className="max-sm:hidden"
				style={{
					backgroundColor: "var(--pc-bg)",
					border: "none",
					borderRadius: "8px",
					padding: "6px 10px",
					fontSize: "12px",
					fontWeight: 600,
					display: "flex",
					alignItems: "center",
					justifyContent: "space-between",
					flexWrap: "wrap",
					gap: "6px",
				}}
			>
				<span style={{ color: "var(--pc-text-main)" }}>
					{healthIndex.formattedIndexRu}
					{healthIndex.inTreatmentCount > 0 ? ` • В процессе: ${healthIndex.inTreatmentCount}` : ""}
				</span>
				<span className="max-sm:hidden" style={{ fontSize: "12px", color: accentColor, fontWeight: 600 }}>
					Цель: 100% здоровые зубы
				</span>
			</div>

			<div style={{ display: "flex", flexDirection: "column", gap: "3px" }}>
				<div className="pc-progress-bar-bg" style={{ height: "6px", borderRadius: "4px", background: "var(--pc-surface-hover)", overflow: "hidden" }}>
					<div
						className="pc-progress-bar-fill"
						style={{
							width: `${healthIndex.sanitationPercent}%`,
							height: "100%",
							backgroundColor: isExcellent ? "var(--pc-success)" : "var(--pc-primary)",
							transition: "width 0.4s ease",
						}}
					/>
				</div>
				<div className="max-sm:hidden" style={{ fontSize: "11.5px", color: "var(--pc-text-muted)", lineHeight: "1.3" }}>
					{healthIndex.encouragingNoteRu}
				</div>
			</div>
		</div>
	);
});

PatientHealthIndexCard.displayName = "PatientHealthIndexCard";
