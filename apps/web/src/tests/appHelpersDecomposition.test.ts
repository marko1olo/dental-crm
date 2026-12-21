import assert from "node:assert";
import { describe, test } from "node:test";

import * as Facade from "../AppHelpers.js";
import * as AppointmentHelpers from "../appHelpers/appointmentHelpers.js";
import * as ClinicProfileHelpers from "../appHelpers/clinicProfileHelpers.js";
import * as DocumentHelpers from "../appHelpers/documentHelpers.js";
import * as FinancialHelpers from "../appHelpers/financialHelpers.js";
import * as ClinicalCalculations from "../helpers/clinicalCalculations.js";
import * as DateHelpers from "../helpers/dateHelpers.js";
import * as HelpersFinancial from "../helpers/financialHelpers.js";
import * as StorageHelpers from "../helpers/storageHelpers.js";
import * as UiRenderHelpers from "../helpers/uiRenderHelpers.js";
import * as HelpersBarrel from "../helpers/index.js";
import * as ImagingHelpers from "../appHelpers/imagingHelpers.js";
import * as ImagingViewerHelpers from "../appHelpers/imagingModules/imagingViewerHelpers.js";
import * as ClinicalConstants from "../constants/clinicalConstants.js";
import * as UiPreferencesConstants from "../constants/uiPreferencesConstants.js";
import * as VisitDraftConstants from "../utils/commonHelpers/visitDraft/constants.js";
import * as ImagingMprHelpers from "../appHelpers/imagingMprHelpers.js";
import * as PersistenceHelpers from "../appHelpers/persistenceHelpers.js";
import * as PreferenceHelpers from "../appHelpers/preferenceHelpers.js";
import * as SpeechHelpers from "../appHelpers/speechHelpers.js";
import * as TelegramHelpers from "../helpers/telegramHelpers.js";
import * as UiFormatters from "../appHelpers/uiFormatters.js";
import * as BrowserScanUtils from "../utils/browserScanUtils.js";
import * as TypeGuards from "../utils/typeGuards.js";
import * as VisitDraft from "../utils/commonHelpers/visitDraft/index.js";
import * as VisitDraftGuards from "../utils/commonHelpers/visitDraft/visitDraftGuards.js";
import * as DraftAnnotationTransformer from "../utils/commonHelpers/imagingDraft/draftAnnotationTransformer.js";
import * as SpeechChunkGuards from "../utils/commonHelpers/speechChunks/speechChunkGuards.js";
import { getErrorStatus, HttpResponseError } from "../lib/apiResponseHandler.js";
import { denteAdminSecretHeaderName } from "../lib/denteRequestHeaders.js";
import { calendarDayInTimeZone } from "../utils/dateTimeUtils.js";
import type { DicomViewerToolStateBundleResponse } from "@dental/shared";

