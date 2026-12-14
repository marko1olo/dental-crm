/**
 * CbctHeaderBar.tsx — Верхняя панель управления просмотрщика КЛКТ (Мандаты 8e, 8b <= 120 строк).
 */

import React, { useState } from "react";
import { Sliders } from "lucide-react";
import type { CbctHeaderBarProps } from "./header/CbctHeaderTypes";
import { CbctHeaderPatientInfo } from "./header/CbctHeaderPatientInfo";
import { CbctHeaderModeTabs } from "./header/CbctHeaderModeTabs";
import { CbctHeaderExportActions } from "./header/CbctHeaderExportActions";
import { CbctHeaderLayoutButtons } from "./header/CbctHeaderLayoutButtons";
import { CbctHeaderStudioMenu } from "./header/CbctHeaderStudioMenu";
import { CbctContrastPopover } from "./CbctContrastPopover";
import { DenteButton } from "../../ui";

export * from "./header/CbctHeaderTypes";

export const CbctHeaderBar: React.FC<CbctHeaderBarProps> = (props) => {
	const [isContrastOpen, setIsContrastOpen] = useState(false);
	const {
		resolvedPatientName, loadedSliceCount, volume, studioMode, handleSelectStudioMode,
		handleExportToEmr, handleExportCbctToFinance, handleExportPdfReport, onCopySnapshotToClipboard,
		viewLayout, setViewLayout, isFullscreen, handleToggleFullscreenModal, onClose,
		isStudioMenuOpen, setIsStudioMenuOpen, studioMenuRef, handleResetAll, handleAutoDetectArch,
		showDentalArch, setShowDentalArch, showEdgeRulers, setShowEdgeRulers,
		windowWidth, windowLevel, onChangeWindowWidth, onChangeWindowLevel,
		slabThicknessMm, onChangeSlabThicknessMm, slabMode, onChangeSlabMode,
		isUnsharpActive, onToggleUnsharp, onSelectPreset,
	} = props;

	return (
		<header className="h-12 min-h-[48px] px-2.5 sm:px-3 py-1 bg-[var(--paper-strong)] border-b border-[var(--line)] flex items-center gap-1.5 sm:gap-2 lg:gap-4 select-none flex-shrink-0 z-30 relative">
			<div className="min-w-0 shrink-0 flex items-center">
				<CbctHeaderPatientInfo resolvedPatientName={resolvedPatientName} loadedSliceCount={loadedSliceCount} volume={volume} />
			</div>
			<div className="shrink-0 flex items-center">
				<CbctHeaderModeTabs studioMode={studioMode} onSelectStudioMode={handleSelectStudioMode} />
			</div>

			<div className="ml-auto shrink-0 flex items-center justify-end gap-1.5">
				{onChangeWindowWidth && onChangeWindowLevel && (
					<div className="relative md:hidden">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => setIsContrastOpen((prev) => !prev)}
							className="h-8 max-md:[&.dente-ui-btn]:min-h-[44px] max-md:[&.dente-ui-btn]:h-11 max-md:[&.dente-ui-btn]:w-11 max-md:[&.dente-ui-btn]:min-w-[44px] max-lg:px-0 max-lg:gap-0 lg:px-2 text-xs gap-1 shadow-none text-[var(--ink)]"
							title="Настройка контраста и яркости (W/L)"
							data-testid="cbct-header-wl-toggle-btn"
							leftIcon={<Sliders className="w-3.5 h-3.5 text-[var(--ink)]" />}
						>
							<span className="hidden lg:inline">W/L</span>
						</DenteButton>
						<CbctContrastPopover
							isOpen={isContrastOpen}
							windowWidth={windowWidth ?? 1500}
							windowLevel={windowLevel ?? 300}
							onChangeWindowWidth={onChangeWindowWidth}
							onChangeWindowLevel={onChangeWindowLevel}
							slabThicknessMm={slabThicknessMm ?? 1.0}
							onChangeSlabThicknessMm={onChangeSlabThicknessMm}
							slabMode={slabMode ?? "single"}
							onChangeSlabMode={onChangeSlabMode}
							isUnsharpActive={isUnsharpActive}
							onToggleUnsharp={onToggleUnsharp}
							onSelectPreset={onSelectPreset}
						/>
					</div>
				)}

				<CbctHeaderExportActions
					studioMode={studioMode}
					isSidebarOpen={props.isSidebarOpen}
					handleExportToEmr={handleExportToEmr} handleExportCbctToFinance={handleExportCbctToFinance}
					handleExportPdfReport={handleExportPdfReport} onCopySnapshotToClipboard={onCopySnapshotToClipboard}
				/>

				<CbctHeaderStudioMenu
					isStudioMenuOpen={isStudioMenuOpen}
					setIsStudioMenuOpen={setIsStudioMenuOpen}
					studioMenuRef={studioMenuRef}
					handleResetAll={handleResetAll}
					handleAutoDetectArch={handleAutoDetectArch}
					showDentalArch={showDentalArch}
					setShowDentalArch={setShowDentalArch}
					showEdgeRulers={showEdgeRulers}
					setShowEdgeRulers={setShowEdgeRulers}
					archControlMode={props.archControlMode}
					onToggleArchControlMode={props.onToggleArchControlMode}
					handleAlignOcclusalHorizon={props.handleAlignOcclusalHorizon}
				/>

				<CbctHeaderLayoutButtons
					viewLayout={viewLayout}
					setViewLayout={setViewLayout}
					isFullscreen={isFullscreen}
					handleToggleFullscreenModal={handleToggleFullscreenModal}
					onClose={onClose}
				/>
			</div>
		</header>
	);
};
