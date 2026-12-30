import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { sanitizeClinicLogoUrl, sanitizePrintImageUrl } from "@dental/shared";
import { notifyMdlpDataMatrixBatchHint } from "../hooks/useChairsideErgonomics.js";
import { onClinicEvent, emitClinicEvent } from "../lib/clinicEventBus.js";
import {
	applyWorkspacePreset,
	useWorkspaceProfileStore,
} from "../hooks/useWorkspaceProfile.js";
import { normalizeTelegramPublicHttpsUrlDraft } from "../utils/commonHelpers/telegramPublicUrlDraft.js";
import {
	buildBrowserPickedImagingFolderPreview,
	loadBrowserPickedImagingFolderPreview,
	saveBrowserPickedImagingFolderPreview,
} from "../utils/browserScan/dicomDiscovery.js";
import { browserPickedImagingFolderStorageKey } from "../utils/browserScan/types.js";
import { saveMedicalRecordExtractDocumentDraft } from "../utils/commonHelpers/documentDrafts/storage.js";
import { emptyMedicalRecordExtractDocumentDraftFields } from "../utils/commonHelpers/documentDrafts/formatting.js";
import {
	loadLocalDicomWorkbenchDraftFromLocalStorage,
	loadLocalImagingViewerDraft,
	loadLocalMprWorkbenchDraftFromLocalStorage,
} from "../utils/commonHelpers/imagingDraft/draftStorageManager.js";
import {
	dicomWorkbenchLocalStorageKey,
	imagingViewerLocalKey,
} from "../utils/commonHelpers/imagingDraft/imagingDraftKeys.js";
import { mprWorkbenchLocalKey } from "../appHelpers/imagingMprHelpers.js";
import { organizationScopedLocalStorageKey } from "../utils/localStorageHelpers.js";
import {
	clearInMemoryStorageCache,
	safeLocalStorageSetItem,
} from "../lib/safeLocalStorage.js";
import { PriceImportModal } from "../components/settings/pricesTab/PriceImportModal.js";
import type { ToastPayload } from "../lib/clinicEventBus.js";

const ORIGINAL_FETCH = globalThis.fetch;
const ORIGINAL_WINDOW = globalThis.window;
const NOOP = () => {};

function captureToasts(fn: () => void): ToastPayload[] {
	const toasts: ToastPayload[] = [];
	const unsub = onClinicEvent("toast:show", (detail) => {
		toasts.push(detail);
	});
	try {
		fn();
	} finally {
		unsub();
	}
	return toasts;
}

async function captureToastsAsync(fn: () => Promise<void>): Promise<ToastPayload[]> {
	const toasts: ToastPayload[] = [];
	const unsub = onClinicEvent("toast:show", (detail) => {
		toasts.push(detail);
	});
	try {
		await fn();
	} finally {
		unsub();
	}
	return toasts;
}

afterEach(() => {
	globalThis.fetch = ORIGINAL_FETCH;
	Object.defineProperty(globalThis, "window", {
		value: ORIGINAL_WINDOW,
		configurable: true,
		writable: true,
	});
	useWorkspaceProfileStore.getState().reset();
});

describe("batch252: sanitizeClinicLogoUrl unified on sanitizePrintImageUrl({ allowBlob: false })", () => {
	it("blocks blob:, javascript:, protocol-relative //, SVG data URI, and ASCII control chars while escaping safe URLs", () => {
		const blobUrl = "blob:https://app.clinic.example/550e8400-e29b-41d4-a716-446655440000";
		const rejected: ReadonlyArray<string | null | undefined> = [
			blobUrl,
			"blob:null/550e8400-e29b-41d4-a716-446655440000",
			"javascript:alert(1)",
			"JAVASCRIPT:alert(1)",
			"&#x6a;avascript:alert(1)",
			"//evil.example/logo.png",
			"data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+",
			"data:text/html,<script>alert(1)</script>",
			"https://clinic.example/logo\t.png",
			"https://clinic.example/logo\n.png",
			"https://clinic.example/logo\x00.png",
			"https://clinic.example/logo\x7F.png",
			'https://clinic.example/logo.png" onerror="alert(1)',
			"https://clinic.example/logo<x>.png",
			"https://clinic.example\\logo.png",
			"ftp://clinic.example/logo.png",
			"",
			"   ",
			null,
			undefined,
		];

		for (const bad of rejected) {
			assert.equal(sanitizeClinicLogoUrl(bad), "", `sanitizeClinicLogoUrl must reject: ${String(bad)}`);
		}

		// Explicit allowBlob: false rejects blob:, default/true allows safe blob:
		assert.equal(sanitizePrintImageUrl(blobUrl, { allowBlob: false }), null);
		assert.equal(sanitizePrintImageUrl(blobUrl, { allowBlob: true }), blobUrl);
		assert.equal(sanitizePrintImageUrl(blobUrl), blobUrl);

		// Safe https URL with query params is HTML-escaped once by sanitizeClinicLogoUrl
		assert.equal(
			sanitizeClinicLogoUrl("https://cdn.clinic.example/logo.png?org=1&size=2x"),
			"https://cdn.clinic.example/logo.png?org=1&amp;size=2x",
		);
		// Safe raster base64 & base64url (now unified via sanitizePrintImageUrl)
		const base64urlPng = "data:image/png;base64,validLogo_01-abc=";
		assert.equal(sanitizeClinicLogoUrl(base64urlPng), base64urlPng);
		assert.equal(sanitizeClinicLogoUrl("/static/clinic-logo.webp"), "/static/clinic-logo.webp");
		assert.equal(sanitizeClinicLogoUrl("http://127.0.0.1:4100/logo.png"), "http://127.0.0.1:4100/logo.png");
	});
});

