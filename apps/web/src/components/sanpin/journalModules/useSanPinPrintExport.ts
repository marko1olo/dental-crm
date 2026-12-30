/**
 * apps/web/src/components/sanpin/journalModules/useSanPinPrintExport.ts
 *
 * Обработчики печати журнала автоклавирования и экспорта CSV.
 * Мандат 8b: строго <= 120 строк.
 */

import { escapeCsvCell } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { showToast } from "../../GlobalToast";
import { clientLogger } from "../../../services/logging/clientLogger";
import { handleGenerateMonthlySterilizationLog } from "../AutoclavePrintHelpers";
import type { ClinicAutoclaveDeviceLike } from "../autoclaveMonthlyJournalPrint.js";
import {
	formatCycleNumberLabel,
	formatCycleTelemetryValue,
	resolveCycleStatusPresentation,
	type SanPinCycleEntry,
} from "./sanpinJournalTypes";

export function useSanPinPrintExport(
	selectedAutoclave: string,
	devices: readonly ClinicAutoclaveDeviceLike[],
	filteredCycles: readonly SanPinCycleEntry[],
	clinicTimezone?: string | null,
) {
	const handlePrintSterilizationLog = () => {
		try {
			const realRecords = filteredCycles.map((cyc) => ({
				id: cyc.id,
				date: cyc.date,
				cycleNumber: cyc.cycleNumber ?? 1,
				sterilizerId: cyc.autoclaveCode,
				sterilizerCode: cyc.autoclaveCode,
				sterilizerBrandModel: cyc.autoclaveModel,
				sterilizerSerialNumber: "",
				regimeId: "steam_134_5min" as const,
				regimeNameRu: cyc.regimeName || "134 °C (5 мин)",
				targetTemperatureCelsius: 134,
				targetPressureBar: 2.1,
				targetExposureMinutes: 5,
				actualTemperatureCelsius: cyc.temperatureC ?? 0,
				actualPressureBar: cyc.pressureBar ?? 0,
				actualExposureMinutes: cyc.durationMin ?? 0,
				itemsDescriptionRu: cyc.itemsSummary,
				packsCount: cyc.batchSize ?? cyc.kraftPouchesCount ?? 0,
				packagingType: "kraft_heat_sealed",
				packagingNameRu: "Комбинированные пакеты",
				shelfLifeDays: 0,
				chamberPoints: [],
				areAllPointsPassed: cyc.isIndicatorNorm === true,
				chemicalIndicatorNameRu: `Индикатор ${cyc.indicatorClass} класса`,
				isCyclePassed: cyc.status === "passed" && cyc.isIndicatorNorm === true,
				status:
					cyc.status === "passed" && cyc.isIndicatorNorm === true
						? ("sterile_passed" as const)
						: cyc.status === "failed" || cyc.isIndicatorNorm === false
							? ("rejected_defect" as const)
							: ("quarantine" as const),
				operatorStaffFullName: cyc.operatorName,
				operatorStaffPosition: "",
				isHeadNurseVerified: false,
				digitalStampHash: cyc.batchBarcode ?? "",
				createdAt: cyc.date,
			}));
			handleGenerateMonthlySterilizationLog(selectedAutoclave, devices, realRecords);
		} catch (err) {
			clientLogger.warn("[useSanPinPrintExport] Print journal generation failed", err, {
				module: "SanPin",
			});
			showToast("Ошибка при формировании журнала автоклавирования", "error");
		}
	};

	const handleExportCsv = () => {
		const header = [
			"Дата",
			"Время",
			"Цикл",
			"Автоклав",
			"Температура C",
			"Давление бар",
			"Экспозиция мин",
			"Индикатор",
			"Результат",
			"Стерилизационная упаковка",
			"Оператор",
		]
			.map((h) => escapeCsvCell(h, { delimiter: "," }))
			.join(",");
		const rows = filteredCycles
			.map((c) =>
				[
					c.date,
					c.time,
					formatCycleNumberLabel(c.cycleNumber),
					`${c.autoclaveCode} (${c.autoclaveModel})`,
					formatCycleTelemetryValue(c.temperatureC, ""),
					formatCycleTelemetryValue(c.pressureBar, ""),
					formatCycleTelemetryValue(c.durationMin, ""),
					`${c.indicatorClass} класс`,
					resolveCycleStatusPresentation(c).indicatorStatusLabel,
					c.pouchCodes.join("; "),
					c.operatorName,
				]
					.map((cell) => escapeCsvCell(cell, { delimiter: "," }))
					.join(","),
			)
			.join("\r\n");
		const blob = new Blob([`\uFEFF${header}\r\n${rows}`], { type: "text/csv;charset=utf-8;" });
		const url = URL.createObjectURL(blob);
		const candidateTz = clinicTimezone?.trim();
		const resolvedTz = candidateTz && isValidIanaTimeZone(candidateTz) ? candidateTz : DEFAULT_CLINIC_TIMEZONE;
		const localDate = getClinicTodayYmd(resolvedTz);
		const link = document.createElement("a");
		try {
			link.href = url;
			link.setAttribute("download", `SanPiN_Sterilization_Journal_${localDate}.csv`);
			document.body.appendChild(link);
			link.click();
		} finally {
			if (link.parentNode) {
				link.parentNode.removeChild(link);
			}
			URL.revokeObjectURL(url);
		}
		showToast("Журнал стерилизации экспортирован в CSV", "success");
	};

	return { handlePrintSterilizationLog, handleExportCsv };
}
