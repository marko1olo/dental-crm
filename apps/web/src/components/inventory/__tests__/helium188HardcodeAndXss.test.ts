import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { validateDeliveryResponses } from "../../communications/deliveryConsole/useDeliveryDataFetch.js";
import { enableDemoShowcaseMode, setRuntimeDemoMode } from "../../../utils/demoModeEngine.js";
import { getCanonicalDentalSuppliers } from "../acceptanceWaybills/acceptanceCanonicalSuppliers.js";
import {
	DEFAULT_CLINIC_LEGAL_INFO,
	EMPTY_CLINIC_LEGAL_INFO,
	getDefaultClinicLegalInfo,
} from "../writeoff/presets/clinicLegalInfo.js";

afterEach(() => {
	setRuntimeDemoMode(null);
});

describe("Helium-188: Zero prod hardcodes and delivery response validation", () => {
	it("1. clinicLegalInfo and acceptanceCanonicalSuppliers expose zero fake requisites outside demo mode", () => {
		setRuntimeDemoMode(false);
		assert.deepEqual(getDefaultClinicLegalInfo(), EMPTY_CLINIC_LEGAL_INFO);
		assert.equal(DEFAULT_CLINIC_LEGAL_INFO.clinicNameRu, "");
		assert.equal(DEFAULT_CLINIC_LEGAL_INFO.inn, "");
		assert.equal(DEFAULT_CLINIC_LEGAL_INFO.ogrn, "");
		assert.equal(DEFAULT_CLINIC_LEGAL_INFO.kpp, "");
		assert.equal(DEFAULT_CLINIC_LEGAL_INFO.okpoCode, "");
		assert.equal(DEFAULT_CLINIC_LEGAL_INFO.chiefDoctorFullName, "");
		assert.equal(DEFAULT_CLINIC_LEGAL_INFO.chiefDoctorPosition, "");
		assert.equal(DEFAULT_CLINIC_LEGAL_INFO.headNurseFullName, "");
		assert.equal(DEFAULT_CLINIC_LEGAL_INFO.headNursePosition, "");
		assert.deepEqual(getCanonicalDentalSuppliers(), []);

		enableDemoShowcaseMode();
		assert.equal(DEFAULT_CLINIC_LEGAL_INFO.inn, "7704456789");
		assert.ok(getCanonicalDentalSuppliers().length >= 5);
	});

	it("2. validateDeliveryResponses fails loud on null/non-object gateway and filters malformed records safely", () => {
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