describe("batch252: removed /api/mdlp/queue/add replaced by non-blocking batch hint", () => {
	it("rejects empty barcode strings and emits calm RU batch-marking hint without hitting /api/mdlp/queue/add", () => {
		const fetchCalls: string[] = [];
		globalThis.fetch = (async (input: RequestInfo | URL) => {
			fetchCalls.push(String(input));
			return new Response(JSON.stringify({ ok: true }), { status: 200 });
		}) as typeof fetch;

		const emptyToasts = captureToasts(() => {
			assert.equal(notifyMdlpDataMatrixBatchHint("   "), false);
		});
		assert.equal(emptyToasts.length, 0);
		assert.equal(fetchCalls.length, 0);

		const toasts = captureToasts(() => {
			assert.equal(notifyMdlpDataMatrixBatchHint("0104607008311234215s123456789"), true);
		});
		assert.equal(fetchCalls.length, 0, "Must never call removed /api/mdlp/queue/add");
		assert.equal(toasts.length, 1);
		assert.equal(toasts[0]?.type, "info");
		assert.ok(toasts[0]?.text.includes("Списание маркированных препаратов"));
		assert.equal(toasts[0]?.text.includes("Ошибка выполнения операции"), false);
		assert.equal(toasts[0]?.text.includes("MDLP"), false);
		assert.equal(toasts[0]?.text.includes("DataMatrix"), false);

		// Confirm emitting legacy event name has zero registered listeners triggering /api/mdlp/queue/add
		const busEventName = "mdlp:background-disposal-queued" as Parameters<typeof emitClinicEvent>[0];
		emitClinicEvent(busEventName, { raw: "0104607008311234215s123456789" });
		assert.equal(fetchCalls.length, 0);
	});
});