describe("AppHelpers Decomposition: Module Identity & Export Parity", () => {
	test("facade re-exports exact references from all domain modules", () => {
		// Appointments
		assert.strictEqual(Facade.toothRows, AppointmentHelpers.toothRows);
		assert.strictEqual(Facade.toothStateByCode, AppointmentHelpers.toothStateByCode);

		// Clinic Profile
		assert.strictEqual(
			Facade.clinicalToothSurfaceAliases,
			ClinicProfileHelpers.clinicalToothSurfaceAliases,
		);
		assert.strictEqual(
			Facade.normalizedDentalSpecialty,
			ClinicProfileHelpers.normalizedDentalSpecialty,
		);

		// Documents
		assert.strictEqual(
			Facade.documentPayloadDraftStorageKey,
			DocumentHelpers.documentPayloadDraftStorageKey,
		);
		assert.strictEqual(
			Facade.compactDocumentText,
			DocumentHelpers.compactDocumentText,
		);
		assert.strictEqual(
			Facade.documentTextLines,
			DocumentHelpers.documentTextLines,
		);

		// Financial
		assert.strictEqual(
			Facade.documentPaymentSelectionStorageKey,
			FinancialHelpers.documentPaymentSelectionStorageKey,
		);
		assert.strictEqual(
			Facade.emptyDocumentPaymentSelectionStore,
			FinancialHelpers.emptyDocumentPaymentSelectionStore,
		);

		// Imaging
		assert.strictEqual(
			Facade.viewerWindowPresetForStudy,
			ImagingHelpers.viewerWindowPresetForStudy,
		);
		assert.strictEqual(
			HelpersBarrel.redactedDicomViewerToolStateBundleForDownload,
			ImagingHelpers.redactedDicomViewerToolStateBundleForDownload,
		);
		assert.strictEqual(
			HelpersBarrel.redactedDicomWorkbenchManifestForDownload,
			ImagingHelpers.redactedDicomWorkbenchManifestForDownload,
		);
		assert.strictEqual(
			ClinicalCalculations.isVisitNoteForm,
			VisitDraftGuards.isVisitNoteForm,
		);
		assert.strictEqual(
			ClinicalCalculations.isVisitNoteDraft,
			VisitDraftGuards.isVisitNoteDraft,
		);
		assert.strictEqual(
			AppointmentHelpers.isVisitNoteForm,
			VisitDraftGuards.isVisitNoteForm,
		);
		assert.strictEqual(
			AppointmentHelpers.isVisitNoteDraft,
			VisitDraftGuards.isVisitNoteDraft,
		);
		assert.strictEqual(UiFormatters.isRecordKey, TypeGuards.isRecordKey);
		assert.strictEqual(UiFormatters.isOptionValue, TypeGuards.isOptionValue);
		assert.strictEqual(
			UiFormatters.isStringUnionValue,
			TypeGuards.isStringUnionValue,
		);
		assert.strictEqual(
			UiFormatters.isNullableString,
			TypeGuards.isNullableString,
		);
		assert.strictEqual(
			UiFormatters.denteAdminSecretHeaderName,
			denteAdminSecretHeaderName,
		);
		assert.strictEqual(
			UiPreferencesConstants.denteAdminSecretHeaderName,
			denteAdminSecretHeaderName,
		);
		assert.strictEqual(
			UiRenderHelpers.denteAdminSecretHeaderName,
			denteAdminSecretHeaderName,
		);
		assert.strictEqual(
			DateHelpers.newAppointmentDraftFromDashboard,
			AppointmentHelpers.newAppointmentDraftFromDashboard,
		);
		assert.strictEqual(
			HelpersFinancial.visitSaveReceiptText,
			AppointmentHelpers.visitSaveReceiptText,
		);
		assert.strictEqual(
			StorageHelpers.loadVisitLocalDraft,
			AppointmentHelpers.loadVisitLocalDraft,
		);
		assert.strictEqual(
			VisitDraftConstants.smartImportModeLabels,
			ImagingViewerHelpers.smartImportModeLabels,
		);
		assert.strictEqual(
			VisitDraftConstants.importSourceLabels,
			ImagingViewerHelpers.importSourceLabels,
		);
		assert.strictEqual(
			VisitDraftConstants.ingestionTargetLabels,
			ImagingViewerHelpers.ingestionTargetLabels,
		);
		assert.strictEqual(
			VisitDraftConstants.aiJobKindPreferenceValues,
			ClinicalConstants.aiJobKindPreferenceValues,
		);
		assert.strictEqual(
			VisitDraftConstants.aiJobKindLabels,
			ClinicalConstants.aiJobKindLabels,
		);
		assert.strictEqual(
			PreferenceHelpers.isBooleanPreference,
			TypeGuards.isBooleanPreference,
		);
		assert.strictEqual(
			PreferenceHelpers.isBoundedPreferenceString,
			TypeGuards.isBoundedPreferenceString,
		);
		assert.strictEqual(
			PreferenceHelpers.isAiJobKind,
			VisitDraftGuards.isAiJobKind,
		);
		assert.strictEqual(
			PreferenceHelpers.isAiRecognitionTarget,
			VisitDraftGuards.isAiRecognitionTarget,
		);
		assert.strictEqual(
			ImagingHelpers.readFileAsDataUrl,
			UiFormatters.readFileAsDataUrl,
		);
		assert.strictEqual(
			ImagingHelpers.loadImageFromDataUrl,
			UiFormatters.loadImageFromDataUrl,
		);
		assert.strictEqual(
			ImagingHelpers.isImportSourceKind,
			VisitDraftGuards.isImportSourceKind,
		);
		assert.strictEqual(
			ImagingHelpers.isDocumentIngestionTarget,
			VisitDraftGuards.isDocumentIngestionTarget,
		);
		assert.strictEqual(
			ImagingHelpers.isImagingSourceKind,
			VisitDraftGuards.isImagingSourceKind,
		);
		assert.strictEqual(
			ImagingHelpers.isSmartImportMode,
			VisitDraftGuards.isSmartImportMode,
		);
		assert.strictEqual(
			ImagingHelpers.isImagingKindFilter,
			VisitDraftGuards.isImagingKindFilter,
		);
		assert.strictEqual(
			VisitDraft.isRecordKey,
			TypeGuards.isRecordKey,
		);
		assert.strictEqual(
			VisitDraft.isOptionValue,
			TypeGuards.isOptionValue,
		);
		assert.strictEqual(
			VisitDraft.isStringUnionValue,
			TypeGuards.isStringUnionValue,
		);
		assert.strictEqual(
			VisitDraft.isBooleanPreference,
			TypeGuards.isBooleanPreference,
		);
		assert.strictEqual(
			VisitDraft.isBoundedPreferenceString,
			TypeGuards.isBoundedPreferenceString,
		);
		assert.strictEqual(
			VisitDraft.isNullableString,
			TypeGuards.isNullableString,
		);
		assert.strictEqual(
			Facade.imagingViewerLocalStoragePrefix,
			ImagingHelpers.imagingViewerLocalStoragePrefix,
		);
		assert.strictEqual(
			Facade.dicomWorkbenchLocalStorageKey,
			ImagingHelpers.dicomWorkbenchLocalStorageKey,
		);

		// Imaging MPR
		assert.strictEqual(
			Facade.isMprProjection,
			ImagingMprHelpers.isMprProjection,
		);
		assert.strictEqual(
			Facade.isMprWindowPreset,
			ImagingMprHelpers.isMprWindowPreset,
		);
		assert.strictEqual(
			Facade.normalizeMprWorkbenchState,
			ImagingMprHelpers.normalizeMprWorkbenchState,
		);

		// Persistence
		assert.strictEqual(
			Facade.pendingVisitSaveQueueLocalKey,
			PersistenceHelpers.pendingVisitSaveQueueLocalKey,
		);
		assert.strictEqual(
			Facade.parsePendingVisitSaveQueue,
			PersistenceHelpers.parsePendingVisitSaveQueue,
		);
		assert.strictEqual(
			Facade.normalizePendingVisitSave,
			PersistenceHelpers.normalizePendingVisitSave,
		);

		// Preferences
		assert.strictEqual(
			Facade.uiPreferencesServerPath,
			PreferenceHelpers.uiPreferencesServerPath,
		);
		assert.strictEqual(
			Facade.onboardingStorageKey,
			PreferenceHelpers.onboardingStorageKey,
		);

		// Speech
		assert.strictEqual(
			Facade.speechGatewayCanUpload,
			SpeechHelpers.speechGatewayCanUpload,
		);
		assert.strictEqual(
			Facade.speechAudioQueueRetentionMs,
			SpeechHelpers.speechAudioQueueRetentionMs,
		);
		assert.strictEqual(
			Facade.assertSpeechChunkDbStores,
			SpeechHelpers.assertSpeechChunkDbStores,
		);

		// Telegram
		assert.strictEqual(
			Facade.telegramBlockedReasonLabels,
			TelegramHelpers.telegramBlockedReasonLabels,
		);
		assert.strictEqual(
			Facade.telegramHumanMessage,
			TelegramHelpers.telegramHumanMessage,
		);
		assert.strictEqual(
			Facade.telegramQrSvgToDataUrl,
			TelegramHelpers.telegramQrSvgToDataUrl,
		);

		// UI Formatters
		assert.strictEqual(
			Facade.denteAdminSecretHeaderName,
			UiFormatters.denteAdminSecretHeaderName,
		);
		assert.strictEqual(
			Facade.browserGeneratedId,
			UiFormatters.browserGeneratedId,
		);
		assert.strictEqual(
			Facade.money,
			UiFormatters.money,
		);
		assert.strictEqual(
			Facade.countLabel,
			UiFormatters.countLabel,
		);

		// BrowserScanUtils (re-exported via barrel)
		assert.strictEqual(
			Facade.classifyBrowserImagingFileName,
			BrowserScanUtils.classifyBrowserImagingFileName,
		);
		assert.strictEqual(
			Facade.localImagingFolderFingerprint,
			BrowserScanUtils.localImagingFolderFingerprint,
		);
	});
});

