import React from "react";
import { DenteButton } from "../../ui/index.js";
import { SHADE_SWATCH_MAP } from "../labShadesData";

interface DentalLabBleachGridProps {
	readonly selectedShade: string;
	readonly onSelectShade: (shade: string) => void;
}

export function DentalLabBleachGrid({
	selectedShade,
	onSelectShade,
}: DentalLabBleachGridProps) {
	return (
		<div className="space-y-2">
			<div className="flex flex-col md:flex-row md:items-center gap-1.5">
				<span className="text-[11px] font-semibold text-[var(--ink-muted)] w-28 shrink-0">
					3D Bleach:
				</span>
				<div className="flex flex-wrap items-center gap-1.5 flex-1 max-w-full overflow-x-auto scrollbar-none overscroll-contain py-0.5">
					{["0M1", "0M2", "0M3"].map((shade) => {
						const isSelected = selectedShade === shade;
						const swatch = SHADE_SWATCH_MAP[shade];

						return (
							<DenteButton
								key={shade}
								type="button"
								variant="secondary"
								size="lg"
								onClick={() => onSelectShade(shade)}
								aria-label={`Оттенок 3D Bleach ${shade}`}
								title={
									swatch
										? `${shade}: ${swatch.desc}`
										: `Выбрать оттенок ${shade}`
								}
								className={`min-h-[44px] min-w-[56px] md:min-w-[64px] px-2.5 text-xs font-bold font-mono ${
									isSelected
										? "bg-[var(--primary)] text-[var(--primary-fg)] border-[var(--primary)] ring-2 ring-[var(--primary)] ring-offset-1 font-extrabold"
										: ""
								}`}
								data-testid={`vita-shade-${shade}`}
							>
								<span
									className="w-3.5 h-3.5 rounded-full shrink-0 border border-black/20 dark:border-white/30 shadow-2xs"
									style={{
										backgroundColor: swatch?.bg || "var(--paper)",
										borderColor: swatch?.border || "var(--line)",
									}}
									aria-hidden="true"
								/>
								<span>{shade}</span>
							</DenteButton>
						);
					})}
				</div>
			</div>

			<div className="flex flex-col md:flex-row md:items-center gap-1.5">
				<span className="text-[11px] font-semibold text-[var(--ink-muted)] w-28 shrink-0">
					Bleach (BL1–BL4):
				</span>
				<div className="flex flex-wrap items-center gap-1.5 flex-1 max-w-full overflow-x-auto scrollbar-none overscroll-contain py-0.5">
					{["BL1", "BL2", "BL3", "BL4"].map((shade) => {
						const isSelected = selectedShade === shade;
						const swatch = SHADE_SWATCH_MAP[shade];

						return (
							<DenteButton
								key={shade}
								type="button"
								variant="secondary"
								size="lg"
								onClick={() => onSelectShade(shade)}
								aria-label={`Оттенок Bleach ${shade}`}
								title={
									swatch
										? `${shade}: ${swatch.desc}`
										: `Выбрать оттенок ${shade}`
								}
								className={`min-h-[44px] min-w-[56px] md:min-w-[64px] px-2.5 text-xs font-bold font-mono ${
									isSelected
										? "bg-[var(--primary)] text-[var(--primary-fg)] border-[var(--primary)] ring-2 ring-[var(--primary)] ring-offset-1 font-extrabold"
										: ""
								}`}
								data-testid={`vita-shade-${shade}`}
							>
								<span
									className="w-3.5 h-3.5 rounded-full shrink-0 border border-black/20 dark:border-white/30 shadow-2xs"
									style={{
										backgroundColor: swatch?.bg || "var(--paper)",
										borderColor: swatch?.border || "var(--line)",
									}}
									aria-hidden="true"
								/>
								<span>{shade}</span>
							</DenteButton>
						);
					})}
				</div>
			</div>
		</div>
	);
}
