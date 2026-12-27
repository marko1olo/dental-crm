import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Dashboard } from "@dental/shared";
import { DoctorFreeSlotsModal } from "../DoctorFreeSlotsModal.js";
import { TomorrowRemindersModal } from "../TomorrowRemindersModal.js";
import {
	formatScheduleDayRangeLabel,
	parseScheduleFreeSlotsHash,
	resolveFreeSlotsInitialChairId,
} from "../doctorFreeSlots/freeSlotsRouteParams.js";
import { compileTomorrowReminders } from "../tomorrowRemindersEngine.js";
import { createTestDashboard } from "./scheduleTestFixtures.js";

describe("Schedule Free Slots Drilldown & Tomorrow Reminders Patient Locale Suite", () => {
	it("parseScheduleFreeSlotsHash parses valid #schedule?freeSlots=1 query and rejects unrelated hashes", () => {
		const parsed = parseScheduleFreeSlotsHash(
			"#schedule?freeSlots=1&date=2026-12-09&chairId=chair-2&chairName=%D0%9A%D1%80%D0%B5%D1%81%D0%BB%D0%BE+2",
		);
		assert.deepEqual(parsed, {
			date: "2026-12-09",
			chairId: "chair-2",
			chairName: "Кресло 2",
		});

		assert.equal(parseScheduleFreeSlotsHash("#schedule?date=2026-12-09"), null);
		assert.equal(parseScheduleFreeSlotsHash("#analytics?freeSlots=1"), null);
		assert.deepEqual(
			parseScheduleFreeSlotsHash("#schedule?freeSlots=true&date=bad&chairId=c1"),
			{ chairId: "c1" },
		);
	});

	it("resolveFreeSlotsInitialChairId resolves by id, exact name, and unique partial name", () => {
		const chairs = [
			{ id: "c-1", name: "Кресло 1 (Терапия)", active: true },
			{ id: "c-2", name: "Кресло 2 (Хирургия)", active: true },
		];
		assert.equal(resolveFreeSlotsInitialChairId(chairs, "c-2", null), "c-2");
		assert.equal(
			resolveFreeSlotsInitialChairId(chairs, null, "кресло 2 (хирургия)"),
			"c-2",
		);
		assert.equal(resolveFreeSlotsInitialChairId(chairs, null, "Хирургия"), "c-2");
		assert.equal(resolveFreeSlotsInitialChairId(chairs, "missing", "Несуществующее"), "");
		assert.equal(formatScheduleDayRangeLabel("2026-12-09", "2026-12-09"), "Сегодня");
		assert.equal(formatScheduleDayRangeLabel("2026-12-10", "2026-12-09"), "Завтра");
		assert.equal(formatScheduleDayRangeLabel("2026-12-15", "2026-12-09"), "15.12.2026");
	});

	it("DoctorFreeSlotsModal pre-selects target chair and date when opened from KPI drilldown", () => {
		const dashboard: Dashboard = createTestDashboard({
			clinicSettings: {
				profile: {
					clinicName: "Клиника ДЕНТЕ",
					timezone: "Europe/Moscow",
					workdayStart: "09:00",
					workdayEnd: "18:00",
					workingDays: [1, 2, 3, 4, 5, 6, 0],
				},
				staff: [
					{
						id: "doc-1",
						fullName: "Орлова Е. В.",
						role: "doctor",
						active: true,
					},
				],
				chairs: [
					{ id: "chair-1", name: "Кресло 1", active: true },
					{ id: "chair-2", name: "Кресло 2 (Хирургия)", active: true },
				],
			},
			appointments: [],
		});

		const html = renderToStaticMarkup(
			<DoctorFreeSlotsModal
				isOpen
				onClose={() => {}}
				dashboard={dashboard}
				initialDate="2026-12-15"
				initialChairId="chair-2"
				drilldownNonce={1}
				onSelectSlot={() => {}}
			/>,
		);

		assert.ok(html.includes('data-testid="doctor-free-slots-modal"'));
		assert.ok(html.includes("15.12.2026 (1 дн.)"));
		assert.ok(html.includes("Кресло 2 (Хирургия)") && html.includes("Кресло:"));
		const chair2ChipMatch = html.match(/<button[^>]*data-testid="filter-chair-chair-2"[^>]*>/);
		assert.ok(chair2ChipMatch, "Chair 2 filter chip must render");
		assert.ok(chair2ChipMatch[0].includes("dente-filter-chip") && chair2ChipMatch[0].includes("active"));
	});

	it("compileTomorrowReminders & TomorrowRemindersModal auto-substitute patient.preferredLocale per patient", () => {
		const targetDate = "2026-12-10";
		const dashboard: Dashboard = createTestDashboard({
			clinicSettings: {
				profile: {
					clinicName: "DENTE Dental",
					address: "Moscow, Tverskaya 1",
					phone: "+74951112233",
					timezone: "Europe/Moscow",
				},
				staff: [
					{
						id: "doc-1",
						fullName: "Соколова А. В.",
						role: "doctor",
						active: true,
					},
				],
				chairs: [{ id: "chair-1", name: "Кабинет 1", active: true }],
			},
			patients: [
				{
					id: "pat-en",
					fullName: "John Miller",
					phone: "+12025550101",
					administrativeProfile: { preferredLocale: "en-US" },
				},
				{
					id: "pat-ar",
					fullName: "أحمد المنصور",
					phone: "+971500000123",
					administrativeProfile: { preferredLocale: "ar-AE" },
				},
				{
					id: "pat-es",
					fullName: "Carlos Navarro",
					phone: "+34612345678",
					administrativeProfile: { preferredLocale: "es-ES" },
				},
				{
					id: "pat-ru",
					fullName: "Петров Иван",
					phone: "+79001112233",
				},
			],
			appointments: [
				{
					id: "appt-en",
					patientId: "pat-en",
					doctorUserId: "doc-1",
					chairId: "chair-1",
					startsAt: "2026-12-10T09:00:00.000Z",
					endsAt: "2026-12-10T10:00:00.000Z",
					status: "planned",
					reason: "Удаление зуба",
				},
				{
					id: "appt-ar",
					patientId: "pat-ar",
					doctorUserId: "doc-1",
					chairId: "chair-1",
					startsAt: "2026-12-10T11:00:00.000Z",
					endsAt: "2026-12-10T12:00:00.000Z",
					status: "planned",
					reason: "Лечение кариеса",
				},
				{
					id: "appt-es",
					patientId: "pat-es",
					doctorUserId: "doc-1",
					chairId: "chair-1",
					startsAt: "2026-12-10T12:15:00.000Z",
					endsAt: "2026-12-10T13:00:00.000Z",
					status: "planned",
					reason: "Удаление зуба",
				},
				{
					id: "appt-ru",
					patientId: "pat-ru",
					doctorUserId: "doc-1",
					chairId: "chair-1",
					startsAt: "2026-12-10T13:00:00.000Z",
					endsAt: "2026-12-10T14:00:00.000Z",
					status: "planned",
					reason: "Лечение кариеса",
				},
			],
		});

		const summary = compileTomorrowReminders(dashboard, targetDate);
		assert.equal(summary.reminders.length, 4);

		const enReminder = summary.reminders.find((r) => r.patientId === "pat-en");
		assert.equal(enReminder?.preferredLocale, "en-US");
		assert.ok(enReminder?.reminderText.includes("Hello, John Miller!"));
		assert.ok(enReminder?.reminderText.includes("[Confirm]:"));
		assert.ok(enReminder?.reminderText.includes("aspirin"));
		assert.ok(enReminder?.whatsAppUrl?.includes(encodeURIComponent("Hello, John Miller!")));

		const arReminder = summary.reminders.find((r) => r.patientId === "pat-ar");
		assert.equal(arReminder?.preferredLocale, "ar-AE");
		assert.ok(arReminder?.reminderText.includes("مرحباً أحمد المنصور!"));
		assert.ok(arReminder?.reminderText.includes("[تأكيد]:"));

		const esReminder = summary.reminders.find((r) => r.patientId === "pat-es");
		assert.equal(esReminder?.preferredLocale, "es-ES");
		assert.ok(esReminder?.reminderText.includes("Hola, Carlos Navarro."));
		assert.ok(esReminder?.reminderText.includes("Le recordamos su cita"));
		assert.ok(esReminder?.reminderText.includes("evite aspirina"));
		assert.ok(esReminder?.reminderText.includes("[Confirmar]:"));
		assert.ok(esReminder?.reminderText.includes("[Cambiar hora]:"));
		assert.ok(esReminder?.dateFormatted.toLowerCase().includes("diciembre"), `Expected Spanish month in dateFormatted, got: ${esReminder?.dateFormatted}`);
		assert.ok(esReminder?.timeFormatted.includes("15:15"), `Expected Europe/Moscow 15:15 in timeFormatted, got: ${esReminder?.timeFormatted}`);
		assert.equal(/₽|043\/у|1\s*clic/i.test(esReminder?.reminderText ?? ""), false);
		assert.equal(
			/[А-Яа-яЁё]/.test(
				(esReminder?.reminderText ?? "")
					.replace("Соколова А. В.", "")
					.replace("Кабинет 1", ""),
			),
			false,
		);

		const ruReminder = summary.reminders.find((r) => r.patientId === "pat-ru");
		assert.equal(ruReminder?.preferredLocale, "ru-RU");
		assert.ok(ruReminder?.reminderText.includes("Здравствуйте, Петров Иван!"));

		const modalHtml = renderToStaticMarkup(
			<TomorrowRemindersModal
				isOpen
				onClose={() => {}}
				dashboard={dashboard}
				targetDateIso={targetDate}
			/>,
		);
		assert.ok(modalHtml.includes(">EN<"));
		assert.ok(modalHtml.includes(">AR<"));
		assert.ok(modalHtml.includes(">ES<"));
		assert.ok(modalHtml.includes('dir="rtl"'));
		assert.ok(!modalHtml.includes(">RU<"));
	});
});
