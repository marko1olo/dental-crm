/**
 * ClinicalToothFormulaSection.tsx — Interactive FDI Dental Formula & Status Selector
 */

import React from "react";
import { DENTAL_TOOTH_STATUS_DICTIONARY, FDI_ADULT_TEETH } from "../../egiszRemdEngine";
import { DenteButton } from "../../../ui";

export interface ClinicalToothFormulaSectionProps {
	readonly selectedTooth: number;
	readonly onSelectTooth: (tooth: number) => void;
	readonly toothStates: Record<number, string>;
	readonly onUpdateToothStatus: (tooth: number, status: string) => void;
}

export const ClinicalToothFormulaSection: React.FC<ClinicalToothFormulaSectionProps> = ({
	selectedTooth,
	onSelectTooth,
	toothStates,
	onUpdateToothStatus,
}) => {
	const renderQuadrantRow = (teeth: readonly number[]) => (
		<div className="grid grid-cols-8 md:grid-cols-16 gap-1">
			{teeth.map((t) => {
				const st = toothStates[t] || "Healthy";
				const stObj = DENTAL_TOOTH_STATUS_DICTIONARY[st] || { shortSymbol: "З", color: "var(--success)" };
				const isSelected = selectedTooth === t;
				return (
					<DenteButton
						key={t}
						variant="secondary"
						size="sm"
						onClick={() => onSelectTooth(t)}
						className={`!h-auto !min-h-[42px] !px-1 !py-1 !flex-col !gap-0.5 ${isSelected ? "!border-2 !border-[var(--primary)] bg-[var(--paper-soft)]" : ""}`}
					>
						<span className="text-[10px] font-bold text-[var(--ink-muted)] leading-none">{t}</span>
						<span className="text-xs font-bold leading-none" style={{ color: stObj.color }}>
							{stObj.shortSymbol}
						</span>
					</DenteButton>
				);
			})}
		</div>
	);

	return (
		<div className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3.5">
			<div className="flex flex-wrap items-center justify-between gap-2 mb-2">
				<div className="text-sm font-semibold text-[var(--ink)]">
					Зубная формула (Одонтограмма)
				</div>
				<div className="text-xs text-[var(--ink-muted)]">
					Выбран зуб: <strong className="text-[var(--primary)]">{selectedTooth}</strong> (Статус: {DENTAL_TOOTH_STATUS_DICTIONARY[toothStates[selectedTooth] || "Healthy"]?.labelRu || "Интактен"})
				</div>
			</div>

			<div className="flex flex-col gap-1">
				{renderQuadrantRow(FDI_ADULT_TEETH.slice(0, 16))}
				{renderQuadrantRow(FDI_ADULT_TEETH.slice(16, 32))}
			</div>

			<div className="flex flex-wrap gap-1.5 mt-3">
				{Object.entries(DENTAL_TOOTH_STATUS_DICTIONARY).map(([key, val]) => {
					const active = (toothStates[selectedTooth] || "Healthy") === key;
					return (
						<DenteButton
							key={key}
							variant={active ? "secondary" : "ghost"}
							size="sm"
							onClick={() => onUpdateToothStatus(selectedTooth, key)}
							className={active ? "border-[var(--primary)] bg-[var(--paper-soft)] text-[var(--ink)] shadow-xs" : ""}
						>
							<span className="font-semibold" style={{ color: val.color }}>{val.shortSymbol}</span> &bull; {val.labelRu}
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
};
