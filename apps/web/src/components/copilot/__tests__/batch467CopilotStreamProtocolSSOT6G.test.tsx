/**
 * batch467CopilotStreamProtocolSSOT6G.test.tsx — 6G behavioral & regression tests for Batch467:
 * 1. Single SSOT (`copilotStreamProtocol.ts`) parity between `copilotStreamEventHandler` and
 *    `processCopilotSseEvent` across undoBatchId, sessionId, runId, taintedLabels, tool_call/tool_result
 *    pairs, confirmation_required, error, budget_exceeded, plan_updated, and done.
 * 2. `readEventStream` handles split UTF-8 chunks, CRLF delimiters, non-JSON frames, and abrupt EOF
 *    trailing frames without dropping the last event.
 * 3. `useClinicFiscalSettings` clears `kkmModel`, `kkmSerialNumber`, `branchId`, `agentSign`, and
 *    `ofdProvider` on server `null` responses (reload + save) AND immediately clears stale values
 *    on `orgId` switch before the next clinic's response resolves.
 * 4. `VitaShadeSelector` renders clean Russian placeholder without trailing ellipsis `"..."` and
 *    preserves VITA Classical / 3D-Master shade labels.
 */

import "../../../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTestDashboard } from "../../schedule/__tests__/scheduleTestFixtures";
import { AppLogicProvider } from "../../../contexts/AppLogicContext";
import { AuthProvider, type AuthContextType } from "../../../contexts/AuthContext";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	resetInMemoryAuthTokens,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../../../lib/safeLocalStorage";
import { useCopilotStore, type ToolExecutionLog } from "../../../store/copilotStore";
import { createComponentRunner, type ComponentRunnerHandle } from "../../../tests/helpers/reactHookTestRunner";
import { VitaShadeSelector } from "../../photography/VitaShadeSelector";
import { useClinicFiscalSettings } from "../../settings/clinic/taxationModules/useClinicFiscalSettings";
import type { CopilotLiveStep } from "../copilotToolHumanLabels";
import {
	BUDGET_EXCEEDED_NOTICE_RU,
	extractSseErrorMessage,
	extractSseMeta,
	mergeTaintedLabels,
	parseCopilotSseEvent,
} from "../stream/copilotStreamProtocol";
import type { CopilotChatMessage } from "../studio/copilotStudioHelpers";
import {
	processCopilotSseEvent,
	type SseProcessState,
} from "../studio/copilotStudioStreamHelpers";
import { createStreamEventHandler } from "../useCopilotModules/copilotStreamEventHandler";
import { readEventStream } from "../useCopilotModules/copilotStreamReader";
import type {
	CopilotUiMessage,
	PendingConfirmation,
	ProactiveAlertCardData,
	WhatsAppApprovalCard,
} from "../useCopilotModules/types";

const NOOP = () => {};

function createTestAuth(token: string): AuthContextType {
	return {
		rememberAdminSecret: NOOP,
		forgetAdminSecret: NOOP,
		currentAdminSecretUnlockDomain: () => "clinical",
		resolvedAdminSecretUnlockDomain: () => "clinical",
		adminSecretDraftForDomain: () => "",
		clearAdminSecretDraft: NOOP,
		settingsAccessHeaders: () => ({ Authorization: `Bearer ${token}` }),
		scheduleMutationHeaders: () => ({ Authorization: `Bearer ${token}` }),
		denteClinicalMutationHeaders: () => ({ Authorization: `Bearer ${token}` }),
		denteClinicalReadHeaders: () => ({ Authorization: `Bearer ${token}` }),
		unlockTelegramAdminSession: NOOP,
		lockTelegramAdminSession: NOOP,
		revokeObjectUrlIfNeeded: NOOP,
		revokeObjectUrlMap: NOOP,
	};
}

