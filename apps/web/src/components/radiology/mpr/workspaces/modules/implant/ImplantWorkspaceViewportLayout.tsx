import React from "react";
import { DenteButton } from "../../../../../ui";
import type { WorkspaceCommonProps } from "../../workspaceTypes";
import type { ClinicalImplantSpec, ClinicalImplantPose } from "../../implant/implantCatalog";
import { ImplantCrossSectionGrid } from "../../implant/ImplantCrossSectionGrid";
import { CrossSectionCard } from "../../implant/grid/CrossSectionCard";
import { ImplantActionButtons } from "./ImplantActionButtons";
import { ImplantSurgeonStationPanel, type ImplantSurgeonStationPanelProps } from "./ImplantSurgeonStationPanel";

export interface ImplantWorkspaceViewportLayoutProps {
	readonly viewMode: "mpr_mode" | "pano_cross_mode" | "pano_grid_mode";
	readonly onChangeViewMode?: ((mode: "mpr_mode" | "pano_cross_mode" | "pano_grid_mode") => void) | undefined;
	readonly mobileActiveTab?: string | undefined;
	readonly renderers: WorkspaceCommonProps["renderers"];
	readonly crossSections?: WorkspaceCommonProps["crossSections"];
	readonly activeCrossSectionIdx?: number | undefined;
	readonly onChangeCrossSectionIdx?: ((idx: number) => void) | undefined;
	readonly crossSectionStepMm?: number | undefined;
	readonly onChangeCrossSectionStepMm?: ((step: number) => void) | undefined;
	readonly clinicalImplant: ClinicalImplantSpec | null;
	readonly clinicalPose: ClinicalImplantPose;
	readonly jawType?: "mandible" | "maxilla" | undefined;
	readonly handleSelectTooth?: ((toothFdi: number | string) => void) | undefined;
	readonly resolvedPatient: string;
	readonly windowWidth?: number | undefined;
	readonly windowLevel?: number | undefined;
	readonly surgeonStationProps: ImplantSurgeonStationPanelProps;
}

