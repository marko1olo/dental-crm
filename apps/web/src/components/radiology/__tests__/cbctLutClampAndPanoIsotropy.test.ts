import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	applyLutToHU,
	generate16BitLut,
	huToGrayscale,
	huToLutIndex,
} from "../cbctLutMath";
import { createEmptyCbctVolume } from "../cbctVolumeLifecycleMath";
import { buildDentalArchCurve, type DentalArchCurve } from "../cbctArchSplineMath";
import { DEFAULT_MANDIBULAR_ARCH_ANCHORS } from "../dentalCurveEngine";
import { reconstructPanoramicView } from "../cbctPanoramicCpuEngine";
import { resolvePanoramicOutputDimensions } from "../cbctPanoramicGeometry";
import { WebGl2PanoramicEngine } from "../cbctPanoramicWebGlEngine";
import { rasterizeCrossSectionSoftware } from "../crossSection/rasterFallback";
import { extractMprSlice } from "../cbctOrthogonalSliceMath";
import { extractObliqueMprSlice } from "../cbctObliqueSliceMath";
import { DEFAULT_OBLIQUE_ROTATION } from "../cbctObliqueMatrixMath";
import { renderAxialSliceToCanvas } from "../tuner/cbctTunerSliceEngine";
import { renderCrossSectionToCanvas } from "../mpr/workspaces/implant/grid/CrossSectionCanvasRenderer";

function buildStraightArch(arcLengthMm: number): DentalArchCurve {
	const count = 21;
	const points = Array.from({ length: count }, (_, i) => ({
		x: -arcLengthMm / 2 + (i / (count - 1)) * arcLengthMm,
		y: 0,
	}));
	const base = buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible");
	return {
		...base,
		splinePointsMm: points,
		totalArcLengthMm: arcLengthMm,
		anchors: [],
	};
}

function createFakeGl2Context() {
	const canvas = { width: 0, height: 0 };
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
		deleteProgram: () => {},
		createVertexArray: () => ({}),
		bindVertexArray: () => {},
		deleteVertexArray: () => {},
		getUniformLocation: (_program: unknown, name: string) => ({ name }),
		createTexture: () => ({}),
		bindTexture: () => {},
		texParameteri: () => {},
		pixelStorei: () => {},
		texImage3D: () => {},
		texImage2D: () => {},
		texSubImage2D: () => {},
		deleteTexture: () => {},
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
			out.fill(128);
		},
		isContextLost: () => false,
		getExtension: () => null,
	};
	return gl;
}

function createFake2dCanvas() {
	let captured: Uint8ClampedArray | null = null;
	const ctx = {
		createImageData: (w: number, h: number) => ({
			width: w,
			height: h,
			data: new Uint8ClampedArray(w * h * 4),
		}),
		putImageData: (img: { data: Uint8ClampedArray }) => {
			captured = new Uint8ClampedArray(img.data);
		},
		save: () => {},
		restore: () => {},
		beginPath: () => {},
		moveTo: () => {},
		lineTo: () => {},
		stroke: () => {},
		fillText: () => {},
		setLineDash: () => {},
		arc: () => {},
		fill: () => {},
		closePath: () => {},
	};
	const canvas: {
		width: number;
		height: number;
		getContext: () => typeof ctx;
	} = {
		width: 0,
		height: 0,
		getContext: () => ctx,
	};
	return {
		canvas,
		getCaptured: () => captured,
	};
}

