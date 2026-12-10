/**
 * CbctHeaderModeTabs.tsx — Вкладки рабочих пространств КЛКТ-студии (Мандат 8b).
 */

import React from "react";
import { DenteButton } from "../../../ui";
import { CBCT_WORKSPACE_TABS, type StudioMode } from "../cbctStudioTypes";

export interface CbctHeaderModeTabsProps {
	readonly studioMode: StudioMode;
	readonly onSelectStudioMode: (mode: StudioMode) => void;
}

export const CbctHeaderModeTabs: React.FC<CbctHeaderModeTabsProps> = ({
	studioMode,
	onSelectStudioMode,
}) => {
	return (
		<div className="hidden md:flex items-center gap-1 bg-[var(--paper-soft)] p-1 rounded-xl border border-[var(--line)]">
			{CBCT_WORKSPACE_TABS.map((tab) => {
				const isActive = studioMode === tab.studioMode;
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
						title={tab.description}
					>
						<span>{tab.label}</span>
					</DenteButton>
				);
			})}
		</div>
	);
};
