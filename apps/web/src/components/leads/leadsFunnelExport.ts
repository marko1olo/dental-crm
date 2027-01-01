/**
 * CRM Funnel Export Utilities (CSV & Text Digest)
 *
 * Extracted per Mandate 8s (Anti-Bloat & Modular Architecture)
 */

import { escapeCsvCell, getCurrencySpec } from "@dental/shared";
import { activeStaffUiLocaleState } from "../../i18n/activeLocaleState.js";
import {
	formatMajorDisplayMoney,
	type FormatDisplayMoneyOptions,
} from "../../i18n/formatDisplayMoney.js";
import type { FunnelAnalysisResult, FunnelTimePeriod } from "./leadsFunnelTypes";

function resolveExportMoneyOptions(options?: FormatDisplayMoneyOptions): {
	readonly currencyCode: ReturnType<typeof getCurrencySpec>["code"];
	readonly locale: string;
	readonly unitLabel: string;
	readonly headerCurrencyLabel: string;
	readonly formatOpts: FormatDisplayMoneyOptions;
} {
	const currencyCode = options?.currencyCode ?? activeStaffUiLocaleState.currencyCode ?? "RUB";
	const spec = getCurrencySpec(currencyCode);
	const locale =
		options?.locale?.trim() ||
		(currencyCode === activeStaffUiLocaleState.currencyCode
			? activeStaffUiLocaleState.current
			: "") ||
		spec.defaultLocale;
	const unitLabel = currencyCode === "RUB" ? "руб." : spec.code;
	const headerCurrencyLabel = currencyCode === "RUB" ? "руб" : spec.code;
	return {
		currencyCode: spec.code,
		locale,
		unitLabel,
		headerCurrencyLabel,
		formatOpts: {
			...options,
			currencyCode: spec.code,
			locale,
			...(currencyCode === "RUB" && options?.displayFractionDigits === undefined && options?.trimWholeFraction === undefined
				? { trimWholeFraction: true }
				: {}),
		},
	};
}

const csvCell = (val: string | number | null | undefined): string =>
	escapeCsvCell(val, { delimiter: ";" });
const joinCsvRow = (cells: ReadonlyArray<string | number | null | undefined>): string =>
	cells.map((c) => csvCell(c)).join(";");

/**
 * Экспорт результатов сквозной воронки в CSV (BOM \uFEFF для корректного открытия в Excel РФ)
 */
