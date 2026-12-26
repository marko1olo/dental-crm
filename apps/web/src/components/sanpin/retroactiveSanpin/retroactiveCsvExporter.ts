import { escapeCsvCell } from "@dental/shared";
import type { RetroactiveDayRecord } from "./types.js";

const csvCell = (val: string | number | boolean | null | undefined): string =>
	escapeCsvCell(val, { delimiter: ";" });

export function exportRetroactiveBatchToCsv(days: readonly RetroactiveDayRecord[]): string {
	const BOM = "\uFEFF";
	const headers = [
		"Дата",
		"День недели",
		"Рабочий день",
		"Кабинеты",
		"Приёмов",
		"Лотков всего",
		"Циклов автоклава",
		"Режим автоклава",
		"Температура (°C)",
		"Давление (бар)",
		"Индикатор",
		"Ответственный",
		"Примечания",
	];

	const rows = days.map((d) => [
		d.date,
		d.dayOfWeekRu,
		d.isWorkingDay ? "Да" : "Нет",
		d.cabinetsListRu,
		d.visitsCount,
		d.traysProcessedCount,
		d.autoclaveCyclesCount,
		d.autoclaveRegimeTitle,
		d.autoclaveTemperature,
		d.autoclavePressure,
		d.indicatorTradeName,
		d.nurseFullName,
		d.notes,
	]);

	const csvContent = [
		headers.map((h) => csvCell(h)).join(";"),
		...rows.map((r) => r.map((c) => csvCell(c)).join(";")),
	].join("\r\n");
	return BOM + csvContent;
}
