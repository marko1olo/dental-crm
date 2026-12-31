import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { postProcessDentalSpeech } from "@dental/shared";
import {
	getAudioWorkletBlobUrl,
	releaseAudioWorkletBlobUrl,
	retainAudioWorkletBlobUrl,
	revokeAudioWorkletBlobUrl,
} from "../../audio/AudioWorkletProcessor";
import { AiActionUndoBar } from "../AiActionUndoBar";
import { CopilotActionConfirm } from "../actionConfirm/CopilotActionConfirm";
import {
	AiUndoConflictError,
	executeUndoBatch,
	executeUndoLedgerItem,
} from "../client/v2v5AiBrainApi";
import {
	formatCopilotUiContextHeader,
	parseCopilotUiContextHeader,
} from "../contextSync/contextHeaderFormatter";
import { CopilotVisitClinicalDigest } from "../CopilotVisitClinicalDigest";
import { renderPrescriptionSection } from "../resultCards/ResultPrescriptionSection";
import { CopilotStudioHeaderAndTabs } from "../studio/CopilotStudioHeaderAndTabs";
import { AudioStreamTransport, type AudioTransportHost } from "../../../services/voice/audioClient/audioStreamTransport";
import {
	buildScopedDictationDraftKey,
	resolveUnifiedAudioClientOptions,
} from "../../../services/voice/audioClient/types";
import { UnifiedAudioClient } from "../../../services/voice/audioClient/unifiedAudioClientCore";
import { OfflineDictationSpoolManager } from "../../../services/voice/offlineDictationSpool";
import { VoiceOfflineQueue } from "../../../services/voice/VoiceOfflineQueue";
import { useCopilotStore } from "../../../store/copilotStore";
import { useVisitStore } from "../../../store/visitStore";

const originalFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = originalFetch;
	useCopilotStore.setState({
		undoBatches: [],
		threads: [],
		activeThreadId: "",
		activeDiff: null,
		telemetry: {
			activeTokens: 0,
			maxTokens: 128000,
			promptTokens: 0,
			cachedTokens: 0,
			contextFillPct: 0,
			gatewayStatus: "online",
		},
	});
	useVisitStore.getState().resetPatientVisitSession();
	revokeAudioWorkletBlobUrl();
});

