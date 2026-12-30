import React, { useState } from "react";
import { DenteButton } from "../../ui/index.js";
import { SHADE_SWATCH_MAP, VITA_CLASSICAL_GROUPS } from "../labShadesData";

interface DentalLabClassicalGridProps {
	readonly selectedShade: string;
	readonly onSelectShade: (shade: string) => void;
}

export function DentalLabClassicalGrid({
	selectedShade,
	onSelectShade,
}: DentalLabClassicalGridProps) {
	const [selectedGroupFilter, setSelectedGroupFilter] = useState<string | null>(null);

	const visibleGroups = selectedGroupFilter
		? VITA_CLASSICAL_GROUPS.filter((g) => g.id === selectedGroupFilter)
		: VITA_CLASSICAL_GROUPS;

	return (
		<div className="space-y-2">
			<div className="flex flex-wrap items-center gap-1.5 pb-1 border-b border-[var(--line)]" data-testid="vita-classical-groups-bar">
				<span className="text-[11px] font-semibold text-[var(--ink-muted)] shrink-0">
					Группы VITA:
				</span>
				<div className="flex flex-wrap items-center gap-1">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setSelectedGroupFilter(null)}
						data-testid="vita-group-btn-all"
						className={`min-h-[44px] sm:min-h-[32px] ${
							selectedGroupFilter === null
								? "bg-[var(--teal-soft)] border-[var(--primary)] text-[var(--primary-text)] font-bold"
								: ""
						}`}
					>
						Все
					</DenteButton>
					{VITA_CLASSICAL_GROUPS.map((grp) => {
						const isSelectedGroup = selectedGroupFilter === grp.id;
						return (
							<DenteButton
								key={grp.id}
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => setSelectedGroupFilter(isSelectedGroup ? null : grp.id)}
								data-testid={`vita-group-btn-${grp.id}`}
								aria-label={`Группа ${grp.id}`}
								title={`Группа ${grp.id}: ${grp.shades.join(", ")}`}
								className={`min-h-[44px] sm:min-h-[32px] min-w-[40px] max-sm:min-w-[44px] font-mono font-bold ${
									isSelectedGroup
										? "bg-[var(--teal-soft)] border-[var(--primary)] text-[var(--primary-text)] font-extrabold ring-1 ring-[var(--primary)]"
										: ""
								}`}
							>
								{grp.id}
							</DenteButton>
						);
					})}
				</div>
			</div>

			{visibleGroups.map((grp) => (
				<div
					key={grp.id}
					className="flex flex-wrap items-center gap-1.5"
					data-testid={`vita-classical-group-${grp.id}`}
				>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => setSelectedGroupFilter(selectedGroupFilter === grp.id ? null : grp.id)}
						data-testid={`vita-group-header-btn-${grp.id}`}
						className="text-[11px] font-semibold text-[var(--ink-muted)] hover:text-[var(--ink)] w-16 justify-start px-1 min-h-[44px] sm:min-h-[32px]"
						title={`Фильтр по группе ${grp.id}`}
					>
						Гр. {grp.id}:
					</DenteButton>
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
									aria-label={`Оттенок ${shade}`}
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

			<div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[var(--line)]">
				<span className="text-[11px] font-semibold text-[var(--ink-muted)] w-16 shrink-0">
					Bleach:
				</span>
				<div className="flex flex-wrap items-center gap-1.5 flex-1">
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
								className={`min-h-[44px] min-w-[56px] px-2.5 text-xs font-bold font-mono ${
									isSelected
										? "bg-[var(--primary)] text-[var(--primary-fg)] border-[var(--primary)] ring-2 ring-[var(--primary)] ring-offset-1 font-extrabold"
										: ""
								}`}
								data-testid={`vita-shade-${shade}`}
							>
								<span
									className="w-3.5 h-3.5 rounded-full shrink-0 border border-black/20 dark:border-white/30 shadow-2xs"
									style={{
										backgroundColor: swatch?.bg || "#ffffff",
										borderColor: swatch?.border || "#ded9cc",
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
