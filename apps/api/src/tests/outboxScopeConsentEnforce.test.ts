/**
 * Enforce согласий при постановке в очередь (R29 F12, 152-ФЗ / ФЗ-38 ст. 18).
 *
 * ЗАЧЕМ ЭТОТ ФАЙЛ. Scope рассылки до сих пор выбирал отправитель: ручная
 * постановка дефолтилась в `service`, а рассылка со scope=service не проходит
 * через фильтр маркетинговых согласий — ни в выборе аудитории
 * (audience.ts decideConsent), ни в диспетчере (processRow). Техническая
 * настройка вытесняла правовое основание. Сервер обязан сам сверять согласие
 * получателя при постановке маркетингового сообщения и отказывать без него
 * с записью о причине; дефолт scope — самый ограничительный.
 *
 * Сеть не нужна: учётных данных канала в тестовой организации нет, отправка
 * не состоится в любом случае — проверяется ПРИЧИНА: согласие vs техника.
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import { db } from "../db/client.js";
import {
	auditEvents,
	communicationOutbox,
	organizations,
	patientCommunicationConsents,
	patients,
} from "../db/schema.js";
import { enqueueMessage } from "../services/communications/dispatcher.js";
import { withFixtureTenant } from "./support/fixtureOrganizations.js";

const ORG_ID = "d0000000-0000-4000-8000-0000000f8001";
const PATIENT_NO_CONSENT = "d0000000-0000-4000-8000-0000000f8101";
const PATIENT_GRANTED = "d0000000-0000-4000-8000-0000000f8102";

function isMissingDatabase(error: unknown): boolean {
	const message = error instanceof Error ? error.message : String(error);
	return /ECONNREFUSED|does not exist|password authentication|ENOTFOUND/i.test(
		message,
	);
}

describe("постановка в очередь: согласие на маркетинг", () => {
	let databaseAvailable = true;

	before(async () => {
		try {
			await withFixtureTenant(ORG_ID, async () => {
				await db
					.insert(organizations)
					.values({ id: ORG_ID, name: "Клиника scope-enforce" })
					.onConflictDoNothing();
				await db
					.insert(patients)
					.values([
						{
							id: PATIENT_NO_CONSENT,
							organizationId: ORG_ID,
							fullName: "Без Согласия",
							phone: "+7 916 000-08-01",
						},
						{
							id: PATIENT_GRANTED,
							organizationId: ORG_ID,
							fullName: "Согласие Есть",
							phone: "+7 916 000-08-02",
						},
					])
					.onConflictDoNothing();
				await db
					.insert(patientCommunicationConsents)
					.values({
						organizationId: ORG_ID,
						patientId: PATIENT_GRANTED,
						channel: "sms",
						scope: "marketing",
						state: "granted",
						source: "paper_form",
						evidence: "заявление №12 от 01.12.2026",
					})
					.onConflictDoNothing();
			});
		} catch (error) {
			if (!isMissingDatabase(error)) throw error;
			databaseAvailable = false;
		}
	});

	after(async () => {
		if (databaseAvailable) {
			await withFixtureTenant(ORG_ID, async () => {
				await db
					.delete(patientCommunicationConsents)
					.where(eq(patientCommunicationConsents.organizationId, ORG_ID));
				await db
					.delete(communicationOutbox)
					.where(eq(communicationOutbox.organizationId, ORG_ID));
				await db.delete(patients).where(eq(patients.organizationId, ORG_ID));
				// audit_events и организация остаются: журнал аудита append-only
				// (мера РСБ.7 приказа ФСТЭК N 21) — DELETE там запрещён триггером,
				// а записи ссылаются на организацию внешним ключом. Идентификаторы
				// файла уникальны, чужие тесты эти строки не трогают.
			});
		}
	});

	test("маркетинговое сообщение без согласия не ставится в очередь, причина записана", async (context) => {
		if (!databaseAvailable) return context.skip("база недоступна");

		const result = await enqueueMessage({
			organizationId: ORG_ID,
			patientId: PATIENT_NO_CONSENT,
			channel: "sms",
			intent: "general",
			scope: "marketing",
			body: "Только сегодня: скидка 20% на отбеливание!",
			dedupeKey: "test:marketing-no-consent",
		});

		assert.ok(
			!result.ok,
			`до фикса сообщение вставало в очередь: ${JSON.stringify(result)}`,
		);
		assert.match(result.reason ?? "", /соглас/i);

		// Запись о причине — в журнале аудита, а не только в ответе отправителю.
		const [event] = await withFixtureTenant(ORG_ID, async () =>
			db
				.select({ action: auditEvents.action, reason: auditEvents.reason })
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_ID),
						eq(auditEvents.entityId, PATIENT_NO_CONSENT),
					),
				)
				.limit(1),
		);
		assert.ok(event, "записи о причине отказа в audit_events нет");
		assert.match(event.reason ?? "", /соглас/i);
	});

	test("маркетинговое сообщение с согласием ставится в очередь", async (context) => {
		if (!databaseAvailable) return context.skip("база недоступна");

		const result = await enqueueMessage({
			organizationId: ORG_ID,
			patientId: PATIENT_GRANTED,
			channel: "sms",
			intent: "general",
			scope: "marketing",
			body: "Только сегодня: скидка 20% на отбеливание!",
			dedupeKey: "test:marketing-granted",
		});

		assert.ok(result.ok, JSON.stringify(result));
	});

	test("служебное уведомление по записи уходит без маркетингового согласия — до и после", async (context) => {
		if (!databaseAvailable) return context.skip("база недоступна");

		const result = await enqueueMessage({
			organizationId: ORG_ID,
			patientId: PATIENT_NO_CONSENT,
			channel: "sms",
			intent: "appointment_confirmation",
			scope: "service",
			body: "Напоминаем о приёме завтра в 10:00.",
			dedupeKey: "test:service-by-appointment",
		});

		assert.ok(result.ok, JSON.stringify(result));
	});
});

describe("эффективный scope рассылки (чистая функция)", () => {
	test("service-декларация со служебным интентом сохраняется", async () => {
		const { effectiveCampaignScope } = await import(
			"../services/communications/campaigns.js"
		);
		assert.equal(
			effectiveCampaignScope("service", "appointment_confirmation"),
			"service",
		);
		assert.equal(
			effectiveCampaignScope("service", "transactional_reply"),
			"service",
		);
	});

	test("service-декларация с интентом general повышается до marketing", async () => {
		const { effectiveCampaignScope } = await import(
			"../services/communications/campaigns.js"
		);
		// Массовая рассылка с дефолтным интентом не проходит мимо
		// маркетинговых согласий из-за выбора поля отправителем (R29 F12).
		assert.equal(effectiveCampaignScope("service", "general"), "marketing");
		assert.equal(effectiveCampaignScope("service", "recall"), "marketing");
		assert.equal(effectiveCampaignScope("marketing", "general"), "marketing");
	});
});