export const ImplantWorkspaceViewportLayout: React.FC<ImplantWorkspaceViewportLayoutProps> = (props) => {
	const {
		viewMode, onChangeViewMode, mobileActiveTab, renderers, crossSections = [], activeCrossSectionIdx = 0,
		onChangeCrossSectionIdx, crossSectionStepMm = 2.0, onChangeCrossSectionStepMm,
		clinicalImplant, clinicalPose, jawType, handleSelectTooth, resolvedPatient,
		windowWidth = 4025, windowLevel = 525, surgeonStationProps,
	} = props;

	return (
		<div className="flex-1 max-lg:flex max-lg:flex-col lg:grid lg:grid-cols-2 lg:grid-rows-2 gap-1 min-h-0 overflow-hidden" data-testid="cbct-mpr-quad-grid">
			{/* Top-Left Quadrant */}
			<div className={`flex-col min-h-0 min-w-0 w-full h-full relative rounded-lg overflow-hidden border border-[var(--line)] bg-black lg:col-start-1 lg:row-start-1 ${mobileActiveTab === "panoramic" ? "flex" : "hidden lg:flex"}`} data-testid="cbct-implant-top-left-viewport">
				{viewMode === "mpr_mode" ? renderers.renderAxial("flex-1 flex flex-col w-full h-full") : renderers.renderPanoramic("flex-1 flex flex-col w-full h-full")}
			</div>

			{/* Right Half (Full Height on Desktop): 2x2 Large CrossSectionGrid vs Single Cross vs Coronal */}
			<div className={`flex-col min-h-0 min-w-0 w-full h-full relative rounded-lg overflow-hidden border border-[var(--line)] bg-[var(--paper)] lg:col-start-2 lg:row-start-1 lg:row-span-2 ${mobileActiveTab === "axial" ? "flex" : "hidden lg:flex"}`} data-testid="cbct-implant-top-right-viewport">
				{viewMode === "pano_grid_mode" ? (
					<div className="flex-1 flex flex-col min-h-0 w-full h-full" data-testid="cbct-implant-cross-section-grid-container">
						<ImplantCrossSectionGrid
							crossSections={crossSections} activeCrossSectionIdx={activeCrossSectionIdx} onChangeCrossSectionIdx={onChangeCrossSectionIdx}
							crossSectionStepMm={crossSectionStepMm} onChangeCrossSectionStepMm={onChangeCrossSectionStepMm}
							selectedImplant={clinicalImplant ?? undefined} implantPose={clinicalPose} jawType={jawType} onSelectTooth={handleSelectTooth}
							patientDisplayName={resolvedPatient} windowWidth={windowWidth} windowLevel={windowLevel} gamma={1.50}
							airCutoffHU={-500} softKnee={false} slabThicknessMm={1.0} className="flex-1 w-full h-full"
							viewMode={viewMode} onChangeViewMode={onChangeViewMode}
						/>
					</div>
				) : viewMode === "pano_cross_mode" ? (
					renderers.renderCrossSection("flex-1 flex flex-col w-full h-full", false)
				) : (
					renderers.renderCoronal("flex-1 flex flex-col w-full h-full")
				)}
			</div>

			{/* Bottom-Left Quadrant */}
			<div className={`flex-col min-h-0 min-w-0 w-full h-full relative rounded-lg overflow-hidden border border-[var(--line)] bg-black lg:col-start-1 lg:row-start-2 ${mobileActiveTab === "coronal" ? "flex" : "hidden lg:flex"}`} data-testid="cbct-implant-bottom-left-viewport">
				{viewMode === "mpr_mode" ? renderers.renderSagittal("flex-1 flex flex-col w-full h-full") : renderers.renderAxial("flex-1 flex flex-col w-full h-full")}
			</div>

			{/* Mobile Planner Column (hidden on Desktop lg+ so 2x2 cross-sections fill entire right half) */}
			<div className={`flex-col min-h-0 min-w-0 w-full h-full max-lg:flex-1 lg:hidden ${mobileActiveTab === "planner" ? "flex" : "hidden"}`} data-testid="cbct-implant-planner-column">
				<div className="flex-1 min-h-0 flex flex-col max-lg:overflow-y-auto max-lg:gap-2 max-lg:pb-4">
					{(() => {
						const resolvedCrossIdx = activeCrossSectionIdx < crossSections.length ? activeCrossSectionIdx : 0;
						const activeCrossSlice = crossSections[resolvedCrossIdx];
						if (!activeCrossSlice) return null;
						return (
							<div className="lg:hidden shrink-0 flex flex-col gap-1.5">
								{crossSections.length > 1 && onChangeCrossSectionIdx && (
									<div className="flex items-center justify-between px-2 py-1 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-xs">
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											onClick={() => onChangeCrossSectionIdx(Math.max(0, resolvedCrossIdx - 1))}
											disabled={resolvedCrossIdx <= 0}
											className="min-w-[44px] min-h-[44px] px-2 font-mono"
										>
											&lt;
										</DenteButton>
										<span className="font-mono font-medium text-[var(--ink)]">
											Срез {resolvedCrossIdx + 1} / {crossSections.length}
											{activeCrossSlice.nearestToothFdi ? ` • #${activeCrossSlice.nearestToothFdi}` : ""}
										</span>
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											onClick={() => onChangeCrossSectionIdx(Math.min(crossSections.length - 1, resolvedCrossIdx + 1))}
											disabled={resolvedCrossIdx >= crossSections.length - 1}
											className="min-w-[44px] min-h-[44px] px-2 font-mono"
										>
											&gt;
										</DenteButton>
									</div>
								)}
								<CrossSectionCard
									slice={activeCrossSlice}
									sliceIdx={resolvedCrossIdx}
									isActive={true}
									onClick={() => onChangeCrossSectionIdx?.(resolvedCrossIdx)}
									selectedImplant={clinicalImplant ?? undefined}
									implantPose={clinicalPose}
									jawType={jawType}
									showMorphometry={true}
									showGrid={true}
									windowWidth={windowWidth}
									windowLevel={windowLevel}
								/>
							</div>
						);
					})()}
					<ImplantSurgeonStationPanel {...surgeonStationProps} hideMobileActionButtons={true} />
				</div>
				<div className="lg:hidden shrink-0 bg-[var(--paper)] border-t border-[var(--line)] px-2.5 py-2 z-20">
					<ImplantActionButtons
						handleExportToPlan={surgeonStationProps.handleExportToPlan}
						handleExportToEmr={surgeonStationProps.handleExportToEmr}
					/>
				</div>
			</div>
		</div>
	);
};
