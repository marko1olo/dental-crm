/**
 * batch42OnboardingPortalIcsTelephony.test.tsx
 *
 * Contract, edge-case & mutation-proof tests for Batch 42:
 * 1. onboardingStore.seedStarterPricelist:
 *    - HTTP 503/403/500/network NEVER fall back to /api/pricelist/seed-baseline-804n.
 *    - HTTP 404 falls back strictly to /api/pricelist/seed-baseline-804n.
 *    - Missing/non-finite createdCount fails honestly (never substitutes selectedServiceCodes.length).
 *    - Retry after seedStatus="error" works cleanly and clears submitError.
 * 2. Portal ICS exports (patientCabinetAppointments, OverviewCalendarButtons, AppointmentsTab):
 *    - Zero @dente.ru, zero Date.now() UID, zero 2026-09-01, zero "Клиника DENTE".
 *    - Strict RFC 5545 CRLF, escaping of comma/semicolon/newline, deterministic UID via buildIcsEventUid.
 *    - Timezone-aware UTC conversion (Asia/Vladivostok +10 vs Europe/Moscow +3).
 * 3. telephonyMessagingEngine:
 *    - Same UTC instant crosses midnight differently in Europe/Moscow vs Asia/Vladivostok.
 *    - Omits fake "клинике DENTE", "DENTE", and "https://dente.ru/book" when unset.
 * 4. BookingCalendarExport:
 *    - Zero "DENTE: Приём врача" / "Запись в DENTE Dental".
 *    - Preserves real branchName & omits Maps link when branchAddress is empty.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BookingCalendarExport } from "../components/booking/BookingCalendarExport";
import {
	generateIcsCalendarFile,
	resolveAppointmentInstantRange,
} from "../components/portal/patientCabinet/patientCabinetAppointments";
import type { PatientAppointment } from "../components/portal/patientCabinet/patientCabinetEngine";
import { OverviewCalendarButtons } from "../components/portal/patientCabinet/tabs/overview/OverviewCalendarButtons";
import { useOnboardingStore } from "../store/onboardingStore";
import {
	generateAppointmentConfirmationMessage,
	generateOrthopedicReadyMessage,
} from "../store/telephonyModules/telephonyMessagingEngine";

function extractIcsProp(ics: string, key: string): string {
	const unfolded = ics.replace(/\r\n /g, "");
	const line = unfolded.split("\r\n").find((l) => l.startsWith(`${key}:`));
	return line ? line.slice(key.length + 1) : "";
}

const sampleAppt: PatientAppointment = {
	id: "11111111-2222-4333-8444-555555555555",
	dateIso: "2027-01-01",
	timeRu: "00:30",
	titleRu: "Осмотр, терапия; контроль",
	doctorName: "Орлова Анна",
	doctorSpecialtyRu: "Терапевт",
	clinicName: "",
	clinicAddressRu: "ул. Светланская, 10; вход Б",
	roomNumber: "Каб. 2",
	status: "confirmed",
};

describe("Batch 42: Onboarding 503, Portal ICS, Booking Export & Telephony Timezone", () => {
	it("1. onboardingStore: 503/403/500/network NEVER fall back to /api/pricelist/seed-baseline-804n and retry works", async () => {
		const origFetch = globalThis.fetch;
		try {
			for (const status of [503, 403, 500]) {
				const calledUrls: string[] = [];
				useOnboardingStore.getState().resetWizard();
				globalThis.fetch = (async (input) => {
					calledUrls.push(String(input));
					return new Response(
						JSON.stringify({ message: "" }),
						{ status, headers: { "Content-Type": "application/json" } },
					);
				}) as typeof fetch;

				const res = await useOnboardingStore.getState().seedStarterPricelist();
				assert.equal(res.success, false, `HTTP ${status} must return success=false`);
				assert.equal(res.count, 0, `HTTP ${status} must return count=0`);
				assert.deepEqual(
					calledUrls,
					["/api/pricelist/seed-standard-catalog"],
					`HTTP ${status} must NOT fall back to /api/pricelist/seed-baseline-804n`,
				);
				const st = useOnboardingStore.getState();
				assert.equal(st.seedStatus, "error");
				assert.ok(st.submitError?.includes("Данные сохранены"));
				assert.ok(st.submitError?.includes("Повторить"));
			}

			// Network rejection must not fall back either
			const netUrls: string[] = [];
			globalThis.fetch = (async (input) => {
				netUrls.push(String(input));
				throw new TypeError("network down");
			}) as typeof fetch;
			const netRes = await useOnboardingStore.getState().seedStarterPricelist();
			assert.equal(netRes.success, false);
			assert.deepEqual(netUrls, ["/api/pricelist/seed-standard-catalog"]);
			assert.equal(useOnboardingStore.getState().seedStatus, "error");

			// Retry after error succeeds with real server count
			const retryUrls: string[] = [];
			globalThis.fetch = (async (input) => {
				retryUrls.push(String(input));
				return new Response(
					JSON.stringify({ success: true, data: { createdCount: 3, skippedCount: 31, totalBaseline: 34 } }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}) as typeof fetch;
			const retryRes = await useOnboardingStore.getState().seedStarterPricelist();
			assert.deepEqual(retryUrls, ["/api/pricelist/seed-standard-catalog"]);
			assert.deepEqual(retryRes, { success: true, count: 3 });
			assert.equal(useOnboardingStore.getState().seedStatus, "seeded");
			assert.equal(useOnboardingStore.getState().seedCount, 3);
			assert.equal(useOnboardingStore.getState().submitError, null);
		} finally {
			globalThis.fetch = origFetch;
		}
	});

	it("2. onboardingStore: HTTP 404 falls back to /api/pricelist/seed-baseline-804n and rejects missing createdCount", async () => {
		const origFetch = globalThis.fetch;
		try {
			const fallbackUrls: string[] = [];
			useOnboardingStore.getState().resetWizard();
			globalThis.fetch = (async (input) => {
				const url = String(input);
				fallbackUrls.push(url);
				if (url === "/api/pricelist/seed-standard-catalog") {
					return new Response(JSON.stringify({ error: "Not Found" }), {
						status: 404,
						headers: { "Content-Type": "application/json" },
					});
				}
				return new Response(
					JSON.stringify({ success: true, createdCount: 2 }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}) as typeof fetch;

			const fbRes = await useOnboardingStore.getState().seedStarterPricelist();
			assert.deepEqual(fallbackUrls, ["/api/pricelist/seed-standard-catalog", "/api/pricelist/seed-baseline-804n"]);
			assert.deepEqual(fbRes, { success: true, count: 2 });

			// Missing createdCount must NOT substitute selectedServiceCodes.length (15)
			globalThis.fetch = (async () =>
				new Response(JSON.stringify({ success: true, data: {} }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				})) as typeof fetch;
			const badCountRes = await useOnboardingStore.getState().seedStarterPricelist();
			assert.equal(badCountRes.success, false);
			assert.equal(badCountRes.count, 0);
			assert.equal(useOnboardingStore.getState().seedStatus, "error");
			assert.equal(useOnboardingStore.getState().seedCount, 0);

			// Negative or NaN-like createdCount must also fail honestly
			globalThis.fetch = (async () =>
				new Response(JSON.stringify({ success: true, data: { createdCount: -1 } }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				})) as typeof fetch;
			const negCountRes = await useOnboardingStore.getState().seedStarterPricelist();
			assert.equal(negCountRes.success, false);
			assert.equal(useOnboardingStore.getState().seedStatus, "error");
		} finally {
			globalThis.fetch = origFetch;
		}
	});

	it("3. patientCabinetAppointments ICS emits brand-neutral RFC 5545 UID, escaping, CRLF and clinicTimezone UTC conversion", () => {
		const res1 = generateIcsCalendarFile(sampleAppt, "", "+7 423 111-22-33", "Asia/Vladivostok", "portal.sever-clinic.ru");
		const res2 = generateIcsCalendarFile(sampleAppt, "", "+7 423 111-22-33", "Asia/Vladivostok", "portal.sever-clinic.ru");
		const resMsk = generateIcsCalendarFile(sampleAppt, "", "+7 495 111-22-33", "Europe/Moscow", "portal.sever-clinic.ru");

		assert.equal(extractIcsProp(res1.icsContent, "UID"), extractIcsProp(res2.icsContent, "UID"));
		assert.equal(extractIcsProp(res1.icsContent, "UID"), "booking-11111111-2222-4333-8444-555555555555@portal.sever-clinic.ru");
		assert.equal(res1.icsContent.includes("@dente.ru"), false);
		assert.equal(res1.icsContent.includes("2026-09-01"), false);
		assert.equal(/DENTE/i.test(res1.icsContent), false);
		assert.equal(res1.fileName.includes("DENTE"), false);
		assert.ok(res1.icsContent.includes("\r\n"));
		assert.equal(/(?<!\r)\n/.test(res1.icsContent), false, "Must use strict CRLF line endings");

		// Vladivostok 2027-01-01 00:30 (+10) -> 2026-12-31 14:30 UTC
		assert.equal(extractIcsProp(res1.icsContent, "DTSTART"), "20261231T143000Z");
		assert.equal(extractIcsProp(res1.icsContent, "DTEND"), "20261231T153000Z");
		// Moscow 2027-01-01 00:30 (+3) -> 2026-12-31 21:30 UTC
		assert.equal(extractIcsProp(resMsk.icsContent, "DTSTART"), "20261231T213000Z");
		assert.notEqual(
			extractIcsProp(res1.icsContent, "DTSTART"),
			extractIcsProp(resMsk.icsContent, "DTSTART"),
		);

		const summary = extractIcsProp(res1.icsContent, "SUMMARY");
		const location = extractIcsProp(res1.icsContent, "LOCATION");
		const description = extractIcsProp(res1.icsContent, "DESCRIPTION");
		assert.ok(summary.includes("Приём у стоматолога: Осмотр\\, терапия\\; контроль"));
		assert.ok(location.includes("ул. Светланская\\, 10\\; вход Б"));
		assert.ok(description.includes("\\n"));

		// Invalid time falls back safely instead of NaN
		const badRange = resolveAppointmentInstantRange({ dateIso: "2026-10-15", timeRu: "xx:yy" }, "Europe/Moscow");
		assert.ok(badRange.startsAtIso.startsWith("2026-10-15T06:00:00"));

		// OverviewCalendarButtons renders cleanly without disabled buttons
		const overviewHtml = renderToStaticMarkup(
			React.createElement(OverviewCalendarButtons, {
				appt: sampleAppt,
				clinicTimezone: "Asia/Vladivostok",
			}),
		);
		assert.ok(overviewHtml.includes('data-testid="next-appt-apple-cal-btn"'));
		assert.equal(overviewHtml.includes('disabled=""'), false);
	});

	it("4. telephonyMessagingEngine shifts midnight UTC across Europe/Moscow vs Asia/Vladivostok and strips fake DENTE/URL defaults", () => {
		const utcMidnightBorder = "2026-12-31T20:30:00.000Z";
		const mskMsg = generateAppointmentConfirmationMessage({
			patientName: "Анна",
			doctorName: "Орлова",
			appointmentStartsAt: utcMidnightBorder,
			clinicTimezone: "Europe/Moscow",
		});
		const vvoMsg = generateAppointmentConfirmationMessage({
			patientName: "Анна",
			doctorName: "Орлова",
			appointmentStartsAt: utcMidnightBorder,
			clinicTimezone: "Asia/Vladivostok",
		});

		// 20:30 UTC -> 31 дек 23:30 in Moscow (+3), 1 янв 06:30 in Vladivostok (+10)
		assert.ok(mskMsg.includes("31 декабря"), `Moscow expected 31 декабря, got: ${mskMsg}`);
		assert.ok(mskMsg.includes("23:30"), `Moscow expected 23:30, got: ${mskMsg}`);
		assert.ok(vvoMsg.includes("1 января"), `Vladivostok expected 1 января, got: ${vvoMsg}`);
		assert.ok(vvoMsg.includes("06:30"), `Vladivostok expected 06:30, got: ${vvoMsg}`);
		assert.equal(/DENTE/i.test(mskMsg), false);
		assert.equal(mskMsg.includes("  "), false);
		assert.equal(mskMsg.includes("в :"), false);

		const orthoWa = generateOrthopedicReadyMessage({
			patientName: "Соколова Елена",
			material: "Цирконий",
			channel: "whatsapp",
		});
		assert.equal(/DENTE/i.test(orthoWa), false);
		assert.equal(orthoWa.includes("dente.ru"), false);
		assert.equal(orthoWa.includes("онлайн:"), false);
		assert.equal(orthoWa.includes("стоматология "), false);

		const orthoSms = generateOrthopedicReadyMessage({
			patientName: "Соколова Елена",
			material: "Цирконий",
			channel: "sms",
		});
		assert.equal(/DENTE/i.test(orthoSms), false);
		assert.ok(orthoSms.includes("Ждём вас на примерку и фиксацию."));
	});

	it("5. BookingCalendarExport omits hardcoded DENTE branding and empty address map link", () => {
		const emptyAddrHtml = renderToStaticMarkup(
			React.createElement(BookingCalendarExport, {
				doctorFullName: "Орлова Анна",
				patientDisplayName: "Иван",
				reference: "B-100",
				branchName: "Северный Берег",
				branchAddress: "",
				dateStr: "2026-12-30",
				timeStr: "10:00",
				startsAt: "2026-12-30T07:00:00.000Z",
				endsAt: "2026-12-30T07:30:00.000Z",
			}),
		);
		assert.equal(/DENTE/.test(emptyAddrHtml), false);
		assert.equal(/calendar\.google\.com.*dente/i.test(emptyAddrHtml), false);
		assert.equal(/calendar\.yandex\.ru.*dente/i.test(emptyAddrHtml), false);
		assert.equal(emptyAddrHtml.includes("yandex.ru/maps"), false, "Empty address must omit Maps link");
		assert.ok(emptyAddrHtml.includes(encodeURIComponent("Северный Берег").replace(/%20/g, "+")));

		const withAddrRuHtml = renderToStaticMarkup(
			React.createElement(BookingCalendarExport, {
				doctorFullName: "Орлова Анна",
				patientDisplayName: "Иван",
				reference: "B-101",
				branchName: "Северный Берег",
				branchAddress: "ул. Мира, 10",
				countryCode: "RU",
				dateStr: "2026-12-30",
				timeStr: "10:00",
				startsAt: "2026-12-30T07:00:00.000Z",
				endsAt: "2026-12-30T07:30:00.000Z",
			}),
		);
		assert.equal(/DENTE/.test(withAddrRuHtml), false);
		assert.equal(/calendar\.google\.com.*dente/i.test(withAddrRuHtml), false);
		assert.equal(/calendar\.yandex\.ru.*dente/i.test(withAddrRuHtml), false);
		assert.ok(withAddrRuHtml.includes("yandex.ru/maps"));

		const nonRuNoBaseHtml = renderToStaticMarkup(
			React.createElement(BookingCalendarExport, {
				doctorFullName: "Орлова Анна",
				patientDisplayName: "Иван",
				reference: "B-102",
				branchName: "Almaty Smile",
				branchAddress: "Абай 10",
				countryCode: "KZ",
				dateStr: "2026-12-30",
				timeStr: "10:00",
				startsAt: "2026-12-30T07:00:00.000Z",
				endsAt: "2026-12-30T07:30:00.000Z",
			}),
		);
		assert.equal(nonRuNoBaseHtml.includes("yandex.ru/maps"), false, "Non-RU clinic without mapsUrlBase must hide Yandex Maps");

		const customBaseHtml = renderToStaticMarkup(
			React.createElement(BookingCalendarExport, {
				doctorFullName: "Орлова Анна",
				patientDisplayName: "Иван",
				reference: "B-103",
				branchName: "Almaty Smile",
				branchAddress: "Абай 10",
				countryCode: "KZ",
				mapsUrlBase: "https://maps.example.org/?q=",
				dateStr: "2026-12-30",
				timeStr: "10:00",
				startsAt: "2026-12-30T07:00:00.000Z",
				endsAt: "2026-12-30T07:30:00.000Z",
			}),
		);
		assert.equal(customBaseHtml.includes("yandex.ru/maps"), false);
		assert.ok(customBaseHtml.includes("https://maps.example.org/?q="));
		assert.ok(customBaseHtml.includes("Открыть маршрут на карте"));
	});
});
