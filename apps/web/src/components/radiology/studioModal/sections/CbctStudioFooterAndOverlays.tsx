/**
 * CbctStudioFooterAndOverlays.tsx — мобильная нижняя панель, строка горячих клавиш
 * и дочерние оверлеи 3D-студии КЛКТ (Layer 4).
 * Возвращает React.Fragment без лишних div-обёрток.
 */

import React from "react";
import { CbctHotkeysStatusBar } from "../../CbctHotkeysStatusBar";
import { resolveCbctVolumeBitDepth, sampleCbctCursorHU } from "../../mpr/cbctFovAwareness";
import { CbctSettingsDrawer } from "../../mpr/CbctSettingsDrawer";
import { RadiologyConsultationSplit } from "../../RadiologyConsultationSplit";
import { lazyWithRetry } from "../../../../lib/lazyWithRetry";
import { DenteButton } from "../../../ui";
import { resolveValidTrgScaleMmPerPixel } from "../../cephModal/trgImageCalibration";
import type { useCbctStudioController } from "../useCbctStudioController";
import {
	formatCbctMobileBottomBarSummary,
	shouldRenderCbctMobileBottomBar,
	type CbctCephLaunchPayload,
	type CbctConsultationStudyRef,
	type CbctStudioModalState,
} from "./cbctStudioModalHelpers";

const LazyCephalometricAnalysisModal = lazyWithRetry(() => import("../../CephalometricAnalysisModal"));

type CbctStudioController = ReturnType<typeof useCbctStudioController>;

export interface CbctStudioFooterAndOverlaysProps {
	readonly patientName?: string | undefined;
	readonly patientId?: string | null | undefined;
	readonly consultationStudy?: CbctConsultationStudyRef | undefined;
	readonly effectiveApplyToDiary?: ((note: string) => void) | undefined;
	readonly state: CbctStudioModalState;
	readonly ctrl: CbctStudioController;
	readonly isHelpOpen: boolean;
	readonly onToggleHelp: () => void;
	readonly cephLaunchPayload: CbctCephLaunchPayload | null;
	readonly onCloseCephalometry: () => void;
}

