import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import {
	deleteForm043Draft,
	deleteOdontogramDraft,
	enqueueOfflineMutation,
	loadForm043Draft,
	loadOdontogramDraft,
	resetOfflineDbConnection,
	saveForm043Draft,
	saveOdontogramDraft,
} from "../../index";
import { setupStressTestEnv } from "./testEnvironment";

describe("STRESS 21: IndexedDB QuotaExceededError fallback", () => {
	let env: ReturnType<typeof setupStressTestEnv>;
	beforeEach(() => { env = setupStressTestEnv(); });
	afterEach(() => { env.cleanup(); });

	test("Seamless fallback to LocalStorage & memory buffer with 0% data loss", async () => {
		const orgId = "org-quota-test-21";
		const patientId = "patient-quota-exhaustion-21";

		const heavyDiary = {
			anamnesis: "Пациент обратился для тотальной реабилитации".repeat(200),
			treatmentDone: "Эндодонтия 16, 17, 26, 27".repeat(200),
		};
		const heavyOdonto = Array.from({ length: 32 }, (_, i) => ({
			toothNumber: 11 + i, state: "Caries", clinicalNotes: `Зуб ${11 + i}`.repeat(50),
		}));

		const prevIndexedDb: unknown = Reflect.get(globalThis, "indexedDB");
		Object.defineProperty(globalThis, "indexedDB", {
			value: {
				open: () => {
					const req = Object.assign(new EventTarget(), {
						error: null as DOMException | null,
						onerror: null as ((ev: Event) => void) | null,
					});
					setTimeout(() => {
						req.error = new DOMException("The quota has been exceeded.", "QuotaExceededError");
						if (typeof req.onerror === "function") req.onerror(new Event("error"));
					}, 10);
					return req;
				},
			},
			configurable: true,
			writable: true,
		});
		resetOfflineDbConnection();

		try {
			const savedDiary = await saveForm043Draft(patientId, heavyDiary, orgId);
			assert.ok(savedDiary);

			const savedOdonto = await saveOdontogramDraft(patientId, heavyOdonto, orgId);
			assert.ok(savedOdonto);

			const savedMutation = await enqueueOfflineMutation({
				entityType: "DIARY_043_DRAFT", entityId: patientId, payload: heavyDiary, organizationId: orgId,
			});
			assert.ok(savedMutation);

			const loadedDiary = await loadForm043Draft(patientId, orgId);
			assert.ok(loadedDiary);
			const diaryData =
				typeof loadedDiary.data === "object" && loadedDiary.data !== null
					? Reflect.get(loadedDiary.data, "treatmentDone")
					: undefined;
			assert.strictEqual(diaryData, heavyDiary.treatmentDone);

			const loadedOdonto = await loadOdontogramDraft(patientId, orgId);
			assert.ok(loadedOdonto);
			assert.ok(Array.isArray(loadedOdonto.data));
			assert.strictEqual(loadedOdonto.data.length, 32);

			await deleteForm043Draft(patientId, orgId);
			await deleteOdontogramDraft(patientId, orgId);
			assert.strictEqual(await loadForm043Draft(patientId, orgId), null);
		} finally {
			Object.defineProperty(globalThis, "indexedDB", {
				value: prevIndexedDb,
				configurable: true,
				writable: true,
			});
			resetOfflineDbConnection();
		}
	});
});
