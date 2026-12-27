/**
 * visionCascadeGuardForwarding.test.ts — Regression test for `visionCascadeClient`
 * organizationId/userId forwarding outside AsyncLocalStorage (`prepareAiOutboundGuard`).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AiPrivacySession, AiQuotaOrganizationRequiredError } from "../privacy/index.js";
import type { PrepareAiOutboundGuardInput, RecordAiUsageInput } from "../privacy/aiQuotaService.js";
import {
	buildVisionCascadeSlotsFromChain,
	callVisionModel,
	runCascade,
} from "../vision/visionCascadeClient.js";

const TEST_ORG_ID = "01950000-0000-7000-8000-0000000000aa";
const TEST_USER_ID = "01950000-0000-7000-8000-0000000000bb";
const TINY_PNG_DATA_URL =
	"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ZkAAAAASUVORK5CYII=";

describe("visionCascadeClient organizationId/userId forwarding outside ALS", () => {
	it("forwards organizationId and userId from buildVisionCascadeSlotsFromChain through runCascade into prepareGuardFn and recordUsageFn", async () => {
		const seenGuards: PrepareAiOutboundGuardInput[] = [];
		const seenUsage: RecordAiUsageInput[] = [];

		const baseSlots = buildVisionCascadeSlotsFromChain({
			chain: {
				provider: "gemini",
				models: ["gemini-3.6-flash"],
				baseUrl: "https://relay.dentecrm.ru/ai-gateway/v1",
				usedSealedRelay: true,
				isByok: true,
				manifestSeq: 2,
			},
			privacyMode: "anonymized_cloud",
			imageCount: 1,
			organizationId: TEST_ORG_ID,
			userId: TEST_USER_ID,
		});
		assert.equal(baseSlots.length, 1);
		assert.equal(baseSlots[0]?.organizationId, TEST_ORG_ID);
		assert.equal(baseSlots[0]?.userId, TEST_USER_ID);

		const slots = baseSlots.map((slot) => ({
			...slot,
			prepareGuardFn: async (input: PrepareAiOutboundGuardInput) => {
				seenGuards.push(input);
				return {
					organizationId: input.organizationId ?? "missing-org",
					userId: input.userId ?? null,
					feature: input.feature ?? "vision_cascade",
					provider: input.provider ?? "google",
					policy: {
						privacyMode: "anonymized_cloud" as const,
						maskPatientPhi: false,
						routingMode: "custom_byok" as const,
						preferredSttProvider: "gemini_live" as const,
					},
					quota: {
						allowed: true,
						isByok: true,
						usedTokens: 0,
						budgetTokens: 1_000_000,
						remainingTokens: 1_000_000,
					},
					isByok: true,
					session: new AiPrivacySession("anonymized_cloud", false),
					releaseReservation: async () => {},
				};
			},
			recordUsageFn: async (usage: RecordAiUsageInput) => {
				seenUsage.push(usage);
			},
			fetchFn: async () =>
				new Response(
					JSON.stringify({
						choices: [
							{
								message: {
									content:
										'{"summary":"Периапикальных изменений в области корней зуба 36 не выявлено.","toothUpdates":[]}',
								},
							},
						],
						usage: { prompt_tokens: 120, completion_tokens: 30 },
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				),
		}));

		const result = await runCascade(
			slots,
			"Опиши прицельный снимок",
			TINY_PNG_DATA_URL,
			undefined,
			20,
		);
		assert.ok(result);
		assert.equal(seenGuards.length, 1);
		assert.equal(seenGuards[0]?.organizationId, TEST_ORG_ID);
		assert.equal(seenGuards[0]?.userId, TEST_USER_ID);
		assert.equal(seenUsage.length, 1);
		assert.equal(seenUsage[0]?.organizationId, TEST_ORG_ID);
		assert.equal(seenUsage[0]?.userId, TEST_USER_ID);
	});

	it("fails closed with AiQuotaOrganizationRequiredError when callVisionModel is invoked outside ALS without organizationId", async () => {
		await assert.rejects(
			() =>
				callVisionModel(
					{
						provider: "gemini",
						model: "gemini-3.6-flash",
						isByok: true,
						fetchFn: async () => {
							throw new Error("Network must never be called without organizationId");
						},
					},
					"AIzaSySynthKeyOnlyForUnitTest",
					"Опиши снимок",
					TINY_PNG_DATA_URL,
				),
			AiQuotaOrganizationRequiredError,
		);
	});
});
