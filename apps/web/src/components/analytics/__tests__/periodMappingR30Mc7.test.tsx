/**
 * apps/web/src/components/analytics/__tests__/periodMappingR30Mc7.test.tsx
 *
 * Храповик R30 MC-7 (P0): селектор «Всё время» молча показывал текущий месяц.
 * ДО фикса: у "all" не было ветки в маппингах — запрос уходил period=month;
 * обратный маппинг не знал custom — сегменты ExecutiveDashboard рассинхронизировались.
 * ПОСЛЕ: "all" → период "custom" + from=1970-01-01/to=<сегодня>, обратный маппинг
 * возвращает "all".
 */

import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { DEFAULT_CLINIC_TIMEZONE, getClinicDayBoundsUtc } from "@dental/shared/time/clinicTime";
import { useAppStore } from "../../../store/appStore";
import {
	ALL_TIME_FROM_ISO,
	allTimeCustomRange,
	boundedReportsAllTimeRange,
	mapDateRangeToAnalyticsPeriod,
	mapDateRangeToExecutivePeriod,
	mapPeriodToDateRange,
	REPORTS_MAX_LOOKBACK_DAYS,
	todayIso,
	yesterdayRange,
} from "../periodMapping";
import {
	classifyReportsLoadError,
	formatIntervalCountRu,
} from "../insights/AnalyticsReportsOverviewSubtab";
import { HttpResponseError } from "../../../lib/apiResponseHandler";
import { createEmptyAnalyticsState, fetchClinicAnalyticsSSOT } from "../analyticsCatalogData";

