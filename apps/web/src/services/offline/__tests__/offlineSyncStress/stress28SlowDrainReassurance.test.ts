import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import {
	deleteForm043Draft,
	deleteOdontogramDraft,
	enqueueOfflineMutation,
	getPendingOfflineMutations,
	loadForm043Draft,
	offlineSyncService,
	saveForm043Draft,
	saveOdontogramDraft,
} from "../../index";
import { buildSyncBatchSuccessResponse, createMockFetch, setupStressTestEnv } from "./testEnvironment";

describe("STRESS 28: Long-running network requests (> 3s)", () => {
	let env: ReturnType<typeof setupStressTestEnv>;
	beforeEach(() => { env = setupStressTestEnv(); });
	afterEach(() => { env.cleanup(); });

	test("Emit slow-drain reassurance without blocking concurrent draft typing", async () => {
		const orgId = "org-slow-drain-28";
		const patientId = "patient-slow-drain-28";

		await enqueueOfflineMutation({
			entityType: "visit", entityId: `visit_${patientId}_1`, action: "update",
			payload: { notes: "Slow network drain test" }, organizationId: orgId,
		});

		const pendingList = await getPendingOfflineMutations({ organizationId: orgId });
		const firstPending = pendingList[0];
		assert.ok(firstPending);
		const expectedMutId = firstPending.mutationId;

		const slowEvents: unknown[] = [];
		const unsubscribe = offlineSyncService.subscribe((evt) => {
			if (evt.type === "slow_drain") slowEvents.push(evt.data);
		});

		try {
			const slowFetchImpl = createMockFetch(async (_url, init) => {
				await new Promise((resolve) => setTimeout(resolve, 3200));
				return buildSyncBatchSuccessResponse(init, {
					onMutation: (m) => {
						assert.strictEqual(m.mutationId, expectedMutId);
					},
				});
			});

			const drainPromise = offlineSyncService.drainOutbox({ organizationId: orgId, fetchImpl: slowFetchImpl });

			const typeStartMs = Date.now();
			await saveForm043Draft(patientId, { complaints: "Пациент не испытывает задержек", diagnosis: "К02.1" });
			await saveOdontogramDraft(patientId, [{ toothNumber: 16, state: "caries" }]);
			const typeElapsedMs = Date.now() - typeStartMs;

			assert.ok(typeElapsedMs < 150);

			const drainResult = await drainPromise;
			assert.strictEqual(drainResult.appliedCount, 1);
			assert.ok(slowEvents.length >= 1);

			const formDraft = await loadForm043Draft<{ complaints: string }>(patientId);
			assert.strictEqual(formDraft?.data.complaints, "Пациент не испытывает задержек");
		} finally {
			unsubscribe();
			await deleteForm043Draft(patientId);
			await deleteOdontogramDraft(patientId);
		}
	});
});
