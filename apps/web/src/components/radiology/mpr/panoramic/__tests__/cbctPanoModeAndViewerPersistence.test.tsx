import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	CbctPanoProjectionModeSwitch,
	PANO_TROUGH_PRESET_OPTIONS,
	PanoramicWorkspace,
	PANO_PROJECTION_MODE_OPTIONS,
	isPanoTroughPresetValue,
	normalizePanoProjectionUiMode,
	type PanoramicWorkspaceProps,
} from "../../workspaces/PanoramicWorkspace";
import {
	CBCT_VIEWER_STATE_MAX_ENTRIES,
	buildCbctViewerStateLruKey,
	buildCbctViewerStateStorageKey,
	buildDicomIjkToWorldMatrix4x4,
	listCbctViewerStateLru,
	loadCbctViewerStateSidecar,
	resolveCbctSeriesUid,
	sanitizePersistedCbctViewerState,
	saveCbctViewerStateSidecar,
	type CbctGeometryFingerprint,
	type CbctViewerStateStorageLike,
	type PersistedCbctViewerState,
} from "../../session/cbctSessionSidecar";
import {
	buildDefaultCbctViewerState,
	mapStudioModeToMobileTab,
	resolvePanoTroughPresetFromThickness,
} from "../../../studioModal/useCbctStudioViewerPersistence";
import { resolveVariableTroughThicknessMm } from "../../../studioModal/useCbctStudioModalState";
import { CANONICAL_CBCT_SETTINGS } from "../../../cbctLutMath";
import { clientLogger } from "../../../../../services/logging/clientLogger";
import { DenteSegmented } from "../../../../ui/DenteSegmented";

function createMemoryStorage(): CbctViewerStateStorageLike & { dump(): Map<string, string> } {
	const map = new Map<string, string>();
	return {
		getItem(key: string): string | null {
			return map.get(key) ?? null;
		},
		setItem(key: string, value: string): void {
			map.set(key, value);
		},
		removeItem(key: string): void {
			map.delete(key);
		},
		dump(): Map<string, string> {
			return map;
		},
	};
}

function makeGeometry(seriesUid: string, shapeIjk: readonly [number, number, number] = [320, 320, 240], originX = -40): CbctGeometryFingerprint {
	const matrix = buildDicomIjkToWorldMatrix4x4({
		originLpsMm: [originX, -50, -30],
		rowCosines: [1, 0, 0],
		colCosines: [0, 1, 0],
		spacingMm: [0.25, 0.25, 0.3],
	});
	assert.ok(matrix !== null);
	return {
		seriesUid,
		shapeIjk,
		matrixIjkToWorld4x4: matrix,
	};
}

function makePanoramicWorkspaceProps(
	overrides: Partial<PanoramicWorkspaceProps> = {},
): PanoramicWorkspaceProps {
	return {
		volume: null,
		renderers: {
			renderAxial: () => React.createElement("div", null, "AXIAL"),
			renderCoronal: () => React.createElement("div", null, "CORONAL"),
			renderSagittal: () => React.createElement("div", null, "SAGITTAL"),
			renderPanoramic: () => React.createElement("div", null, "PANO"),
			renderCrossSection: () => React.createElement("div", null, "CROSS"),
			renderVolume3D: () => React.createElement("div", null, "VOL3D"),
		},
		maximizedViewport: null,
		mobileActiveTab: "panoramic",
		activeViewport: "panoramic",
		setActiveViewport: () => undefined,
		handleToggleMaximize: () => undefined,
		onSwitchJaw: () => undefined,
		onSelectPanoTroughPreset: () => undefined,
		onToggleUnsharp: () => undefined,
		onChangePanoProjectionMode: () => undefined,
		...overrides,
	};
}

function collectDenteSegmentedProps(node: React.ReactNode): Array<{
	readonly options: readonly { readonly value: string; readonly label: string; readonly testId?: string | undefined; readonly title?: string | undefined }[];
	readonly value: string;
	readonly onChange: (val: string) => void;
}> {
	const found: Array<{
		readonly options: readonly { readonly value: string; readonly label: string; readonly testId?: string | undefined; readonly title?: string | undefined }[];
		readonly value: string;
		readonly onChange: (val: string) => void;
	}> = [];
	const visit = (cur: React.ReactNode): void => {
		if (Array.isArray(cur)) {
			for (const item of cur) visit(item);
			return;
		}
		if (!React.isValidElement(cur)) return;
		if (cur.type === DenteSegmented) {
			const props = cur.props as {
				readonly options: readonly { readonly value: string; readonly label: string; readonly testId?: string | undefined; readonly title?: string | undefined }[];
				readonly value: string;
				readonly onChange: (val: string) => void;
			};
			found.push(props);
		}
		const propsObj = cur.props as { readonly children?: React.ReactNode };
		if (propsObj && propsObj.children !== undefined) {
			visit(propsObj.children);
		}
	};
	visit(node);
	return found;
}

