import type React from "react";
import { DenteButton } from "../../ui";
import { SURFACE_CHIPS } from "./radialMenuPresets";

export interface ToothRadialSurfaceBarProps {
	readonly isPrimary: boolean;
	readonly selectedSurfaces: readonly string[];
	readonly setSelectedSurfaces: React.Dispatch<React.SetStateAction<string[]>>;
	readonly onSelectSurfaces?: ((surfaces: readonly string[]) => void) | undefined;
	readonly isMobile?: boolean | undefined;
}

export const ToothRadialSurfaceBar: React.FC<ToothRadialSurfaceBarProps> = ({
	isPrimary,
	selectedSurfaces,
	setSelectedSurfaces,
	onSelectSurfaces,
	isMobile = false,
}) => {
	const testIdPrefix = isMobile ? "radial-mobile-quick-surf" : "radial-desktop-quick-surf";

	return (
		<div className="flex flex-col gap-1 px-2 py-1.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)]">
			<div className="flex items-center justify-between">
				<span className="text-[10px] font-bold tracking-wider text-[var(--muted)]">
					Поверхности:
				</span>
				<span className="text-[10px] font-mono font-bold text-[var(--teal-text)]">
					{selectedSurfaces.length > 0 ? selectedSurfaces.join("") : "вся коронка"}
				</span>
			</div>
			<div className="flex items-center gap-1 flex-wrap">
				{SURFACE_CHIPS.map((chip) => {
					const isSingleSurface = chip.surfs.length === 1;
					const isMatch = isSingleSurface
						? selectedSurfaces.includes(chip.surfs[0])
						: chip.surfs.length === selectedSurfaces.length &&
							chip.surfs.every((s) => selectedSurfaces.includes(s));
					return (
						<DenteButton
							key={chip.label}
							type="button"
							variant={isMatch ? "primary" : "secondary"}
							onClick={() => {
								const next = isSingleSurface
									? (selectedSurfaces.includes(chip.surfs[0])
											? selectedSurfaces.filter((s) => s !== chip.surfs[0])
											: [...selectedSurfaces, chip.surfs[0]])
									: isMatch
										? []
										: [...chip.surfs];
								setSelectedSurfaces(next);
								onSelectSurfaces?.(next);
							}}
							className={`${isMobile ? "min-h-[44px] min-w-[44px] text-xs px-3 py-1.5 h-auto" : "min-h-[26px] text-[11px] px-2 py-0.5 h-auto"} rounded-md font-mono font-black ${
								isMatch ? "shadow-2xs scale-105" : ""
							}`}
							title={chip.title}
							data-testid={`${testIdPrefix}-${chip.label.replace("/", "-")}`}
						>
							[{chip.label}]
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
};
