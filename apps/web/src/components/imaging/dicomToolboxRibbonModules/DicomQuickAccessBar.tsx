/**
 * DicomQuickAccessBar.tsx — Верхняя панель быстрого доступа DENTE КТ (Layer 4)
 * Mandate 8b: строго <= 120 строк.
 */

import React from "react";
import type { DicomQuickAccessBarProps } from "./types.js";
import { DicomQuickAccessTabs } from "./DicomQuickAccessTabs.js";
import { DicomQuickAccessTools } from "./DicomQuickAccessTools.js";
import { DicomQuickAccessPresets } from "./DicomQuickAccessPresets.js";
import { DicomQuickAccessActions } from "./DicomQuickAccessActions.js";
import { DARKROOM_TOKEN_SCOPE } from "../darkroomTokens.js";

export const DicomQuickAccessBar: React.FC<DicomQuickAccessBarProps> = ({
	layout = "ribbon",
	activeTool,
	onSelectTool,
	activeTab,
	onTabChange,
	viewportState,
	onViewportChange,
	isMeasureMenuOpen,
	onToggleMeasureMenu,
	onCloseMeasureMenu,
	measureMenuRef,
	onOpenHuProfile,
	onInstantScreenCapture,
	isWindowPanelOpen,
	onToggleWindowPanel,
	isClippingPanelOpen,
	onToggleClippingPanel,
	isClippingApplied,
	onAiAnalyze,
	isAiAnalyzing,
	aiReport,
	hasAiFindings,
	onToggleFindingsDrawer,
	onNormaClick,
	isNormaApplied,
	patientName,
	isFullscreen,
	onToggleFullscreen,
	onClose,
}) => {
	if (layout === "dock") {
		return (
			<aside
				id="dicom-mpr-toolbar"
				data-testid="dicom-toolbox-ribbon"
				data-tour="imaging-filter"
				data-radiology-darkroom="true"
				style={DARKROOM_TOKEN_SCOPE}
				className="w-[210px] max-md:w-14 shrink-0 bg-[var(--palette-graphite-900)] border-r border-[var(--palette-graphite-750)] text-[var(--palette-graphite-100)] p-2 flex flex-col gap-3 overflow-y-auto select-none"
			>
				<div className="flex flex-col gap-1.5">
					<span className="max-md:hidden text-[11px] font-semibold text-[var(--palette-graphite-300)] px-1">
						Инструменты
					</span>
					<DicomQuickAccessTools
						layout="dock"
						activeTool={activeTool}
						onSelectTool={onSelectTool}
						isMeasureMenuOpen={isMeasureMenuOpen}
						onToggleMeasureMenu={onToggleMeasureMenu}
						onCloseMeasureMenu={onCloseMeasureMenu}
						measureMenuRef={measureMenuRef}
						onOpenHuProfile={onOpenHuProfile}
						onInstantScreenCapture={onInstantScreenCapture}
					/>
				</div>

				<div className="flex flex-col gap-1.5 pt-2 border-t border-[var(--palette-graphite-750)]">
					<DicomQuickAccessPresets
						layout="dock"
						viewportState={viewportState}
						onViewportChange={onViewportChange}
						isWindowPanelOpen={isWindowPanelOpen}
						onToggleWindowPanel={onToggleWindowPanel}
						isClippingPanelOpen={isClippingPanelOpen}
						onToggleClippingPanel={onToggleClippingPanel}
						isClippingApplied={isClippingApplied}
					/>
				</div>
			</aside>
		);
	}

	return (
		<div
			id="dicom-mpr-toolbar"
			data-testid="dicom-toolbox-ribbon"
			data-tour="imaging-filter"
			data-radiology-darkroom="true"
			style={DARKROOM_TOKEN_SCOPE}
			className="overflow-x-auto scrollbar-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden touch-pan-x shrink-0 px-2 flex items-center justify-between gap-2 select-none flex-nowrap whitespace-nowrap bg-[var(--palette-graphite-900)] border-b border-[var(--palette-graphite-750)] text-[var(--palette-graphite-100)] h-11 min-h-[44px]"
		>
			<DicomQuickAccessTabs activeTab={activeTab} onTabChange={onTabChange} />

			<div className="flex items-center gap-1 shrink-0">
				<DicomQuickAccessTools
					activeTool={activeTool}
					onSelectTool={onSelectTool}
					isMeasureMenuOpen={isMeasureMenuOpen}
					onToggleMeasureMenu={onToggleMeasureMenu}
					onCloseMeasureMenu={onCloseMeasureMenu}
					measureMenuRef={measureMenuRef}
					onOpenHuProfile={onOpenHuProfile}
					onInstantScreenCapture={onInstantScreenCapture}
				/>
				<DicomQuickAccessPresets
					viewportState={viewportState}
					onViewportChange={onViewportChange}
					isWindowPanelOpen={isWindowPanelOpen}
					onToggleWindowPanel={onToggleWindowPanel}
					isClippingPanelOpen={isClippingPanelOpen}
					onToggleClippingPanel={onToggleClippingPanel}
					isClippingApplied={isClippingApplied}
				/>
			</div>

			<DicomQuickAccessActions
				onAiAnalyze={onAiAnalyze}
				isAiAnalyzing={isAiAnalyzing}
				aiReport={aiReport}
				hasAiFindings={hasAiFindings}
				onToggleFindingsDrawer={onToggleFindingsDrawer}
				onNormaClick={onNormaClick}
				isNormaApplied={isNormaApplied}
				patientName={patientName}
				isFullscreen={isFullscreen}
				onToggleFullscreen={onToggleFullscreen}
				onClose={onClose}
			/>
		</div>
	);
};