describe("PanoramicWorkspace OPG mode switcher (Helium-155)", () => {
	it("maps projection aliases cleanly and defaults to film_opg (Обзор)", () => {
		assert.equal(normalizePanoProjectionUiMode(undefined), "film_opg");
		assert.equal(normalizePanoProjectionUiMode(null), "film_opg");
		assert.equal(normalizePanoProjectionUiMode("ray_sum"), "film_opg");
		assert.equal(normalizePanoProjectionUiMode("raysum"), "film_opg");
		assert.equal(normalizePanoProjectionUiMode("film_opg"), "film_opg");
		assert.equal(normalizePanoProjectionUiMode("film"), "film_opg");
		assert.equal(normalizePanoProjectionUiMode("average"), "film_opg");
		assert.equal(normalizePanoProjectionUiMode("blend"), "film_opg");
		assert.equal(normalizePanoProjectionUiMode("slice"), "slice");
		assert.equal(normalizePanoProjectionUiMode("single"), "slice");
		assert.equal(normalizePanoProjectionUiMode("mip"), "mip");
	});

	it("renders DenteSegmented with Обзор / Срез / Контур, clear trough select, zero dev jargon, and mobile 44px targets", () => {
		const html = renderToStaticMarkup(
			React.createElement(
				PanoramicWorkspace,
				makePanoramicWorkspaceProps({ panoProjectionMode: "film_opg", panoTroughPreset: "variable", isUnsharpActive: true }),
			),
		);
		assert.ok(html.includes('data-testid="cbct-pano-projection-mode-switch"'));
		assert.ok(html.includes('role="tablist"'));
		assert.ok(html.includes('data-testid="cbct-pano-mode-ray-sum"'));
		assert.ok(html.includes('data-testid="cbct-pano-mode-slice"'));
		assert.ok(html.includes('data-testid="cbct-pano-mode-mip"'));
		assert.ok(html.includes("Обзор"));
		assert.ok(html.includes("Срез"));
		assert.ok(html.includes("Контур"));
		assert.ok(html.includes("Резкость"));
		assert.ok(html.includes("Обе дуги 9–20 мм"));
		assert.ok(html.includes("w-[164px]"));
		assert.ok(html.includes("Не подходит для поиска скрытых кист"));
		assert.match(html, /aria-selected="true"[^>]*data-testid="cbct-pano-mode-ray-sum"/);
		assert.ok(html.includes("max-md:min-h-[44px]"));

		// Avoid duplicate "Контур" label between MIP mode and sharpness button
		const occurrencesOfKontur = html.match(/>Контур</g) ?? [];
		assert.equal(occurrencesOfKontur.length, 1);

		// Check visible text + title/aria-label attributes (ignoring internal data-testid strings like cbct-pano-mode-mip)
		const visibleText = html
			.replace(/<[^>]+>/g, " ")
			.replace(/\s+/g, " ");
		const attrsText = Array.from(
			html.matchAll(/\b(?:title|aria-label)="([^"]*)"/g),
			(m) => m[1] ?? "",
		).join(" ");
		const userFacingText = `${visibleText} ${attrsText}`;
		const forbidden = [/\bMIP\b/i, /\bRaySum\b/i, /\bgPeak\b/i, /1 клик/i, /\bAPI\b/, /\bUUID\b/i];
		for (const rx of forbidden) {
			assert.equal(rx.test(userFacingText), false, `Forbidden token ${rx} leaked into user-facing PanoramicWorkspace copy`);
		}
	});

	it("dispatches film_opg, slice, and mip through real CbctPanoProjectionModeSwitch and DenteSegmented", () => {
		const observed: string[] = [];
		for (const [input, expectedSelectedTestId] of [
			[undefined, "cbct-pano-mode-ray-sum"],
			["ray_sum", "cbct-pano-mode-ray-sum"],
			["film_opg", "cbct-pano-mode-ray-sum"],
			["average", "cbct-pano-mode-ray-sum"],
			["slice", "cbct-pano-mode-slice"],
			["single", "cbct-pano-mode-slice"],
			["mip", "cbct-pano-mode-mip"],
		] as const) {
			const html = renderToStaticMarkup(
				React.createElement(
					PanoramicWorkspace,
					makePanoramicWorkspaceProps({ panoProjectionMode: input }),
				),
			);
			const activeRx = new RegExp(`aria-selected="true"[^>]*data-testid="${expectedSelectedTestId}"`);
			assert.match(html, activeRx, `Expected ${expectedSelectedTestId} active for mode=${String(input)}`);
		}

		const selectedValues: string[] = [];
		const switchElement = CbctPanoProjectionModeSwitch({
			panoProjectionMode: "slice",
			onChangePanoProjectionMode: (mode) => selectedValues.push(mode),
		});
		const segList = collectDenteSegmentedProps(switchElement);
		assert.equal(segList.length, 1);
		const seg = segList[0];
		assert.ok(seg !== undefined);
		assert.equal(seg.value, "slice");
		assert.deepEqual(
			seg.options.map((o) => o.value),
			PANO_PROJECTION_MODE_OPTIONS.map((o) => o.value),
		);
		for (const opt of seg.options) {
			observed.push(opt.value);
			seg.onChange(opt.value);
		}
		assert.deepEqual(observed, ["film_opg", "slice", "mip"]);
		assert.deepEqual(selectedValues, ["film_opg", "slice", "mip"]);
	});
});

