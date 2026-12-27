/**
 * @file packages/shared/src/ai/harnessSync/__tests__/harnessSyncAndModelRegistry.test.ts
 * @description Real SUT + mutation-hardened unit tests (6G) for cross-device Copilot sync,
 * monotonic taint security invariant, HLC LWW convergence, remote Stop,
 * 4-format usage normalizer, and fail-closed RF residency enforcement.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { canonicalJsonStringify, isUuidV7 } from "../../../sync/hashing.js";
import { HybridLogicalClock, formatHlcTimestamp } from "../../../sync/hlc.js";
import {
	MODEL_CAPABILITIES_LIST,
	checkModelResidencyPolicy,
	computeDeltaSinceSeq,
	copilotSyncEventSchema,
	createClientEventMutationId,
	estimateModelCostMicroUsd,
	getModelCapabilities,
	isModelRfCompliant,
	normalizeLegacyRuntimeMode,
	normalizeProviderUsage,
	reduceCopilotEventLog,
	resolveModelCapabilities,
	type CopilotSyncEvent,
	type RuntimeMode,
} from "../index.js";

const ORG_ID = "01950000-0000-7000-8000-000000000001";
const OTHER_ORG_ID = "01950000-0000-7000-8000-000000000099";
const SESSION_ID = "01950000-0000-7000-8000-000000000010";
const RUN_1 = "01950000-0000-7000-8000-000000000101";
const RUN_2 = "01950000-0000-7000-8000-000000000102";
const BASE_MS = Date.UTC(2026, 11, 22, 12, 0, 0);

function makeEventId(seq: number): string {
	return `01950000-0000-7000-8000-${String(seq).padStart(12, "0")}`;
}

function makeHlc(physicalMs: number, logical: number, nodeId: string): string {
	return formatHlcTimestamp({ physicalMs, logical, nodeId });
}

function makeBase(
	seq: number,
	deviceId: string,
	runtimeMode: RuntimeMode,
	hlcTs: string,
	extra?: {
		readonly clientMutationId?: string | undefined;
		readonly runId?: string | undefined;
		readonly taintedLabels?: string[] | undefined;
		readonly usage?: CopilotSyncEvent["usage"] | undefined;
	},
) {
	return {
		id: makeEventId(seq),
		organizationId: ORG_ID,
		sessionId: SESSION_ID,
		seq,
		deviceId,
		runtimeMode,
		hlcTs,
		createdAtIso: new Date(BASE_MS + seq * 1000).toISOString(),
		schemaVersion: 2,
		taintedLabels: extra?.taintedLabels ?? [],
		...(extra?.clientMutationId !== undefined
			? { clientMutationId: extra.clientMutationId }
			: {}),
		...(extra?.runId !== undefined ? { runId: extra.runId } : {}),
		...(extra?.usage !== undefined ? { usage: extra.usage } : {}),
	};
}

describe("harnessSync — cross-device event log reducer", () => {
	it("converges browser -> delta afterSeq -> offline duplicate clientMutationId without double billing", () => {
		const mutId = createClientEventMutationId(BASE_MS);
		assert.equal(isUuidV7(mutId), true);

		const ev1: CopilotSyncEvent = copilotSyncEventSchema.parse({
			...makeBase(1, "desktop-web-1", "web_browser", makeHlc(BASE_MS, 0, "desktop-web-1"), {
				clientMutationId: mutId,
			}),
			eventType: "user_message",
			payload: { content: "Покажи план лечения пациента", source: "text" },
		});
		const ev2: CopilotSyncEvent = copilotSyncEventSchema.parse({
			...makeBase(2, "desktop-web-1", "web_browser", makeHlc(BASE_MS + 100, 0, "desktop-web-1"), {
				runId: RUN_1,
				usage: {
					promptTokens: 5_000,
					cachedPromptTokens: 4_000,
					cacheWriteTokens: 0,
					completionTokens: 200,
					reasoningTokens: 50,
					reasoningIncludedInCompletion: true,
					costMicroUsd: 552,
					modelId: "deepseek-flash",
				},
			}),
			eventType: "assistant_message",
			payload: { content: "План открыт на экране.", modelId: "deepseek-flash" },
		});
		// Offline retry from mobile with the SAME clientMutationId but a higher seq
		const ev3Dup: CopilotSyncEvent = copilotSyncEventSchema.parse({
			...makeBase(3, "mobile-apk-1", "android_capacitor", makeHlc(BASE_MS + 500, 0, "mobile-apk-1"), {
				clientMutationId: mutId,
				usage: {
					promptTokens: 5_000,
					cachedPromptTokens: 0,
					cacheWriteTokens: 0,
					completionTokens: 200,
					reasoningTokens: 0,
					reasoningIncludedInCompletion: true,
					costMicroUsd: 99_999,
				},
			}),
			eventType: "user_message",
			payload: { content: "Покажи план лечения пациента (повтор)", source: "text" },
		});
		const evOtherOrg: CopilotSyncEvent = copilotSyncEventSchema.parse({
			...makeBase(4, "other", "web_browser", makeHlc(BASE_MS + 600, 0, "other")),
			organizationId: OTHER_ORG_ID,
			eventType: "user_message",
			payload: { content: "Чужая клиника", source: "text" },
		});

		const delta = computeDeltaSinceSeq(SESSION_ID, [ev1, ev2, ev3Dup], 1, 10);
		assert.equal(delta.events.length, 2);
		assert.equal(delta.events[0]?.seq, 2);
		assert.equal(delta.events[1]?.seq, 3);
		assert.equal(delta.latestSeq, 3);
		assert.equal(delta.hasMore, false);

		const proj = reduceCopilotEventLog(SESSION_ID, ORG_ID, [ev1, ev2, ev3Dup, evOtherOrg]);
		assert.equal(proj.messages.length, 2);
		assert.equal(proj.messages[0]?.content, "Покажи план лечения пациента");
		assert.equal(proj.ignoredDuplicatesCount, 1);
		assert.equal(proj.totals.promptTokens, 5_000);
		assert.equal(proj.totals.cachedPromptTokens, 4_000);
		assert.equal(proj.totals.costMicroUsd, 552);
		assert.equal(proj.totals.costMicroUsdExact, "552");
	});

	it("produces identical converged projection regardless of out-of-order delivery", () => {
		const hlcA = new HybridLogicalClock("pc-1", BASE_MS);
		const events: CopilotSyncEvent[] = [
			copilotSyncEventSchema.parse({
				...makeBase(1, "pc-1", "desktop_native", formatHlcTimestamp(hlcA.tick(BASE_MS))),
				eventType: "session_meta",
				payload: { title: "Консультация", pinned: true, trustLevel: "balanced" },
			}),
			copilotSyncEventSchema.parse({
				...makeBase(2, "pc-1", "desktop_native", formatHlcTimestamp(hlcA.tick(BASE_MS + 10)), {
					runId: RUN_1,
				}),
				eventType: "run_started",
				payload: { runId: RUN_1, modelId: "deepseek-flash" },
			}),
			copilotSyncEventSchema.parse({
				...makeBase(3, "mobile-1", "android_capacitor", makeHlc(BASE_MS + 20, 0, "mobile-1"), {
					runId: RUN_1,
				}),
				eventType: "run_stopped",
				payload: { runId: RUN_1, requestedByDeviceId: "mobile-1", reason: "Врач нажал Стоп" },
			}),
			copilotSyncEventSchema.parse({
				...makeBase(4, "pc-1", "desktop_native", makeHlc(BASE_MS + 30, 0, "pc-1"), {
					taintedLabels: ["mcp:external_email"],
				}),
				eventType: "tool_result",
				payload: {
					callId: "c1",
					toolName: "mcp_gateway",
					ok: true,
					summary: "Письмо прочитано",
					untrusted: true,
					taintedLabels: ["untrusted_resource"],
				},
			}),
			copilotSyncEventSchema.parse({
				...makeBase(5, "mobile-1", "android_capacitor", makeHlc(BASE_MS + 40, 0, "mobile-1")),
				eventType: "user_message",
				payload: { content: "Добавь заметку", source: "voice" },
			}),
		];

		const forward = reduceCopilotEventLog(SESSION_ID, ORG_ID, events);
		const reversed = reduceCopilotEventLog(SESSION_ID, ORG_ID, [...events].reverse());
		const shuffled = reduceCopilotEventLog(SESSION_ID, ORG_ID, [
			events[3] as CopilotSyncEvent,
			events[0] as CopilotSyncEvent,
			events[4] as CopilotSyncEvent,
			events[2] as CopilotSyncEvent,
			events[1] as CopilotSyncEvent,
		]);

		assert.equal(canonicalJsonStringify(reversed), canonicalJsonStringify(forward));
		assert.equal(canonicalJsonStringify(shuffled), canonicalJsonStringify(forward));
		assert.equal(forward.runStatus, "cancelled");
		assert.deepEqual(forward.taintedLabels, ["mcp:external_email", "untrusted_resource"]);
	});

	it("enforces monotonic taint union — newer session_meta from mobile cannot clear desktop taint", () => {
		const taintEvent: CopilotSyncEvent = copilotSyncEventSchema.parse({
			...makeBase(1, "desktop-1", "desktop_native", makeHlc(BASE_MS, 0, "desktop-1"), {
				taintedLabels: ["mcp:external_pdf"],
			}),
			eventType: "tool_result",
			payload: {
				callId: "call_mcp_1",
				toolName: "mcp_gateway",
				ok: true,
				untrusted: true,
				taintedLabels: ["external_email"],
			},
		});
		const clearAttempt: CopilotSyncEvent = copilotSyncEventSchema.parse({
			...makeBase(2, "mobile-1", "android_capacitor", makeHlc(BASE_MS + 60_000, 5, "mobile-1")),
			eventType: "session_meta",
			payload: {
				title: "Новый заголовок",
				trustLevel: "autonomous",
				taintedLabels: [],
			},
		});
		const extraTaint: CopilotSyncEvent = copilotSyncEventSchema.parse({
			...makeBase(3, "web-1", "web_browser", makeHlc(BASE_MS + 61_000, 0, "web-1")),
			eventType: "tool_result",
			payload: {
				callId: "call_mcp_2",
				toolName: "mcp_gateway",
				ok: true,
				untrusted: true,
				taintedLabels: [],
			},
		});

		const proj = reduceCopilotEventLog(SESSION_ID, ORG_ID, [
			clearAttempt,
			taintEvent,
			extraTaint,
		]);
		assert.equal(proj.title, "Новый заголовок");
		assert.equal(proj.trustLevel, "autonomous");
		assert.deepEqual(proj.taintedLabels, [
			"external_email",
			"mcp:external_pdf",
			"untrusted_tool_output",
		]);
	});

	it("resolves metadata and draft LWW via hlc.ts incl. nodeId tie-breaker, clock-drift clamp, and cleared drafts", () => {
		const tieTitleA: CopilotSyncEvent = copilotSyncEventSchema.parse({
			...makeBase(1, "device-a", "web_browser", makeHlc(BASE_MS, 2, "device-a")),
			eventType: "session_meta",
			payload: { title: "От устройства A" },
		});
		const tieTitleB: CopilotSyncEvent = copilotSyncEventSchema.parse({
			...makeBase(2, "device-b", "android_capacitor", makeHlc(BASE_MS, 2, "device-b")),
			eventType: "session_meta",
			payload: { title: "От устройства B", trustLevel: "confirm_all" },
		});
		// Skewed tablet clock +3 days into the future MUST lose when serverNowMs is passed!
		const skewedFuture: CopilotSyncEvent = copilotSyncEventSchema.parse({
			...makeBase(
				3,
				"skewed-tablet",
				"android_capacitor",
				makeHlc(BASE_MS + 3 * 24 * 60 * 60_000, 0, "skewed-tablet"),
			),
			eventType: "session_meta",
			payload: { title: "Угнано сбитыми часами" },
		});
		const oldDraft: CopilotSyncEvent = copilotSyncEventSchema.parse({
			...makeBase(4, "mobile-1", "android_capacitor", makeHlc(BASE_MS + 100, 0, "mobile-1")),
			eventType: "draft_saved",
			payload: {
				text: "Старый черновик",
				updatedAtIso: new Date(BASE_MS + 100).toISOString(),
				deviceId: "mobile-1",
				hlcTs: makeHlc(BASE_MS + 100, 0, "mobile-1"),
			},
		});
		const clearedDraft: CopilotSyncEvent = copilotSyncEventSchema.parse({
			...makeBase(5, "desktop-1", "desktop_native", makeHlc(BASE_MS + 200, 0, "desktop-1")),
			eventType: "draft_saved",
			payload: {
				text: "",
				cleared: true,
				updatedAtIso: new Date(BASE_MS + 200).toISOString(),
				deviceId: "desktop-1",
				hlcTs: makeHlc(BASE_MS + 200, 0, "desktop-1"),
			},
		});
		const deletedMeta: CopilotSyncEvent = copilotSyncEventSchema.parse({
			...makeBase(6, "desktop-1", "desktop_native", makeHlc(BASE_MS + 300, 0, "desktop-1")),
			eventType: "session_meta",
			payload: { tombstoned: true, deletedAtIso: new Date(BASE_MS + 300).toISOString() },
		});
		const resurrectAttempt: CopilotSyncEvent = copilotSyncEventSchema.parse({
			...makeBase(7, "mobile-1", "android_capacitor", makeHlc(BASE_MS + 400, 0, "mobile-1")),
			eventType: "session_meta",
			payload: { title: "После удаления", tombstoned: false, deletedAtIso: null },
		});

		const proj = reduceCopilotEventLog(
			SESSION_ID,
			ORG_ID,
			[tieTitleB, tieTitleA, skewedFuture, clearedDraft, oldDraft, deletedMeta, resurrectAttempt],
			{ serverNowMs: BASE_MS + 1_000 },
		);
		assert.equal(proj.title, "После удаления");
		assert.equal(proj.trustLevel, "confirm_all");
		assert.equal(proj.pendingDraft, null);
		assert.equal(proj.isDeleted, true);

		const projWithoutResurrect = reduceCopilotEventLog(
			SESSION_ID,
			ORG_ID,
			[tieTitleA, tieTitleB, skewedFuture],
			{ serverNowMs: BASE_MS + 1_000 },
		);
		assert.equal(projWithoutResurrect.title, "От устройства B");
	});

	it("handles global Stop, ignores stale run_finished, prevents out-of-order reopen, and enforces first confirm winner", () => {
		const events: CopilotSyncEvent[] = [
			copilotSyncEventSchema.parse({
				...makeBase(1, "desktop-1", "desktop_native", makeHlc(BASE_MS, 0, "desktop-1"), {
					runId: RUN_1,
				}),
				eventType: "run_started",
				payload: { runId: RUN_1 },
			}),
			copilotSyncEventSchema.parse({
				...makeBase(2, "desktop-1", "desktop_native", makeHlc(BASE_MS + 10, 0, "desktop-1"), {
					runId: RUN_1,
				}),
				eventType: "confirmation_requested",
				payload: { callId: "confirm-1", toolName: "crm_call", args: { action: "pay" } },
			}),
			copilotSyncEventSchema.parse({
				...makeBase(3, "mobile-1", "android_capacitor", makeHlc(BASE_MS + 20, 0, "mobile-1"), {
					runId: RUN_1,
				}),
				eventType: "confirmation_resolved",
				payload: { callId: "confirm-1", decision: "confirmed" },
			}),
			copilotSyncEventSchema.parse({
				...makeBase(4, "desktop-1", "desktop_native", makeHlc(BASE_MS + 25, 0, "desktop-1"), {
					runId: RUN_1,
				}),
				eventType: "confirmation_resolved",
				payload: { callId: "confirm-1", decision: "rejected", rejectionReason: "Duplicate tap" },
			}),
			copilotSyncEventSchema.parse({
				...makeBase(5, "mobile-1", "android_capacitor", makeHlc(BASE_MS + 30, 0, "mobile-1"), {
					runId: RUN_1,
				}),
				eventType: "run_stopped",
				payload: { runId: RUN_1, requestedByDeviceId: "mobile-1" },
			}),
			copilotSyncEventSchema.parse({
				...makeBase(6, "desktop-1", "desktop_native", makeHlc(BASE_MS + 40, 0, "desktop-1"), {
					runId: RUN_1,
					usage: {
						promptTokens: 100,
						cachedPromptTokens: 0,
						cacheWriteTokens: 0,
						completionTokens: 20,
						reasoningTokens: 0,
						reasoningIncludedInCompletion: true,
						costMicroUsd: 40,
					},
				}),
				eventType: "run_finished",
				payload: { runId: RUN_1, status: "completed", toolCallsCount: 1, iterations: 1 },
			}),
		];

		const stopped = reduceCopilotEventLog(SESSION_ID, ORG_ID, events);
		assert.equal(stopped.runStatus, "cancelled");
		assert.equal(stopped.activeRunId, null);
		assert.equal(stopped.ignoredStaleRunEventsCount, 1);
		assert.equal(stopped.ignoredDuplicateConfirmationsCount, 1);
		assert.equal(stopped.pendingConfirmations["confirm-1"]?.status, "confirmed");
		assert.equal(stopped.pendingConfirmations["confirm-1"]?.resolvedByDeviceId, "mobile-1");
		// Usage from late run_finished is still accounted exactly once
		assert.equal(stopped.totals.costMicroUsd, 40);

		// Starting RUN_2 cleanly transitions to running; stale RUN_1 finish is ignored
		const withRun2 = reduceCopilotEventLog(SESSION_ID, ORG_ID, [
			...events,
			copilotSyncEventSchema.parse({
				...makeBase(7, "web-1", "web_browser", makeHlc(BASE_MS + 50, 0, "web-1"), {
					runId: RUN_2,
				}),
				eventType: "run_started",
				payload: { runId: RUN_2 },
			}),
		]);
		assert.equal(withRun2.runStatus, "running");
		assert.equal(withRun2.activeRunId, RUN_2);
	});

	it("tracks exact BigInt cost totals past Number.MAX_SAFE_INTEGER without float drift", () => {
		const bigCost1 = copilotSyncEventSchema.parse({
			...makeBase(1, "pc-1", "desktop_native", makeHlc(BASE_MS, 0, "pc-1"), {
				usage: {
					promptTokens: 10,
					cachedPromptTokens: 0,
					cacheWriteTokens: 0,
					completionTokens: 10,
					reasoningTokens: 0,
					reasoningIncludedInCompletion: true,
					costMicroUsd: Number.MAX_SAFE_INTEGER - 5,
				},
			}),
			eventType: "assistant_message",
			payload: { content: "1" },
		});
		const bigCost2 = copilotSyncEventSchema.parse({
			...makeBase(2, "pc-1", "desktop_native", makeHlc(BASE_MS + 1, 0, "pc-1"), {
				usage: {
					promptTokens: 10,
					cachedPromptTokens: 0,
					cacheWriteTokens: 0,
					completionTokens: 10,
					reasoningTokens: 0,
					reasoningIncludedInCompletion: true,
					costMicroUsd: 20,
				},
			}),
			eventType: "assistant_message",
			payload: { content: "2" },
		});
		const proj = reduceCopilotEventLog(SESSION_ID, ORG_ID, [bigCost1, bigCost2]);
		assert.equal(proj.totals.costMicroUsd, Number.MAX_SAFE_INTEGER);
		assert.equal(
			proj.totals.costMicroUsdExact,
			(BigInt(Number.MAX_SAFE_INTEGER - 5) + 20n).toString(),
		);
	});
});

describe("harnessSync — modelCapabilitiesRegistry & normalizeProviderUsage", () => {
	it("normalizes all 4 provider usage formats without double-counting cache or reasoning", () => {
		const deepseek = normalizeProviderUsage({
			prompt_tokens: 10_000,
			prompt_cache_hit_tokens: 9_000,
			prompt_cache_miss_tokens: 1_000,
			completion_tokens: 500,
			completion_tokens_details: { reasoning_tokens: 300 },
			total_tokens: 10_500,
		});
		assert.equal(deepseek.ok, true);
		assert.equal(deepseek.format, "deepseek");
		assert.equal(deepseek.totalPromptTokens, 10_000);
		assert.equal(deepseek.cachedPromptTokens, 9_000);
		assert.equal(deepseek.uncachedPromptTokens, 1_000);
		assert.equal(deepseek.completionTokens, 500);
		assert.equal(deepseek.reasoningTokens, 300);
		assert.equal(deepseek.reasoningIncludedInCompletion, true);
		assert.equal(deepseek.hadMalformedFields, false);

		const openai = normalizeProviderUsage({
			usage: {
				prompt_tokens: 8_000,
				prompt_tokens_details: { cached_tokens: 6_000 },
				completion_tokens: 400,
				completion_tokens_details: { reasoning_tokens: 150 },
			},
		});
		assert.equal(openai.format, "openai");
		assert.equal(openai.totalPromptTokens, 8_000);
		assert.equal(openai.cachedPromptTokens, 6_000);
		assert.equal(openai.uncachedPromptTokens, 2_000);
		assert.equal(openai.reasoningTokens, 150);

		const gemini = normalizeProviderUsage({
			usageMetadata: {
				promptTokenCount: 12_000,
				cachedContentTokenCount: 10_000,
				candidatesTokenCount: 300,
				thoughtsTokenCount: 700,
				totalTokenCount: 13_000,
			},
		});
		assert.equal(gemini.format, "gemini");
		assert.equal(gemini.totalPromptTokens, 12_000);
		assert.equal(gemini.cachedPromptTokens, 10_000);
		assert.equal(gemini.uncachedPromptTokens, 2_000);
		assert.equal(gemini.completionTokens, 300);
		assert.equal(gemini.reasoningTokens, 700);
		assert.equal(gemini.reasoningIncludedInCompletion, false);
		assert.equal(gemini.totalTokens, 13_000);

		// Anthropic input_tokens EXCLUDES cache_read and cache_creation!
		const anthropic = normalizeProviderUsage({
			usage: {
				input_tokens: 500,
				cache_read_input_tokens: 4_000,
				cache_creation_input_tokens: 1_000,
				output_tokens: 250,
			},
		});
		assert.equal(anthropic.format, "anthropic");
		assert.equal(anthropic.totalPromptTokens, 5_500);
		assert.equal(anthropic.cachedPromptTokens, 4_000);
		assert.equal(anthropic.cacheWriteTokens, 1_000);
		assert.equal(anthropic.uncachedPromptTokens, 500);
		assert.equal(anthropic.totalTokens, 5_750);
	});

	it("sanitizes corrupt, negative, string, NaN, and oversized cache fields safely (zero NaN)", () => {
		const malformed = normalizeProviderUsage({
			prompt_tokens: 1_000,
			prompt_cache_hit_tokens: 5_000,
			completion_tokens: Number.NaN,
			reasoning_tokens: -42,
			total_tokens: "1000",
		});
		assert.equal(malformed.ok, true);
		assert.equal(malformed.hadMalformedFields, true);
		assert.equal(malformed.cachedPromptTokens, 1_000);
		assert.equal(malformed.uncachedPromptTokens, 0);
		assert.equal(malformed.completionTokens, 0);
		assert.equal(malformed.reasoningTokens, 0);
		assert.ok(Number.isFinite(malformed.totalTokens));
		assert.ok(malformed.warnings.length >= 3);

		const invalidRoot = normalizeProviderUsage("corrupt");
		assert.equal(invalidRoot.ok, false);
		assert.equal(invalidRoot.format, "unknown");
		assert.equal(invalidRoot.totalPromptTokens, 0);
	});

	it("calculates DeepSeek off-peak vs peak and Gemini 4 separate thoughts accurately", () => {
		// Tuesday 02:30 UTC (off-peak window 01:00-04:00)
		const offPeakTs = Date.UTC(2026, 11, 22, 2, 30, 0);
		// Tuesday 12:30 UTC (peak)
		const peakTs = Date.UTC(2026, 11, 22, 12, 30, 0);
		const dsOff = estimateModelCostMicroUsd({
			modelId: "deepseek-flash",
			promptTokens: 1_000_000,
			cachedPromptTokens: 900_000,
			completionTokens: 100_000,
			reasoningTokens: 50_000,
			timestampMs: offPeakTs,
		});
		const dsPeak = estimateModelCostMicroUsd({
			modelId: "deepseek-flash",
			promptTokens: 1_000_000,
			cachedPromptTokens: 900_000,
			completionTokens: 100_000,
			reasoningTokens: 50_000,
			timestampMs: peakTs,
		});
		// Off-peak: 100k * $0.15/M + 900k * $0.003/M + 100k * $0.60/M = 15_000 + 2_700 + 60_000 = 77_700
		assert.equal(dsOff, 77_700);
		assert.equal(dsPeak, 155_400);

		const geminiCost = estimateModelCostMicroUsd({
			modelId: "gemini-4-hydrogen",
			promptTokens: 100_000,
			cachedPromptTokens: 0,
			completionTokens: 10_000,
			reasoningTokens: 20_000,
		});
		// 100k * $1.50/M + (10k + 20k) * $7.50/M = 150_000 + 225_000 = 375_000
		assert.equal(geminiCost, 375_000);
		assert.equal(
			estimateModelCostMicroUsd({
				modelId: "nonexistent-model",
				promptTokens: 100,
				completionTokens: 100,
			}),
			null,
		);
	});

	it("blocks foreign, prefixed, and unknown models under rf_only (fail-closed)", () => {
		const blocked = [
			"deepseek-flash",
			"DeepSeek-Flash",
			"deepseek/deepseek-flash",
			"deepseek/deepseek-v4-pro",
			"deepseek/deepseek-v4.1-flash-1214",
			"openai/gpt-oss-120b",
			"qwen/qwen3.8-27b",
			"vertex_ai/gemini-3.5-flash-lite",
			"gemini-4-hydrogen",
			"google/gemini-4-hydrogen",
			"qwen/qwen3.5-flash",
			"qwen/qwen3.6-plus",
			"z-ai/glm-5",
			"moonshotai/kimi-k2",
			"qwen2.5-vl:7b",
			"openrouter/yandexgpt",
			"openrouter/yandexgpt-lite",
			"proxy/gigachat",
			"proxy/GigaChat-2",
			"openai/whisper-large-v3-turbo-int8",
			"unknown-model",
		];
		for (const model of blocked) {
			const res = checkModelResidencyPolicy(model, "rf_only");
			assert.equal(res.allowed, false, `Expected ${model} blocked under rf_only`);
			assert.equal(isModelRfCompliant(model), false);
		}
		for (const rfAllowed of [
			"yandexgpt",
			"yandexgpt-lite",
			"gigachat",
			"GigaChat-2",
			"GigaChat-2-Max",
			"silero-vad-v5",
			"gigaam-v3-e2e-ctc-int8",
			"whisper-large-v3-turbo-int8",
		]) {
			assert.equal(checkModelResidencyPolicy(rfAllowed, "rf_only").allowed, true);
			assert.equal(isModelRfCompliant(rfAllowed), true);
		}
		assert.equal(checkModelResidencyPolicy("deepseek/deepseek-flash", "standard").allowed, true);
		assert.equal(getModelCapabilities("DeepSeek-Flash")?.provider, "deepseek");
		assert.equal(MODEL_CAPABILITIES_LIST.length, 43);
		for (const activeModel of [
			"deepseek-v4.1-flash",
			"deepseek/deepseek-v4.1-flash-1214",
			"openai/gpt-oss-120b",
			"qwen/qwen3.8-27b",
			"vertex_ai/gemini-3.5-flash-lite",
			"gpt-6.2-sol",
			"gemini-4-argon",
			"gemini-3.6-flash",
			"gemini-3.7-flash",
			"gemini-3.8-flash",
			"gemini-4-hydrogen",
			"gemini-4-neon",
			"gemini-4-carbon",
			"gemini-3.5-flash",
			"gemini-3.5-flash-lite",
			"gemini-3.1-flash-lite",
			"gemini-3.1-pro-preview",
			"gemini-2.5-pro",
			"gemini-2.5-flash",
			"gemini-2.5-flash-image",
			"gemini-transcribe-live-1",
			"gemini-transcribe-1",
			"gemini-3.5-transcribe-live",
			"gemini-3.5-transcribe",
			"qwen2.5-vl:7b",
			"yandexgpt-lite",
			"GigaChat-2",
			"GigaChat-2-Max",
			"silero-vad-v5",
			"gigaam-v3-e2e-ctc-int8",
			"gigaam-v4-zapformer-int8",
			"moonshine-v2-intl-int8",
			"sensevoice-small-int8",
			"nvidia-parakeet-tdt-v3-int8",
			"whisper-large-v3-turbo-int8",
		]) {
			assert.ok(getModelCapabilities(activeModel), `Missing capability entry for ${activeModel}`);
		}
	});

	it("normalizes legacy runtime mode aliases safely", () => {
		assert.equal(normalizeLegacyRuntimeMode("chairside_tablet"), "android_capacitor");
		assert.equal(normalizeLegacyRuntimeMode("mobile_tablet"), "android_capacitor");
		assert.equal(normalizeLegacyRuntimeMode("DESKTOP_NATIVE"), "desktop_native");
		assert.equal(normalizeLegacyRuntimeMode("bogus_mode"), "web_browser");
		assert.equal(normalizeLegacyRuntimeMode(null), "web_browser");
	});

	it("provides safe conservative fallback profiles for ANY arbitrary/free/self-hosted model", () => {
		const orFree = resolveModelCapabilities("meta-llama/llama-4-scout:free", "openrouter");
		assert.equal(orFree.provider, "openrouter");
		assert.equal(orFree.prefixCacheMode, "none");
		assert.equal(orFree.supportsStrictTools, false);
		assert.equal(orFree.reasoningField, null);
		assert.equal(orFree.rfCompliant, false);
		assert.equal(orFree.costMissMicroUsdPerM, 0);

		const groqFree = resolveModelCapabilities("llama-3.3-70b-versatile", "groq");
		assert.equal(groqFree.provider, "groq");
		assert.equal(groqFree.prefixCacheMode, "none");
		assert.equal(groqFree.supportsStrictTools, false);
		assert.equal(groqFree.reasoningField, null);
		assert.equal(groqFree.rfCompliant, false);

		// Self-hosted WITHOUT explicit RF confirmation MUST fail closed!
		const unconfirmedOllama = resolveModelCapabilities("qwen3:14b", "ollama");
		assert.equal(unconfirmedOllama.provider, "local_self_hosted");
		assert.equal(unconfirmedOllama.rfCompliant, false);

		// Self-hosted WITH explicit verified clinic-LAN confirmation is allowed
		const confirmedVllm = resolveModelCapabilities("qwen3:14b", "vllm", {
			localSelfHostedConfirmedRf: true,
		});
		assert.equal(confirmedVllm.provider, "local_self_hosted");
		assert.equal(confirmedVllm.rfCompliant, true);
		assert.equal(confirmedVllm.prefixCacheMode, "none");
		assert.equal(confirmedVllm.supportsStrictTools, false);
		assert.equal(confirmedVllm.reasoningField, null);

		// Spoofed foreign alias cannot elevate to rfCompliant
		const spoofedLocal = resolveModelCapabilities("ollama/yandexgpt", "openai_compat", {
			localSelfHostedConfirmedRf: true,
		});
		assert.equal(spoofedLocal.rfCompliant, false);

		// Known registry model still resolves exact rich capabilities
		const exactDs = resolveModelCapabilities("DeepSeek-Flash");
		assert.equal(exactDs.prefixCacheMode, "auto_disk");
		assert.equal(exactDs.supportsStrictTools, true);
		assert.equal(exactDs.reasoningField, "reasoning_content");
		assert.equal(exactDs.rfCompliant, false);
	});
});
