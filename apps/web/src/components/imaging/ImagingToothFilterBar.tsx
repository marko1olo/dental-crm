import type React from "react";
import { DenteButton } from "../ui/DenteButton.js";
import { DenteSelect } from "../ui/DenteSelect.js";
import { FDI_TOOTH_GROUPS } from "./fdiToothOptions.js";

export interface ImagingToothFilterBarProps {
	effectiveToothFilter: string;
	availableTeeth: string[];
	onToothChange: (tooth: string) => void;
}

export const ImagingToothFilterBar: React.FC<ImagingToothFilterBarProps> = ({
	effectiveToothFilter,
	availableTeeth,
	onToothChange,
}) => {
	return (
		<section
			className="imaging-tooth-filter-bar flex items-center justify-between gap-1.5 p-1 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] shadow-2xs select-none w-full"
			data-testid="imaging-tooth-filter-bar"
			aria-label="Фильтр по зубам формулы FDI"
		>
			<div className="flex items-center gap-1 overflow-x-auto py-0.5 no-scrollbar min-w-0 flex-1">
				<span className="text-[11px] font-bold text-[var(--muted)] px-1 shrink-0">
					Зуб:
				</span>
				<DenteButton
					type="button"
					variant={effectiveToothFilter === "all" ? "primary" : "secondary"}
					size="sm"
					className="h-7 min-h-[28px] px-2 text-[11px] font-semibold shrink-0"
					onClick={() => onToothChange("all")}
					data-testid="tooth-filter-all"
				>
					Все
				</DenteButton>
				{availableTeeth.map((tooth) => {
					const isSelected = effectiveToothFilter === tooth;
					return (
						<DenteButton
							key={tooth}
							type="button"
							variant={isSelected ? "primary" : "secondary"}
							size="sm"
							className="h-7 min-h-[28px] px-2 text-[11px] font-semibold font-mono shrink-0"
							onClick={() => onToothChange(isSelected ? "all" : tooth)}
							data-testid={`tooth-filter-${tooth}`}
							title={`Показать снимки для зуба ${tooth}`}
						>
							#{tooth}
						</DenteButton>
					);
				})}
			</div>
			<div className="flex items-center gap-1 shrink-0">
				<DenteSelect
					value={effectiveToothFilter}
					onChange={onToothChange}
					testId="fdi-tooth-select"
					ariaLabel="Выбрать зуб по формуле FDI"
					options={[
						{ value: "all", label: "Выбор зуба" },
						...FDI_TOOTH_GROUPS.flatMap((grp) =>
							grp.options.map((opt) => ({
								value: opt.value,
								label: `${grp.label}: ${opt.label}`,
							})),
						),
					]}
				/>
			</div>
		</section>
	);
};
