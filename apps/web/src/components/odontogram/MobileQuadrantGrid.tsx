import React, { memo } from "react";
import { DenteButton } from "../ui";
import type { OdontogramQuadrantId } from "./chart/toothChartTypes";
import type { MobileQuadrantItem } from "./mobileQuadrantData";

export interface MobileQuadrantGridProps {
	readonly quadrants: readonly MobileQuadrantItem[];
	readonly currentQuadrant: OdontogramQuadrantId;
	readonly onSelectQuadrant: (q: OdontogramQuadrantId) => void;
}

export const MobileQuadrantGrid: React.FC<MobileQuadrantGridProps> = memo(
	({ quadrants, currentQuadrant, onSelectQuadrant }) => {
		return (
			<div className="grid grid-cols-2 gap-1.5 w-full">
				{quadrants.map((quad) => {
					const isActive = currentQuadrant === quad.id;
					return (
						<DenteButton
							key={quad.id}
							type="button"
							variant="secondary"
							onClick={() => onSelectQuadrant(quad.id)}
							title={quad.title}
							data-testid={quad.testId}
							className={`mobile-quadrant-btn !h-[44px] !min-h-[44px] !px-2.5 !py-1.5 !rounded-xl !justify-between gap-1.5 ${
								isActive
									? "active !bg-[var(--teal-surface)] !border-[var(--primary)] !text-[var(--primary-text,var(--primary))] font-bold"
									: ""
							}`}
						>
							<div className="flex items-center gap-1.5 min-w-0">
								<span className="text-sm font-black font-mono leading-none">
									{quad.label}
								</span>
								<span className="text-xs font-extrabold truncate leading-none">
									{quad.jawName}
								</span>
							</div>

							<span
								className={`text-[11px] font-bold font-mono px-1.5 py-0.5 rounded-md shrink-0 ${
									isActive
										? "bg-[var(--primary)]/15 text-[var(--primary-text,var(--primary))]"
										: "bg-[var(--odontogram-surface,var(--paper-soft))] text-[var(--odontogram-ink-muted,var(--muted))] border border-[var(--odontogram-border-subtle,var(--line))]"
								}`}
							>
								{quad.teethRange}
							</span>
						</DenteButton>
					);
				})}
			</div>
		);
	},
);

MobileQuadrantGrid.displayName = "MobileQuadrantGrid";
