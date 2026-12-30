/**
 * CbctHeaderModeTabs.tsx — Вкладки рабочих пространств КЛКТ-студии (Мандат 8b).
 */

import React from "react";
import { GitCompareArrows } from "lucide-react";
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
	const fovReport =
		volume && !volume.isDisposed && !volume.isProgressivePreview
			? evaluateCbctFov(volume)
			: null;
	const trgFovHintRu =
		fovReport && fovReport.modules.trg.isSmallFov
			? formatSmallFovSummaryBanner({
					...fovReport,
					limitedModuleLabelsRu: ["ТРГ"],
					voxel: { ...fovReport.voxel, warningRu: null },
				})
			: null;
	const tmjFovHintRu =
		fovReport && fovReport.modules.tmj.isSmallFov
			? fovReport.modules.tmj.warningRu
			: null;

	return (
		<div className="hidden md:flex items-center gap-0.5 bg-[var(--paper-soft)] p-1 rounded-xl border border-[var(--line)]">
			{CBCT_WORKSPACE_TABS.map((tab) => {
				const isActive = studioMode === tab.studioMode;
				const showTrgDot = tab.studioMode === "trg" && Boolean(trgFovHintRu);
				const showTmjDot = tab.studioMode === "tmj" && Boolean(tmjFovHintRu);
				const fovHint = showTrgDot ? trgFovHintRu : showTmjDot ? tmjFovHintRu : null;
				return (
					<DenteButton
						key={tab.id}
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => onSelectStudioMode(tab.studioMode)}
						aria-pressed={isActive}
						className={`px-2 py-1 rounded-lg text-[11px] font-medium h-7 min-h-0 gap-1 border whitespace-nowrap transition-colors shrink-0 ${
							isActive
								? "[&.dente-ui-btn]:bg-[rgba(94,234,212,0.16)] [&.dente-ui-btn]:text-[var(--palette-teal-200)] [&.dente-ui-btn]:border-[rgba(94,234,212,0.55)] shadow-xs font-semibold"
								: "[&.dente-ui-btn]:bg-transparent [&.dente-ui-btn]:border-transparent [&.dente-ui-btn]:text-[var(--ink-muted)] hover:[&.dente-ui-btn]:text-[var(--ink)] hover:[&.dente-ui-btn]:bg-[var(--paper)]/60"
						}`}
						data-testid={tab.modeTestId}
						title={fovHint ? `${tab.label}: ${tab.description} · ${fovHint}` : `${tab.label}: ${tab.description}`}
					>
						{tab.studioMode === "compare" && (
							<GitCompareArrows className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
						)}
						<span>{tab.shortLabel}</span>
						{showTrgDot && (
							<span
								aria-hidden="true"
								data-testid="cbct-tab-trg-fov-dot"
								className="inline-block align-middle ml-1 w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
							/>
						)}
						{showTmjDot && (
							<span
								aria-hidden="true"
								data-testid="cbct-tab-tmj-fov-dot"
								className="inline-block align-middle ml-1 w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
							/>
						)}
					</DenteButton>
				);
			})}
		</div>
	);
};