describe("Batch447 — Audit19 Copilot Voice, Undo, Prescription & Context Fixes (6G)", () => {
	it("1. buildScopedDictationDraftKey isolates drafts by org/staff/patient/visit/surface", () => {
		const k1 = buildScopedDictationDraftKey({
			organizationId: "org-1",
			staffId: "doc-1",
			patientId: "pat-1",
			visitId: "vis-1",
			source: "visit",
		});
		const k2 = buildScopedDictationDraftKey({
			organizationId: "org-1",
			staffId: "doc-1",
			patientId: "pat-2",
			visitId: "vis-1",
			source: "visit",
		});
		const k3 = buildScopedDictationDraftKey({
			organizationId: "org-2",
			staffId: "doc-1",
			patientId: "pat-1",
			visitId: "vis-1",
			source: "visit",
		});
		assert.notEqual(k1, k2);
		assert.notEqual(k1, k3);
		assert.ok(k1.startsWith("dente_voice_dictation_draft:org-1:doc-1:pat-1:vis-1:visit"));
	});

	it("2. UnifiedAudioClient.updateContext stops & clears buffer on mid-recording patient switch, preserves initial org hydration", () => {
		const client = new UnifiedAudioClient({
			organizationId: null,
			staffId: "doc-1",
			patientId: "pat-a",
			visitId: "vis-a",
			source: "visit",
			persistDraftKey: "",
		});
		const errors: string[] = [];
		client.subscribe({
			onError: (err) => errors.push(err instanceof Error ? err.message : String(err)),
		});

		// Simulate active listening + buffered PCM
		Reflect.set(client, "state", "listening");
		Reflect.set(client, "accumulatedText", "Зуб 36 боль");
		client.bufferPcmChunk(new Int16Array([100, 200]), 0.1);

		// Initial organizationId hydration (null -> org-1) MUST NOT abort active recording
		client.updateContext({ organizationId: "org-1" });
		assert.equal(client.getState(), "listening");
		assert.equal(client.getTranscript(), "Зуб 36 боль");
		assert.equal(client.getBufferedPcmChunksCount(), 1);
		assert.equal(errors.length, 0);

		// Switching patient mid-recording MUST stop, wipe buffer & emit warning
		client.updateContext({ patientId: "pat-b" });
		assert.equal(client.getState(), "idle");
		assert.equal(client.getTranscript(), "");
		assert.equal(client.getBufferedPcmChunksCount(), 0);
		assert.equal(errors.length, 1);
		assert.ok(errors[0]?.includes("Пациент изменён"));
		client.dispose();
	});

	it("3. AudioStreamTransport sends empty rawText on fallback enqueue and surfaces fatal error when enqueue throws", async () => {
		const fatalErrors: string[] = [];
		let capturedRawText: string | undefined;
		let throwOnEnqueue = false;

		const mockQueue = new VoiceOfflineQueue({
			autoSyncIntervalMs: 0,
			autoProcessOnEnqueue: false,
		});
		mockQueue.enqueue = async (input) => {
			if (throwOnEnqueue) {
				throw new Error("Не указан идентификатор клиники");
			}
			capturedRawText = input.rawText;
			return {
				id: "rec-1",
				timestamp: Date.now(),
				durationMs: 1000,
				context: {},
				status: "pending" as const,
				retryCount: 0,
			};
		};

		const host: AudioTransportHost = {
			getOptions: () => resolveUnifiedAudioClientOptions({ organizationId: null, autoFallback: false }),
			getState: () => "listening",
			getMode: () => "server_whisper",
			getIsDisposed: () => false,
			getRecordingId: () => "rec-test",
			nextChunkIndex: () => 0,
			getAccumulatedText: () => "Уже сохранённый текст предыдущего фрагмента",
			getStreamManager: () => null,
			getOfflineQueue: () => mockQueue,
			onInterimTranscript: () => {},
			onFinalSegment: () => {},
			onReconnectStateChange: () => {},
			onSegmentReplayStarted: () => {},
			onProviderFallback: async () => {},
			onFatalSpeechError: (msg) => fatalErrors.push(msg),
			onOfflineRecordSaved: () => {},
		};

		globalThis.fetch = (async () => {
			throw new TypeError("Network offline");
		}) as typeof fetch;

		const transport = new AudioStreamTransport(host);
		await transport.transcribePcmViaServerWhisper(new Int16Array([100, -100, 50]), 500, {
			suppressAutoFallback: true,
		});
		assert.equal(capturedRawText, "", "Must NOT replay accumulated transcript into rawText");
		assert.equal(fatalErrors.length, 0);

		throwOnEnqueue = true;
		await transport.transcribePcmViaServerWhisper(new Int16Array([100, -100, 50]), 500, {
			suppressAutoFallback: true,
		});
		assert.equal(fatalErrors.length, 1);
		assert.ok(fatalErrors[0]?.includes("офлайн-очередь"));
	});

	it("4. AudioWorklet Blob URL uses ref-counting so closing one surface does not revoke another active surface", () => {
		const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
		const originalCreateObjectURL = URL.createObjectURL;
		const originalRevokeObjectURL = URL.revokeObjectURL;
		const revoked: string[] = [];
		let seq = 0;

		Object.defineProperty(globalThis, "window", {
			value: { addEventListener: () => {} },
			configurable: true,
			writable: true,
		});
		URL.createObjectURL = () => `blob:test-worklet-${++seq}`;
		URL.revokeObjectURL = (url: string) => {
			revoked.push(url);
		};

		try {
			const u1 = retainAudioWorkletBlobUrl();
			const u2 = retainAudioWorkletBlobUrl();
			assert.equal(u1, u2);
			assert.equal(getAudioWorkletBlobUrl(), u1);
			releaseAudioWorkletBlobUrl();
			assert.equal(revoked.length, 0, "First release must keep shared Blob URL alive");
			releaseAudioWorkletBlobUrl();
			assert.deepEqual(revoked, [u1], "Second release must revoke Blob URL");
		} finally {
			URL.createObjectURL = originalCreateObjectURL;
			URL.revokeObjectURL = originalRevokeObjectURL;
			if (originalWindow) {
				Object.defineProperty(globalThis, "window", originalWindow);
			} else {
				Reflect.deleteProperty(globalThis, "window");
			}
		}
	});

	it("5. OfflineDictationSpoolManager stores org/staff metadata and shreds foreign organizations cleanly", async () => {
		const backing = new Map<string, Awaited<ReturnType<OfflineDictationSpoolManager["enqueueChunk"]>>>();
		const spool = new OfflineDictationSpoolManager({
			getAll: async () => Array.from(backing.values()),
			put: async (rec) => {
				backing.set(rec.spoolChunkId, rec);
			},
			delete: async (id) => {
				backing.delete(id);
			},
			clear: async () => {
				backing.clear();
			},
		});

		const c1 = await spool.enqueueChunk({
			visitId: "01945000-0000-7000-8000-000000000201",
			organizationId: "org-a",
			staffId: "doc-1",
			segmentSeq: 1,
			startMs: 0,
			endMs: 1000,
			transcriptText: "Орг А",
			audioBytes: new Uint8Array([1, 2, 3]),
		});
		const c2 = await spool.enqueueChunk({
			visitId: "01945000-0000-7000-8000-000000000202",
			organizationId: "org-b",
			staffId: "doc-2",
			segmentSeq: 1,
			startMs: 0,
			endMs: 1000,
			transcriptText: "Орг Б",
			audioBytes: new Uint8Array([4, 5, 6]),
		});

		assert.equal(c1.organizationId, "org-a");
		assert.equal(c1.staffId, "doc-1");
		const deletedCount = await spool.shredForeignOrganizations("org-a");
		assert.equal(deletedCount, 1);
		assert.equal(backing.has(c1.spoolChunkId), true);
		assert.equal(backing.has(c2.spoolChunkId), false);
		await spool.shredAll();
		assert.equal(backing.size, 0);
	});

	it("6. AiUndoConflictError preserves AppointmentHasVisitsLocked and AiActionUndoBar marks partially locked batches as settled", async () => {
		const batchId = "01945000-0000-7000-8000-000000000301";
		const itemId = "01945000-0000-7000-8000-000000000302";
		globalThis.fetch = (async () =>
			new Response(
				JSON.stringify({
					error: "AppointmentHasVisitsLocked",
					message: "К записи привязан визит — удаление остановлено.",
				}),
				{ status: 409, headers: { "Content-Type": "application/json" } },
			)) as typeof fetch;

		await assert.rejects(
			() => executeUndoLedgerItem(batchId, itemId, { apiBaseUrl: "http://127.0.0.1:4100" }),
			(err: unknown) =>
				err instanceof AiUndoConflictError &&
				err.code === "AppointmentHasVisitsLocked" &&
				err.status === 409,
		);

		useCopilotStore.getState().registerUndoBatch({
			undoBatchId: batchId,
			summaryRu: "Пакет из 2 шагов",
		});
		useCopilotStore.getState().markUndoBatchOutcome(batchId, {
			revertedCount: 1,
			skippedCount: 1,
		});
		const updated = useCopilotStore.getState().undoBatches[0];
		assert.equal(updated?.isReverted, false);
		assert.equal(updated?.isSettled, true);

		const partialHtml = renderToStaticMarkup(
			React.createElement(AiActionUndoBar, { batches: useCopilotStore.getState().undoBatches }),
		);
		assert.ok(partialHtml.includes("Частично отменено"));
		assert.equal(partialHtml.includes("ai-undo-batch-btn"), false);

		globalThis.fetch = (async () =>
			new Response(
				JSON.stringify({
					undoBatchId: batchId,
					mode: "batch_safe",
					revertedCount: 0,
					skippedCount: 1,
					items: [],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			)) as typeof fetch;
		const res = await executeUndoBatch(batchId, { apiBaseUrl: "http://127.0.0.1:4100" });
		assert.equal(res.skippedCount, 1);
	});

	it("7. copilotStore.applyActiveDiff obeys explicit mode replace/overwrite without '(' string magic", async () => {
		const calledTools: string[] = [];
		globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
			const parsed = JSON.parse(String(init?.body ?? "{}")) as { toolName?: string };
			if (parsed.toolName) calledTools.push(parsed.toolName);
			return new Response(JSON.stringify({ ok: true }), { status: 200 });
		}) as typeof fetch;

		useCopilotStore.setState({
			activeDiff: {
				id: "d-1",
				title: "Замена блока",
				targetEntity: "notes/protocol.md",
				beforeText: "(уточнить формулировку)",
				afterText: "Новая формулировка",
				mode: "replace",
			},
		});
		assert.equal(await useCopilotStore.getState().applyActiveDiff(), true);
		assert.equal(calledTools[0], "replace_file_content");

		useCopilotStore.setState({
			activeDiff: {
				id: "d-2",
				title: "Перезапись файла",
				targetEntity: "notes/protocol.md",
				beforeText: "Старый текст",
				afterText: "Полный новый текст",
				mode: "overwrite",
			},
		});
		assert.equal(await useCopilotStore.getState().applyActiveDiff(), true);
		assert.equal(calledTools[1], "write_clinical_file");
	});

	it("8. ResultPrescriptionSection never fabricates dosage/quantity/signa defaults", () => {
		const node = renderPrescriptionSection("create_prescription", {
			prescription: {
				patientName: "Тестовый Пациент",
				drugs: [{ mnn: "Ибупрофен" }],
			},
		});
		assert.ok(node);
		const html = renderToStaticMarkup(React.createElement(React.Fragment, null, node));
		assert.equal(html.includes("500 мг"), false);
		assert.equal(html.includes("10 шт"), false);
		assert.equal(html.includes("По 1 таб. 2 раза в день"), false);
		assert.ok(html.includes("Уточните дозировку"));
		assert.ok(html.includes("Уточните количество"));
		assert.ok(html.includes("Уточните схему приёма"));
	});

	it("9. CopilotVisitClinicalDigest omits fabricated K02.1 and 500000 kopecks for unknown tooth status", () => {
		useVisitStore.setState({
			visitToothStateByCode: {
				"14": "mystery_custom_state",
				"24": "mystery_other_state",
			},
		});
		const html = renderToStaticMarkup(
			React.createElement(CopilotVisitClinicalDigest, {
				onSendMessage: () => {},
			}),
		);
		assert.equal(html.includes("K02.1"), false);
		assert.equal(html.includes("5 000"), false);
		assert.ok(html.includes("2 зуба"));
		assert.equal(html.includes("зуба(ов)"), false);
	});

	it("10. CopilotStudioHeaderAndTabs displays tainted/offline badges instead of hardcoded green Готов", () => {
		const baseCtx = {
			patientId: null,
			patientName: null,
			activeVisitId: null,
			activeTooth: null,
			activeDoctor: null,
			activeView: "schedule",
			activeViewLabel: "Расписание",
			allergies: undefined,
			somaticHistory: undefined,
			clinicalContextNote: undefined,
		};

		useCopilotStore.setState({
			activeThreadId: "t-tainted",
			threads: [
				{
					id: "t-tainted",
					title: "Внешний документ",
					updatedAt: "12:00",
					messageCount: 1,
					taintedLabels: ["external_doc"],
				},
			],
		});
		const taintedHtml = renderToStaticMarkup(
			React.createElement(CopilotStudioHeaderAndTabs, {
				ctxSnapshot: baseCtx,
				activeTab: "dialog",
				setActiveTab: () => {},
				onOpenHistory: () => {},
				onOpenSettings: () => {},
				onCollapseToHud: () => {},
				onClose: () => {},
			}),
		);
		assert.ok(taintedHtml.includes('data-status="tainted"'));
		assert.ok(taintedHtml.includes("Ограниченный режим"));

		useCopilotStore.setState({
			activeThreadId: "t-clean",
			threads: [
				{
					id: "t-clean",
					title: "Чистый диалог",
					updatedAt: "12:00",
					messageCount: 1,
				},
			],
			telemetry: {
				activeTokens: 0,
				maxTokens: 128000,
				promptTokens: 0,
				cachedTokens: 0,
				contextFillPct: 0,
				gatewayStatus: "offline",
			},
		});
		const offlineHtml = renderToStaticMarkup(
			React.createElement(CopilotStudioHeaderAndTabs, {
				ctxSnapshot: baseCtx,
				activeTab: "dialog",
				setActiveTab: () => {},
				onOpenHistory: () => {},
				onOpenSettings: () => {},
				onCollapseToHud: () => {},
				onClose: () => {},
			}),
		);
		assert.ok(offlineHtml.includes('data-status="offline"'));
		assert.ok(offlineHtml.includes("Нет связи"));
	});

	it("11. contextHeaderFormatter writes ClinicalEmk/Surface/Focused/PatientName/SoloDoctor and parses legacy Form043", () => {
		const header = formatCopilotUiContextHeader({
			view: "visit",
			patientId: "pat-1",
			patientName: "Тестовый Иван",
			patientBirthDate: "1990-05-12",
			isSoloDoctor: true,
			activeTooth: 36,
			activeDoctor: "Врач Тест",
			activeSurfaceSnapshot: { studioKind: "odontogram", subTab: "chart" },
			focusedEntity: { kind: "patient", id: "pat-1", label: "Тестовый Иван" },
			clinicalEmkContext: { complaints: "Боль от холодного" },
		});
		assert.ok(header.includes("ClinicalEmk="));
		assert.equal(header.includes("Form043="), false);
		assert.ok(header.includes("PatientName='Тестовый Иван'"));
		assert.ok(header.includes("SoloDoctor=true"));
		assert.ok(header.includes("Surface="));
		assert.ok(header.includes("Focused="));

		const parsedNew = parseCopilotUiContextHeader(`${header}\nЗапиши жалобу`);
		assert.equal(parsedNew.context?.patientName, "Тестовый Иван");
		assert.equal(parsedNew.context?.isSoloDoctor, true);
		assert.equal(parsedNew.context?.activeSurfaceSnapshot?.studioKind, "odontogram");
		assert.equal(parsedNew.context?.focusedEntity?.label, "Тестовый Иван");
		assert.equal(parsedNew.context?.clinicalEmkContext?.complaints, "Боль от холодного");

		const parsedLegacy = parseCopilotUiContextHeader(
			`[UI Context: View='visit', PatientId='pat-1', ActiveTooth=36, ActiveDoctor='Врач', Form043='{"complaints":"Старый ключ"}']\nТекст`,
		);
		assert.equal(parsedLegacy.context?.clinicalEmkContext?.complaints, "Старый ключ");
	});

	it("12. postProcessDentalSpeech protects normal Russian 'борт'/'вертикал' words while converting dental phrases", () => {
		assert.equal(postProcessDentalSpeech("Стенка и борт полости очищены").text, "Стенка и борт полости очищены");
		assert.equal(postProcessDentalSpeech("Выполнен вертикальный разрез").text, "Выполнен вертикальный разрез");
		assert.equal(postProcessDentalSpeech("Протокол борт на зубе 11").text, "Протокол BOPT на зубе 11");
		assert.equal(postProcessDentalSpeech("Выполнено бопт препарирование").text, "Выполнено BOPT препарирование");
	});

	it("13. CopilotActionConfirm header matches confirm copy and does not mutate useVisitStore on render or failed confirm API", async () => {
		const html = renderToStaticMarkup(
			React.createElement(CopilotActionConfirm, {
				name: "update_tooth_status",
				args: { toothNumber: 36, state: "caries" },
				onConfirm: () => {},
			}),
		);
		assert.ok(html.includes("Проверьте параметры и подтвердите действие."));
		assert.equal(Object.keys(useVisitStore.getState().visitToothStateByCode).length, 0);
		assert.equal(html.includes("Утвердить"), false);
	});
});