describe("batch252: Wave 2 specific Russian error toasts (zero generic 'Ошибка выполнения операции')", () => {
	it("applyWorkspacePreset emits specific RU server-fallback toast when preset POST fails", async () => {
		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ message: "Сервер временно недоступен" }), { status: 503 })) as typeof fetch;

		const toasts = await captureToastsAsync(async () => {
			const flags = await applyWorkspacePreset("solo");
			assert.equal(flags.workspacePreset, "solo");
			assert.equal(flags.hasMultipleChairs, false);
		});

		assert.equal(toasts.length, 1);
		assert.equal(toasts[0]?.type, "error");
		assert.ok(toasts[0]?.text.includes("Пресет рабочего места не сохранён на сервере"));
		assert.equal(toasts[0]?.text.includes("Ошибка выполнения операции"), false);
	});

	it("normalizeTelegramPublicHttpsUrlDraft emits specific RU decode-error toast on broken percent encoding", () => {
		const toasts = captureToasts(() => {
			assert.throws(
				() => normalizeTelegramPublicHttpsUrlDraft("Портал", "https://clinic.example/%E0%A4%A"),
				/исправьте кодировку пути в ссылке/i,
			);
		});

		assert.equal(toasts.length, 1);
		assert.equal(toasts[0]?.type, "error");
		assert.ok(toasts[0]?.text.includes("Не удалось разобрать ссылку для Telegram"));
		assert.equal(toasts[0]?.text.includes("Ошибка выполнения операции"), false);
		assert.equal(toasts[0]?.text.includes("сервер клиники не ответил"), false);
	});

	it("dicomDiscovery, documentDrafts/storage, and draftStorageManager emit specific local-storage RU error toasts on real failures", () => {
		clearInMemoryStorageCache();
		const basePreview = buildBrowserPickedImagingFolderPreview({
			rootName: "CT_Folder",
			sourceKind: "browser_file_input",
			scannedFiles: 3,
			scannedFolders: 1,
			dicomLikeFiles: 2,
			archiveFiles: 0,
			modelFiles: 0,
			imageFiles: 1,
			totalBytes: 4096,
			warnings: [],
		});
		const circularWarnings: string[] = [];
		// Self-referencing value forces JSON.stringify TypeError inside saveBrowserPickedImagingFolderPreview
		Object.defineProperty(basePreview, "selfRef", {
			enumerable: true,
			value: basePreview,
		});
		Object.defineProperty(basePreview, "warnings", {
			enumerable: true,
			value: circularWarnings,
		});

		const throwingFields = emptyMedicalRecordExtractDocumentDraftFields();
		Object.defineProperty(throwingFields, "recordExtractDiagnosis", {
			enumerable: true,
			get() {
				throw new Error("boom");
			},
		});

		const toasts = captureToasts(() => {
			Object.defineProperty(globalThis, "window", {
				value: ORIGINAL_WINDOW ?? {},
				configurable: true,
				writable: true,
			});
			// 1. Trigger saveBrowserPickedImagingFolderPreview catch via circular JSON.stringify
			saveBrowserPickedImagingFolderPreview(basePreview, "org-b252");

			// 2. Trigger saveMedicalRecordExtractDocumentDraft catch via throwing getter
			saveMedicalRecordExtractDocumentDraft("org-b252", "k-1", "p-1", "v-1", throwingFields);

			// 3. Trigger loadLocalDicomWorkbenchDraftFromLocalStorage catch via corrupt JSON
			safeLocalStorageSetItem(
				organizationScopedLocalStorageKey(dicomWorkbenchLocalStorageKey, "org-b252"),
				"{corrupt-json",
			);
			assert.equal(loadLocalDicomWorkbenchDraftFromLocalStorage("org-b252"), null);

			// 4. Trigger loadBrowserPickedImagingFolderPreview, loadLocalImagingViewerDraft, and loadLocalMprWorkbenchDraftFromLocalStorage catches via corrupt JSON
			safeLocalStorageSetItem(
				organizationScopedLocalStorageKey(browserPickedImagingFolderStorageKey, "org-b252"),
				"{corrupt-json",
			);
			safeLocalStorageSetItem(imagingViewerLocalKey("st-1", "org-b252"), "{corrupt-json");
			safeLocalStorageSetItem(mprWorkbenchLocalKey("ser-1", "org-b252"), "{corrupt-json");
			assert.equal(loadBrowserPickedImagingFolderPreview("org-b252"), null);
			assert.equal(loadLocalImagingViewerDraft("st-1", "org-b252"), null);
			assert.equal(loadLocalMprWorkbenchDraftFromLocalStorage("ser-1", "org-b252"), null);
		});

		clearInMemoryStorageCache();
		assert.equal(toasts.length, 6);
		const expectedSubstrings = [
			"Не удалось сохранить сводку выбранной папки снимков",
			"Не удалось сохранить локальный черновик выписки",
			"Не удалось прочитать локальный черновик рабочей папки снимков",
			"Не удалось прочитать сохранённую сводку папки снимков",
			"Не удалось прочитать локальный черновик просмотрщика снимков",
			"Не удалось прочитать локальный черновик реконструкции КЛКТ",
		];
		for (let i = 0; i < expectedSubstrings.length; i += 1) {
			const msg = toasts[i]?.text ?? "";
			const expected = expectedSubstrings[i] ?? "";
			assert.ok(msg.includes(expected), `Expected toast #${i} to include "${expected}", got "${msg}"`);
			assert.equal(msg.includes("Ошибка выполнения операции"), false);
			assert.equal(msg.includes("сервер клиники не ответил"), false);
			assert.equal(/\b(MPR|DICOM)\b/.test(msg), false, `Must avoid dev acronyms in toast: ${msg}`);
		}
	});
});

describe("batch252: PriceImportModal text placeholder free of trailing ellipsis", () => {
	it("renders clean RU guillemets example placeholder without trailing '...'", () => {
		const html = renderToStaticMarkup(
			React.createElement(PriceImportModal, {
				isDropzoneOpen: true,
				onCloseDropzone: NOOP,
				scannerMode: "text",
				setScannerMode: NOOP,
				scannerDragOver: false,
				setScannerDragOver: NOOP,
				scannerFile: null,
				scannerText: "",
				setScannerText: NOOP,
				scannerCollisionStrategy: "update_existing",
				setScannerCollisionStrategy: NOOP,
				isScanningPricelist: false,
				scannerError: null,
				nativeFileInputRef: { current: null },
				onProcessScannerFile: NOOP,
				onRunScannerRequest: NOOP,
				isMappingDiffOpen: false,
				onCloseMappingDiff: NOOP,
				mappingDiffItems: [],
				setMappingDiffItems: NOOP,
				handleCommitPricelistDiff: NOOP,
				isCommittingImport: false,
				existingCatalogReferences: [],
			}),
		);

		assert.ok(html.includes("Например: «Пломба световая 4500» или «Удаление зуба сложное 6000»"));
		assert.equal(html.includes("..."), false);
		assert.equal(html.includes("…"), false);
	});
});
