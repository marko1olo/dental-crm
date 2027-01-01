/**
 * batch60TelephonyUpcomingTzAndWhatsapp.test.ts
 *
 * Regression, edge-case & mutation-proof tests for Batch 60:
 * 1. resolvePatientUpcomingAppointment uses real IANA clinicTimezone and UTC instant comparison
 *    across midnight / year-end / DST / mixed ISO offsets / YYYY-MM-DD todayIso anchors.
 * 2. buildTelephonyCallerCard forwards clinicTimezone into resolvePatientUpcomingAppointment.
 * 3. getWhatsappTemplateText("reminder") never fabricates current minute when startsAt is missing
 *    or invalid, omits "стоматологической клинике" fallback, and forwards clinicTimezone.
 * 4. getWhatsappTemplateText("confirmation") never emits "undefined в undefined".
 * 5. usePatientWhatsappSend forwards dashboard.clinicSettings.profile.timezone end-to-end.
 * 6. TelephonyAudioStreamManager unrefs BroadcastChannel so Node test processes exit cleanly.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { resolvePatientUpcomingAppointment } from "@dental/shared";
import { buildQuickTemplates } from "../components/chat/whatsAppChatTemplates";
import { usePatientWhatsappSend } from "../components/patients/whatsapp/usePatientWhatsappSend";
import { getWhatsappTemplateText } from "../components/patients/whatsapp/whatsappTemplates";
import { AppLogicProvider, type AppLogicContextType } from "../contexts/AppLogicContext";
import {
	clearAllRingingTimers,
	getActiveRingingTimerCount,
} from "../store/telephonyModules/callActions/callLineManagement";
import { buildTelephonyCallerCard } from "../store/telephonyModules/telephonyCallSessionEngine";
import { TelephonyAudioStreamManager } from "../store/telephonyModules/telephonyAudioStreamManager";
import { initialLine1, initialLine2 } from "../store/telephonyModules/telephonyStoreTypes";
import { useTelephonyStore } from "../store/telephonyStore";

const staff = [{ id: "doc-1", fullName: "Орлова Анна", specialties: ["therapist"] }];

describe("Batch 60: Telephony Upcoming TZ, WhatsApp Templates & BroadcastChannel unref", () => {
	it("1. resolvePatientUpcomingAppointment separates Europe/Moscow, Europe/Samara and Asia/Vladivostok across New Year midnight", () => {
		const nowIso = "2026-12-31T20:30:00.000Z";
		const appointments = [
			{
				id: "appt-ny",
				patientId: "pat-1",
				doctorUserId: "doc-1",
				startsAt: "2026-12-31T21:30:00.000Z",
				endsAt: "2026-12-31T22:00:00.000Z",
				status: "planned",
				reason: "Контрольный осмотр",
			},
		];

		// Moscow (+3): now=31 Dec 23:30, appt=1 Jan 00:30 -> tomorrow
		const msk = resolvePatientUpcomingAppointment("pat-1", appointments, staff, nowIso, "Europe/Moscow");
		assert.ok(msk);
		assert.equal(msk.isToday, false);
		assert.equal(msk.isTomorrow, true);
		assert.equal(msk.formattedTime, "00:30");
		assert.ok(msk.formattedDate.includes("1 января"), `Expected 1 января, got ${msk.formattedDate}`);

		// Samara (+4): now=1 Jan 00:30, appt=1 Jan 01:30 -> today
		const sam = resolvePatientUpcomingAppointment("pat-1", appointments, staff, nowIso, "Europe/Samara");
		assert.ok(sam);
		assert.equal(sam.isToday, true);
		assert.equal(sam.isTomorrow, false);
		assert.equal(sam.formattedTime, "01:30");
		assert.ok(sam.formattedDate.includes("1 января"), `Expected 1 января, got ${sam.formattedDate}`);

		// Vladivostok (+10): now=1 Jan 06:30, appt=1 Jan 07:30 -> today
		const vvo = resolvePatientUpcomingAppointment("pat-1", appointments, staff, nowIso, "Asia/Vladivostok");
		assert.ok(vvo);
		assert.equal(vvo.isToday, true);
		assert.equal(vvo.isTomorrow, false);
		assert.equal(vvo.formattedTime, "07:30");
		assert.ok(vvo.formattedDate.includes("1 января"), `Expected 1 января, got ${vvo.formattedDate}`);

		// Invalid timezone falls back to DEFAULT_CLINIC_TIMEZONE (Europe/Moscow)
		const fallback = resolvePatientUpcomingAppointment("pat-1", appointments, staff, nowIso, "Invalid/Zone");
		assert.ok(fallback);
		assert.equal(fallback.isTomorrow, true);
		assert.equal(fallback.formattedTime, "00:30");
	});

	it("2. resolvePatientUpcomingAppointment handles DST spring-forward calendar days accurately", () => {
		// America/New_York spring-forward on 2026-03-08 (23-hour day)
		const nowIso = "2026-03-07T23:00:00-05:00"; // 2026-03-08T04:00:00Z
		const appointments = [
			{
				id: "appt-dst",
				patientId: "pat-dst",
				doctorUserId: "doc-1",
				startsAt: "2026-03-08T00:30:00-05:00", // 2026-03-08T05:30:00Z
				endsAt: "2026-03-08T01:00:00-05:00",
				status: "confirmed",
			},
		];
		const res = resolvePatientUpcomingAppointment("pat-dst", appointments, staff, nowIso, "America/New_York");
		assert.ok(res);
		assert.equal(res.isToday, false);
		assert.equal(res.isTomorrow, true);
		assert.equal(res.formattedTime, "00:30");
		assert.equal(res.status, "confirmed");
	});

	it("3. resolvePatientUpcomingAppointment compares true UTC instants for mixed offsets (+03:00 / +04:00 / +10:00 vs Z)", () => {
		// Lexicographic trap: "2026-12-30T23:30:00+03:00" > "2026-12-30T21:00:00Z", yet 20:30Z < 21:00Z!
		const appointments = [
			{
				id: "appt-past-offset",
				patientId: "pat-1",
				startsAt: "2026-12-30T23:30:00+03:00", // 20:30Z (past)
				status: "planned",
			},
			{
				id: "appt-future-late",
				patientId: "pat-1",
				startsAt: "2026-12-31T01:00:00+03:00", // 22:00Z (later)
				status: "planned",
			},
			{
				id: "appt-future-early",
				patientId: "pat-1",
				startsAt: "2026-12-31T07:30:00+10:00", // 21:30Z (earlier!)
				status: "confirmed",
			},
		];
		const res = resolvePatientUpcomingAppointment("pat-1", appointments, staff, "2026-12-30T21:00:00Z", "Europe/Moscow");
		assert.ok(res);
		assert.equal(res.appointmentId, "appt-future-early");
		assert.equal(res.formattedTime, "00:30");

		// Vladivostok +10 lexicographic trap: 23:30+10 = 13:30Z < 14:00Z -> null
		const vvoPast = resolvePatientUpcomingAppointment(
			"pat-1",
			[{ id: "appt-vvo-past", patientId: "pat-1", startsAt: "2026-12-30T23:30:00+10:00", status: "planned" }],
			staff,
			"2026-12-30T14:00:00Z",
			"Asia/Vladivostok",
		);
		assert.equal(vvoPast, null);

		// Exact boundary equality (21:00Z == 00:00+03:00) stays included
		const exact = resolvePatientUpcomingAppointment(
			"pat-1",
			[{ id: "appt-exact", patientId: "pat-1", startsAt: "2026-12-31T00:00:00+03:00", status: "planned" }],
			staff,
			"2026-12-30T21:00:00Z",
			"Europe/Moscow",
		);
		assert.ok(exact);
		assert.equal(exact.appointmentId, "appt-exact");

		// Invalid dates do not throw or leak into result
		const invalidOnly = resolvePatientUpcomingAppointment(
			"pat-1",
			[
				{ id: "bad-ymd", patientId: "pat-1", startsAt: "2026-02-31", status: "planned" },
				{ id: "bad-str", patientId: "pat-1", startsAt: "not-a-date", status: "planned" },
				{ id: "done", patientId: "pat-1", startsAt: "2027-01-01T10:00:00Z", status: "completed" },
				{ id: "cancelled", patientId: "pat-1", startsAt: "2027-01-01T10:00:00Z", status: "cancelled" },
				{ id: "other", patientId: "pat-2", startsAt: "2027-01-01T10:00:00Z", status: "planned" },
			],
			staff,
			"2026-12-30T21:00:00Z",
			"Europe/Moscow",
		);
		assert.equal(invalidOnly, null);
	});

	it("4. resolvePatientUpcomingAppointment anchors YYYY-MM-DD todayIso in clinicTimezone (not UTC midnight)", () => {
		// In Asia/Vladivostok (+10), "2026-12-30" starts at 2026-12-29T14:00:00Z.
		// 2026-12-29T23:00:00Z = 2026-12-30 09:00 VLAT -> MUST be included as today!
		const vvoMorning = resolvePatientUpcomingAppointment(
			"pat-1",
			[{ id: "appt-vvo-9am", patientId: "pat-1", startsAt: "2026-12-29T23:00:00Z", status: "planned" }],
			staff,
			"2026-12-30",
			"Asia/Vladivostok",
		);
		assert.ok(vvoMorning);
		assert.equal(vvoMorning.isToday, true);
		assert.equal(vvoMorning.formattedTime, "09:00");

		// In America/New_York (-5), "2026-12-30" starts at 2026-12-30T05:00:00Z.
		// 2026-12-30T03:00:00Z = 2026-12-29 22:00 EST -> MUST be excluded!
		const nyYesterday = resolvePatientUpcomingAppointment(
			"pat-1",
			[
				{ id: "appt-ny-prev", patientId: "pat-1", startsAt: "2026-12-30T03:00:00Z", status: "planned" },
				{ id: "appt-ny-today", patientId: "pat-1", startsAt: "2026-12-30T15:00:00Z", status: "planned" },
			],
			staff,
			"2026-12-30",
			"America/New_York",
		);
		assert.ok(nyYesterday);
		assert.equal(nyYesterday.appointmentId, "appt-ny-today");
		assert.equal(nyYesterday.isToday, true);
		assert.equal(nyYesterday.formattedTime, "10:00");

		// Invalid calendar YYYY-MM-DD nowIso does not throw
		const safeNow = resolvePatientUpcomingAppointment(
			"pat-1",
			[{ id: "appt-far", patientId: "pat-1", startsAt: "2099-01-01T10:00:00Z", status: "planned" }],
			staff,
			"2026-02-31",
			"Europe/Moscow",
		);
		assert.ok(safeNow);
		assert.equal(safeNow.appointmentId, "appt-far");
	});

	it("5. buildTelephonyCallerCard forwards clinicTimezone into upcomingAppointment", () => {
		const card = buildTelephonyCallerCard({
			phone: "+79991112233",
			patient: {
				id: "pat-1",
				organizationId: "org-1",
				fullName: "Иванова Мария",
				phone: "+79991112233",
				balanceRub: 0,
				createdAt: "2026-01-01T00:00:00Z",
				updatedAt: "2026-01-01T00:00:00Z",
			} as Parameters<typeof buildTelephonyCallerCard>[0]["patient"],
			appointments: [
				{
					id: "appt-ny",
					organizationId: "org-1",
					patientId: "pat-1",
					doctorUserId: "doc-1",
					startsAt: "2026-12-31T21:30:00.000Z",
					endsAt: "2026-12-31T22:00:00.000Z",
					status: "planned",
				} as NonNullable<Parameters<typeof buildTelephonyCallerCard>[0]["appointments"]>[number],
			],
			staff: staff as NonNullable<Parameters<typeof buildTelephonyCallerCard>[0]["staff"]>,
			nowIso: "2026-12-31T20:30:00.000Z",
			clinicTimezone: "Asia/Vladivostok",
		});
		assert.ok(card.upcomingAppointment);
		assert.equal(card.upcomingAppointment.isToday, true);
		assert.equal(card.upcomingAppointment.formattedTime, "07:30");
	});

	it("6. whatsappTemplates: reminder avoids fake current minute, drops hardcoded clinic fallback, forwards clinicTimezone, and confirmation avoids undefined", () => {
		// Missing/blank/invalid startsAt must NOT invent current HH:mm
		for (const badStartsAt of [undefined, "", "   ", "not-a-date"]) {
			const msg = getWhatsappTemplateText("reminder", {
				nameHint: "Ольга",
				clinicName: "Северный Берег",
				clinicTimezone: "Asia/Vladivostok",
				upcomingAppointment: {
					doctorName: "Орлова",
					startsAt: badStartsAt,
				},
			});
			assert.equal(/\d{2}:\d{2}/.test(msg), false, `Must not fabricate time for startsAt=${JSON.stringify(badStartsAt)}: ${msg}`);
			assert.ok(msg.includes("Северный Берег"));
			assert.equal(msg.includes("undefined"), false);
		}

		// Valid startsAt shifts across Moscow vs Vladivostok and omits "стоматологической клинике"
		const startsAt = "2026-12-31T20:30:00.000Z";
		const mskRem = getWhatsappTemplateText("reminder", {
			nameHint: "",
			clinicName: "   ",
			clinicTimezone: "Europe/Moscow",
			upcomingAppointment: { doctorName: "Орлова", startsAt },
		});
		const vvoRem = getWhatsappTemplateText("reminder", {
			nameHint: "Анна",
			clinicName: "",
			clinicTimezone: "Asia/Vladivostok",
			upcomingAppointment: { doctorName: "Орлова", startsAt },
		});
		assert.ok(mskRem.startsWith("Здравствуйте! Напоминаем"));
		assert.ok(mskRem.includes("31 декабря"), mskRem);
		assert.ok(mskRem.includes("23:30"), mskRem);
		assert.equal(mskRem.includes("стоматологической клинике"), false, mskRem);
		assert.equal(/\s{2,}/.test(mskRem), false, mskRem);

		assert.ok(vvoRem.startsWith("Здравствуйте, Анна! Напоминаем"));
		assert.ok(vvoRem.includes("1 января"), vvoRem);
		assert.ok(vvoRem.includes("06:30"), vvoRem);
		assert.equal(vvoRem.includes("стоматологической клинике"), false, vvoRem);

		// confirmation with missing formattedDate/formattedTime never prints "undefined"
		const confNoDate = getWhatsappTemplateText("confirmation", {
			nameHint: "Анна",
			clinicName: "Северный Берег",
			upcomingAppointment: { doctorName: "Орлова" },
		});
		assert.equal(confNoDate.includes("undefined"), false, confNoDate);
		assert.ok(confNoDate.includes("Подтверждаем вашу запись"));
	});

	it("7. usePatientWhatsappSend forwards dashboard clinicTimezone into upcomingAppointment", () => {
		const holder: { api: ReturnType<typeof usePatientWhatsappSend> | null } = { api: null };
		function Harness() {
			holder.api = usePatientWhatsappSend({
				patientId: "pat-1",
				patientPhone: "+79991112233",
				patientName: "Анна",
			});
			return null;
		}
		const dashboard: Partial<NonNullable<AppLogicContextType["dashboard"]>> = {
			todayIso: "2026-12-31",
			appointments: [
				{
					id: "appt-vvo",
					patientId: "pat-1",
					doctorUserId: "doc-1",
					startsAt: "2026-12-31T21:30:00.000Z",
					endsAt: "2026-12-31T22:00:00.000Z",
					status: "planned",
				},
			] as NonNullable<AppLogicContextType["dashboard"]>["appointments"],
			clinicSettings: {
				profile: {
					clinicName: "Амур Дент",
					timezone: "Asia/Vladivostok",
				},
				staff,
			} as NonNullable<AppLogicContextType["dashboard"]>["clinicSettings"],
		};

		renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{ value: { dashboard: dashboard as AppLogicContextType["dashboard"] } },
				React.createElement(Harness),
			),
		);
		assert.ok(holder.api?.upcomingAppointment);
		assert.equal(holder.api.upcomingAppointment.formattedTime, "07:30");
		assert.equal(holder.api.upcomingAppointment.isTomorrow, true);
	});

	it("8. TelephonyAudioStreamManager keeps BroadcastChannel unref'd in Node", () => {
		const mgr = new TelephonyAudioStreamManager();
		assert.equal(mgr.isLockedByOtherTab(), false);
		// Intentionally NOT calling mgr.dispose() to prove unref prevents Node hang;
		// the test runner itself verifies clean exit without --test-force-exit.
	});

	it("9. resolvePatientUpcomingAppointment parses offsetless local datetimes in clinicTimezone across 23:45 / 00:15 year boundary", () => {
		// Compare against explicit UTC instants — never host OS timezone!
		const mskLocalBefore = resolvePatientUpcomingAppointment(
			"pat-1",
			[{ id: "ny-msk-1", patientId: "pat-1", startsAt: "2027-01-01T00:15:00", status: "planned" }],
			staff,
			"2026-12-31T20:45:00.000Z", // 23:45 MSK, 00:45 SAM (+4), 06:45 VVO (+10)
			"Europe/Moscow",
		);
		assert.ok(mskLocalBefore);
		assert.equal(mskLocalBefore.isToday, false);
		assert.equal(mskLocalBefore.isTomorrow, true);
		assert.equal(mskLocalBefore.formattedTime, "00:15");
		assert.ok(mskLocalBefore.formattedDate.includes("1 января"));

		// In Samara (+4), local 2027-01-01 00:15 is 2026-12-31T20:15Z < 20:45Z -> already past!
		const samLocalPast = resolvePatientUpcomingAppointment(
			"pat-1",
			[{ id: "ny-sam-past", patientId: "pat-1", startsAt: "2027-01-01T00:15", status: "planned" }],
			staff,
			"2026-12-31T20:45:00.000Z",
			"Europe/Samara",
		);
		assert.equal(samLocalPast, null);

		// In Vladivostok (+10), local "2026-12-31 23:45" is 2026-12-31T13:45Z; anchored against local "2026-12-31T23:30" -> today
		const vvoLocal = resolvePatientUpcomingAppointment(
			"pat-1",
			[{ id: "ny-vvo-1", patientId: "pat-1", startsAt: "2026-12-31 23:45", status: "planned" }],
			staff,
			"2026-12-31T23:30:00",
			"Asia/Vladivostok",
		);
		assert.ok(vvoLocal);
		assert.equal(vvoLocal.isToday, true);
		assert.equal(vvoLocal.formattedTime, "23:45");

		// Empty/whitespace/undefined/invalid timezones (incl. "Mars/Olympus") fall back to Europe/Moscow without throwing
		for (const badTz of ["", "   ", "Mars/Olympus", "Invalid/Zone", undefined]) {
			const safe = resolvePatientUpcomingAppointment(
				"pat-1",
				[{ id: "tz-fb", patientId: "pat-1", startsAt: "2026-12-31T21:15:00Z", status: "planned" }],
				staff,
				"2026-12-31T20:45:00Z",
				badTz,
			);
			assert.ok(safe);
			assert.equal(safe.isTomorrow, true);
			assert.equal(safe.formattedTime, "00:15");
		}
		// PG timestamp without time zone (6 fractional digits) parses in clinicTimezone, not host UTC/local
		const pgMicro = resolvePatientUpcomingAppointment(
			"pat-1",
			[{ id: "pg-micro", patientId: "pat-1", startsAt: "2027-01-01 00:15:00.123456", status: "planned" }],
			staff,
			"2026-12-31T20:45:00.000Z",
			"Europe/Moscow",
		);
		assert.ok(pgMicro);
		assert.equal(pgMicro.isTomorrow, true);
		assert.equal(pgMicro.formattedTime, "00:15");
		const pgMicroSamPast = resolvePatientUpcomingAppointment(
			"pat-1",
			[{ id: "pg-micro-sam", patientId: "pat-1", startsAt: "2027-01-01 00:15:00.123456", status: "planned" }],
			staff,
			"2026-12-31T20:45:00.000Z",
			"Europe/Samara",
		);
		assert.equal(pgMicroSamPast, null);

		// Leap-year (2024-02-28 -> 2024-02-29) vs non-leap-year (2026-02-28 -> 2026-03-01, rejecting 2026-02-29)
		const leapNext = resolvePatientUpcomingAppointment(
			"pat-1",
			[{ id: "leap-29", patientId: "pat-1", startsAt: "2024-02-29T09:00:00", status: "planned" }],
			staff,
			"2024-02-28T23:45:00",
			"Asia/Vladivostok",
		);
		assert.ok(leapNext);
		assert.equal(leapNext.isToday, false);
		assert.equal(leapNext.isTomorrow, true);
		assert.equal(leapNext.formattedTime, "09:00");
		assert.ok(leapNext.formattedDate.includes("29 февраля"), leapNext.formattedDate);

		const nonLeapNext = resolvePatientUpcomingAppointment(
			"pat-1",
			[
				{ id: "bad-29", patientId: "pat-1", startsAt: "2026-02-29T09:00:00", status: "planned" },
				{ id: "mar-1", patientId: "pat-1", startsAt: "2026-03-01T09:00:00", status: "planned" },
			],
			staff,
			"2026-02-28T23:45:00",
			"Europe/Samara",
		);
		assert.ok(nonLeapNext);
		assert.equal(nonLeapNext.appointmentId, "mar-1");
		assert.equal(nonLeapNext.isTomorrow, true);
		assert.ok(nonLeapNext.formattedDate.includes("1 марта"), nonLeapNext.formattedDate);
		// Invalid offsetless local hour/calendar date is rejected cleanly
		const invalidLocal = resolvePatientUpcomingAppointment(
			"pat-1",
			[
				{ id: "bad-h", patientId: "pat-1", startsAt: "2026-12-31T25:00:00", status: "planned" },
				{ id: "bad-d", patientId: "pat-1", startsAt: "2026-02-30T10:00:00", status: "planned" },
			],
			staff,
			"2026-12-30T00:00:00Z",
			"Asia/Vladivostok",
		);
		assert.equal(invalidLocal, null);
	});

	it("10. ringing timers clear on double-start, line overwrite, quick hangup, outcome, blind transfer and clearHistory", async (t) => {
		const savedWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
		const savedFetch = globalThis.fetch;
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: { dispatchEvent: () => true },
		});
		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ success: true, data: { calls: [] } }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			})) as typeof fetch;
		t.mock.timers.enable({ apis: ["setTimeout"] });

		try {
			clearAllRingingTimers();
			useTelephonyStore.setState({
				activeCall: null,
				activeLineId: 1,
				line1: initialLine1,
				line2: initialLine2,
				callHistory: [],
			});

			const store = useTelephonyStore.getState();

			// Line 1 (call-1) + Line 2 (call-2, becomes activeLineId=2), then call-3 overwrites Line 1 (call-1 cleared)
			store.triggerIncomingCall({ callId: "call-1", phone: "+79991110001", patientName: "А" });
			store.triggerIncomingCall({ callId: "call-2", phone: "+79991110002", patientName: "Б" });
			assert.equal(getActiveRingingTimerCount(), 2);

			store.triggerIncomingCall({ callId: "call-3", phone: "+79991110003", patientName: "В" });
			assert.equal(getActiveRingingTimerCount(), 2, "Overwritten line timer must be cleared");
			assert.equal(useTelephonyStore.getState().activeCall?.callId, "call-3");

			// Quick hangup (endCall) clears line 1 (call-3) timer; advancing 95s must NOT turn call-3 or call-1 into missed
			store.endCall();
			assert.equal(getActiveRingingTimerCount(), 1);
			const call3AfterEnd = useTelephonyStore.getState().callHistory.find((c) => c.callId === "call-3");
			assert.equal(call3AfterEnd?.status, "ended");

			// Switch to line 2 (call-2) and record outcome -> clears call-2 timer AND resets line2 to idle
			store.switchLine(2);
			assert.equal(useTelephonyStore.getState().activeCall?.callId, "call-2");
			store.recordCallOutcome("callback_15m", "Перезвонить");
			assert.equal(getActiveRingingTimerCount(), 0);
			assert.equal(useTelephonyStore.getState().line2.state, "idle");

			// Advance past 90s auto-drop window: ended call-3 stays "ended", replaced call-1 never flips to "missed"
			t.mock.timers.tick(95_000);
			const call3Later = useTelephonyStore.getState().callHistory.find((c) => c.callId === "call-3");
			const call1Later = useTelephonyStore.getState().callHistory.find((c) => c.callId === "call-1");
			assert.equal(call3Later?.status, "ended");
			assert.notEqual(call3Later?.actionTaken, "missed");
			assert.notEqual(call1Later?.status, "missed");
			assert.equal(useTelephonyStore.getState().line1.state, "idle");
			assert.equal(useTelephonyStore.getState().line2.state, "idle");

			// Blind transfer clears timer
			store.triggerIncomingCall({ callId: "call-4", phone: "+79991110004", patientName: "Г" });
			assert.equal(getActiveRingingTimerCount(), 1);
			store.startCallTransfer("102", "blind");
			assert.equal(getActiveRingingTimerCount(), 0);

			// clearHistory clears any remaining timers
			store.triggerIncomingCall({ callId: "call-5", phone: "+79991110005", patientName: "Д" });
			assert.equal(getActiveRingingTimerCount(), 1);
			store.clearHistory();
			assert.equal(getActiveRingingTimerCount(), 0);
		} finally {
			t.mock.timers.reset();
			clearAllRingingTimers();
			globalThis.fetch = savedFetch;
			if (savedWindow) Object.defineProperty(globalThis, "window", savedWindow);
			else Reflect.deleteProperty(globalThis, "window");
		}
	});

	it("11. TelephonyAudioStreamManager stops late getUserMedia tracks after dispose() and ignores stale rejection on double start", async () => {
		const savedMediaDesc = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
		let stoppedCount = 0;
		let callCount = 0;
		const resolvers: Array<(s: MediaStream) => void> = [];
		const rejectors: Array<(err: Error) => void> = [];

		Object.defineProperty(navigator, "mediaDevices", {
			configurable: true,
			writable: true,
			value: {
				getUserMedia: () =>
					new Promise<MediaStream>((resolve, reject) => {
						callCount += 1;
						resolvers.push(resolve);
						rejectors.push(reject);
					}),
			},
		});

		const mgr = new TelephonyAudioStreamManager();
		try {
			const acquirePromise = mgr.acquireLocalAudioStream();
			// Dispose while getUserMedia is still pending
			mgr.dispose();

			const fakeTrack = {
				id: "trk-late",
				enabled: true,
				muted: false,
				readyState: "live",
				label: "Mic",
				stop: () => {
					stoppedCount += 1;
				},
			};
			const fakeStream = {
				getTracks: () => [fakeTrack],
				getAudioTracks: () => [fakeTrack],
			} as MediaStream;
			resolvers[0]?.(fakeStream);

			const acquired = await acquirePromise;
			assert.equal(acquired, null);
			assert.equal(stoppedCount, 1, "Late stream track must be stopped immediately after dispose");
			assert.deepEqual(mgr.getLocalTrackStates(), []);

			// Double start: second acquire wins; first stale rejection MUST NOT clear error state or overwrite second stream
			const p1 = mgr.acquireLocalAudioStream();
			const p2 = mgr.acquireLocalAudioStream();
			assert.equal(callCount, 3);
			const activeTrack = {
				id: "trk-active",
				enabled: true,
				muted: false,
				readyState: "live",
				label: "Mic 2",
				stop: () => {
					stoppedCount += 1;
				},
			};
			const activeStream = {
				getTracks: () => [activeTrack],
				getAudioTracks: () => [activeTrack],
			} as MediaStream;
			resolvers[2]?.(activeStream);
			const activeResult = await p2;
			assert.equal(activeResult, activeStream);

			rejectors[1]?.(new Error("Stale permission failure"));
			const staleResult = await p1;
			assert.equal(staleResult, null);
			assert.equal(mgr.getMicrophoneError(), null, "Stale rejection must not overwrite active session error");
			assert.equal(mgr.getLocalTrackStates()[0]?.trackId, "trk-active");

			mgr.dispose();
			assert.equal(stoppedCount, 2, "Active track must be stopped on dispose");
		} finally {
			mgr.dispose();
			if (savedMediaDesc) Object.defineProperty(navigator, "mediaDevices", savedMediaDesc);
			else Reflect.deleteProperty(navigator, "mediaDevices");
		}
	});

	it("12. buildQuickTemplates enforces honest Day 1 (no fake SBP URL, no 'нашу клинику' collision, no Air Flow/Команда клиники) and forwards clinicTimezone", () => {
		const day1Templates = buildQuickTemplates({
			clinicName: "",
			clinicAddress: "",
			clinicTimezone: "Asia/Vladivostok",
			effectiveName: "Ольга",
			upcomingAppointment: {
				formattedDate: "1 января",
				formattedTime: "06:30",
				startsAt: "2026-12-31T20:30:00.000Z",
				doctorName: "Орлова",
			},
			financialSummary: { formattedDebt: "3 500 ₽" },
		});

		for (const tmpl of day1Templates) {
			const txt = tmpl.buildText();
			assert.equal(txt.includes("dente-sbp-pay"), false, `${tmpl.id} must not leak fake SBP URL`);
			assert.equal(/DENTE/i.test(txt), false, `${tmpl.id} must not leak DENTE brand`);
			assert.equal(txt.includes("стоматологию нашу клинику"), false, `${tmpl.id} broken Russian`);
			assert.equal(txt.includes("Air Flow"), false, `${tmpl.id} must not mention Air Flow`);
			assert.equal(txt.includes("Команда клиники"), false, `${tmpl.id} must not say Команда клиники`);
			assert.equal(/в клинике\s+\./.test(txt), false, `${tmpl.id} trailing space`);
			assert.equal(/[ \t]{2,}/.test(txt), false, `${tmpl.id} double space`);
			if (tmpl.id === "address_parking") {
				assert.equal(txt.includes("yandex.ru/maps"), false, "Empty address must omit Maps link");
			}
			if (tmpl.id === "appt_confirm") {
				assert.ok(txt.includes("1 января"), `Vladivostok confirm expected 1 января, got: ${txt}`);
				assert.ok(txt.includes("06:30"), `Vladivostok confirm expected 06:30, got: ${txt}`);
			}
		}

		// Without debt and without SBP link, sbp_payment must still omit fake URL
		const noDebtNoSbp = buildQuickTemplates({
			clinicName: "",
			clinicAddress: "",
			effectiveName: "Ольга",
			upcomingAppointment: null,
			financialSummary: { formattedDebt: "0 ₽" },
		});
		const noDebtSbpText = noDebtNoSbp.find((t) => t.id === "sbp_payment")?.buildText() ?? "";
		assert.equal(noDebtSbpText.includes("dente-sbp-pay"), false);
		assert.ok(noDebtSbpText.includes("запросите ссылку"));

		// With explicit SBP link and mapsUrlBase, sbp_payment and address_parking include them honestly
		const withSbp = buildQuickTemplates({
			clinicName: "Северный Берег",
			clinicAddress: "ул. Мира, 5",
			effectiveName: "Ольга",
			upcomingAppointment: null,
			financialSummary: { formattedDebt: "3 500 ₽" },
			sbpPaymentLink: "https://qr.nspk.ru/real-order-42",
			mapsUrlBase: "https://maps.example.org/?q=",
		});
		const sbpText = withSbp.find((t) => t.id === "sbp_payment")?.buildText() ?? "";
		assert.ok(sbpText.includes("https://qr.nspk.ru/real-order-42"));
		const addrText = withSbp.find((t) => t.id === "address_parking")?.buildText() ?? "";
		assert.ok(addrText.includes("https://maps.example.org/?q="));
		assert.equal(addrText.includes("yandex.ru/maps"), false, "Must not force Yandex Maps");
	});
});
