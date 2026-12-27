import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { clearInMemoryStorageCache } from "../../../lib/safeLocalStorage.js";
import { loadSavedClinicAutoclaves } from "../sanpinCatalogData.js";

describe("Autoclaves zero fake defaults and tenant isolation", () => {
	it("loadSavedClinicAutoclaves returns empty array on Day 1 without inventing fake autoclaves or serial numbers", () => {
		const origWindow = (globalThis as Record<string, unknown>).window;
		try {
			delete (globalThis as Record<string, unknown>).window;
			assert.deepEqual(loadSavedClinicAutoclaves(), []);
			assert.deepEqual(loadSavedClinicAutoclaves("org-empty"), []);

		const store = new Map<string, string>();
		store.set("dente_organization_id", "org-a");
		store.set(
			"dente_clinic_autoclaves:org-a",
			JSON.stringify([
				{
					id: "auto-a1",
					code: "АК-A1",
					brandModelRu: "Паровой автоклав класса B, 22 л",
					serialNumber: "",
					chamberVolumeLiters: 22,
				},
			]),
		);
		store.set(
			"dente_clinic_autoclaves",
			JSON.stringify([
				{
					id: "auto-legacy-leak",
					code: "АК-LEG",
					brandModelRu: "Старый автоклав",
					serialNumber: "",
					chamberVolumeLiters: 18,
				},
			]),
		);
			(globalThis as Record<string, unknown>).window = {
				localStorage: {
					getItem: (key: string) => store.get(key) ?? null,
				},
			};

			const orgA = loadSavedClinicAutoclaves("org-a");
			assert.equal(orgA.length, 1);
			assert.equal(orgA[0]?.id, "auto-a1");
			assert.equal(orgA[0]?.serialNumber, "");
			assert.equal(JSON.stringify(orgA).includes("SN-MEL-88412"), false);
			assert.equal(JSON.stringify(orgA).includes("SN-EUR-99824"), false);

			assert.deepEqual(loadSavedClinicAutoclaves("org-b"), []);
			store.set("dente_organization_id", "org-b");
			clearInMemoryStorageCache();
			assert.deepEqual(loadSavedClinicAutoclaves(), []);
			store.set("dente_organization_id", "org-a");
			clearInMemoryStorageCache();
			assert.equal(loadSavedClinicAutoclaves().length, 1);

			store.set("dente_clinic_autoclaves:org-bad", JSON.stringify([{ broken: true }]));
			assert.deepEqual(loadSavedClinicAutoclaves("org-bad"), []);
		} finally {
			if (origWindow === undefined) {
				delete (globalThis as Record<string, unknown>).window;
			} else {
				(globalThis as Record<string, unknown>).window = origWindow;
			}
		}
	});
});
