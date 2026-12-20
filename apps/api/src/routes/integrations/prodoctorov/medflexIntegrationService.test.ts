import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sanitizeMedflexWebhookPayload } from "./medflexIntegrationService.js";

describe("sanitizeMedflexWebhookPayload (152-ФЗ)", () => {
	it("возвращает пустой объект для null, undefined, массивов, Date и примитивов", () => {
		for (const input of [null, undefined, [], "payload", 42, true, new Date("2026-12-20T10:00:00Z")]) {
			assert.deepEqual(
				sanitizeMedflexWebhookPayload(input),
				{},
				`Некорректный корень payload должен минимизироваться в {}: ${String(input)}`,
			);
		}
	});

	it("рекурсивно скрывает ПДн пациента без учёта регистра ключей, сохраняя технические поля и ISO-даты", () => {
		const timestamp = new Date("2026-12-20T10:30:00.000Z");
		const sanitized = sanitizeMedflexWebhookPayload({
			eventType: "booking.created",
			deliveryId: "del-123",
			occurredAt: timestamp,
			patient: {
				id: "p-1",
				fullName: "Иванов Иван Иванович",
				PhoneNumber: "+79991112233",
				email: "patient@example.ru",
				birthDate: "1990-05-01",
			},
			notes: "Болит 46 зуб",
			items: [
				{
					slotId: "s-1",
					comment: "Свободный комментарий",
				},
			],
		});

		assert.deepEqual(sanitized, {
			eventType: "booking.created",
			deliveryId: "del-123",
			occurredAt: "2026-12-20T10:30:00.000Z",
			patient: {
				id: "p-1",
				fullName: "[redacted]",
				PhoneNumber: "[redacted]",
				email: "[redacted]",
				birthDate: "[redacted]",
			},
			notes: "[redacted]",
			items: [
				{
					slotId: "s-1",
					comment: "[redacted]",
				},
			],
		});
	});
});
