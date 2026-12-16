/**
 * Тест сессионной безопасности (S64): токен хранится ЕДИНСТВЕННОЙ копией в
 * localStorage. JS-cookie токенов запрещены (XSS-кража сессии, 365 дней без
 * HttpOnly/Secure в легаси-сборках), IndexedDB-дубль не пишется. Легаси-cookie,
 * оставшаяся от прежних сборок, активно сносится при чтении/записи токена.
 */

import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	readDenteClinicToken,
	readDenteStaffToken,
	resetInMemoryAuthTokens,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
	safeGetCookie,
	safeSetCookie,
	safeDeleteCookie,
	clearInMemoryStorageCache,
} from "../lib/safeLocalStorage.js";

describe("Session Security: Single-Tier Token Storage, No JS-Cookie Duplication (S64)", () => {
	// Имитируем окружение браузера с document.cookie
	let mockCookieStore = "";

	beforeEach(() => {
		clearInMemoryStorageCache();
		resetInMemoryAuthTokens();
		mockCookieStore = "";

		// Создаем mock document.cookie, если document не определен в Node.js
		if (typeof globalThis.document === "undefined") {
			(globalThis as any).document = {};
		}

		Object.defineProperty(globalThis.document, "cookie", {
			configurable: true,
			get: () => mockCookieStore,
			set: (val: string) => {
				const parts = val.split(";");
				const [kv] = parts;
				if (!kv) return;
				const [key, value] = kv.split("=");
				if (parts.some((p) => p.includes("expires=Thu, 01 Jan 1970"))) {
					// удаление
					const list = mockCookieStore.split("; ").filter((c) => !c.startsWith(`${key}=`));
					mockCookieStore = list.join("; ");
				} else {
					const list = mockCookieStore.split("; ").filter((c) => c && !c.startsWith(`${key}=`));
					list.push(`${key}=${value}`);
					mockCookieStore = list.join("; ");
				}
			},
		});
	});

	it("safeSetCookie, safeGetCookie и safeDeleteCookie корректно работают для не-токеновых ключей", () => {
		safeSetCookie("test_cookie", "secret_value_123");
		assert.equal(safeGetCookie("test_cookie"), "secret_value_123");

		safeDeleteCookie("test_cookie");
		assert.equal(safeGetCookie("test_cookie"), null);
	});

	it("запись staff/clinic токена НЕ создаёт JS-cookie — единственная копия в localStorage", () => {
		safeLocalStorageSetItem(DENTE_CLINIC_TOKEN_KEY, "clinic-token-xyz-777", true);

		assert.equal(safeGetCookie(DENTE_CLINIC_TOKEN_KEY), null);
		assert.equal(mockCookieStore.includes("dente_clinic_token"), false);
		assert.equal(readDenteClinicToken(), "clinic-token-xyz-777");

		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "staff-token-xyz-777", true);
		assert.equal(safeGetCookie(DENTE_STAFF_TOKEN_KEY), null);
		assert.equal(mockCookieStore.includes("dente_staff_token"), false);
		assert.equal(readDenteStaffToken(), "staff-token-xyz-777");
	});

	it("легаси-cookie токена от прежней сборки сносится при чтении через cookie-канал", () => {
		// Симулируем легаси-состояние: cookie записана напрямую, минуя guard
		mockCookieStore = `${DENTE_STAFF_TOKEN_KEY}=legacy-staff-token; ${DENTE_CLINIC_TOKEN_KEY}=legacy-clinic-token`;

		// Чтение через safeGetCookie обязано снести легаси-куку и не вернуть токен
		assert.equal(safeGetCookie(DENTE_STAFF_TOKEN_KEY), null);
		assert.equal(mockCookieStore.includes("dente_staff_token"), false);
		assert.equal(safeGetCookie(DENTE_CLINIC_TOKEN_KEY), null);
		assert.equal(mockCookieStore.includes("dente_clinic_token"), false);
	});

	it("запись токена через safeSetCookie отказана и сносит легаси-куку", () => {
		mockCookieStore = `${DENTE_CLINIC_TOKEN_KEY}=legacy-token`;

		const written = safeSetCookie(DENTE_CLINIC_TOKEN_KEY, "fresh-evil-token");
		assert.equal(written, false);
		assert.equal(mockCookieStore.includes("dente_clinic_token"), false);
	});

	it("токен читается из localStorage после очистки in-memory кэша (без cookie-фолбэка)", () => {
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "resilient-staff-token", true);
		safeLocalStorageSetItem(DENTE_CLINIC_TOKEN_KEY, "resilient-clinic-token", true);

		clearInMemoryStorageCache();
		resetInMemoryAuthTokens();
		if (typeof globalThis.localStorage !== "undefined") {
			// localStorage жив — токены восстанавливаются из него
			assert.equal(readDenteStaffToken(), "resilient-staff-token");
			assert.equal(readDenteClinicToken(), "resilient-clinic-token");
		}
	});

	it("явный safeLocalStorageRemoveItem не оставляет cookie-хвостов токена", () => {
		safeLocalStorageSetItem(DENTE_CLINIC_TOKEN_KEY, "token-to-delete", true);

		safeLocalStorageRemoveItem(DENTE_CLINIC_TOKEN_KEY);
		assert.equal(safeGetCookie(DENTE_CLINIC_TOKEN_KEY), null);
		assert.equal(readDenteClinicToken(), "");
	});
});
