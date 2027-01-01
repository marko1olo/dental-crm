import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	auditI18nDictionaries,
	DEFAULT_DICTIONARIES_DIR,
	findUnisolatedRtlRanges,
	loadDictionariesFromDirectory,
} from "../../../../scripts/check-i18n.mjs";
import { loadCadPreviewWithLifecycle } from "../components/lab/LabExchangeCadRevisionsPanel.js";
import { Tooth46AdvancedPathologyOverlay } from "../components/odontogram/gate0/Tooth46AdvancedPathologyOverlay.js";
import { Raster3dToothLayer } from "../components/odontogram/gate0/hybrid3d/Raster3dToothLayer.js";
import { LabPhotoExportDrawer } from "../components/photography/LabPhotoExportDrawer.js";
import { STANDARD_12_SLOT_PROTOCOL } from "../components/photography/photoGridPresets.js";
import { buildRvgCssFilterStyle } from "../components/radiology/directRvgCapture/useDirectRvgCapture.js";
import { HotFolderImageCanvas } from "../components/radiology/HotFolderImageCanvas.js";
import {
	ClinicLocaleProvider,
	createI18nStore,
	loadLocaleDictionary,
} from "../i18n/index.js";
import { isAllowedLanMeshBaseUrl } from "../services/offline/lanMeshReplicationService.js";

function withMockLowSpecDocument<T>(isLowSpec: boolean, fn: () => T): T {
	const prevDoc = Object.getOwnPropertyDescriptor(globalThis, "document");
	const prevWin = Object.getOwnPropertyDescriptor(globalThis, "window");
	const classes = new Set<string>(isLowSpec ? ["low-spec-mode"] : []);
	const fakeDoc = {
		documentElement: {
			getAttribute: (name: string) =>
				isLowSpec && (name === "data-low-spec" || name === "data-hardware-tier")
					? name === "data-low-spec"
						? "true"
						: "low"
					: null,
			classList: {
				contains: (cls: string) => classes.has(cls),
			},
		},
		body: {
			classList: {
				contains: (cls: string) => classes.has(cls),
			},
		},
	};
	Object.defineProperty(globalThis, "document", {
		configurable: true,
		value: fakeDoc,
	});
	Object.defineProperty(globalThis, "window", {
		configurable: true,
		value: {
			matchMedia: () => ({ matches: false }),
		},
	});
	try {
		return fn();
	} finally {
		if (prevDoc) Object.defineProperty(globalThis, "document", prevDoc);
		else Reflect.deleteProperty(globalThis, "document");
		if (prevWin) Object.defineProperty(globalThis, "window", prevWin);
		else Reflect.deleteProperty(globalThis, "window");
	}
}

