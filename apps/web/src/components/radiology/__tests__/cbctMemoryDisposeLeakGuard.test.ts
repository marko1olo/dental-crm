import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	createEmptyCbctVolume,
	disposeCbctVolume,
	type CbctVoxelVolume,
} from "../cbctMprMath";
import {
	disposeCbctViewportSession,
	purgeDicomImageLoader,
	registerCbctAbortController,
	trackCbctObjectUrl,
	getTrackedCbctResourceCounts,
} from "../cbctMemoryPurge";
import {
	cacheActiveCbctVolume,
	clearCachedActiveCbctVolume,
	getCachedActiveCbctVolume,
} from "../mpr/cbctStudioSyncChannel";
import {
	WebGl2PanoramicEngine,
	disposeGlobalWebGl2PanoramicEngine,
} from "../cbctPanoramicWebGlEngine";
import {
	reconstructPanoramicView,
	releasePanoramicScratchBuffers,
} from "../cbctPanoramicCpuEngine";
import {
	buildDentalArchCurve,
	DEFAULT_MANDIBULAR_ARCH_ANCHORS,
} from "../dentalCurveEngine";
import {
	getGlobalCbctNerveWorkerBridge,
	resetGlobalCbctNerveWorkerBridge,
} from "../cbctNerveWorkerBridge";
import { get16BitLut } from "../cbctLutMath";
import { getInt16ToHalfLut } from "../mpr/webgl/cbctR16fSupport";

interface TestWindowGlobals {
	__cbctActiveVolume?: CbctVoxelVolume | undefined;
	__cbctSharedVolume?: CbctVoxelVolume | undefined;
	__cbctDemoVolume?: CbctVoxelVolume | undefined;
}

function withMockWindow<T>(fn: (mockWin: TestWindowGlobals) => T): T {
	const hadWindow = "window" in globalThis;
	const prevWindow = (globalThis as { window?: unknown }).window;
	const mockWin: TestWindowGlobals = {};
	Reflect.set(globalThis, "window", mockWin);
	try {
		return fn(mockWin);
	} finally {
		if (hadWindow) {
			Reflect.set(globalThis, "window", prevWindow);
		} else {
			Reflect.deleteProperty(globalThis, "window");
		}
	}
}

function createFakeGl2ForPanoramic() {
	let deletedTextures = 0;
	let deletedPrograms = 0;
	let deletedVaos = 0;
	let loseContextCalls = 0;
	const canvas = { width: 256, height: 128 };
	const gl = {
		VERTEX_SHADER: 0x8b31,
		FRAGMENT_SHADER: 0x8b30,
		COMPILE_STATUS: 0x8b81,
		LINK_STATUS: 0x8b82,
		TEXTURE_3D: 0x806f,
		TEXTURE_2D: 0x0de1,
		TEXTURE_WRAP_R: 0x8072,
		TEXTURE_WRAP_S: 0x2802,
		TEXTURE_WRAP_T: 0x2803,
		TEXTURE_MIN_FILTER: 0x2801,
		TEXTURE_MAG_FILTER: 0x2800,
		CLAMP_TO_EDGE: 0x812f,
		NEAREST: 0x2600,
		LINEAR: 0x2601,
		UNPACK_ALIGNMENT: 0x0cf5,
		UNPACK_ROW_LENGTH: 0x0cf2,
		UNPACK_IMAGE_HEIGHT: 0x806e,
		UNPACK_SKIP_PIXELS: 0x0cf4,
		UNPACK_SKIP_ROWS: 0x0cf3,
		UNPACK_SKIP_IMAGES: 0x806d,
		MAX_3D_TEXTURE_SIZE: 0x8073,
		RGBA32F: 0x8814,
		RGBA: 0x1908,
		FLOAT: 0x1406,
		UNSIGNED_BYTE: 0x1401,
		TEXTURE0: 0x84c0,
		TEXTURE1: 0x84c1,
		TRIANGLE_STRIP: 0x0005,
		R16I: 0x8235,
		RED_INTEGER: 0x8d94,
		SHORT: 0x1402,
		canvas,
		createShader: () => ({}),
		shaderSource: () => {},
		compileShader: () => {},
		getShaderParameter: () => true,
		deleteShader: () => {},
		createProgram: () => ({}),
		attachShader: () => {},
		linkProgram: () => {},
		getProgramParameter: () => true,
		deleteProgram: () => { deletedPrograms += 1; },
		createVertexArray: () => ({}),
		bindVertexArray: () => {},
		deleteVertexArray: () => { deletedVaos += 1; },
		getUniformLocation: () => ({}),
		createTexture: () => ({}),
		bindTexture: () => {},
		texParameteri: () => {},
		pixelStorei: () => {},
		texImage3D: () => {},
		texImage2D: () => {},
		texSubImage2D: () => {},
		deleteTexture: () => { deletedTextures += 1; },
		getParameter: (pname: number) => (pname === 0x8073 ? 512 : 0),
		viewport: () => {},
		useProgram: () => {},
		activeTexture: () => {},
		uniform1i: () => {},
		uniform1f: () => {},
		uniform2f: () => {},
		uniform3f: () => {},
		uniform4f: () => {},
		drawArrays: () => {},
		readPixels: (_x: number, _y: number, _w: number, _h: number, _f: number, _t: number, out: Uint8Array) => {
			out.fill(42);
		},
		isContextLost: () => false,
		getExtension: (name: string) =>
			name === "WEBGL_lose_context"
				? { loseContext: () => { loseContextCalls += 1; } }
				: null,
	};
	return {
		gl,
		canvas,
		getStats: () => ({ deletedTextures, deletedPrograms, deletedVaos, loseContextCalls }),
	};
}