export const CbctStudioFooterAndOverlays: React.FC<CbctStudioFooterAndOverlaysProps> = ({
	patientName,
	patientId,
	consultationStudy,
	effectiveApplyToDiary,
	state,
	ctrl,
	isHelpOpen,
	onToggleHelp,
	cephLaunchPayload,
	onCloseCephalometry,
}) => {
	const { studioMode } = state;
	const showMobileBottomBar =
		studioMode !== "trg" &&
		studioMode !== "compare" &&
		shouldRenderCbctMobileBottomBar(state.volume, state.loadedSliceCount);
	const cursorHu =
		showMobileBottomBar && state.volume && !state.volume.isDisposed
			? sampleCbctCursorHU(state.crosshairMm, state.volume)
			: null;
	const mobileSummary = showMobileBottomBar
		? formatCbctMobileBottomBarSummary({
				studioMode,
				activeToothFdi: state.activeCrossSection?.nearestToothFdi,
				plannedImplantCount: state.plannedImplants.length,
				selectedDiameterMm: state.selectedDiameterMm,
				selectedLengthMm: state.selectedLengthMm,
				displayBoneClass: state.displayBoneClass,
				displayTorque: state.displayTorque,
				volumeDimensions: state.volume?.dimensions ?? null,
				volumeSpacingMm: state.volume?.spacingMm ?? null,
				physicalSizeMm: state.volume?.physicalSizeMm ?? null,
				crosshairZMm: state.volume && !state.volume.isDisposed ? state.crosshairMm.z : null,
				cursorHu,
			})
		: null;

	return (
		<>
			{showMobileBottomBar && mobileSummary && (
				<div
					className="md:hidden shrink-0 px-3 pt-2.5 pb-[max(14px,env(safe-area-inset-bottom))] border-t border-[var(--line)] bg-[var(--paper-strong)] flex flex-col gap-2"
					data-testid="cbct-mobile-bottom-bar"
				>
					<div className="min-w-0 flex items-center justify-between gap-2 leading-tight">
						<span className="text-xs font-semibold text-[var(--ink)] truncate">
							{mobileSummary.primaryLabel}
						</span>
						<span className="text-[11px] font-medium text-[var(--ink-2)] truncate">
							{mobileSummary.secondaryLabel}
						</span>
					</div>
					<div className="flex items-center gap-2 w-full">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => state.setIsSidebarOpen(true)}
							className="[&.dente-ui-btn]:h-11 [&.dente-ui-btn]:min-h-[44px] [&.dente-ui-btn]:px-3.5 shrink-0"
							data-testid="cbct-mobile-open-panel-btn"
						>
							<span>Настроить</span>
						</DenteButton>
						<DenteButton
							type="button"
							variant={!state.isSidebarOpen ? "primary" : "secondary"}
							size="sm"
							onClick={studioMode === "implant" ? (ctrl.handleExportCbctToFinance ?? ctrl.handleExportToPlan) : ctrl.handleExportToEmr}
							className="flex-1 [&.dente-ui-btn]:h-[52px] [&.dente-ui-btn]:min-h-[52px] [&.dente-ui-btn]:px-4 [&.dente-ui-btn]:text-sm [&.dente-ui-btn]:font-semibold"
							data-testid="cbct-mobile-save-btn"
						>
							<span>{studioMode === "implant" ? "В смету" : "В карту"}</span>
						</DenteButton>
					</div>
				</div>
			)}

			<CbctHotkeysStatusBar
				activeViewport={state.activeViewport}
				studioMode={state.studioMode}
				volume={state.volume}
				windowScope={state.windowScope}
				hasViewportWindowOverride={Boolean(
					state.viewportWindowOverrides &&
						Object.keys(state.viewportWindowOverrides).length > 0,
				)}
				lastSavedAtIso={ctrl.lastSavedAtIso}
				clinicTimezone={ctrl.resolvedClinicTimezone}
				cursorReadout={
					state.volume && !state.volume.isDisposed
						? {
								xMm: state.crosshairMm.x,
								yMm: state.crosshairMm.y,
								zMm: state.crosshairMm.z,
								hu: sampleCbctCursorHU(state.crosshairMm, state.volume),
								bitDepth: resolveCbctVolumeBitDepth(state.volume),
							}
						: null
				}
				isHelpOpen={isHelpOpen}
				onToggleHelp={onToggleHelp}
				isPanelOpen={state.isSidebarOpen}
				onTogglePanel={() => state.setIsSidebarOpen((prev) => !prev)}
				isMaximized={state.maximizedViewport !== null}
				onToggleMaximize={() => ctrl.handleToggleMaximize(state.activeViewport)}
				isVolume3DActive={
					state.studioMode === "volume3d" ||
					(state.studioMode !== "panoramic" &&
						state.studioMode !== "implant" &&
						state.studioMode !== "endo" &&
						state.studioMode !== "trg" &&
						(state.activeViewport === "panoramic" || state.maximizedViewport === "panoramic"))
				}
			/>

			{state.isSettingsOpen && (
				<CbctSettingsDrawer
					isOpen={state.isSettingsOpen}
					onClose={() => state.setIsSettingsOpen(false)}
					onApplySaved={ctrl.handleApplyDoctorSettings}
					volume={state.volume}
				/>
			)}

			{state.isComparisonSplitOpen && (
				<div
					className="fixed inset-0 z-[100]"
					data-fullscreen-backdrop="true"
					data-radiology-darkroom="true"
					data-theme="dark"
					data-testid="cbct-comparison-split-overlay"
				>
					<RadiologyConsultationSplit
						patientName={patientName || state.patientDisplayName}
						initialLeftStudy={consultationStudy}
						initialSplitMode="dynamics"
						onClose={() => state.setIsComparisonSplitOpen(false)}
						onInsertProtocol={(note) => { effectiveApplyToDiary?.(note); }}
					/>
				</div>
			)}

			{cephLaunchPayload && (
				<React.Suspense fallback={null}>
					<LazyCephalometricAnalysisModal
						isOpen={true}
						onClose={onCloseCephalometry}
						patientId={patientId ?? undefined}
						patientName={patientName || state.patientDisplayName}
						initialImageUrl={cephLaunchPayload.imageUrl}
						initialScaleMmPerPixel={resolveValidTrgScaleMmPerPixel(cephLaunchPayload.scaleMmPerPixel)}
						initialImageSide={cephLaunchPayload.view}
					/>
				</React.Suspense>
			)}
		</>
	);
};
