import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { validateDeliveryResponses } from "../../communications/deliveryConsole/useDeliveryDataFetch.js";
import { enableDemoShowcaseMode, setRuntimeDemoMode } from "../../../utils/demoModeEngine.js";
import { getCanonicalDentalSuppliers } from "../acceptanceWaybills/acceptanceCanonicalSuppliers.js";
import { formatShiftCloseClassBWasteActHtml } from "../deductionModules/classBWasteHtmlFormat.js";
import {
	DEFAULT_CLINIC_LEGAL_INFO,
	EMPTY_CLINIC_LEGAL_INFO,
	getDefaultClinicLegalInfo,
} from "../writeoff/presets/clinicLegalInfo.js";

afterEach(() => {
	setRuntimeDemoMode(null);
});

describe("Helium-188: XSS escaping, clinicTimezone print formatting, and zero prod hardcodes", () => {
	it("1. classBWasteHtmlFormat escapes HTML/XSS payloads in every interpolated field and omits default ДЕНТЕ name in prod", () => {
		setRuntimeDemoMode(false);
		const xssScript = '<script>alert("xss")</script>';
		const xssImg = `<img src=x onerror=alert('img')>`;

		const html = formatShiftCloseClassBWasteActHtml(
			`ACT-${xssScript}`,
			"2026-12-31T21:30:00.000Z",
			`SEAL-${xssImg}`,
			`BAR-${xssScript}`,
			4,
			2,
			1,
			0.35,
			0.15,
			0.2,
			`Иванов ${xssImg}`,
			`Медсестра ${xssScript}`,
			undefined,
			{
				cabinetId: `cab-${xssScript}`,
				chairId: `chair-${xssImg}`,
				disinfectionProtocol: `Протокол ${xssScript}`,
				clinicTimezone: "Europe/Moscow",
			},
		);

		assert.equal(html.includes("<script>"), false, "Raw <script> must never appear in waste act HTML");
		assert.equal(html.includes("<img src=x"), false, "Raw <img> tag must never appear in waste act HTML");
		assert.equal(html.includes("ООО «ДЕНТЕ»"), false, "Default demo clinic name must not leak in prod");
		assert.ok(html.includes("Наименование клиники не указано"));
		assert.ok(html.includes("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;"));
		assert.ok(html.includes("&lt;img src=x onerror=alert(&#39;img&#39;)&gt;"));
		assert.ok(html.includes("01.01.2027 00:30"), "ISO timestamp must format in Europe/Moscow clinic timezone");

		const utcHtml = formatShiftCloseClassBWasteActHtml(
			"ACT-UTC",
			"2026-12-31T21:30:00.000Z",
			"SEAL-1",
			"BAR-1",
			2,
			1,
			0,
			0.2,
			0.1,
			0.1,
			"Петрова А.А.",
			"Медсестра",
			"Клиника Альфа",
			{ clinicTimezone: "UTC" },
		);
		assert.ok(utcHtml.includes("31.12.2026 21:30"));
		assert.ok(utcHtml.includes("Клиника Альфа"));
	});

	it("2. clinicLegalInfo and acceptanceCanonicalSuppliers expose zero fake requisites outside demo mode", () => {
		setRuntimeDemoMode(false);
		assert.deepEqual(getDefaultClinicLegalInfo(), EMPTY_CLINIC_LEGAL_INFO);
		assert.equal(DEFAULT_CLINIC_LEGAL_INFO.clinicNameRu, "");
		assert.equal(DEFAULT_CLINIC_LEGAL_INFO.inn, "");
		assert.equal(DEFAULT_CLINIC_LEGAL_INFO.ogrn, "");
		assert.equal(DEFAULT_CLINIC_LEGAL_INFO.kpp, "");
		assert.equal(DEFAULT_CLINIC_LEGAL_INFO.okpoCode, "");
		assert.equal(DEFAULT_CLINIC_LEGAL_INFO.chiefDoctorFullName, "");
		assert.equal(DEFAULT_CLINIC_LEGAL_INFO.headNurseFullName, "");
		assert.deepEqual(getCanonicalDentalSuppliers(), []);

		enableDemoShowcaseMode();
		assert.equal(DEFAULT_CLINIC_LEGAL_INFO.inn, "7704456789");
		assert.ok(getCanonicalDentalSuppliers().length >= 5);
	});

	it("3. validateDeliveryResponses fails loud on null/non-object gateway and filters malformed records safely", () => {
		assert.throws(
			() =>
				validateDeliveryResponses({
					gateway: null,
					templates: { templates: [] },
					outbox: { items: [], summary: {} },
					settings: { settings: {} },
					variables: { variables: [] },
					quota: null,
				}),
			/некорректный статус каналов/,
		);

		const parsed = validateDeliveryResponses({
			gateway: { channels: { sms: { configured: true } } },
			templates: {
				templates: [
					{
						id: "tpl-1",
						title: "Напоминание",
						channel: "sms",
						intent: "recall",
						body: "Текст",
						variables: ["patient_name"],
						isActive: true,
					},
					{ bad: true },
				],
			},
			outbox: {
				items: [
					{
						id: "o-1",
						channel: "sms",
						intent: "recall",
						status: "queued",
						recipientAddress: "+79990001122",
						body: "Тест",
						attempts: 0,
						maxAttempts: 3,
						sentAt: null,
						createdAt: "2026-12-22T08:00:00.000Z",
						nextAttemptAt: "2026-12-22T08:01:00.000Z",
						lastErrorClass: null,
						lastErrorMessage: null,
					},
					"broken",
				],
				summary: { sent: 3, failed: "bad" },
			},
			settings: {
				settings: {
					timezone: "Europe/Moscow",
					quietHoursStartMinute: 1260,
					quietHoursEndMinute: 540,
					deferServiceInQuietHours: true,
					blockMarketingInQuietHours: true,
					dailyLimitPerPatient: 2,
					channelFallback: ["whatsapp", "sms"],
					appointmentReminderEnabled: true,
					appointmentReminderLeadHours: [24],
					appointmentReminderWindowMinutes: 15,
				},
			},
			variables: { variables: [{ key: "patient_name", label: "Имя пациента", example: "Анна", phi: false }, { key: "", label: "Пустой" }] },
			quota: { remaining: 12, smsQuotaLimit: 100 },
		});

		assert.equal(parsed.templates.length, 1);
		assert.equal(parsed.outboxItems.length, 1);
		assert.deepEqual(parsed.summary, { sent: 3 });
		assert.equal(parsed.settings?.timezone, "Europe/Moscow");
		assert.equal(parsed.variables.length, 1);
		assert.deepEqual(parsed.quota, { remaining: 12, smsQuotaLimit: 100 });
	});
});
