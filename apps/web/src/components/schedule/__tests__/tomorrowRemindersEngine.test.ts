import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Dashboard } from "@dental/shared";
import {
	compileTomorrowReminders,
	formatAllRemindersClipboardBuffer,
	getTomorrowDateIso,
} from "../tomorrowRemindersEngine";
import { createTestDashboard } from "./scheduleTestFixtures";

describe("Tomorrow Appointment Reminders Engine Suite", () => {
	const mockTomorrowIso = "2026-08-26";

	const mockDashboard: Dashboard = createTestDashboard({
		clinicSettings: {
			profile: {
				clinicName: "Стоматология «ДЕНТЕ Плюс»",
				address: "Москва, ул. Ленина, 25",
				phone: "+7 (495) 777-88-99",
				timezone: "Europe/Moscow",
			},
			staff: [
				{
					id: "doc-1",
					fullName: "Иванов Иван Иванович",
					specialties: ["therapist"],
					active: true,
					role: "doctor",
				},
				{
					id: "doc-2",
					fullName: "Петров Петр Петрович",
					specialties: ["surgeon"],
					active: true,
					role: "doctor",
				},
			],
			chairs: [
				{ id: "chair-1", name: "Кабинет 1 (Терапия)", active: true },
				{ id: "chair-2", name: "Кабинет 2 (Хирургия)", active: true },
			],
		},
		patients: [
			{
				id: "pat-1",
				fullName: "Смирнова Анна Сергеевна",
				phone: "+7 (916) 123-45-67",
				allergies: "Аллергия на лидокаин",
			},
			{
				id: "pat-2",
				fullName: "Кузнецов Дмитрий Павлович",
				phone: "+7 (925) 987-65-43",
			},
			{
				id: "pat-3",
				fullName: "Федоров Алексей Викторович",
				phone: "", // no phone
			},
		],
		appointments: [
			{
				id: "appt-1",
				patientId: "pat-1",
				doctorUserId: "doc-1",
				chairId: "chair-1",
				startsAt: "2026-08-26T10:00:00.000Z",
				endsAt: "2026-08-26T11:00:00.000Z",
				status: "confirmed",
				reason: "Лечение кариеса 24 зуба",
			},
			{
				id: "appt-2",
				patientId: "pat-2",
				doctorUserId: "doc-2",
				chairId: "chair-2",
				startsAt: "2026-08-26T14:30:00.000Z",
				endsAt: "2026-08-26T15:30:00.000Z",
				status: "planned",
				reason: "Удаление зуба мудрости 38 (хирургия)",
			},
			{
				id: "appt-3",
				patientId: "pat-3",
				doctorUserId: "doc-1",
				chairId: "chair-1",
				startsAt: "2026-08-26T16:00:00.000Z",
				endsAt: "2026-08-26T16:30:00.000Z",
				status: "planned",
				reason: "Консультация ортопеда",
			},
			{
				id: "appt-cancelled",
				patientId: "pat-1",
				doctorUserId: "doc-1",
				chairId: "chair-1",
				startsAt: "2026-08-26T18:00:00.000Z",
				endsAt: "2026-08-26T18:30:00.000Z",
				status: "cancelled",
				reason: "Отмененная запись",
			},
			{
				id: "appt-other-day",
				patientId: "pat-2",
				doctorUserId: "doc-2",
				chairId: "chair-2",
				startsAt: "2026-08-27T10:00:00.000Z",
				endsAt: "2026-08-27T11:00:00.000Z",
				status: "confirmed",
				reason: "Запись на послезавтра",
			},
		],
	});

	it("1.1 compileTomorrowReminders — Correctly filters active appointments for target date", () => {
		const summary = compileTomorrowReminders(mockDashboard, mockTomorrowIso);

		assert.equal(summary.targetDateIso, mockTomorrowIso);
		assert.equal(summary.totalAppointmentsCount, 3, "Excludes cancelled and other days");
		assert.equal(summary.validPhoneCount, 2, "2 patients have phones");
		assert.equal(summary.missingPhoneCount, 1, "1 patient has no phone");
	});

	it("1.2 compileTomorrowReminders — Generates personalized WhatsApp message and URL", () => {
		const summary = compileTomorrowReminders(mockDashboard, mockTomorrowIso);
		const reminder1 = summary.reminders[0]!;
		assert.ok(reminder1, "reminder1 must exist");

		assert.equal(reminder1.patientName, "Смирнова Анна Сергеевна");
		assert.equal(reminder1.doctorName, "Иванов Иван Иванович");
		assert.equal(reminder1.hasAllergyWarning, true);
		assert.ok(reminder1.allergyWarningText?.includes("лидокаин"));
		assert.ok(reminder1.reminderText.includes("Смирнова Анна Сергеевна"));
		assert.ok(reminder1.reminderText.includes("Стоматология «ДЕНТЕ Плюс»"));
		assert.ok(reminder1.whatsAppUrl?.startsWith("https://wa.me/79161234567?text="));
	});

	it("1.3 compileTomorrowReminders — Adapts clinical preparation instructions for surgery/extraction", () => {
		const summary = compileTomorrowReminders(mockDashboard, mockTomorrowIso);
		const reminder2 = summary.reminders[1]!;
		assert.ok(reminder2, "reminder2 must exist");

		assert.equal(reminder2.patientName, "Кузнецов Дмитрий Павлович");
		assert.ok(
			reminder2.reminderText.toLowerCase().includes("удален") ||
			reminder2.reminderText.toLowerCase().includes("хирург") ||
			reminder2.reminderText.toLowerCase().includes("аспирин") ||
			reminder2.reminderText.toLowerCase().includes("покушать"),
			"Includes clinical preparation instruction",
		);
	});

	it("1.4 formatAllRemindersClipboardBuffer — Formats full registrar batch buffer", () => {
		const summary = compileTomorrowReminders(mockDashboard, mockTomorrowIso);
		const buffer = formatAllRemindersClipboardBuffer(summary);

		assert.ok(buffer.includes("НАПОМИНАНИЯ НА"), "Includes header");
		assert.ok(buffer.includes("Смирнова Анна Сергеевна"), "Includes patient 1");
		assert.ok(buffer.includes("Кузнецов Дмитрий Павлович"), "Includes patient 2");
		assert.ok(buffer.includes("[3]"), "Numbered entries");
	});

	it("1.5 getTomorrowDateIso — Returns valid YYYY-MM-DD string", () => {
		const tomorrow = getTomorrowDateIso(new Date("2026-08-25T12:00:00Z"));
		assert.equal(tomorrow, "2026-08-26");
	});

	it("1.6 compileTomorrowReminders — Formats targetDateFormatted across 3 timezones and es-ES/ar-AE patient locales", () => {
		const midnightDashboard = (tz: string, locale: "es-ES" | "ar-AE"): Dashboard =>
			createTestDashboard({
				clinicSettings: {
					profile: {
						clinicName: "DENTE Dental",
						address: "Clinic Ave, 1",
						phone: "+74950000001",
						timezone: tz,
					},
					staff: [{ id: "doc-tz", fullName: "Dr. Ortega", role: "doctor", active: true }],
					chairs: [{ id: "ch-tz", name: "Room 1", active: true }],
				},
				patients: [
					{
						id: "pat-tz",
						fullName: "Lucia Perez",
						phone: "+34612345678",
						administrativeProfile: { preferredLocale: locale },
					},
				],
				appointments: [
					{
						id: "appt-tz",
						patientId: "pat-tz",
						doctorUserId: "doc-tz",
						chairId: "ch-tz",
						// 2026-12-10 21:30 UTC => 2026-12-11 00:30 Moscow, 01:30 Samara, 07:30 Vladivostok
						startsAt: "2026-12-10T21:30:00.000Z",
						endsAt: "2026-12-10T22:00:00.000Z",
						status: "planned",
						reason: "Checkup",
					},
				],
			});

		for (const tz of ["Europe/Moscow", "Europe/Samara", "Asia/Vladivostok"] as const) {
			const esSummary = compileTomorrowReminders(midnightDashboard(tz, "es-ES"), "2026-12-11");
			assert.equal(esSummary.totalAppointmentsCount, 1, `Expected appointment on 2026-12-11 in ${tz}`);
			assert.ok(esSummary.targetDateFormatted.toLowerCase().includes("diciembre"), `es-ES month missing in ${tz}: ${esSummary.targetDateFormatted}`);
			assert.ok(esSummary.targetDateFormatted.includes("11"), `day 11 missing in ${tz}: ${esSummary.targetDateFormatted}`);
			assert.equal(/[А-Яа-яЁё]/.test(esSummary.targetDateFormatted), false, `Russian leak in es-ES ${tz}: ${esSummary.targetDateFormatted}`);

			const arSummary = compileTomorrowReminders(midnightDashboard(tz, "ar-AE"), "2026-12-11");
			assert.equal(arSummary.totalAppointmentsCount, 1, `Expected appointment on 2026-12-11 in ${tz} (ar-AE)`);
			assert.ok(/[\u0600-\u06FF]/.test(arSummary.targetDateFormatted), `Arabic script missing in ${tz}: ${arSummary.targetDateFormatted}`);
			assert.equal(/[А-Яа-яЁё]/.test(arSummary.targetDateFormatted), false, `Russian leak in ar-AE ${tz}: ${arSummary.targetDateFormatted}`);
		}
	});

	it("1.7 compileTomorrowReminders — Uses clean semantic text markers [Внимание], [Подтвердить], [Перенести] with zero emojis", () => {
		const summary = compileTomorrowReminders(mockDashboard, mockTomorrowIso);
		const reminder1 = summary.reminders[0]!;

		// No cartoon emojis in reminder texts
		assert.ok(reminder1.allergyWarningText?.startsWith("[Внимание]"), "Allergy alert starts with [Внимание]");
		assert.ok(!reminder1.allergyWarningText?.includes("⚠️"), "No ⚠️ in allergy warning");
		assert.ok(reminder1.reminderText.includes("[Подтвердить]:"), "Includes [Подтвердить]:");
		assert.ok(reminder1.reminderText.includes("[Перенести]:"), "Includes [Перенести]:");
		assert.ok(!reminder1.reminderText.includes("👍"), "No 👍 in reminder text");
		assert.ok(!reminder1.reminderText.includes("❌"), "No ❌ in reminder text");

		const buffer = formatAllRemindersClipboardBuffer(summary);
		assert.ok(!buffer.includes("📋"), "No 📋 in clipboard buffer header");
	});
});
