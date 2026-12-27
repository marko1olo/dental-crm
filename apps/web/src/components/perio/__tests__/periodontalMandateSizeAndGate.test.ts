import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { calculatePerioIndices } from "@dental/shared";
import { PerioDetailedProbeSection } from "../PerioDetailedProbeSection.js";
import { PerioStudioModal } from "../PerioStudioModal.js";
import { computePsrSummary, normalizePerioDentition } from "../perioCatalogData.js";
import {
	hydratePerioDraftForPatient,
	persistPerioDraftLocally,
	savePerioSnapshotRequest,
} from "../usePerioStudioState.js";
import { resolvePerioDraftV2StorageKey } from "../perioStorageKeys.js";
import { clearInMemoryStorageCache, flushPendingStorageWrites } from "../../../lib/safeLocalStorage.js";

function installMockLocalStorage(): Map<string, string> {
	const store = new Map<string, string>();
	const mockStorage: Storage = {
		getItem: (k: string) => store.get(k) ?? null,
		setItem: (k: string, v: string) => { store.set(k, String(v)); },
		removeItem: (k: string) => { store.delete(k); },
		clear: () => { store.clear(); },
		key: (i: number) => Array.from(store.keys())[i] ?? null,
		get length() { return store.size; },
	};
	Reflect.set(globalThis, "localStorage", mockStorage);
	return store;
}

describe("Perio Studio Runtime State, Draft Bleed & Mobile HIG Gates", () => {
	let origFetch: typeof globalThis.fetch;
	let origLocalStorage: unknown;

	beforeEach(() => {
		origFetch = globalThis.fetch;
		origLocalStorage = Reflect.get(globalThis, "localStorage");
		clearInMemoryStorageCache();
	});

	afterEach(() => {
		globalThis.fetch = origFetch;
		if (origLocalStorage !== undefined) {
			Reflect.set(globalThis, "localStorage", origLocalStorage);
		} else {
			Reflect.deleteProperty(globalThis, "localStorage");
		}
	});

	it("1. Resets teeth & PSR immediately when switching patientId (Zero Draft State Bleed)", () => {
		const store = installMockLocalStorage();
		const patATeeth = normalizePerioDentition(null).map((t) =>
			t.toothNumber === 16 ? { ...t, distoBuccal: { ...t.distoBuccal, probingDepthMm: 7 } } : t,
		);
		const initialScreening = {
			S1: { code: 3 as const, asterisk: false },
			S2: { code: 0 as const, asterisk: false },
			S3: { code: 0 as const, asterisk: false },
			S4: { code: 0 as const, asterisk: false },
			S5: { code: 0 as const, asterisk: false },
			S6: { code: 0 as const, asterisk: false },
		};
		const patAKey = resolvePerioDraftV2StorageKey("pat-A");
		const patBKey = resolvePerioDraftV2StorageKey("pat-B");
		persistPerioDraftLocally("pat-A", patATeeth, initialScreening, "prophy_airflow_ultrasound");
		flushPendingStorageWrites();
		assert.ok(store.get(patAKey)?.includes('"probingDepthMm":7'));

		const hydratedB = hydratePerioDraftForPatient("pat-B", null);
		const patBTooth16Depth = hydratedB.teeth.find((t) => t.toothNumber === 16)?.distoBuccal.probingDepthMm;
		assert.notEqual(patBTooth16Depth, 7, "Tooth depth from pat-A must not bleed into pat-B");
		assert.equal(hydratedB.screeningMap.S1.code, 0, "PSR sextant from pat-A must not bleed into pat-B");
		assert.equal(store.get(patBKey), undefined, "Hydration for pat-B must never persist pat-A draft");

		const modalHtml = renderToString(
			React.createElement(PerioStudioModal, { key: "pat-B", isOpen: true, onClose: () => {}, patientId: "pat-B" }),
		);
		assert.ok(modalHtml.includes("Пародонтограмма") || modalHtml.includes("PSR"));
	});

	it("2. Preserves local draft and returns failure when server POST fails (500)", async () => {
		const store = installMockLocalStorage();
		globalThis.fetch = Object.assign(
			async (_url: RequestInfo | URL, init?: RequestInit) => {
				if (init?.method === "POST") {
					return new Response(JSON.stringify({ error: "ServerError" }), { status: 500 });
				}
				return new Response(JSON.stringify({ success: true, data: null }), { status: 200 });
			},
			{ preconnect: origFetch.preconnect },
		);

		const teeth = normalizePerioDentition(null).map((t) =>
			t.toothNumber === 16 ? { ...t, distoBuccal: { ...t.distoBuccal, probingDepthMm: 6 } } : t,
		);
		const screeningMap = {
			S1: { code: 3 as const, asterisk: false },
			S2: { code: 0 as const, asterisk: false },
			S3: { code: 0 as const, asterisk: false },
			S4: { code: 0 as const, asterisk: false },
			S5: { code: 0 as const, asterisk: false },
			S6: { code: 0 as const, asterisk: false },
		};
		const result = await savePerioSnapshotRequest({
			patientId: "pat-err",
			teeth,
			screeningMap,
			psrSummary: computePsrSummary(screeningMap),
			summary: calculatePerioIndices(teeth),
			selectedProtocolId: "prophy_airflow_ultrasound",
		});

		assert.equal(result.ok, false, "500 response must return ok: false so modal stays open");
		flushPendingStorageWrites();
		const preservedDraft = store.get(resolvePerioDraftV2StorageKey("pat-err")) ?? "";
		assert.ok(preservedDraft.includes('"probingDepthMm":6'), "Draft must remain in localStorage after failed save");
	});

	it("3. PerioDetailedProbeSection & PerioStudioModal render mobile-safe grids without x-overflow", () => {
		const dentition = normalizePerioDentition(null);
		const htmlSection = renderToString(
			React.createElement(PerioDetailedProbeSection, {
				isDetailedExpanded: true,
				onToggleDetailedExpanded: () => {},
				teeth: dentition,
				selectedToothNum: 16,
				selectedSiteKey: "distoBuccal",
				onSelectToothNum: () => {},
				onSelectSiteKey: () => {},
				onUpdateDepth: () => {},
				onUpdateGingivalMargin: () => {},
				onToggleBop: () => {},
				onTogglePlaque: () => {},
				onToggleSuppuration: () => {},
				onUpdateMobility: () => {},
				onUpdateFurcation: () => {},
			}),
		);
		assert.ok(htmlSection.includes("grid-cols-4"), "Mobile tooth strip must use 4-col grid without horizontal scroll");
		assert.ok(!htmlSection.includes("overflow-x-auto"), "Perio probe strip must not force horizontal overflow-x-auto");
		assert.ok(htmlSection.includes("min-h-[44px]"), "Touch targets must preserve >= 44px height");

		const modalHtml = renderToString(
			React.createElement(PerioStudioModal, { isOpen: true, onClose: () => {}, patientId: "pat-render-1" }),
		);
		assert.ok(modalHtml.includes("Пародонтограмма") || modalHtml.includes("PSR"));
	});
});
