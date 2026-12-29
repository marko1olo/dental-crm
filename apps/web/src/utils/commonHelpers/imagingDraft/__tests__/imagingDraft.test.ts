import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { DicomViewerWorkbenchManifestResponse } from "@dental/shared";
import {
	aiJobKindLabels,
	browserGeneratedId,
	createLocalDicomWorkbenchDraft,
	createLocalQueueId,
	importSourceLabels,
	ingestionTargetLabels,
	isBooleanPreference,
	isBoundedPreferenceString,
	isLocalDicomDownloadPath,
	isNullableString,
	isOptionValue,
	isRecordKey,
	isStringUnionValue,
	newerDicomWorkbenchDraft,
	normalizedPaymentRefundCorrectionAction,
	normalizedPaymentRefundCorrectionMethod,
	normalizedXrayPregnancyStatus,
	normalizedXrayPriority,
	normalizedXrayStudyType,
	normalizePersistenceHealth,
	normalizeTelegramBotUsernameDraft,
	normalizeTelegramPublicHttpsUrlDraft,
	redactedLocalDicomDownloadPath,
	smartImportModeLabels,
	uniqueDicomDownloadWarnings,
} from "../index";
import * as facade from "../../imagingDraftHelpers";

describe("imagingDraft module decomposition", () => {
	describe("Layer 0 Constants", () => {
		it("provides valid labels and options", () => {
			assert.strictEqual(smartImportModeLabels.auto.title, "Авто");
			assert.strictEqual(importSourceLabels.csv_text.title, "Таблица / Excel");
			assert.strictEqual(ingestionTargetLabels.smart_import, "Умный импорт");
			assert.strictEqual(aiJobKindLabels.voice_transcription, "диктовка врача");
		});
	});

	describe("Layer 1 Annotation Transformers", () => {
		it("generates browser IDs with correct prefix", () => {
			const id = browserGeneratedId("test");
			assert.strictEqual(id.startsWith("test-"), true);
		});

		it("creates unique local queue id matching UUID or local fallback format", () => {
			const first = createLocalQueueId();
			const second = createLocalQueueId();
			const idPattern =
				/^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|local-\d+-[0-9a-f]+)$/i;
			assert.match(first, idPattern);
			assert.match(second, idPattern);
			assert.notStrictEqual(first, second);
		});

		it("detects local DICOM paths", () => {
			assert.strictEqual(isLocalDicomDownloadPath("C:\\Dicom\\study01"), true);
			assert.strictEqual(isLocalDicomDownloadPath("/storage/dicom/study01"), true);
			assert.strictEqual(isLocalDicomDownloadPath("https://cloud.com/dicom"), false);
			assert.strictEqual(isLocalDicomDownloadPath(""), false);
		});

		it("redacts local DICOM download path safely", () => {
			const redacted = redactedLocalDicomDownloadPath("C:\\Dicom\\patient1");
			assert.strictEqual(redacted?.startsWith("redacted-local-dicom-path:"), true);
			assert.strictEqual(redactedLocalDicomDownloadPath(null), null);
		});

		it("deduplicates download warnings", () => {
			const warnings = [" Warning 1 ", "Warning 1", "Warning 2", ""];
			assert.deepEqual(uniqueDicomDownloadWarnings(warnings), [
				"Warning 1",
				"Warning 2",
			]);
		});

		it("normalizes persistence health object", () => {
			const raw = {
				persistence: {
					enabled: true,
					filePath: "/data/state.json",
					exists: true,
					version: 1,
					backupCount: 3,
				},
			};
			const normalized = normalizePersistenceHealth(raw);
			assert.strictEqual(normalized?.enabled, true);
			assert.strictEqual(normalized?.filePath, "/data/state.json");
			assert.strictEqual(normalized?.backupCount, 3);
			assert.strictEqual(normalizePersistenceHealth(null), null);
		});

		it("validates Telegram bot username drafts", () => {
			assert.strictEqual(
				normalizeTelegramBotUsernameDraft("bot", "@my_clinic_bot"),
				"my_clinic_bot",
			);
			assert.strictEqual(normalizeTelegramBotUsernameDraft("bot", ""), null);
			assert.throws(() =>
				normalizeTelegramBotUsernameDraft("bot", "invalid-bot-name"),
			);
		});

		it("validates Telegram public URLs without sensitive data", () => {
			const validUrl = "https://example.com/clinic/info";
			assert.strictEqual(
				normalizeTelegramPublicHttpsUrlDraft("url", validUrl),
				"https://example.com/clinic/info",
			);
			assert.throws(() =>
				normalizeTelegramPublicHttpsUrlDraft("url", "http://insecure.com"),
			);
			assert.throws(() =>
				normalizeTelegramPublicHttpsUrlDraft(
					"url",
					"https://example.com/patient/123",
				),
			);
		});
	});

	describe("Layer 2 Validation Engine", () => {
		it("validates record keys and string unions", () => {
			const dict = { alpha: 1, beta: 2 };
			assert.strictEqual(isRecordKey("alpha", dict), true);
			assert.strictEqual(isRecordKey("gamma", dict), false);

			const options = [{ value: "first" }, { value: "second" }];
			assert.strictEqual(isOptionValue("first", options), true);
			assert.strictEqual(isOptionValue("third", options), false);

			assert.strictEqual(isStringUnionValue("a", ["a", "b"]), true);
			assert.strictEqual(isStringUnionValue("c", ["a", "b"]), false);
		});

		it("validates preferences and bounds", () => {
			assert.strictEqual(isBooleanPreference(true), true);
			assert.strictEqual(isBooleanPreference(null), false);

			assert.strictEqual(isBoundedPreferenceString("short"), true);
			assert.strictEqual(isBoundedPreferenceString("a".repeat(501)), false);

			assert.strictEqual(isNullableString(null), true);
			assert.strictEqual(isNullableString("text"), true);
			assert.strictEqual(isNullableString(123), false);
		});

		it("normalizes clinical and financial options", () => {
			assert.strictEqual(normalizedXrayStudyType("cbct"), "cbct");
			assert.strictEqual(normalizedXrayStudyType("invalid"), "cbct");

			assert.strictEqual(normalizedXrayPriority("urgent"), "urgent");
			assert.strictEqual(normalizedXrayPriority("unknown"), "routine");

			assert.strictEqual(normalizedXrayPregnancyStatus("confirmed"), "confirmed");
			assert.strictEqual(normalizedXrayPregnancyStatus("invalid"), "unknown");

			assert.strictEqual(
				normalizedPaymentRefundCorrectionAction("full_refund"),
				"full_refund",
			);
			assert.strictEqual(
				normalizedPaymentRefundCorrectionAction("unknown"),
				"partial_refund",
			);

			assert.strictEqual(normalizedPaymentRefundCorrectionMethod("cash"), "cash");
			assert.strictEqual(normalizedPaymentRefundCorrectionMethod("unknown"), "card");
		});
	});

	describe("Layer 2 Sync Coordinator", () => {
		const makeManifestFixture = (
			studyInstanceUid: string,
			seriesInstanceUid: string,
			firstFilePath: string,
			sourceName: string,
		): DicomViewerWorkbenchManifestResponse => ({
			version: "dental-crm-dicom-workbench-v1",
			generatedAt: "2026-01-01T00:00:00.000Z",
			doctorBlocking: false,
			warnings: [],
			nextAction: "Открыть серию",
			readiness: {
				warnings: [],
				nextAction: "Открыть серию",
				requiredTier: "standard",
				detectedTier: "standard",
				effectiveLoadStrategy: "mpr_downsampled",
				readinessScore: 100,
				canOpenInBrowser: true,
				shouldUseExternalViewer: false,
				checks: [],
				renderPlan: {
					gpuClass: "integrated_ok",
					textureStrategy: "stack_2d_textures",
					qualityMode: "balanced_mpr",
					downsampleFactor: 1,
					targetSliceBatch: 16,
					maxTextureEdge: 2048,
					max3dTextureEdge: 512,
					estimatedGpuMemoryMb: 256,
					memoryBudgetClass: "standard",
					hardwareQualityWeight: 1,
					progressiveSliceWindowCap: 64,
					diagnosticPixelPolicy: "browser_preview_not_diagnostic",
					useWebWorker: true,
					useOffscreenCanvas: false,
					interactionBudgetMs: 16,
					firstPaintStrategy: "center_first",
					warnings: [],
					nextAction: "Открыть серию",
				},
				runtimeProfile: {
					warnings: [],
					nextAction: "Открыть серию",
					label: "Desktop Web",
					surface: "desktop_web",
					networkMode: "online",
					executionLane: "browser_mpr",
					mobileConstrained: false,
					desktopAppPreferred: false,
					canUseLocalFiles: true,
					canUseRemoteArchive: true,
					canUseBrowserMpr: true,
				},
			},
			renderCachePlan: {
				textureStrategy: "stack_2d_textures",
				qualityMode: "balanced_mpr",
				memoryBudgetClass: "standard",
				hardwareQualityWeight: 1,
				progressiveSliceWindowCap: 64,
				diagnosticPixelPolicy: "browser_preview_not_diagnostic",
				interactionBudgetMs: 16,
				warnings: [],
				nextAction: "Открыть серию",
				maxResidentSlices: 64,
				workerCount: 2,
				version: "dental-crm-dicom-render-cache-v1",
				generatedAt: "2026-01-01T00:00:00.000Z",
				activeSliceIndex: 0,
				centerSliceIndex: 0,
				firstWindowStart: 0,
				firstWindowEnd: 16,
				visibleSliceBudget: 16,
				totalBatches: 1,
				decodeConcurrency: 2,
				uploadConcurrency: 1,
				gpuMemoryBudgetMb: 256,
				cpuMemoryBudgetMb: 512,
				shouldPersistToIndexedDb: true,
				firstPaintBudgetMs: 250,
				interactionPhases: [],
				progressiveStages: [],
				tasks: [],
			},
			launchManifest: {
				warnings: [],
				nextAction: "Открыть серию",
				studyInstanceUid,
				seriesInstanceUid,
				resourcePolicy: {
					nextAction: "Открыть серию",
					estimatedMemoryMb: 256,
					requiredTier: "standard",
					loadStrategy: "mpr_downsampled",
					maxClientSlices: 200,
					thumbnailFirst: true,
					downsampleRecommended: false,
					cacheMode: "bounded_disk",
					safetyCaps: [],
				},
				viewerState: null,
				viewerKind: "cornerstone3d",
				annotations: [],
				cornerstoneVolumeId: null,
				launchMode: "local_manifest",
				viewerUrl: null,
				dataSource: {
					kind: "local_files",
					studyInstanceUid,
					seriesInstanceUid,
					sourceKind: "folder_watch",
					sourceName,
					qidoRoot: null,
					wadoRoot: null,
					stowRoot: null,
				},
				displaySetSelector: {
					studyInstanceUid,
					seriesInstanceUid,
					projections: ["axial"],
					preferredLayout: "mpr_3up",
				},
			},
			toolStateBundle: {
				version: "dental-crm-dicom-tool-state-v1",
				target: "cornerstone3d",
				viewerKind: "cornerstone3d",
				generatedAt: "2026-01-01T00:00:00.000Z",
				seriesRef: {
					studyInstanceUid,
					seriesInstanceUid,
					sourceKind: "folder_watch",
					sourceName,
					cornerstoneVolumeId: null,
					firstFilePath,
				},
				adapterHints: {
					cornerstone3d: {
						toolGroupId: "tg-1",
						renderingEngineId: "re-1",
						volumeId: "vol-1",
						viewportIds: ["vp-axial"],
					},
					ohif: {
						measurementSourceName: "DENTE",
						displaySetInstanceUid: seriesInstanceUid,
						hangingProtocolStage: "mpr_quad",
					},
				},
				viewports: [],
				tools: [],
				annotations: [],
				planningTasks: [],
				activeQuickActionId: null,
				implantPlan: null,
				resourcePolicy: {
					nextAction: "Открыть серию",
					estimatedMemoryMb: 256,
					requiredTier: "standard",
					loadStrategy: "mpr_downsampled",
					maxClientSlices: 200,
					thumbnailFirst: true,
					downsampleRecommended: false,
					cacheMode: "bounded_disk",
					safetyCaps: [],
				},
				renderPlan: null,
				exportHints: [],
				warnings: [],
				nextAction: "Открыть серию",
			},
		});

		it("resolves newer DICOM drafts correctly", () => {
			const oldDraft = {
				manifest: makeManifestFixture("study-1", "series-1", "/path/0.dcm", "study0"),
				seriesKey: "key-1",
				clientSavedAt: "2026-01-01T00:00:00Z",
			};
			const newDraft = {
				...oldDraft,
				clientSavedAt: "2026-01-02T00:00:00Z",
			};

			assert.strictEqual(newerDicomWorkbenchDraft(oldDraft, newDraft), newDraft);
			assert.strictEqual(newerDicomWorkbenchDraft(newDraft, oldDraft), newDraft);
			assert.strictEqual(newerDicomWorkbenchDraft(oldDraft, null), oldDraft);
			assert.strictEqual(newerDicomWorkbenchDraft(null, newDraft), newDraft);
		});

		it("creates local DICOM workbench draft with series key", () => {
			const manifest = makeManifestFixture("study-456", "series-456", "/path/1.dcm", "study1");
			const draft = createLocalDicomWorkbenchDraft(
				manifest,
				"2026-03-01T12:00:00Z",
			);
			assert.strictEqual(draft.manifest, manifest);
			assert.strictEqual(draft.clientSavedAt, "2026-03-01T12:00:00Z");
			assert.strictEqual(draft.seriesKey, "series-456");
		});
	});

	describe("Layer 5 Master Facade", () => {
		it("facade exports identical symbols from index", () => {
			assert.strictEqual(facade.browserGeneratedId, browserGeneratedId);
			assert.strictEqual(facade.smartImportModeLabels, smartImportModeLabels);
			assert.strictEqual(facade.normalizedXrayStudyType, normalizedXrayStudyType);
			assert.strictEqual(
				facade.createLocalDicomWorkbenchDraft,
				createLocalDicomWorkbenchDraft,
			);
		});
	});
});