describe("CBCT Memory Disposal & Leak Guards (round_111)", () => {
	it("1. disposeCbctVolume nulls primary data and any runtime-attached derived LOD/preview buffers idempotently", () => {
		const vol = createEmptyCbctVolume(16, 16, 8, 0.5, -1000);
		const derivedHalf = { data: new Int16Array(64) };
		const derivedQuarter = { data: new Int16Array(16) };
		const derivedPreview = new Int16Array(128);
		const derivedPyramidal = { data: new Int16Array(32) };
		Reflect.set(vol, "halfRes", derivedHalf);
		Reflect.set(vol, "quarterRes", derivedQuarter);
		Reflect.set(vol, "preview", derivedPreview);
		Reflect.set(vol, "pyramidal", derivedPyramidal);

		assert.ok(vol.data instanceof Int16Array && vol.data.byteLength > 0);
		disposeCbctVolume(vol);

		assert.equal(vol.data, null);
		assert.equal(vol.isDisposed, true);
		assert.equal(derivedHalf.data, null);
		assert.equal(derivedQuarter.data, null);
		assert.equal(derivedPyramidal.data, null);
		assert.equal(Reflect.get(vol, "halfRes"), null);
		assert.equal(Reflect.get(vol, "quarterRes"), null);
		assert.equal(Reflect.get(vol, "preview"), null);
		assert.equal(Reflect.get(vol, "pyramidal"), null);

		// Idempotent on repeated / null calls
		assert.doesNotThrow(() => disposeCbctVolume(vol));
		assert.doesNotThrow(() => disposeCbctVolume(null));
		assert.doesNotThrow(() => disposeCbctVolume(undefined));
	});

	it("2. disposeCbctViewportSession clears __cbctDemoVolume, __cbctActiveVolume, __cbctSharedVolume & inMemorySharedVolume even for shallow copies", () => {
		withMockWindow((win) => {
			const originalVol = createEmptyCbctVolume(16, 16, 8, 0.5, -1000);
			const shallowCopy: CbctVoxelVolume = { ...originalVol, progressiveRevision: 2 };

			win.__cbctDemoVolume = originalVol;
			win.__cbctActiveVolume = originalVol;
			cacheActiveCbctVolume(originalVol);
			assert.equal(getCachedActiveCbctVolume(), originalVol);

			const ctrl = new AbortController();
			registerCbctAbortController(ctrl);
			trackCbctObjectUrl("blob:http://127.0.0.1:5173/leak-guard-test");

			const report1 = disposeCbctViewportSession({ volume: shallowCopy });
			assert.equal(report1.volumeDisposed, true);
			assert.equal(report1.abortedRequests, 1);
			assert.equal(report1.revokedObjectUrls, 1);
			assert.equal(ctrl.signal.aborted, true);
			assert.deepEqual(getTrackedCbctResourceCounts(), { objectUrls: 0, abortControllers: 0 });

			assert.equal(shallowCopy.data, null);
			assert.equal(shallowCopy.isDisposed, true);
			assert.equal(originalVol.data, null);
			assert.equal(originalVol.isDisposed, true);
			assert.equal(win.__cbctDemoVolume, undefined);
			assert.equal(win.__cbctActiveVolume, undefined);
			assert.equal(win.__cbctSharedVolume, undefined);
			assert.equal(getCachedActiveCbctVolume(), null);

			// Second call must be safely idempotent
			const report2 = disposeCbctViewportSession({ volume: shallowCopy });
			assert.equal(report2.volumeDisposed, false);
		});
	});

	it("3. disposeCbctViewportSession with preserveVolume:true keeps preserved volume & shared globals intact", () => {
		withMockWindow((win) => {
			const vol = createEmptyCbctVolume(12, 12, 6, 0.5, -1000);
			win.__cbctDemoVolume = vol;
			win.__cbctActiveVolume = vol;
			cacheActiveCbctVolume(vol);

			const report = disposeCbctViewportSession({ volume: vol, preserveVolume: true });
			assert.equal(report.volumeDisposed, false);
			assert.equal(vol.isDisposed, false);
			assert.ok(vol.data instanceof Int16Array && vol.data.byteLength > 0);
			assert.equal(win.__cbctDemoVolume, vol);
			assert.equal(getCachedActiveCbctVolume(), vol);

			// Cleanup after test
			clearCachedActiveCbctVolume();
			disposeCbctViewportSession({ volume: vol });
			assert.equal(vol.isDisposed, true);
			assert.equal(win.__cbctDemoVolume, undefined);
		});
	});

	it("4. getCachedActiveCbctVolume never resurrects a disposed volume", () => {
		withMockWindow((win) => {
			const vol = createEmptyCbctVolume(8, 8, 4, 0.5, -1000);
			cacheActiveCbctVolume(vol);
			disposeCbctVolume(vol);
			assert.equal(getCachedActiveCbctVolume(), null);

			win.__cbctSharedVolume = vol;
			assert.equal(getCachedActiveCbctVolume(), null);
			clearCachedActiveCbctVolume();
		});
	});

	it("5. WebGl2PanoramicEngine.dispose releases volumeDataRef, 3D texture, spline buffer, canvas & GL context", () => {
		const { gl, canvas, getStats } = createFakeGl2ForPanoramic();
		const engine: WebGl2PanoramicEngine = Reflect.construct(WebGl2PanoramicEngine, [gl]);
		const vol = createEmptyCbctVolume(32, 32, 16, 0.5, 400);
		const arch = buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible");

		const res = engine.reconstruct(vol, arch, { widthPx: 32, heightPx: 16 });
		assert.ok(res !== null);
		assert.ok(Reflect.get(engine, "volumeDataRef") === vol.data);
		assert.ok(Reflect.get(engine, "volumeTexture") !== null);
		assert.ok(Reflect.get(engine, "splineBuffer") !== null);

		engine.dispose();
		assert.equal(Reflect.get(engine, "volumeDataRef"), null);
		assert.equal(Reflect.get(engine, "volumeTexture"), null);
		assert.equal(Reflect.get(engine, "splineTexture"), null);
		assert.equal(Reflect.get(engine, "splineBuffer"), null);
		assert.equal(Reflect.get(engine, "program"), null);
		assert.equal(Reflect.get(engine, "vao"), null);
		assert.equal(canvas.width, 0);
		assert.equal(canvas.height, 0);

		const stats = getStats();
		assert.equal(stats.deletedTextures, 2); // volumeTexture + splineTexture
		assert.equal(stats.deletedPrograms, 1);
		assert.equal(stats.deletedVaos, 1);
		assert.equal(stats.loseContextCalls, 1);

		// Safe idempotency
		assert.doesNotThrow(() => engine.dispose());
		assert.equal(disposeGlobalWebGl2PanoramicEngine(), false);
	});

	it("6. purgeDicomImageLoader clears panoramic CPU scratch buffers, LUT caches, and keeps output bit-identical", () => {
		const vol = createEmptyCbctVolume(24, 24, 16, 0.5, 350);
		const arch = buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible");

		const lutBefore = get16BitLut(2600, 720, false, 1.0);
		const halfLutBefore = getInt16ToHalfLut();
		const panoBefore = reconstructPanoramicView(vol, arch, { widthPx: 24, heightPx: 12 });

		// Explicitly ensure purge + release do not corrupt state
		const purgeReport = purgeDicomImageLoader();
		assert.ok(purgeReport.purgeSequence >= 1);
		releasePanoramicScratchBuffers();

		// New LUT instances should be allocated after purge (proving caches were actually cleared)
		const lutAfter = get16BitLut(2600, 720, false, 1.0);
		const halfLutAfter = getInt16ToHalfLut();
		assert.notEqual(lutAfter, lutBefore);
		assert.notEqual(halfLutAfter, halfLutBefore);

		const panoAfter = reconstructPanoramicView(vol, arch, { widthPx: 24, heightPx: 12 });
		assert.deepEqual(panoAfter.pixelData, panoBefore.pixelData);
	});

	it("7. disposeCbctViewportSession terminates the shared nerve worker bridge", () => {
		const bridge1 = getGlobalCbctNerveWorkerBridge();
		assert.ok(bridge1);
		disposeCbctViewportSession();
		const bridge2 = getGlobalCbctNerveWorkerBridge();
		assert.notEqual(bridge2, bridge1);
		resetGlobalCbctNerveWorkerBridge();
	});
});
