import React from "react";
import { DenteButton } from "../../ui";
import {
	INTACT_QUADRANTS,
	UPPER_JAW_FDI_TEETH,
	LOWER_JAW_FDI_TEETH,
	type QuadrantId,
	type DynamicTeethResult,
	type IntactQuadrant,
} from "../dynamicTeethSelector";

export interface ClinicalQuickToothSelectorStripProps {
	readonly currentTooth: number | null;
	readonly dynamicTeethData: DynamicTeethResult;
	readonly showAllQuadrantsView: boolean;
	readonly setShowAllQuadrantsView: (val: boolean) => void;
	readonly selectedIntactQuadrant: QuadrantId;
	readonly setSelectedIntactQuadrant: (val: QuadrantId) => void;
	readonly activeQuadrantDef: IntactQuadrant | undefined;
	readonly handleToothSelect: (tooth: number) => void;
	readonly rightActionNode?: React.ReactNode;
}

export const ClinicalQuickToothSelectorStrip: React.FC<ClinicalQuickToothSelectorStripProps> = ({
	currentTooth, dynamicTeethData, showAllQuadrantsView, setShowAllQuadrantsView,
	selectedIntactQuadrant, setSelectedIntactQuadrant, activeQuadrantDef, handleToothSelect, rightActionNode,
}) => {
	const isPathologyMode = !dynamicTeethData.isIntact && !showAllQuadrantsView;

	return (
		<div className="flex items-center justify-between gap-2 flex-wrap min-h-[34px] py-1 text-[var(--ink)] border-b border-[var(--line-subtle)]" data-testid="clinical-quick-active-tooth-bar">
			<span className="sr-only" data-testid={isPathologyMode ? "badge-patient-teeth-pathologies" : "badge-patient-teeth-intact"}>
				{isPathologyMode ? `Патологии: ${dynamicTeethData.totalPathologies}` : "Интактно"}
			</span>
			<div className="flex items-center gap-1.5 flex-wrap">
				{isPathologyMode ? (
					<>
						{dynamicTeethData.teeth.map((t) => (
							<DenteButton key={t.tooth} type="button" variant={currentTooth === t.tooth ? "primary" : "secondary"} size="sm" onClick={() => handleToothSelect(t.tooth)} data-active={currentTooth === t.tooth} title={`Зуб ${t.tooth}: ${t.label}`} data-testid={`btn-select-active-tooth-${t.tooth}`}>
								<span className={`w-1.5 h-1.5 rounded-full shrink-0 ${currentTooth === t.tooth ? "bg-white" : "bg-[var(--teal)]"}`} />
								<span>{t.tooth}</span>
							</DenteButton>
						))}
						<DenteButton type="button" variant="secondary" size="sm" onClick={() => setShowAllQuadrantsView(true)} data-testid="btn-toggle-quadrants-view">По квадрантам</DenteButton>
					</>
				) : (
					<>
						<div className="inline-flex rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-0.5 gap-0.5">
							{INTACT_QUADRANTS.map((quad) => (
								<DenteButton key={quad.id} type="button" variant="ghost" size="sm" onClick={() => { setSelectedIntactQuadrant(quad.id); if (quad.teeth && !quad.teeth.includes(currentTooth ?? -1)) handleToothSelect(quad.teeth[2] ?? quad.teeth[0] ?? 11); }} data-active={selectedIntactQuadrant === quad.id} className={`h-7 px-2 ${selectedIntactQuadrant === quad.id ? "bg-[var(--paper)] text-[var(--teal)] shadow-2xs" : "text-[var(--muted)] hover:text-[var(--ink)]"}`} data-testid={`btn-select-quadrant-${quad.id}`} title={`${quad.label} (${quad.rangeText})`}>{quad.shortLabel}</DenteButton>
							))}
						</div>
						<div className="flex items-center gap-1 flex-wrap">
							{activeQuadrantDef?.teeth.map((t) => (
								<DenteButton key={t} type="button" variant={currentTooth === t ? "primary" : "secondary"} size="sm" onClick={() => handleToothSelect(t)} data-active={currentTooth === t} title={`Выбрать активным зуб ${t}`} data-testid={`btn-select-active-tooth-${t}`}>{t}</DenteButton>
							))}
						</div>
						{!dynamicTeethData.isIntact && (
							<DenteButton type="button" variant="secondary" size="sm" onClick={() => setShowAllQuadrantsView(false)} data-testid="btn-back-to-pathologies">К патологиям ({dynamicTeethData.totalPathologies})</DenteButton>
						)}
					</>
				)}
			</div>
			<select value={currentTooth ?? 16} onChange={(e) => handleToothSelect(Number(e.target.value))} className="sr-only" aria-hidden="true" tabIndex={-1} title="Выбрать любой зуб из анатомической формулы FDI" data-testid="select-active-tooth-fdi">
				<optgroup label="Верхняя челюсть (18–11, 21–28)">{UPPER_JAW_FDI_TEETH.map((t) => (<option key={t} value={t}>Зуб {t}</option>))}</optgroup>
				<optgroup label="Нижняя челюсть (48–41, 31–38)">{LOWER_JAW_FDI_TEETH.map((t) => (<option key={t} value={t}>Зуб {t}</option>))}</optgroup>
			</select>
			{rightActionNode && <div className="flex items-center gap-1.5 flex-wrap shrink-0 ml-auto">{rightActionNode}</div>}
		</div>
	);
};