export function exportFunnelReportCsv(
	result: FunnelAnalysisResult,
	options?: FormatDisplayMoneyOptions,
): string {
	const { unitLabel, headerCurrencyLabel } = resolveExportMoneyOptions(options);
	const lines: string[] = [];

	// BOM для UTF-8
	const bom = "\uFEFF";

	lines.push(joinCsvRow(["Отчёт сквозной воронки и аналитики обращений"]));
	lines.push(
		joinCsvRow(["Период:", result.period, "Всего обращений в выборке:", result.filteredLeadsCount]),
	);
	lines.push("");

	// 1. Сводные метрики
	lines.push(joinCsvRow(["1. Ключевые показатели привлечения и продаж"]));
	lines.push(joinCsvRow(["Показатель", "Значение", "Единица измерения"]));
	lines.push(joinCsvRow(["Всего обращений", result.summary.totalLeads, "шт."]));
	lines.push(joinCsvRow(["Записано на консультацию", result.summary.bookedLeads, "шт."]));
	lines.push(joinCsvRow(["Конверсия в запись", `${result.summary.bookingRatePercent}%`, "%"]));
	lines.push(joinCsvRow(["Дошли до клиники (состоявшиеся визиты)", result.summary.showUpLeads, "шт."]));
	lines.push(joinCsvRow(["Доходимость (состоявшиеся визиты)", `${result.summary.showUpRatePercent}%`, "%"]));
	lines.push(joinCsvRow(["Согласован план лечения", result.summary.agreedPlanLeads, "шт."]));
	lines.push(joinCsvRow(["Принятие плана лечения", `${result.summary.planAcceptanceRatePercent}%`, "%"]));
	lines.push(joinCsvRow(["Оплатившие пациенты", result.summary.paidLeads, "пациентов"]));
	lines.push(joinCsvRow(["Итоговая конверсия в оплату", `${result.summary.overallConversionPercent}%`, "%"]));
	lines.push(joinCsvRow(["Рекламный бюджет", result.summary.totalMarketingSpendRub, unitLabel]));
	lines.push(joinCsvRow(["Фактическая выручка", result.summary.totalRevenueRub, unitLabel]));
	lines.push(joinCsvRow(["Чистая прибыль от продвижения", result.summary.netMarketingProfitRub, unitLabel]));
	lines.push(joinCsvRow(["Средний чек первичного пациента", result.summary.avgBillRub, unitLabel]));
	lines.push(joinCsvRow(["Стоимость обращения", result.summary.cplRub, unitLabel]));
	lines.push(joinCsvRow(["Стоимость дошедшего пациента", result.summary.cpsRub, unitLabel]));
	lines.push(joinCsvRow(["Стоимость привлечения пациента", result.summary.cacRub, unitLabel]));
	lines.push(joinCsvRow(["Окупаемость рекламы", `${result.summary.romiPercent}%`, "%"]));
	lines.push(joinCsvRow(["Оценочный доход с пациента (по среднему чеку)", result.summary.ltvEstimatedRub, unitLabel]));
	lines.push(joinCsvRow(["Отношение среднего чека к цене привлечения", result.summary.ltvToCacRatio, "x"]));
	lines.push("");

	// 2. Этапы воронки
	lines.push(joinCsvRow(["2. Этапы сквозной воронки пациентов"]));
	lines.push(
		joinCsvRow(["Этап", "Количество", "Конверсия от входа (%)", "Пошаговая конверсия (%)", "Потери (шт.)", "Потери (%)"]),
	);
	for (const st of result.stages) {
		lines.push(
			joinCsvRow([
				st.label,
				st.count,
				`${st.conversionFromFirstPercent}%`,
				`${st.conversionFromPrevPercent}%`,
				st.dropCount,
				`${st.dropRatePercent}%`,
			]),
		);
	}
	lines.push("");

	// 3. Маркетинговые каналы
	lines.push(joinCsvRow(["3. Эффективность рекламных каналов"]));
	lines.push(
		joinCsvRow([
			"Рекламный канал",
			`Расход (${headerCurrencyLabel})`,
			"Обращений",
			"Записей",
			"Дошли",
			"Оплатили",
			"Конверсия (%)",
			`Выручка (${headerCurrencyLabel})`,
			`Средний чек (${headerCurrencyLabel})`,
			`Цена обращения (${headerCurrencyLabel})`,
			`Цена пациента (${headerCurrencyLabel})`,
			"Окупаемость (%)",
			"Оценка",
			"Рекомендация",
		]),
	);
	for (const ch of result.channels) {
		lines.push(
			joinCsvRow([
				ch.channelLabel,
				ch.spendRub === null ? "" : ch.spendRub,
				ch.leadsCount,
				ch.bookedCount,
				ch.showUpCount,
				ch.paidCount,
				`${ch.conversionRatePercent}%`,
				ch.revenueRub,
				ch.avgBillRub,
				ch.cplRub,
				ch.cacRub,
				`${ch.romiPercent}%`,
				ch.efficiencyRating,
				ch.recommendation,
			]),
		);
	}

	return bom + lines.join("\r\n");
}

/**
 * Текстовый дайджест для руководства клиники / маркетолога
 */
export function exportFunnelReportSummaryText(
	result: FunnelAnalysisResult,
	optionsOrPeriod?: FormatDisplayMoneyOptions | FunnelTimePeriod,
): string {
	const moneyOptions =
		typeof optionsOrPeriod === "object" && optionsOrPeriod !== null
			? optionsOrPeriod
			: undefined;
	const { formatOpts } = resolveExportMoneyOptions(moneyOptions);
	const fmt = (amount: number) => formatMajorDisplayMoney(amount, formatOpts);
	const s = result.summary;
	return [
		`Сводка воронки пациентов (период: ${result.period})`,
		"--------------------------------------------------",
		`Обращений получено: ${s.totalLeads} | Записано: ${s.bookedLeads} (${s.bookingRatePercent}%)`,
		`Дошли до клиники: ${s.showUpLeads} (визиты: ${s.showUpRatePercent}%)`,
		`Оплатили лечение: ${s.paidLeads} (Итоговая конверсия: ${s.overallConversionPercent}%)`,
		"--------------------------------------------------",
		`Расходы на рекламу: ${fmt(s.totalMarketingSpendRub)}`,
		`Выручка: ${fmt(s.totalRevenueRub)}`,
		`Окупаемость рекламы: ${s.romiPercent}% | Чистая выгода: ${fmt(s.netMarketingProfitRub)}`,
		`Средний чек: ${fmt(s.avgBillRub)} | Цена пациента: ${fmt(s.cacRub)} | Цена обращения: ${fmt(s.cplRub)}`,
		`Оценка дохода с пациента (по среднему чеку): ${fmt(s.ltvEstimatedRub)} (отношение к цене привлечения: ${s.ltvToCacRatio}x)`,
		"--------------------------------------------------",
	].join("\n");
}
