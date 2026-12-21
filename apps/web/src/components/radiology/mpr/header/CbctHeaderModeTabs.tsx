/**
 * CbctHeaderModeTabs.tsx — Вкладки рабочих пространств КЛКТ-студии (Мандат 8b).
 */

import React from "react";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import { DenteButton } from "../../../ui";
import { evaluateCbctFov, formatSmallFovSummaryBanner } from "../cbctFovAwareness";
import { CBCT_WORKSPACE_TABS, type StudioMode } from "../cbctStudioTypes";

export interface CbctHeaderModeTabsProps {
	readonly studioMode: StudioMode;
	readonly onSelectStudioMode: (mode: StudioMode) => void;
	readonly volume?: CbctVoxelVolume | null | undefined;
}

export const CbctHeaderModeTabs: React.FC<CbctHeaderModeTabsProps> = ({
	studioMode,
	onSelectStudioMode,
	volume,
}) => {
	const trgFovHintRu =
		volume && !volume.isDisposed && !volume.isProgressivePreview
			? (() => {
					const report = evaluateCbctFov(volume);
					if (!report.modules.trg.isSmallFov) return null;
					return formatSmallFovSummaryBanner({
						...report,
						limitedModuleLabelsRu: ["ТРГ"],
						voxel: { ...report.voxel, warningRu: null },
					});
				})()
			: null;

	return (
		<div className="hidden md:flex items-center gap-1 bg-[var(--paper-soft)] p-1 rounded-xl border border-[var(--line)]">
			{CBCT_WORKSPACE_TABS.map((tab) => {
				const isActive = studioMode === tab.studioMode;
				const showTrgDot = tab.studioMode === "trg" && Boolean(trgFovHintRu);
				return (
					<DenteButton
						key={tab.id}
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => onSelectStudioMode(tab.studioMode)}
						aria-pressed={isActive}
						className={`px-2.5 py-1 rounded-lg text-[11px] font-medium h-7 min-h-0 gap-1 border whitespace-nowrap transition-colors ${
							isActive
								? "[&.dente-ui-btn]:bg-[var(--primary)]/15 [&.dente-ui-btn]:text-[var(--primary)] [&.dente-ui-btn]:border-[var(--primary)]/60 shadow-xs font-semibold"
								: "[&.dente-ui-btn]:bg-transparent [&.dente-ui-btn]:border-transparent [&.dente-ui-btn]:text-[var(--ink-muted)] hover:[&.dente-ui-btn]:text-[var(--ink)] hover:[&.dente-ui-btn]:bg-[var(--paper)]/60"
						}`}
						data-testid={tab.modeTestId}
						title={showTrgDot && trgFovHintRu ? `${tab.description} · ${trgFovHintRu}` : tab.description}
					>
						<span>{tab.label}</span>
						{showTrgDot && (
							<span
								aria-hidden="true"
								data-testid="cbct-tab-trg-fov-dot"
								className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
							/>
						)}
					</DenteButton>
				);
			})}
		</div>
	);
};
