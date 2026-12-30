import type React from "react";
import { DenteButton } from "../../ui";
import type { ToothState } from "../ToothChart";
import type { RadialMenuItem } from "./radialMenuTypes";

export interface ToothRadialPrimaryGridProps {
	readonly primaryItems: readonly RadialMenuItem[];
	readonly currentState?: ToothState | undefined;
	readonly selectedSurfaces: readonly string[];
	readonly surfaces?: readonly string[] | undefined;
	readonly onSelectWithHaptic: (state: ToothState, surfs?: readonly string[]) => void;
	readonly isMobile?: boolean | undefined;
	readonly selectedTeethCount?: number | undefined;
}

export const ToothRadialPrimaryGrid: React.FC<ToothRadialPrimaryGridProps> = ({
	primaryItems,
	currentState,
	selectedSurfaces,
	surfaces,
	onSelectWithHaptic,
	isMobile = false,
	selectedTeethCount,
}) => {
	const activeSurfaces = selectedSurfaces.length > 0 ? selectedSurfaces : surfaces;
	const isBatch = Boolean(selectedTeethCount && selectedTeethCount > 1);

	return (
		<div className="grid grid-cols-2 gap-1.5 sm:gap-2 w-full">
			{primaryItems.map((item) => {
				const isCurrent = currentState === item.state;
				return (
					<DenteButton
						key={item.id}
						type="button"
						variant="ghost"
						multiline
						onClick={() => item.state && onSelectWithHaptic(item.state, activeSurfaces)}
						className={`${
							isMobile
								? "radial-item-btn min-h-[50px] min-w-[48px] px-3 py-2.5"
								: "min-h-[38px] px-2.5 py-1.5"
						} rounded-xl font-bold flex items-center justify-between gap-1.5 border ${
							isCurrent
								? "bg-[var(--paper-soft)] border-teal-500 ring-2 ring-teal-500/30 text-[var(--ink)] font-black shadow-xs"
								: "bg-[var(--paper)] border-[var(--line)] hover:border-teal-500/50 hover:bg-[var(--paper-soft)] text-[var(--ink)]"
						}`}
						title={isBatch ? `${item.label} (применить к ${selectedTeethCount} зубам)` : item.label}
						data-testid={`radial-btn-${item.id}`}
					>
						<span className="flex items-center justify-between gap-1.5 w-full min-w-0">
							<span className="flex items-center gap-2 min-w-0 flex-1">
								<span className="shrink-0 flex items-center justify-center">{item.icon}</span>
								<span className="text-xs font-extrabold leading-tight text-left break-words line-clamp-2">
									{item.shortLabel}
									{isBatch && (
										<span className="ml-1 text-[10px] text-[var(--teal-text)] font-mono font-bold">
											(×{selectedTeethCount})
										</span>
									)}
								</span>
							</span>
							<span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--paper-soft)] text-[var(--muted)] font-mono font-bold shrink-0 border border-[var(--line-subtle)]">
								{item.hotkey}
							</span>
						</span>
					</DenteButton>
				);
			})}
		</div>
	);
};
