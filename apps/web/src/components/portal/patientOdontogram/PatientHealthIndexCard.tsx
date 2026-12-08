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
	const accentColor = isExcellent ? "var(--pc-success, #10b981)" : "var(--pc-accent-text, var(--pc-primary, #0d9488))";
	const accentLight = isExcellent ? "var(--pc-success-light, rgba(16, 185, 129, 0.14))" : "var(--pc-primary-light, rgba(13, 148, 136, 0.14))";

	return (
		<div
			className="pc-card dental-health-index-card"
			data-testid="dental-health-index-card"
			style={{
				backgroundColor: "var(--pc-surface)",
				border: "1px solid var(--pc-border)",
				borderRadius: "12px",
				padding: "12px 14px",
				display: "flex",
				flexDirection: "column",
				gap: "8px",
			}}
		>
			<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
				<div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
					<ShieldCheck size={18} style={{ color: accentColor, flexShrink: 0 }} />
					<div>
						<strong style={{ fontSize: "14px", color: "var(--pc-text-main)" }}>
							Состояние полости рта
						</strong>
						<div style={{ fontSize: "12px", color: "var(--pc-text-muted)" }}>
							{healthIndex.statusLabelRu} &bull; Зубная формула (32 зуба)
						</div>
					</div>
				</div>

				<span
					data-testid="sanitation-percent-badge"
					style={{
						backgroundColor: accentLight,
						color: accentColor,
						border: "none",
						padding: "4px 10px",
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
				style={{
					backgroundColor: "var(--pc-bg)",
					border: "none",
					borderRadius: "8px",
					padding: "8px 12px",
					fontSize: "12.5px",
					fontWeight: 600,
					display: "flex",
					alignItems: "center",
					justifyContent: "space-between",
					flexWrap: "wrap",
					gap: "8px",
				}}
			>
				<span style={{ color: "var(--pc-text-main)" }}>
					{healthIndex.formattedIndexRu}
					{healthIndex.inTreatmentCount > 0 ? ` • В процессе: ${healthIndex.inTreatmentCount}` : ""}
				</span>
				<span style={{ fontSize: "12px", color: accentColor, fontWeight: 600 }}>
					Цель: 100% здоровые зубы
				</span>
			</div>

			<div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
				<div className="pc-progress-bar-bg" style={{ height: "8px", borderRadius: "4px", background: "var(--pc-surface-hover)", overflow: "hidden" }}>
					<div
						className="pc-progress-bar-fill"
						style={{
							width: `${healthIndex.sanitationPercent}%`,
							height: "100%",
							backgroundColor: accentColor,
							transition: "width 0.4s ease",
						}}
					/>
				</div>
				<div style={{ fontSize: "12px", color: "var(--pc-text-muted)", lineHeight: "1.35" }}>
					{healthIndex.encouragingNoteRu}
				</div>
			</div>
		</div>
	);
});

PatientHealthIndexCard.displayName = "PatientHealthIndexCard";