describe("AppHelpers Decomposition: Functional Domain Tests", () => {
	test("AppointmentHelpers: toothRows has correct dental arch partitions", () => {
		assert.strictEqual(Facade.toothRows.length, 2);
		assert.strictEqual(Facade.toothRows[0].length, 16);
		assert.strictEqual(Facade.toothRows[1].length, 16);
		assert.strictEqual(Facade.toothRows[0][0], "18");
		assert.strictEqual(Facade.toothRows[1][15], "38");
	});

	test("ClinicProfileHelpers: normalizedDentalSpecialty maps known aliases", () => {
		assert.strictEqual(Facade.normalizedDentalSpecialty("therapy"), "therapist");
		assert.strictEqual(ClinicProfileHelpers.normalizedDentalSpecialty("therapy"), "therapist");
	});

	test("DocumentHelpers: compactDocumentText compacts variadic strings with newlines", () => {
		const result = Facade.compactDocumentText("  Alpha  ", "", null, "Beta  ", undefined, "Gamma");
		assert.strictEqual(result, "Alpha\nBeta\nGamma");
	});

	test("DocumentHelpers: documentTextLines splits and trims content", () => {
		const lines = Facade.documentTextLines("one\r\n  two  \n\nthree\n");
		assert.deepStrictEqual(lines, ["one", "two", "three"]);
	});

	test("FinancialHelpers: emptyDocumentPaymentSelectionStore returns initial structure", () => {
		const emptyStore = Facade.emptyDocumentPaymentSelectionStore();
		assert.strictEqual(emptyStore.version, 1);
		assert.deepStrictEqual(emptyStore.selections, {});
	});

	test("ImagingHelpers: viewerWindowPresetForStudy selects correct default presets", () => {
		assert.strictEqual(Facade.viewerWindowPresetForStudy("cbct"), "bone");
		assert.strictEqual(Facade.viewerWindowPresetForStudy("photo"), "photo");
		assert.strictEqual(Facade.viewerWindowPresetForStudy("bitewing"), "caries");
		assert.strictEqual(Facade.viewerWindowPresetForStudy("opg"), "perio");
		assert.strictEqual(Facade.viewerWindowPresetForStudy(null), "endo");
	});

	test("ImagingMprHelpers: isMprProjection validates MPR projection types", () => {
		assert.strictEqual(Facade.isMprProjection("axial"), true);
		assert.strictEqual(Facade.isMprProjection("coronal"), true);
		assert.strictEqual(Facade.isMprProjection("sagittal"), true);
		assert.strictEqual(Facade.isMprProjection("unknown_projection"), false);
		assert.strictEqual(Facade.isMprProjection(null), false);
	});

	test("PersistenceHelpers: parsePendingVisitSaveQueue safely handles edge cases", () => {
		assert.deepStrictEqual(Facade.parsePendingVisitSaveQueue(null, "org-1"), []);
		assert.deepStrictEqual(Facade.parsePendingVisitSaveQueue("", "org-1"), []);
		assert.deepStrictEqual(Facade.parsePendingVisitSaveQueue("invalid-json", "org-1"), []);
		assert.deepStrictEqual(Facade.parsePendingVisitSaveQueue("[]", "org-1"), []);
	});

	test("TelephonyHelpers: telegramHumanMessage resolves known warning labels", () => {
		assert.strictEqual(
			Facade.telegramHumanMessage("missing_clinic_review_url"),
			"Не настроена ссылка клиники для отзывов.",
		);
		assert.strictEqual(
			Facade.telegramHumanMessage("telegram_bot_disabled"),
			"Telegram выключен в настройках клиники.",
		);
	});

	test("UiFormatters: browserGeneratedId creates prefix-namespaced unique identifiers", () => {
		const id = Facade.browserGeneratedId("doc");
		assert.ok(id.startsWith("doc-"));
		assert.ok(id.length > 10);
		assert.strictEqual(Facade.denteAdminSecretHeaderName, "x-dente-admin-secret");
	});

	test("ImagingHelpers: redactedDicomViewerToolStateBundleForDownload deep-clones nested structures without mutating source", () => {
		const original: DicomViewerToolStateBundleResponse = {
			version: "dental-crm-dicom-tool-state-v1",
			target: "cornerstone3d",
			viewerKind: "ohif",
			generatedAt: "2026-12-20T12:00:00.000Z",
			seriesRef: {
				studyInstanceUid: "1.2.3",
				seriesInstanceUid: "1.2.3.4",
				sourceKind: "folder_watch",
				sourceName: "CT Lab",
				cornerstoneVolumeId: "vol-1",
				firstFilePath: "C:\\DICOM\\Patient\\slice001.dcm",
			},
			adapterHints: {
				cornerstone3d: {
					toolGroupId: "tg-1",
					renderingEngineId: "re-1",
					volumeId: "vol-1",
					viewportIds: ["vp-axial", "vp-coronal"],
				},
				ohif: {
					measurementSourceName: "Dental CRM",
					displaySetInstanceUid: "1.2.3.4",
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
				requiredTier: "standard",
				loadStrategy: "mpr_downsampled",
				estimatedMemoryMb: 256,
				maxClientSlices: 200,
				thumbnailFirst: true,
				downsampleRecommended: false,
				cacheMode: "bounded_disk",
				safetyCaps: ["cap-a"],
				nextAction: "Открыть серию",
			},
			renderPlan: null,
			exportHints: ["hint-1"],
			warnings: ["C:\\DICOM\\warn.log: check file"],
			nextAction: "Проверить калибровку",
		};

		const redacted = ImagingHelpers.redactedDicomViewerToolStateBundleForDownload(original);
		assert.ok(redacted.seriesRef.firstFilePath?.startsWith("redacted-local-dicom-path:"));
		assert.strictEqual(original.seriesRef.firstFilePath, "C:\\DICOM\\Patient\\slice001.dcm");

		redacted.adapterHints.cornerstone3d.viewportIds.push("vp-mutated");
		redacted.resourcePolicy.safetyCaps.push("cap-mutated");
		redacted.exportHints.push("hint-mutated");
		redacted.warnings.push("warn-mutated");

		assert.deepStrictEqual(original.adapterHints.cornerstone3d.viewportIds, ["vp-axial", "vp-coronal"]);
		assert.deepStrictEqual(original.resourcePolicy.safetyCaps, ["cap-a"]);
		assert.deepStrictEqual(original.exportHints, ["hint-1"]);
		assert.deepStrictEqual(original.warnings, ["C:\\DICOM\\warn.log: check file"]);
	});

	test("TypeGuards & VisitDraftGuards: reject malformed shapes and accept valid values", () => {
		assert.strictEqual(TypeGuards.isBooleanPreference(true), true);
		assert.strictEqual(TypeGuards.isBooleanPreference("true"), false);
		assert.strictEqual(TypeGuards.isBoundedPreferenceString("ok"), true);
		assert.strictEqual(TypeGuards.isBoundedPreferenceString("a".repeat(501)), false);
		assert.strictEqual(TypeGuards.isNullableString(null), true);
		assert.strictEqual(TypeGuards.isNullableString("note"), true);
		assert.strictEqual(TypeGuards.isNullableString(42), false);

		assert.strictEqual(VisitDraftGuards.isAiJobKind("visit_note_draft"), true);
		assert.strictEqual(VisitDraftGuards.isAiJobKind("unknown_job"), false);
		assert.strictEqual(VisitDraftGuards.isVisitNoteForm(null), false);
		assert.strictEqual(VisitDraftGuards.isVisitNoteForm([]), false);
		assert.strictEqual(
			VisitDraftGuards.isVisitNoteDraft({
				complaint: "Боль",
				anamnesis: null,
				objectiveStatus: "Ок",
				diagnosis: null,
				treatmentPlan: "План",
				warnings: ["Предупреждение"],
			}),
			true,
		);
		assert.strictEqual(
			VisitDraftGuards.isVisitNoteDraft({
				complaint: "Боль",
				anamnesis: null,
				objectiveStatus: "Ок",
				diagnosis: null,
				treatmentPlan: "План",
				warnings: [123],
			}),
			false,
		);
		assert.strictEqual(VisitDraftGuards.isVisitNoteDraft([]), false);
		assert.strictEqual(ClinicalCalculations.isVisitNoteForm([]), false);
		assert.strictEqual(ClinicalCalculations.isVisitNoteForm({}), false);
		assert.strictEqual(ClinicalCalculations.isVisitNoteForm("note"), false);
		assert.strictEqual(ClinicalCalculations.isVisitNoteForm(42), false);
		assert.strictEqual(ClinicalCalculations.isVisitNoteDraft(null), false);
		assert.strictEqual(ClinicalCalculations.isVisitNoteDraft([]), false);
		assert.strictEqual(ClinicalCalculations.isVisitNoteDraft("draft"), false);
		assert.strictEqual(ClinicalCalculations.isVisitNoteDraft(42), false);
		assert.strictEqual(
			ClinicalCalculations.isVisitNoteForm({
				complaint: "a",
				anamnesis: "b",
				objectiveStatus: "c",
				diagnosis: "d",
			}),
			false,
		);
		assert.strictEqual(
			ClinicalCalculations.isVisitNoteForm({
				complaint: "a",
				anamnesis: "b",
				objectiveStatus: "c",
				diagnosis: "d",
				treatmentPlan: "e",
			}),
			true,
		);
	});

	test("getErrorStatus & Draft/Speech guards: reject malformed shapes without blind casts", () => {
		assert.strictEqual(getErrorStatus(new HttpResponseError("err", 409)), 409);
		assert.strictEqual(getErrorStatus({ status: 404 }), 404);
		assert.strictEqual(getErrorStatus({ response: { status: 401 } }), null);
		assert.strictEqual(getErrorStatus({ status: "404" }), null);
		assert.strictEqual(getErrorStatus({ status: Number.NaN }), null);
		assert.strictEqual(getErrorStatus(new Error("plain")), null);
		assert.strictEqual(getErrorStatus("404"), null);
		assert.strictEqual(getErrorStatus(null), null);
		assert.strictEqual(getErrorStatus(undefined), null);

		assert.strictEqual(DraftAnnotationTransformer.normalizePersistenceHealth(null), null);
		assert.strictEqual(DraftAnnotationTransformer.normalizePersistenceHealth([]), null);
		assert.strictEqual(DraftAnnotationTransformer.normalizePersistenceHealth({ meta: [] }), null);
		const health = DraftAnnotationTransformer.normalizePersistenceHealth({
			persistence: { enabled: true, filePath: "/tmp/state.json", backupCount: 3 },
		});
		assert.strictEqual(health?.enabled, true);
		assert.strictEqual(health?.filePath, "/tmp/state.json");
		assert.strictEqual(health?.backupCount, 3);

		assert.strictEqual(DraftAnnotationTransformer.normalizeMprWorkbenchState(null), null);
		assert.strictEqual(DraftAnnotationTransformer.normalizeMprWorkbenchState([]), null);
		assert.strictEqual(
			DraftAnnotationTransformer.normalizeMprWorkbenchState({
				projection: "axial",
				windowPreset: "bone",
				axisDeg: Number.NaN,
				slabMm: 5,
			}),
			null,
		);
		const nowIso = new Date().toISOString();
		const mprDraft = DraftAnnotationTransformer.normalizeMprWorkbenchDraft(
			{
				version: 1,
				seriesKey: "series-1",
				clientSavedAt: nowIso,
				state: {
					projection: "axial",
					windowPreset: "bone",
					axisDeg: 10,
					slabMm: 4,
					sliceIndex: 12,
				},
			},
			"series-1",
		);
		assert.strictEqual(mprDraft?.seriesKey, "series-1");
		assert.strictEqual(mprDraft?.state.projection, "axial");
		assert.strictEqual(
			DraftAnnotationTransformer.normalizeMprWorkbenchDraft([], "series-1"),
			null,
		);

		assert.strictEqual(
			DraftAnnotationTransformer.normalizeLocalDicomWorkbenchDraft(null),
			null,
		);
		assert.strictEqual(
			DraftAnnotationTransformer.normalizeLocalDicomWorkbenchDraft([]),
			null,
		);
		assert.strictEqual(
			DraftAnnotationTransformer.normalizeLocalDicomWorkbenchDraft({
				manifest: { version: "dental-crm-dicom-workbench-v1" },
				seriesKey: "s1",
				clientSavedAt: nowIso,
			}),
			null,
		);

		assert.strictEqual(SpeechChunkGuards.isPendingSpeechChunk(null), false);
		assert.strictEqual(SpeechChunkGuards.isPendingSpeechChunk([]), false);
		assert.strictEqual(
			SpeechChunkGuards.isPendingSpeechChunk({
				version: 1,
				id: "c1",
				queuedAt: nowIso,
				recordingId: "r1",
				chunkIndex: 0,
				mimeType: "audio/webm",
				language: "ru",
				source: "visit",
			}),
			false,
		);
		assert.strictEqual(
			SpeechChunkGuards.isPendingSpeechChunk({
				version: 1,
				id: "c1",
				queuedAt: nowIso,
				recordingId: "r1",
				chunkIndex: 0,
				mimeType: "audio/webm",
				language: "ru",
				source: "visit",
				localTranscript: "текст",
			}),
			true,
		);
		assert.strictEqual(
			SpeechChunkGuards.normalizePendingSpeechChunk([], "org-1"),
			null,
		);
		assert.strictEqual(
			SpeechChunkGuards.normalizePendingSpeechChunk(
				{
					version: 1,
					id: "c1",
					queuedAt: nowIso,
					recordingId: "r1",
					chunkIndex: 0,
					mimeType: "audio/webm",
					language: "ru",
					source: "visit",
					organizationId: "org-2",
					localTranscript: "текст",
				},
				"org-1",
			),
			null,
		);
		const normalizedChunk = SpeechChunkGuards.normalizePendingSpeechChunk(
			{
				version: 1,
				id: "c1",
				queuedAt: nowIso,
				recordingId: "r1",
				chunkIndex: 0,
				mimeType: "audio/webm",
				language: "ru",
				source: "unknown_source",
				organizationId: "org-1",
				localTranscript: "текст",
				specialty: "invalid_specialty",
			},
			"org-1",
		);
		assert.strictEqual(normalizedChunk?.id, "c1");
		assert.strictEqual(normalizedChunk?.source, "visit");
		assert.strictEqual(normalizedChunk?.specialty, undefined);
	});

	test("AppointmentHelpers: VisitNoteForm/Draft edge cases, retries, breaks, dates, and clinicTimezone midnight", async () => {
		// isVisitNoteForm via AppointmentHelpers SSOT re-export
		assert.strictEqual(AppointmentHelpers.isVisitNoteForm(null), false);
		assert.strictEqual(AppointmentHelpers.isVisitNoteForm(undefined), false);
		assert.strictEqual(AppointmentHelpers.isVisitNoteForm("note"), false);
		assert.strictEqual(AppointmentHelpers.isVisitNoteForm(123), false);
		assert.strictEqual(AppointmentHelpers.isVisitNoteForm([]), false);
		assert.strictEqual(
			AppointmentHelpers.isVisitNoteForm({
				complaint: "",
				anamnesis: "",
				objectiveStatus: "",
				diagnosis: "",
				treatmentPlan: "",
			}),
			true,
		);
		assert.strictEqual(
			AppointmentHelpers.isVisitNoteForm({
				complaint: "Боль",
				anamnesis: null,
				objectiveStatus: "Ок",
				diagnosis: "K02.1",
				treatmentPlan: "Пломба",
			}),
			false,
		);
		assert.strictEqual(
			AppointmentHelpers.isVisitNoteForm({
				complaint: "Боль",
				anamnesis: "2 дня",
				objectiveStatus: "Ок",
				diagnosis: 42,
				treatmentPlan: "Пломба",
			}),
			false,
		);

		// isVisitNoteDraft via AppointmentHelpers SSOT re-export
		assert.strictEqual(AppointmentHelpers.isVisitNoteDraft(null), false);
		assert.strictEqual(AppointmentHelpers.isVisitNoteDraft(undefined), false);
		assert.strictEqual(AppointmentHelpers.isVisitNoteDraft("draft"), false);
		assert.strictEqual(AppointmentHelpers.isVisitNoteDraft([]), false);
		assert.strictEqual(
			AppointmentHelpers.isVisitNoteDraft({
				complaint: null,
				anamnesis: null,
				objectiveStatus: null,
				diagnosis: null,
				treatmentPlan: null,
				warnings: [],
			}),
			true,
		);
		assert.strictEqual(
			AppointmentHelpers.isVisitNoteDraft({
				complaint: "Боль",
				anamnesis: null,
				objectiveStatus: "Ок",
				diagnosis: null,
				treatmentPlan: "План",
			}),
			false,
		);
		assert.strictEqual(
			AppointmentHelpers.isVisitNoteDraft({
				complaint: "Боль",
				anamnesis: null,
				objectiveStatus: "Ок",
				diagnosis: null,
				treatmentPlan: "План",
				warnings: "не массив",
			}),
			false,
		);
		assert.strictEqual(
			AppointmentHelpers.isVisitNoteDraft({
				complaint: 123,
				anamnesis: null,
				objectiveStatus: "Ок",
				diagnosis: null,
				treatmentPlan: "План",
				warnings: [],
			}),
			false,
		);
		assert.strictEqual(
			AppointmentHelpers.isVisitNoteDraft({
				complaint: "Боль",
				anamnesis: undefined,
				objectiveStatus: "Ок",
				diagnosis: null,
				treatmentPlan: "План",
				warnings: [],
			}),
			false,
		);

		// Timezone midnight boundary: 2026-12-20T22:30:00Z is Dec 21 02:30 in UTC+4 and Dec 20 17:30 in UTC-5
		const utcMidnightMoment = "2026-12-20T22:30:00.000Z";
		assert.strictEqual(
			calendarDayInTimeZone(new Date(utcMidnightMoment), "Europe/Samara"),
			"2026-12-21",
		);
		assert.strictEqual(
			calendarDayInTimeZone(new Date(utcMidnightMoment), "America/New_York"),
			"2026-12-20",
		);
		assert.ok(
			AppointmentHelpers.visitSaveReceiptText(
				{
					visitId: "visit-1",
					status: "accepted",
					serverRevision: 3,
					savedAt: utcMidnightMoment,
					warning: null,
				},
				"Europe/Samara",
			).includes("02:30"),
		);
		assert.ok(
			AppointmentHelpers.visitSaveReceiptText(
				{
					visitId: "visit-1",
					status: "accepted",
					serverRevision: 3,
					savedAt: utcMidnightMoment,
					warning: null,
				},
				"America/New_York",
			).includes("17:30"),
		);
		assert.ok(
			AppointmentHelpers.visitSaveReceiptText({
				visitId: "visit-1",
				status: "duplicate",
				serverRevision: 7,
				savedAt: utcMidnightMoment,
				warning: null,
			}).includes("дубль не создан"),
		);
		assert.ok(
			AppointmentHelpers.visitSaveReceiptText({
				visitId: "visit-1",
				status: "accepted",
				serverRevision: 4,
				savedAt: utcMidnightMoment,
				warning: "Сохранено с замечанием.",
			}).includes("Сохранено с замечанием."),
		);

		// appointmentScheduleDateMissingSteps & exactOptionalPropertyTypes on missing fields
		assert.deepStrictEqual(
			AppointmentHelpers.appointmentScheduleDateMissingSteps({
				patientId: "p1",
				doctorUserId: "d1",
				assistantUserId: "",
				chairId: "c1",
				status: "planned",
				startsAt: "2026-12-20T10:00:00.000Z",
				endsAt: "2026-12-20T10:30:00.000Z",
				reason: "",
				comment: "",
			}),
			[],
		);
		assert.ok(
			AppointmentHelpers.appointmentScheduleDateMissingSteps({
				patientId: "p1",
				doctorUserId: "d1",
				assistantUserId: "",
				chairId: "c1",
				status: "planned",
				startsAt: "2026-12-20T10:30:00.000Z",
				endsAt: "2026-12-20T10:30:00.000Z",
				reason: "",
				comment: "",
			}).includes("окончание приема должно быть позже начала"),
		);
		assert.ok(
			AppointmentHelpers.appointmentScheduleDateMissingSteps({
				patientId: "p1",
				doctorUserId: "d1",
				assistantUserId: "",
				chairId: "c1",
				status: "planned",
				startsAt: "not-a-date",
				endsAt: "",
				reason: "",
				comment: "",
			}).length >= 2,
		);
		assert.ok(
			AppointmentHelpers.appointmentScheduleMissingFields(
				{
					patientId: "",
					doctorUserId: "",
					assistantUserId: "",
					chairId: "",
					status: "planned",
					startsAt: "2026-12-20T10:00:00.000Z",
					endsAt: "2026-12-20T10:30:00.000Z",
					reason: "Осмотр",
					comment: "",
				},
				"solo_doctor",
				[],
				{ chairs: undefined, patients: undefined },
			).length >= 3,
		);

		// isTechnicalBreakAppointment
		assert.strictEqual(AppointmentHelpers.isTechnicalBreakAppointment(null), false);
		assert.strictEqual(AppointmentHelpers.isTechnicalBreakAppointment(undefined), false);
		assert.strictEqual(
			AppointmentHelpers.isTechnicalBreakAppointment({ reason: "Кариес", comment: "" }),
			false,
		);
		assert.strictEqual(
			AppointmentHelpers.isTechnicalBreakAppointment({ reason: "Обед", comment: "" }),
			true,
		);
		assert.strictEqual(
			AppointmentHelpers.isTechnicalBreakAppointment({ reason: "", comment: "Служебная блокировка" }),
			true,
		);

		// acceptedVisitSaveFailureIsRetryable
		for (const status of [0, 408, 429, 500, 503]) {
			assert.strictEqual(
				AppointmentHelpers.acceptedVisitSaveFailureIsRetryable(
					new UiFormatters.WorkflowResponseError("err", status),
				),
				true,
			);
		}
		for (const status of [400, 401, 403, 404, 409, 422]) {
			assert.strictEqual(
				AppointmentHelpers.acceptedVisitSaveFailureIsRetryable(
					new UiFormatters.WorkflowResponseError("err", status),
				),
				false,
			);
		}
		assert.strictEqual(
			AppointmentHelpers.acceptedVisitSaveFailureIsRetryable(new Error("network")),
			true,
		);

		// responseErrorMessage: invalid JSON falls back cleanly without throwing
		const badJsonRes = new Response("{broken-json", { status: 500 });
		assert.strictEqual(
			await UiFormatters.responseErrorMessage(badJsonRes, "Не удалось сохранить"),
			"Не удалось сохранить: сервер не смог выполнить действие",
		);
		const ruMsgRes = new Response(JSON.stringify({ message: "Время уже занято" }), {
			status: 409,
			headers: { "Content-Type": "application/json" },
		});
		assert.strictEqual(
			await UiFormatters.responseErrorMessage(ruMsgRes, "Не удалось сохранить"),
			"Не удалось сохранить: Время уже занято",
		);
		const techMsgRes = new Response(JSON.stringify({ message: ["TypeError", "x is undefined"].join(": ") }), {
			status: 400,
			headers: { "Content-Type": "application/json" },
		});
		assert.strictEqual(
			await UiFormatters.responseErrorMessage(techMsgRes, "Не удалось сохранить"),
			"Не удалось сохранить: сервер не принял данные",
		);
	});

	test("Consolidated helpers: timezone, draft guards, storage negatives, and error status edge cases", () => {
		assert.strictEqual(DateHelpers.isOnboardingStepPreference("intro"), true);
		assert.strictEqual(DateHelpers.isOnboardingStepPreference("done"), true);
		assert.strictEqual(DateHelpers.isOnboardingStepPreference("unknown"), false);
		assert.strictEqual(DateHelpers.isOnboardingStepPreference(null), false);
		assert.strictEqual(DateHelpers.isOnboardingStepPreference(42), false);

		const utcMoment = "2026-12-20T22:30:00.000Z";
		const receipt = {
			visitId: "visit-ssot-1",
			status: "accepted" as const,
			serverRevision: 11,
			savedAt: utcMoment,
			warning: null,
		};
		assert.ok(HelpersFinancial.visitSaveReceiptText(receipt, "Europe/Samara").includes("02:30"));
		assert.ok(HelpersFinancial.visitSaveReceiptText(receipt, "America/New_York").includes("17:30"));

		assert.strictEqual(getErrorStatus({ status: Number.POSITIVE_INFINITY }), null);
		assert.strictEqual(getErrorStatus({ status: Number.NEGATIVE_INFINITY }), null);
		assert.strictEqual(getErrorStatus({ status: 503 }), 503);
		assert.strictEqual(getErrorStatus(new HttpResponseError("timeout", 504)), 504);

		// Without window, storage helpers fail safely to null / empty store
		assert.strictEqual(StorageHelpers.loadVisitLocalDraft("v1", "org-1"), null);
		assert.deepStrictEqual(HelpersFinancial.loadDocumentPaymentSelectionStore("org-1"), {
			version: 1,
			selections: {},
		});

		assert.strictEqual(StorageHelpers.normalizePersistenceHealth(null), null);
		assert.strictEqual(StorageHelpers.normalizePersistenceHealth([]), null);
		assert.strictEqual(StorageHelpers.normalizePersistenceHealth({ meta: [] }), null);
		const parsedHealth = StorageHelpers.normalizePersistenceHealth({
			meta: { enabled: true, filePath: "/var/db/state.json", exists: true, backupCount: 2 },
		});
		assert.strictEqual(parsedHealth?.enabled, true);
		assert.strictEqual(parsedHealth?.backupCount, 2);

		const nowIso = new Date().toISOString();
		assert.strictEqual(StorageHelpers.normalizePendingVisitSave(null, "org-1"), null);
		assert.strictEqual(StorageHelpers.normalizePendingVisitSave([], "org-1"), null);
		assert.strictEqual(
			StorageHelpers.normalizePendingVisitSave(
				{
					version: 2,
					id: "s1",
					organizationId: "org-1",
					visitId: "v1",
					queuedAt: nowIso,
					draft: {
						complaint: null,
						anamnesis: null,
						objectiveStatus: null,
						diagnosis: null,
						treatmentPlan: null,
						warnings: [],
					},
					doctorSummary: null,
					transcript: "",
					selectedSpecialty: "therapist",
				},
				"org-1",
			),
			null,
		);
		const validPending = StorageHelpers.normalizePendingVisitSave(
			{
				version: 1,
				id: "s1",
				organizationId: "org-1",
				visitId: "v1",
				queuedAt: nowIso,
				draft: {
					complaint: "Боль",
					anamnesis: null,
					objectiveStatus: "Норма",
					diagnosis: null,
					treatmentPlan: "План",
					warnings: [],
				},
				doctorSummary: null,
				transcript: "диктовка",
				selectedSpecialty: "therapist",
			},
			"org-1",
		);
		assert.strictEqual(validPending?.id, "s1");
		assert.strictEqual(validPending?.organizationId, "org-1");
		assert.strictEqual(validPending?.clientMutationId, "s1");
	});
});