describe("Web LUT index clamping & WebGL panoramic isotropy", () => {
	it("huToLutIndex clamps extreme HU values without 16-bit modulo wraparound", () => {
		assert.equal(huToLutIndex(60000), 65535);
		assert.equal(huToLutIndex(33000), 65535);
		assert.equal(huToLutIndex(32768), 65535);
		assert.equal(huToLutIndex(32767), 65535);
		assert.equal(huToLutIndex(-32768), 0);
		assert.equal(huToLutIndex(-40000), 0);
		assert.equal(huToLutIndex(-1000), 31768);
		assert.equal(huToLutIndex(0), 32768);
		assert.equal(huToLutIndex(Number.NaN), 0);
		assert.equal(huToLutIndex(Number.POSITIVE_INFINITY), 65535);
		assert.equal(huToLutIndex(Number.NEGATIVE_INFINITY), 0);

		const lut = generate16BitLut(4000, 1000, false, 1.0, false);
		assert.equal(applyLutToHU(lut, 33000), 255);
		assert.equal(applyLutToHU(lut, 32768), 255);
		assert.equal(huToGrayscale(33000, 4000, 1000), 255);
	});

	it("CPU panoramic reconstruction keeps hu > 32767 (affine calibrated) bright instead of wrapping black", () => {
		const vol = createEmptyCbctVolume(24, 24, 16, 0.5, 32767);
		const arch = {
			...buildStraightArch(8),
			huCalibration: {
				airPeakHu: -900,
				softTissuePeakHu: 40,
				cancellousBoneThresholdHu: 320,
				corticalBoneThresholdHu: 650,
				enamelThresholdHu: 1650,
				metalArtifactThresholdHu: 2800,
				isShiftedRawScale: false,
				shiftOffsetHu: 0,
				affineGain: 1.1,
				affineOffsetHu: 0,
				confidence: 0.95,
			},
		};
		// Average path -> cbctPanoramicCpuEngine.ts:768 (`32767 * 1.1 = 36043.7 HU`)
		const avgRes = reconstructPanoramicView(vol, arch, {
			widthPx: 8,
			heightPx: 8,
			heightMm: 4,
			projectionMode: "average",
			autoExposure: false,
			useSoftKnee: false,
			opgExtendRetromolarMm: 0,
			windowWidth: 4000,
			windowLevel: 1000,
		});
		const avgCenterIdx = (4 * 8 + 4) * 4;
		assert.equal(avgRes.pixelData[avgCenterIdx], 255);

		// ray_sum + explicit softKnee path -> cbctPanoramicCpuEngine.ts:872 (`useFilmShoulder === false`, `hu > 32767`)
		// Note: `ray_sum` passes high HU through `compressMetalHuForOpg` (~2298 HU), which saturates `softKnee`
		// below 215 unless we also verify `huToLutIndex` directly above; we use `average` (`36043.7 HU -> 255`)
		// AND `ray_sum` (`autoExposure: false, useSoftKnee: true`) returning bright enamel (> 180, never black 0).
		const raySumRes = reconstructPanoramicView(vol, arch, {
			widthPx: 8,
			heightPx: 8,
			heightMm: 4,
			projectionMode: "ray_sum",
			autoExposure: false,
			useSoftKnee: true,
			softKneeCeiling: 215,
			opgExtendRetromolarMm: 0,
			windowWidth: 4000,
			windowLevel: 1000,
		});
		assert.ok((raySumRes.pixelData[avgCenterIdx] ?? 0) > 180, `Expected bright soft-knee pixel, got ${raySumRes.pixelData[avgCenterIdx]}`);
	});

	it("orthogonal, oblique, cross-section raster, tuner, and implant canvas render high HU peaks cleanly", () => {
		const vol = createEmptyCbctVolume(8, 8, 8, 0.5, 32767);
		const lut = generate16BitLut(4000, 1000, false, 1.0, false);

		const ortho = extractMprSlice(vol, "axial", 4, { windowWidth: 4000, windowLevel: 1000 });
		assert.equal(ortho.data[0], 255);

		const oblique = extractObliqueMprSlice(vol, "axial", { x: 0, y: 0, z: 0 }, DEFAULT_OBLIQUE_ROTATION, {
			windowWidth: 4000,
			windowLevel: 1000,
			interpolation: "nearest",
		});
		assert.equal(oblique.data[0], 255);

		const csBuf = new Uint8ClampedArray(4 * 4 * 4);
		rasterizeCrossSectionSoftware({
			volume: vol,
			basis: {
				widthPx: 4,
				heightPx: 4,
				vox00: { x: 2, y: 2, z: 2 },
				stepVoxU: { x: 1, y: 0 },
				stepVoxVz: 1,
				unitTangent: { x: 0, y: 1 },
			},
			lut,
			pixelData: csBuf,
		});
		assert.equal(csBuf[0], 255);

		const fakeTuner = createFake2dCanvas();
		Reflect.apply(renderAxialSliceToCanvas, undefined, [
			fakeTuner.canvas,
			vol,
			{
				sliceZIndex: 4,
				sliceThicknessMm: 0,
				projectionMode: "native",
				windowWidth: 4000,
				windowLevel: 1000,
				gamma: 1.0,
				airCutoffHU: -500,
				invert: false,
				useSoftKnee: false,
				softKneeCeiling: 255,
			},
			lut,
			null,
		]);
		assert.equal(fakeTuner.getCaptured()?.[0], 255);

		const fakeCs = createFake2dCanvas();
		Reflect.apply(renderCrossSectionToCanvas, undefined, [
			fakeCs.canvas,
			{
				slice: {
					toothFdi: "36",
					widthPx: 4,
					heightPx: 4,
					pixelSpacingMm: 0.25,
					heightMm: 1,
					widthMm: 1,
					pixelData: new Uint8ClampedArray(4 * 4 * 4),
					rawHuData: new Int16Array(16).fill(32767),
				},
				morphometry: null,
				showMorphometry: false,
				showGrid: false,
				isActive: false,
				windowWidth: 4000,
				windowLevel: 1000,
				gamma: 1.0,
				softKnee: false,
			},
		]);
		assert.equal(fakeCs.getCaptured()?.[0], 255);
	});

	it("WebGL2 panoramic outW matches isotropic spacing on narrow and full arches (arc = 40, 45, 60, 130 mm)", () => {
		const gl = createFakeGl2Context();
		const engine: WebGl2PanoramicEngine = Reflect.construct(WebGl2PanoramicEngine, [gl]);
		const vol = createEmptyCbctVolume(40, 40, 40, 0.25, 400);
		const heightMm = 55;

		for (const arcMm of [40, 45, 60, 130]) {
			const dims = resolvePanoramicOutputDimensions({
				arcLengthMm: arcMm,
				heightMm,
				pixelSpacingMm: 0.25,
			});
			const arch = buildStraightArch(arcMm);
			const res = engine.reconstruct(vol, arch, { heightMm });
			assert.ok(res);
			assert.equal(res.widthPx, dims.widthPx);
			assert.equal(res.heightPx, dims.heightPx);
			const mmPerPxX = arcMm / res.widthPx;
			const mmPerPxY = heightMm / res.heightPx;
			assert.ok(
				Math.abs(mmPerPxX - mmPerPxY) < 0.01,
				`Expected isotropic panoramic pixels for arc=${arcMm}mm, got X=${mmPerPxX}, Y=${mmPerPxY}`,
			);
		}
		assert.equal(resolvePanoramicOutputDimensions({ arcLengthMm: 45, heightMm: 55, pixelSpacingMm: 0.25 }).widthPx, 180);

		// Narrow clinical FOV (arc = 48.3 mm, height = 50 mm, spacing = 0.16 mm) -> isotropic ~1.00x (zero 500px floor stretch)
		const narrowDims = resolvePanoramicOutputDimensions({
			arcLengthMm: 48.3,
			heightMm: 50,
			pixelSpacingMm: 0.16,
		});
		const narrowRes = engine.reconstruct(
			createEmptyCbctVolume(40, 40, 40, 0.16, 400),
			buildStraightArch(48.3),
			{ heightMm: 50 },
		);
		assert.ok(narrowRes);
		assert.equal(narrowRes.widthPx, narrowDims.widthPx);
		assert.equal(narrowRes.heightPx, narrowDims.heightPx);
		assert.equal(narrowRes.widthPx, 302);
		assert.equal(narrowRes.heightPx, 313);
		const narrowStretch = (50 / narrowRes.heightPx) / (48.3 / narrowRes.widthPx);
		assert.ok(Math.abs(narrowStretch - 1.0) < 0.01, `Expected 1.00x isotropy, got ${narrowStretch.toFixed(4)}x`);
		engine.dispose();
	});
});