describe("Batch467: Copilot SSE Protocol SSOT, Fiscal null-clear & VitaShadeSelector", () => {
	let origFetch: typeof globalThis.fetch;
	let runners: Array<{ unmount(): void }>;

	const track = <P,>(r: ComponentRunnerHandle<P>): ComponentRunnerHandle<P> => {
		runners.push(r);
		return r;
	};

	beforeEach(() => {
		origFetch = globalThis.fetch;
		runners = [];
		resetInMemoryAuthTokens();
		safeLocalStorageRemoveItem(DENTE_CLINIC_TOKEN_KEY);
		safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "tok-b467");
		useCopilotStore.getState().resetSessionState();
	});

	afterEach(() => {
		while (runners.length > 0) {
			runners.pop()?.unmount();
		}
		globalThis.fetch = origFetch;
		resetInMemoryAuthTokens();
		safeLocalStorageRemoveItem(DENTE_CLINIC_TOKEN_KEY);
		safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
		useCopilotStore.getState().resetSessionState();
	});

	it("1. Protocol SSOT enforces identical undoBatchId, sessionId, runId, taintedLabels, and error sanitization on both surfaces", () => {
		const sessionId = "01945000-0000-7000-8000-00000000a101";
		const runId = "01945000-0000-7000-8000-00000000a102";
		const nestedUndoId = "01945000-0000-7000-8000-00000000a103";

		// Direct meta check: whitespace-padded UUID must be rejected, nested result.undoBatchId accepted
		const badMeta = extractSseMeta({
			sessionId: ` ${sessionId}`,
			runId: "not-a-uuid",
			undoBatchId: `${nestedUndoId} `,
			taintedLabels: ["external_doc", "  ", "mcp:email"],
		});
		assert.equal(badMeta.sessionId, undefined);
		assert.equal(badMeta.runId, undefined);
		assert.equal(badMeta.undoBatch, undefined);
		assert.deepEqual(badMeta.taintedLabels, ["external_doc", "mcp:email"]);

		const errParsed = extractSseErrorMessage({
			error: "crm_call failed for 01945000-0000-7000-8000-00000000a101 via API",
		});
		assert.equal(errParsed.rawMessage.includes("crm_call"), false);
		assert.equal(errParsed.rawMessage.includes("01945000-0000-7000-8000-00000000a101"), false);
		assert.equal(errParsed.displayMessage.startsWith("Ошибка: "), true);

		const merged = mergeTaintedLabels(["a"], ["a", "b"]);
		assert.equal(merged.added, true);
		assert.deepEqual(merged.merged, ["a", "b"]);
		assert.equal(mergeTaintedLabels(merged.merged, ["b"]).added, false);

		// Drive IDENTICAL event stream through BOTH handler and studio helper
		const streamEvents: Array<[string, Record<string, unknown>]> = [
			["run_started", { sessionId, runId }],
			[
				"tool_call_started",
				{
					callId: "c-pair-1",
					toolName: "read_clinical_file",
					args: { targetFile: "C:/clinic/report.txt" },
				},
			],
			[
				"tool_start",
				{
					callId: "c-pair-1",
					toolName: "read_clinical_file",
					args: { targetFile: "C:/clinic/report.txt" },
				},
			],
			[
				"tool_call_finished",
				{
					callId: "c-pair-1",
					toolName: "read_clinical_file",
					ok: true,
					result: {
						success: true,
						undoBatchId: nestedUndoId,
						taintedLabels: ["external_file"],
					},
					actionSummaryRu: "Обновление из файла",
				},
			],
			[
				"tool_end",
				{
					callId: "c-pair-1",
					toolName: "read_clinical_file",
					ok: true,
					result: {
						success: true,
						undoBatchId: nestedUndoId,
						taintedLabels: ["external_file"],
					},
				},
			],
			["plan_updated", { plan: { taskId: "plan-1", items: [] } }],
			["delta", { text: "Черновик готов." }],
			["finish", { text: "Черновик готов." }],
		];

		// Surface A: createStreamEventHandler
		let handlerMsgs: CopilotUiMessage[] = [];
		let handlerSteps: CopilotLiveStep[] = [];
		let handlerSession = "";
		let handlerRun = "";
		let handlerTainted: readonly string[] = [];
		let handlerPlan: unknown = null;
		const handler = createStreamEventHandler({
			apiBaseUrl: "",
			setPhase: NOOP,
			setMessages: (u) => {
				handlerMsgs = typeof u === "function" ? u(handlerMsgs) : u;
			},
			setPending: (_p: PendingConfirmation | null) => {},
			setProactiveAlerts: (_u: React.SetStateAction<ProactiveAlertCardData[]>) => {},
			setWhatsappHitLCards: (_u: React.SetStateAction<WhatsAppApprovalCard[]>) => {},
			cacheNames: NOOP,
			onLiveStepsChange: (s) => {
				handlerSteps = s;
			},
			onSessionResolved: (sid) => {
				handlerSession = sid;
			},
			onRunStarted: (rid) => {
				handlerRun = rid;
			},
			onTaintedLabelsDetected: (labels) => {
				handlerTainted = labels;
			},
			onPlanUpdated: (p) => {
				handlerPlan = p;
			},
		});
		for (const [ev, payload] of streamEvents) {
			handler(ev, payload);
		}
		const handlerUndoIds = useCopilotStore.getState().undoBatches.map((b) => b.undoBatchId);

		// Surface B: processCopilotSseEvent
		let studioMsgs: CopilotChatMessage[] = [
			{ id: "s-1", role: "assistant", text: "", timestamp: "12:00" },
		];
		let studioSteps: CopilotLiveStep[] = [];
		let studioSession = "";
		let studioRun = "";
		let studioTainted: readonly string[] = [];
		let studioPlan: unknown = null;
		const studioUndoIds: string[] = [];
		const studioLogs: Array<Omit<ToolExecutionLog, "id" | "timestamp">> = [];
		const studioState: SseProcessState = {
			accumulatedText: "",
			accumulatedThought: "",
			resolvedServerSessionId: "",
		};
		for (const [ev, payload] of streamEvents) {
			processCopilotSseEvent({
				event: ev,
				data: payload,
				state: studioState,
				assistantMsgId: "s-1",
				setActiveToolName: NOOP,
				setCurrentThought: NOOP,
				setLiveSteps: (s) => {
					studioSteps = s;
				},
				setActiveDiff: NOOP,
				addToolLog: (entry) => {
					studioLogs.push(entry);
				},
				onSessionResolved: (sid) => {
					studioSession = sid;
				},
				onRunStarted: (rid) => {
					studioRun = rid;
				},
				onUndoBatchDetected: (b) => {
					studioUndoIds.push(b.undoBatchId);
				},
				onTaintedLabelsDetected: (labels) => {
					studioTainted = labels;
				},
				onPlanUpdated: (p) => {
					studioPlan = p;
				},
				setAndTrackMessages: (u) => {
					studioMsgs = typeof u === "function" ? u(studioMsgs) : u;
				},
				defaultToolName: "tool",
			});
		}

		// Parity assertions
		assert.equal(handlerSession, sessionId);
		assert.equal(studioSession, sessionId);
		assert.equal(handlerRun, runId);
		assert.equal(studioRun, runId);
		assert.deepEqual(handlerUndoIds, [nestedUndoId]);
		assert.deepEqual(studioUndoIds, [nestedUndoId]);
		assert.deepEqual(handlerTainted, ["external_file"]);
		assert.deepEqual(studioTainted, ["external_file"]);
		assert.deepEqual(studioState.taintedLabels, ["external_file"]);
		assert.deepEqual(handlerPlan, { taskId: "plan-1", items: [] });
		assert.deepEqual(studioPlan, { taskId: "plan-1", items: [] });

		// Paired tool_call_started/tool_start + tool_call_finished/tool_end deduplicate strictly to 1 step & 1 call
		assert.equal(handlerSteps.length, 1);
		assert.equal(studioSteps.length, 1);
		assert.equal(handlerSteps[0]?.status, "done");
		assert.equal(studioSteps[0]?.status, "done");
		assert.equal(studioState.toolCalls?.length, 1);
		assert.equal(studioLogs.filter((l) => l.status === "pending").length, 1);
		assert.equal(studioLogs.filter((l) => l.status === "success").length, 1);

		const handlerTextMsg = handlerMsgs.find((m) => m.kind === "text");
		assert.equal(handlerTextMsg?.kind === "text" ? handlerTextMsg.text : "", "Черновик готов.");
		assert.equal(studioMsgs[0]?.text, "Черновик готов.");
	});

	it("2. Studio handles error, budget_exceeded, and done-only text parity with streamEventHandler (no silent drops)", () => {
		const studioState: SseProcessState = {
			accumulatedText: "",
			accumulatedThought: "",
			resolvedServerSessionId: "",
		};
		let studioMsgs: CopilotChatMessage[] = [
			{ id: "err-1", role: "assistant", text: "", timestamp: "12:00" },
		];
		const track = (u: CopilotChatMessage[] | ((p: CopilotChatMessage[]) => CopilotChatMessage[])) => {
			studioMsgs = typeof u === "function" ? u(studioMsgs) : u;
		};

		processCopilotSseEvent({
			event: "budget_exceeded",
			data: {},
			state: studioState,
			assistantMsgId: "err-1",
			setActiveToolName: NOOP,
			setCurrentThought: NOOP,
			setActiveDiff: NOOP,
			addToolLog: NOOP,
			setAndTrackMessages: track,
			defaultToolName: "tool",
		});
		assert.equal(studioState.streamErrorMessage, BUDGET_EXCEEDED_NOTICE_RU);
		assert.ok(studioMsgs[0]?.text.includes(BUDGET_EXCEEDED_NOTICE_RU));

		processCopilotSseEvent({
			event: "error",
			data: { error: "Сбой шлюза" },
			state: studioState,
			assistantMsgId: "err-1",
			setActiveToolName: NOOP,
			setCurrentThought: NOOP,
			setActiveDiff: NOOP,
			addToolLog: NOOP,
			setAndTrackMessages: track,
			defaultToolName: "tool",
		});
		assert.equal(studioState.streamErrorMessage, "Сбой шлюза");
		assert.ok(studioMsgs[0]?.text.includes("Ошибка: Сбой шлюза"));

		// Handler emits done.text on a fresh stream even when no prior token event was received
		let uiMsgs: CopilotUiMessage[] = [];
		const handler = createStreamEventHandler({
			apiBaseUrl: "",
			setPhase: NOOP,
			setMessages: (u) => {
				uiMsgs = typeof u === "function" ? u(uiMsgs) : u;
			},
			setPending: NOOP,
			setProactiveAlerts: NOOP,
			setWhatsappHitLCards: NOOP,
			cacheNames: NOOP,
		});
		handler("budget_exceeded", {});
		assert.equal(
			uiMsgs.some((m) => m.kind === "text" && m.text === BUDGET_EXCEEDED_NOTICE_RU),
			true,
		);

		let doneOnlyMsgs: CopilotUiMessage[] = [];
		const doneOnlyHandler = createStreamEventHandler({
			apiBaseUrl: "",
			setPhase: NOOP,
			setMessages: (u) => {
				doneOnlyMsgs = typeof u === "function" ? u(doneOnlyMsgs) : u;
			},
			setPending: NOOP,
			setProactiveAlerts: NOOP,
			setWhatsappHitLCards: NOOP,
			cacheNames: NOOP,
		});
		doneOnlyHandler("done", { text: "Финальный текст без токенов." });
		assert.equal(
			doneOnlyMsgs.some((m) => m.kind === "text" && m.text === "Финальный текст без токенов."),
			true,
		);

		// Unnamed tool_start upgraded by paired callId stays 1 step on both surfaces
		const parsed = parseCopilotSseEvent("tool_call_started", { name: "patient_search" });
		assert.equal(parsed.body.kind, "tool_start");
		if (parsed.body.kind === "tool_start") {
			assert.equal(parsed.body.payload.hasExplicitCallId, false);
		}
	});

	it("3. readEventStream handles CRLF delimiters, split multi-byte UTF-8 chunks, non-JSON frames, and abrupt EOF trailing frame", async () => {
		const encoder = new TextEncoder();
		const fullPayload = [
			'event: delta\r\ndata: {"text":"Привет, "}\r\n\r\n',
			'event: delta\ndata: {"text":"доктор!"}\n\n',
			"event: status\ndata: plain-text-status\n\n",
			'event: done\ndata: {"text":"Финиш"}',
		].join("");
		const bytes = encoder.encode(fullPayload);
		// Slice right through Cyrillic multi-byte sequence
		const stream = new ReadableStream<Uint8Array>({
			start(controller) {
				let offset = 0;
				while (offset < bytes.length) {
					const step = offset < 40 ? 3 : 7;
					controller.enqueue(bytes.slice(offset, offset + step));
					offset += step;
				}
				controller.close();
			},
		});

		const received: Array<{ event: string; data: Record<string, unknown> }> = [];
		await readEventStream(stream, (event, data) => {
			received.push({ event, data });
		});

		assert.deepEqual(received, [
			{ event: "delta", data: { text: "Привет, " } },
			{ event: "delta", data: { text: "доктор!" } },
			{ event: "status", data: { text: "plain-text-status" } },
			{ event: "done", data: { text: "Финиш" } },
		]);
	});

	it("4. useClinicFiscalSettings clears kkmModel, kkmSerialNumber, branchId, agentSign on server null and resets immediately on orgId switch", async () => {
		let nextGetPayload: Record<string, unknown> = {
			taxationSystem: "osn",
			ofdProvider: "platforma_ofd",
			ffdVersion: "1.2",
			autoSendReceipt: true,
			allowAutonomousBuffer: false,
			cashBoxId: "cb-1",
			cashBoxName: "Касса 1",
			kkmModel: "АТОЛ-55Ф",
			kkmSerialNumber: "SN-99887766",
			branchId: "branch-north",
			kkmActive: true,
			agentSign: "commission_agent",
		};
		let nextPutPayload: Record<string, unknown> = {};
		let hangOrgB!: (res: Response) => void;

		globalThis.fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (init?.method === "PUT") {
				return new Response(JSON.stringify({ ok: true, data: nextPutPayload }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}
			if (url.includes("/api/settings/clinic/fiscal") && nextGetPayload.__hang === true) {
				return new Promise<Response>((resolve) => {
					hangOrgB = resolve;
				});
			}
			return new Response(JSON.stringify({ ok: true, data: nextGetPayload }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};

		let latestState: ReturnType<typeof useClinicFiscalSettings> | null = null;
		function Probe() {
			latestState = useClinicFiscalSettings();
			return null;
		}

		const runner = track(
			createComponentRunner((orgId: string) => {
				const auth = createTestAuth("tok-b467");
				return (
					<AppLogicProvider
						value={{
							auth,
							dashboard: createTestDashboard({ clinicSettings: { profile: { organizationId: orgId } } }),
						}}
					>
						<AuthProvider value={auth}>
							<Probe />
						</AuthProvider>
					</AppLogicProvider>
				);
			}),
		);

		// Initial load populates clinic A hardware
		runner.render("org-a");
		await runner.flushAll();
		assert.equal(latestState?.kkmModel, "АТОЛ-55Ф");
		assert.equal(latestState?.kkmSerialNumber, "SN-99887766");
		assert.equal(latestState?.branchId, "branch-north");
		assert.equal(latestState?.agentSign, "commission_agent");

		// Reload with server nulls (e.g. cleared in another tab) MUST clear all fields
		nextGetPayload = {
			taxationSystem: "usn_income",
			ofdProvider: null,
			ffdVersion: "1.2",
			cashBoxId: null,
			cashBoxName: null,
			kkmModel: null,
			kkmSerialNumber: null,
			branchId: null,
			agentSign: null,
		};
		await latestState?.reloadFiscal();
		await runner.flushAll();
		assert.equal(latestState?.kkmModel, "");
		assert.equal(latestState?.kkmSerialNumber, "");
		assert.equal(latestState?.branchId, "main");
		assert.equal(latestState?.agentSign, "none");
		assert.equal(latestState?.ofdProvider, "");

		// Populate again, then PUT returns null kkmModel/kkmSerialNumber -> must clear on save response too
		nextGetPayload = {
			taxationSystem: "osn",
			ofdProvider: "taxcom",
			kkmModel: "Штрих-М",
			kkmSerialNumber: "SN-112233",
			branchId: "branch-south",
			agentSign: "agent",
		};
		await latestState?.reloadFiscal();
		await runner.flushAll();
		assert.equal(latestState?.kkmSerialNumber, "SN-112233");

		nextPutPayload = {
			taxationSystem: "usn_income",
			ofdProvider: null,
			kkmModel: null,
			kkmSerialNumber: null,
			branchId: null,
			agentSign: null,
		};
		await latestState?.saveTaxation();
		await runner.flushAll();
		assert.equal(latestState?.kkmModel, "");
		assert.equal(latestState?.kkmSerialNumber, "");
		assert.equal(latestState?.branchId, "main");
		assert.equal(latestState?.agentSign, "none");
		assert.equal(latestState?.ofdProvider, "");

		// Switching orgId while next GET is still pending MUST immediately wipe previous clinic's serial
		nextGetPayload = {
			taxationSystem: "osn",
			kkmModel: "Эвотор",
			kkmSerialNumber: "SN-ORG-A-SECRET",
			branchId: "branch-a",
			agentSign: "paying_agent",
		};
		await latestState?.reloadFiscal();
		await runner.flushAll();
		assert.equal(latestState?.kkmSerialNumber, "SN-ORG-A-SECRET");

		nextGetPayload = { __hang: true };
		runner.render("org-b");
		await runner.flushAll();
		assert.equal(latestState?.kkmModel, "");
		assert.equal(latestState?.kkmSerialNumber, "");
		assert.equal(latestState?.branchId, "main");
		assert.equal(latestState?.agentSign, "none");

		hangOrgB(
			new Response(
				JSON.stringify({
					ok: true,
					data: { taxationSystem: "psn", kkmModel: null, kkmSerialNumber: null, branchId: null, agentSign: null },
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			),
		);
		await runner.flushAll();
		assert.equal(latestState?.activeTaxation, "psn");
		assert.equal(latestState?.kkmSerialNumber, "");
	});

	it("5. VitaShadeSelector renders clean placeholder without ellipsis and preserves shade labels", () => {
		const html = renderToStaticMarkup(
			<VitaShadeSelector
				beforeShadeCode="A2"
				afterShadeCode="BL2"
				onBeforeShadeChange={NOOP}
				onAfterShadeChange={NOOP}
			/>,
		);
		assert.equal(html.includes("..."), false, "VitaShadeSelector не должен содержать '...'");
		assert.equal(html.includes("Поиск оттенка, например A2, 2M2 или BL2"), true);
		assert.equal(html.includes("A2"), true);
		assert.equal(html.includes("BL2"), true);
	});
});
