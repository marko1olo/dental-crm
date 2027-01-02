/**
 * batch605Audit57FrontendP0P1Fixes6G.test.tsx — 6G regression suite for Batch605 (Audit57-RO FE):
 * 1. ResponsiveModalSurface Layer-0 mobile `initialFocus="auto"` focuses surface (not body input),
 *    preserves desktop first-input autofocus, explicit `initialFocus="first-input"`, and `placement="top"`.
 * 2. AudioStreamTransport keeps `pcmRingBuffer` intact on early `session_ready`/`auth_ok`,
 *    flushes & resolves strictly on `setup_complete`, and preserves buffer on pre-setup failure.
 * 3. CopilotStreamEventHandler dedupes `confirmation_required` by `callId`, patches only the first
 *    matching running tool when `!hasExplicitCallId`, and queues parallel confirmations without
 *    overwriting `pending` (advanced cleanly on `confirm()`).
 * 4. `useCopilotContextBuilder` drops `/i` on `ICD10_CODE_RE` (rejects "витамин B12"/lowercase/Cyrillic-glued),
 *    updates `nudgeId`/payload when diagnosis changes on the same tooth, and clears on `activePatientId` change.
 * 5. `QuickCreateInvoiceModal`/`QuickCreatePresets`/`QuickCreateFormFields`: zero hardcoded `5000`/`10000`,
 *    honest empty presets, blocks empty price submit, uses `font-sans tabular-nums`, and resets draft on
 *    Cancel/Esc/Backdrop/`[X]`/patient switch.
 * 6. `ShiftOpsAlertsCard`/`useClinicalOpsAlertsFeed`: server load-more up to 100, honest cap notice >100,
 *    category filter chips, and non-blocking batch acknowledge with partial-failure/409 handling.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { onClinicEvent } from "../lib/clinicEventBus";
import {
	DENTE_STAFF_TOKEN_KEY,
	clearInMemoryStorageCache,
	resetInMemoryAuthTokens,
	safeLocalStorageSetItem,
} from "../lib/safeLocalStorage";
import { useAppStore } from "../store/appStore";
import { useCopilotStore } from "../store/copilotStore";
import { useVisitStore } from "../store/visitStore";
import { ResponsiveModalSurface } from "../components/ui/ResponsiveModalSurface";
import { AudioStreamTransport, type AudioTransportHost } from "../services/voice/audioClient/audioStreamTransport";
import { resolveUnifiedAudioClientOptions } from "../services/voice/audioClient/types";
import { VoiceOfflineQueue } from "../services/voice/VoiceOfflineQueue";
import { createStreamEventHandler } from "../components/copilot/useCopilotModules/copilotStreamEventHandler";
import { useCopilotActions } from "../components/copilot/useCopilotModules/useCopilotActions";
import {
	extractIcd10Code,
	useCopilotContextBuilder,
} from "../components/copilot/useCopilotModules/useCopilotContextBuilder";
import type {
	CopilotNudge,
	CopilotUiMessage,
	PendingConfirmation,
	ProactiveAlertCardData,
	WhatsAppApprovalCard,
} from "../components/copilot/useCopilotModules/types";
import { QuickCreateInvoiceModal } from "../components/billing/QuickCreateInvoiceModal";
import { InvoicesPrimaryModals } from "../components/billing/invoices/InvoicesPrimaryModals";
import { mapPricelistToQuickCreateServices } from "../components/billing/InvoicesView";
import { QuickCreatePresets } from "../components/billing/invoices/QuickCreatePresets";
import { QuickCreateFormFields } from "../components/billing/invoices/QuickCreateFormFields";
import {
	ShiftOpsAlertsCard,
	acknowledgeBatchClinicalOpsAlertsInFeed,
	loadMoreClinicalOpsAlertsInFeed,
	refreshClinicalOpsAlertsFeed,
	resetClinicalOpsAlertsFeedForTests,
} from "../components/shift/opsAlerts";
import type { ClinicalOpsAlertDto } from "../services/clinicalOpsAlertsApi";
import { createComponentRunner, createHookRunner, type ComponentRunnerHandle } from "./helpers/reactHookTestRunner";

const NOOP = () => {};

function makeFakeJwt(payload: Record<string, unknown>): string {
	const enc = (obj: Record<string, unknown>) =>
		Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
	return `${enc({ alg: "HS256", typ: "JWT" })}.${enc(payload)}.sig`;
}

function makeAlert(id: string, overrides?: Partial<ClinicalOpsAlertDto>): ClinicalOpsAlertDto {
	return {
		id,
		alertDomain: "emr_savior",
		severity: "warning",
		status: "active",
		title: `Задача ${id}`,
		message: "Проверьте запись",
		patientId: null,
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
		...overrides,
	};
}

describe("Batch605 Audit57-RO Frontend P0/P1 Fixes (6G)", () => {
	let origFetch: typeof globalThis.fetch;
	let origWindowDesc: PropertyDescriptor | undefined;
	let origDocumentDesc: PropertyDescriptor | undefined;
	let origHtmlElementDesc: PropertyDescriptor | undefined;
	let origWebSocket: unknown;
	let runners: Array<{ unmount(): void }>;

	const track = <P,>(r: ComponentRunnerHandle<P>): ComponentRunnerHandle<P> => {
		runners.push(r);
		return r;
	};

	beforeEach(() => {
		origFetch = globalThis.fetch;
		origWindowDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
		origDocumentDesc = Object.getOwnPropertyDescriptor(globalThis, "document");
		origHtmlElementDesc = Object.getOwnPropertyDescriptor(globalThis, "HTMLElement");
		origWebSocket = Reflect.get(globalThis, "WebSocket");
		runners = [];
		resetClinicalOpsAlertsFeedForTests();
		resetInMemoryAuthTokens();
		clearInMemoryStorageCache();
		useCopilotStore.getState().resetSessionState();
		useAppStore.setState({
			activePatientId: null,
			activeTooth: null,
			activeSurfaceSnapshot: null,
		});
		useVisitStore.getState().resetPatientVisitSession();
	});

	afterEach(() => {
		while (runners.length > 0) {
			runners.pop()?.unmount();
		}
		globalThis.fetch = origFetch;
		if (origWindowDesc) Object.defineProperty(globalThis, "window", origWindowDesc);
		else Reflect.deleteProperty(globalThis, "window");
		if (origDocumentDesc) Object.defineProperty(globalThis, "document", origDocumentDesc);
		else Reflect.deleteProperty(globalThis, "document");
		if (origHtmlElementDesc) Object.defineProperty(globalThis, "HTMLElement", origHtmlElementDesc);
		else Reflect.deleteProperty(globalThis, "HTMLElement");
		Reflect.set(globalThis, "WebSocket", origWebSocket);
		resetClinicalOpsAlertsFeedForTests();
		resetInMemoryAuthTokens();
		clearInMemoryStorageCache();
		useCopilotStore.getState().resetSessionState();
	});

	it("1. ResponsiveModalSurface focuses surface on mobile sheets with default auto, keeps desktop & explicit first-input & placement=top autofocus", async () => {
		const runFocusScenario = async (opts: {
			mobileMatch: boolean;
			touchShell: boolean;
			initialFocus?: "auto" | "surface" | "first-input";
			placement?: "center" | "top";
			mobilePresentation?: "bottom-sheet" | "fullscreen-sheet";
		}): Promise<"surface" | "input" | "none"> => {
			let focusedTarget: "surface" | "input" | "none" = "none";
			const timeouts: Array<() => void> = [];
			const fakeInput = {
				dataset: {},
				classList: { contains: () => false },
				getAttribute: () => null,
				closest: (sel: string) => (sel === "[data-dente-modal-body='true']" ? {} : null),
				focus: () => {
					focusedTarget = "input";
				},
			};
			const fakeSurface = {
				focus: () => {
					focusedTarget = "surface";
				},
				querySelector: () => null,
				querySelectorAll: () => [fakeInput],
			};
			const fakeDoc = {
				activeElement: null,
				body: { style: { overflow: "" } },
				documentElement: {
					classList: {
						contains: (cls: string) => opts.touchShell && cls === "mobile-touch-shell",
					},
				},
				querySelector: () => null,
			};
			const fakeWin = {
				innerWidth: opts.mobileMatch ? 390 : 1440,
				matchMedia: (q: string) => ({
					matches: opts.mobileMatch && q.includes("767.98"),
				}),
				setTimeout: (cb: () => void) => {
					timeouts.push(cb);
					return timeouts.length;
				},
				clearTimeout: NOOP,
				addEventListener: NOOP,
				removeEventListener: NOOP,
			};
			class FakeHtmlElement {}
			Object.defineProperty(globalThis, "HTMLElement", { configurable: true, writable: true, value: FakeHtmlElement });
			Object.defineProperty(globalThis, "document", { configurable: true, writable: true, value: fakeDoc });
			Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: fakeWin });

			const runner = track(
				createComponentRunner(() => (
					<ResponsiveModalSurface
						open={true}
						onClose={NOOP}
						title="Тест"
						disablePortal={true}
						initialFocus={opts.initialFocus}
						placement={opts.placement}
						mobilePresentation={opts.mobilePresentation}
					>
						<input type="text" />
					</ResponsiveModalSurface>
				)),
			);
			const tree = runner.render(undefined);
			const dialogEl = runner.findAll((el) => el.props.role === "dialog")[0];
			assert.ok(dialogEl, `Expected dialog element in ${JSON.stringify(Boolean(tree))}`);
			const refObj = dialogEl.props.ref as { current: unknown } | undefined;
			assert.ok(refObj, "Dialog must attach surfaceRef");
			refObj.current = fakeSurface;
			while (timeouts.length > 0) {
				timeouts.shift()?.();
			}
			runner.unmount();
			return focusedTarget;
		};

		assert.equal(await runFocusScenario({ mobileMatch: true, touchShell: false }), "surface");
		assert.equal(
			await runFocusScenario({ mobileMatch: true, touchShell: false, mobilePresentation: "fullscreen-sheet" }),
			"surface",
		);
		assert.equal(await runFocusScenario({ mobileMatch: false, touchShell: true }), "surface");
		assert.equal(await runFocusScenario({ mobileMatch: false, touchShell: false }), "input");
		assert.equal(
			await runFocusScenario({ mobileMatch: true, touchShell: false, initialFocus: "first-input" }),
			"input",
		);
		assert.equal(
			await runFocusScenario({ mobileMatch: true, touchShell: false, placement: "top" }),
			"input",
		);
		assert.equal(
			await runFocusScenario({ mobileMatch: false, touchShell: false, initialFocus: "surface" }),
			"surface",
		);
	});

	it("2. audioStreamTransport holds pcmRingBuffer across early session_ready/auth_ok and flushes strictly on setup_complete", async () => {
		const storage = new Map<string, string>([[DENTE_STAFF_TOKEN_KEY, "tok-b605"]]);
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: {
				location: { protocol: "http:", host: "127.0.0.1:5173", origin: "http://127.0.0.1:5173" },
				localStorage: {
					getItem: (k: string) => storage.get(k) ?? null,
					setItem: (k: string, v: string) => storage.set(k, v),
					removeItem: (k: string) => storage.delete(k),
				},
			},
		});
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "tok-b605");

		let lastWs: ControlledWs | null = null;
		class ControlledWs {
			static OPEN = 1;
			readyState = 1;
			sent: string[] = [];
			onopen: (() => void) | null = null;
			onmessage: ((ev: { data: string }) => void) | null = null;
			onerror: ((ev: unknown) => void) | null = null;
			onclose: ((ev: { code: number; reason: string }) => void) | null = null;
			constructor() {
				lastWs = this;
				queueMicrotask(() => this.onopen?.());
			}
			send(data: string) {
				this.sent.push(data);
			}
			close() {
				this.readyState = 3;
			}
		}
		Reflect.set(globalThis, "WebSocket", ControlledWs);

		globalThis.fetch = async () =>
			new Response(JSON.stringify({ data: { ticket: "ticket-b605" } }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});

		const queue = new VoiceOfflineQueue({ autoSyncIntervalMs: 0 });
		let hostState: "connecting" | "listening" | "idle" = "listening";
		const whisperCalls: string[] = [];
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
			getRecordingId: () => "01945000-0000-7000-8000-00000000b605",
			nextChunkIndex: () => 0,
			getAccumulatedText: () => "",
			getStreamManager: () => null,
			getOfflineQueue: () => queue,
			onInterimTranscript: NOOP,
			onFinalSegment: NOOP,
			onProviderFallback: async () => {},
			onFatalSpeechError: NOOP,
			onOfflineRecordSaved: NOOP,
		};

		const transport = new AudioStreamTransport(host);
		const pcm = new Int16Array([400, -400, 800, -800]);
		transport.bufferPcmChunk(pcm, 0.3);

		let resolved = false;
		const connectPromise = transport.startGeminiLiveWs().then((ok) => {
			resolved = true;
			return ok;
		});
		await new Promise((r) => setTimeout(r, 10));
		assert.ok(lastWs);

		// Early session_ready and auth_ok MUST NOT flush buffer or resolve handshake
		lastWs.onmessage?.({ data: JSON.stringify({ type: "session_ready" }) });
		lastWs.onmessage?.({ data: JSON.stringify({ type: "auth_ok" }) });
		transport.sendOrBufferLivePcmChunk(new Int16Array([100, -100]), 0.2);
		await new Promise((r) => setTimeout(r, 10));
		assert.equal(resolved, false, "Handshake must wait for setup_complete");
		assert.equal(transport.getBufferedPcmChunksCount(), 2, "pcmRingBuffer must stay intact until setup_complete");
		assert.equal(
			lastWs.sent.filter((s) => s.includes('"audio_chunk"')).length,
			0,
			"Must not send live chunks before setup_complete",
		);

		// Now setup_complete flushes buffer and resolves true
		lastWs.onmessage?.({ data: JSON.stringify({ type: "setup_complete" }) });
		assert.equal(await connectPromise, true);
		assert.equal(transport.getBufferedPcmChunksCount(), 0);
		assert.equal(lastWs.sent.filter((s) => s.includes('"audio_chunk"')).length, 2);
		transport.cleanupBackend();

		// Pre-setup error AFTER session_ready preserves buffered audio for Whisper fallback
		transport.bufferPcmChunk(new Int16Array([500, -500]), 0.3);
		hostState = "listening";
		globalThis.fetch = async (input) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (url.includes("transcribe-chunk")) {
				whisperCalls.push(url);
				hostState = "idle";
				return new Response(JSON.stringify({ data: { text: "OK" } }), { status: 200 });
			}
			return new Response(JSON.stringify({ data: { ticket: "ticket-b605-2" } }), { status: 200 });
		};
		const p2 = transport.startGeminiLiveWs();
		await new Promise((r) => setTimeout(r, 10));
		lastWs.onmessage?.({ data: JSON.stringify({ type: "session_ready" }) });
		lastWs.onmessage?.({ data: JSON.stringify({ type: "error", message: "Upstream 503" }) });
		assert.equal(await p2, false);
		await new Promise((r) => setTimeout(r, 20));
		assert.equal(whisperCalls.length, 1, "Initial speech buffered across session_ready must reach Whisper fallback on error");
		assert.equal(Reflect.get(transport, "awaitSetupComplete"), false);
		transport.cleanupBackend();
		queue.dispose();
	});

	it("3. copilotStreamEventHandler dedupes confirmations, patches only first unnamed running tool, and queues parallel confirmations", async () => {
		let msgs: CopilotUiMessage[] = [];
		let pending: PendingConfirmation | null = null;
		const handler = createStreamEventHandler({
			apiBaseUrl: "",
			setPhase: NOOP,
			setMessages: (u) => {
				msgs = typeof u === "function" ? u(msgs) : u;
			},
			setPending: (p) => {
				pending = p;
			},
			setProactiveAlerts: (_u: React.SetStateAction<ProactiveAlertCardData[]>) => {},
			setWhatsappHitLCards: (_u: React.SetStateAction<WhatsAppApprovalCard[]>) => {},
			cacheNames: NOOP,
		});

		// Two parallel running calls with the same toolName; unnamed result patches ONLY the first
		handler("tool_start", { callId: "run-1", toolName: "get_patient", args: { id: "p-1" } });
		handler("tool_start", { callId: "run-2", toolName: "get_patient", args: { id: "p-2" } });
		handler("tool_result", { toolName: "get_patient", ok: true, result: { fullName: "Первый" } });
		const toolMsgs = msgs.filter((m) => m.kind === "tool");
		assert.equal(toolMsgs.length, 2);
		assert.equal(toolMsgs[0]?.status, "done");
		assert.equal(toolMsgs[1]?.status, "running", "Second parallel running tool must NOT be overwritten");

		// Dedupe confirmation_required across duplicate event and paired tool_result
		const pendingUpdates: Array<string | null> = [];
		let msgs2: CopilotUiMessage[] = [];
		const handler2 = createStreamEventHandler({
			apiBaseUrl: "",
			setPhase: NOOP,
			setMessages: (u) => {
				msgs2 = typeof u === "function" ? u(msgs2) : u;
			},
			setPending: (p) => {
				pendingUpdates.push(p?.callId ?? null);
			},
			setProactiveAlerts: (_u: React.SetStateAction<ProactiveAlertCardData[]>) => {},
			setWhatsappHitLCards: (_u: React.SetStateAction<WhatsAppApprovalCard[]>) => {},
			cacheNames: NOOP,
		});
		handler2("confirmation_required", {
			callId: "cfg-dedupe",
			toolName: "edit_file",
			args: { path: "dedupe.ts", target: "1", replacement: "2" },
		});
		handler2("confirmation_required", {
			callId: "cfg-dedupe",
			toolName: "edit_file",
			args: { path: "dedupe.ts", target: "1", replacement: "2" },
		});
		assert.deepEqual(
			pendingUpdates,
			["cfg-dedupe"],
			"Duplicate confirmation_required must NOT push twice into pendingQueue or emit second setPending",
		);
		assert.equal(msgs2.filter((m) => m.kind === "confirmation" && m.callId === "cfg-dedupe").length, 1);

		// Also simulate duplicate after message list was externally trimmed/replaced
		msgs2 = [];
		handler2("confirmation_required", {
			callId: "cfg-dedupe",
			toolName: "edit_file",
			args: { path: "dedupe.ts", target: "1", replacement: "2" },
		});
		assert.equal(msgs2.length, 0, "seenConfirmationCallIds must block duplicate even if messages array changed");

		handler("confirmation_required", {
			callId: "cfg-1",
			toolName: "edit_file",
			args: { path: "a.ts", target: "1", replacement: "2" },
		});
		handler("confirmation_required", {
			callId: "cfg-1",
			toolName: "edit_file",
			args: { path: "a.ts", target: "1", replacement: "2" },
		});
		handler("tool_result", {
			callId: "cfg-1",
			toolName: "edit_file",
			result: { status: "confirmation_required", args: { path: "a.ts" } },
		});
		assert.equal(
			msgs.filter((m) => m.kind === "confirmation" && m.callId === "cfg-1").length,
			1,
			"Duplicate confirmation_required must emit strictly 1 card",
		);
		assert.equal(pending?.callId, "cfg-1");

		// Second parallel confirmation MUST NOT overwrite pending slot or activeDiff
		handler("confirmation_required", {
			callId: "cfg-2",
			toolName: "edit_file",
			args: { path: "b.ts", target: "3", replacement: "4" },
		});
		assert.equal(msgs.filter((m) => m.kind === "confirmation").length, 2);
		assert.equal(pending?.callId, "cfg-1", "Second queued confirmation must NOT overwrite active pending slot");
		assert.equal(useCopilotStore.getState().activeDiff?.targetEntity, "a.ts", "Active diff must stay on first pending item");

		// Resolving cfg-1 via useCopilotActions.confirm advances pending to cfg-2
		globalThis.fetch = async () =>
			new Response(JSON.stringify({ ok: true, result: { ok: true, message: "ok" } }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		let actionsHook: ReturnType<typeof useCopilotActions> | null = null;
		function ActionsProbe() {
			actionsHook = useCopilotActions({
				apiBaseUrl: "",
				busy: false,
				setBusy: NOOP,
				conversationId: "01945000-0000-7000-8000-00000000c605",
				setConversationId: NOOP,
				messages: msgs,
				setMessages: (u) => {
					msgs = typeof u === "function" ? u(msgs) : u;
				},
				pending,
				setPending: (p) => {
					pending = p;
				},
				setPhase: NOOP,
				streamRequest: async () => {},
				abortControllerRef: { current: null },
				resetState: NOOP,
				setNudges: NOOP,
				setProactiveAlerts: NOOP,
				setWhatsappHitLCards: NOOP,
			});
			return null;
		}
		const runner = track(createComponentRunner(() => <ActionsProbe />));
		runner.render(undefined);
		await actionsHook?.confirm("cfg-1", "confirm");
		assert.equal(pending?.callId, "cfg-2", "After confirming cfg-1, pending must advance to cfg-2");
	});

	it("4. useCopilotContextBuilder rejects vitamin B12/lowercase/Cyrillic-glued ICD-10, updates nudge on diagnosis switch, and clears on patient switch", async () => {
		assert.equal(extractIcd10Code("Дефицит витамин B12 в анамнезе"), undefined);
		assert.equal(extractIcd10Code("vitamin B12 deficiency"), undefined);
		assert.equal(extractIcd10Code("кариес k02.1"), undefined);
		assert.equal(extractIcd10Code("код ыK04.1"), undefined);
		assert.equal(extractIcd10Code("препарат A12мг"), undefined);
		assert.equal(extractIcd10Code("Пульпит острый K04.0"), "K04.0");
		assert.equal(extractIcd10Code("Кариес дентина K02.1"), "K02.1");
		assert.equal(extractIcd10Code("Перелом зуба S02.5"), "S02.5");
		assert.equal(extractIcd10Code("витамин B12, хронический пульпит K04.1"), "K04.1");

		let nudges: CopilotNudge[] = [];
		function Probe() {
			useCopilotContextBuilder({
				setNudges: (u) => {
					nudges = typeof u === "function" ? u(nudges) : u;
				},
			});
			return null;
		}
		useAppStore.setState({ activePatientId: "pat-A", activeTooth: 36 });
		useVisitStore.setState({ visitAiDiagnosesByCode: { "36": "Кариес K02.1" } });
		const runner = track(createComponentRunner(() => <Probe />));
		runner.render(undefined);
		await runner.flushAll();
		assert.equal(nudges.length, 1);
		assert.equal(nudges[0]?.id, "nudge_tooth_36_caries_K02.1");
		assert.equal(nudges[0]?.payload?.icd10, "K02.1");

		// Switch diagnosis on SAME tooth 36 -> must replace stale nudge
		useVisitStore.setState({ visitAiDiagnosesByCode: { "36": "Пульпит K04.0" } });
		runner.render(undefined);
		await runner.flushAll();
		assert.equal(nudges.length, 1);
		assert.equal(nudges[0]?.id, "nudge_tooth_36_pulpitis_K04.0");
		assert.equal(nudges[0]?.payload?.icd10, "K04.0");

		// Same tooth, updated ICD-10 K04.0 -> K04.1
		useVisitStore.setState({ visitAiDiagnosesByCode: { "36": "Пульпит K04.1" } });
		runner.render(undefined);
		await runner.flushAll();
		assert.equal(nudges[0]?.id, "nudge_tooth_36_pulpitis_K04.1");
		assert.equal(nudges[0]?.payload?.icd10, "K04.1");

		// Switch patient -> clears stale tooth nudge when new patient has no diagnosis
		useAppStore.setState({ activePatientId: "pat-B", activeTooth: 36 });
		useVisitStore.setState({ visitAiDiagnosesByCode: {}, visitToothStateByCode: {} });
		runner.render(undefined);
		await runner.flushAll();
		assert.equal(nudges.length, 0);
	});

	it("5. QuickCreateInvoiceModal/Presets/FormFields remove hardcoded 5k/10k, render empty presets honestly, block empty price submit, use font-sans, and resetDraft on close/patient switch", async () => {
		const emptyPresetsHtml = renderToStaticMarkup(
			React.createElement(QuickCreatePresets, {
				onSelectPreset: NOOP,
				currencyCode: "RUB",
				locale: "ru-RU",
			}),
		);
		assert.equal(emptyPresetsHtml.includes("5\u00a0000"), false);
		assert.equal(emptyPresetsHtml.includes("10\u00a0000"), false);
		assert.equal(emptyPresetsHtml.includes("A06.07.013"), false);
		assert.equal(emptyPresetsHtml.includes("A16.07.051"), false);
		assert.ok(emptyPresetsHtml.includes("quick-create-presets-empty"));

		// Duplicate code804n + name must yield strictly distinct raw React element keys (with id and without id fallback)
		const collectChildKeys = (node: unknown): Array<string | null> => {
			if (!React.isValidElement(node) || typeof node.props !== "object" || node.props === null) {
				return [];
			}
			const rawChildren: unknown = Reflect.get(node.props, "children");
			const kids = Array.isArray(rawChildren) ? rawChildren : rawChildren !== undefined ? [rawChildren] : [];
			const out: Array<string | null> = [];
			for (const kid of kids) {
				if (Array.isArray(kid)) {
					for (const inner of kid) {
						if (React.isValidElement(inner) && typeof inner.props === "object" && inner.props !== null) {
							if (Reflect.get(inner.props, "variant") === "secondary") {
								out.push(inner.key);
							} else {
								out.push(...collectChildKeys(inner));
							}
						}
					}
					continue;
				}
				if (React.isValidElement(kid) && typeof kid.props === "object" && kid.props !== null) {
					if (Reflect.get(kid.props, "variant") === "secondary") {
						out.push(kid.key);
					} else {
						out.push(...collectChildKeys(kid));
					}
				}
			}
			return out;
		};
		const dupWithIdsRunner = createHookRunner(() =>
			QuickCreatePresets({
				catalogServices: [
					{ id: "svc-a", code804n: "A01", name: "Осмотр", priceRub: 1500 },
					{ id: "svc-b", code804n: "A01", name: "Осмотр", priceRub: 2000 },
				],
				onSelectPreset: NOOP,
				currencyCode: "RUB",
				locale: "ru-RU",
			}),
		);
		const keysWithIds = collectChildKeys(dupWithIdsRunner.render(undefined)).slice(0, 2);
		dupWithIdsRunner.unmount();
		assert.deepEqual(keysWithIds, ["svc-a", "svc-b"]);

		const dupNoIdsRunner = createHookRunner(() =>
			QuickCreatePresets({
				catalogServices: [
					{ code804n: "A01", name: "Осмотр", priceRub: 1500 },
					{ code804n: "A01", name: "Осмотр", priceRub: 2000 },
				],
				onSelectPreset: NOOP,
				currencyCode: "RUB",
				locale: "ru-RU",
			}),
		);
		const keysNoIds = collectChildKeys(dupNoIdsRunner.render(undefined)).slice(0, 2);
		dupNoIdsRunner.unmount();
		assert.equal(new Set(keysNoIds).size, 2, `Duplicate code804n+name without id must still have unique keys, got ${JSON.stringify(keysNoIds)}`);
		assert.deepEqual(keysNoIds, ["A01-Осмотр-0", "A01-Осмотр-1"]);

		// mapPricelistToQuickCreateServices maps active items via kopecksToRubles and drops inactive/empty/negative
		const mappedServices = mapPricelistToQuickCreateServices([
			{
				id: "p-1",
				code: "C-1",
				code804n: "SVC-100",
				title: "  Чистка  ",
				category: "hygiene",
				priceKopecks: 350050,
				costKopecks: 0,
				durationMin: 40,
				isActive: true,
			},
			{
				id: "p-inactive",
				code: "C-2",
				title: "Архивная",
				category: "therapy",
				priceKopecks: 100000,
				costKopecks: 0,
				durationMin: 30,
				isActive: false,
			},
			{
				id: "p-empty",
				code: "C-3",
				title: "   ",
				category: "therapy",
				priceKopecks: 100000,
				costKopecks: 0,
				durationMin: 30,
				isActive: true,
			},
			{
				id: "p-neg",
				code: "C-4",
				title: "Отрицательная",
				category: "therapy",
				priceKopecks: -100,
				costKopecks: 0,
				durationMin: 30,
				isActive: true,
			},
		]);
		assert.deepEqual(mappedServices, [
			{ id: "p-1", code804n: "SVC-100", name: "Чистка", priceRub: 3500.5 },
		]);

		// InvoicesPrimaryModals must forward catalogServices into QuickCreateInvoiceModal
		const forwardedHtml = renderToStaticMarkup(
			React.createElement(InvoicesPrimaryModals, {
				isCreateModalOpen: true,
				setIsCreateModalOpen: NOOP,
				currentDoctorName: "Врач",
				clinicLegalName: "Клиника",
				catalogServices: mappedServices,
				invoices: [],
				handleCreateInvoice: NOOP,
				isInstallmentsModalOpen: false,
				setIsInstallmentsModalOpen: NOOP,
				setBankInstallmentInvoice: NOOP,
			}),
		);
		assert.equal(forwardedHtml.includes("quick-create-presets-empty"), false);
		assert.ok(forwardedHtml.includes("Чистка"));

		const formEmptyHtml = renderToStaticMarkup(
			React.createElement(QuickCreateFormFields, {
				newPatientName: "",
				setNewPatientName: NOOP,
				newServiceName: "",
				setNewServiceName: NOOP,
				newServicePriceRub: null,
				setNewServicePriceRub: NOOP,
				newIsWarranty100: false,
				currentDoctorName: "Врач",
				currencyCode: "RUB",
				locale: "ru-RU",
			}),
		);
		assert.equal(formEmptyHtml.includes('value="5000"'), false);
		assert.equal(formEmptyHtml.includes("font-mono"), false);
		assert.ok(formEmptyHtml.includes("font-sans tabular-nums"));

		// Interactive draft reset & validation checks
		class FakeHtmlElement {}
		Object.defineProperty(globalThis, "HTMLElement", { configurable: true, writable: true, value: FakeHtmlElement });
		Object.defineProperty(globalThis, "document", {
			configurable: true,
			writable: true,
			value: {
				activeElement: null,
				body: { nodeType: 1, style: { overflow: "" } },
				documentElement: { classList: { contains: () => false } },
				getElementById: () => null,
				querySelector: () => null,
			},
		});
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: {
				innerWidth: 1440,
				matchMedia: () => ({ matches: false }),
				setTimeout: () => 1,
				clearTimeout: NOOP,
				addEventListener: NOOP,
				removeEventListener: NOOP,
			},
		});
		const createdCalls: unknown[] = [];
		const toasts: string[] = [];
		const unsubToast = onClinicEvent("toast:show", (p) => toasts.push(p.text));
		try {
			const runner = track(
				createComponentRunner((p: { open: boolean; patientName: string }) => (
					<QuickCreateInvoiceModal
						isOpen={p.open}
						onClose={NOOP}
						patientName={p.patientName}
						currentDoctorName="Врач"
						catalogServices={[{ code804n: "SVC-1", name: "Консультация", priceRub: 2500 }]}
						onCreateInvoice={(payload) => createdCalls.push(payload)}
					/>
				)),
			);
			runner.render({ open: true, patientName: "Петров Иван" });
			await runner.flushAll();

			// Submitting with empty price must warn and NOT emit 5000 or 0
			const formEl = runner.findAll((el) => el.type === "form")[0];
			assert.ok(formEl);
			const onSubmit = formEl.props.onSubmit as (ev: { preventDefault: () => void }) => void;
			onSubmit({ preventDefault: NOOP });
			await runner.flushAll();
			assert.equal(createdCalls.length, 0);
			assert.ok(toasts.some((t) => t.includes("Укажите сумму к оплате")));

			// Select real catalog preset, verify value filled
			const presetBtn = runner.findButtonByText("Консультация");
			assert.ok(presetBtn);
			await runner.click(presetBtn);
			const priceInput = runner.findByTestId("input-new-invoice-price");
			assert.equal(priceInput?.props.value, "2500");

			// Click Cancel -> resets draft
			const cancelBtn = runner.findButtonByText("Отмена");
			assert.ok(cancelBtn);
			await runner.click(cancelBtn);
			assert.equal(runner.findByTestId("input-new-invoice-price")?.props.value, "");
			assert.equal(runner.findByTestId("input-new-invoice-service")?.props.value, "");

			// Select preset again, then switch patientName -> resets draft
			const presetBtn2 = runner.findButtonByText("Консультация");
			assert.ok(presetBtn2);
			await runner.click(presetBtn2);
			assert.equal(runner.findByTestId("input-new-invoice-price")?.props.value, "2500");
			runner.render({ open: true, patientName: "Сидорова Анна" });
			await runner.flushAll();
			assert.equal(runner.findByTestId("input-new-invoice-price")?.props.value, "");
			assert.equal(runner.findByTestId("input-new-invoice-patient")?.props.value, "Сидорова Анна");

			// Select preset again, submit -> emits exact 2500 and resets draft
			const presetBtn3 = runner.findButtonByText("Консультация");
			assert.ok(presetBtn3);
			await runner.click(presetBtn3);
			(runner.findAll((el) => el.type === "form")[0]?.props.onSubmit as (ev: { preventDefault: () => void }) => void)({
				preventDefault: NOOP,
			});
			await runner.flushAll();
			assert.equal(createdCalls.length, 1);
			assert.deepEqual(createdCalls[0], {
				patientName: "Сидорова Анна",
				serviceName: "Консультация",
				servicePriceRub: 2500,
				isWarranty100: false,
			});
			assert.equal(runner.findByTestId("input-new-invoice-price")?.props.value, "");
		} finally {
			unsubToast();
		}
	});

	it("6. ShiftOpsAlertsCard/Feed supports server load-more up to 100, cap notice >100, category filter, and partial-failure batch close", async () => {
		const token = makeFakeJwt({ organizationId: "org-605", userId: "adm-1", role: "senior_admin" });
		const store = new Map<string, string>([[DENTE_STAFF_TOKEN_KEY, token]]);
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: {
				location: { origin: "http://127.0.0.1:5173", pathname: "/", search: "", hash: "#shift" },
				localStorage: {
					getItem: (k: string) => store.get(k) ?? null,
					setItem: (k: string, v: string) => store.set(k, v),
					removeItem: (k: string) => store.delete(k),
				},
			},
		});
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, token);

		const fetchedLimits: number[] = [];
		globalThis.fetch = async (input) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (url.includes("/acknowledge")) {
				if (url.includes("/id-fail/")) {
					return new Response(JSON.stringify({ message: "Ошибка сервера" }), {
						status: 500,
						headers: { "content-type": "application/json" },
					});
				}
				if (url.includes("/id-409/")) {
					return new Response(JSON.stringify({ error: "AlertAlreadyClosed", message: "Уже закрыта" }), {
						status: 409,
						headers: { "content-type": "application/json" },
					});
				}
				return new Response(
					JSON.stringify({ success: true, id: "id-ok", status: "acknowledged", acknowledgedAt: "2026-12-29T21:00:00.000Z" }),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			const parsed = new URL(url, "http://127.0.0.1:5173");
			const limit = Number(parsed.searchParams.get("limit") ?? "50");
			fetchedLimits.push(limit);
			const items = Array.from({ length: Math.min(limit, 75) }, (_, i) =>
				makeAlert(i === 0 ? "id-ok" : i === 1 ? "id-fail" : i === 2 ? "id-409" : `id-${i}`),
			);
			return new Response(
				JSON.stringify({ ok: true, items, activeCount: 75, totalActiveCount: 75, clinicMode: "small_clinic" }),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		};

		await refreshClinicalOpsAlertsFeed({ force: true });
		await loadMoreClinicalOpsAlertsInFeed();
		assert.deepEqual(fetchedLimits, [50, 100], "loadMore must raise limit from 50 to 100");

		const batchRes = await acknowledgeBatchClinicalOpsAlertsInFeed(["id-ok", "id-fail", "id-409"]);
		assert.deepEqual(batchRes.succeededIds, ["id-ok"]);
		assert.equal(batchRes.failed.length, 2);
		await new Promise((r) => setTimeout(r, 20));
		assert.equal(fetchedLimits.length, 3, "409 inside batch acknowledge must trigger background feed refresh");

		// UI renders load-more button when 50 < 75, and cap notice when 100 < 124
		const fiftyItems = Array.from({ length: 50 }, (_, i) => makeAlert(`a-${i}`));
		const fiftyHtml = renderToStaticMarkup(
			React.createElement(ShiftOpsAlertsCard, {
				items: fiftyItems,
				totalActiveCount: 75,
				hasMoreOnServer: true,
				onLoadMore: NOOP,
				onAcknowledge: NOOP,
				onAcknowledgeBatch: NOOP,
				onNavigate: NOOP,
			}),
		);
		assert.ok(fiftyHtml.includes("shift-ops-alerts-batch-ack"));
		assert.ok(fiftyHtml.includes("Отметить показанные (3)"));

		// Expand list to verify load-more and category chips appear
		const runner = track(
			createComponentRunner(() => (
				<ShiftOpsAlertsCard
					items={[
						makeAlert("m-1", { taskCode: "MISSING_EMR_DIARY" }),
						makeAlert("m-2", { taskCode: "MISSING_EMR_DIARY" }),
						makeAlert("l-1", { taskCode: "ZTL_OVERDUE", alertDomain: "ztl_lookahead" }),
						makeAlert("l-2", { taskCode: "ZTL_OVERDUE", alertDomain: "ztl_lookahead" }),
					]}
					totalActiveCount={75}
					hasMoreOnServer={true}
					onLoadMore={NOOP}
					onAcknowledge={NOOP}
					onAcknowledgeBatch={NOOP}
					onNavigate={NOOP}
				/>
			)),
		);
		runner.render(undefined);
		const expandBtn = runner.findButtonByText("Показать ещё 1 задачу");
		assert.ok(expandBtn);
		await runner.click(expandBtn);
		assert.ok(runner.findByTestId("shift-ops-alerts-categories"));
		assert.ok(runner.findByTestId("shift-ops-alerts-load-more"));

		const hundredItems = Array.from({ length: 100 }, (_, i) => makeAlert(`c-${i}`));
		const capRunner = track(
			createComponentRunner(() => (
				<ShiftOpsAlertsCard
					items={hundredItems}
					totalActiveCount={124}
					isCappedByServerLimit={true}
					onAcknowledge={NOOP}
					onAcknowledgeBatch={NOOP}
					onNavigate={NOOP}
				/>
			)),
		);
		capRunner.render(undefined);
		const capExpandBtn = capRunner.findButtonByText("Показать ещё 97 задач");
		assert.ok(capExpandBtn);
		await capRunner.click(capExpandBtn);
		assert.ok(capRunner.findByTestId("shift-ops-alerts-cap-notice"));
	});
});
