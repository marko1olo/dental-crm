import React from "react";
import { DenteButton } from "../../ui/index.js";
import { SHADE_SWATCH_MAP, CHROMASCOP_GROUPS } from "../labShadesData";

export interface DentalLabChromascopGridProps {
	readonly selectedShade: string;
	readonly onSelectShade: (shade: string) => void;
}

export function DentalLabChromascopGrid({
	selectedShade,
	onSelectShade,
}: DentalLabChromascopGridProps): React.JSX.Element {
	return (
		<div className="space-y-2" data-testid="chromascop-grid-container">
			{CHROMASCOP_GROUPS.map((grp) => (
				<div
					key={grp.id}
					className="flex flex-wrap items-center gap-1.5"
					data-testid={`chromascop-group-${grp.id}`}
				>
					<span
						className="text-[11px] font-semibold text-[var(--ink-muted)] w-20 shrink-0"
						title={`${grp.toneRu}: ${grp.descRu}`}
					>
						Гр. {grp.id}:
					</span>
					<div className="flex flex-wrap items-center gap-1.5 flex-1">
						{grp.shades.map((shade) => {
							const isSelected = selectedShade === shade;
							const swatch = SHADE_SWATCH_MAP[shade];

							return (
								<DenteButton
									key={shade}
									type="button"
									variant="secondary"
									size="lg"
									onClick={() => onSelectShade(shade)}
									aria-label={`Оттенок Chromascop ${shade}`}
									title={
										swatch
											? `${shade}: ${swatch.desc}`
											: `Выбрать оттенок ${shade}`
									}
									className={`min-h-[44px] min-w-[56px] px-2.5 text-xs font-bold font-mono ${
										isSelected
											? "bg-[var(--primary)] text-[var(--primary-fg)] border-[var(--primary)] ring-2 ring-[var(--primary)] ring-offset-1 font-extrabold"
											: ""
									}`}
									data-testid={`chromascop-shade-${shade}`}
								>
									<span
										className="w-3.5 h-3.5 rounded-full shrink-0 border border-black/20 dark:border-white/30 shadow-2xs"
										style={{
											backgroundColor: swatch?.bg || "#f5f0eb",
											borderColor: swatch?.border || "#d1c7bd",
										}}
										aria-hidden="true"
									/>
									<span>{shade}</span>
								</DenteButton>
							);
						})}
					</div>
				</div>
			))}
		</div>
	);
}
