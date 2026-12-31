/**
 * batch362PrintBigIntOrthoMonthOrderAndTz6G.test.tsx
 *
 * 6G verification for Batch362:
 * 1. Exact BigInt kopeck guards in cashRegisterCatalogData.kopecksToRub,
 *    DenteEstimatePrintPreview, and DentePrintEngine.buildTreatmentPlanPrintHtml.
 * 2. OrthodonticTimeline monotonic stage dates and consistent final-stage status
 *    across brackets (12m < 16m), plate (6m < 8m), and aligners (10m < 12m).
 * 3. clinicTimezone SSOT in recallProfile.isDateInPeriod, filterAndSortRecallCandidates,
 *    warrantyCalculation, and bookingParserOrchestrator/smartBookingParser across
 *    Europe/Moscow, Europe/Samara, Asia/Vladivostok, and UTC.
 * 4. Honest empty extractFirstName("") contract.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Dashboard } from "@dental/shared";
import {
	calculateExactCashChangeKopecks,
	kopecksToRub,
} from "../components/cashbox/cashRegisterCatalogData.js";
import { DenteEstimatePrintPreview } from "../components/print/DenteEstimatePrintPreview.js";
import { buildTreatmentPlanPrintHtml } from "../components/print/DentePrintEngine.js";
import { OrthodonticTimeline, formatPlannedStageDate } from "../components/orthodontics/OrthodonticTimeline.js";
import {
	filterAndSortRecallCandidates,
	isDateInPeriod,
} from "../components/recalls/patientRecallEngine.js";
import { extractFirstName } from "../components/recalls/recallMessageFormatters.js";
import {
	calculateMultiItemWarrantyTerms,
	calculateWarrantyTerms,
} from "../components/warranty/warrantyCalculation.js";
import { parseBookingDate } from "../lib/bookingParserModules/bookingDateParser.js";
import { parseSmartBooking } from "../lib/bookingParserModules/bookingParserOrchestrator.js";
import { smartBookingParser } from "../lib/smartBookingParser.js";
import { ClinicLocaleProvider } from "../i18n/ClinicLocaleContext.js";
import { defaultClinicI18nStore } from "../i18n/i18nStore.js";

const UNSAFE_KOPECKS_ODD = 9_007_199_254_740_993n;
const SAFE_MAX_KOPECKS = BigInt(Number.MAX_SAFE_INTEGER);
const RU_ZONES = ["Europe/Moscow", "Europe/Samara", "Asia/Vladivostok"] as const;

const RU_SHORT_MONTHS: Readonly<Record<string, number>> = {
	янв: 0,
	фев: 1,
	мар: 2,
	апр: 3,
	май: 4,
	мая: 4,
	июн: 5,
	июл: 6,
	авг: 7,
	сен: 8,
	окт: 9,
	ноя: 10,
	дек: 11,
};

function extractOrthoStageDates(html: string): Array<{ month: number; ym: number; rawDate: string }> {
	const stageRe =
		/Месяц (\d+):[\s\S]*?<span class="font-medium text-\[var\(--ink\)\] bg-\[var\(--paper-soft\)\] px-1\.5 py-0\.5 rounded border border-\[var\(--line\)\]">([^<]+)<\/span>/g;
	const result: Array<{ month: number; ym: number; rawDate: string }> = [];
	for (const match of html.matchAll(stageRe)) {
		const month = Number(match[1]);
		const rawDate = (match[2] ?? "").trim();
		const dateMatch = /([а-яё]+)\.?\s*(\d{4})/i.exec(rawDate);
		assert.ok(dateMatch, `Failed to parse stage date "${rawDate}" for month ${month}`);
		const monthKey = (dateMatch[1] ?? "").slice(0, 3).toLowerCase();
		const monthIdx = RU_SHORT_MONTHS[monthKey];
		assert.ok(monthIdx !== undefined, `Unknown RU month token "${monthKey}" in "${rawDate}"`);
		const year = Number(dateMatch[2]);
		result.push({ month, ym: year * 12 + monthIdx, rawDate });
	}
	return result;
}

const RealDate = Date;

function withFixedNow<T>(iso: string, fn: () => T): T {
	const fixed = new RealDate(iso).getTime();
	const originalDate = globalThis.Date;
	class FixedDate extends RealDate {
		constructor(...args: Array<string | number | Date>) {
			if (args.length === 0) {
				super(fixed);
			} else {
				const [first] = args;
				super(first !== undefined ? first : fixed);
			}
		}
		static now() {
			return fixed;
		}
	}
	globalThis.Date = FixedDate;
	try {
		return fn();
	} finally {
		globalThis.Date = originalDate;
	}
}

function makeDashboard(timezone?: string): Dashboard {
	const value: Record<string, unknown> = {
		patients: [{ id: "p1", fullName: "Иванов Иван Иванович", status: "active" }],
		clinicSettings: {
			...(timezone ? { profile: { timezone } } : {}),
			staff: [{ id: "s1", fullName: "Смирнов Олег", role: "doctor", active: true }],
			chairs: [{ id: "c1", name: "Кресло 1", active: true }],
		},
		appointments: [],
	};
	return value as Dashboard;
}

describe("Batch362: BigInt kopecks, OrthodonticTimeline order, 3-TZ clinicTimezone & recall name", () => {
	it("1. cashRegisterCatalogData.kopecksToRub rejects unsafe BigInt instead of silently rounding", () => {
		assert.equal(kopecksToRub(0n), 0);
		assert.equal(kopecksToRub(150050n), 1500.5);
		assert.equal(kopecksToRub(SAFE_MAX_KOPECKS), 90_071_992_547_409.91);
		assert.equal(kopecksToRub(Number.NaN), 0);

		assert.throws(() => kopecksToRub(SAFE_MAX_KOPECKS + 1n), RangeError);
		assert.throws(
			() => kopecksToRub(UNSAFE_KOPECKS_ODD),
			(err: unknown) => err instanceof RangeError && err.message.includes("9007199254740993"),
			"kopecksToRub must reject exact odd bigint before Number() coercion corrupts it to ...992",
		);
		assert.throws(() => kopecksToRub(-UNSAFE_KOPECKS_ODD), RangeError);
		assert.throws(() => calculateExactCashChangeKopecks(UNSAFE_KOPECKS_ODD, 0n), RangeError);
	});

	it("2. DenteEstimatePrintPreview & DentePrintEngine preserve exact BigInt kopecks beyond 2^53", async () => {
		const prevLocale = defaultClinicI18nStore.getSnapshot().patientPreferredLocale;
		const prevCurrency = defaultClinicI18nStore.getSnapshot().patientCurrencyCode;
		try {
			const htmlWithDiscount = renderToStaticMarkup(
				React.createElement(
					ClinicLocaleProvider,
					{ store: defaultClinicI18nStore },
					React.createElement(DenteEstimatePrintPreview, {
						patientName: "Тест Б362",
						stages: [
							{
								stageNumber: 1,
								stageTitle: "Этап 1",
								stageTotalKopecks: UNSAFE_KOPECKS_ODD,
								services: [
									{
										name: "Комплексная реабилитация",
										priceKopecks: UNSAFE_KOPECKS_ODD,
									},
								],
							},
						],
						totalWithoutDiscountKopecks: UNSAFE_KOPECKS_ODD,
						discountKopecks: UNSAFE_KOPECKS_ODD,
						totalWithDiscountKopecks: 0n,
						currencyCode: "RUB",
					}),
				),
			).replace(/\u00A0/g, " ");
			assert.ok(htmlWithDiscount.includes("90 071 992 547 409,93"), "Exact .93 kopecks must survive in preview");
			assert.equal(htmlWithDiscount.includes("90 071 992 547 409,92"), false, "Must not silently round to .92");
			assert.ok(htmlWithDiscount.includes("скидка:"), "Positive BigInt discount row must render");

			const htmlZeroDiscount = renderToStaticMarkup(
				React.createElement(
					ClinicLocaleProvider,
					{ store: defaultClinicI18nStore },
					React.createElement(DenteEstimatePrintPreview, {
						patientName: "Тест Б362",
						stages: [],
						totalWithoutDiscountKopecks: 10000n,
						discountKopecks: 0n,
						totalWithDiscountKopecks: 10000n,
					}),
				),
			);
			assert.equal(htmlZeroDiscount.includes("скидка:"), false, "Zero BigInt discount row must stay hidden");

			const htmlNegDiscount = renderToStaticMarkup(
				React.createElement(
					ClinicLocaleProvider,
					{ store: defaultClinicI18nStore },
					React.createElement(DenteEstimatePrintPreview, {
						patientName: "Тест Б362",
						stages: [],
						totalWithoutDiscountKopecks: 10000n,
						discountKopecks: -50n,
						totalWithDiscountKopecks: -150050n,
					}),
				),
			).replace(/\u00A0/g, " ");
			assert.equal(htmlNegDiscount.includes("скидка:"), false, "Negative BigInt discount row must stay hidden");
			assert.match(htmlNegDiscount, /[−-]1 500,50/, "Negative BigInt total must format cleanly with minus sign");

			const blankClinicHtml = buildTreatmentPlanPrintHtml({
				clinicName: "",
				patientName: "Тест Пустая Клиника",
				stages: [],
				totalWithoutDiscountKopecks: 10_000_000_000_000n,
				discountKopecks: -50n,
				totalWithDiscountKopecks: -250050n,
				locale: "ru-RU",
			}).replace(/\u00A0/g, " ");
			const clinicNameMatch = /<div class="dente-print-clinic-name">([^<]*)<\/div>/.exec(blankClinicHtml);
			assert.equal(clinicNameMatch?.[1], "____", "Empty clinicName must render blank line instead of phantom brand");
			assert.equal(blankClinicHtml.includes("Стоматологическая клиника"), false);
			assert.equal(blankClinicHtml.includes("скидка:"), false, "Negative discount must not render in print HTML");
			assert.match(blankClinicHtml, /[−-]2 500,50/, "Negative total must render cleanly in print HTML");

			await defaultClinicI18nStore.setPatientPreferredLocale("en-US");
			const usdHtml = buildTreatmentPlanPrintHtml({
				patientName: "Test B362",
				stages: [
					{
						stageNumber: 1,
						stageTitle: "Stage 1",
						stageTotalKopecks: UNSAFE_KOPECKS_ODD,
						services: [{ name: "Full arch", priceKopecks: UNSAFE_KOPECKS_ODD }],
					},
				],
				totalWithoutDiscountKopecks: UNSAFE_KOPECKS_ODD,
				discountKopecks: UNSAFE_KOPECKS_ODD,
				totalWithDiscountKopecks: 0n,
				locale: "en-US",
				currencyCode: "USD",
			});
			assert.ok(usdHtml.includes("90,071,992,547,409.93"), "Non-RU print HTML must keep exact .93 cents");
			assert.equal(usdHtml.includes("90,071,992,547,409.92"), false, "Non-RU print HTML must not lose precision");
		} finally {
			await defaultClinicI18nStore.setPatientPreferredLocale(prevLocale);
			defaultClinicI18nStore.setPatientCurrencyCode(prevCurrency);
		}
	});

	it("3. OrthodonticTimeline keeps stage dates strictly monotonic and final stage status consistent", () => {
		const bracketsHtml = renderToStaticMarkup(
			React.createElement(OrthodonticTimeline, {
				currentMonth: 12,
				totalMonths: 12,
				applianceCategory: "brackets",
				startDate: "2025-01-31",
			}),
		);
		const bracketStages = extractOrthoStageDates(bracketsHtml);
		assert.deepEqual(
			bracketStages.map((s) => s.month),
			[1, 2, 4, 8, 14, 16],
		);
		for (let i = 1; i < bracketStages.length; i += 1) {
			const prev = bracketStages[i - 1];
			const curr = bracketStages[i];
			assert.ok(prev && curr);
			assert.ok(
				curr.ym > prev.ym,
				`Expected stage ${curr.month} (${curr.rawDate}) > stage ${prev.month} (${prev.rawDate})`,
			);
		}
		assert.match(bracketStages[5]?.rawDate ?? "", /апр/i);
		assert.match(bracketStages[5]?.rawDate ?? "", /2026/);
		assert.equal(bracketsHtml.includes("Выполнено</span></div></div>") && bracketStages[5]?.month === 16 && (bracketsHtml.match(/Выполнено/g) ?? []).length >= 5, false);
		assert.equal((bracketsHtml.match(/Выполнено/g) ?? []).length, 4, "Only months 1,2,4,8 are completed at currentMonth=12");

		const bracketsAtFinal = renderToStaticMarkup(
			React.createElement(OrthodonticTimeline, {
				currentMonth: 16,
				totalMonths: 12,
				applianceCategory: "brackets",
				startDate: "2025-01-31",
			}),
		);
		assert.ok(bracketsAtFinal.includes("Текущий"), "Month 16 should show current badge at currentMonth=16");
		assert.equal((bracketsAtFinal.match(/Выполнено/g) ?? []).length, 5);

		const bracketsPastFinal = renderToStaticMarkup(
			React.createElement(OrthodonticTimeline, {
				currentMonth: 17,
				totalMonths: 12,
				applianceCategory: "brackets",
				startDate: "2025-01-31",
			}),
		);
		assert.equal((bracketsPastFinal.match(/Выполнено/g) ?? []).length, 6);

		const plateHtml = renderToStaticMarkup(
			React.createElement(OrthodonticTimeline, {
				currentMonth: 6,
				totalMonths: 6,
				applianceCategory: "plate",
				startDate: "2025-01-31",
			}),
		);
		const plateStages = extractOrthoStageDates(plateHtml);
		assert.deepEqual(
			plateStages.map((s) => s.month),
			[1, 2, 4, 6, 8],
		);
		for (let i = 1; i < plateStages.length; i += 1) {
			assert.ok((plateStages[i]?.ym ?? 0) > (plateStages[i - 1]?.ym ?? 0));
		}
		assert.match(plateStages[4]?.rawDate ?? "", /авг/i);
		assert.equal((plateHtml.match(/Выполнено/g) ?? []).length, 3, "Only months 1,2,4 completed at currentMonth=6");
		assert.ok(plateHtml.includes("Текущий"));

		const alignerHtml = renderToStaticMarkup(
			React.createElement(OrthodonticTimeline, {
				currentMonth: 10,
				totalMonths: 10,
				applianceCategory: "aligners",
				startDate: "2025-01-31",
			}),
		);
		const alignerStages = extractOrthoStageDates(alignerHtml);
		assert.deepEqual(
			alignerStages.map((s) => s.month),
			[1, 3, 6, 10, 12],
		);
		for (let i = 1; i < alignerStages.length; i += 1) {
			assert.ok((alignerStages[i]?.ym ?? 0) > (alignerStages[i - 1]?.ym ?? 0));
		}
		assert.match(alignerStages[4]?.rawDate ?? "", /дек/i);
		assert.equal((alignerHtml.match(/Выполнено/g) ?? []).length, 3, "Only months 1,3,6 completed at currentMonth=10");
		assert.ok(alignerHtml.includes("Текущий"));

		// Dec -> Jan year rollover, leap 2024-02-29, non-leap 2025-02-28, and 23:30 MSK split across 3 TZs
		const decStartHtml = renderToStaticMarkup(
			React.createElement(OrthodonticTimeline, {
				currentMonth: 1,
				totalMonths: 12,
				applianceCategory: "brackets",
				startDate: "2025-12-15",
			}),
		);
		const decStages = extractOrthoStageDates(decStartHtml);
		for (let i = 1; i < decStages.length; i += 1) {
			assert.ok((decStages[i]?.ym ?? 0) > (decStages[i - 1]?.ym ?? 0));
		}
		assert.match(decStages[0]?.rawDate ?? "", /дек/i);
		assert.match(decStages[0]?.rawDate ?? "", /2025/);
		assert.match(decStages[1]?.rawDate ?? "", /янв/i);
		assert.match(decStages[1]?.rawDate ?? "", /2026/);
		assert.match(decStages[5]?.rawDate ?? "", /мар/i);
		assert.match(decStages[5]?.rawDate ?? "", /2027/);

		assert.match(formatPlannedStageDate("2024-02-29", 0, "Europe/Moscow"), /фев/i);
		assert.match(formatPlannedStageDate("2024-02-29", 12, "Europe/Moscow"), /фев/i);
		assert.match(formatPlannedStageDate("2024-02-29", 12, "Europe/Moscow"), /2025/);
		assert.match(formatPlannedStageDate("2025-01-31", 1, "Europe/Moscow"), /фев/i);
		assert.match(formatPlannedStageDate("2025-02-28", 12, "Europe/Moscow"), /фев/i);
		assert.match(formatPlannedStageDate("2025-02-28", 12, "Europe/Moscow"), /2026/);

		const msk2330 = "2026-12-31T20:30:00Z";
		assert.match(formatPlannedStageDate(msk2330, 0, "Europe/Moscow"), /дек.*2026/i);
		assert.match(formatPlannedStageDate(msk2330, 0, "Europe/Samara"), /янв.*2027/i);
		assert.match(formatPlannedStageDate(msk2330, 0, "Asia/Vladivostok"), /янв.*2027/i);
	});

	it("4. recallProfile.isDateInPeriod & filterAndSortRecallCandidates respect 3-TZ midnights and year rollover", () => {
		const mskMidnight = "2026-01-31T21:30:00Z";
		for (const tz of RU_ZONES) {
			assert.equal(isDateInPeriod("2026-01-31", "overdue", mskMidnight, tz), true);
			assert.equal(isDateInPeriod("2026-01-31", "this_month", mskMidnight, tz), false);
			assert.equal(isDateInPeriod("2026-02-15", "this_month", mskMidnight, tz), true);
			assert.equal(isDateInPeriod("2026-03-01", "next_month", mskMidnight, tz), true);
		}
		assert.equal(isDateInPeriod("2026-01-31", "overdue", mskMidnight, "UTC"), false);
		assert.equal(isDateInPeriod("2026-01-31", "this_month", mskMidnight, "UTC"), true);
		assert.equal(isDateInPeriod("2026-02-15", "next_month", mskMidnight, "UTC"), true);

		// Year boundary Dec 31 -> Jan 1
		const yearEnd = "2026-12-31T23:30:00Z";
		for (const tz of RU_ZONES) {
			assert.equal(isDateInPeriod("2027-01-15", "this_month", yearEnd, tz), true);
			assert.equal(isDateInPeriod("2027-02-01", "next_month", yearEnd, tz), true);
		}
		assert.equal(isDateInPeriod("2027-01-15", "this_month", yearEnd, "UTC"), false);
		assert.equal(isDateInPeriod("2027-01-15", "next_month", yearEnd, "UTC"), true);

		// Vladivostok (UTC+10) already June 1 while Moscow (UTC+3) still May 31
		const vvoSplit = "2026-05-31T15:30:00Z";
		assert.equal(isDateInPeriod("2026-05-31", "overdue", vvoSplit, "Asia/Vladivostok"), true);
		assert.equal(isDateInPeriod("2026-05-31", "overdue", vvoSplit, "Europe/Moscow"), false);

		const filteredVvo = filterAndSortRecallCandidates(
			[
				{
					id: "r1",
					patientId: "p1",
					fullName: "Тестовый",
					phone: "+79000000001",
					cycleType: "standard_prophylaxis",
					lastVisitDate: "2025-11-30",
					dueDate: "2026-05-31",
					daysOverdue: 0,
					urgencyStatus: "due_now",
					status: "pending",
				},
			],
			{
				period: "overdue",
				referenceDate: vvoSplit,
				clinicTimezone: "Asia/Vladivostok",
			},
		);
		assert.equal(filteredVvo.length, 1);

		const filteredMsk = filterAndSortRecallCandidates(
			[
				{
					id: "r1",
					patientId: "p1",
					fullName: "Тестовый",
					phone: "+79000000001",
					cycleType: "standard_prophylaxis",
					lastVisitDate: "2025-11-30",
					dueDate: "2026-05-31",
					daysOverdue: 0,
					urgencyStatus: "due_now",
					status: "pending",
				},
			],
			{
				period: "overdue",
				referenceDate: vvoSplit,
				clinicTimezone: "Europe/Moscow",
			},
		);
		assert.equal(filteredMsk.length, 0);

		// 23:30 MSK (2026-12-31T20:30:00Z) = 2026-12-31 in Moscow, 2027-01-01 in Samara & Vladivostok
		const msk2330 = "2026-12-31T20:30:00Z";
		assert.equal(isDateInPeriod("2026-12-31", "this_month", msk2330, "Europe/Moscow"), true);
		assert.equal(isDateInPeriod("2026-12-31", "overdue", msk2330, "Europe/Moscow"), false);
		assert.equal(isDateInPeriod("2026-12-31", "this_month", msk2330, "Europe/Samara"), false);
		assert.equal(isDateInPeriod("2026-12-31", "overdue", msk2330, "Europe/Samara"), true);
		assert.equal(isDateInPeriod("2027-01-15", "this_month", msk2330, "Europe/Samara"), true);
		assert.equal(isDateInPeriod("2026-12-31", "overdue", msk2330, "Asia/Vladivostok"), true);
		assert.equal(isDateInPeriod("2027-01-15", "this_month", msk2330, "Asia/Vladivostok"), true);

		// Non-existent calendar date does not silently roll into March
		assert.equal(isDateInPeriod("2026-02-30", "overdue", "2026-03-01", "Europe/Moscow"), true);
	});

	it("5. warrantyCalculation uses clinicTimezone for ISO timestamps, Date instances, and multi-item calls", () => {
		const vvoNewYear = "2026-12-31T14:30:00Z";
		const vvoTerms = calculateWarrantyTerms({
			category: "composite_restoration",
			issueDate: vvoNewYear,
			clinicTimezone: "Asia/Vladivostok",
		});
		assert.equal(vvoTerms.issueDate, "2027-01-01");
		assert.equal(vvoTerms.warrantyExpirationDate, "2028-01-01");

		const mskTerms = calculateWarrantyTerms({
			category: "composite_restoration",
			issueDate: vvoNewYear,
			clinicTimezone: "Europe/Moscow",
		});
		assert.equal(mskTerms.issueDate, "2026-12-31");
		assert.equal(mskTerms.warrantyExpirationDate, "2027-12-31");

		const smrTerms = calculateWarrantyTerms({
			category: "composite_restoration",
			issueDate: vvoNewYear,
			clinicTimezone: "Europe/Samara",
		});
		assert.equal(smrTerms.issueDate, "2026-12-31");

		// 23:30 MSK (2026-12-31T20:30:00Z): Moscow stays 2026-12-31, Samara & Vladivostok move to 2027-01-01
		const msk2330 = "2026-12-31T20:30:00Z";
		assert.equal(
			calculateWarrantyTerms({ category: "composite_restoration", issueDate: msk2330, clinicTimezone: "Europe/Moscow" }).issueDate,
			"2026-12-31",
		);
		assert.equal(
			calculateWarrantyTerms({ category: "composite_restoration", issueDate: msk2330, clinicTimezone: "Europe/Samara" }).issueDate,
			"2027-01-01",
		);
		assert.equal(
			calculateWarrantyTerms({ category: "composite_restoration", issueDate: msk2330, clinicTimezone: "Asia/Vladivostok" }).issueDate,
			"2027-01-01",
		);

		const mskMidnight = new Date("2026-12-31T21:30:00Z");
		for (const tz of RU_ZONES) {
			const multi = calculateMultiItemWarrantyTerms([], undefined, mskMidnight, tz);
			assert.equal(multi.issueDate, "2027-01-01");
			assert.equal(multi.warrantyExpirationDate, "2028-01-01");
		}
		assert.equal(
			calculateMultiItemWarrantyTerms([], undefined, mskMidnight, "UTC").issueDate,
			"2026-12-31",
		);
	});

	it("6. bookingParserOrchestrator & smartBookingParser convert wall-clock time via wallClockToUtcInTimeZone", () => {
		const yearEndMidnight = "2026-12-31T21:30:00Z";
		const expectedStarts: ReadonlyArray<readonly [string, string]> = [
			["Europe/Moscow", "2027-01-02T07:00:00.000Z"],
			["Europe/Samara", "2027-01-02T06:00:00.000Z"],
			["Asia/Vladivostok", "2027-01-02T00:00:00.000Z"],
		];
		for (const [tz, expectedIso] of expectedStarts) {
			const fromDashboard = withFixedNow(yearEndMidnight, () =>
				parseSmartBooking("Иванов кариес завтра в 10:00", makeDashboard(tz)),
			);
			assert.equal(fromDashboard.startsAt, expectedIso, `Dashboard TZ ${tz} mismatch`);

			const fromArg = withFixedNow(yearEndMidnight, () =>
				smartBookingParser("Иванов кариес завтра в 10:00", makeDashboard(), tz),
			);
			assert.equal(fromArg.startsAt, expectedIso, `Explicit TZ ${tz} mismatch`);
		}

		const vvoSplit = "2026-05-31T15:30:00Z";
		const vvoToday = withFixedNow(vvoSplit, () =>
			parseSmartBooking("Иванов кариес сегодня в 09:00", makeDashboard("Asia/Vladivostok")),
		);
		assert.equal(vvoToday.startsAt, "2026-05-31T23:00:00.000Z");

		const mskToday = withFixedNow(vvoSplit, () =>
			parseSmartBooking("Иванов кариес сегодня в 09:00", makeDashboard("Europe/Moscow")),
		);
		assert.equal(mskToday.startsAt, "2026-05-31T06:00:00.000Z");

		const vvoDate = parseBookingDate("сегодня", new RealDate(vvoSplit), "Asia/Vladivostok");
		assert.equal(vvoDate.dateFound, true);

		// 23:30 MSK (2026-12-31T20:30:00Z): Moscow tomorrow is 2027-01-01, Samara & Vladivostok tomorrow is 2027-01-02
		const msk2330 = "2026-12-31T20:30:00Z";
		assert.equal(
			withFixedNow(msk2330, () => parseSmartBooking("Иванов кариес завтра в 10:00", makeDashboard("Europe/Moscow"))).startsAt,
			"2027-01-01T07:00:00.000Z",
		);
		assert.equal(
			withFixedNow(msk2330, () => parseSmartBooking("Иванов кариес завтра в 10:00", makeDashboard("Europe/Samara"))).startsAt,
			"2027-01-02T06:00:00.000Z",
		);
		assert.equal(
			withFixedNow(msk2330, () => parseSmartBooking("Иванов кариес завтра в 10:00", makeDashboard("Asia/Vladivostok"))).startsAt,
			"2027-01-02T00:00:00.000Z",
		);
	});

	it("7. extractFirstName returns honest empty string for empty input", () => {
		assert.equal(extractFirstName(""), "");
		assert.equal(extractFirstName("   "), "");
		assert.equal(extractFirstName("Иванов Иван Иванович"), "Иван");
	});
});
