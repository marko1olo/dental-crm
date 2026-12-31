/**
 * batch353WebCalendarMonthsAndTz6G.test.tsx
 *
 * 6G verification for Batch353 calendar-month arithmetic & clinicTimezone SSOT migration
 * across all 7 updated web modules (DoctorWalletOverlayModal verified clean — React useState setter):
 * 1. warrantyDateUtils.addMonthsToDate
 * 2. recallDateMath.{addCalendarMonthsSafe, postponeDueDateByMonths, formatIsoDateOnly}
 * 3. bankInstallmentEngine.calculateBankInstallment
 * 4. OrthodonticTimeline.{formatPlannedStageDate, OrthodonticTimeline}
 * 5. launchCampaignService.{computeSixMonthsAgoDate, launchMarketingCampaign}
 * 6. useCampaignSegments.computeCampaignSegments
 * 7. bookingDateParser.parseBookingDate
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { formatDateKeyInTimeZone, parseKopecks } from "@dental/shared";
import { addMonthsToDate } from "../components/warranty/warrantyDateUtils.js";
import {
	addCalendarMonthsSafe,
	formatIsoDateOnly,
	postponeDueDateByMonths,
} from "../components/recalls/recallDateMath.js";
import { calculateBankInstallment } from "../components/payments/bankInstallmentEngine.js";
import {
	OrthodonticTimeline,
	formatPlannedStageDate,
} from "../components/orthodontics/OrthodonticTimeline.js";
import {
	computeSixMonthsAgoDate,
	launchMarketingCampaign,
} from "../components/marketing/launchCampaignService.js";
import { computeCampaignSegments } from "../components/marketing/useCampaignSegments.js";
import { parseBookingDate } from "../lib/bookingParserModules/bookingDateParser.js";

const RU_CLINIC_ZONES = [
	"Europe/Moscow",
	"Europe/Samara",
	"Asia/Vladivostok",
] as const;

describe("Batch353: Calendar-month SSOT & 3-TZ midnight boundaries", () => {
	it("1. warrantyDateUtils.addMonthsToDate handles end-of-month, leap years, invalid input, and 3-TZ midnight", () => {
		assert.equal(addMonthsToDate("2025-01-31", 1), "2025-02-28");
		assert.equal(addMonthsToDate("2024-02-29", 12), "2025-02-28");
		assert.equal(addMonthsToDate("2023-08-31", 6), "2024-02-29");
		assert.equal(addMonthsToDate("2025-08-31", 6), "2026-02-28");
		assert.equal(addMonthsToDate("2025-03-31", -1), "2025-02-28");

		for (const tz of RU_CLINIC_ZONES) {
			assert.equal(addMonthsToDate("2025-01-30T21:30:00Z", 1, tz), "2025-02-28");
			assert.equal(addMonthsToDate("2025-08-30T21:30:00Z", 1, tz), "2025-09-30");
			assert.equal(addMonthsToDate("2024-02-28T21:30:00Z", 12, tz), "2025-02-28");
			assert.equal(addMonthsToDate("2023-08-30T23:30:00Z", 6, tz), "2024-02-29");
			assert.equal(addMonthsToDate("2025-08-30T23:30:00Z", 6, tz), "2026-02-28");
			assert.equal(addMonthsToDate("2026-12-31T23:30:00Z", 1, tz), "2027-02-01");
		}
		assert.equal(addMonthsToDate("2026-12-31T23:30:00Z", 1, "UTC"), "2027-01-31");

		// Non-existent calendar date and NaN months must never silently roll over to 2025-04-02
		const invalidYmdResult = addMonthsToDate("2025-02-30", 1, "Europe/Moscow");
		assert.notEqual(invalidYmdResult, "2025-04-02");
		assert.match(invalidYmdResult, /^\d{4}-\d{2}-\d{2}$/);
		const nanMonthsResult = addMonthsToDate("2025-01-31", Number.NaN, "Europe/Moscow");
		assert.match(nanMonthsResult, /^\d{4}-\d{2}-\d{2}$/);
	});

	it("2. recallDateMath handles end-of-month, leap years, and 3-TZ midnight via SSOT", () => {
		for (const tz of RU_CLINIC_ZONES) {
			assert.equal(formatIsoDateOnly(addCalendarMonthsSafe("2025-01-31", 1, tz), tz), "2025-02-28");
			assert.equal(formatIsoDateOnly(addCalendarMonthsSafe("2024-02-29", 12, tz), tz), "2025-02-28");
			assert.equal(formatIsoDateOnly(addCalendarMonthsSafe("2023-08-31", 6, tz), tz), "2024-02-29");
			assert.equal(formatIsoDateOnly(addCalendarMonthsSafe("2025-08-31", 6, tz), tz), "2026-02-28");
			assert.equal(formatIsoDateOnly(postponeDueDateByMonths("2025-01-31", 1, tz), tz), "2025-02-28");

			assert.equal(formatIsoDateOnly(new Date("2025-08-30T23:30:00Z"), tz), "2025-08-31");
			assert.equal(
				formatIsoDateOnly(addCalendarMonthsSafe("2025-01-30T21:30:00Z", 1, tz), tz),
				"2025-02-28",
			);
			assert.equal(
				formatIsoDateOnly(addCalendarMonthsSafe("2024-02-28T21:30:00Z", 12, tz), tz),
				"2025-02-28",
			);
			assert.equal(
				formatIsoDateOnly(addCalendarMonthsSafe("2023-08-30T23:30:00Z", 6, tz), tz),
				"2024-02-29",
			);
			assert.equal(
				formatIsoDateOnly(addCalendarMonthsSafe("2025-08-30T23:30:00Z", 6, tz), tz),
				"2026-02-28",
			);
			assert.equal(
				formatIsoDateOnly(addCalendarMonthsSafe("2025-08-30T21:30:00Z", 1, tz), tz),
				"2025-09-30",
			);
			assert.equal(
				formatIsoDateOnly(addCalendarMonthsSafe("2026-12-31T23:30:00Z", 1, tz), tz),
				"2027-02-01",
			);
			assert.equal(
				formatIsoDateOnly(addCalendarMonthsSafe("2026-12-31T23:30:00Z", 6, tz), tz),
				"2027-07-01",
			);
		}
		assert.equal(formatIsoDateOnly(new Date("2025-08-30T23:30:00Z"), "UTC"), "2025-08-30");
		assert.equal(
			formatIsoDateOnly(addCalendarMonthsSafe("2026-12-31T23:30:00Z", 1, "UTC"), "UTC"),
			"2027-01-31",
		);

		// Local Date without explicit clinicTimezone stays OS-local compatible
		const localJan31 = new Date(2025, 0, 31);
		const localPlus1 = addCalendarMonthsSafe(localJan31, 1);
		assert.equal(localPlus1.getFullYear(), 2025);
		assert.equal(localPlus1.getMonth(), 1);
		assert.equal(localPlus1.getDate(), 28);
	});

	it("3. bankInstallmentEngine clamps monthly schedule dates without setMonth overflow across 3 TZs", () => {
		const amount = parseKopecks(1_200_000);

		const jan31 = calculateBankInstallment(amount, "sberbank", 12, {
			referenceDate: "2025-01-31",
			clinicTimezone: "Europe/Moscow",
		});
		assert.equal(jan31.schedule[1]?.dueDateText, "2-й платеж (28.02.2025)");
		assert.equal(jan31.schedule[3]?.dueDateText, "4-й платеж (30.04.2025)");
		assert.equal(jan31.partsKopecks.reduce((acc, p) => acc + p, 0), amount);

		const leapFeb29 = calculateBankInstallment(amount, "sberbank", 24, {
			referenceDate: "2024-02-29",
			clinicTimezone: "Europe/Moscow",
		});
		assert.equal(leapFeb29.schedule[12]?.dueDateText, "13-й платеж (28.02.2025)");

		const aug2023 = calculateBankInstallment(amount, "tbank", 12, {
			referenceDate: "2023-08-31",
			clinicTimezone: "Europe/Moscow",
		});
		assert.equal(aug2023.schedule[6]?.dueDateText, "7-й платеж (29.02.2024)");

		const aug2025 = calculateBankInstallment(amount, "tbank", 12, {
			referenceDate: "2025-08-31",
			clinicTimezone: "Europe/Moscow",
		});
		assert.equal(aug2025.schedule[6]?.dueDateText, "7-й платеж (28.02.2026)");

		for (const tz of RU_CLINIC_ZONES) {
			const midnightSber = calculateBankInstallment(amount, "sberbank", 6, {
				referenceDate: "2025-01-30T21:30:00Z",
				clinicTimezone: tz,
			});
			assert.equal(midnightSber.schedule[1]?.dueDateText, "2-й платеж (28.02.2025)");
			assert.equal(midnightSber.schedule[2]?.dueDateText, "3-й платеж (31.03.2025)");

			const midnightPodeli = calculateBankInstallment(amount, "podeli", 2, {
				referenceDate: "2025-08-30T23:30:00Z",
				clinicTimezone: tz,
			});
			assert.equal(midnightPodeli.schedule[1]?.dueDateText, "Через 2 нед. (14.09.2025)");

			const yearEndSber = calculateBankInstallment(amount, "sberbank", 6, {
				referenceDate: "2026-12-31T23:30:00Z",
				clinicTimezone: tz,
			});
			assert.equal(yearEndSber.schedule[1]?.dueDateText, "2-й платеж (01.02.2027)");
		}

		const utcPodeli = calculateBankInstallment(amount, "podeli", 2, {
			referenceDate: "2025-08-30T23:30:00Z",
			clinicTimezone: "UTC",
		});
		assert.equal(utcPodeli.schedule[1]?.dueDateText, "Через 2 нед. (13.09.2025)");
		const utcYearEndSber = calculateBankInstallment(amount, "sberbank", 6, {
			referenceDate: "2026-12-31T23:30:00Z",
			clinicTimezone: "UTC",
		});
		assert.equal(utcYearEndSber.schedule[1]?.dueDateText, "2-й платеж (31.01.2027)");
	});

	it("4. OrthodonticTimeline.formatPlannedStageDate and SSR output avoid month rollover across 3 TZs", () => {
		const feb2025 = formatPlannedStageDate("2025-01-31", 1, "Europe/Moscow");
		assert.match(feb2025, /фев/i);
		assert.match(feb2025, /2025/);

		const feb2025FromLeap = formatPlannedStageDate("2024-02-29", 12, "Europe/Moscow");
		assert.match(feb2025FromLeap, /фев/i);
		assert.match(feb2025FromLeap, /2025/);

		const feb2024 = formatPlannedStageDate("2023-08-31", 6, "Europe/Moscow");
		assert.match(feb2024, /фев/i);
		assert.match(feb2024, /2024/);

		const feb2026 = formatPlannedStageDate("2025-08-31", 6, "Europe/Moscow");
		assert.match(feb2026, /фев/i);
		assert.match(feb2026, /2026/);

		for (const tz of RU_CLINIC_ZONES) {
			const sep = formatPlannedStageDate("2025-08-31T21:30:00Z", 0, tz);
			assert.match(sep, /сен/i);
			assert.match(sep, /2025/);

			const feb = formatPlannedStageDate("2025-01-30T21:30:00Z", 1, tz);
			assert.match(feb, /фев/i);
			assert.match(feb, /2025/);

			const yearEndJan = formatPlannedStageDate("2026-12-31T23:30:00Z", 0, tz);
			assert.match(yearEndJan, /янв/i);
			assert.match(yearEndJan, /2027/);
		}
		assert.match(formatPlannedStageDate("2025-08-31T21:30:00Z", 0, "UTC"), /авг/i);
		assert.match(formatPlannedStageDate("2026-12-31T23:30:00Z", 0, "UTC"), /дек/i);
		assert.match(formatPlannedStageDate("2026-12-31T23:30:00Z", 0, "UTC"), /2026/);

		const html = renderToStaticMarkup(
			React.createElement(OrthodonticTimeline, {
				currentMonth: 2,
				totalMonths: 12,
				applianceCategory: "brackets",
				startDate: "2025-01-31",
			}),
		);
		assert.ok(html.includes("Месяц 2:"));
		assert.match(html, /февр?\.\s*2025/i);
	});

	it("5. Marketing 6-month cutoff uses calendar months (not 180*86400s) in both segments preview and campaign launch", async () => {
		assert.equal(
			computeSixMonthsAgoDate("2025-08-31T10:00:00Z", "Europe/Moscow").toISOString(),
			"2025-02-28T10:00:00.000Z",
		);
		assert.equal(
			computeSixMonthsAgoDate("2024-08-31T10:00:00Z", "Europe/Moscow").toISOString(),
			"2024-02-29T10:00:00.000Z",
		);
		assert.equal(
			computeSixMonthsAgoDate("2026-02-28T10:00:00Z", "Europe/Moscow").toISOString(),
			"2025-08-28T10:00:00.000Z",
		);

		for (const tz of RU_CLINIC_ZONES) {
			const cutoff = computeSixMonthsAgoDate("2025-08-30T23:30:00Z", tz);
			assert.equal(cutoff.toISOString(), "2025-02-27T23:30:00.000Z");
			assert.equal(formatDateKeyInTimeZone(cutoff, tz), "2025-02-28");

			const yearEndCutoff = computeSixMonthsAgoDate("2026-12-31T23:30:00Z", tz);
			assert.equal(yearEndCutoff.toISOString(), "2026-06-30T23:30:00.000Z");
			assert.equal(formatDateKeyInTimeZone(yearEndCutoff, tz), "2026-07-01");
		}
		assert.equal(
			formatDateKeyInTimeZone(computeSixMonthsAgoDate("2026-12-31T23:30:00Z", "UTC"), "UTC"),
			"2026-06-30",
		);

		// Patient visited 2025-03-01 is < 6 calendar months before 2025-08-31 (buggy -180d said 2025-03-04 and included them!)
		const segNonLeap = computeCampaignSegments({
			patients: [{ id: "p-march" }, { id: "p-feb" }],
			appointments: [
				{ patientId: "p-march", startsAt: "2025-03-01T10:00:00Z", serviceName: "Профгигиена" },
				{ patientId: "p-feb", startsAt: "2025-02-27T23:59:59Z", serviceName: "Профгигиена" },
			],
			treatmentPlanItems: [],
			now: "2025-08-31T10:00:00Z",
			clinicTimezone: "Europe/Moscow",
		});
		assert.equal(segNonLeap.find((s) => s.id === "no_visit_6m")?.count, 1);
		assert.equal(segNonLeap.find((s) => s.id === "missed_hygiene")?.count, 1);

		const segLeap = computeCampaignSegments({
			patients: [{ id: "p-mar1" }, { id: "p-feb28" }],
			appointments: [
				{ patientId: "p-mar1", startsAt: "2024-03-01T10:00:00Z" },
				{ patientId: "p-feb28", startsAt: "2024-02-28T10:00:00Z" },
			],
			treatmentPlanItems: [],
			now: "2024-08-31T10:00:00Z",
			clinicTimezone: "Europe/Moscow",
		});
		assert.equal(segLeap.find((s) => s.id === "no_visit_6m")?.count, 1);

		// Verify launchMarketingCampaign sends exact calendar lastVisitBefore
		const originalFetch = globalThis.fetch;
		let capturedCriteria: Record<string, unknown> | undefined;
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			if (url.endsWith("/api/communications/templates") && (!init?.method || init.method === "GET")) {
				return new Response(
					JSON.stringify({ templates: [{ id: "tpl-353", title: "Гигиена 353", channel: "sms" }] }),
					{ status: 200 },
				);
			}
			if (url.endsWith("/api/communications/campaigns") && init?.method === "POST") {
				const parsed: unknown = JSON.parse(String(init.body ?? "{}"));
				if (parsed && typeof parsed === "object" && "criteria" in parsed && parsed.criteria && typeof parsed.criteria === "object") {
					capturedCriteria = parsed.criteria as Record<string, unknown>;
				}
				return new Response(JSON.stringify({ campaign: { id: "cmp-353" } }), { status: 200 });
			}
			if (url.endsWith("/api/communications/campaigns/cmp-353/launch")) {
				return new Response(JSON.stringify({ queued: 1, alreadyQueued: 0, matched: 1 }), { status: 200 });
			}
			return new Response(JSON.stringify({}), { status: 200 });
		}) as typeof fetch;

		try {
			await launchMarketingCampaign({
				promo: {
					id: "promo-353",
					title: "Гигиена 353",
					badge: "План",
					status: "active",
					category: "Гигиена",
					discountText: "-15%",
					promoCode: "HYG353",
					validUntil: "31.12.2026",
					minInvoiceRub: 0,
					description: "Профилактический осмотр",
					conditions: [],
					stats: {
						reach: 0,
						delivered: 0,
						deliveredPercent: 0,
						visits: 0,
						conversionPercent: 0,
						revenueRub: 0,
						budgetSpentRub: 0,
						romiPercent: 0,
					},
					templates: { sms: "Напоминание", whatsapp: "Напоминание", telegram: "Напоминание" },
					recommendedSegment: "no_visit_6m",
					createdAt: "2025-08-31T00:00:00Z",
				},
				channel: "sms",
				segmentId: "no_visit_6m",
				consentOnly: true,
				mutationHeaders: { Authorization: "Bearer test-token" },
				now: "2025-08-31T10:00:00Z",
				clinicTimezone: "Europe/Moscow",
			});
			assert.equal(capturedCriteria?.lastVisitBefore, "2025-02-28T10:00:00.000Z");
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("6. bookingDateParser.parseBookingDate avoids leap/EOM rollover and respects 3-TZ midnight", () => {
		const leapMar10 = new Date("2024-03-10T10:00:00Z");
		const feb29NextYear = parseBookingDate("на 29 февраля", leapMar10, "Europe/Moscow");
		assert.equal(feb29NextYear.dateFound, true);
		assert.equal(formatDateKeyInTimeZone(feb29NextYear.targetDate, "Europe/Moscow"), "2025-02-28");

		const jan31_2025 = new Date("2025-01-31T10:00:00Z");
		const day30NextMonth = parseBookingDate("на 30 число", jan31_2025, "Europe/Moscow");
		assert.equal(formatDateKeyInTimeZone(day30NextMonth.targetDate, "Europe/Moscow"), "2025-02-28");

		const jan31_2024 = new Date("2024-01-31T10:00:00Z");
		const day30Leap = parseBookingDate("на 30 число", jan31_2024, "Europe/Moscow");
		assert.equal(formatDateKeyInTimeZone(day30Leap.targetDate, "Europe/Moscow"), "2024-02-29");

		const midnight = new Date("2025-08-30T23:30:00Z");
		const yearEndMidnight = new Date("2026-12-31T23:30:00Z");
		for (const tz of RU_CLINIC_ZONES) {
			assert.equal(formatDateKeyInTimeZone(parseBookingDate("сегодня", midnight, tz).targetDate, tz), "2025-08-31");
			assert.equal(formatDateKeyInTimeZone(parseBookingDate("завтра", midnight, tz).targetDate, tz), "2025-09-01");
			assert.equal(formatDateKeyInTimeZone(parseBookingDate("на 30 число", midnight, tz).targetDate, tz), "2025-09-30");
			assert.equal(formatDateKeyInTimeZone(parseBookingDate("на 31 число", midnight, tz).targetDate, tz), "2025-08-31");
			assert.equal(formatDateKeyInTimeZone(parseBookingDate("на 28 февраля", midnight, tz).targetDate, tz), "2026-02-28");

			assert.equal(formatDateKeyInTimeZone(parseBookingDate("сегодня", yearEndMidnight, tz).targetDate, tz), "2027-01-01");
			assert.equal(formatDateKeyInTimeZone(parseBookingDate("завтра", yearEndMidnight, tz).targetDate, tz), "2027-01-02");
			assert.equal(formatDateKeyInTimeZone(parseBookingDate("на 5 января", yearEndMidnight, tz).targetDate, tz), "2027-01-05");
			assert.equal(formatDateKeyInTimeZone(parseBookingDate("на 31 декабря", yearEndMidnight, tz).targetDate, tz), "2027-12-31");
		}
		assert.equal(formatDateKeyInTimeZone(parseBookingDate("сегодня", midnight, "UTC").targetDate, "UTC"), "2025-08-30");
		assert.equal(formatDateKeyInTimeZone(parseBookingDate("сегодня", yearEndMidnight, "UTC").targetDate, "UTC"), "2026-12-31");
		assert.equal(formatDateKeyInTimeZone(parseBookingDate("на 5 января", yearEndMidnight, "UTC").targetDate, "UTC"), "2027-01-05");
	});
});
