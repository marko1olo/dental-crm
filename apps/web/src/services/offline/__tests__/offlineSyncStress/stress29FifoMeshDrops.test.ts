import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { enqueueOfflineMutation, getPendingOfflineMutations, offlineSyncService } from "../../index";
import { buildSyncBatchSuccessResponse, createMockFetch, setupStressTestEnv } from "./testEnvironment";

describe("STRESS 29: 50 concurrent offline mutations FIFO order", () => {
	let env: ReturnType<typeof setupStressTestEnv>;
	beforeEach(() => { env = setupStressTestEnv(); });
	afterEach(() => { env.cleanup(); });

	test("Strict FIFO order and 0% data loss under chaotic Wi-Fi packet drops", async () => {
		const orgId = "org-chaotic-wifi-29";
		const domainTypes = ["visit", "odontogram", "payment", "appointment", "patient"] as const;
		const totalMutations = 50;

		for (let i = 1; i <= totalMutations; i++) {
			const domain = domainTypes[(i - 1) % domainTypes.length] ?? "visit";
			await enqueueOfflineMutation({
				entityType: domain,
				entityId: `entity_${domain}_29_${i}`,
				action: "create",
				payload: { seqIndex: i, domain },
				organizationId: orgId,
			});
		}

		let attemptCounter = 0;
		const serverReceivedSeqOrder: number[] = [];

		const chaoticWifiFetchImpl = createMockFetch(async (_url, init) => {
			attemptCounter++;

			if (attemptCounter === 1) throw new TypeError("Wi-Fi packet dropped");
			if (attemptCounter === 2) return new Response(JSON.stringify({ error: "HTTP 503" }), { status: 503 });
			if (attemptCounter === 3) return new Response(JSON.stringify({ error: "HTTP 429" }), { status: 429 });

			return buildSyncBatchSuccessResponse(init, {
				onMutation: (m) => {
					const seqIndex = m.payload["seqIndex"];
					if (typeof seqIndex === "number") {
						serverReceivedSeqOrder.push(seqIndex);
					}
				},
			});
		});

		const drainResult = await offlineSyncService.drainOutbox({
			batchSize: 10, maxRetries: 4, baseBackoffMs: 20, maxBackoffMs: 100, jitter: false,
			organizationId: orgId, fetchImpl: chaoticWifiFetchImpl,
		});

		assert.strictEqual(drainResult.appliedCount, totalMutations);
		assert.strictEqual(serverReceivedSeqOrder.length, totalMutations);
		for (let i = 0; i < totalMutations; i++) {
			assert.strictEqual(serverReceivedSeqOrder[i], i + 1);
		}

		const remaining = await getPendingOfflineMutations({ organizationId: orgId });
		assert.strictEqual(remaining.length, 0);
	});
});
