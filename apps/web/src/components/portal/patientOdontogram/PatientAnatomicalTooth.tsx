/**
 * DENTE CRM — Patient Anatomical Tooth Component
 * Compliant with Mandate 8b (<= 120 lines).
 */

import React, { memo } from "react";
import { Check, Clock, AlertTriangle, ShieldCheck } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import { AnatomicalTooth } from "../../odontogram/gate0/AnatomicalTooth";
import { toothDataToGate0Flags } from "../../odontogram/gate0/gate0ToothFlagsConverter";
import { getPatientToothStatusColor } from "../patientCabinet/patientDentalFormulaEngine.js";
import {
	type PatientAnatomicalToothProps,
	resolveToothAnatomicalVisual,
} from "./patientOdontogramTypes";

export const PatientAnatomicalTooth: React.FC<PatientAnatomicalToothProps> = memo(({
	tooth,
	isSelected,
	isDimmed,
	onSelect,
	testIdPrefix = "tooth-btn",
}) => {
	const toothNumber = Number.parseInt(tooth.fdiCode, 10) || 11;
	const visual = resolveToothAnatomicalVisual(tooth);
	const color = getPatientToothStatusColor(tooth.status);

	return (
		<DenteButton
			key={tooth.fdiCode}
			variant="ghost"
			size="sm"
			onClick={() => onSelect(tooth)}
			data-testid={`${testIdPrefix}-${tooth.fdiCode}`}
			id={`plan-tooth-${tooth.fdiCode}`}
			aria-label={`${tooth.fdiCode}: ${tooth.humanNameRu}`}
			title={`${tooth.fdiCode}: ${tooth.humanNameRu} — ${tooth.clinicalStateRu}`}
			style={{
				minWidth: "44px",
				minHeight: "44px",
				height: "auto",
				width: "44px",
				display: "flex",
				flexDirection: "column",
				alignItems: "center",
				justifyContent: "space-between",
				padding: "4px 2px",
				borderRadius: "10px",
				border: `1.5px solid ${isSelected ? "var(--primary)" : color.border}`,
				background: isSelected ? "var(--primary-soft)" : "var(--paper)",
				boxShadow: isSelected
					? `0 0 0 3px var(--primary-soft), ${color.glow}`
					: "0 2px 4px rgba(0,0,0,0.08)",
				opacity: isDimmed ? 0.35 : 1,
				transform: isSelected ? "scale(1.08)" : isDimmed ? "scale(0.96)" : "scale(1)",
				transition: "all 0.2s cubic-bezier(0.4, 0, 0.2, 1)",
				touchAction: "manipulation",
				userSelect: "none",
				flexShrink: 0,
			}}
		>
			<span style={{ fontSize: "11px", fontWeight: 800, color: "var(--ink)", lineHeight: 1 }}>
				{tooth.fdiCode}
			</span>

			<div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "54px", width: "100%", overflow: "hidden" }}>
				<AnatomicalTooth
					toothNumber={toothNumber}
					layers={toothDataToGate0Flags({
						toothNumber,
						state: visual.state,
						...(visual.material !== undefined ? { material: visual.material } : {}),
					})}
					zoom={0.62}
					showBadge={false}
				/>
			</div>

			<div className="flex items-center justify-center min-h-[14px]">
				{tooth.status === "healthy" && <Check size={12} strokeWidth={2.5} className="text-emerald-500" />}
				{tooth.status === "in_treatment" && <Clock size={11} strokeWidth={2.5} className="text-amber-500" />}
				{tooth.status === "needs_treatment" && <AlertTriangle size={11} strokeWidth={2.5} className="text-rose-500" />}
				{tooth.status === "missing_or_implant" && <ShieldCheck size={11} strokeWidth={2.5} className="text-sky-500" />}
			</div>
		</DenteButton>
	);
});

PatientAnatomicalTooth.displayName = "PatientAnatomicalTooth";
