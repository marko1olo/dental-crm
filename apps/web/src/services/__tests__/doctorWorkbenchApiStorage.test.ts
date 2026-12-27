import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { resolveDoctorUuid } from "../doctorWorkbenchApi.js";
import { resolveHygieneOrganizationId } from "../../components/hygiene/hygieneCatalogData.js";

function createMemoryStorage(): Storage {
	const map = new Map<string, string>();
	return {
		get length() {
			return map.size;
		},
		clear() {
			map.clear();
		},
		getItem(key: string) {
			return map.has(key) ? (map.get(key) ?? null) : null;
		},
		key(index: number) {
			return Array.from(map.keys())[index] ?? null;
		},
		removeItem(key: string) {
			map.delete(key);
		},
		setItem(key: string, value: string) {
			map.set(key, String(value));
		},
	};
}

describe("doctorWorkbenchApi resolveDoctorUuid & hygiene orgScope (Wave 4)", () => {
	const origWindow = globalThis.window;
	const origLocal = globalThis.localStorage;
	let mockLocal: Storage;

	beforeEach(() => {
		mockLocal = createMemoryStorage();
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: { localStorage: mockLocal },
		});
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			writable: true,
			value: mockLocal,
		});
	});

	afterEach(() => {
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: origWindow,
		});
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			writable: true,
			value: origLocal,
		});
	});

	it("returns explicit valid UUID directly without consulting storage", () => {
		const validUuid = "11111111-2222-4333-8444-555555555555";
		mockLocal.setItem("dente_cached_active_staff_user", "{broken json");
		assert.equal(resolveDoctorUuid(validUuid), validUuid);
	});

	it("resolves doctor UUID from SSOT dente_cached_active_staff_user and ignores legacy dente_user_id", () => {
		const cachedUuid = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
		mockLocal.setItem("dente_user_id", "99999999-9999-4999-8999-999999999999");
		assert.equal(resolveDoctorUuid("doc-1"), "doc-1");

		mockLocal.setItem(
			"dente_cached_active_staff_user",
			JSON.stringify({ id: cachedUuid, role: "doctor" }),
		);
		assert.equal(resolveDoctorUuid("doc-1"), cachedUuid);
	});

	it("handles corrupted JSON, missing id, and invalid UUID safely without throwing", () => {
		mockLocal.setItem("dente_cached_active_staff_user", "{not-json");
		assert.equal(resolveDoctorUuid("doc-placeholder"), "doc-placeholder");

		mockLocal.setItem("dente_cached_active_staff_user", JSON.stringify({ role: "doctor" }));
		assert.equal(resolveDoctorUuid("doc-placeholder"), "doc-placeholder");

		mockLocal.setItem("dente_cached_active_staff_user", JSON.stringify({ id: "not-a-uuid" }));
		assert.equal(resolveDoctorUuid("doc-placeholder"), "doc-placeholder");
	});

	it("resolveHygieneOrganizationId delegates to SSOT orgScope and ignores legacy dente_session_auth", () => {
		mockLocal.setItem("dente_session_auth", JSON.stringify({ organizationId: "legacy-org" }));
		assert.equal(resolveHygieneOrganizationId(), null);
		assert.equal(resolveHygieneOrganizationId("explicit-org"), "explicit-org");

		mockLocal.setItem("dente_organization_id", "org-hyg-1");
		assert.equal(resolveHygieneOrganizationId(), "org-hyg-1");
	});
});
