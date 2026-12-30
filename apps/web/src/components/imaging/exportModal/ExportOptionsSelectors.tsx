/**
 * ExportOptionsSelectors.tsx — Выбор формата (JPG, PNG, DICOM) и слоев разметки (Мандат 8b <= 120 строк).
 */

import React from "react";
import { DenteButton } from "../../ui/DenteButton";
import { DenteCheckbox } from "../../ui/DenteCheckbox";
import type { ImagingExportOptions } from "../types";

interface ExportOptionsSelectorsProps {
	options: ImagingExportOptions;
	onOptionsChange: React.Dispatch<React.SetStateAction<ImagingExportOptions>>;
}

export const ExportOptionsSelectors: React.FC<ExportOptionsSelectorsProps> = ({
	options,
	onOptionsChange,
}) => {
	return (
		<>
			<div className="flex flex-col gap-1.5 text-xs">
				<label className="font-semibold text-[var(--ink,#f8fafc)]">Формат файла:</label>
				<div className="grid grid-cols-3 gap-2">
					{(["jpg", "png", "dicom"] as const).map((fmt) => (
						<DenteButton
							key={fmt}
							type="button"
							variant="secondary"
							size="md"
							onClick={() => onOptionsChange((prev) => ({ ...prev, format: fmt }))}
							data-testid={`export-format-${fmt}`}
							className={`max-md:min-h-[44px] text-xs font-semibold ${
								options.format === fmt
									? "border-[var(--primary)] bg-[var(--teal-soft)] text-[var(--primary-text)] shadow-xs"
									: "text-[var(--ink-muted)]"
							}`}
						>
							{fmt === "dicom" ? "DICOM (.dcm)" : fmt.toUpperCase()}
						</DenteButton>
					))}
				</div>
			</div>

			<div className="flex flex-col gap-1.5 pt-1 text-xs">
				<DenteCheckbox
					checked={options.withMeasurements}
					onCheckedChange={(checked) => onOptionsChange((prev) => ({ ...prev, withMeasurements: checked }))}
					data-testid="checkbox-export-measurements"
					label="Включить калиброванные замеры расстояний и углов"
				/>
				<DenteCheckbox
					checked={options.withAnnotations}
					onCheckedChange={(checked) => onOptionsChange((prev) => ({ ...prev, withAnnotations: checked }))}
					data-testid="checkbox-export-annotations"
					label="Включить юридический штамп и патологии"
				/>
			</div>
		</>
	);
};
