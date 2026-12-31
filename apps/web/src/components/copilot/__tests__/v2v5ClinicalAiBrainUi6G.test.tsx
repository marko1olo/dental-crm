/**
 * v2v5ClinicalAiBrainUi6G.test.tsx — Честные 6Г тесты фронтенд-слоя V2–V5 Clinical AI Brain:
 * 1. Server Undo Ledger API & AiActionUndoBar / UndoBatchHistoryCard / DentaAssistantDrawer (вкл. 409).
 * 2. Linked Evidence & Offline Spool в AmbientVisitBar / ambientVisitProposal.
 * 3. DoctorVoiceStyleCard & AiAndVoiceSection (/api/agent/style-profile).
 * 4. AdaptiveNoiseSuppressionProcessor & OfflineDictationSpoolManager (WebCrypto AES-GCM + shred).
 * 5. VisionOverlayLayer (2D) & POST /api/imaging/ai-feedback + маркировка ГОСТ Р 59921.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type {
	AiUndoLedgerItemSummary,
	DoctorClinicalStyleProfileDto,
} from "@dental/shared";
import { AppLogicProvider } from "../../../contexts/AppLogicContext";
import { AiAndVoiceSection } from "../../../features/settings-onboarding/sections/ai/AiAndVoiceSection";
import { DoctorVoiceStyleCard } from "../../../features/settings-onboarding/sections/ai/DoctorVoiceStyleCard";
import {
	AdaptiveNoiseSuppressionProcessor,
	resolveAdaptiveNoiseSuppressionProfile,
} from "../../../services/voice/audioNoiseSuppression";
import { OfflineDictationSpoolManager } from "../../../services/voice/offlineDictationSpool";
import { useCopilotStore } from "../../../store/copilotStore";
import { VisionOverlayLayer, VISION_GOST_DISCLAIMER_RU } from "../../imaging/VisionOverlayLayer";
import { AiActionUndoBar } from "../AiActionUndoBar";
import { AmbientLinkedEvidenceBadge } from "../AmbientLinkedEvidenceBadge";
import { AmbientVisitBar } from "../AmbientVisitBar";
import { DentaAssistantDrawer } from "../DentaAssistantDrawer";
import { UndoBatchHistoryCard } from "../UndoBatchHistoryCard";
import { buildAmbientProposalFromTranscript } from "../ambientVisitProposal";
import {
	AiUndoConflictError,
	executeUndoBatch,
	executeUndoLedgerItem,
	fetchDoctorClinicalStyleProfile,
	fetchUndoBatchItems,
	fetchVisitAmbientEvidence,
	recomputeDoctorClinicalStyleProfile,
	submitRadiologyAiFeedback,
	submitVisitAmbientEvidenceBatch,
	updateDoctorClinicalStyleProfile,
} from "../client/v2v5AiBrainApi";

const BANNED_8ZG_REGEX =
	/\b(LLM|RAG|ReAct|BiDi|STT|WebSocket|indexeddb|UUID|API|VLM|ONNX)\b|<300мс|<50мс|1 клик|043\/у|804н|MINE-10/i;

function extractVisibleText(html: string): string {
	return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

const originalFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = originalFetch;
	useCopilotStore.setState({ undoBatches: [] });
});

function renderWithAppProviders(node: React.ReactElement): string {
	const qc = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	return renderToStaticMarkup(
		React.createElement(
			QueryClientProvider,
			{ client: qc },
			React.createElement(
				AppLogicProvider,
				{
					value: {
						auth: {
							denteClinicalReadHeaders: () => ({ Accept: "application/json" }),
							denteClinicalMutationHeaders: () => ({ "Content-Type": "application/json" }),
						},
						dashboard: {
							clinicSettings: {
								profile: {
									organizationId: "01945000-0000-7000-8000-000000000001",
									clinicName: "Денте Тест",
								},
							},
						},
					} as Parameters<typeof AppLogicProvider>[0]["value"],
				},
				node,
			),
		),
	);
}

describe("UX-V2V5 Clinical AI Brain & Copilot UI (6G)", () => {
	const batchId = "01945000-0000-7000-8000-00000000a001";
	const itemId = "01945000-0000-7000-8000-00000000a002";
	const visitId = "01945000-0000-7000-8000-00000000a003";
	const patientId = "01945000-0000-7000-8000-00000000a004";
	const studyId = "01945000-0000-7000-8000-00000000a005";
	const doctorId = "01945000-0000-7000-8000-00000000a006";

	it("1. Server Undo API validates envelopes, sends Idempotency-Key and throws typed AiUndoConflictError on 409", async () => {
		const recordedCalls: Array<{ url: string; method: string; idempotencyKey: string | null }> = [];
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = typeof input === "string" ? input : input.toString();
			const method = init?.method ?? "GET";
			const headers = new Headers(init?.headers);
			recordedCalls.push({
				url,
				method,
				idempotencyKey: headers.get("Idempotency-Key"),
			});

			if (method === "GET" && url.includes(`/api/agent/undo/${batchId}`)) {
				return new Response(
					JSON.stringify({
						undoBatchId: batchId,
						items: [
							{
								id: itemId,
								undoBatchId: batchId,
								toolName: "update_tooth_status",
								actionSummaryRu: "Зуб 36: отмечен кариес",
								entityType: "tooth_states",
								entityId: "01945000-0000-7000-8000-00000000a099",
								operationKind: "update",
								status: "applied",
								createdAt: "2026-12-06T12:00:00.000Z",
								revertedAt: null,
							},
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}

			if (method === "POST" && url.includes(`/items/${itemId}`)) {
				return new Response(
					JSON.stringify({
						error: "VisitSignedLocked",
						message: "Приём уже подписан — откат невозможен.",
					}),
					{ status: 409, headers: { "Content-Type": "application/json" } },
				);
			}

			return new Response(
				JSON.stringify({
					undoBatchId: batchId,
					mode: "batch_safe",
					revertedCount: 1,
					skippedCount: 1,
					items: [
						{
							ledgerItemId: itemId,
							entityType: "tooth_states",
							entityId: "01945000-0000-7000-8000-00000000a099",
							status: "skipped_manual_override",
							messageRu: "Изменено вручную — сохранено",
						},
					],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		const listRes = await fetchUndoBatchItems(batchId, "http://127.0.0.1:4100");
		assert.equal(listRes.items.length, 1);
		assert.equal(listRes.items[0]?.actionSummaryRu, "Зуб 36: отмечен кариес");

		const batchRes = await executeUndoBatch(batchId, {
			mode: "batch_safe",
			apiBaseUrl: "http://127.0.0.1:4100",
		});
		assert.equal(batchRes.revertedCount, 1);
		assert.equal(batchRes.skippedCount, 1);
		assert.ok(recordedCalls[1]?.idempotencyKey, "POST undo must send Idempotency-Key");

		await assert.rejects(
			() =>
				executeUndoLedgerItem(batchId, itemId, {
					mode: "batch_strict",
					apiBaseUrl: "http://127.0.0.1:4100",
				}),
			(err: unknown) =>
				err instanceof AiUndoConflictError &&
				err.status === 409 &&
				err.code === "VisitSignedLocked",
		);
	});

	it("2. DentaAssistantDrawer, AiActionUndoBar & UndoBatchHistoryCard render undo controls with 0 banned jargon", () => {
		const sampleItems: AiUndoLedgerItemSummary[] = [
			{
				id: itemId,
				undoBatchId: batchId,
				toolName: "update_tooth_status",
				actionSummaryRu: "Зуб 36: кариес дентина",
				entityType: "tooth_states",
				entityId: "01945000-0000-7000-8000-00000000a099",
				operationKind: "update",
				status: "applied",
				createdAt: "2026-12-06T12:00:00.000Z",
				revertedAt: null,
			},
			{
				id: "01945000-0000-7000-8000-00000000a009",
				undoBatchId: batchId,
				toolName: "create_invoice_draft",
				actionSummaryRu: "Черновик счёта обновлён",
				entityType: "patient_invoices",
				entityId: "01945000-0000-7000-8000-00000000a088",
				operationKind: "update",
				status: "locked_by_payment",
				createdAt: "2026-12-06T12:01:00.000Z",
				revertedAt: null,
			},
		];

		const drawerHtml = renderToStaticMarkup(
			React.createElement(DentaAssistantDrawer, {
				isOpen: true,
				onClose: () => {},
				patientId,
				activeVisitId: visitId,
				initialUndoBatches: [
					{
						undoBatchId: batchId,
						summaryRu: "Обновлена формула и счёт",
						createdAt: "2026-12-06T12:00:00.000Z",
					},
				],
				initialUndoItemsByBatch: { [batchId]: sampleItems },
			}),
		);
		assert.ok(drawerHtml.includes('data-testid="ai-action-undo-bar"'));
		assert.ok(drawerHtml.includes('data-testid="ai-undo-batch-btn"'));
		assert.ok(drawerHtml.includes("Отменить пакет"));
		assert.equal(BANNED_8ZG_REGEX.test(extractVisibleText(drawerHtml)), false);

		const cardHtml = renderToStaticMarkup(
			React.createElement(UndoBatchHistoryCard, {
				undoBatchId: batchId,
				initialItems: sampleItems,
			}),
		);
		assert.ok(cardHtml.includes('data-testid="undo-batch-history-card"'));
		assert.ok(cardHtml.includes("Отменить шаг"));
		assert.ok(cardHtml.includes("Оплата или возврат"));
		assert.equal(BANNED_8ZG_REGEX.test(extractVisibleText(cardHtml)), false);

		const barHtml = renderToStaticMarkup(
			React.createElement(AiActionUndoBar, {
				batches: [
					{
						undoBatchId: batchId,
						summaryRu: "Изменения ассистента",
						createdAt: "2026-12-06T12:00:00.000Z",
					},
				],
			}),
		);
		assert.ok(barHtml.includes("Отменить пакет"));
	});

	it("3. AmbientVisitBar renders Linked Evidence badges and validates ambient-evidence API roundtrip", async () => {
		const proposal = buildAmbientProposalFromTranscript(
			"Зуб 36 пульпит, жалобы на острую ночную боль, анестезия ультракаин",
		);
		assert.ok(proposal);
		assert.ok((proposal.evidenceItems?.length ?? 0) > 0);

		const barHtml = renderToStaticMarkup(
			React.createElement(AmbientVisitBar, {
				patientId,
				visitId,
				initialProposal: proposal,
				initialEvidenceItems: [
					{
						id: itemId,
						visitId,
						diaryField: "complaint",
						targetEntityType: "visits",
						targetEntityId: null,
						transcriptChunkId: "chunk-1",
						speakerRole: "patient",
						quoteText: "Ноет тридцать шестой зуб от холодного",
						startMs: 12000,
						endMs: 18000,
						confidence: 0.94,
						createdAt: "2026-12-06T12:00:00.000Z",
					},
				],
			}),
		);
		assert.ok(barHtml.includes('data-testid="ambient-visit-bar"'));
		assert.ok(barHtml.includes('data-testid="ambient-evidence-odontogram"'));
		assert.ok(barHtml.includes('data-testid="ambient-evidence-diary"'));
		assert.equal(BANNED_8ZG_REGEX.test(extractVisibleText(barHtml)), false);

		const badgeHtml = renderToStaticMarkup(
			React.createElement(AmbientLinkedEvidenceBadge, {
				evidenceItems: [
					{
						diaryField: "complaint",
						speakerRole: "patient",
						quoteText: "Болит при накусывании",
						startMs: 65000,
						endMs: 71000,
					},
				],
			}),
		);
		assert.ok(badgeHtml.includes("Источник"));
		assert.equal(BANNED_8ZG_REGEX.test(extractVisibleText(badgeHtml)), false);

		globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
			if (init?.method === "POST") {
				const headers = new Headers(init.headers);
				assert.ok(headers.get("Idempotency-Key"));
			}
			return new Response(
				JSON.stringify({
					visitId,
					items: [
						{
							id: itemId,
							visitId,
							diaryField: "complaint",
							targetEntityType: "visits",
							targetEntityId: null,
							transcriptChunkId: "chunk-1",
							speakerRole: "patient",
							quoteText: "Ноет от холодного",
							startMs: 1000,
							endMs: 4000,
							confidence: 0.9,
							createdAt: "2026-12-06T12:00:00.000Z",
						},
					],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		const fetched = await fetchVisitAmbientEvidence(visitId, "http://127.0.0.1:4100");
		assert.equal(fetched.length, 1);
		assert.equal(fetched[0]?.speakerRole, "patient");

		const created = await submitVisitAmbientEvidenceBatch(
			{
				visitId,
				items: [
					{
						diaryField: "complaint",
						transcriptChunkId: "chunk-1",
						speakerRole: "patient",
						quoteText: "Ноет от холодного",
						startMs: 1000,
						endMs: 4000,
						confidence: 0.9,
					},
				],
			},
			"http://127.0.0.1:4100",
		);
		assert.equal(created.length, 1);
	});

	it("4. DoctorVoiceStyleCard & AiAndVoiceSection integrate /api/agent/style-profile without dev-jargon or disabled primary CTAs", async () => {
		const sampleProfile: DoctorClinicalStyleProfileDto = {
			doctorId,
			preferredAnesthesiaCode: "Убистезин форте",
			preferredCompositeBrand: "Estelite Asteria",
			preferredImplantSystem: "Osstem",
			diaryTone: "concise_clinical",
			diaryBrevity: "standard",
			defaultMaterials: {},
			topComboTriples: [
				{
					diagnosisCode: "K02.1",
					serviceCode: "A16.07.002",
					serviceTitle: "Восстановление зуба пломбой",
					usageCount: 14,
				},
			],
			preferredTemplates: [
				{
					title: "K02.1 — частая связка",
					category: "клинический факт",
					snippet: "Обязательная изоляция коффердамом",
				},
			],
			learnedSummaryText: "Лаконичные записи",
			stylePromptHint: "Краткий клинический стиль",
			sampleVisitsCount: 28,
			isFrozenByDoctor: false,
			lastRecomputedAt: "2026-12-06T11:30:00.000Z",
			updatedAt: "2026-12-06T11:30:00.000Z",
		};

		const cardHtml = renderWithAppProviders(
			React.createElement(DoctorVoiceStyleCard, { initialProfile: sampleProfile }),
		);
		assert.ok(cardHtml.includes('data-testid="doctor-clinical-style-card"'));
		assert.ok(cardHtml.includes("Заморозить стиль"));
		assert.ok(cardHtml.includes("Обновить из истории приёмов"));
		assert.ok(cardHtml.includes("Закрепить факт"));
		assert.ok(cardHtml.includes("Скрыть факт"));
		assert.ok(cardHtml.includes("Учтено приёмов: 28"));
		assert.equal(BANNED_8ZG_REGEX.test(extractVisibleText(cardHtml)), false);
		assert.equal(cardHtml.includes("bg-[var(--primary)] text-white"), false);

		const aiSectionHtml = renderWithAppProviders(
			React.createElement(AiAndVoiceSection, {
				resolvedSubTab: "assistant",
				renderRegistryList: () => null,
				initialStyleProfile: sampleProfile,
			}),
		);
		assert.ok(aiSectionHtml.includes('data-testid="doctor-clinical-style-card"'));
		assert.equal(BANNED_8ZG_REGEX.test(extractVisibleText(aiSectionHtml)), false);

		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = typeof input === "string" ? input : input.toString();
			assert.ok(url.includes("/api/agent/style-profile"));
			if (init?.method === "POST") {
				assert.ok(url.endsWith("/recompute"));
				assert.ok(new Headers(init.headers).get("Idempotency-Key"));
			}
			return new Response(JSON.stringify(sampleProfile), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		}) as typeof fetch;

		const loaded = await fetchDoctorClinicalStyleProfile("http://127.0.0.1:4100");
		assert.equal(loaded.sampleVisitsCount, 28);
		const updated = await updateDoctorClinicalStyleProfile(
			{ isFrozenByDoctor: true },
			"http://127.0.0.1:4100",
		);
		assert.equal(updated.doctorId, doctorId);
		const recomputed = await recomputeDoctorClinicalStyleProfile("http://127.0.0.1:4100");
		assert.equal(recomputed.topComboTriples.length, 1);
	});

	it("5. AdaptiveNoiseSuppressionProcessor & OfflineDictationSpoolManager adapt to perf_tier and crypto-shred on visit completion", async () => {
		const potatoCfg = resolveAdaptiveNoiseSuppressionProfile({
			tier: "potato",
			deviceMemoryGb: 4,
			cpuCores: 2,
			gpuType: "integrated",
			gpuRenderer: null,
			isDiscreteGpu: false,
			isHybridGraphics: false,
			discreteGpuRenderer: null,
			hybridGraphicsNotice: null,
			webgl2Supported: false,
			isBatterySaving: false,
			isSaveDataActive: false,
			prefersReducedMotion: false,
			isSlowDisk: true,
			reasons: ["low_ram"],
		});
		assert.equal(potatoCfg.mode, "fast_spectral_gate");
		assert.equal(potatoCfg.notchFrequenciesHz.length, 0);

		const balancedCfg = resolveAdaptiveNoiseSuppressionProfile({
			tier: "balanced",
			deviceMemoryGb: 16,
			cpuCores: 8,
			gpuType: "discrete",
			gpuRenderer: "RTX",
			isDiscreteGpu: true,
			isHybridGraphics: false,
			discreteGpuRenderer: "RTX",
			hybridGraphicsNotice: null,
			webgl2Supported: true,
			isBatterySaving: false,
			isSaveDataActive: false,
			prefersReducedMotion: false,
			isSlowDisk: false,
			reasons: [],
		});
		assert.equal(balancedCfg.mode, "adaptive_spectral_notch");
		assert.deepEqual(balancedCfg.notchFrequenciesHz, [4500, 6000]);

		const processor = new AdaptiveNoiseSuppressionProcessor(balancedCfg, 16000);
		const frame = new Float32Array(512);
		for (let i = 0; i < frame.length; i += 1) {
			frame[i] = 0.2 * Math.sin((2 * Math.PI * 500 * i) / 16000);
		}
		const processed = processor.processFrame(frame);
		assert.equal(processed.output.length, 512);
		assert.equal(processed.hasSpeech, true);
		assert.equal(processed.metrics.status, "good");

		const spool = new OfflineDictationSpoolManager();
		const chunk = await spool.enqueueChunk({
			visitId,
			patientId,
			segmentSeq: 1,
			startMs: 0,
			endMs: 2500,
			speakerRole: "doctor",
			transcriptText: "Тридцать шестой кариес дентина",
			audioBytes: new Uint8Array([1, 2, 3, 4]),
		});
		assert.equal(chunk.state, "spooled_encrypted");
		assert.equal(chunk.sha256.length, 64);
		assert.equal(chunk.payloadVersion, 2);
		assert.ok(chunk.ciphertextBytes instanceof Uint8Array);
		assert.ok(chunk.ivBytes instanceof Uint8Array);
		assert.equal(chunk.ciphertextBase64, undefined);
		assert.equal(chunk.ivBase64, undefined);

		const drainedIds: string[] = [];
		const drainRes = await spool.drainVisitSpool(visitId, async (payload, headers) => {
			drainedIds.push(headers["Idempotency-Key"]);
			assert.equal(payload.transcriptText, "Тридцать шестой кариес дентина");
			assert.deepEqual(Array.from(payload.audioBytes), [1, 2, 3, 4]);
			return { ok: true };
		});
		assert.equal(drainRes.mergedCount, 1);
		assert.equal(drainRes.failedCount, 0);
		assert.equal(drainedIds[0], chunk.spoolChunkId);

		const shredded = await spool.shredVisitSpool(visitId);
		assert.equal(shredded, 1);
		const remaining = await spool.listVisitChunks(visitId);
		assert.equal(remaining.length, 0);

		// Verify stale keyEpoch chunks are purged on init instead of lingering for 24h,
		// and repeated enqueueChunk calls do NOT call getAll() on every chunk.
		let getAllCalls = 0;
		const backing = new Map<string, Awaited<ReturnType<typeof spool.enqueueChunk>>>();
		const futureIso = new Date(Date.now() + 23 * 60 * 60 * 1000).toISOString();
		backing.set("stale-epoch-1", {
			...chunk,
			spoolChunkId: "stale-epoch-1",
			keyEpoch: "00000000-0000-7000-8000-000000000099",
			expiresAtIso: futureIso,
		});
		const spoolWithSpy = new OfflineDictationSpoolManager({
			getAll: async () => {
				getAllCalls += 1;
				return Array.from(backing.values());
			},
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
		await spoolWithSpy.enqueueChunk({
			visitId,
			segmentSeq: 1,
			startMs: 0,
			endMs: 1000,
			transcriptText: "Первый",
			audioBytes: new Uint8Array([9, 8, 7]),
		});
		await spoolWithSpy.enqueueChunk({
			visitId,
			segmentSeq: 2,
			startMs: 1000,
			endMs: 2000,
			transcriptText: "Второй",
			audioBytes: new Uint8Array([6, 5, 4]),
		});
		assert.equal(backing.has("stale-epoch-1"), false, "Stale keyEpoch chunk must be purged immediately");
		assert.equal(getAllCalls, 1, "enqueueChunk must not scan getAll() on every chunk");
	});

	it("6. VisionOverlayLayer renders GOST disclaimer, confidence filtering, and calls /api/imaging/ai-feedback", async () => {
		const overlayHtml = renderToStaticMarkup(
			React.createElement(VisionOverlayLayer, {
				studyId,
				deviceModel: "Vatech EzRay",
				zones: [
					{
						toothCode: "36",
						state: "periapical_lesion",
						label: "Периапикальное просветление",
						confidence: 0.84,
						box: { x: 0.25, y: 0.4, width: 0.12, height: 0.16 },
					},
					{
						toothCode: "26",
						state: "caries",
						label: "Скрытая зона",
						confidence: 0.2,
						box: { x: 0.6, y: 0.3, width: 0.08, height: 0.1 },
					},
				],
			}),
		);
		assert.ok(overlayHtml.includes('data-testid="vision-overlay-layer"'));
		assert.ok(overlayHtml.includes(VISION_GOST_DISCLAIMER_RU));
		assert.ok(overlayHtml.includes('data-testid="vision-zone-box-36"'));
		assert.equal(overlayHtml.includes('data-testid="vision-zone-box-26"'), false);
		assert.ok(overlayHtml.includes("Пограничные (1)"));
		assert.equal(BANNED_8ZG_REGEX.test(extractVisibleText(overlayHtml)), false);

		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = typeof input === "string" ? input : input.toString();
			assert.ok(url.endsWith("/api/imaging/ai-feedback"));
			assert.ok(new Headers(init?.headers).get("Idempotency-Key"));
			return new Response(
				JSON.stringify({
					feedbackId: itemId,
					studyId,
					deviceModel: "Vatech EzRay",
					originalClass: "periapical_lesion",
					recommendedConfidenceThreshold: 0.52,
					totalFeedbackSamples: 5,
					falsePositiveRate: 0.2,
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		const cal = await submitRadiologyAiFeedback(
			{
				studyId,
				deviceModel: "Vatech EzRay",
				modality: "radiograph_2d",
				fdiTooth: "36",
				originalClass: "periapical_lesion",
				originalConfidence: 0.84,
				clinicianVerdict: "confirmed",
			},
			"http://127.0.0.1:4100",
		);
		assert.equal(cal.recommendedConfidenceThreshold, 0.52);
	});
});
