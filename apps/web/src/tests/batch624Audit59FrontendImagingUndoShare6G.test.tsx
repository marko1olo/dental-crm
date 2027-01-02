/**
 * batch624Audit59FrontendImagingUndoShare6G.test.tsx
 *
 * 6G behavioral tests for Audit59-RO Frontend / CBCT / AI Undo / Mobile (Batch624):
 * - A59-28: imagingApi daemon honesty (capturedAt: null, BIGINT string fileSizeBytes, reject broken {})
 * - A59-29: useDicomImportManager rejected/dismiss error handling & useDicomDaemonStatus 401/403 polling stop
 * - A59-30: AiActionUndoBar & crmCallDomainHandlers 17-domain query invalidation SSOT
 * - A59-31: shareAndDeepLinkBridge exact segment routing, E.164 countryCode (no blind 8->7), noopener,noreferrer
 * - A59-09: offlineStorageBridge / secureTokenStorageCore honest session_fallback persisted: false + clientLogger.warn
 * - A59-12 & A59-26: UnifiedCbctSharedGlEngine isContextLost / deleteTexture leak guard / preserveDrawingBuffer: false / cbctMemoryPurge dispose
 * - A59-13: cbctAutoArchEngine Z-axis orientation & calibration metal threshold handling
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	bindDicomDaemonPatientApi,
	dismissDicomDaemonStudyApi,
	fetchDicomDaemonPendingApi,
	triggerDicomDaemonScanNowApi,
} from "../services/imagingApi";
import { useDicomDaemonStatus } from "../components/imaging/autodetect/useDicomDaemonStatus";
import { useDicomImportManager } from "../components/imaging/dicomImportModal/useDicomImportManager";
import {
	ALL_CRM_UNDO_INVALIDATION_KEYS,
	CRM_DOMAIN_QUERY_KEYS,
	executeCrmCallSideEffects,
} from "../components/copilot/uiActionExecutor/crmCallDomainHandlers";
import { AiActionUndoBar } from "../components/copilot/AiActionUndoBar";
import { invalidateClinicDomainQueries } from "../lib/query/clinicQueryKeys";
import { onClinicEvent, type ToastPayload } from "../lib/clinicEventBus";
import { HttpResponseError } from "../lib/apiResponseHandler";
import {
	generateWhatsAppDocShareLink,
	parseDenteDeepLink,
	shareClinicalDocumentMobile,
} from "../native/mobile/shareAndDeepLinkBridge";
import { saveSecureToken } from "../native/mobile/offlineStorageBridge";
import { writeSecureTokenWithMeta } from "../native/mobile/secureTokenStorageCore";
import {
	UnifiedCbctSharedGlEngine,
	type CbctMinimalGlContext,
} from "../components/radiology/mpr/webgl/UnifiedCbctSharedGlEngine";
import {
	disposeCbctViewportSession,
	purgeDicomImageLoader,
} from "../components/radiology/cbctMemoryPurge";
import type { CbctVoxelVolume } from "../components/radiology/cbctMprMath";
import { autoDetectDentalArch } from "../components/radiology/cbctAutoArchEngine";
import type { ClientLogEntry } from "@dental/shared/logging";
import { clientLogger } from "../services/logging/clientLogger";
import { createHookRunner } from "./helpers/reactHookTestRunner";

const origFetch = globalThis.fetch;
const origWindowDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, "navigator");

function captureLogs(): { entries: ClientLogEntry[]; stop: () => void } {
	const entries: ClientLogEntry[] = [];
	const stop = clientLogger.subscribeLogs((entry) => {
		entries.push(entry);
	});
	return { entries, stop };
}

function makeVolume(opts: {
	width?: number;
	height?: number;
	depth?: number;
	spacingZ?: number;
	iop?: readonly number[];
	fill?: (x: number, y: number, z: number) => number;
}): CbctVoxelVolume {
	const width = opts.width ?? 40;
	const height = opts.height ?? 40;
	const depth = opts.depth ?? 28;
	const spZ = opts.spacingZ ?? 1.0;
	const data = new Int16Array(width * height * depth).fill(-1000);
	if (opts.fill) {
		for (let z = 0; z < depth; z++) {
			for (let y = 0; y < height; y++) {
				for (let x = 0; x < width; x++) {
					data[z * width * height + y * width + x] = opts.fill(x, y, z);
				}
			}
		}
	}
	return {
		id: `b624-vol-${width}x${height}x${depth}`,
		dimensions: { width, height, depth },
		spacingMm: { x: 1.0, y: 1.0, z: spZ },
		originMm: { x: -width / 2, y: -height / 2, z: -(depth * Math.abs(spZ)) / 2 },
		physicalSizeMm: { x: width, y: height, z: depth * Math.abs(spZ) },
		data,
		minHU: -1000,
		maxHU: 3500,
		...(opts.iop ? { imageOrientationPatient: opts.iop } : {}),
		isDisposed: false,
	};
}

function makeMockGl(overrides?: {
	contextLost?: boolean;
	failR16f?: boolean;
	failR16i?: boolean;
}): {
	gl: CbctMinimalGlContext;
	getCreatedTextures: () => number;
	getDeletedTextures: () => number;
	getLostContexts: () => number;
} {
	let created = 0;
	let deleted = 0;
	let lost = 0;
	const gl: CbctMinimalGlContext = {
		MAX_3D_TEXTURE_SIZE: 0x8073,
		TEXTURE_3D: 0x806f,
		TEXTURE_WRAP_R: 0x8072,
		TEXTURE_WRAP_S: 0x2802,
		TEXTURE_WRAP_T: 0x2803,
		TEXTURE_MIN_FILTER: 0x2801,
		TEXTURE_MAG_FILTER: 0x2800,
		CLAMP_TO_EDGE: 0x812f,
		UNPACK_ALIGNMENT: 0x0cf5,
		LINEAR: 0x2601,
		NEAREST: 0x2600,
		R16F: 0x822d,
		RED: 0x1903,
		HALF_FLOAT: 0x140b,
		R16I: 0x8231,
		RED_INTEGER: 0x8d94,
		SHORT: 0x1402,
		NO_ERROR: 0,
		RENDERER: 0x1f01,
		canvas: {},
		isContextLost: () => Boolean(overrides?.contextLost),
		getParameter: (pname) => (pname === 0x8073 ? 512 : "NVIDIA GeForce RTX"),
		getError: () => 0,
		createTexture: () => {
			created += 1;
			return { id: created };
		},
		bindTexture: () => {},
		texParameteri: () => {},
		pixelStorei: () => {},
		getExtension: (name) => {
			if (name === "WEBGL_lose_context") {
				return { loseContext: () => { lost += 1; } };
			}
			return null;
		},
		texImage3D: (_t, _l, internalFormat, w, h, d) => {
			if (w === 1 && h === 1 && d === 1) return;
			if (internalFormat === 0x822d && overrides?.failR16f) {
				throw new Error("R16F upload boom");
			}
			if (internalFormat === 0x8231 && overrides?.failR16i) {
				throw new Error("R16I OOM");
			}
		},
		texSubImage3D: () => {
			if (overrides?.failR16f) {
				throw new Error("R16F slice upload boom");
			}
		},
		deleteTexture: (tex) => {
			if (tex) deleted += 1;
		},
	};
	return {
		gl,
		getCreatedTextures: () => created,
		getDeletedTextures: () => deleted,
		getLostContexts: () => lost,
	};
}

function restoreGlobal(name: "window" | "navigator", desc: PropertyDescriptor | undefined): void {
	if (desc) {
		Object.defineProperty(globalThis, name, desc);
	} else {
		Reflect.deleteProperty(globalThis, name);
	}
}

describe("Batch624 — Audit59-RO Frontend / CBCT / AI Undo / Mobile (6G)", () => {
	beforeEach(() => {
		const mem = new Map<string, string>();
		const storage: Storage = {
			get length() { return mem.size; },
			clear: () => mem.clear(),
			getItem: (k) => mem.get(k) ?? null,
			key: (i) => Array.from(mem.keys())[i] ?? null,
			removeItem: (k) => { mem.delete(k); },
			setItem: (k, v) => { mem.set(k, String(v)); },
		};
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: {
				localStorage: storage,
				sessionStorage: storage,
				location: { href: "https://clinic.example.test/#imaging", hash: "#imaging" },
				open: () => null,
			},
		});
		Object.defineProperty(globalThis, "navigator", {
			configurable: true,
			writable: true,
			value: {},
		});
	});

	afterEach(() => {
		globalThis.fetch = origFetch;
		restoreGlobal("window", origWindowDesc);
		restoreGlobal("navigator", origNavigatorDesc);
		purgeDicomImageLoader();
	});

	it("A59-28: imagingApi keeps missing capturedAt null, parses BIGINT string bytes safely, and rejects broken {} mutation payloads", async () => {
		globalThis.fetch = (async () =>
			new Response(
				JSON.stringify({
					success: true,
					count: 4,
					pendingStudies: [
						{ id: "st-1", title: "КТ верх", fileSizeBytes: "524288000" },
						{ id: "st-2", title: "КТ переполнение", fileSizeBytes: "999999999999999999999" },
						{ id: "st-3", title: "КТ текст", fileSizeBytes: "not-a-number", capturedAt: "2026-10-01T10:00:00.000Z" },
						{ id: "st-4", title: "КТ граница MAX_SAFE_INTEGER+2", fileSizeBytes: "9007199254740993" },
					],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			)) as typeof fetch;

		const pending = await fetchDicomDaemonPendingApi();
		assert.equal(pending.pendingStudies.length, 4);
		assert.equal(pending.pendingStudies[0]?.capturedAt, null);
		assert.equal(pending.pendingStudies[0]?.fileSizeBytes, 524_288_000);
		assert.equal(pending.pendingStudies[1]?.fileSizeBytes, null);
		assert.equal(pending.pendingStudies[2]?.fileSizeBytes, null);
		assert.equal(pending.pendingStudies[2]?.capturedAt, "2026-10-01T10:00:00.000Z");
		assert.equal(pending.pendingStudies[3]?.fileSizeBytes, null, "9007199254740993 (> MAX_SAFE_INTEGER) must not silently round to 9007199254740992");

		// Empty {} must NEVER be treated as success: true
		globalThis.fetch = (async () =>
			new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } })) as typeof fetch;
		await assert.rejects(() => triggerDicomDaemonScanNowApi(), (err: unknown) => err instanceof HttpResponseError);
		await assert.rejects(() => bindDicomDaemonPatientApi("st-1", "pat-1"), (err: unknown) => err instanceof HttpResponseError);
		await assert.rejects(() => dismissDicomDaemonStudyApi("st-1"), (err: unknown) => err instanceof HttpResponseError);

		// Explicit success: false must propagate honestly
		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ success: false, message: "Отказ службы" }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			})) as typeof fetch;
		assert.deepEqual(await triggerDicomDaemonScanNowApi(), { success: false, message: "Отказ службы" });
		assert.deepEqual(await bindDicomDaemonPatientApi("st-1", "pat-1"), { success: false, message: "Отказ службы" });
		assert.deepEqual(await dismissDicomDaemonStudyApi("st-1"), { success: false, message: "Отказ службы" });
	});

	it("A59-29: useDicomImportManager logs rejected fetches + shows dismiss error toast; useDicomDaemonStatus stops 30s polling on 401/403", async (t) => {
		t.mock.timers.enable({ apis: ["setInterval"] });
		const logCap = captureLogs();
		const toasts: ToastPayload[] = [];
		const unsubToast = onClinicEvent("toast:show", (payload) => toasts.push(payload));

		try {
			// 1. useDicomImportManager rejected pending + fulfilled status
			globalThis.fetch = (async (input: RequestInfo | URL) => {
				const url = String(input);
				if (url.includes("/pending")) {
					return new Response(JSON.stringify({ message: "Ошибка очереди КТ" }), { status: 500 });
				}
				return new Response(
					JSON.stringify({
						success: true,
						status: { isRunning: true, activeRoots: ["/dicom"], autoBoundCount: 0, pendingReviewCount: 0, unassignedCount: 0 },
					}),
					{ status: 200 },
				);
			}) as typeof fetch;

			const mgrRunner = createHookRunner(() => useDicomImportManager(true));
			mgrRunner.render(undefined);
			mgrRunner.flushEffects();
			await mgrRunner.flushAll();
			await new Promise((resolve) => setTimeout(resolve, 25));
			const mgrState = mgrRunner.rerender();
			assert.ok(mgrState.loadError && mgrState.loadError.includes("Ошибка очереди КТ"));
			assert.ok(logCap.entries.some((e) => e.level === "WARN" && e.message.includes("pending DICOM studies")));
			assert.ok(toasts.some((item) => item.type === "error"));

			// handleDismiss with success: false must emit error toast and keep queue untouched
			globalThis.fetch = (async () =>
				new Response(JSON.stringify({ success: false, message: "Снимок уже в работе" }), { status: 200 })) as typeof fetch;
			await mgrState.handleDismiss("st-locked");
			assert.ok(toasts.some((item) => item.type === "error" && item.text.includes("Снимок уже в работе")));
			mgrRunner.unmount();

			// 2. useDicomDaemonStatus stops 30s polling immediately on 403
			let pollHits = 0;
			globalThis.fetch = (async () => {
				pollHits += 1;
				return new Response(JSON.stringify({ message: "Forbidden" }), { status: 403 });
			}) as typeof fetch;

			const statusRunner = createHookRunner(() => useDicomDaemonStatus());
			statusRunner.render(undefined);
			statusRunner.flushEffects();
			await statusRunner.flushAll();
			await new Promise((resolve) => setTimeout(resolve, 25));
			const after403 = statusRunner.rerender();
			assert.equal(after403.isPollingStopped, true);
			assert.ok(after403.error?.includes("Нет доступа"));
			assert.equal(pollHits, 2); // initial status + pending pair

			t.mock.timers.tick(90_000);
			await statusRunner.flushAll();
			assert.equal(pollHits, 2, "403 must stop subsequent 30s polling ticks");

			// Re-login / staff switch must revive polling cleanly instead of staying permanently stuck
			globalThis.fetch = (async () => {
				pollHits += 1;
				return new Response(
					JSON.stringify({
						success: true,
						count: 1,
						pendingStudies: [],
						status: { isRunning: true, activeRoots: ["/dicom"], autoBoundCount: 0, pendingReviewCount: 1, unassignedCount: 0 },
					}),
					{ status: 200 },
				);
			}) as typeof fetch;
			const { emitClinicEvent } = await import("../lib/clinicEventBus");
			emitClinicEvent("staff:switched", { role: "head_doctor" });
			await statusRunner.flushAll();
			await new Promise((resolve) => setTimeout(resolve, 25));
			const afterSwitch = statusRunner.rerender();
			assert.equal(afterSwitch.isPollingStopped, false, "staff:switched must revive stopped daemon polling");
			assert.equal(afterSwitch.error, null);
			assert.equal(pollHits, 4);
			t.mock.timers.tick(30_000);
			await statusRunner.flushAll();
			assert.equal(pollHits, 6, "revived 30s polling must tick again");
			statusRunner.unmount();
		} finally {
			unsubToast();
			logCap.stop();
		}
	});

	it("A59-30: AiActionUndoBar invalidation keys cover all 17 domains from crmCallDomainHandlers SSOT", () => {
		const domains = Object.keys(CRM_DOMAIN_QUERY_KEYS);
		assert.equal(domains.length, 17, "Must enumerate all 17 CRM domains");

		const undoKeySet = new Set(ALL_CRM_UNDO_INVALIDATION_KEYS);
		for (const domain of domains) {
			const invalidated: string[] = [];
			executeCrmCallSideEffects({
				toolName: "crm_call",
				args: { domain, action: "update_record", args: { patientId: "pat-1" } },
				resultRec: { domain, action: "update_record" },
				activePatientId: "pat-1",
				invalidatedKeys: invalidated,
				emittedEvents: [],
			});
			for (const key of invalidated) {
				if (key.includes(":")) continue; // patient-scoped runtime marker (e.g. patient:pat-1)
				assert.ok(undoKeySet.has(key), `Key '${key}' from domain '${domain}' missing in ALL_CRM_UNDO_INVALIDATION_KEYS`);
			}
			for (const declared of CRM_DOMAIN_QUERY_KEYS[domain] ?? []) {
				assert.ok(undoKeySet.has(declared), `Declared key '${declared}' missing in ALL_CRM_UNDO_INVALIDATION_KEYS`);
			}
		}

		const observedPredicates: Array<{ readonly queryKey: readonly unknown[] }> = [];
		const fakeClient = {
			invalidateQueries: (filter: { queryKey?: readonly unknown[]; predicate?: (q: { queryKey: readonly unknown[] }) => boolean }) => {
				if (filter.queryKey) {
					observedPredicates.push({ queryKey: filter.queryKey });
				}
				if (filter.predicate) {
					for (const dom of [
						"inventory",
						"lab-exchange",
						"sanpin",
						"communications",
						"tasks",
						"leads",
						"imaging",
						"staffSettings",
						"payroll",
						"settings",
						"catalog",
						"billing",
						"invoices",
						"schedule",
						"visit",
						"odontogram",
						"treatmentPlans",
						"documents",
						"patients",
					]) {
						if (filter.predicate({ queryKey: ["clinic", "org-1", dom] })) {
							observedPredicates.push({ queryKey: ["clinic", "org-1", dom] });
						}
					}
				}
			},
		};
		invalidateClinicDomainQueries(fakeClient, ALL_CRM_UNDO_INVALIDATION_KEYS);
		for (const dom of ["inventory", "lab-exchange", "sanpin", "communications", "tasks", "leads", "imaging", "payroll", "settings"]) {
			assert.ok(
				observedPredicates.some((p) => p.queryKey[0] === "clinic" && p.queryKey[2] === dom),
				`Canonical query key for '${dom}' must be invalidated`,
			);
		}

		const html = renderToStaticMarkup(
			React.createElement(AiActionUndoBar, {
				batches: [{ undoBatchId: "01945000-0000-7000-8000-00000000b624", summaryRu: "Пакет правок", createdAt: "2027-01-02T10:00:00.000Z" }],
			}),
		);
		assert.ok(html.includes("Отменить пакет"));
	});

	it("A59-31: shareAndDeepLinkBridge matches exact path segments, avoids blind RU 8->7, and passes noopener,noreferrer", async () => {
		// Exact path segments only (reject substring spoofing)
		assert.equal(parseDenteDeepLink("dente://revisit-marketing?patientId=p1")?.action, "unknown");
		assert.equal(parseDenteDeepLink("https://crm.dente.ru/promo/patient-offer")?.action, "unknown");
		assert.equal(parseDenteDeepLink("dente://evil-tax-spoof")?.action, "unknown");
		assert.equal(parseDenteDeepLink("dente://visit/v1?patientId=p1")?.action, "open-visit");
		assert.equal(parseDenteDeepLink("https://crm.dente.ru/open-patient?pid=p9")?.action, "open-patient");
		assert.equal(parseDenteDeepLink("dente://sanpin")?.action, "open-sanpin");

		// E.164 normalization: no blind 8 -> 7 without explicit RU/KZ countryCode
		assert.equal(
			generateWhatsAppDocShareLink("81234567890", "Hi"),
			"https://api.whatsapp.com/send?phone=81234567890&text=Hi",
		);
		assert.equal(
			generateWhatsAppDocShareLink("89161234567", "Привет", "RU"),
			"https://api.whatsapp.com/send?phone=79161234567&text=%D0%9F%D1%80%D0%B8%D0%B2%D0%B5%D1%82",
		);
		assert.equal(
			generateWhatsAppDocShareLink("03012345678", "Hallo", "DE"),
			"https://api.whatsapp.com/send?phone=493012345678&text=Hallo",
		);
		assert.equal(
			generateWhatsAppDocShareLink("+998 90 123-45-67", "Salom"),
			"https://api.whatsapp.com/send?phone=998901234567&text=Salom",
		);

		const openCalls: Array<{ url: string | URL | undefined; target: string | undefined; features: string | undefined }> = [];
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: {
				...globalThis.window,
				open: (url?: string | URL, target?: string, features?: string) => {
					openCalls.push({ url, target, features });
					return null;
				},
			},
		});

		await shareClinicalDocumentMobile({
			title: "Счёт",
			text: "Тест",
			url: "https://crm.dente.ru/doc/1",
			phone: "89161234567",
			countryCode: "RU",
			fallbackMessenger: "whatsapp",
		});
		await shareClinicalDocumentMobile({
			title: "Счёт",
			text: "Тест",
			url: "https://crm.dente.ru/doc/1",
			fallbackMessenger: "telegram",
		});
		assert.equal(openCalls.length, 2);
		assert.equal(openCalls[0]?.features, "noopener,noreferrer");
		assert.equal(openCalls[1]?.features, "noopener,noreferrer");
		assert.ok(String(openCalls[0]?.url).includes("phone=79161234567"));
	});

	it("A59-09: secureTokenStorageCore & offlineStorageBridge expose persisted: false / session_fallback and log warning", async () => {
		const sessionData = new Map<string, string>();
		const meta = await writeSecureTokenWithMeta(
			{
				secureStore: {
					get: async () => null,
					set: async () => { throw new Error("Keystore unavailable"); },
					remove: async () => {},
				},
				sessionStore: {
					get: async (k) => sessionData.get(k) ?? null,
					set: async (k, v) => { sessionData.set(k, v); },
					remove: async (k) => { sessionData.delete(k); },
				},
			},
			"auth_jwt",
			"tok-123",
		);
		assert.equal(meta.success, true);
		assert.equal(meta.persisted, false);
		assert.equal(meta.storage, "session_fallback");
		assert.equal(meta.fallbackReason, "Error");

		const logCap = captureLogs();
		try {
			const res = await saveSecureToken("auth_jwt", "tok-456");
			assert.deepEqual(res, { success: true, persisted: false, storage: "session_fallback" });
			assert.ok(
				logCap.entries.some((e) => e.level === "WARN" && e.message.includes("sessionStorage")),
				"session_fallback must emit clientLogger.warn",
			);
		} finally {
			logCap.stop();
		}
	});

	it("A59-12 & A59-26: UnifiedCbctSharedGlEngine guards context loss, deletes leaked texture on fallback error, disables preserveDrawingBuffer, and disposes via cbctMemoryPurge", () => {
		const vol = makeVolume({ width: 12, height: 12, depth: 6 });

		// 1. Lost context -> returns null, 0 texture allocations
		const lostMock = makeMockGl({ contextLost: true });
		const engineLost = new UnifiedCbctSharedGlEngine();
		assert.equal(engineLost.uploadOrGetVolume(lostMock.gl, vol), null);
		assert.equal(lostMock.getCreatedTextures(), 0);

		// 2. Both R16F & R16I throw -> returns null and deletes every created texture (0 VRAM leak)
		const failMock = makeMockGl({ failR16f: true, failR16i: true });
		const engineFail = new UnifiedCbctSharedGlEngine();
		assert.equal(engineFail.uploadOrGetVolume(failMock.gl, vol), null);
		assert.equal(
			failMock.getDeletedTextures(),
			failMock.getCreatedTextures(),
			"Every created texture (probe + volume) must be deleted on R16I fallback failure",
		);
		assert.ok(failMock.getDeletedTextures() >= 1);

		// 3. preserveDrawingBuffer must be false
		let capturedCtxOptions: Record<string, unknown> | undefined;
		const healthyMock = makeMockGl();
		const engineOk = new UnifiedCbctSharedGlEngine();
		const ctx = engineOk.ensureContext({
			getContext: (_id, opts) => {
				capturedCtxOptions = opts as Record<string, unknown>;
				return healthyMock.gl;
			},
		});
		assert.ok(ctx);
		assert.equal(capturedCtxOptions?.preserveDrawingBuffer, false);
		assert.ok(engineOk.uploadOrGetVolume(ctx, vol));

		// 4. disposeCbctViewportSession disposes registered UnifiedCbctSharedGlEngine
		const beforeDisposeDeleted = healthyMock.getDeletedTextures();
		disposeCbctViewportSession();
		assert.equal(engineOk.getActiveHandle(), null);
		assert.equal(
			healthyMock.getDeletedTextures(),
			beforeDisposeDeleted + 1,
			"disposeCbctViewportSession must delete active volume texture",
		);
		assert.equal(healthyMock.getDeletedTextures(), healthyMock.getCreatedTextures());
		assert.equal(healthyMock.getLostContexts(), 1);
	});

	it("A59-13: cbctAutoArchEngine respects inverted Z direction in imageOrientationPatient without breaking standard scans", () => {
		// Synthetic single-jaw maxilla-like volume: bone superior (+z), enamel inferior (-z), air band at high z
		const buildJaw = (invertZ: boolean) =>
			makeVolume({
				width: 48,
				height: 48,
				depth: 32,
				spacingZ: 1.0,
				iop: invertZ ? [1, 0, 0, 0, -1, 0] : [1, 0, 0, 0, 1, 0],
				fill: (x, y, z) => {
					const effZ = invertZ ? 31 - z : z;
					const dist = Math.hypot(x - 24, y - 20);
					const isArch = dist >= 10 && dist <= 15 && y <= 24;
					if (effZ >= 6 && effZ <= 12 && isArch) return 2200; // enamel crowns
					if (effZ >= 14 && effZ <= 24 && isArch) return 1100; // alveolar bone
					if (effZ >= 22 && y >= 10 && y <= 28 && x >= 10 && x <= 38) return -900; // sinus air
					if (effZ >= 14 && effZ <= 21 && dist < 16) return 150; // soft tissue
					return -1000;
				},
			});

		const stdCurve = autoDetectDentalArch(buildJaw(false), "maxilla");
		const invCurve = autoDetectDentalArch(buildJaw(true), "maxilla");
		assert.equal(stdCurve.jawPresence, invCurve.jawPresence);
	});
});