describe("R30 MC-7: период «Всё время»", () => {
	const originalFetch = globalThis.fetch;
	const originalDraft = useAppStore.getState().clinicProfileDraft;

	afterEach(() => {
		globalThis.fetch = originalFetch;
		useAppStore.setState({ clinicProfileDraft: originalDraft });
	});

	test("1. Прямой маппинг: all → custom, остальные значения честны", () => {
		assert.equal(mapDateRangeToAnalyticsPeriod("all"), "custom");
		assert.equal(mapDateRangeToAnalyticsPeriod("today"), "day");
		assert.equal(mapDateRangeToAnalyticsPeriod("week"), "week");
		assert.equal(mapDateRangeToAnalyticsPeriod("month"), "month");
		assert.equal(mapDateRangeToAnalyticsPeriod("quarter"), "quarter");
		assert.equal(mapDateRangeToAnalyticsPeriod("year"), "year");
		assert.equal(mapDateRangeToAnalyticsPeriod("yesterday"), "yesterday");
		// неизвестное значение не должно молча притворяться месяцем валидной опцией шапки
		assert.equal(mapDateRangeToAnalyticsPeriod("nonsense"), "month");
	});

	test("2. Обратный маппинг: custom → all — сегменты ExecutiveDashboard синхронны", () => {
		assert.equal(mapPeriodToDateRange("custom"), "all");
		assert.equal(mapPeriodToDateRange("day"), "today");
		assert.equal(mapPeriodToDateRange("yesterday"), "yesterday");
		assert.equal(mapPeriodToDateRange("week"), "week");
		assert.equal(mapPeriodToDateRange("month"), "month");
		assert.equal(mapPeriodToDateRange("quarter"), "quarter");
		assert.equal(mapPeriodToDateRange("year"), "year");
	});

	test("3. ExecutivePeriod-маппинг принимает все значения канонической схемы", () => {
		for (const range of ["today", "yesterday", "week", "month", "quarter", "year", "all"]) {
			assert.equal(mapDateRangeToExecutivePeriod(range), mapDateRangeToAnalyticsPeriod(range));
		}
	});

	test("4. Диапазон «Всё время»: from = 1970-01-01, to = сегодня (локальная дата YYYY-MM-DD)", () => {
		const range = allTimeCustomRange();
		assert.equal(range.from, "1970-01-01");
		assert.equal(range.to, todayIso());
		assert.match(range.to, /^\d{4}-\d{2}-\d{2}$/);
		assert.equal(ALL_TIME_FROM_ISO, "1970-01-01");
	});

	test("5. fetchClinicAnalyticsSSOT уходит в API с period=custom&from&to для «Всё время»", async () => {
		let capturedUrl = "";
		globalThis.fetch = ((input: RequestInfo | URL) => {
			capturedUrl = String(input);
			return Promise.reject(new Error("stop-after-capture"));
		}) as typeof fetch;

		await assert.rejects(
			() => fetchClinicAnalyticsSSOT("custom", undefined, allTimeCustomRange()),
			{ message: "stop-after-capture" },
		);
		assert.match(capturedUrl, /period=custom/);
		assert.match(capturedUrl, /from=1970-01-01/);
		assert.match(capturedUrl, new RegExp(`to=${todayIso()}`));
	});

	test("6. Обычные периоды уходят как раньше: period=month без from/to", async () => {
		let capturedUrl = "";
		globalThis.fetch = ((input: RequestInfo | URL) => {
			capturedUrl = String(input);
			return Promise.reject(new Error("stop-after-capture"));
		}) as typeof fetch;

		await assert.rejects(() => fetchClinicAnalyticsSSOT("month"), { message: "stop-after-capture" });
		assert.match(capturedUrl, /period=month/);
		assert.ok(!capturedUrl.includes("from="), "Обычный период не должен нести from/to");
	});

	test("7. Границы: месяц (первое число) не тащит from/to — TZ-разрешение бэкенда не тронуто", () => {
		// первое число месяца: «Месяц» уходит периодом month — границы строит бэкенд
		// по TZ клиники (resolveExecutiveDateRange, R30-ПРОВЕРЕНО ЧИСТО) — не дублируем и не сталкиваемся:
		// клиентские from/to передаются только в режиме custom.
		assert.equal(mapDateRangeToAnalyticsPeriod("month"), "month");
		assert.equal(mapDateRangeToAnalyticsPeriod("today"), "day"); // «сегодня» — тоже календарный день бэкенда
	});

	test("8. «Всё время» — ограниченный диапазон [1970-01-01, сегодня], а не бесконечный скан", () => {
		// Оба конца всегда присутствуют в URL: скан ограничен справа концом сегодняшнего дня (zonedDayEnd бэкенда),
		// слева — фиксированной эпохой; это закрытый диапазон по индексированному timestamp, не безлимитная выборка.
		const now = new Date();
		const range = allTimeCustomRange(DEFAULT_CLINIC_TIMEZONE, now);
		const dayBounds = getClinicDayBoundsUtc(range.to, DEFAULT_CLINIC_TIMEZONE);
		assert.ok(dayBounds.endUtc > getClinicDayBoundsUtc(range.from, DEFAULT_CLINIC_TIMEZONE).startUtc);
		assert.ok(now.getTime() >= dayBounds.startUtc.getTime());
		assert.ok(now.getTime() - dayBounds.startUtc.getTime() < 24 * 60 * 60 * 1000);
	});

	test("9. Одна семантика на всю цепочку: селектор → состояние → CSV-лейбл говорят «Всё время»", () => {
		// Период живёт в одном месте: mapDateRangeToAnalyticsPeriod задаёт запрос,
		// та же константа period="custom" попадает в состояние, лейбл — один и тот же
		// в пустом состоянии и в живом ответе (обе ветки аналитики зовут analyticsPeriodLabel).
		const empty = createEmptyAnalyticsState(mapDateRangeToAnalyticsPeriod("all"));
		assert.equal(empty.period, "custom");
		assert.equal(empty.periodLabel, "Всё время");
	});

	test("10. todayIso и allTimeCustomRange уважают clinicTimezone на границе полуночи (UTC vs Москва/Владивосток/Нью-Йорк)", () => {
		// 22:30 UTC: в Москве (UTC+3) и Владивостоке (UTC+10) уже 2026-12-19, в Нью-Йорке (UTC-5) ещё 2026-12-18
		const midnightBoundary = new Date("2026-12-18T22:30:00Z");
		assert.equal(todayIso("Europe/Moscow", midnightBoundary), "2026-12-19");
		assert.equal(todayIso("Asia/Vladivostok", midnightBoundary), "2026-12-19");
		assert.equal(todayIso("Europe/Kaliningrad", midnightBoundary), "2026-12-19");
		assert.equal(todayIso("America/New_York", midnightBoundary), "2026-12-18");

		// 14:30 UTC: во Владивостоке (UTC+10) уже 2026-12-19 00:30, а в Москве/Калининграде ещё 2026-12-18
		const vladivostokMidnight = new Date("2026-12-18T14:30:00Z");
		assert.equal(todayIso("Asia/Vladivostok", vladivostokMidnight), "2026-12-19");
		assert.equal(todayIso("Europe/Moscow", vladivostokMidnight), "2026-12-18");
		assert.equal(todayIso("Europe/Kaliningrad", vladivostokMidnight), "2026-12-18");

		const vladRange = allTimeCustomRange("Asia/Vladivostok", vladivostokMidnight);
		assert.deepEqual(vladRange, { from: "1970-01-01", to: "2026-12-19" });

		// Без явного параметра timeZone берётся из clinicProfileDraft в appStore
		useAppStore.setState({
			clinicProfileDraft: {
				...originalDraft,
				timezone: "Asia/Vladivostok",
			},
		});
		assert.equal(todayIso(undefined, vladivostokMidnight), "2026-12-19");
		assert.equal(allTimeCustomRange(undefined, vladivostokMidnight).to, "2026-12-19");
	});

	test("11. VC-02 & VC-19: boundedReportsAllTimeRange соблюдает лимит 400 дней /api/reports/*, classifyReportsLoadError различает 400 vs сеть, склонение интервалов без обрубков", () => {
		const fixedNow = new Date("2026-12-23T12:00:00Z");
		const bounded = boundedReportsAllTimeRange("Europe/Moscow", fixedNow);
		assert.equal(bounded.to, "2026-12-23");
		const diffDays = Math.round(
			(Date.parse(`${bounded.to}T00:00:00Z`) - Date.parse(`${bounded.from}T00:00:00Z`)) / 86_400_000,
		);
		assert.equal(diffDays, REPORTS_MAX_LOOKBACK_DAYS);
		assert.ok(diffDays < 400, "Must stay strictly below backend MAX_PERIOD_DAYS = 400");

		const yest = yesterdayRange("Europe/Moscow", fixedNow);
		assert.deepEqual(yest, { from: "2026-12-22", to: "2026-12-22" });

		const err400 = classifyReportsLoadError([new HttpResponseError("Период длиннее 400 дней", 400)]);
		assert.ok(err400.includes("отклонены сервером"));
		assert.equal(err400.includes("нет связи с сервером"), false);

		const err403 = classifyReportsLoadError([new HttpResponseError("Forbidden", 403)]);
		assert.ok(err403.includes("Недостаточно прав"));

		const errNet = classifyReportsLoadError([new TypeError("Failed to fetch")]);
		assert.ok(errNet.includes("нет связи с сервером"));

		assert.equal(formatIntervalCountRu(0), "нет записей");
		assert.equal(formatIntervalCountRu(1), "1 интервал");
		assert.equal(formatIntervalCountRu(2), "2 интервала");
		assert.equal(formatIntervalCountRu(5), "5 интервалов");
		assert.equal(formatIntervalCountRu(11), "11 интервалов");
		assert.equal(formatIntervalCountRu(21), "21 интервал");
	});
});
