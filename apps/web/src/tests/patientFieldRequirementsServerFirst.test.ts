/**
 * patientFieldRequirementsServerFirst.test.ts
 *
 * R34 FR-6: сохранение настроек обязательности полей — СЕРВЕР-ПЕРВОЕ.
 *
 * ДО фикса: handleSave писал в localStorage ДО запроса и при недоступном
 * сервере оставлял локальную версию + info-toast «сохранены локально» —
 * локальный кэш и БД расходились молча.
 *
 * ПОСЛЕ: persistPatientFieldRequirementsServerFirst пишет в localStorage
 * ТОЛЬКО после подтверждения сервера; при ошибке сервера — throw, кэш не
 * тронут, вызывающий код показывает честную ошибку.
 *
 * Проверка кэша идёт через тот же фасад safeLocalStorageGetItem, которым
 * пишет/читает продакшн-код: safeLocalStorageSetItem кладёт значение в
 * in-memory кэш с дебаунсом на диск, поэтому сырой localStorage стаб
 * значение бы не показал.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	persistPatientFieldRequirementsServerFirst,
	PATIENT_FIELD_REQUIREMENTS_STORAGE_KEY,
} from "../components/patients/patientFieldRequirementsConfig.js";
import { patientFieldRequirementsSchema } from "@dental/shared";
import { safeLocalStorageGetItem } from "../lib/safeLocalStorage";

const REQUIREMENTS = {
	requirePhone: true,
	requireAdvertisingSource: true,
	requireSnils: true,
	requireBirthDate: false,
	requireIdentityDocument: false,
};

const OLD_REQUIREMENTS = {
	requirePhone: true,
	requireAdvertisingSource: false,
	requireSnils: false,
	requireBirthDate: false,
	requireIdentityDocument: false,
};

describe("R34 FR-6: server-first persistence of patient field requirements", () => {
	let originalFetch: typeof globalThis.fetch;

	beforeEach(() => {
		originalFetch = globalThis.fetch;
	});

	afterEach(() => {
		globalThis.fetch = originalFetch;
	});

	it("ПОСЛЕ: успешный PUT → серверный ответ зеркалится в localStorage", async () => {
		globalThis.fetch = (async () => {
			return new Response(JSON.stringify({ success: true, requirements: REQUIREMENTS }), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		}) as typeof globalThis.fetch;

		const persisted = await persistPatientFieldRequirementsServerFirst(REQUIREMENTS);
		assert.deepEqual(persisted, REQUIREMENTS);
		const raw = safeLocalStorageGetItem(PATIENT_FIELD_REQUIREMENTS_STORAGE_KEY);
		assert.ok(raw, "localStorage-зеркало должно содержать значение после успеха сервера");
		const parsed = patientFieldRequirementsSchema.safeParse(JSON.parse(raw));
		assert.ok(parsed.success);
		assert.equal(parsed.data.requireSnils, true);
	});

	it("ПОСЛЕ: недоступный сервер → throw, кэш НЕ обновлён (честная ошибка вместо молчаливого расхождения)", async () => {
		// Сидируем «старое» сохранённое значение тем же продакшн-фасадом записи
		const { savePatientFieldRequirements } = await import("../components/patients/patientFieldRequirementsConfig.js");
		savePatientFieldRequirements(OLD_REQUIREMENTS);

		globalThis.fetch = (async () => {
			throw new Error("network down (server unavailable)");
		}) as typeof globalThis.fetch;

		await assert.rejects(
			() => persistPatientFieldRequirementsServerFirst(REQUIREMENTS),
			/network down/,
		);

		const raw = safeLocalStorageGetItem(PATIENT_FIELD_REQUIREMENTS_STORAGE_KEY);
		assert.ok(raw, "предыдущее значение кэша должно остаться на месте");
		const cached = patientFieldRequirementsSchema.safeParse(JSON.parse(raw));
		assert.ok(cached.success);
		assert.equal(
			cached.data.requireSnils,
			false,
			"кэш не должен обновиться при ошибке сервера",
		);
	});

	it("ПОСЛЕ: HTTP 500 → throw (не глотается), кэш остаётся со старым значением", async () => {
		// Сидируем «старое» сохранённое значение тем же продакшн-фасадом записи
		const { savePatientFieldRequirements } = await import("../components/patients/patientFieldRequirementsConfig.js");
		savePatientFieldRequirements(OLD_REQUIREMENTS);

		globalThis.fetch = (async () => {
			return new Response(JSON.stringify({ error: "InternalServerError" }), {
				status: 500,
				headers: { "content-type": "application/json" },
			});
		}) as typeof globalThis.fetch;

		await assert.rejects(
			() => persistPatientFieldRequirementsServerFirst(REQUIREMENTS),
		);
		const raw = safeLocalStorageGetItem(PATIENT_FIELD_REQUIREMENTS_STORAGE_KEY);
		assert.ok(raw, "старое значение кэша должно остаться на месте");
		const cached = patientFieldRequirementsSchema.safeParse(JSON.parse(raw));
		assert.ok(cached.success);
		assert.equal(
			cached.data.requireSnils,
			false,
			"кэш не должен обновиться при ошибке сервера",
		);
	});
});
