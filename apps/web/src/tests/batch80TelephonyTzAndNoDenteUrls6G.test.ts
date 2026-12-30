/**
 * batch80TelephonyTzAndNoDenteUrls6G.test.ts
 *
 * Regression, edge-case & mutation-proof tests for Batch 80:
 * 1. resolvePatientLastVisit: 3 IANA timezones (Europe/Moscow, Europe/Samara, Asia/Vladivostok),
 *    New Year midnight, mixed ISO offsets, offsetless PG microseconds, leap vs non-leap Feb 29
 *    (both offsetless and Z), invalid/empty TZ fallback, cancelled/no_show exclusion, YYYY-MM-DD anchor.
 * 2. resolvePatientNextVisit: same 3-TZ / DST / offset / leap / PG-microsecond / legacy-field suite.
 * 3. messagingFormatters.generateAppointmentConfirmationMessage: 3-TZ split, zero "клинике DENTE",
 *    empty patientName, invalid startsAt, urgent/reminder/confirmation templates.
 * 4. buildTelephonyCallerCard & useResolvedClinicalSummaries forward clinicTimezone to all resolvers.
 * 5. generateAppointmentWhatsAppMessage & generateAppointmentSmsMessage across all 7 locales
 *    (ru-RU, en-US, kk-KZ, uz-Latn-UZ, de-DE, es-ES, ar-AE): zero "DENTE", no double "клиника",
 *    safe invalid-TZ fallback.
 * 6. patientCareInstructionsEngine.generateCareMemo & useCabinetCalculatedViews:
 *    zero hardcoded https://dente.ru/m/ or /memo/ or "Стоматологическая клиника ДЕНТЕ",
 *    rejects javascript:/data: portalBaseUrl, honors explicit https origin, handles long Cyrillic QR.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	generateAppointmentConfirmationMessage,
	getAppointmentTimestamp,
	resolvePatientLastVisit,
	resolvePatientNextVisit,
	type Appointment,
	type ClinicLocaleCode,
	type Dashboard,
	type StaffMember,
} from "@dental/shared";
import { useCabinetCalculatedViews } from "../components/portal/patientCabinet/modal/hooks/useCabinetCalculatedViews";
import { generateCareMemo } from "../components/portal/patientCabinet/patientCareInstructionsEngine";
import type { PatientPersonalCabinetData } from "../components/portal/patientCabinet/patientCabinetEngine";
import {
	generateAppointmentSmsMessage,
	generateAppointmentWhatsAppMessage,
} from "../components/schedule/generateAppointmentWhatsAppMessage";
import { useResolvedClinicalSummaries } from "../components/telephony/incomingCallDataModules/useResolvedClinicalSummaries";
import { buildTelephonyCallerCard } from "../store/telephonyModules/telephonyCallSessionEngine";

const staff = [
	{ id: "doc-1", fullName: "Орлова Анна", specialties: ["therapist"] },
];

describe("Batch 80: Telephony TZ All Resolvers, 7-Locale De-Brand & Care Memo URLs", () => {
	it("1. resolvePatientLastVisit separates Europe/Moscow, Europe/Samara and Asia/Vladivostok, mixed offsets, PG microseconds, leap year & cancelled", () => {
		const appointments = [
			{
				id: "appt-ny",
				patientId: "pat-1",
				doctorUserId: "doc-1",
				startsAt: "2026-12-31T20:30:00.000Z", // 23:30 MSK (31 Dec), 00:30 SAM (1 Jan), 06:30 VVO (1 Jan)
				status: "completed",
				reason: "Осмотр",
			},
			{
				id: "appt-cancelled",
				patientId: "pat-1",
				doctorUserId: "doc-1",
				startsAt: "2027-01-02T10:00:00.000Z",
				status: "cancelled",
				reason: "Отменённый визит",
			},
			{
				id: "appt-noshow",
				patientId: "pat-1",
				doctorUserId: "doc-1",
				startsAt: "2027-01-02T11:00:00.000Z",
				status: "no_show",
				reason: "Неявка",
			},
		];
		const nowIso = "2027-01-03T00:00:00.000Z";

		const msk = resolvePatientLastVisit("pat-1", appointments, staff, nowIso, "Europe/Moscow");
		assert.equal(msk.isNewPatient, false);
		assert.equal(msk.appointmentReason, "Осмотр");
		assert.ok(msk.formattedLastVisit.includes("31 дек. 2026"), msk.formattedLastVisit);
		assert.ok(msk.formattedLastVisit.includes("23:30"), msk.formattedLastVisit);

		const sam = resolvePatientLastVisit("pat-1", appointments, staff, nowIso, "Europe/Samara");
		assert.ok(sam.formattedLastVisit.includes("1 янв. 2027"), sam.formattedLastVisit);
		assert.ok(sam.formattedLastVisit.includes("00:30"), sam.formattedLastVisit);

		const vvo = resolvePatientLastVisit("pat-1", appointments, staff, nowIso, "Asia/Vladivostok");
		assert.ok(vvo.formattedLastVisit.includes("1 янв. 2027"), vvo.formattedLastVisit);
		assert.ok(vvo.formattedLastVisit.includes("06:30"), vvo.formattedLastVisit);

		// Mixed ISO offsets lexicographic trap:
		// "2026-12-30T23:30:00+03:00" = 20:30Z (later!) vs "2026-12-31T02:00:00+10:00" = 16:00Z (earlier!)
		const mixed = resolvePatientLastVisit(
			"pat-1",
			[
				{ id: "m-early", patientId: "pat-1", startsAt: "2026-12-31T02:00:00+10:00", status: "planned", reason: "Раньше" },
				{ id: "m-later", patientId: "pat-1", startsAt: "2026-12-30T23:30:00+03:00", status: "planned", reason: "Позже" },
				{ id: "m-future", patientId: "pat-1", startsAt: "2026-12-31T09:00:00+10:00", status: "planned", reason: "Будущий" }, // 23:00Z > 21:00Z
			],
			staff,
			"2026-12-30T21:00:00Z",
			"Europe/Moscow",
		);
		assert.equal(mixed.appointmentReason, "Позже");

		// PG timestamp without time zone (6 fractional digits): 2027-01-01 00:15:00.123456
		// In Moscow (+3) = 2026-12-31T21:15Z > 20:45Z (future -> excluded!)
		// In Samara (+4) = 2026-12-31T20:15Z <= 20:45Z (past -> included!)
		const pgAppts = [
			{ id: "pg-1", patientId: "pat-1", startsAt: "2027-01-01 00:15:00.123456", status: "planned", reason: "Контроль" },
		];
		assert.equal(
			resolvePatientLastVisit("pat-1", pgAppts, staff, "2026-12-31T20:45:00.000Z", "Europe/Moscow").isNewPatient,
			true,
		);
		const pgSam = resolvePatientLastVisit("pat-1", pgAppts, staff, "2026-12-31T20:45:00.000Z", "Europe/Samara");
		assert.equal(pgSam.isNewPatient, false);
		assert.ok(pgSam.formattedLastVisit.includes("00:15"), pgSam.formattedLastVisit);

		// Leap vs non-leap Feb 29 (both offsetless and Z!)
		const nonLeap = resolvePatientLastVisit(
			"pat-1",
			[
				{ id: "bad-local", patientId: "pat-1", startsAt: "2026-02-29T10:00:00", status: "completed", reason: "Битая" },
				{ id: "bad-z", patientId: "pat-1", startsAt: "2026-02-29T10:00:00Z", status: "completed", reason: "Битая Z" },
				{ id: "bad-h", patientId: "pat-1", startsAt: "2026-02-28T25:00:00", status: "completed", reason: "Час 25" },
			],
			staff,
			"2026-03-05T00:00:00Z",
			"Asia/Vladivostok",
		);
		assert.equal(nonLeap.isNewPatient, true);
		assert.equal(getAppointmentTimestamp({ startsAt: "2026-02-29T10:00:00Z" }, "Europe/Moscow"), 0);

		const leap = resolvePatientLastVisit(
			"pat-1",
			[{ id: "leap-ok", patientId: "pat-1", startsAt: "2024-02-29T00:10:00", status: "completed", reason: "Високосный" }],
			staff,
			"2024-03-01T00:00:00Z",
			"Europe/Samara",
		);
		assert.equal(leap.isNewPatient, false);
		assert.ok(leap.formattedLastVisit.includes("29 февр. 2024"), leap.formattedLastVisit);

		// Empty / invalid TZ falls back to Europe/Moscow without throwing
		for (const badTz of ["", "   ", "Mars/Olympus", undefined]) {
			const fb = resolvePatientLastVisit("pat-1", appointments, staff, nowIso, badTz);
			assert.ok(fb.formattedLastVisit.includes("31 дек. 2026"), `badTz=${String(badTz)} -> ${fb.formattedLastVisit}`);
			assert.ok(fb.formattedLastVisit.includes("23:30"));
		}

		// YYYY-MM-DD anchor in Asia/Vladivostok (+10): "2026-12-30" starts at 2026-12-29T14:00Z
		const vvoYmd = resolvePatientLastVisit(
			"pat-1",
			[
				{ id: "prev-day", patientId: "pat-1", startsAt: "2026-12-29T13:30:00Z", status: "planned", reason: "Вчера ВЛК" },
				{ id: "same-day", patientId: "pat-1", startsAt: "2026-12-29T23:00:00Z", status: "planned", reason: "Сегодня ВЛК" },
			],
			staff,
			"2026-12-30",
			"Asia/Vladivostok",
		);
		assert.equal(vvoYmd.appointmentReason, "Вчера ВЛК");
	});

	it("2. resolvePatientNextVisit separates 3 IANA timezones, mixed offsets, PG microseconds, leap year & legacy fields", () => {
		const nowIso = "2026-12-31T20:30:00.000Z";
		const appointments = [
			{
				id: "appt-ny",
				patientId: "pat-1",
				doctorId: "doc-1",
				startIso: "2026-12-31T21:30:00.000Z",
				status: "planned",
				reason: "Контроль",
			},
		];

		const msk = resolvePatientNextVisit("pat-1", appointments, staff, nowIso, "Europe/Moscow");
		assert.equal(msk.hasNextVisit, true);
		assert.equal(msk.isToday, false);
		assert.equal(msk.isTomorrow, true);
		assert.equal(msk.formattedTime, "00:30");
		assert.equal(msk.doctorName, "Орлова Анна");
		assert.ok(msk.fullTextRu.includes("Завтра в 00:30"), msk.fullTextRu);

		const sam = resolvePatientNextVisit("pat-1", appointments, staff, nowIso, "Europe/Samara");
		assert.equal(sam.isToday, true);
		assert.equal(sam.isTomorrow, false);
		assert.equal(sam.formattedTime, "01:30");
		assert.ok(sam.fullTextRu.includes("Сегодня в 01:30"), sam.fullTextRu);

		const vvo = resolvePatientNextVisit("pat-1", appointments, staff, nowIso, "Asia/Vladivostok");
		assert.equal(vvo.isToday, true);
		assert.equal(vvo.formattedTime, "07:30");
		assert.ok(vvo.fullTextRu.includes("Сегодня в 07:30"), vvo.fullTextRu);

		// Mixed offset lexicographic trap
		const mixed = resolvePatientNextVisit(
			"pat-1",
			[
				{ id: "past-off", patientId: "pat-1", startsAt: "2026-12-30T23:30:00+03:00", status: "planned" }, // 20:30Z < 21:00Z
				{ id: "fut-late", patientId: "pat-1", startsAt: "2026-12-31T01:00:00+03:00", status: "planned" }, // 22:00Z
				{ id: "fut-early", patientId: "pat-1", startsAt: "2026-12-31T07:30:00+10:00", status: "confirmed" }, // 21:30Z
			],
			staff,
			"2026-12-30T21:00:00Z",
			"Europe/Moscow",
		);
		assert.equal(mixed.appointmentId, "fut-early");
		assert.equal(mixed.formattedTime, "00:30");

		// PG microsecond timestamp + non-leap rejection + leap acceptance
		assert.equal(
			resolvePatientNextVisit(
				"pat-1",
				[{ id: "pg-sam-past", patientId: "pat-1", startsAt: "2027-01-01 00:15:00.123456", status: "planned" }],
				staff,
				"2026-12-31T20:45:00.000Z",
				"Europe/Samara",
			).hasNextVisit,
			false,
		);
		assert.equal(
			resolvePatientNextVisit(
				"pat-1",
				[{ id: "bad-29", patientId: "pat-1", startsAt: "2026-02-29T10:00:00Z", status: "planned" }],
				staff,
				"2026-02-28T00:00:00Z",
				"Asia/Vladivostok",
			).hasNextVisit,
			false,
		);
		const leapNext = resolvePatientNextVisit(
			"pat-1",
			[{ id: "leap-29", patientId: "pat-1", startsAt: "2024-02-29T09:00:00", status: "planned" }],
			staff,
			"2024-02-28T23:45:00",
			"Europe/Samara",
		);
		assert.equal(leapNext.isTomorrow, true);
		assert.equal(leapNext.formattedTime, "09:00");
		assert.ok(leapNext.formattedDate.includes("29 февраля"), leapNext.formattedDate);

		// Invalid TZ fallback
		const badTz = resolvePatientNextVisit("pat-1", appointments, staff, nowIso, "Mars/Olympus");
		assert.equal(badTz.formattedTime, "00:30");
		assert.equal(badTz.isTomorrow, true);
	});

	it("3. messagingFormatters.generateAppointmentConfirmationMessage respects 3 TZ, drops 'клинике DENTE' and handles empty patientName/invalid date", () => {
		const instant = "2026-12-31T20:30:00.000Z";
		const msk = generateAppointmentConfirmationMessage({
			patientName: "   ",
			appointmentStartsAt: instant,
			clinicTimezone: "Europe/Moscow",
			templateType: "confirmation",
		});
		const sam = generateAppointmentConfirmationMessage({
			patientName: "Ольга",
			appointmentStartsAt: instant,
			clinicTimezone: "Europe/Samara",
			templateType: "reminder",
		});
		const vvo = generateAppointmentConfirmationMessage({
			patientName: "Ольга",
			appointmentStartsAt: instant,
			clinicTimezone: "Asia/Vladivostok",
			templateType: "urgent",
			clinicAddress: "ул. Светланская, 10",
		});

		assert.ok(msk.startsWith("Здравствуйте! Напоминаем о вашей записи:"));
		assert.ok(msk.includes("31 декабря") && msk.includes("23:30"), msk);
		assert.equal(/DENTE/i.test(msk), false);
		assert.equal(msk.includes("клинике"), false);

		assert.ok(sam.includes("1 января") && sam.includes("00:30"), sam);
		assert.equal(/DENTE/i.test(sam), false);

		assert.ok(vvo.includes("1 января") && vvo.includes("06:30"), vvo);
		assert.ok(vvo.includes("(ул. Светланская, 10)"), vvo);
		assert.equal(/DENTE/i.test(vvo), false);

		const badDate = generateAppointmentConfirmationMessage({
			patientName: "Анна",
			appointmentStartsAt: "2026-02-29T10:00:00Z",
			clinicTimezone: "Europe/Moscow",
		});
		assert.equal(badDate.includes("Invalid Date"), false, badDate);
		assert.equal(badDate.includes(" в :"), false, badDate);
	});

	it("4. buildTelephonyCallerCard and useResolvedClinicalSummaries forward clinicTimezone to lastVisit & nextVisit", () => {
		const typedStaff: StaffMember[] = [
			{
				id: "doc-1",
				organizationId: "org-1",
				fullName: "Орлова Анна",
				role: "doctor",
				specialties: ["therapist"],
				active: true,
				canSignMedicalRecords: true,
				canManageMoney: false,
				canManageImports: false,
				phone: null,
				email: null,
				color: null,
				workingHours: null,
				createdAt: "2026-01-01T00:00:00Z",
				updatedAt: "2026-01-01T00:00:00Z",
			},
		];
		const appointments: Appointment[] = [
			{
				id: "appt-past",
				organizationId: "org-1",
				patientId: "pat-1",
				doctorUserId: "doc-1",
				chairId: null,
				startsAt: "2026-12-31T20:30:00.000Z",
				endsAt: "2026-12-31T21:00:00.000Z",
				status: "completed",
				reason: null,
				comment: null,
			},
			{
				id: "appt-next",
				organizationId: "org-1",
				patientId: "pat-1",
				doctorUserId: "doc-1",
				chairId: null,
				startsAt: "2027-01-01T21:30:00.000Z",
				endsAt: "2027-01-01T22:00:00.000Z",
				status: "planned",
				reason: null,
				comment: null,
			},
		];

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
			appointments,
			staff: typedStaff,
			nowIso: "2027-01-01T20:30:00.000Z",
			clinicTimezone: "Asia/Vladivostok",
		});
		assert.ok(card.lastVisit.formattedLastVisit.includes("1 янв. 2027"), card.lastVisit.formattedLastVisit);
		assert.ok(card.lastVisit.formattedLastVisit.includes("06:30"), card.lastVisit.formattedLastVisit);
		assert.equal(card.nextVisit.isToday, true);
		assert.equal(card.nextVisit.formattedTime, "07:30");
		assert.equal(card.upcomingAppointment?.isToday, true);
		assert.equal(card.upcomingAppointment?.formattedTime, "07:30");

		const dashboardFixture: Partial<Dashboard> = {
			todayIso: "2027-01-02",
			appointments,
			clinicSettings: {
				profile: { timezone: "Asia/Vladivostok" },
				staff: typedStaff,
			} as Dashboard["clinicSettings"],
		};
		const holder: { res: ReturnType<typeof useResolvedClinicalSummaries> | null } = { res: null };
		function Harness() {
			holder.res = useResolvedClinicalSummaries(
				null,
				{ id: "pat-1", fullName: "Иванова Мария", phone: "+79991112233" },
				dashboardFixture as Dashboard,
			);
			return null;
		}
		renderToStaticMarkup(React.createElement(Harness));
		assert.ok(holder.res?.lastVisitSummary?.formattedLastVisit.includes("1 янв. 2027"));
		assert.ok(holder.res?.lastVisitSummary?.formattedLastVisit.includes("06:30"));
		assert.equal(holder.res?.upcomingAppointment?.formattedTime, "07:30");
	});

	it("5. All 7 locales in WhatsApp/SMS reminder formatters emit zero 'DENTE', zero double 'клиника'/'klinika' and tolerate invalid timezone", () => {
		const locales: ClinicLocaleCode[] = [
			"ru-RU",
			"en-US",
			"kk-KZ",
			"uz-Latn-UZ",
			"de-DE",
			"es-ES",
			"ar-AE",
		];
		const types = ["reminder_24h", "confirmation", "time_shift", "sms_concise"] as const;

		for (const locale of locales) {
			for (const messageType of types) {
				const wa = generateAppointmentWhatsAppMessage({
					patientName: "Patient Test",
					doctorName: "Dr. Orlova",
					appointmentStartsAt: "2026-12-31T20:30:00.000Z",
					clinicName: "   ",
					clinicAddress: "Main St 1",
					clinicPhone: "+10000000000",
					locale,
					messageType,
					timezone: "Invalid/Zone",
				});
				assert.equal(/DENTE|ДЕНТЕ/i.test(wa), false, `[${locale}/${messageType}] leaked DENTE: ${wa}`);
				assert.equal(/клиника\s+клиника|klinikasi\s+klinika/i.test(wa), false, `[${locale}/${messageType}] doubled clinic word: ${wa}`);
			}

			const sms = generateAppointmentSmsMessage({
				patientName: "Patient Test",
				doctorName: "Orlova",
				appointmentStartsAt: "2026-12-31T20:30:00.000Z",
				clinicName: "",
				locale,
				timezone: "Invalid/Zone",
			});
			assert.equal(/DENTE|ДЕНТЕ/i.test(sms), false, `[${locale}/sms] leaked DENTE: ${sms}`);
			const expectedTime = locale === "en-US" ? "11:30 PM" : locale === "ar-AE" ? "11:30" : "23:30";
			assert.ok(
				sms.includes(expectedTime) || (locale === "ar-AE" && (sms.includes("23:30") || sms.includes("١١:٣٠"))),
				`[${locale}/sms] invalid TZ fallback expected ${expectedTime} MSK, got: ${sms}`,
			);
		}
	});

	it("6. generateCareMemo & useCabinetCalculatedViews omit https://dente.ru/ and hardcoded 'Стоматологическая клиника ДЕНТЕ'", () => {
		const noOrigin = generateCareMemo({
			memoId: "m-101",
			patientName: "Ольга",
			toothFdi: "26",
			procedureName: "Лечение кариеса",
			clinicName: "Северный Берег",
		});
		assert.equal(/dente\.ru/i.test(noOrigin.smsText), false);
		assert.equal(/dente\.ru/i.test(noOrigin.smsDeepLink), false);
		assert.equal(/https?:\/\//i.test(noOrigin.smsText), false);
		assert.ok(noOrigin.qrCodeSvg.includes("<svg"));

		for (const badOrigin of ["javascript:alert(1)", "data:text/html,hi", "not-a-url", "   "]) {
			const res = generateCareMemo({
				memoId: "m-bad",
				patientName: "Ольга",
				portalBaseUrl: badOrigin,
			});
			assert.equal(/dente\.ru|javascript:|data:/i.test(res.smsText), false, `badOrigin=${badOrigin}`);
		}

		// Long Cyrillic input does not crash QR encoding
		const longMemo = generateCareMemo({
			memoId: "m-long",
			patientName: "Александра Константинопольская",
			clinicName: "Семейная стоматологическая клиника Северный Берег на проспекте Мира",
			procedureName: "Комплексное эндодонтическое лечение с восстановлением культи зуба и временной коронкой ".repeat(5),
			toothFdi: "16",
			clinicEmergencyPhone: "+7 423 555-01-99",
		});
		assert.ok(longMemo.qrCodeSvg.includes("<svg"));

		// Explicit valid portalBaseUrl is honored cleanly without trailing slash
		const withOrigin = generateCareMemo({
			memoId: "m 42",
			patientName: "Ольга",
			portalBaseUrl: "https://portal.sever-clinic.ru/",
		});
		assert.ok(withOrigin.smsText.includes("https://portal.sever-clinic.ru/m/m%2042"));
		assert.equal(/dente\.ru/i.test(withOrigin.smsText), false);

		// useCabinetCalculatedViews never falls back to "Стоматологическая клиника ДЕНТЕ"
		const holder: { views: ReturnType<typeof useCabinetCalculatedViews> | null } = { views: null };
		function CabinetHarness() {
			const cabinetData: PatientPersonalCabinetData = {
				patientId: "pat-cab-1",
				fullName: "Ольга Петрова",
				phone: "+79990001122",
				curatingDoctor: "Орлова Анна",
				loyaltyBonusBalance: 0,
				loyaltyTierRu: "Базовый",
				appointments: [],
				treatmentPlans: [],
				invoices: [],
				warranties: [],
			};
			holder.views = useCabinetCalculatedViews(cabinetData, 2026);
			return null;
		}
		renderToStaticMarkup(React.createElement(CabinetHarness));
		assert.ok(holder.views);
		assert.equal(/DENTE|ДЕНТЕ/i.test(holder.views.careMemo.clinicName), false);
		assert.equal(/dente\.ru/i.test(holder.views.careMemo.smsText), false);
	});
});
