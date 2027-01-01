import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	calculateWorkingMinutesInPeriod,
	resolveClinicScheduleWorkHours,
	resolveExecutiveDateRange,
	resolveExecutiveRevenuePlanKopecks,
} from "./executiveKpiQuery.js";

describe("Executive Analytics Backend Query Resolvers", () => {
	it("resolves date ranges for day, month, quarter, and year properly", () => {
		const day = resolveExecutiveDateRange("day");
		assert.equal(day.execPeriod, "day");
		assert.ok(day.daysCount >= 1);

		const month = resolveExecutiveDateRange("month");
		assert.equal(month.execPeriod, "month");
		assert.equal(month.startDate.getDate(), 1);

		const quarter = resolveExecutiveDateRange("quarter");
		assert.equal(quarter.execPeriod, "quarter");
		assert.ok([0, 3, 6, 9].includes(quarter.startDate.getMonth()));

		const year = resolveExecutiveDateRange("year");
		assert.equal(year.execPeriod, "year");
		assert.equal(year.startDate.getMonth(), 0);
		assert.equal(year.startDate.getDate(), 1);

		const fallback = resolveExecutiveDateRange("unknown_period");
		assert.equal(fallback.execPeriod, "month");
	});

	it("[ANL-04] calculates chair working hours strictly from clinicSchedule without rigid 40h/week default", () => {
		// Понедельник 2026-10-05 до Воскресенья 2026-10-11 (ровно 1 календарная неделя)
		const mon = new Date(Date.UTC(2026, 9, 5, 0, 0, 0));
		const sun = new Date(Date.UTC(2026, 9, 11, 20, 59, 59));

		// 1. Без заданного графика — 0 рабочих дней и 0 доступных минут (не придумываем 40 ч/нед)
		const emptyResult = calculateWorkingMinutesInPeriod(mon, sun);
		assert.equal(emptyResult.workingDays, 0);
		assert.equal(emptyResult.availableMinutesPerChair, 0);

		const emptySpec = resolveClinicScheduleWorkHours(null);
		assert.equal(emptySpec.workingDays.size, 0);
		assert.equal(emptySpec.workdayEndMinutes, 0);

		// 2. Специфический график клиники: 6 дней (Mon-Sat, 1..6) по 10 часов (09:00 - 19:00)
		const customSchedule = resolveClinicScheduleWorkHours({
			workdayStart: "09:00",
			workdayEnd: "19:00",
			workingDays: [1, 2, 3, 4, 5, 6],
		});
		assert.equal(customSchedule.workdayStartMinutes, 540);
		assert.equal(customSchedule.workdayEndMinutes, 1140);
		assert.equal(customSchedule.workingDays.size, 6);

		const customResult = calculateWorkingMinutesInPeriod(mon, sun, customSchedule, "Europe/Moscow");
		assert.equal(customResult.workingDays, 6);
		assert.equal(customResult.availableMinutesPerChair, 6 * 10 * 60, "6 days * 10 hours = 3600 minutes");
	});

	it("[ANL-01] returns null revenue plan when unconfigured and computes explicit plan from clinicSchedule", () => {
		// 1. Без явного плана выручки или ставки часа возвращается null (никаких вшитых 3 500 ₽/ч)
		const unconfiguredPlan = resolveExecutiveRevenuePlanKopecks({
			clinicScheduleRaw: null,
			totalAvailableMinutes: 19_200,
			daysCount: 30,
			execPeriod: "month",
		});
		assert.equal(unconfiguredPlan, null);

		// 2. Явная целевая ставка часа (4 000 ₽/ч = 400 000 коп./ч)
		const hourlyPlan = resolveExecutiveRevenuePlanKopecks({
			clinicScheduleRaw: { targetHourlyRevenueKopecks: 400_000 },
			totalAvailableMinutes: 19_200,
			daysCount: 30,
			execPeriod: "month",
		});
		assert.equal(hourlyPlan, 128_000_000);

		// 3. Явный план в clinicSchedule (2 000 000 ₽ = 200 000 000 копеек в месяц)
		const explicitMonthlyPlan = resolveExecutiveRevenuePlanKopecks({
			clinicScheduleRaw: { revenuePlanKopecks: 200_000_000 },
			totalAvailableMinutes: 19_200,
			daysCount: 30,
			execPeriod: "month",
		});
		assert.equal(explicitMonthlyPlan, 200_000_000);

		// 4. Масштабирование на неделю (по реальному числу дней текущего месяца в указанной TZ)
		const refDate = new Date("2026-04-15T12:00:00Z"); // апрель = 30 дней
		const weekPlan = resolveExecutiveRevenuePlanKopecks({
			clinicScheduleRaw: { revenuePlanKopecks: 300_000_000 },
			totalAvailableMinutes: 4_800,
			daysCount: 7,
			execPeriod: "week",
			referenceDate: refDate,
			timeZone: "UTC",
		});
		assert.equal(weekPlan, Math.round((300_000_000 * 7) / 30));

		// Февраль невисокосного года = 28 дней (не хардкод 30)
		const febDayPlan = resolveExecutiveRevenuePlanKopecks({
			clinicScheduleRaw: { revenuePlanKopecks: 280_000_000 },
			totalAvailableMinutes: 4_800,
			daysCount: 1,
			execPeriod: "day",
			referenceDate: new Date("2026-02-10T12:00:00Z"),
			timeZone: "UTC",
		});
		assert.equal(febDayPlan, 10_000_000);
	});
});