describe("Batch455 Audit26-RO UI: CAD ObjectURL lifecycle, low-spec gating, LabPhotoExportDrawer, LAN HTTPS, Bidi gate", () => {
	it("1. loadCadPreviewWithLifecycle revokes previous URL on switch and cancels/revokes on unmount", async () => {
		const revoked: string[] = [];
		const previewed: string[] = [];
		const refs = {
			mountedRef: { current: true },
			activePreviewUrlRef: { current: null as string | null },
			pendingAbortRef: { current: null as AbortController | null },
		};

		let firstResult = await loadCadPreviewWithLifecycle({
			orderId: "ord-1",
			assetId: "asset-1",
			fileName: "scan1.stl",
			refs,
			fetchPreview: async ({ signal }) => {
				assert.ok(signal instanceof AbortSignal, "fetchPreview must receive AbortSignal");
				return { objectUrl: "blob:cad-1", sha256: null };
			},
			onPreviewCadObjectUrl: (url) => previewed.push(url),
			revokeObjectUrl: (url) => revoked.push(url),
		});
		assert.equal(firstResult, "loaded");
		assert.deepEqual(previewed, ["blob:cad-1"]);
		assert.deepEqual(revoked, []);

		// Switch to second model -> immediately revokes first URL
		await loadCadPreviewWithLifecycle({
			orderId: "ord-1",
			assetId: "asset-2",
			fileName: "scan2.stl",
			refs,
			fetchPreview: async () => ({ objectUrl: "blob:cad-2", sha256: null }),
			onPreviewCadObjectUrl: (url) => previewed.push(url),
			revokeObjectUrl: (url) => revoked.push(url),
		});
		assert.deepEqual(revoked, ["blob:cad-1"]);
		assert.deepEqual(previewed, ["blob:cad-1", "blob:cad-2"]);

		// Unmount while third preview is in flight -> signal aborted + resolved URL revoked
		let capturedSignal: AbortSignal | undefined;
		let resolveLate!: (v: { objectUrl: string; sha256: string | null }) => void;
		const latePromise = loadCadPreviewWithLifecycle({
			orderId: "ord-1",
			assetId: "asset-3",
			fileName: "scan3.stl",
			refs,
			fetchPreview: ({ signal }) => {
				capturedSignal = signal;
				return new Promise((resolve) => {
					resolveLate = resolve;
				});
			},
			onPreviewCadObjectUrl: (url) => previewed.push(url),
			revokeObjectUrl: (url) => revoked.push(url),
		});
		refs.mountedRef.current = false;
		refs.pendingAbortRef.current?.abort();
		assert.equal(capturedSignal?.aborted, true, "Pending fetch AbortSignal must abort on unmount");
		resolveLate({ objectUrl: "blob:cad-3", sha256: null });
		firstResult = await latePromise;
		assert.equal(firstResult, "unmounted");
		assert.deepEqual(revoked, ["blob:cad-1", "blob:cad-3"]);
		assert.deepEqual(previewed, ["blob:cad-1", "blob:cad-2"]);
	});

	it("2. Low-spec mode disables feConvolveMatrix in HotFolderImageCanvas and mixBlendMode in Raster3dToothLayer / Tooth46AdvancedPathologyOverlay", async () => {
		const canvasProps = {
			activeItem: {
				id: "img-1",
				filename: "rvg-36.png",
				imageUrl: "data:image/png;base64,iVBORw0KGgo=",
				status: "ready" as const,
				metadata: { apparatusModel: "RVG", capturedAt: "2026-12-31T10:00:00Z" },
				doseMicrosv: 5,
				detectedTeeth: ["36"],
			},
			doseInfo: { microsvText: "5 мкЗв", badgeClass: "" },
			pan: { x: 0, y: 0 },
			zoom: 100,
			rotation: 0,
			flipH: false,
			brightness: 100,
			contrast: 100,
			invert: false,
			sharpness: 60,
			activePreset: "standard" as const,
			onMouseDownCanvas: () => {},
			onApplyPreset: () => {},
			setBrightness: () => {},
			setContrast: () => {},
			setRotation: () => {},
			setFlipH: () => {},
			setZoom: () => {},
			onResetView: () => {},
		};

		const normalCanvasHtml = withMockLowSpecDocument(false, () =>
			renderToStaticMarkup(React.createElement(HotFolderImageCanvas, canvasProps)),
		);
		const lowSpecCanvasHtml = withMockLowSpecDocument(true, () =>
			renderToStaticMarkup(React.createElement(HotFolderImageCanvas, canvasProps)),
		);
		assert.equal(normalCanvasHtml.includes("feConvolveMatrix"), true);
		assert.equal(normalCanvasHtml.includes("url(#hfi-sharpness-kernel)"), true);
		assert.equal(lowSpecCanvasHtml.includes("feConvolveMatrix"), false);
		assert.equal(lowSpecCanvasHtml.includes("url(#hfi-sharpness-kernel)"), false);

		const rvgFilterBase = { brightness: 100, contrast: 110, clahe: 0, invert: false, sharpness: 50 };
		const rvgNormalFilter = buildRvgCssFilterStyle(rvgFilterBase, "m1", false);
		const rvgLowSpecFilter = buildRvgCssFilterStyle(rvgFilterBase, "m1", true);
		const rvgZeroSharpFilter = buildRvgCssFilterStyle({ ...rvgFilterBase, sharpness: 0 }, "m1", false);
		assert.equal(rvgNormalFilter.includes("url(#rvg-sharpness-kernel-m1)"), true);
		assert.equal(rvgLowSpecFilter.includes("url(#rvg-sharpness-kernel-m1)"), false);
		assert.equal(rvgLowSpecFilter.includes("contrast(118%)"), true);
		assert.equal(rvgZeroSharpFilter.includes("url(#rvg-sharpness-kernel-m1)"), false);

		const [enDict, arDict] = await Promise.all([
			loadLocaleDictionary("en-US"),
			loadLocaleDictionary("ar-AE"),
		]);
		const enStore = createI18nStore({
			staffUiLocale: "en-US",
			toothNotation: "universal",
			initialDictionaries: { "en-US": enDict },
		});
		const arStore = createI18nStore({
			staffUiLocale: "ar-AE",
			toothNotation: "fdi",
			initialDictionaries: { "ar-AE": arDict },
		});

		const baseToothProps = {
			toothNumber: 25,
			toothData: { toothNumber: 25, state: "Bridge" as const, bridgeRole: "pontic" as const, material: "zirconia" as const },
			layers: {},
			isDark: false,
			zoom: 0.76,
		};
		const normalToothHtml = withMockLowSpecDocument(false, () =>
			renderToStaticMarkup(
				React.createElement(
					ClinicLocaleProvider,
					{ store: enStore, syncDocumentDir: false },
					React.createElement(Raster3dToothLayer, baseToothProps),
				),
			),
		);
		const lowSpecToothHtml = withMockLowSpecDocument(true, () =>
			renderToStaticMarkup(
				React.createElement(
					ClinicLocaleProvider,
					{ store: arStore, syncDocumentDir: false },
					React.createElement(Raster3dToothLayer, baseToothProps),
				),
			),
		);
		assert.equal(normalToothHtml.includes("mix-blend-mode:screen"), true);
		assert.equal(normalToothHtml.includes("mix-blend-mode:multiply"), true);
		assert.equal(normalToothHtml.includes('aria-label="3D anatomical tooth #13"'), true);
		assert.equal(lowSpecToothHtml.includes("mix-blend-mode:screen"), false);
		assert.equal(lowSpecToothHtml.includes("mix-blend-mode:multiply"), false);
		assert.equal(lowSpecToothHtml.includes('aria-label="سن تشريحي ثلاثي الأبعاد \u206625\u2069"'), true);

		const normalOverlayHtml = withMockLowSpecDocument(false, () =>
			renderToStaticMarkup(
				React.createElement("svg", null, React.createElement(Tooth46AdvancedPathologyOverlay, { resorcinolFormalin: true })),
			),
		);
		const lowSpecOverlayHtml = withMockLowSpecDocument(true, () =>
			renderToStaticMarkup(
				React.createElement("svg", null, React.createElement(Tooth46AdvancedPathologyOverlay, { resorcinolFormalin: true })),
			),
		);
		assert.equal(normalOverlayHtml.includes("mix-blend-mode:multiply"), true);
		assert.equal(lowSpecOverlayHtml.includes("mix-blend-mode:multiply"), false);
	});

	it("3. LabPhotoExportDrawer starts with empty comment, no ellipsis placeholder, and zero light hex fallbacks", () => {
		const html = renderToStaticMarkup(
			React.createElement(LabPhotoExportDrawer, {
				preset: STANDARD_12_SLOT_PROTOCOL,
				slotsData: {},
			}),
		);
		const textareaMatch = html.match(/<textarea[^>]*>([\s\S]*?)<\/textarea>/);
		assert.ok(textareaMatch, "LabPhotoExportDrawer must render textarea");
		assert.equal(textareaMatch[1], "", "Clinical lab comment must start empty instead of prefilled text");
		const textareaOpenTag = html.match(/<textarea[^>]*>/)?.[0] ?? "";
		const placeholderText = textareaOpenTag.match(/placeholder="([^"]*)"/)?.[1] ?? "";
		assert.ok(placeholderText.startsWith("Например: фронтальная реставрация"), `Unexpected placeholder: ${placeholderText}`);
		assert.equal(placeholderText.includes("..."), false, "Placeholder must not contain ellipsis");
		assert.equal(html.includes("#f8fafc"), false);
		assert.equal(html.includes("#e2e8f0"), false);
	});

	it("4. isAllowedLanMeshBaseUrl blocks public https:// hosts and allows private LAN hosts", () => {
		assert.equal(isAllowedLanMeshBaseUrl("https://evil.example.com"), false);
		assert.equal(isAllowedLanMeshBaseUrl("https://1.1.1.1:4443"), false);
		assert.equal(isAllowedLanMeshBaseUrl("http://evil.example.com"), false);
		assert.equal(isAllowedLanMeshBaseUrl("https://192.168.1.50:4443"), true);
		assert.equal(isAllowedLanMeshBaseUrl("http://127.0.0.1:4100"), true);
		assert.equal(isAllowedLanMeshBaseUrl("https://clinic-hub.local:4443"), true);
		assert.equal(isAllowedLanMeshBaseUrl("https://user:pass@192.168.1.50:4443"), false);
	});

	it("5. check-i18n enforces LRI/PDI Bidi isolation across ar-AE/*.ts and catches unisolated tooth ranges", async () => {
		const dicts = loadDictionariesFromDirectory(DEFAULT_DICTIONARIES_DIR);
		const clean = await auditI18nDictionaries(dicts);
		assert.equal(clean.ok, true, `Expected clean dictionaries, got: ${JSON.stringify(clean.errors)}`);
		assert.deepEqual(findUnisolatedRtlRanges("دخول احتياطي (PIN: 1111)"), []);
		assert.deepEqual(findUnisolatedRtlRanges("Palmer \u2066(UR1–LL8)\u2069"), []);

		const mutated = structuredClone(dicts);
		mutated["ar-AE"].clinical.notationFdi = "FDI (11–85)";
		mutated["ar-AE"].clinical.notationUniversal = "Universal (#1–32)";
		mutated["ar-AE"].clinical.notationPalmer = "Palmer (UR1–LL8)";
		const res = await auditI18nDictionaries(mutated);
		assert.equal(res.ok, false);
		const bidiErrors = res.errors.filter((e: { code: string }) => e.code === "MISSING_RTL_BIDI_ISOLATE");
		assert.equal(bidiErrors.length, 3);
	});
});
