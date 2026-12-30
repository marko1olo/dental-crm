import React from "react";
import { Sparkles, ChevronDown } from "lucide-react";
import { DentalImplant } from "../../../../../icons/DentalIcons";
import type { ClinicalImplantSpec } from "../../implant/implantCatalog";
import type { ImplantBrandKey } from "../../../../implantSafetyEngine";
import type { EdentulousToothFdi, AlveolarRidgeMeasurement } from "../../../../alveolarRidgeMorphometry.js";
import { ImplantBrandSelector } from "./ImplantBrandSelector";
import { ImplantDimensionsSelector } from "./ImplantDimensionsSelector";
import { ImplantPoseControls, type ImplantPoseControlsProps } from "./ImplantPoseControls";
import { ImplantActionButtons } from "./ImplantActionButtons";
import { ImplantNerveAndBoneHud } from "./ImplantNerveAndBoneHud";
import { ImplantRidgeMorphometryCard } from "./ImplantRidgeMorphometryCard";

export interface ImplantSurgeonStationPanelProps {
	readonly selectedBrand: string;
	readonly onSelectBrand?: ((brand: ImplantBrandKey) => void) | undefined;
	readonly clinicalImplant: ClinicalImplantSpec | null;
	readonly selectedDiameterMm: number;
	readonly onSelectDiameterMm?: ((diameter: number) => void) | undefined;
	readonly selectedLengthMm: number;
	readonly onSelectLengthMm?: ((length: number) => void) | undefined;
	readonly platformColor: string;
	readonly currentXOffsetMm: number;
	readonly currentDepthMm: number;
	readonly currentAngulationDeg: number;
	readonly handleUpdateXOffset: (val: number) => void;
	readonly handleUpdateDepth: (val: number) => void;
	readonly handleUpdateAngulation: (val: number) => void;
	readonly handleResetPose: () => void;
	readonly axisProControls?: Partial<ImplantPoseControlsProps> | undefined;
	readonly handleExportToPlan?: (() => void) | undefined;
	readonly handleExportToEmr?: (() => void) | undefined;
	readonly hideMobileActionButtons?: boolean | undefined;
	readonly displayBoneClass: string;
	readonly displayMeanHU: number | null;
	readonly displayTorque: string;
	readonly displayNerveClearanceMm: number | null;
	readonly displayDrillingProtocol: string;
	readonly isNerveDanger: boolean;
	readonly isNerveWarning: boolean;
	readonly ridgeWidths: { w2: number | null; w4: number | null; w6: number | null; h: number | null; isAdequate: boolean; isDetected: boolean };
	readonly edentulousTooth: EdentulousToothFdi | null;
	readonly setEdentulousTooth: (tooth: EdentulousToothFdi | null) => void;
	readonly activeCrossSection?: { nearestToothFdi?: string | null } | null | undefined;
	readonly isEditing043: boolean;
	readonly setIsEditing043: React.Dispatch<React.SetStateAction<boolean>>;
	readonly edited043Text: string;
	readonly setEdited043Text: (text: string) => void;
	readonly isProtocolDirty?: boolean | undefined;
	readonly onResetProtocolDraft?: (() => void) | undefined;
	readonly edentulousData: AlveolarRidgeMeasurement | null;
	readonly resolvedPatient: string;
}

