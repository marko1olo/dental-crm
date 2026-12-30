/**
 * DENTE CRM — DICOM AI Findings Drawer
 * Side-sheet displaying detected pathologies (caries, periodontitis, fillings)
 * with explicit practitioner confirmation before updating the dental chart.
 *
 * Strict invariants: Mandate 8b (<=120 lines), Mandate 8e (Doctor Autonomy).
 */

import React from "react";
import { AlertTriangle, Info, Sparkles, X } from "lucide-react";
import type { planVisiographFindings } from "./visiographFindings.js";
import { DicomAiFindingsList } from "./aiFindings/DicomAiFindingsList.js";
import { DicomAiFindingsFooter } from "./aiFindings/DicomAiFindingsFooter.js";
import { DenteButton } from "../ui/DenteButton.js";

export interface DicomAiFindingsDrawerProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly plan: ReturnType<typeof planVisiographFindings> | null;
	readonly selectedFindingCodes: Set<string>;
	readonly setSelectedFindingCodes: React.Dispatch<React.SetStateAction<Set<string>>>;
	readonly appliedToothCodes: readonly string[];
	readonly formulaFailure: string | null;
	readonly aiReport: string | null;
	readonly isApplyingToChart: boolean;
	readonly onApplyFindingsToChart: () => void;
}

export const DicomAiFindingsDrawer: React.FC<DicomAiFindingsDrawerProps> = ({
	isOpen, onClose, plan, selectedFindingCodes, setSelectedFindingCodes,
	appliedToothCodes, formulaFailure, aiReport, isApplyingToChart, onApplyFindingsToChart,
}) => {
	if (!isOpen) return null;

	return (
		<div
			data-testid="dicom-ai-findings-drawer"
			className="w-[340px] max-w-full bg-[#0f151b] border-l border-[#1e2933] text-[#f1f5f9] flex flex-col z-10 shadow-2xl"
		>
			<div className="px-4 py-3 border-b border-[#1e2933] flex items-center justify-between bg-[#141c24]">
				<div className="flex items-center gap-2">
					<Sparkles size={16} className="text-[var(--palette-teal-300)]" />
					<span className="font-bold text-xs text-[#f8fafc]">Области внимания (разбор снимка)</span>
				</div>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onClose}
					aria-label="Скрыть панель"
					title="Скрыть панель"
					className="text-slate-400 hover:text-white"
					leftIcon={<X size={16} />}
				/>
			</div>

			<div style={{ flex: 1, overflowY: "auto", padding: "16px", display: "flex", flexDirection: "column", gap: "14px" }}>
				<div style={{ fontSize: "12px", color: "var(--ink)", backgroundColor: "var(--paper-soft)", border: "1px solid var(--line)", borderRadius: "8px", padding: "10px", lineHeight: "1.4", display: "flex", alignItems: "flex-start", gap: "8px" }}>
					<Info size={16} className="text-[var(--primary-text)] shrink-0 mt-0.5" />
					<span>Предварительный анализ. Данные <strong>не перезаписывают</strong> зубную формулу автоматически. Врач проверяет снимок и подтверждает внесение.</span>
				</div>

				<DicomAiFindingsList plan={plan} selectedFindingCodes={selectedFindingCodes} setSelectedFindingCodes={setSelectedFindingCodes} appliedToothCodes={appliedToothCodes} />

				{plan && plan.noFormulaStateCodes.length > 0 && (
					<div style={{ fontSize: "12px", color: "var(--warning, #fbbf24)", backgroundColor: "var(--warning-soft, rgba(245, 158, 11, 0.1))", border: "1px solid var(--warning, rgba(245, 158, 11, 0.3))", borderRadius: "8px", padding: "10px", lineHeight: "1.4", display: "flex", alignItems: "center", gap: "6px" }}>
						<AlertTriangle size={14} style={{ flexShrink: 0 }} />
						<span>Зубы {plan.noFormulaStateCodes.join(", ")} требуют внимания/наблюдения. Отметьте их на одонтограмме вручную.</span>
					</div>
				)}

				{formulaFailure && (
					<div style={{ fontSize: "12px", color: "var(--danger, #f87171)", backgroundColor: "var(--danger-soft, rgba(239, 68, 68, 0.1))", border: "1px solid var(--danger, rgba(239, 68, 68, 0.3))", borderRadius: "8px", padding: "10px", lineHeight: "1.4" }}>
						{formulaFailure}
					</div>
				)}

				{aiReport && (
					<details style={{ marginTop: "auto", fontSize: "12px", color: "var(--ink-muted, #94a3b8)" }}>
						<summary style={{ cursor: "pointer", padding: "6px 0", color: "var(--ink, #cbd5e1)", fontWeight: 600 }}>Полный отчёт модели</summary>
						<div style={{ whiteSpace: "pre-wrap", backgroundColor: "var(--paper-soft)", color: "var(--ink)", padding: "10px", borderRadius: "6px", border: "1px solid var(--line)", marginTop: "6px", maxHeight: "160px", overflowY: "auto", fontFamily: "monospace", fontSize: "11px" }}>
							{aiReport}
						</div>
					</details>
				)}
			</div>

			{plan && plan.groups.length > 0 && (
				<DicomAiFindingsFooter
					isApplyingToChart={isApplyingToChart}
					onApplyFindingsToChart={onApplyFindingsToChart}
				/>
			)}
		</div>
	);
};
