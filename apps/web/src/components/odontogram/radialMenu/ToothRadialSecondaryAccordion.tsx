import { ChevronDown, ChevronUp } from "lucide-react";
import type React from "react";
import { DenteButton } from "../../ui";
import type { ToothState } from "../ToothChart";
import type { RadialMenuItem } from "./radialMenuTypes";

export interface ToothRadialSecondaryAccordionProps {
	readonly secondaryItems: readonly RadialMenuItem[];
	readonly currentState?: ToothState | undefined;
	readonly selectedSurfaces: readonly string[];
	readonly surfaces?: readonly string[] | undefined;
	readonly onSelectWithHaptic: (state: ToothState, surfs?: readonly string[]) => void;
	readonly isOpen: boolean;
	readonly setIsOpen: React.Dispatch<React.SetStateAction<boolean>>;
	readonly isMobile?: boolean | undefined;
	readonly selectedTeethCount?: number | undefined;
}

export const ToothRadialSecondaryAccordion: React.FC<ToothRadialSecondaryAccordionProps> = ({
	secondaryItems,
	currentState,
	selectedSurfaces,
	surfaces,
	onSelectWithHaptic,
	isOpen,
	setIsOpen,
	isMobile = false,
	selectedTeethCount,
}) => {
	const activeSurfaces = selectedSurfaces.length > 0 ? selectedSurfaces : surfaces;
	const isBatch = Boolean(selectedTeethCount && selectedTeethCount > 1);

	return (
		<div className="flex flex-col gap-1">
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={() => setIsOpen((prev) => !prev)}
				className="w-full flex items-center justify-between px-3 py-2 min-h-[44px] sm:min-h-[32px] text-xs font-bold text-[var(--muted)] hover:text-[var(--ink)]"
				rightIcon={isOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
			>
				<span className="flex items-center gap-1">
					<span>Другие клинические статусы</span>
					<span className="text-[10px] text-[var(--muted)] font-normal">
						(Периодонтит, Имплант, Корень)
					</span>
				</span>
			</DenteButton>

			{isOpen && (
				<div className="grid grid-cols-2 gap-1.5 p-2 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)]">
					{secondaryItems.map((item) => {
						const isCurrent = currentState === item.state;
						return (
							<DenteButton
								key={item.id}
								type="button"
								variant="ghost"
								multiline
								onClick={() => item.state && onSelectWithHaptic(item.state, activeSurfaces)}
								className={`${
									isMobile ? "min-h-[44px] text-xs px-2.5 py-1.5" : "min-h-[32px] text-xs px-2 py-1"
								} rounded-lg font-bold flex items-center justify-between gap-1.5 border ${
									isCurrent
										? "bg-[var(--paper)] border-teal-500 font-black ring-1 ring-teal-500/30 text-[var(--ink)]"
										: "bg-[var(--paper)] border-[var(--line)] hover:border-teal-500/40 text-[var(--ink)]"
								}`}
								title={isBatch ? `${item.label} (применить к ${selectedTeethCount} зубам)` : item.label}
								data-testid={`radial-btn-${item.id}`}
							>
								<span className="flex items-center justify-between gap-1.5 w-full min-w-0">
									<span className="flex items-center gap-1.5 min-w-0">
										<span className="shrink-0">{item.icon}</span>
										<span className="text-[11px] leading-tight break-words font-bold">
											{item.shortLabel}
											{isBatch && (
												<span className="ml-1 text-[9px] text-[var(--teal-text)] font-mono font-bold">
													(×{selectedTeethCount})
												</span>
											)}
										</span>
									</span>
									<span className="text-[9px] px-1 py-0.2 rounded bg-[var(--paper-soft)] text-[var(--muted)] font-mono font-bold shrink-0">
										{item.hotkey}
									</span>
								</span>
							</DenteButton>
						);
					})}
				</div>
			)}
		</div>
	);
};
