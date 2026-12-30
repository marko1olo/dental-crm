import React, { useState } from "react";
import { DenteButton } from "../../ui/index.js";
import { SHADE_SWATCH_MAP, VITA_3D_MASTER_GROUPS } from "../labShadesData";

interface DentalLab3dMasterGridProps {
	readonly selectedShade: string;
	readonly onSelectShade: (shade: string) => void;
}

export function DentalLab3dMasterGrid({
	selectedShade,
	onSelectShade,
}: DentalLab3dMasterGridProps) {
	const [selectedLevelFilter, setSelectedLevelFilter] = useState<number | null>(null);

	const visibleGroups = selectedLevelFilter !== null
		? VITA_3D_MASTER_GROUPS.filter((g) => g.level === selectedLevelFilter)
		: VITA_3D_MASTER_GROUPS;

	return (
		<div className="space-y-2">
			<div className="flex flex-wrap items-center gap-1.5 pb-1 border-b border-[var(--line)]" data-testid="vita-3dmaster-groups-bar">
				<span className="text-[11px] font-semibold text-[var(--ink-muted)] shrink-0">
					Группы 3D-Master:
				</span>
				<div className="flex flex-wrap items-center gap-1">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setSelectedLevelFilter(null)}
						data-testid="vita-3dmaster-group-btn-all"
						className={`min-h-[44px] sm:min-h-[32px] ${
							selectedLevelFilter === null
								? "bg-[var(--teal-soft)] border-[var(--primary)] text-[var(--primary-text)] font-bold"
								: ""
						}`}
					>
						Все
					</DenteButton>
					{VITA_3D_MASTER_GROUPS.map((grp) => {
						const isSelected = selectedLevelFilter === grp.level;
						return (
							<DenteButton
								key={grp.level}
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => setSelectedLevelFilter(isSelected ? null : grp.level)}
								data-testid={`vita-3dmaster-group-btn-${grp.level}`}
								aria-label={grp.name}
								title={`${grp.name}: ${grp.shades.join(", ")}`}
								className={`min-h-[44px] sm:min-h-[32px] min-w-[40px] max-sm:min-w-[44px] font-bold font-mono ${
									isSelected
										? "bg-[var(--teal-soft)] border-[var(--primary)] text-[var(--primary-text)] font-extrabold ring-1 ring-[var(--primary)]"
										: ""
								}`}
							>
								{grp.name}
							</DenteButton>
						);
					})}
				</div>
			</div>

			{visibleGroups.map((grp) => (
				<div
					key={grp.level}
					className="flex flex-col sm:flex-row sm:items-center gap-1.5"
					data-testid={`vita-3dmaster-group-l${grp.level}`}
				>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => setSelectedLevelFilter(selectedLevelFilter === grp.level ? null : grp.level)}
						data-testid={`vita-3dmaster-group-header-btn-${grp.level}`}
						className="text-[11px] font-semibold text-[var(--ink-muted)] hover:text-[var(--ink)] w-24 justify-start px-1 min-h-[44px] sm:min-h-[32px]"
						title={`Фильтр по группе ${grp.name}`}
					>
						{grp.name}:
					</DenteButton>
					<div className="flex flex-wrap items-center gap-1.5 flex-1 max-w-full overflow-x-auto scrollbar-none overscroll-contain py-0.5">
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
									aria-label={`Оттенок 3D-Master ${shade}`}
									title={
										swatch
											? `${shade}: ${swatch.desc}`
											: `Выбрать оттенок 3D-Master ${shade}`
									}
									className={`min-h-[44px] min-w-[50px] sm:min-w-[56px] px-2.5 text-xs font-bold font-mono ${
										isSelected
											? "bg-[var(--primary)] text-[var(--primary-fg)] border-[var(--primary)] ring-2 ring-[var(--primary)] ring-offset-1 font-extrabold"
											: ""
									}`}
									data-testid={`vita-shade-${shade}`}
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
