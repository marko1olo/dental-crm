/**
 * batch589Audit52VoiceCopilotSseContext6G.test.tsx — 6G Regression & Edge-Case Suite
 * for Audit52-RO Frontend P0 fixes:
 * 1. Voice WebSocket handshake accepts `setup_complete` (and `session_ready` / `auth_ok`),
 *    flushes `pcmRingBuffer` before fallback on max reconnects, does NOT resurrect microphone
 *    after Stop during Whisper flush, and falls back on 4002/4029 while connecting.
 * 2. `useUnifiedDictation` preserves already dictated text on `visitId: null -> <uuid>` hydration
 *    for the same `patientId` (and wipes on real patient/visit switch), and re-checks speech health
 *    on `online` / settings change.
 * 3. `useCopilotStream` creates a fresh event handler per `streamRequest` turn (no tracker/liveSteps
 *    leak across turns), passes full-payload hash dedupe (no 120-char prefix collision), forwards
 *    `onTaintedLabelsDetected`/`onSessionResolved`/`onRunStarted`/`onLiveStepsChange`/`onPlanUpdated`,
 *    and shows error toast + retry when `loadProactivePending` fails.
 * 4. `tool_result` with `confirmation_required` creates pending confirmation on BOTH stream handlers
 *    and passes `payload.result` directly into `applyStudioConfigDiffPreview`.
 * 5. Studio helper drops `"caries"` default without explicit `stateCode`, drops `"Клинический протокол СтАР"`,
 *    and restricts `setActiveDiff` strictly to mutating file tools.
 * 6. `readEventStream` normalizes split `\r|\n` chunks, joins multi-line `data:` with `\n`,
 *    cancels reader on abort, and enforces `maxBufferBytes` and `idleTimeoutMs`.
 * 7. `contextStoreReader` removes phantom `staff.find` activeDoctor, reads patient from RQ/workspace
 *    fallback, forwards `additionalContext`, `useCopilotContextBuilder` clears stale tooth nudge
 *    when `!activeTooth` and extracts real ICD-10 code (e.g. `K04.1`), `copilotStreamClient` reads
 *    JSON error body cleanly, and `ShiftOpsAlertsCard` uses `font-sans tabular-nums` + `totalActiveCount`.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTestDashboard } from "../components/schedule/__tests__/scheduleTestFixtures";
import { emitClinicEvent, onClinicEvent } from "../lib/clinicEventBus";
import { denteQueryClient } from "../lib/queryClient";
import { clinicQueryKeys } from "../lib/query/clinicQueryKeys";
import {
	DENTE_STAFF_TOKEN_KEY,
	clearInMemoryStorageCache,
	resetInMemoryAuthTokens,
	safeLocalStorageSetItem,
} from "../lib/safeLocalStorage";
import { useAppStore } from "../store/appStore";
import { useCopilotStore, type ToolExecutionLog } from "../store/copilotStore";
import { usePatientStore } from "../store/patientStore";
import { useActivePatientWorkspaceStore } from "../store/useActivePatientWorkspaceStore";
import { useVisitStore } from "../store/visitStore";
import { AudioStreamTransport, type AudioTransportHost } from "../services/voice/audioClient/audioStreamTransport";
import { resolveUnifiedAudioClientOptions } from "../services/voice/audioClient/types";
import { UnifiedAudioClient } from "../services/voice/UnifiedAudioClient";
import { VoiceOfflineQueue } from "../services/voice/VoiceOfflineQueue";
import { useUnifiedDictation } from "../hooks/useUnifiedDictation";
import {
	hashToolResultSignature,
	registerToolResultDedupe,
	createCopilotSseDedupeTracker,
} from "../components/copilot/stream/copilotStreamProtocol";
import {
	dispatchAppliedProposalToClinicalEvents,
	processCopilotSseEvent,
	type SseProcessState,
} from "../components/copilot/studio/copilotStudioStreamHelpers";
import { createStreamEventHandler } from "../components/copilot/useCopilotModules/copilotStreamEventHandler";
import { readEventStream } from "../components/copilot/useCopilotModules/copilotStreamReader";
import { useCopilotStream } from "../components/copilot/useCopilotModules/useCopilotStream";
import { useCopilotContextBuilder } from "../components/copilot/useCopilotModules/useCopilotContextBuilder";
import {
	getCurrentCopilotUiContext,
} from "../components/copilot/contextSync/contextStoreReader";
import { pickAgentChatUiContextPayload } from "../components/copilot/useCopilotModules/useCopilotActions";
import { streamCopilotChat } from "../components/copilot/client/copilotStreamClient";
import type { CopilotChatMessage } from "../components/copilot/studio/copilotStudioHelpers";
import type {
	CopilotNudge,
	CopilotUiMessage,
	PendingConfirmation,
	ProactiveAlertCardData,
	WhatsAppApprovalCard,
} from "../components/copilot/useCopilotModules/types";
import {
	ShiftOpsAlertsCard,
	resetClinicalOpsAlertsFeedForTests,
} from "../components/shift/opsAlerts";
import { fetchClinicalOpsAlertsApi, type ClinicalOpsAlertDto } from "../services/clinicalOpsAlertsApi";
import { createComponentRunner, type ComponentRunnerHandle } from "./helpers/reactHookTestRunner";

const NOOP = () => {};

function makeFakeJwt(payload: Record<string, unknown>): string {
	const encode = (obj: Record<string, unknown>) =>
		Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
	return `${encode({ alg: "HS256", typ: "JWT" })}.${encode(payload)}.sig`;
}

describe("Batch589 Audit52-RO Frontend P0 Fixes (6G)", () => {
	let origFetch: typeof globalThis.fetch;
	let origWindowDesc: PropertyDescriptor | undefined;
	let origWebSocket: unknown;
	let runners: Array<{ unmount(): void }>;

	const track = <P,>(r: ComponentRunnerHandle<P>): ComponentRunnerHandle<P> => {
		runners.push(r);
		return r;
	};

	beforeEach(() => {
		origFetch = globalThis.fetch;
		origWindowDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
		origWebSocket = Reflect.get(globalThis, "WebSocket");
		runners = [];
		denteQueryClient.clear();
		resetClinicalOpsAlertsFeedForTests();
		resetInMemoryAuthTokens();
		clearInMemoryStorageCache();
		useCopilotStore.getState().resetSessionState();
		useAppStore.setState({
			activeDoctorName: "",
			activePatientId: null,
			activeTooth: null,
			dashboard: null,
		});
		usePatientStore.getState().resetPatientSession();
		useActivePatientWorkspaceStore.getState().clearForSessionBarrier();
		useVisitStore.getState().resetPatientVisitSession();
	});

	afterEach(() => {
		while (runners.length > 0) {
			runners.pop()?.unmount();
		}
		globalThis.fetch = origFetch;
		if (origWindowDesc) {
			Object.defineProperty(globalThis, "window", origWindowDesc);
		}
		Reflect.set(globalThis, "WebSocket", origWebSocket);
		denteQueryClient.clear();
		resetClinicalOpsAlertsFeedForTests();
		resetInMemoryAuthTokens();
		clearInMemoryStorageCache();
		useCopilotStore.getState().resetSessionState();
	});

	it("1. audioStreamTransport accepts setup_complete, flushes pcmRingBuffer on max reconnects, skips fallback after Stop, and handles 4002/4029 while connecting", async () => {
		const storage = new Map<string, string>([[DENTE_STAFF_TOKEN_KEY, "tok-b589"]]);
		const fakeWindow = {
			location: { protocol: "http:", host: "127.0.0.1:5173", origin: "http://127.0.0.1:5173", pathname: "/", search: "", hash: "" },
			localStorage: {
				getItem: (k: string) => storage.get(k) ?? null,
				setItem: (k: string, v: string) => storage.set(k, v),
				removeItem: (k: string) => storage.delete(k),
			},
			addEventListener: NOOP,
			removeEventListener: NOOP,
		};
		Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: fakeWindow });
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "tok-b589");

		// 1a. setup_complete resolves handshake without session_ready ack
		class SetupCompleteWs {
			static OPEN = 1;
			readyState = 1;
			onopen: (() => void) | null = null;
			onmessage: ((ev: { data: string }) => void) | null = null;
			onerror: ((ev: unknown) => void) | null = null;
			onclose: ((ev: { code: number; reason: string }) => void) | null = null;
			constructor() {
				queueMicrotask(() => {
					this.onopen?.();
					queueMicrotask(() => this.onmessage?.({ data: JSON.stringify({ type: "setup_complete" }) }));
				});
			}
			send() {}
			close() {
				this.readyState = 3;
			}
		}
		Reflect.set(globalThis, "WebSocket", SetupCompleteWs);
		globalThis.fetch = async () =>
			new Response(JSON.stringify({ data: { ticket: "ticket-setup-ok" } }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});

		const queue = new VoiceOfflineQueue({ autoSyncIntervalMs: 0 });
		let hostState: "connecting" | "listening" | "idle" = "listening";
		let fallbackCalls = 0;
		const whisperUrls: string[] = [];
		const fatalErrors: string[] = [];
		const host: AudioTransportHost = {
			getOptions: () =>
				resolveUnifiedAudioClientOptions({
					preferredMode: "gemini_live",
					autoFallback: true,
					maxReconnectAttempts: 1,
					reconnectBackoffMs: 1,
				}),
			getState: () => hostState,
			getMode: () => "gemini_live",
			getIsDisposed: () => false,
			getRecordingId: () => "01945000-0000-7000-8000-00000000b589",
			nextChunkIndex: () => 0,
			getAccumulatedText: () => "",
			getStreamManager: () => null,
			getOfflineQueue: () => queue,
			onInterimTranscript: NOOP,
			onFinalSegment: NOOP,
			onProviderFallback: async () => {
				fallbackCalls += 1;
			},
			onFatalSpeechError: (msg) => {
				fatalErrors.push(msg);
			},
			onOfflineRecordSaved: NOOP,
		};

		const transport = new AudioStreamTransport(host);
		assert.equal(await transport.startGeminiLiveWs(), true);
		transport.cleanupBackend();

		// 1b. Close 4002 during connecting triggers non-retryable fallback flag (no fatal error)
		class Close4002Ws {
			static OPEN = 1;
			readyState = 1;
			onopen: (() => void) | null = null;
			onmessage: ((ev: { data: string }) => void) | null = null;
			onerror: ((ev: unknown) => void) | null = null;
			onclose: ((ev: { code: number; reason: string }) => void) | null = null;
			constructor() {
				queueMicrotask(() => {
					this.onclose?.({ code: 4002, reason: "no key" });
				});
			}
			send() {}
			close() {
				this.readyState = 3;
			}
		}
		Reflect.set(globalThis, "WebSocket", Close4002Ws);
		hostState = "connecting";
		assert.equal(await transport.startGeminiLiveWs(), false);
		assert.equal(fatalErrors.length, 0, "4002 with autoFallback while connecting must not trigger fatal error");

		// 1c. After max reconnects, pcmRingBuffer is flushed to Whisper BEFORE fallback
		// AND if user presses Stop during Whisper await, fallback MUST NOT resurrect browser_speech!
		hostState = "listening";
		fallbackCalls = 0;
		Reflect.set(transport, "reconnectAttempts", 1);
		transport.bufferPcmChunk(new Int16Array([300, -300, 600, -600]), 0.25);

		globalThis.fetch = async (input) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (url.includes("transcribe-chunk")) {
				whisperUrls.push(url);
				// Simulate user pressing Stop while Whisper upload is in flight
				hostState = "idle";
				return new Response(JSON.stringify({ data: { text: "Зуб 36" } }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}
			return new Response(JSON.stringify({ data: { ticket: "ticket-unused" } }), { status: 200 });
		};

		await transport.reconnectGeminiLiveWs();
		assert.equal(whisperUrls.length, 1, "Buffered PCM must be flushed to Whisper before fallback on max reconnects");
		assert.equal(transport.getBufferedPcmChunksCount(), 0);
		assert.equal(fallbackCalls, 0, "Must NOT resurrect mic via onProviderFallback when state became idle during await");
		queue.dispose();
	});

	it("2. useUnifiedDictation preserves dictated text on visitId null -> uuid hydration and re-checks speech health on online event", async () => {
		const patientId = "01945000-0000-7000-8000-00000000c111";
		const visitId = "01945000-0000-7000-8000-00000000c222";
		const otherPatientId = "01945000-0000-7000-8000-00000000c333";
		const listeners = new Map<string, Set<() => void>>();
		const storage = new Map<string, string>([[DENTE_STAFF_TOKEN_KEY, "tok-dict"]]);
		const fakeWindow = {
			location: { protocol: "http:", host: "127.0.0.1:5173", origin: "http://127.0.0.1:5173", pathname: "/", search: "", hash: "" },
			localStorage: {
				getItem: (k: string) => storage.get(k) ?? null,
				setItem: (k: string, v: string) => storage.set(k, v),
				removeItem: (k: string) => storage.delete(k),
			},
			addEventListener: (ev: string, fn: () => void) => {
				let set = listeners.get(ev);
				if (!set) {
					set = new Set();
					listeners.set(ev, set);
				}
				set.add(fn);
			},
			removeEventListener: (ev: string, fn: () => void) => {
				listeners.get(ev)?.delete(fn);
			},
		};
		Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: fakeWindow });
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "tok-dict");

		let healthCalls = 0;
		globalThis.fetch = async (input) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (url.includes("speech") || url.includes("health")) {
				healthCalls += 1;
			}
			return new Response(JSON.stringify({ data: { serverTranscriptionEnabled: true, totalAvailableKeys: 1, providers: [{ providerId: "gemini_live", healthLevel: "ready" }] } }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};

		let latest: ReturnType<typeof useUnifiedDictation> | null = null;
		function Probe(props: { patientId: string; visitId: string | null }) {
			latest = useUnifiedDictation({
				context: "visit",
				patientId: props.patientId,
				visitId: props.visitId,
			});
			return null;
		}

		const runner = track(createComponentRunner((p: { patientId: string; visitId: string | null }) => <Probe {...p} />));
		runner.render({ patientId, visitId: null });
		await runner.flushAll();
		const callsAfterMount = healthCalls;
		assert.ok(callsAfterMount >= 1);

		// Simulate doctor dictating text before async visitId arrives
		const client = latest?.client as UnifiedAudioClient;
		assert.ok(client);
		Reflect.get(Reflect.get(client, "transport"), "host").onFinalSegment("Жалобы на боль при накусывании");
		await runner.flushAll();
		assert.ok(latest?.fullTranscript.includes("Жалобы на боль при накусывании"));

		// Hydrate visitId null -> uuid for SAME patientId -> MUST keep transcript!
		runner.render({ patientId, visitId });
		await runner.flushAll();
		assert.ok(latest?.fullTranscript.includes("Жалобы на боль при накусывании"), "visitId hydration must not wipe transcript");

		// Trigger online event -> MUST re-check speech health!
		for (const fn of listeners.get("online") ?? []) fn();
		await runner.flushAll();
		assert.ok(healthCalls > callsAfterMount, "online event must re-query speech health");

		// Switch to DIFFERENT patientId -> MUST wipe transcript to avoid cross-patient leak!
		runner.render({ patientId: otherPatientId, visitId: null });
		await runner.flushAll();
		assert.equal(latest?.fullTranscript, "", "Switching patientId must wipe previous transcript");
	});

	it("3. useCopilotStream isolates event tracker across consecutive turns, hashes full payloads, forwards callbacks, and surfaces loadProactivePending error", async () => {
		// 3a. Full-payload hash does NOT collide when first 120 chars are identical
		const prefix = "a".repeat(140);
		assert.notEqual(hashToolResultSignature({ data: `${prefix}-ONE` }), hashToolResultSignature({ data: `${prefix}-TWO` }));
		const tracker = createCopilotSseDedupeTracker();
		const r1 = registerToolResultDedupe(
			tracker,
			{ toolName: "search_patients", callId: "", hasExplicitCallId: false, directArgs: {}, result: { data: `${prefix}-ONE` }, isAwaitingConfirm: false, isOk: true },
			"tool_result",
		);
		const r2 = registerToolResultDedupe(
			tracker,
			{ toolName: "search_patients", callId: "", hasExplicitCallId: false, directArgs: {}, result: { data: `${prefix}-TWO` }, isAwaitingConfirm: false, isOk: true },
			"tool_result",
		);
		assert.equal(r1.isDuplicate, false);
		assert.equal(r2.isDuplicate, false, "Distinct payloads sharing 120-char prefix must not collide");

		// 3b. Two consecutive turns via useCopilotStream must NOT drop identical unnamed read-tool result
		const sessionId = "01945000-0000-7000-8000-00000000d101";
		const runId = "01945000-0000-7000-8000-00000000d102";
		let sseCallIdx = 0;
		globalThis.fetch = async (input) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (url.includes("proactive")) {
				return new Response(JSON.stringify({ message: "Сеть недоступна" }), { status: 500, headers: { "Content-Type": "application/json" } });
			}
			sseCallIdx += 1;
			const sse = [
				`event: run_started\ndata: ${JSON.stringify({ sessionId, runId, taintedLabels: ["external_read"] })}\n\n`,
				`event: plan_updated\ndata: ${JSON.stringify({ plan: { step: sseCallIdx } })}\n\n`,
				`event: tool_result\ndata: ${JSON.stringify({ toolName: "get_day_overview", ok: true, result: { total: 5 } })}\n\n`,
				`event: done\ndata: ${JSON.stringify({ text: `Ход ${sseCallIdx}` })}\n\n`,
			].join("");
			return new Response(sse, { status: 200, headers: { "Content-Type": "text/event-stream" } });
		};

		let cacheCalls = 0;
		const receivedTainted: string[] = [];
		const receivedSessions: string[] = [];
		const receivedRuns: string[] = [];
		const receivedPlans: unknown[] = [];
		const receivedStepsCounts: number[] = [];
		let hookStream: ReturnType<typeof useCopilotStream> | null = null;
		let msgs: CopilotUiMessage[] = [];
		function StreamProbe() {
			hookStream = useCopilotStream({
				apiBaseUrl: "",
				isOpen: false,
				setPhase: NOOP,
				setMessages: (u) => {
					msgs = typeof u === "function" ? u(msgs) : u;
				},
				setPending: NOOP,
				setProactiveAlerts: NOOP,
				setWhatsappHitLCards: NOOP,
				cacheNames: () => {
					cacheCalls += 1;
				},
				onTaintedLabelsDetected: (labels) => receivedTainted.push(...labels),
				onSessionResolved: (sid) => receivedSessions.push(sid),
				onRunStarted: (rid) => receivedRuns.push(rid),
				onPlanUpdated: (p) => receivedPlans.push(p),
				onLiveStepsChange: (steps) => receivedStepsCounts.push(steps.length),
			});
			return null;
		}
		const runner = track(createComponentRunner(() => <StreamProbe />));
		runner.render(undefined);
		await runner.flushAll();

		await hookStream?.streamRequest("/api/agent/chat", { message: "1" });
		await hookStream?.streamRequest("/api/agent/chat", { message: "2" });

		assert.equal(cacheCalls, 2, "Second turn must NOT deduplicate against turn 1 tracker");
		assert.deepEqual(receivedSessions, [sessionId, sessionId]);
		assert.deepEqual(receivedRuns, [runId, runId]);
		assert.deepEqual(receivedTainted, ["external_read", "external_read"]);
		assert.equal(receivedPlans.length, 2);
		assert.ok(receivedStepsCounts.every((c) => c === 1), `Expected fresh liveSteps length 1 per turn, got ${receivedStepsCounts.join(",")}`);

		// loadProactivePending rejection emits toast error without silent drop
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "tok-proactive");
		let toastMessage = "";
		const unsubToast = onClinicEvent("toast:show", (payload) => {
			toastMessage = payload.text;
		});
		await hookStream?.loadProactivePending();
		unsubToast();
		assert.ok(toastMessage.includes("Не удалось загрузить входящие задачи"), `Expected error toast, got: ${toastMessage}`);
	});

	it("4. confirmation_required inside tool_result creates pending action on BOTH handlers, passes result to configDiffPreview, drops caries/СтАР/read-only diff", () => {
		// 4a. Drawer handler creates pending confirmation
		let handlerMsgs: CopilotUiMessage[] = [];
		let pending: PendingConfirmation | null = null;
		const handler = createStreamEventHandler({
			apiBaseUrl: "",
			setPhase: NOOP,
			setMessages: (u) => {
				handlerMsgs = typeof u === "function" ? u(handlerMsgs) : u;
			},
			setPending: (p) => {
				pending = p;
			},
			setProactiveAlerts: (_u: React.SetStateAction<ProactiveAlertCardData[]>) => {},
			setWhatsappHitLCards: (_u: React.SetStateAction<WhatsAppApprovalCard[]>) => {},
			cacheNames: NOOP,
		});
		handler("tool_result", {
			callId: "c-await-1",
			toolName: "delete_draft_note",
			result: { status: "confirmation_required", args: { noteId: "n-1" } },
		});
		assert.equal(pending?.callId, "c-await-1");
		assert.equal(pending?.name, "delete_draft_note");
		assert.equal(handlerMsgs.some((m) => m.kind === "confirmation" && m.callId === "c-await-1"), true);

		// 4b. Studio helper handles confirmation_required for config diff AND normal tool,
		// drops "Клинический протокол СтАР", and ignores read-only file tools for setActiveDiff
		const diffCalls: string[] = [];
		const studioState: SseProcessState = {
			accumulatedText: "",
			accumulatedThought: "",
			resolvedServerSessionId: "",
		};
		let studioMsgs: CopilotChatMessage[] = [{ id: "m-1", role: "assistant", text: "", timestamp: "12:00" }];
		const trackMsgs = (u: CopilotChatMessage[] | ((p: CopilotChatMessage[]) => CopilotChatMessage[])) => {
			studioMsgs = typeof u === "function" ? u(studioMsgs) : u;
		};
		const logs: Array<Omit<ToolExecutionLog, "id" | "timestamp">> = [];

		processCopilotSseEvent({
			event: "tool_result",
			data: {
				callId: "c-ro-1",
				toolName: "read_clinical_file",
				ok: true,
				args: { path: "C:/clinic/note.txt" },
				result: { content: "ok" },
			},
			state: studioState,
			assistantMsgId: "m-1",
			setActiveToolName: NOOP,
			setCurrentThought: NOOP,
			setActiveDiff: (d) => diffCalls.push(d.targetEntity),
			addToolLog: (l) => logs.push(l),
			setAndTrackMessages: trackMsgs,
			defaultToolName: "tool",
		});
		processCopilotSseEvent({
			event: "tool_result",
			data: {
				callId: "c-ro-2",
				toolName: "search_workstation_files",
				ok: true,
				result: { files: [] },
			},
			state: studioState,
			assistantMsgId: "m-1",
			setActiveToolName: NOOP,
			setCurrentThought: NOOP,
			setActiveDiff: (d) => diffCalls.push(d.targetEntity),
			addToolLog: (l) => logs.push(l),
			setAndTrackMessages: trackMsgs,
			defaultToolName: "tool",
		});
		processCopilotSseEvent({
			event: "tool_result",
			data: {
				callId: "c-ro-3",
				toolName: "launch_workstation_app",
				ok: true,
				result: { launched: true },
			},
			state: studioState,
			assistantMsgId: "m-1",
			setActiveToolName: NOOP,
			setCurrentThought: NOOP,
			setActiveDiff: (d) => diffCalls.push(d.targetEntity),
			addToolLog: (l) => logs.push(l),
			setAndTrackMessages: trackMsgs,
			defaultToolName: "tool",
		});
		assert.equal(diffCalls.length, 0, "Read-only file/workstation tools must NOT trigger setActiveDiff");
		assert.equal(studioMsgs[0]?.citation, undefined, "Must NOT stamp hardcoded 'Клинический протокол СтАР'");

		processCopilotSseEvent({
			event: "tool_result",
			data: {
				callId: "c-cfg-await",
				toolName: "apply_clinic_settings_batch",
				result: {
					status: "confirmation_required",
					patches: [{ key: "clinic.name", value: "Новая" }],
					reason: "Смена названия",
				},
			},
			state: studioState,
			assistantMsgId: "m-1",
			setActiveToolName: NOOP,
			setCurrentThought: NOOP,
			setActiveDiff: (d) => diffCalls.push(d.targetEntity),
			addToolLog: (l) => logs.push(l),
			setAndTrackMessages: trackMsgs,
			defaultToolName: "tool",
		});
		assert.equal(studioState.pendingConfigDiff?.patches.length, 1, "Config diff preview must read payload.result directly");
		assert.equal(studioState.pendingConfigDiff?.reason, "Смена названия");

		// Regular confirmation_required inside tool_result creates pendingAction
		const studioState2: SseProcessState = {
			accumulatedText: "",
			accumulatedThought: "",
			resolvedServerSessionId: "",
		};
		let studioMsgs2: CopilotChatMessage[] = [{ id: "m-2", role: "assistant", text: "", timestamp: "12:00" }];
		processCopilotSseEvent({
			event: "tool_result",
			data: {
				callId: "c-norm-await",
				toolName: "cancel_appointment",
				result: { status: "confirmation_required", args: { appointmentId: "apt-1" } },
			},
			state: studioState2,
			assistantMsgId: "m-2",
			setActiveToolName: NOOP,
			setCurrentThought: NOOP,
			setActiveDiff: NOOP,
			addToolLog: NOOP,
			setAndTrackMessages: (u) => {
				studioMsgs2 = typeof u === "function" ? u(studioMsgs2) : u;
			},
			defaultToolName: "tool",
		});
		assert.equal(studioState2.pendingAction?.id, "c-norm-await");
		assert.equal(studioMsgs2[0]?.actionProposal?.toolName, "cancel_appointment");

		// 4c. dispatchAppliedProposalToClinicalEvents MUST NOT fabricate state "caries"
		const odontogramEvents: unknown[] = [];
		const soapEvents: unknown[] = [];
		const unsubOdont = onClinicEvent("odontogram:update", (d) => odontogramEvents.push(d));
		const unsubSoap = onClinicEvent("soap:apply-protocol", (d) => soapEvents.push(d));
		const origWindow = Reflect.get(globalThis, "window");
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: { __useVisitStore: undefined },
		});
		try {
			dispatchAppliedProposalToClinicalEvents({
				act: { id: "a-1", toolName: "generate_clinical_protocol_entry", description: "Профгигиена", payload: { tooth: 36 } },
				ctxSnapshot: {
					patientId: "p-1",
					patientName: "Тест",
					activeVisitId: "v-1",
					activeTooth: 36,
					activeDoctor: null,
					activeView: "Odontogram",
					activeViewLabel: "Одонтограмма",
					allergies: undefined,
					somaticHistory: undefined,
					clinicalContextNote: undefined,
				},
				addProtocolMemory: NOOP,
			});
		} finally {
			unsubOdont();
			unsubSoap();
			if (origWindow === undefined) Reflect.deleteProperty(globalThis, "window");
			else Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: origWindow });
		}
		assert.equal(odontogramEvents.length, 0, "Must NOT emit odontogram:update without explicit stateCode");
		assert.equal(soapEvents.length, 1);
		assert.equal(Reflect.get(soapEvents[0] as object, "state"), undefined);
		assert.equal(Reflect.get(soapEvents[0] as object, "finding"), undefined);
	});

	it("5. readEventStream handles split CR|LF across chunks, multi-line data:, abort reader.cancel(), maxBufferBytes, and idleTimeoutMs", async () => {
		const encoder = new TextEncoder();
		const chunk1 = encoder.encode('event: delta\r\ndata: line1\rdata: line2\r');
		const chunk2 = encoder.encode('\n\r\nevent: done\r\ndata: {"ok":true}\r\n\r\n');
		const stream = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(chunk1);
				controller.enqueue(chunk2);
				controller.close();
			},
		});
		const events: Array<{ event: string; data: Record<string, unknown> }> = [];
		await readEventStream(stream, (event, data) => events.push({ event, data }));
		assert.deepEqual(events, [
			{ event: "delta", data: { text: "line1\nline2" } },
			{ event: "done", data: { ok: true } },
		]);

		// Split \r|\n mid-delimiter MUST still emit the first frame immediately before chunk 3 arrives
		const splitEvents: Array<{ event: string; data: Record<string, unknown> }> = [];
		let streamCtrl: ReadableStreamDefaultController<Uint8Array> | null = null;
		const incrementalStream = new ReadableStream<Uint8Array>({
			start(controller) {
				streamCtrl = controller;
			},
		});
		const readerTask = readEventStream(incrementalStream, (ev, data) => splitEvents.push({ event: ev, data }), undefined, { idleTimeoutMs: 5000 });
		streamCtrl?.enqueue(encoder.encode('event: delta\r\ndata: first\r\n\r'));
		await new Promise((r) => setTimeout(r, 10));
		assert.equal(splitEvents.length, 0);
		streamCtrl?.enqueue(encoder.encode('\n'));
		await new Promise((r) => setTimeout(r, 10));
		assert.deepEqual(splitEvents, [{ event: "delta", data: { text: "first" } }]);
		streamCtrl?.close();
		await readerTask;

		// Abort cancels reader
		let cancelled = false;
		const abortCtrl = new AbortController();
		const hangingStream = new ReadableStream<Uint8Array>({
			pull() {
				return new Promise(() => {});
			},
			cancel() {
				cancelled = true;
			},
		});
		const readPromise = readEventStream(hangingStream, NOOP, abortCtrl.signal, { idleTimeoutMs: 5000 });
		abortCtrl.abort();
		await readPromise;
		assert.equal(cancelled, true, "AbortSignal must call reader.cancel()");

		// Buffer overflow guard
		const hugeStream = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(encoder.encode("data: " + "x".repeat(200)));
				controller.close();
			},
		});
		await assert.rejects(
			() => readEventStream(hugeStream, NOOP, undefined, { maxBufferBytes: 64 }),
			/размер буфера/,
		);

		// Idle timeout guard
		let timeoutCancelled = false;
		const slowStream = new ReadableStream<Uint8Array>({
			pull() {
				return new Promise(() => {});
			},
			cancel() {
				timeoutCancelled = true;
			},
		});
		await assert.rejects(
			() => readEventStream(slowStream, NOOP, undefined, { idleTimeoutMs: 25 }),
			/тайм-ауту/,
		);
		assert.equal(timeoutCancelled, true);
	});

	it("6. contextStoreReader clears phantom activeDoctor, resolves patient from RQ cache, forwards additionalContext, nudge resets & extracts real ICD-10, streamClient parses JSON error, ShiftOpsAlerts uses font-sans + totalActiveCount", async () => {
		const patId = "01945000-0000-7000-8000-00000000e101";
		useAppStore.setState({
			activeDoctorName: "",
			activePatientId: patId,
			dashboard: createTestDashboard({
				patients: [],
				clinicSettings: {
					staff: [{ id: "doc-1", role: "doctor", active: true, fullName: "Чужой Врач Фантом" }],
				},
			}),
		});
		denteQueryClient.setQueryData(clinicQueryKeys.patients.detail("org-1", patId), {
			id: patId,
			fullName: "Сидоров Пётр Иванович",
			birthDate: "1990-05-12",
		});
		denteQueryClient.setQueryData(["clinic", "org-1", "treatmentPlans", "list"], { items: [{ id: "pl-1" }, { id: "pl-2" }] });

		const uiCtx = getCurrentCopilotUiContext();
		assert.equal(uiCtx.activeDoctor, null, "Must NOT fabricate activeDoctor via staff.find");
		assert.equal(uiCtx.patientName, "Сидоров Пётр Иванович");
		assert.equal(uiCtx.patientBirthDate, "1990-05-12");
		assert.equal(uiCtx.additionalContext?.treatmentPlansCount, 2);
		const picked = pickAgentChatUiContextPayload(uiCtx);
		assert.equal(Reflect.get(picked, "additionalContext") !== undefined, true);

		// Nudge clears when activeTooth becomes null & extracts real ICD-10 K04.1
		let nudges: CopilotNudge[] = [];
		function NudgeProbe() {
			useCopilotContextBuilder({
				setNudges: (u) => {
					nudges = typeof u === "function" ? u(nudges) : u;
				},
			});
			return null;
		}
		useAppStore.setState({ activeTooth: 36 });
		useVisitStore.setState({ visitAiDiagnosesByCode: { "36": "Пульпит хронический гангренозный K04.1" } });
		const runner = track(createComponentRunner(() => <NudgeProbe />));
		runner.render(undefined);
		await runner.flushAll();
		assert.equal(nudges.length, 1);
		assert.equal(nudges[0]?.payload?.icd10, "K04.1");

		useAppStore.setState({ activeTooth: null });
		runner.render(undefined);
		await runner.flushAll();
		assert.equal(nudges.length, 0, "Stale clinical_tooth_protocol nudge must clear when !activeTooth");

		// copilotStreamClient reads JSON detail/message/error
		globalThis.fetch = async () =>
			new Response(JSON.stringify({ detail: "Квота ассистента на сегодня исчерпана" }), {
				status: 429,
				statusText: "Too Many Requests",
				headers: { "Content-Type": "application/json" },
			});
		const streamRes = await streamCopilotChat({ message: "hi", onEvent: NOOP });
		assert.equal(streamRes.ok, false);
		assert.equal(streamRes.error, "Квота ассистента на сегодня исчерпана");

		// ShiftOpsAlertsCard renders font-sans tabular-nums (not font-mono) and totalActiveCount label
		const alert: ClinicalOpsAlertDto = {
			id: "a-1",
			alertDomain: "emr_savior",
			severity: "warning",
			status: "active",
			title: "Заполните дневник",
			message: "Осмотр без записи",
			patientId: patId,
			appointmentId: null,
			visitId: null,
			taskCode: "MISSING_EMR_DIARY",
			actionKind: "open_visit_diary",
			actionLabel: "Открыть",
			studyId: null,
			labOrderId: null,
			escalationLevel: null,
			dueDate: null,
			ageHours: 1,
			hasTreatmentItems: true,
			canCloseShiftWithoutBlocking: true,
			expiresAt: null,
			acknowledgedAt: null,
			createdAt: "2026-12-29T20:30:00.000Z",
		};
		const html = renderToStaticMarkup(
			React.createElement(ShiftOpsAlertsCard, {
				items: [alert],
				totalActiveCount: 124,
				clinicTimezone: "Europe/Moscow",
				onAcknowledge: NOOP,
				onNavigate: NOOP,
			}),
		);
		assert.equal(html.includes("font-mono"), false, "Must use font-sans tabular-nums instead of font-mono");
		assert.ok(html.includes("font-sans tabular-nums"));
		assert.ok(html.includes("Показано 1 из 124"));

		// API client preserves totalActiveCount when returned by B588
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, makeFakeJwt({ organizationId: "org-1", role: "doctor" }));
		globalThis.fetch = async () =>
			new Response(JSON.stringify({ ok: true, items: [alert], activeCount: 1, totalActiveCount: 124 }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		const apiRes = await fetchClinicalOpsAlertsApi({ status: "active", limit: 50 });
		assert.equal(apiRes.totalActiveCount, 124);
	});
});
