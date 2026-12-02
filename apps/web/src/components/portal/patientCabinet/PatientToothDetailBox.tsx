/**
 * PatientToothDetailBox.tsx
 * (DOMAIN: PATIENT PORTAL & CLINICAL TRANSPARENCY)
 * Compliant with Mandate 8b (<= 120 lines).
 */

import React, { memo } from "react";
import { Heart, ShieldCheck, X, Zap } from "lucide-react";
import { type PatientToothInfo, getPatientToothStatusColor } from "./patientDentalFormulaEngine.js";
import { DenteButton } from "../../ui/DenteButton";

export interface PatientToothDetailBoxProps {
	readonly selectedTooth: PatientToothInfo;
	readonly onClose: () => void;
}

export const PatientToothDetailBox: React.FC<PatientToothDetailBoxProps> = memo(({ selectedTooth, onClose }) => {
	const color = getPatientToothStatusColor(selectedTooth.status);

	return (
		<div
			data-testid={`selected-tooth-details-${selectedTooth.fdiCode}`}
			className="pc-card selected-tooth-popup"
			style={{
				padding: "16px",
				borderRadius: "12px",
				backgroundColor: "var(--pc-surface, var(--paper))",
				border: `1.5px solid ${color.border}`,
				boxShadow: `0 8px 24px -4px rgba(0, 0, 0, 0.2), ${color.glow}`,
				display: "flex",
				flexDirection: "column",
				gap: "10px",
			}}
		>
			<div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "8px" }}>
				<div>
					<div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
						<strong style={{ fontSize: "15px", color: "var(--pc-text-main, var(--ink))" }}>
							{selectedTooth.humanNameRu}
						</strong>
						<span style={{ padding: "2px 8px", borderRadius: "12px", fontSize: "12px", fontWeight: 800, backgroundColor: color.light, color: color.border, border: `1px solid ${color.border}` }}>
							{color.badgeText}
						</span>
					</div>
					<div style={{ fontSize: "13px", marginTop: "4px", color: "var(--pc-text-main, var(--ink))" }}>
						<strong>Клинический статус:</strong> {selectedTooth.clinicalStateRu}
					</div>
				</div>
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={onClose}
					aria-label="Закрыть информацию о зубе"
					data-testid="close-tooth-details-btn"
					className="!w-8 !h-8 !min-h-0 !px-0 shrink-0"
				>
					<X className="w-4 h-4" />
				</DenteButton>
			</div>

			<div style={{ backgroundColor: "var(--pc-surface, var(--paper-strong))", border: "1px solid var(--pc-border, var(--line))", borderRadius: "8px", padding: "10px 12px", display: "flex", flexDirection: "column", gap: "4px", fontSize: "12px" }}>
				<div style={{ display: "flex", alignItems: "center", gap: "6px", color: "var(--pc-primary, var(--primary))", fontWeight: 700 }}>
					<Zap size={14} />
					<span>Назначенные процедуры и план лечения:</span>
				</div>
				<div style={{ color: "var(--pc-text-main, var(--ink))", lineHeight: "1.4" }}>
					{selectedTooth.plannedStageTitleRu || selectedTooth.procedureDescriptionRu || (selectedTooth.status === "healthy" ? "Контрольный осмотр и поддержание профессиональной гигиены (патологий не выявлено)" : "Плановый лечебный этап по согласованному плану")}
				</div>
			</div>

			{selectedTooth.warrantyActive && (
				<div style={{ fontSize: "12px", color: "var(--pc-success, var(--ok-fg))", display: "flex", alignItems: "center", gap: "6px" }}>
					<ShieldCheck size={16} />
					<span>Действует официальный гарантийный сертификат качества клиники DENTE</span>
				</div>
			)}

			<div style={{ backgroundColor: "var(--primary-soft)", border: "1px solid var(--line)", borderRadius: "6px", padding: "8px 10px", fontSize: "12px", color: "var(--pc-text-muted, var(--ink-muted))", display: "flex", alignItems: "center", gap: "6px" }}>
				<Heart size={14} className="text-[var(--primary)] shrink-0" />
				<span>Все манипуляции выполняются под современной местной анестезией с мягкой гелевой премедикацией места укола. <strong>Никакой боли.</strong></span>
			</div>
		</div>
	);
});

PatientToothDetailBox.displayName = "PatientToothDetailBox";
