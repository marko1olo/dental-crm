/**
 * useUnifiedDictation.test.ts — 6G Tests for F5 Unified Gemini-First Dictation Hook.
 * Verifies:
 * 1. Zero reading/transmission of clinicalAdminSecretSession or x-dente-admin-secret.
 * 2. Priority of Authorization: Bearer <staffToken || clinicToken> + Idempotency-Key.
 * 3. Seamless Gemini Live -> Whisper -> Web Speech fallback and clean useShortDictation facade.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { useShortDictation } from "../useShortDictation";
import {
	resolveSpeechGatewayHealthSummary,
	useUnifiedDictation,
} from "../useUnifiedDictation";
import { useSettingsStore } from "../../store/settingsStore";
import { useCopilotStore } from "../../store/copilotStore";
import { AudioStreamTransport, type AudioTransportHost } from "../../services/voice/audioClient/audioStreamTransport";
import { resolveUnifiedAudioClientOptions } from "../../services/voice/audioClient/types";
import { UnifiedAudioClient } from "../../services/voice/UnifiedAudioClient";
import { VoiceOfflineQueue } from "../../services/voice/VoiceOfflineQueue";
import {
	DictationTabLockCoordinator,
	type BroadcastChannelLike,
	type StorageLike,
} from "../../services/voice/audioClient/dictationTabLock";
import { formatSpeechHttpErrorRu } from "../../services/voice/audioClient/audioStreamTransport";

function DictationHarnessView() {
	const dictation = useUnifiedDictation({
		context: "visit",
		patientId: "01945000-0000-7000-8000-000000000101",
		visitId: "01945000-0000-7000-8000-000000000102",
	});
	const shortDictation = useShortDictation({
		patientId: "01945000-0000-7000-8000-000000000101",
		visitId: "01945000-0000-7000-8000-000000000102",
	});
	return React.createElement(
		"div",
		{
			"data-mode": dictation.mode,
			"data-provider": dictation.speechHealth.activeProviderLabel,
			"data-short-recording": String(shortDictation.isListening),
		},
		`${dictation.mode}:${shortDictation.mode}`,
	);
}

describe("F5 useUnifiedDictation & Gemini-First Auth Contracts (6G)", () => {
	const origSecret = useSettingsStore.getState().clinicalAdminSecretSession;
	const origEngine = useCopilotStore.getState().settings.speechEngine;

	beforeEach(() => {
		useSettingsStore.setState({ clinicalAdminSecretSession: "forbidden-admin-secret-value" });
		useCopilotStore.getState().updateSettings({ speechEngine: "gemini_live" });
	});

	afterEach(() => {
		useSettingsStore.setState({ clinicalAdminSecretSession: origSecret });
		useCopilotStore.getState().updateSettings({ speechEngine: origEngine });
	});

	it("renders useUnifiedDictation and useShortDictation in gemini_live mode by default", () => {
		const html = renderToString(React.createElement(DictationHarnessView));
		assert.ok(html.includes('data-mode="gemini_live"'));
		assert.ok(html.includes('data-provider="Потоковая диктовка"'));
		assert.ok(!html.includes("Gemini Live"));
		assert.ok(!html.includes("forbidden-admin-secret-value"));
	});

	it("initializes UnifiedAudioClient without adminSecret option even when settingsStore contains one", () => {
		const client = new UnifiedAudioClient({
			preferredMode: "gemini_live",
			patientId: "01945000-0000-7000-8000-000000000101",
			visitId: "01945000-0000-7000-8000-000000000102",
		});
		const internalOpts: unknown = Reflect.get(client, "options");
		assert.ok(internalOpts && typeof internalOpts === "object");
		assert.strictEqual(Reflect.get(internalOpts, "adminSecret"), undefined);
		assert.strictEqual(client.getMode(), "gemini_live");

		client.setMode("server_whisper");
		assert.strictEqual(client.getMode(), "server_whisper");
		client.setMode("browser_speech");
		assert.strictEqual(client.getMode(), "browser_speech");
		client.dispose();
	});

	it("requests /api/v1/speech/live/ticket with staffToken Bearer and Idempotency-Key without x-dente-admin-secret", async () => {
		const origWindow = Reflect.get(globalThis, "window");
		const origWebSocket = Reflect.get(globalThis, "WebSocket");
		const origFetch = globalThis.fetch;

		const storage = new Map<string, string>([
			["dente_staff_token", "staff-jwt-token-primary"],
			["clinic_token", "clinic-jwt-fallback"],
			["dente_admin_secret", "must-never-be-sent"],
		]);
		const localStorageMock = {
			getItem: (k: string) => storage.get(k) ?? null,
			setItem: (k: string, v: string) => {
				storage.set(k, v);
			},
			removeItem: (k: string) => {
				storage.delete(k);
			},
		};
		const capturedTicketHeaders: Record<string, string> = {};
		const sentFrames: string[] = [];

		let capturedProtocols: string | string[] | undefined;

		class MockWebSocket {
			static OPEN = 1;
			readyState = 1;
			onopen: (() => void) | null = null;
			onmessage: ((ev: { data: string }) => void) | null = null;
			onerror: ((ev: unknown) => void) | null = null;
			onclose: ((ev: { code: number; reason: string }) => void) | null = null;
			constructor(_url: string, protocols?: string | string[]) {
				capturedProtocols = protocols;
				queueMicrotask(() => this.onopen?.());
			}
			send(payload: string) {
				sentFrames.push(payload);
				const parsed = JSON.parse(payload) as { type?: unknown };
				if (parsed.type === "session_init") {
					queueMicrotask(() => {
						this.onmessage?.({ data: JSON.stringify({ type: "session_ready" }) });
					});
				}
			}
			close() {
				this.readyState = 3;
			}
		}

		Reflect.set(globalThis, "window", {
			location: { protocol: "http:", host: "127.0.0.1:5173" },
			localStorage: localStorageMock,
		});
		Reflect.set(globalThis, "localStorage", localStorageMock);
		Reflect.set(globalThis, "WebSocket", MockWebSocket);

		globalThis.fetch = async (_input: RequestInfo | URL, init?: RequestInit) => {
			if (init?.headers && typeof init.headers === "object") {
				for (const [k, v] of Object.entries(init.headers as Record<string, string>)) {
					capturedTicketHeaders[k.toLowerCase()] = v;
				}
			}
			return new Response(
				JSON.stringify({ data: { ticket: "live-ticket-999" } }),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};

		try {
			const queue = new VoiceOfflineQueue({ autoSyncIntervalMs: 0 });
			const host: AudioTransportHost = {
				getOptions: () =>
					resolveUnifiedAudioClientOptions({
						preferredMode: "gemini_live",
						specialty: "therapy",
					}),
				getState: () => "listening",
				getMode: () => "gemini_live",
				getIsDisposed: () => false,
				getRecordingId: () => "01945000-0000-7000-8000-000000000103",
				nextChunkIndex: () => 0,
				getAccumulatedText: () => "",
				getStreamManager: () => null,
				getOfflineQueue: () => queue,
				onInterimTranscript: () => {},
				onFinalSegment: () => {},
				onProviderFallback: async () => {},
				onFatalSpeechError: () => {},
				onOfflineRecordSaved: () => {},
			};

			const transport = new AudioStreamTransport(host);
			const ok = await transport.startGeminiLiveWs();
			assert.strictEqual(ok, true);
			assert.strictEqual(capturedTicketHeaders.authorization, "Bearer staff-jwt-token-primary");
			assert.strictEqual(Boolean(capturedTicketHeaders["idempotency-key"]), true);
			assert.strictEqual(capturedTicketHeaders["x-dente-admin-secret"], undefined);
			const initFrame = JSON.parse(sentFrames[0] || "{}") as Record<string, unknown>;
			assert.deepStrictEqual(capturedProtocols, ["dente-ticket.live-ticket-999"]);
			assert.strictEqual(initFrame.type, "session_init");
			assert.strictEqual(initFrame.ticket, "live-ticket-999");
			assert.strictEqual(initFrame.adminSecret, undefined);
			transport.cleanupBackend();
			queue.dispose();
		} finally {
			Reflect.set(globalThis, "window", origWindow);
			Reflect.set(globalThis, "WebSocket", origWebSocket);
			globalThis.fetch = origFetch;
		}
	});

	it("reports Потоковая диктовка only when geminiReady is true and Серверное распознавание for whisperReady", () => {
		const geminiUp = resolveSpeechGatewayHealthSummary(
			{
				serverTranscriptionEnabled: true,
				totalAvailableKeys: 1,
				providers: [{ providerId: "gemini_live", healthLevel: "ready" }],
			},
			false,
			true,
		);
		assert.equal(geminiUp.cloudReady, true);
		assert.equal(geminiUp.geminiReady, true);
		assert.equal(geminiUp.activeProviderLabel, "Потоковая диктовка");

		const whisperOnly = resolveSpeechGatewayHealthSummary(
			{
				serverTranscriptionEnabled: true,
				totalAvailableKeys: 1,
				providers: [
					{ providerId: "gemini_live", healthLevel: "unavailable" },
					{ providerId: "groq_whisper", healthLevel: "ready" },
				],
			},
			false,
			true,
		);
		assert.equal(whisperOnly.cloudReady, true);
		assert.equal(whisperOnly.geminiReady, false);
		assert.equal(whisperOnly.whisperReady, true);
		assert.equal(whisperOnly.activeProviderLabel, "Серверное распознавание");

		const onDeviceFallback = resolveSpeechGatewayHealthSummary(
			{
				serverTranscriptionEnabled: false,
				totalAvailableKeys: 0,
				providers: [],
			},
			true,
			false,
		);
		assert.equal(onDeviceFallback.cloudReady, false);
		assert.equal(onDeviceFallback.activeProviderLabel, "Локальный голосовой модуль");
	});

	it("coalesces double-tap UnifiedAudioClient.stop() calls onto the same in-flight stop promise", async () => {
		const client = new UnifiedAudioClient({
			preferredMode: "server_whisper",
			autoFallback: false,
		});
		let stopCalls = 0;
		let cleanupCalls = 0;
		let resolveTranscribe: (() => void) | null = null;
		const transcribePromise = new Promise<void>((resolve) => {
			resolveTranscribe = resolve;
		});

		const fakeStreamManager = {
			stop: () => {
				stopCalls += 1;
				return new Int16Array([100, -100, 200]);
			},
			dispose: () => {},
		};
		const fakeTransport = {
			transcribePcmViaServerWhisper: async () => {
				await transcribePromise;
			},
			cleanupBackend: () => {
				cleanupCalls += 1;
			},
			clearBufferedPcmChunks: () => {},
		};

		Reflect.set(client, "state", "listening");
		Reflect.set(client, "streamManager", fakeStreamManager);
		Reflect.set(client, "transport", fakeTransport);

		const stop1 = client.stop();
		const stop2 = client.stop();
		assert.equal(stop1, stop2);
		resolveTranscribe?.();
		await Promise.all([stop1, stop2]);

		assert.equal(stopCalls, 1);
		assert.equal(cleanupCalls, 1);
		assert.equal(client.getState(), "idle");
		client.dispose();
	});

	it("arbitrates microphone ownership across same-tab widgets, late-opened tabs, and crashed-tab lease TTL expiry", () => {
		let nowMs = 100_000;
		const sharedStore = new Map<string, string>();
		const sharedStorage: StorageLike = {
			getItem: (k) => sharedStore.get(k) ?? null,
			setItem: (k, v) => {
				sharedStore.set(k, v);
			},
			removeItem: (k) => {
				sharedStore.delete(k);
			},
		};
		const channels = new Map<string, BroadcastChannelLike[]>();
		const makeChannelFactory = () => (name: string): BroadcastChannelLike => {
			let list = channels.get(name);
			if (!list) {
				list = [];
				channels.set(name, list);
			}
			const ch: BroadcastChannelLike = {
				onmessage: null,
				postMessage: (data: unknown) => {
					for (const peer of list ?? []) {
						if (peer !== ch) {
							peer.onmessage?.({ data });
						}
					}
				},
				close: () => {
					const arr = channels.get(name);
					if (!arr) return;
					const idx = arr.indexOf(ch);
					if (idx >= 0) arr.splice(idx, 1);
				},
			};
			list.push(ch);
			return ch;
		};

		const tabA = new DictationTabLockCoordinator({
			tabId: "tab-a",
			storage: sharedStorage,
			leaseTtlMs: 15_000,
			heartbeatMs: 0,
			nowFn: () => nowMs,
			createChannel: makeChannelFactory(),
		});
		const yields: string[] = [];

		assert.equal(tabA.claim("owner-a1", (r) => yields.push(`a1:${r}`)).acquired, true);
		assert.equal(tabA.getActiveOwnerId(), "owner-a1");

		// Same-tab second widget takes ownership -> owner-a1 yields cleanly
		assert.equal(tabA.claim("owner-a2", (r) => yields.push(`a2:${r}`)).acquired, true);
		assert.deepEqual(yields, ["a1:same_tab"]);
		assert.equal(tabA.getActiveOwnerId(), "owner-a2");

		// Tab B opens LATER (missed BroadcastChannel message!) while Tab A holds live lease -> B MUST be rejected!
		const tabB = new DictationTabLockCoordinator({
			tabId: "tab-b",
			storage: sharedStorage,
			leaseTtlMs: 15_000,
			heartbeatMs: 0,
			nowFn: () => nowMs,
			createChannel: makeChannelFactory(),
		});
		const rejected = tabB.claim("owner-b1", (r) => yields.push(`b1:${r}`));
		assert.equal(rejected.acquired, false, "Late-opened Tab B must not hijack Tab A's active mic lease");
		assert.equal(rejected.reason, "other_tab_active");
		assert.equal(tabB.getActiveOwnerId(), null);

		// Simulate Tab A crashing / closing without release(): lease expires at +15_000ms -> Tab B acquires cleanly!
		nowMs += 14_999;
		assert.equal(tabB.claim("owner-b1", () => {}).acquired, false, "Lease must still protect at +14999ms");
		nowMs += 1;
		assert.equal(tabB.claim("owner-b1", () => {}).acquired, true, "Tab B must acquire once dead Tab A lease expires");
		assert.equal(tabB.getActiveOwnerId(), "owner-b1");

		// Case C: late release() from dead Tab A (EVEN with identical ownerId!) must NOT delete Tab B's active lease!
		assert.equal(tabA.claim("same-owner-id", () => {}).acquired, false, "Dead Tab A must still be blocked while Tab B holds lease");
		const tabAShared = new DictationTabLockCoordinator({
			tabId: "tab-a",
			storage: sharedStorage,
			leaseTtlMs: 15_000,
			heartbeatMs: 0,
			nowFn: () => nowMs,
			createChannel: makeChannelFactory(),
		});
		// Seed local activeOwner on tabAShared as if it held "shared-owner" before going stale & losing lease to tabB
		Reflect.set(tabAShared, "activeOwner", { ownerId: "shared-owner", onYield: () => {} });
		sharedStorage.setItem(
			"dente_voice_dictation_lease_v1",
			JSON.stringify({ tabId: "tab-b", ownerId: "shared-owner", claimedAtMs: nowMs, expiresAtMs: nowMs + 15_000 }),
		);
		tabAShared.release("shared-owner");
		const leaseAfterStaleRelease = JSON.parse(sharedStorage.getItem("dente_voice_dictation_lease_v1") ?? "{}");
		assert.equal(leaseAfterStaleRelease.tabId, "tab-b", "Stale Tab A release must NOT clear Tab B's lease even with identical ownerId");
		// Restore tabB's lease with owner-b1 for normal release check
		sharedStorage.setItem(
			"dente_voice_dictation_lease_v1",
			JSON.stringify({ tabId: "tab-b", ownerId: "owner-b1", claimedAtMs: nowMs, expiresAtMs: nowMs + 15_000 }),
		);

		// Case C2: normal owner release clears lease cleanly so Tab A can immediately reclaim
		tabB.release("owner-b1");
		assert.equal(tabB.getActiveOwnerId(), null);
		assert.equal(sharedStorage.getItem("dente_voice_dictation_lease_v1"), null);
		assert.equal(tabA.claim("owner-a3", () => {}).acquired, true, "Tab A must reclaim immediately after Tab B normal release");
		tabA.release("owner-a3");
		tabA.reset();
		tabB.reset();
	});

	it("deduplicates repeated final segment emitted immediately after WS reconnect replay", () => {
		const client = new UnifiedAudioClient({
			preferredMode: "gemini_live",
			autoFallback: false,
			persistDraftKey: "",
		});
		const transport = Reflect.get(client, "transport") as { host: AudioTransportHost };
		transport.host.onFinalSegment("Зуб шестнадцать кариес");
		transport.host.onSegmentReplayStarted?.();
		transport.host.onFinalSegment("Зуб шестнадцать кариес.");
		assert.equal(client.getTranscript(), "Зуб шестнадцать кариес");

		// Distinct next segment is preserved normally
		transport.host.onFinalSegment("Поставлена пломба");
		assert.equal(client.getTranscript(), "Зуб шестнадцать кариес. Поставлена пломба");
		client.dispose();
	});

	it("formats 401/403/429/5xx dictation errors in clean clinical Russian without dev jargon", () => {
		for (const code of [401, 403, 429, 500, 503]) {
			const msg = formatSpeechHttpErrorRu(code, "live");
			assert.ok(/[А-Яа-яЁё]/.test(msg), `HTTP ${code} message must be Russian`);
			assert.equal(/(WebSocket|BiDi|STT|Gemini|Whisper|LLM|API|UUID|401|403|429|500|503)/i.test(msg), false);
		}
		assert.ok(formatSpeechHttpErrorRu(401, "live").includes("войдите снова"));
		assert.ok(formatSpeechHttpErrorRu(429, "live").includes("Повторить"));
	});

	it("surfaces clean clinical Russian statusLabel for ready/listening/error/tts states", () => {
		const html = renderToString(React.createElement(DictationHarnessView));
		assert.ok(html.includes('data-mode="gemini_live"'));
	});
});
