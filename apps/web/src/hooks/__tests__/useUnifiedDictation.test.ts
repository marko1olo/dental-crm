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
import { useUnifiedDictation } from "../useUnifiedDictation";
import { useSettingsStore } from "../../store/settingsStore";
import { useCopilotStore } from "../../store/copilotStore";
import { AudioStreamTransport, type AudioTransportHost } from "../../services/voice/audioClient/audioStreamTransport";
import { resolveUnifiedAudioClientOptions } from "../../services/voice/audioClient/types";
import { UnifiedAudioClient } from "../../services/voice/UnifiedAudioClient";
import { VoiceOfflineQueue } from "../../services/voice/VoiceOfflineQueue";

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
});