export const ImplantSurgeonStationPanel: React.FC<ImplantSurgeonStationPanelProps> = (props) => {
	const {
		selectedBrand, onSelectBrand, clinicalImplant, selectedDiameterMm, onSelectDiameterMm,
		selectedLengthMm, onSelectLengthMm, platformColor, currentXOffsetMm, currentDepthMm,
		currentAngulationDeg, handleUpdateXOffset, handleUpdateDepth, handleUpdateAngulation,
		handleResetPose, handleExportToPlan, handleExportToEmr, hideMobileActionButtons = false, displayBoneClass, displayMeanHU,
		displayTorque, displayNerveClearanceMm, displayDrillingProtocol, isNerveDanger, isNerveWarning,
		ridgeWidths, edentulousTooth, setEdentulousTooth, activeCrossSection, isEditing043,
		setIsEditing043, edited043Text, setEdited043Text, edentulousData, resolvedPatient,
	} = props;

	const activeToothLabel = activeCrossSection?.nearestToothFdi?.trim() || "";

	return (
		<div className="flex flex-col min-h-0 min-w-0 w-full max-lg:h-auto max-lg:shrink-0 lg:h-full relative rounded-lg border border-[var(--line)] bg-[var(--paper)] p-2.5 gap-2 shadow-sm overflow-hidden" data-testid="cbct-implant-surgeon-station-panel">
			<div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b border-[var(--line)] pb-1.5 shrink-0">
				<div className="flex items-center gap-1.5 min-w-0">
					<DentalImplant className="w-4 h-4 text-[var(--palette-teal-200)] shrink-0" />
					<h3 className="text-xs font-semibold text-[var(--ink)] leading-tight">Станция хирурга-имплантолога</h3>
				</div>
				<div className="flex items-center gap-1.5 text-[10px] text-[var(--ink-muted)] font-mono shrink-0">
					<span className="px-1.5 py-0.5 rounded bg-[rgba(94,234,212,0.16)] text-[var(--palette-teal-200)] font-semibold">
						{activeToothLabel ? `#${activeToothLabel}` : "Зуб не выбран"}
					</span>
					<span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: platformColor }} />
					{displayNerveClearanceMm !== null && (
						<span className={`whitespace-nowrap px-1.5 py-0.5 rounded border ${isNerveDanger ? "bg-[var(--danger-soft)] text-[var(--danger)] border-[var(--danger)]/35 font-semibold" : isNerveWarning ? "bg-[var(--warning-soft)] text-[var(--warning)] border-[var(--warning)]/35 font-semibold" : "bg-[var(--paper-soft)] text-[var(--ink-muted)] border-[var(--line)]"}`}>
							Нерв {displayNerveClearanceMm.toFixed(1)} мм
						</span>
					)}
				</div>
			</div>

			<div className="flex-1 min-h-0 flex flex-col gap-2 max-lg:overflow-visible lg:overflow-y-auto pr-0.5 pb-2">
				<div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
					<ImplantBrandSelector selectedBrand={selectedBrand} onSelectBrand={onSelectBrand} articleNumber={clinicalImplant?.articleNumber ?? ""} />
					<div className="sm:col-span-2">
						<ImplantDimensionsSelector selectedDiameterMm={selectedDiameterMm} onSelectDiameterMm={onSelectDiameterMm} selectedLengthMm={selectedLengthMm} onSelectLengthMm={onSelectLengthMm} platformColor={platformColor} />
					</div>
				</div>

				<details className="group rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-xs transition-all overflow-hidden" data-testid="cbct-implant-pose-accordion">
					<summary className="flex items-center justify-between px-2.5 py-2 cursor-pointer select-none hover:bg-[var(--paper)] text-[var(--ink)] list-none">
						<span className="font-medium">Точная настройка позиции и углов</span>
						<div className="flex items-center gap-2">
							<span className="text-[10px] font-mono text-[var(--ink-muted)]">
								{currentXOffsetMm.toFixed(1)} мм · гл. {currentDepthMm.toFixed(1)} · {currentAngulationDeg}°
							</span>
							<ChevronDown className="w-3.5 h-3.5 text-[var(--ink-muted)] group-open:rotate-180 transition-transform shrink-0" />
						</div>
					</summary>
					<div className="p-2 pt-1.5 border-t border-[var(--line)]">
						<ImplantPoseControls
							currentXOffsetMm={currentXOffsetMm}
							currentDepthMm={currentDepthMm}
							currentAngulationDeg={currentAngulationDeg}
							handleUpdateXOffset={handleUpdateXOffset}
							handleUpdateDepth={handleUpdateDepth}
							handleUpdateAngulation={handleUpdateAngulation}
							handleResetPose={handleResetPose}
							{...(props.axisProControls ?? {})}
						/>
					</div>
				</details>

				<details className="group rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-xs transition-all overflow-hidden" data-testid="cbct-implant-ai-assistant-accordion">
					<summary className="flex items-center justify-between px-2.5 py-2 cursor-pointer select-none hover:bg-[var(--paper)] text-[var(--ink-muted)] hover:text-[var(--ink)] list-none">
						<div className="flex items-center gap-1.5 font-medium">
							<Sparkles className="w-3.5 h-3.5 text-[var(--palette-teal-200)] shrink-0" />
							<span>Ассистент и морфометрия</span>
							<span className="text-[10px] text-[var(--ink-muted)] font-normal">(по запросу)</span>
						</div>
						<div className="flex items-center gap-2">
							<span className="text-[10px] font-mono text-[var(--ink-muted)]">{displayBoneClass} · {displayNerveClearanceMm !== null ? `${displayNerveClearanceMm.toFixed(1)} мм` : "—"}</span>
							<ChevronDown className="w-3.5 h-3.5 text-[var(--ink-muted)] group-open:rotate-180 transition-transform shrink-0" />
						</div>
					</summary>

					<div className="p-2 pt-1.5 flex flex-col gap-2 border-t border-[var(--line)]">
						<ImplantNerveAndBoneHud isNerveDanger={isNerveDanger} isNerveWarning={isNerveWarning} displayNerveClearanceMm={displayNerveClearanceMm} displayBoneClass={displayBoneClass} displayMeanHU={displayMeanHU} displayTorque={displayTorque} displayDrillingProtocol={displayDrillingProtocol} />
						<ImplantRidgeMorphometryCard ridgeWidths={ridgeWidths} selectedDiameterMm={selectedDiameterMm} selectedLengthMm={selectedLengthMm} edentulousTooth={edentulousTooth} setEdentulousTooth={setEdentulousTooth} activeCrossSection={activeCrossSection} isEditing043={isEditing043} setIsEditing043={setIsEditing043} edited043Text={edited043Text} setEdited043Text={setEdited043Text} isProtocolDirty={props.isProtocolDirty} onResetProtocolDraft={props.onResetProtocolDraft} edentulousData={edentulousData} resolvedPatient={resolvedPatient} handleExportToEmr={handleExportToEmr} />
					</div>
				</details>
			</div>

			<div className={`${hideMobileActionButtons ? "hidden lg:block " : ""}shrink-0 bg-[var(--paper)] mt-1 pt-2 border-t border-[var(--line)] z-20`}>
				<ImplantActionButtons handleExportToPlan={handleExportToPlan} handleExportToEmr={handleExportToEmr} />
			</div>
		</div>
	);
};
