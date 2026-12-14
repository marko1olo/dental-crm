/**
 * apps/web/src/tests/denteAuthHeadersPriority.test.ts
 *
 * Unit-тесты приоритета авторизации `staffToken || clinicToken` и защиты от
 * лишнего `x-dente-admin-secret` в клинических хелперах.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
	getDenteAuthHeaders,
} from "../lib/denteRequestHeaders";
import {
	clearInMemoryStorageCache,
	resetInMemoryAuthTokens,
} from "../lib/safeLocalStorage";
import { auth } from "../utils/AuthOnboardingHelpers";

const backingStore = new Map<string, string>();
const mockStorage = {
	getItem: (key: string) => backingStore.get(key) ?? null,
	setItem: (key: string, value: string) => {
		backingStore.set(key, value);
	},
	removeItem: (key: string) => {
		backingStore.delete(key);
	},
	clear: () => {
		backingStore.clear();
	},
};

function installMemoryLocalStorage(initial: Record<string, string> = {}) {
	backingStore.clear();
	for (const [k, v] of Object.entries(initial)) {
		backingStore.set(k, v);
	}
	clearInMemoryStorageCache();
	resetInMemoryAuthTokens();
	Object.defineProperty(globalThis, "localStorage", {
		value: mockStorage,
		configurable: true,
		writable: true,
	});
	return backingStore;
}

describe("Web request auth headers (staffToken || clinicToken SSOT)", () => {
	const prevLocalStorage = Object.getOwnPropertyDescriptor(
		globalThis,
		"localStorage",
	);

	beforeEach(() => {
		installMemoryLocalStorage();
	});

	afterEach(() => {
		if (prevLocalStorage) {
			Object.defineProperty(globalThis, "localStorage", prevLocalStorage);
		} else {
			Reflect.deleteProperty(globalThis, "localStorage");
		}
	});

	test("prefers staffToken over clinicToken in Authorization Bearer", () => {
		installMemoryLocalStorage({
			dente_clinic_token: "clinic-tok-111",
			dente_staff_token: "staff-tok-222",
		});

		const headers = getDenteAuthHeaders({ Accept: "application/json" });
		assert.equal(headers["x-dente-clinic-token"], "clinic-tok-111");
		assert.equal(headers["x-dente-staff-token"], "staff-tok-222");
		assert.equal(headers.Authorization, "Bearer staff-tok-222");
		assert.equal(headers["x-dente-admin-secret"], undefined);
	});

	test("falls back to clinicToken when staffToken is absent", () => {
		installMemoryLocalStorage({
			dente_clinic_token: "clinic-only-333",
		});

		const headers = denteClinicalReadHeaders();
		assert.equal(headers["x-dente-clinic-token"], "clinic-only-333");
		assert.equal(headers["x-dente-staff-token"], undefined);
		assert.equal(headers.Authorization, "Bearer clinic-only-333");
	});

	test("AuthOnboardingHelpers.auth clinical helpers preserve staffToken and omit admin-secret by default", () => {
		installMemoryLocalStorage({
			dente_clinic_token: "clinic-tok-444",
			dente_staff_token: "staff-tok-555",
		});

		const readHeaders = auth.denteClinicalReadHeaders();
		assert.equal(readHeaders["x-dente-clinic-token"], "clinic-tok-444");
		assert.equal(readHeaders["x-dente-staff-token"], "staff-tok-555");
		assert.equal(readHeaders.Authorization, "Bearer staff-tok-555");
		assert.equal(readHeaders["x-dente-admin-secret"], undefined);

		const mutHeaders = auth.denteClinicalMutationHeaders();
		assert.equal(mutHeaders["Content-Type"], "application/json");
		assert.equal(mutHeaders["x-dente-staff-token"], "staff-tok-555");
		assert.equal(mutHeaders.Authorization, "Bearer staff-tok-555");
		assert.equal(mutHeaders["x-dente-admin-secret"], undefined);
	});

	test("auth helpers always use staffToken || clinicToken Bearer and never attach x-dente-admin-secret", () => {
		installMemoryLocalStorage({
			dente_clinic_token: "clinic-tok-666",
			dente_staff_token: "staff-tok-777",
		});

		const readWithLegacyArg = auth.denteClinicalReadHeaders({}, "legacy-secret-ignored");
		assert.equal(readWithLegacyArg["x-dente-admin-secret"], undefined);
		assert.equal(readWithLegacyArg.Authorization, "Bearer staff-tok-777");

		const mutWithLegacyArg = auth.denteClinicalMutationHeaders({}, "legacy-secret-ignored");
		assert.equal(mutWithLegacyArg["x-dente-admin-secret"], undefined);
		assert.equal(mutWithLegacyArg.Authorization, "Bearer staff-tok-777");

		const mut = denteClinicalMutationHeaders();
		assert.equal(mut["x-dente-admin-secret"], undefined);
	});
});
