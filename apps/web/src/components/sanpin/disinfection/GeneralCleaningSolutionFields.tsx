import { Calculator } from "lucide-react";
import React from "react";
import { DenteSelect } from "../../ui";
import {
	STATUTORY_DISINFECTANTS_CATALOG,
	type DisinfectantBrandPreset,
	type DisinfectionSolutionCalculationResult,
} from "./disinfectionLogsEngine.js";

interface GeneralCleaningSolutionFieldsProps {
	selectedBrandId: string;
	onBrandChange: (brandId: string) => void;
	selectedBrand: DisinfectantBrandPreset;
	concentrationPercent: number;
	setConcentrationPercent: (c: number) => void;
	calculation: DisinfectionSolutionCalculationResult;
}

export function GeneralCleaningSolutionFields({
	selectedBrandId,
	onBrandChange,
	selectedBrand,
	concentrationPercent,
	setConcentrationPercent,
	calculation,
}: GeneralCleaningSolutionFieldsProps) {
	return (
		<>
			<div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 rounded-xl border border-[var(--line,#e2e8f0)] bg-[var(--paper-soft,#f8fafc)]">
				<DenteSelect
					label="Торговое наименование дезсредства"
					value={selectedBrandId}
					onChange={onBrandChange}
					options={STATUTORY_DISINFECTANTS_CATALOG.map((b) => ({
						value: b.id,
						label: `${b.nameRu} (${b.activeIngredientRu.split("(")[0]})`,
					}))}
				/>

				<DenteSelect
					label="Концентрация рабочего раствора (%)"
					value={String(concentrationPercent)}
					onChange={(val) => setConcentrationPercent(parseFloat(val) || 1.0)}
					options={selectedBrand.availableConcentrations.map((c) => ({
						value: String(c.percent),
						label: `${c.percent}% — ${c.targetRegimeRu} (${c.exposureMinutes} мин)`,
					}))}
				/>
			</div>

			<div className="p-4 rounded-xl border border-[var(--primary)] bg-[var(--paper-soft)] flex flex-col gap-2">
				<div className="flex items-center gap-2 text-xs font-semibold text-[var(--primary)]">
					<Calculator size={16} />
					<span>Математический расчет расхода препарата</span>
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-center pt-2">
					<div className="p-2.5 rounded-lg bg-[var(--paper)] border border-[var(--line)]">
						<div className="text-[11px] text-[var(--ink-muted)] font-semibold">Объем раствора</div>
						<div className="text-lg font-bold text-[var(--ink)] font-mono tabular-nums">
							{calculation.totalSolutionVolumeLiters.toFixed(2)} л
						</div>
						<div className="text-[10px] text-[var(--ink-muted)]">{calculation.rateMlPerM2} мл/м² × {calculation.treatedAreaM2} м²</div>
					</div>

					<div className="p-2.5 rounded-lg bg-[var(--paper)] border border-[var(--line)]">
						<div className="text-[11px] text-[var(--ink-muted)] font-semibold">Концентрат дезсредства</div>
						<div className="text-lg font-bold text-[var(--primary)] font-mono tabular-nums">
							{calculation.requiredConcentrateVolumeMl.toFixed(1)} мл
						</div>
						<div className="text-[10px] text-[var(--ink-muted)]">при {calculation.concentrationPercent}% концентрации</div>
					</div>

					<div className="p-2.5 rounded-lg bg-[var(--paper)] border border-[var(--line)]">
						<div className="text-[11px] text-[var(--ink-muted)] font-semibold">Водопроводная вода</div>
						<div className="text-lg font-bold text-[var(--ink)] font-mono tabular-nums">
							{calculation.requiredWaterVolumeLiters.toFixed(2)} л
						</div>
						<div className="text-[10px] text-[var(--ink-muted)]">для разведения концентрата</div>
					</div>
				</div>
			</div>
		</>
	);
}
