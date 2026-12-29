import type React from "react";
import { ResponsiveModalSurface } from "../ui";
import { RadiationSafetyTable } from "./RadiationSafetyTable.js";
import { RadiationSafetyTelemetryBar } from "./RadiationSafetyTelemetryBar.js";
import { RadiationSafetyToolbar } from "./RadiationSafetyToolbar.js";
import {
	exportRadiationDoseCsv,
	printRadiationDoseSanpin,
} from "./radiationSafetyExports.js";
import type { RadiationSafetyRegistryModalProps } from "./radiationSafetyTypes.js";
import { useRadiationSafetyRegistry } from "./useRadiationSafetyRegistry.js";

export * from "./RadiationSafetyFooter.js";
export * from "./RadiationSafetyHeader.js";
export * from "./RadiationSafetyTable.js";
export * from "./RadiationSafetyTelemetryBar.js";
export * from "./RadiationSafetyToolbar.js";
export * from "./radiationSafetyTypes.js";
export * from "./useRadiationSafetyRegistry.js";

export const DOSE_REGISTRY_TESTIDS = {
	modal: 'data-testid="radiation-safety-registry-modal"',
	studiesCount: 'data-testid="metric-studies-count"',
	totalDose: 'data-testid="metric-total-dose"',
	safetyStatus: 'data-testid="metric-safety-status"',
	addRvg: 'data-testid="btn-add-rvg-dose"',
	exportCsv: 'data-testid="btn-export-csv"',
	printSanpin: 'data-testid="btn-print-sanpin-form"',
	table: 'data-testid="dose-records-table"',
} as const;

export const RadiationSafetyRegistryModal: React.FC<
	RadiationSafetyRegistryModalProps
> = ({
	isOpen,
	onClose,
	patientId,
	patientName = "",
	patientCardNumber = "",
	patientBirthDate = "—",
	initialRecords = [],
}) => {
	const { currentYear, records, doseAssessment, handleAddStudy } =
		useRadiationSafetyRegistry(initialRecords, patientId);

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Архив лучевой нагрузки пациента"
			subtitle={[
				patientName.trim(),
				patientCardNumber.trim() ? `Карта: ${patientCardNumber.trim()}` : "",
				`${currentYear} год`,
			]
				.filter(Boolean)
				.join(" · ")}
			size="xl"
			testId="radiation-safety-registry-modal"
			footer={
				<span className="text-xs text-[var(--ink-muted)]">
					Фоновый расчет по стандарту радиационной безопасности. Запись в медицинскую карту вносится автоматически.
				</span>
			}
		>
			<div className="flex flex-col gap-4">
				<RadiationSafetyTelemetryBar
					currentYear={currentYear}
					recordsCount={records.length}
					totalDoseMsv={doseAssessment.totalDoseMsv}
					totalDoseMicrosv={doseAssessment.totalDoseMicrosv}
				/>
				<RadiationSafetyToolbar
					onAddStudy={handleAddStudy}
					onExportCsv={() =>
						exportRadiationDoseCsv(
							records,
							patientName,
							patientCardNumber,
							currentYear,
						)
					}
					onPrintSanpin={() =>
						printRadiationDoseSanpin(
							records,
							patientName,
							patientCardNumber,
							patientBirthDate,
							currentYear,
						)
					}
				/>
				<div
					className="overflow-auto rounded-xl border border-[var(--line)]"
					data-testid="dose-records-table"
				>
					<RadiationSafetyTable records={records} />
				</div>
			</div>
		</ResponsiveModalSurface>
	);
};
