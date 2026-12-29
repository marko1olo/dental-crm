import assert from "node:assert/strict";
import { describe, test, afterEach, mock } from "node:test";
import {
	dispatchBatchReminders,
	type TomorrowReminderItem,
} from "../../schedule/tomorrowRemindersEngine";

describe("Telephony & Messengers Real Outbound API Integration", () => {
	const originalFetch = globalThis.fetch;

	afterEach(() => {
		globalThis.fetch = originalFetch;
		mock.restoreAll();
	});

	test("4.1. dispatchBatchReminders issues real fetch call to /api/schedule/tomorrow-reminders/dispatch", async () => {
		const fetchCalls: Array<{
			url: string;
			body: {
				allowQuietHoursOverride?: boolean;
				appointmentIds?: string[];
				date?: string;
			};
			headers: HeadersInit | undefined;
		}> = [];

		const fetchMock = mock.fn(async (url: string, init?: RequestInit) => {
			fetchCalls.push({
				url,
				body: init?.body
					? (JSON.parse(init.body as string) as {
							allowQuietHoursOverride?: boolean;
							appointmentIds?: string[];
							date?: string;
						})
					: {},
				headers: init?.headers,
			});
			return {
				ok: true,
				status: 200,
				json: async () => ({
					dispatched: 2,
					results: [
						{ appointmentId: "01a00000-0000-7000-8000-000000000011", status: "dispatched" },
						{ appointmentId: "01a00000-0000-7000-8000-000000000012", status: "dispatched" },
					],
				}),
				text: async () => JSON.stringify({ success: true }),
			} as Response;
		});
		Object.defineProperty(globalThis, "fetch", { value: fetchMock, configurable: true, writable: true });

		const mockReminders: TomorrowReminderItem[] = [
			{
				appointmentId: "01a00000-0000-7000-8000-000000000011",
				patientId: "01a00000-0000-0000-0000-000000000001",
				patientName: "Смирнова Анна Сергеевна",
				patientPhone: "+7 916 234-56-78",
				telegramUsername: null,
				startsAtIso: "2026-08-27T10:00:00Z",
				timeFormatted: "10:00",
				dateFormatted: "27 августа",
				doctorName: "Д-р Соколов А. В.",
				doctorSpecialty: "Терапевт",
				chairName: "Кресло 1",
				treatmentReason: "Осмотр и лечение",
				reminderText: "Здравствуйте, Анна Сергеевна! Напоминаем о визите завтра в 10:00.",
				preferredChannel: "whatsapp",
				availableChannels: ["whatsapp", "sms"],
				whatsAppUrl: "https://wa.me/79162345678",
				telegramUrl: null,
				smsUrl: "sms:+79162345678",
				confirmUrl: "https://clinic.dente.ru/api/confirm/1",
				rescheduleUrl: "https://clinic.dente.ru/api/reschedule/1",
				status: "confirmed",
				isCito: false,
				hasAllergyWarning: false,
				isQuietHours: false,
			},
			{
				appointmentId: "01a00000-0000-7000-8000-000000000012",
				patientId: "01a00000-0000-0000-0000-000000000002",
				patientName: "Воронов Дмитрий Игоревич",
				patientPhone: "+7 925 876-54-32",
				telegramUsername: null,
				startsAtIso: "2026-08-27T11:30:00Z",
				timeFormatted: "11:30",
				dateFormatted: "27 августа",
				doctorName: "Д-р Орлов А. В.",
				doctorSpecialty: "Ортопед",
				chairName: "Кресло 2",
				treatmentReason: "Примерка коронки",
				reminderText: "Здравствуйте, Дмитрий Игоревич! Напоминаем о визите завтра в 11:30.",
				preferredChannel: "sms",
				availableChannels: ["sms"],
				whatsAppUrl: null,
				telegramUrl: null,
				smsUrl: "sms:+79258765432",
				confirmUrl: null,
				rescheduleUrl: null,
				status: "confirmed",
				isCito: false,
				hasAllergyWarning: true,
				isQuietHours: false,
			},
		];

		const result = await dispatchBatchReminders(mockReminders, {
			allowQuietHoursOverride: true,
		});

		assert.strictEqual(result.total, 2);
		assert.strictEqual(result.dispatched, 2);
		assert.strictEqual(result.skippedNoContact, 0);

		assert.strictEqual(fetchCalls.length, 1, `Must issue batch dispatch request, got ${fetchCalls.length}`);
		const batchCall = fetchCalls[0];
		assert.ok(batchCall);
		assert.strictEqual(batchCall.url, "/api/schedule/tomorrow-reminders/dispatch");
		assert.strictEqual(batchCall.body.allowQuietHoursOverride, true);
		assert.deepStrictEqual(batchCall.body.appointmentIds, [
			"01a00000-0000-7000-8000-000000000011",
			"01a00000-0000-7000-8000-000000000012",
		]);
	});
});