describe("cbctViewerStateStorage persistence, isolation, LRU, and recovery", () => {
	it("saves and restores full viewer state for the same org and geometry", () => {
		const storage = createMemoryStorage();
		const geom = makeGeometry("1.2.840.10008.100");
		const desired: PersistedCbctViewerState = {
			panoProjectionMode: "slice",
			panoThicknessMm: 1.5,
			slabThicknessMm: 3.0,
			windowWidth: 3400,
			windowLevel: 850,
			invertColors: true,
			gamma: 1.45,
			isUnsharpActive: true,
			activeTab: "panoramic",
		};

		const saveRes = saveCbctViewerStateSidecar({
			organizationId: "org-alpha",
			geometry: geom,
			state: desired,
			nowMs: 1_700_000_000_000,
			storage,
		});
		assert.equal(saveRes.ok, true);
		assert.equal(
			saveRes.key,
			buildCbctViewerStateStorageKey("org-alpha", "1.2.840.10008.100"),
		);

		const loadRes = loadCbctViewerStateSidecar({
			organizationId: "org-alpha",
			currentGeometry: geom,
			nowMs: 1_700_000_001_000,
			storage,
		});
		assert.equal(loadRes.status, "loaded");
		assert.deepEqual(loadRes.state, desired);
	});

	it("never leaks state across different seriesUid, shapeIjk, matrix4x4, or organizationId", () => {
		const storage = createMemoryStorage();
		const baseGeom = makeGeometry("1.2.840.10008.200", [400, 400, 300], -40);
		saveCbctViewerStateSidecar({
			organizationId: "org-1",
			geometry: baseGeom,
			state: {
				panoProjectionMode: "mip",
				panoThicknessMm: 25,
				slabThicknessMm: 4,
				windowWidth: 1900,
				windowLevel: 400,
				invertColors: true,
				gamma: 1.8,
				isUnsharpActive: true,
				activeTab: "implant",
			},
			storage,
		});

		const otherSeries = loadCbctViewerStateSidecar({
			organizationId: "org-1",
			currentGeometry: makeGeometry("1.2.840.10008.201", [400, 400, 300], -40),
			storage,
		});
		assert.equal(otherSeries.status, "missing");
		assert.equal(otherSeries.state, null);

		const otherOrg = loadCbctViewerStateSidecar({
			organizationId: "org-2",
			currentGeometry: baseGeom,
			storage,
		});
		assert.equal(otherOrg.status, "missing");
		assert.equal(otherOrg.state, null);

		const otherShape = loadCbctViewerStateSidecar({
			organizationId: "org-1",
			currentGeometry: makeGeometry("1.2.840.10008.200", [400, 400, 301], -40),
			storage,
		});
		assert.equal(otherShape.status, "incompatible");
		assert.equal(otherShape.state, null);

		const shiftedMatrix = loadCbctViewerStateSidecar({
			organizationId: "org-1",
			currentGeometry: makeGeometry("1.2.840.10008.200", [400, 400, 300], -39.5),
			storage,
		});
		assert.equal(shiftedMatrix.status, "incompatible");
		assert.equal(shiftedMatrix.state, null);
	});

	it("enforces strict LRU cap of 30 studies and refreshes recency on read", () => {
		const storage = createMemoryStorage();
		const state: PersistedCbctViewerState = {
			panoProjectionMode: "ray_sum",
			panoThicknessMm: 12,
			slabThicknessMm: 1,
			windowWidth: 2600,
			windowLevel: 720,
			invertColors: false,
			gamma: 1.05,
			isUnsharpActive: false,
			activeTab: "diagnostic",
		};

		for (let i = 0; i < 30; i++) {
			saveCbctViewerStateSidecar({
				organizationId: "org-lru",
				geometry: makeGeometry(`series-${i}`),
				state,
				nowMs: 1_000 + i * 10,
				storage,
			});
		}
		assert.equal(listCbctViewerStateLru({ organizationId: "org-lru", storage }).length, CBCT_VIEWER_STATE_MAX_ENTRIES);

		// Touch oldest series-0 so it becomes MRU; series-1 becomes oldest and should be evicted next.
		const touched = loadCbctViewerStateSidecar({
			organizationId: "org-lru",
			currentGeometry: makeGeometry("series-0"),
			nowMs: 5_000,
			storage,
		});
		assert.equal(touched.status, "loaded");

		saveCbctViewerStateSidecar({
			organizationId: "org-lru",
			geometry: makeGeometry("series-30"),
			state,
			nowMs: 5_010,
			storage,
		});

		const lru = listCbctViewerStateLru({ organizationId: "org-lru", storage });
		assert.equal(lru.length, CBCT_VIEWER_STATE_MAX_ENTRIES);
		assert.equal(lru[0]?.seriesUid, "series-30");
		assert.equal(lru[1]?.seriesUid, "series-0");
		assert.equal(
			storage.getItem(buildCbctViewerStateStorageKey("org-lru", "series-1")),
			null,
			"Oldest untouched entry series-1 must be evicted",
		);
		assert.ok(storage.getItem(buildCbctViewerStateStorageKey("org-lru", "series-0")) !== null);

		// Save 4 more studies -> still capped at 30
		for (let i = 31; i <= 34; i++) {
			saveCbctViewerStateSidecar({
				organizationId: "org-lru",
				geometry: makeGeometry(`series-${i}`),
				state,
				nowMs: 6_000 + i,
				storage,
			});
		}
		assert.equal(listCbctViewerStateLru({ organizationId: "org-lru", storage }).length, 30);
	});

	it("handles corrupt JSON and invalid LRU index safely with clientLogger.warn", () => {
		const storage = createMemoryStorage();
		const geom = makeGeometry("series-corrupt");
		const key = buildCbctViewerStateStorageKey("org-err", geom.seriesUid);
		const lruKey = buildCbctViewerStateLruKey("org-err");

		storage.setItem(key, "{not-valid-json");
		storage.setItem(lruKey, "{broken-lru");
		clientLogger.clearLogs();

		const res = loadCbctViewerStateSidecar({
			organizationId: "org-err",
			currentGeometry: geom,
			storage,
		});
		assert.equal(res.status, "corrupt");
		assert.equal(res.state, null);
		assert.equal(storage.getItem(key), null, "Corrupt entry must be cleaned up");
		const logs = clientLogger.getLogs();
		assert.ok(logs.some((entry) => entry.level === "WARN" && entry.module === "cbctViewerStateStorage"));

		// Schema-invalid JSON payload
		storage.setItem(key, JSON.stringify({ format: "unknown", foo: 1 }));
		const schemaRes = loadCbctViewerStateSidecar({
			organizationId: "org-err",
			currentGeometry: geom,
			storage,
		});
		assert.equal(schemaRes.status, "corrupt");
		assert.equal(schemaRes.state, null);
		assert.equal(storage.getItem(key), null);
	});

	it("resolves series UID priority and sanitizes defaults properly", () => {
		assert.equal(
			resolveCbctSeriesUid({ studySeriesUid: "1.2.3", studyId: "study-a", volumeId: "vol-a" }),
			"1.2.3",
		);
		assert.equal(
			resolveCbctSeriesUid({ studySeriesUid: "  ", studyId: "study-a", volumeId: "vol-a" }),
			"study-a",
		);
		assert.equal(
			resolveCbctSeriesUid({ studySeriesUid: null, studyId: null, volumeId: "vol-a" }),
			"vol-a",
		);
		assert.equal(resolveCbctSeriesUid({}), null);

		const sanitized = sanitizePersistedCbctViewerState({
			panoProjectionMode: "unknown_mode",
			panoThicknessMm: 99,
			slabThicknessMm: -5,
			windowWidth: 10,
			windowLevel: 99999,
			invertColors: false,
			gamma: 9.0,
			isUnsharpActive: true,
			activeTab: "panoramic",
		});
		assert.equal(sanitized.panoProjectionMode, "film_opg");
		assert.equal(sanitized.panoThicknessMm, 30);
		assert.equal(sanitized.slabThicknessMm, 0);
		assert.equal(sanitized.windowWidth, 100);
		assert.equal(sanitized.windowLevel, 6000);
		assert.equal(sanitized.gamma, 2.4);

		// Non-finite thickness falls back to 6.5 mm; valid legacy 12.0 mm stays untouched
		assert.equal(
			sanitizePersistedCbctViewerState({ ...sanitized, panoThicknessMm: Number.NaN }).panoThicknessMm,
			6.5,
		);
		assert.equal(
			sanitizePersistedCbctViewerState({ ...sanitized, panoThicknessMm: 12.0 }).panoThicknessMm,
			12,
		);

		const defaults = buildDefaultCbctViewerState(CANONICAL_CBCT_SETTINGS);
		assert.equal(defaults.panoProjectionMode, "film_opg");
		assert.equal(defaults.panoThicknessMm, 6.5);
		assert.equal(defaults.activeTab, "diagnostic");
		assert.equal(mapStudioModeToMobileTab("implant"), "planner");
		assert.equal(mapStudioModeToMobileTab("panoramic"), "panoramic");
		assert.equal(mapStudioModeToMobileTab("diagnostic"), "axial");
		assert.equal(resolvePanoTroughPresetFromThickness(1), "1mm");
		assert.equal(resolvePanoTroughPresetFromThickness(6.5), "6.5mm");
		assert.equal(resolvePanoTroughPresetFromThickness(12), "12mm");
		assert.equal(resolvePanoTroughPresetFromThickness(25), "25mm");
		assert.equal(resolvePanoTroughPresetFromThickness(15), "variable");
	});

	it("keeps legacy saved ray_sum sidecar valid and maps it cleanly onto Обзор", () => {
		const storage = createMemoryStorage();
		const geom = makeGeometry("1.2.840.10008.legacy-ray-sum");
		const legacyState: PersistedCbctViewerState = {
			panoProjectionMode: "ray_sum",
			panoThicknessMm: 15,
			slabThicknessMm: 1.0,
			windowWidth: 2600,
			windowLevel: 720,
			invertColors: false,
			gamma: 1.12,
			isUnsharpActive: true,
			activeTab: "panoramic",
		};
		const saved = saveCbctViewerStateSidecar({
			organizationId: "org-legacy",
			geometry: geom,
			state: legacyState,
			storage,
		});
		assert.equal(saved.ok, true);

		const loaded = loadCbctViewerStateSidecar({
			organizationId: "org-legacy",
			currentGeometry: geom,
			storage,
		});
		assert.equal(loaded.status, "loaded");
		assert.equal(loaded.state?.panoProjectionMode, "ray_sum");
		assert.equal(loaded.state?.windowWidth, 2600);
		assert.equal(loaded.state?.windowLevel, 720);
		assert.equal(loaded.state?.gamma, 1.12);
		assert.equal(loaded.state?.panoThicknessMm, 15);
		assert.equal(loaded.state?.isUnsharpActive, true);
		assert.equal(normalizePanoProjectionUiMode(loaded.state?.panoProjectionMode), "film_opg");
		assert.equal(resolvePanoTroughPresetFromThickness(loaded.state?.panoThicknessMm ?? 12), "variable");

		const html = renderToStaticMarkup(
			React.createElement(
				PanoramicWorkspace,
				makePanoramicWorkspaceProps({
					panoProjectionMode: loaded.state?.panoProjectionMode,
					panoTroughPreset: resolvePanoTroughPresetFromThickness(loaded.state?.panoThicknessMm ?? 12),
					isUnsharpActive: loaded.state?.isUnsharpActive,
				}),
			),
		);
		assert.match(html, /aria-selected="true"[^>]*data-testid="cbct-pano-mode-ray-sum"/);
		assert.ok(html.includes("Обе дуги 9–20 мм"));
		assert.equal(resolveVariableTroughThicknessMm(6.5), 14.0);
		assert.equal(resolveVariableTroughThicknessMm(12), 14.0);
		assert.equal(resolveVariableTroughThicknessMm(1), 14.0);
		assert.equal(resolveVariableTroughThicknessMm(25), 14.0);
		assert.equal(resolveVariableTroughThicknessMm(undefined), 14.0);
		assert.equal(resolveVariableTroughThicknessMm(16.5), 16.5);
		assert.equal(resolvePanoTroughPresetFromThickness(resolveVariableTroughThicknessMm(6.5)), "variable");
		assert.equal(resolvePanoTroughPresetFromThickness(resolveVariableTroughThicknessMm(12)), "variable");
	});

	it("defaults PanoramicWorkspace to 6.5mm (Стандарт 6,5 мм) and keeps legacy 12mm sidecars selectable & honest", () => {
		const defaultHtml = renderToStaticMarkup(
			React.createElement(PanoramicWorkspace, makePanoramicWorkspaceProps()),
		);
		assert.ok(defaultHtml.includes("Стандарт 6,5 мм"));

		const noPresetSelectHtml = renderToStaticMarkup(
			React.createElement(
				PanoramicWorkspace,
				makePanoramicWorkspaceProps({ onSelectPanoTroughPreset: undefined, panoThicknessMm: undefined }),
			),
		);
		assert.ok(noPresetSelectHtml.includes("6,5 мм"));
		assert.equal(noPresetSelectHtml.includes("6.5 мм"), false);

		const legacyStorage = createMemoryStorage();
		const geom = makeGeometry("1.2.840.10008.legacy-12mm");
		saveCbctViewerStateSidecar({
			organizationId: "org-legacy",
			geometry: geom,
			state: {
				panoProjectionMode: "film_opg",
				panoThicknessMm: 12.0,
				enableVariableTrough: false,
				slabThicknessMm: 1.0,
				windowWidth: 2600,
				windowLevel: 720,
				invertColors: false,
				gamma: 1.05,
				isUnsharpActive: false,
				activeTab: "panoramic",
			},
			storage: legacyStorage,
		});
		const loaded = loadCbctViewerStateSidecar({
			organizationId: "org-legacy",
			currentGeometry: geom,
			storage: legacyStorage,
		});
		assert.equal(loaded.status, "loaded");
		assert.equal(loaded.state?.panoThicknessMm, 12.0);
		const legacyPreset = resolvePanoTroughPresetFromThickness(
			loaded.state?.panoThicknessMm ?? 6.5,
			loaded.state?.enableVariableTrough,
		);
		assert.equal(legacyPreset, "12mm");

		const legacyHtml = renderToStaticMarkup(
			React.createElement(
				PanoramicWorkspace,
				makePanoramicWorkspaceProps({
					panoThicknessMm: loaded.state?.panoThicknessMm,
					panoTroughPreset: legacyPreset,
				}),
			),
		);
		assert.ok(legacyHtml.includes("Слой 12 мм"));

		assert.deepEqual(
			PANO_TROUGH_PRESET_OPTIONS.map((o) => o.value),
			["1mm", "6.5mm", "12mm", "variable", "25mm"],
		);
		assert.ok(PANO_TROUGH_PRESET_OPTIONS.some((o) => o.value === "6.5mm" && o.label === "Стандарт 6,5 мм"));
		assert.ok(PANO_TROUGH_PRESET_OPTIONS.some((o) => o.value === "12mm" && o.label === "Слой 12 мм"));
		assert.equal(isPanoTroughPresetValue("6.5mm"), true);
		assert.equal(isPanoTroughPresetValue("12mm"), true);
		assert.equal(isPanoTroughPresetValue("bogus"), false);
	});
});
