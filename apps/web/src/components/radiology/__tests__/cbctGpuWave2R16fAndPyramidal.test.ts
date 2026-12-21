/**
 * DENTE CRM — CBCT Wave 2 GPU/WebGL2 Suite:
 * 1. IEEE-754 float32 <-> float16 accuracy & slice-wise conversion scratch reuse.
 * 2. R16F + LINEAR completeness probe, SwiftShader/software rejection & R16I fallback.
 * 3. Pyramidal 2x2x2 octave downsampling parity (step=4 == 2x step=2).
 * 4. Zero per-frame getUniformLocation & zero Float32Array allocations in 3D raymarcher.
 * 5. Zero-copy GPU flip-Y readPixels in glRenderPipelines.
 * 6. R16F sampler3D single-texture lookup vs R16I isampler3D fallback across all 4 shaders.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { downsampleVolumeBoxFilter } from "@dental/shared";
import type { CbctVoxelVolume } from "../cbctMprMath";
import {
	convertInt16SliceToHalfFloat,
	detectR16fLinearSupport,
	downsampleVolumePyramidal,
	float16BitsToFloat32,
	float32ToFloat16Bits,
	getInt16ToHalfLut,
	invalidateR16fProbeCache,
	isSoftwareWebGlRenderer,
	uploadInt16VolumeAsR16fSlicewise,
} from "../mpr/webgl/cbctR16fSupport";
import {
	CBCT_MPR_FRAGMENT_SHADER,
	CBCT_MPR_FRAGMENT_SHADER_R16F,
	CBCT_MPR_VERTEX_SHADER,
	CBCT_PANORAMIC_CURVED_FRAGMENT_SHADER,
	CBCT_PANORAMIC_CURVED_FRAGMENT_SHADER_R16F,
} from "../mpr/webgl/cbctMprShaders";
import {
	CBCT_CROSS_SECTION_FRAGMENT_SHADER,
	CBCT_CROSS_SECTION_FRAGMENT_SHADER_R16F,
	CBCT_CROSS_SECTION_VERTEX_SHADER,
} from "../mpr/webgl/cbctCrossSectionShaders";
import {
	CBCT_VOLUME_3D_FRAGMENT_SHADER,
	CBCT_VOLUME_3D_FRAGMENT_SHADER_R16F,
	disposeWebGl2VolumeRaymarching,
	initWebGl2VolumeRaymarching,
	renderWebGl2VolumeRaymarching,
} from "../mpr/cbctVolume3DShaders";
import { DEFAULT_VOLUME_3D_CLIPPING_BOX } from "../mpr/cbctVolume3DMath";
import {
	uploadVolumeTo3DTexture,
	type GlSliceCoordinates,
	type GlUniformLocations,
} from "../mpr/webgl/CbctVolumeGlContext";
import {
	createCrossSectionShaderProgram,
	createMprShaderProgram,
	disposeGlProgram,
} from "../mpr/webgl/volumeGlContext/glShaderPrograms";
import { dispatchSliceDrawPipeline } from "../mpr/webgl/volumeGlContext/glRenderPipelines";
import { GlVolumeUploadState } from "../mpr/webgl/volumeGlContext/glVolumeUploadState";
import { UnifiedCbctSharedGlEngine } from "../mpr/webgl/UnifiedCbctSharedGlEngine";

function createTestVolume(width = 16, height = 16, depth = 8): CbctVoxelVolume {
	const data = new Int16Array(width * height * depth);
	for (let z = 0; z < depth; z++) {
		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				data[z * width * height + y * width + x] = -1000 + ((x * 73 + y * 137 + z * 251) % 4096);
			}
		}
	}
	return {
		id: `wave2-vol-${width}x${height}x${depth}`,
		dimensions: { width, height, depth },
		spacingMm: { x: 0.25, y: 0.25, z: 0.25 },
		originMm: { x: -2, y: -2, z: -1 },
		physicalSizeMm: { x: width * 0.25, y: height * 0.25, z: depth * 0.25 },
		data,
		minHU: -1000,
		maxHU: 3095,
		defaultWindowWidth: 4400,
		defaultWindowLevel: 1200,
		isDisposed: false,
	};
}

function createR16fAwareMockGl(options?: {
	renderer?: string;
	probeError?: number;
	hasHalfLinearExt?: boolean;
	hasColorBufferHalfFloat?: boolean;
	fboStatus?: number;
	failR16fVolumeUpload?: boolean;
	failFirstTexImageUploads?: number;
}) {
	const texturesCreated: Array<{ id: number }> = [];
	const texturesDeleted: Array<{ id: number }> = [];
	const framebuffersCreated: Array<{ id: number }> = [];
	const framebuffersDeleted: Array<{ id: number }> = [];
	const pixelStoreCalls: Array<{ pname: number; param: number }> = [];
	const texImage3DCalls: Array<{
		internalformat: number;
		width: number;
		height: number;
		depth: number;
		pixels: ArrayBufferView | null;
	}> = [];
	const texSubImage3DCalls: Array<{
		zoffset: number;
		width: number;
		height: number;
		depth: number;
		byteLength: number;
		bufferRef: ArrayBufferLike;
	}> = [];
	const compiledFragmentSources: string[] = [];
	const uniformLookupCalls: string[] = [];
	const uniformMatrix3fvCalls: Array<{ name: string; value: Float32Array }> = [];
	const uniform3fvCalls: Array<{ name: string; value: Float32Array | number[] }> = [];
	const uniform2fvCalls: Array<{ name: string; value: Float32Array | number[] }> = [];
	const uniform1iCalls: Array<{ name: string; value: number }> = [];

	let lastError = 0;
	let failTexUploadsLeft = options?.failFirstTexImageUploads ?? 0;
	let nextTexId = 1;
	const shaderSources = new WeakMap<object, { type: number; source: string }>();

	const gl = {
		VERTEX_SHADER: 0x8b31,
		FRAGMENT_SHADER: 0x8b30,
		COMPILE_STATUS: 0x8b81,
		LINK_STATUS: 0x8b82,
		TEXTURE0: 0x84c0,
		TEXTURE_3D: 0x806f,
		TEXTURE_WRAP_S: 0x2802,
		TEXTURE_WRAP_T: 0x2803,
		TEXTURE_WRAP_R: 0x8072,
		CLAMP_TO_EDGE: 0x812f,
		TEXTURE_MIN_FILTER: 0x2801,
		TEXTURE_MAG_FILTER: 0x2800,
		LINEAR: 0x2601,
		NEAREST: 0x2600,
		UNPACK_ALIGNMENT: 0x0cf5,
		UNPACK_ROW_LENGTH: 0x0cf2,
		UNPACK_IMAGE_HEIGHT: 0x0cf4,
		UNPACK_SKIP_PIXELS: 0x0cf0,
		UNPACK_SKIP_ROWS: 0x0cf1,
		UNPACK_SKIP_IMAGES: 0x0cf3,
		R16F: 0x822d,
		RED: 0x1903,
		HALF_FLOAT: 0x140b,
		R16I: 0x8231,
		RED_INTEGER: 0x8d94,
		SHORT: 0x1402,
		TRIANGLE_STRIP: 0x0005,
		COLOR_BUFFER_BIT: 0x4000,
		MAX_3D_TEXTURE_SIZE: 0x8073,
		NO_ERROR: 0,
		RENDERER: 0x1f01,
		RGBA: 0x1908,
		UNSIGNED_BYTE: 0x1401,
		FRAMEBUFFER: 0x8d40,
		COLOR_ATTACHMENT0: 0x8ce0,
		FRAMEBUFFER_COMPLETE: 0x8cd5,
		canvas: null as unknown,

		isContextLost: () => false,
		getError: () => {
			const e = lastError;
			lastError = 0;
			return e;
		},
		getParameter: (pname: number) => {
			if (pname === 0x8073) return 512;
			if (pname === 0x1f01) return options?.renderer ?? "ANGLE (NVIDIA GeForce RTX 3060 Direct3D11)";
			if (pname === 0x9246) return options?.renderer ?? "ANGLE (NVIDIA GeForce RTX 3060 Direct3D11)";
			return 0;
		},
		getExtension: (name: string) => {
			if (name === "OES_texture_half_float_linear") {
				return options?.hasHalfLinearExt ? {} : null;
			}
			if (name === "EXT_color_buffer_half_float" || name === "EXT_color_buffer_float") {
				return options?.hasColorBufferHalfFloat ? {} : null;
			}
			if (name === "WEBGL_debug_renderer_info") {
				return { UNMASKED_RENDERER_WEBGL: 0x9246 };
			}
			return null;
		},
		createFramebuffer: () => {
			const fb = { id: framebuffersCreated.length + 1 };
			framebuffersCreated.push(fb);
			return fb;
		},
		bindFramebuffer: () => {},
		framebufferTextureLayer: () => {},
		checkFramebufferStatus: () => options?.fboStatus ?? 0x8cd5,
		deleteFramebuffer: (fb: WebGLFramebuffer | null) => {
			if (fb && "id" in fb && typeof fb.id === "number") {
				framebuffersDeleted.push({ id: fb.id });
			}
		},
		createTexture: () => {
			const tex = { id: nextTexId++ };
			texturesCreated.push(tex);
			return tex;
		},
		deleteTexture: (tex: WebGLTexture | null) => {
			if (tex && "id" in tex && typeof tex.id === "number") {
				texturesDeleted.push({ id: tex.id });
			}
		},
		activeTexture: () => {},
		bindTexture: () => {},
		texParameteri: () => {},
		pixelStorei: (pname: number, param: number) => {
			pixelStoreCalls.push({ pname, param });
		},
		texImage3D: (
			_target: number,
			_level: number,
			internalformat: number,
			width: number,
			height: number,
			depth: number,
			_border: number,
			_format: number,
			_type: number,
			pixels: ArrayBufferView | null,
		) => {
			// Probe texture (1x1x1 R16F)
			if (width === 1 && height === 1 && depth === 1 && internalformat === 0x822d) {
				if (options?.probeError) {
					lastError = options.probeError;
				}
				return;
			}
			if (options?.failR16fVolumeUpload && internalformat === 0x822d) {
				throw new Error("Simulated driver R16F OOM");
			}
			if (failTexUploadsLeft > 0) {
				failTexUploadsLeft -= 1;
				throw new Error("Simulated volume texImage3D OOM");
			}
			texImage3DCalls.push({ internalformat, width, height, depth, pixels });
		},
		texSubImage3D: (
			_target: number,
			_level: number,
			_xoffset: number,
			_yoffset: number,
			zoffset: number,
			width: number,
			height: number,
			depth: number,
			_format: number,
			_type: number,
			pixels: ArrayBufferView,
		) => {
			texSubImage3DCalls.push({
				zoffset,
				width,
				height,
				depth,
				byteLength: pixels.byteLength,
				bufferRef: pixels.buffer,
			});
		},
		createShader: (type: number) => ({ type }),
		shaderSource: (shader: object, source: string) => {
			const entry = shader as { type: number };
			shaderSources.set(shader, { type: entry.type, source });
			if (entry.type === 0x8b30) {
				compiledFragmentSources.push(source);
			}
		},
		compileShader: () => {},
		getShaderParameter: (_s: unknown, p: number) => p === 0x8b81,
		getShaderInfoLog: () => "",
		deleteShader: () => {},
		createProgram: () => ({ id: Math.random() }),
		attachShader: () => {},
		detachShader: () => {},
		linkProgram: () => {},
		getProgramParameter: (_p: unknown, p: number) => p === 0x8b82,
		getProgramInfoLog: () => "",
		deleteProgram: () => {},
		useProgram: () => {},
		createVertexArray: () => ({ id: "vao" }),
		bindVertexArray: () => {},
		deleteVertexArray: () => {},
		getUniformLocation: (_p: unknown, name: string): WebGLUniformLocation => {
			uniformLookupCalls.push(name);
			return { name };
		},
		uniform1i: (loc: { name: string } | null, v: number) => {
			if (loc) uniform1iCalls.push({ name: loc.name, value: v });
		},
		uniform1f: () => {},
		uniform2f: () => {},
		uniform3f: () => {},
		uniform3fv: (loc: { name: string } | null, v: Float32Array | number[]) => {
			if (loc) uniform3fvCalls.push({ name: loc.name, value: v });
		},
		uniform2fv: (loc: { name: string } | null, v: Float32Array | number[]) => {
			if (loc) uniform2fvCalls.push({ name: loc.name, value: v });
		},
		uniformMatrix3fv: (loc: { name: string } | null, _t: boolean, v: Float32Array) => {
			if (loc) uniformMatrix3fvCalls.push({ name: loc.name, value: v });
		},
		viewport: () => {},
		clearColor: () => {},
		clear: () => {},
		drawArrays: () => {},
	};

	return {
		gl,
		texturesCreated,
		texturesDeleted,
		framebuffersCreated,
		framebuffersDeleted,
		pixelStoreCalls,
		texImage3DCalls,
		texSubImage3DCalls,
		compiledFragmentSources,
		uniformLookupCalls,
		uniformMatrix3fvCalls,
		uniform3fvCalls,
		uniform2fvCalls,
		uniform1iCalls,
		shaderSources,
	};
}

describe("CBCT Wave 2 GPU/WebGL2: R16F Hardware Trilinear, Pyramidal Downsampling & Zero-Alloc 3D", () => {
	it("1. float32ToFloat16Bits and convertInt16SliceToHalfFloat match IEEE-754 accuracy for clinical HU values", () => {
		const exactValues = [-2048, -1000, -500, 0, 500, 1250, 2048];
		for (const hu of exactValues) {
			const bits = float32ToFloat16Bits(hu);
			const decoded = float16BitsToFloat32(bits);
			assert.equal(decoded, hu, `HU ${hu} must be bit-exact in float16`);
		}

		// 3095 HU is in [2048, 4096] where float16 step is 2 HU; round-to-nearest-even -> 3096 (err = 1 HU <= 0.045% of WW 4400)
		const h3095 = float16BitsToFloat32(float32ToFloat16Bits(3095));
		assert.equal(h3095, 3096);
		assert.ok(Math.abs(h3095 - 3095) <= 1);
		assert.ok(Math.abs(h3095 - 3095) / 4400 < 0.00045);

		// Special edge cases
		assert.equal(float32ToFloat16Bits(0), 0);
		assert.equal(float32ToFloat16Bits(-0), 0x8000);
		assert.equal(float16BitsToFloat32(float32ToFloat16Bits(70000)), 65504);
		assert.equal(float16BitsToFloat32(float32ToFloat16Bits(-70000)), -65504);
		assert.ok(Number.isNaN(float16BitsToFloat32(float32ToFloat16Bits(NaN))));

		// Slice-wise conversion writes into ONE reusable dst buffer without full-volume allocation
		const lut = getInt16ToHalfLut();
		assert.equal(lut.byteLength, 131_072);

		const src = new Int16Array([-1000, 0, 500, 2048, 3095, 100, -50, 1800]);
		const reusableSlice = new Uint16Array(4);
		convertInt16SliceToHalfFloat(src, 0, reusableSlice, 4);
		assert.deepEqual(
			Array.from(reusableSlice, (b) => float16BitsToFloat32(b)),
			[-1000, 0, 500, 2048],
		);
		convertInt16SliceToHalfFloat(src, 4, reusableSlice, 4);
		assert.deepEqual(
			Array.from(reusableSlice, (b) => float16BitsToFloat32(b)),
			[3096, 100, -50, 1800],
		);
	});

	it("2. detectR16fLinearSupport enforces completeness probe, software rejection, and clean R16I fallback", () => {
		// Probe error -> false and deletes probe texture cleanly
		const broken = createR16fAwareMockGl({ probeError: 0x0502 });
		assert.equal(detectR16fLinearSupport(broken.gl), false);
		assert.equal(broken.texturesCreated.length, 1);
		assert.equal(broken.texturesDeleted.length, 1);

		// Valid WebGL2 context (even without legacy WebGL1 OES_texture_half_float_linear) -> true
		const healthy = createR16fAwareMockGl({ hasHalfLinearExt: false });
		assert.equal(detectR16fLinearSupport(healthy.gl), true);
		// Explicit requireHalfFloatLinearExtension mode -> false when extension is absent
		assert.equal(
			detectR16fLinearSupport(healthy.gl, {
				requireHalfFloatLinearExtension: true,
				bypassCache: true,
			}),
			false,
		);

		// Software rasterizers -> rejected
		const swift = createR16fAwareMockGl({ renderer: "Google SwiftShader" });
		assert.equal(isSoftwareWebGlRenderer(swift.gl), true);
		assert.equal(detectR16fLinearSupport(swift.gl), false);

		// Explicit isSoftwareFallback -> false -> R16I upload
		const shared = new UnifiedCbctSharedGlEngine();
		const vol = createTestVolume(16, 16, 8);
		const fallbackHandle = shared.uploadOrGetVolume(
			healthy.gl,
			vol,
			{ isSoftwareFallback: true },
		);
		assert.ok(fallbackHandle);
		assert.equal(fallbackHandle.textureFormat, "R16I");
		shared.dispose();

		// Slice-wise R16F upload reuses ONE width*height buffer for all Z slices
		const r16fMock = createR16fAwareMockGl();
		const uploadRes = uploadVolumeTo3DTexture(
			r16fMock.gl,
			vol,
			{ max3dSize: 512 },
		);
		assert.ok(uploadRes);
		assert.equal(uploadRes.textureFormat, "R16F");
		assert.equal(r16fMock.texImage3DCalls.length, 1);
		assert.equal(r16fMock.texImage3DCalls[0]?.internalformat, r16fMock.gl.R16F);
		assert.equal(r16fMock.texImage3DCalls[0]?.pixels, null);
		assert.equal(r16fMock.texSubImage3DCalls.length, 8);
		const firstBufRef = r16fMock.texSubImage3DCalls[0]?.bufferRef;
		for (const call of r16fMock.texSubImage3DCalls) {
			assert.equal(call.byteLength, 16 * 16 * 2);
			assert.equal(call.bufferRef, firstBufRef, "All Z slices must reuse ONE scratch buffer");
		}
		// Optional FBO completeness failure when EXT_color_buffer_half_float is advertised
		const badFbo = createR16fAwareMockGl({
			hasColorBufferHalfFloat: true,
			fboStatus: 0x8cd6, // FRAMEBUFFER_INCOMPLETE_ATTACHMENT
		});
		assert.equal(detectR16fLinearSupport(badFbo.gl), false);
		assert.equal(badFbo.framebuffersCreated.length, 1);
		assert.equal(badFbo.framebuffersDeleted.length, 1);
		// Cache invalidation allows re-probing after webglcontextrestored
		invalidateR16fProbeCache(badFbo.gl);
		assert.equal(detectR16fLinearSupport(badFbo.gl), false);
		assert.equal(badFbo.texturesCreated.length, 2);

		// Odd slice width + mid-upload AbortController guard
		const oddMock = createR16fAwareMockGl();
		const oddVol = createTestVolume(17, 13, 6);
		assert.ok(oddVol.data);
		const oddUploaded = uploadInt16VolumeAsR16fSlicewise(oddMock.gl, 17, 13, 6, oddVol.data);
		assert.equal(oddUploaded, true);
		assert.ok(oddMock.pixelStoreCalls.some((c) => c.pname === oddMock.gl.UNPACK_ALIGNMENT && c.param === 2));
		assert.ok(oddMock.pixelStoreCalls.some((c) => c.pname === oddMock.gl.UNPACK_SKIP_IMAGES && c.param === 0));

		let sliceCount = 0;
		const abortMock = createR16fAwareMockGl();
		assert.ok(vol.data);
		const aborted = uploadInt16VolumeAsR16fSlicewise(abortMock.gl, 16, 16, 8, vol.data, {
			isAborted: () => {
				sliceCount += 1;
				return sliceCount > 3; // abort before completing all 8 slices
			},
		});
		assert.equal(aborted, false);
		assert.ok(abortMock.texSubImage3DCalls.length < 8);
	});

	it("3. GlVolumeUploadState falls back from R16F to R16I cleanly when driver fails R16F volume upload", () => {
		const mock = createR16fAwareMockGl({ failR16fVolumeUpload: true });
		const uploadState = new GlVolumeUploadState();
		const vol = createTestVolume(16, 16, 8);
		const ok = uploadState.upload(mock.gl, vol, 0, { preferR16f: true });
		assert.equal(ok, true);
		assert.equal(uploadState.textureFormat, "R16I");
		assert.equal(mock.texImage3DCalls[0]?.internalformat, mock.gl.R16I);

		// Confirm shader factory produces sampler3D for R16F and isampler3D for R16I
		const mprR16f = createMprShaderProgram(mock.gl, "R16F");
		const mprR16i = createMprShaderProgram(mock.gl, "R16I");
		const csR16f = createCrossSectionShaderProgram(mock.gl, "R16F");
		assert.ok(mprR16f && mprR16i && csR16f);
		assert.ok(mock.compiledFragmentSources.some((src) => src.includes("uniform sampler3D u_volume;")));
		assert.ok(mock.compiledFragmentSources.some((src) => src.includes("uniform isampler3D u_volume;")));
		disposeGlProgram(mock.gl, mprR16f.program, mprR16f.vertexShader, mprR16f.fragmentShader);
		disposeGlProgram(mock.gl, mprR16i.program, mprR16i.vertexShader, mprR16i.fragmentShader);
		disposeGlProgram(mock.gl, csR16f.program, csR16f.vertexShader, csR16f.fragmentShader);
		uploadState.reset();
	});

	it("4. Pyramidal downsampling produces exact 2x2x2 octave parity (step=4 == 2x step=2)", () => {
		const dim = { width: 32, height: 32, depth: 16 };
		const vol = createTestVolume(dim.width, dim.height, dim.depth);
		assert.ok(vol.data);

		const pyr4 = downsampleVolumePyramidal(vol.data, dim, 4);
		const oct1 = downsampleVolumeBoxFilter(vol.data, dim, 2, 2, 2);
		const oct2 = downsampleVolumeBoxFilter(
			oct1.data,
			{ width: oct1.width, height: oct1.height, depth: oct1.depth },
			2,
			2,
			2,
		);

		assert.equal(pyr4.width, oct2.width);
		assert.equal(pyr4.height, oct2.height);
		assert.equal(pyr4.depth, oct2.depth);
		assert.deepEqual(pyr4.data, oct2.data);

		// Also verify retry path in uploadVolumeTo3DTexture halves dimensions progressively
		const retryMock = createR16fAwareMockGl({ failFirstTexImageUploads: 2, renderer: "SwiftShader" });
		const retryRes = uploadVolumeTo3DTexture(
			retryMock.gl,
			vol,
			{ max3dSize: 512 },
		);
		assert.ok(retryRes);
		assert.equal(retryRes.downsampleStep, 4);
		assert.deepEqual(retryRes.uploadDim, { width: 8, height: 8, depth: 4 });
	});

	it("5. renderWebGl2VolumeRaymarching performs 0 getUniformLocation calls and 0 Float32Array allocations on subsequent frames", () => {
		const mock = createR16fAwareMockGl();
		const state = initWebGl2VolumeRaymarching(mock.gl);
		assert.ok(state);
		assert.equal(state.textureFormat, "R16F");

		const vol = createTestVolume(16, 16, 8);
		const implants = [
			{
				entryVoxel: [4, 5, 2] as [number, number, number],
				apexVoxel: [4, 5, 6] as [number, number, number],
				platformRadiusVoxel: 1.5,
				apexRadiusVoxel: 1.1,
				colorRgb: [0.1, 0.9, 0.6] as [number, number, number],
			},
		];

		// Frame 1 (initializes texture and fills scratch buffers)
		renderWebGl2VolumeRaymarching(
			state,
			vol,
			"skull",
			10,
			5,
			1.2,
			{ x: 0, y: 0 },
			128,
			128,
			false,
			DEFAULT_VOLUME_3D_CLIPPING_BOX,
			0,
			0,
			implants,
		);
		const frame1Mat = mock.uniformMatrix3fvCalls.at(-1)?.value;
		const frame1Entry = mock.uniform3fvCalls.find((c) => c.name === "u_implantEntry[0]")?.value;
		const frame1Radii = mock.uniform2fvCalls.find((c) => c.name === "u_implantRadii[0]")?.value;
		assert.ok(frame1Mat instanceof Float32Array);
		assert.ok(frame1Entry instanceof Float32Array);
		assert.ok(frame1Radii instanceof Float32Array);

		// Clear lookup & call spies before Frame 2
		mock.uniformLookupCalls.length = 0;
		mock.uniformMatrix3fvCalls.length = 0;
		mock.uniform3fvCalls.length = 0;
		mock.uniform2fvCalls.length = 0;

		// Frame 2 (camera orbit + moved implant)
		renderWebGl2VolumeRaymarching(
			state,
			vol,
			"skull",
			45,
			-15,
			1.5,
			{ x: 10, y: -4 },
			128,
			128,
			true,
			DEFAULT_VOLUME_3D_CLIPPING_BOX,
			0,
			0,
			[
				{
					...implants[0]!,
					entryVoxel: [7, 8, 2],
				},
			],
		);

		assert.equal(mock.uniformLookupCalls.length, 0, "Frame 2 must perform ZERO getUniformLocation calls");
		assert.equal(mock.uniformMatrix3fvCalls.at(-1)?.value, frame1Mat, "matColMajor Float32Array must be reused");
		assert.equal(
			mock.uniform3fvCalls.find((c) => c.name === "u_implantEntry[0]")?.value,
			frame1Entry,
			"implantEntry Float32Array must be reused",
		);
		assert.equal(
			mock.uniform2fvCalls.find((c) => c.name === "u_implantRadii[0]")?.value,
			frame1Radii,
			"implantRadii Float32Array must be reused",
		);
		assert.equal(frame1Entry[0], 7);

		disposeWebGl2VolumeRaymarching(state);
	});

	it("6. glRenderPipelines uses GPU u_flipY=1 and zero-copy readPixels without targetCanvas", () => {
		const mock = createR16fAwareMockGl();
		let lastReadPixelsBuf: ArrayBufferLike | null = null;
		const glWithRead = {
			...mock.gl,
			readPixels: (
				_x: number,
				_y: number,
				w: number,
				_h: number,
				_f: number,
				_t: number,
				out: ArrayBufferView | null,
			) => {
				if (!out || !(out instanceof Uint8Array)) return;
				lastReadPixelsBuf = out.buffer;
				// Row 0 = 11, Row 1 = 22
				for (let x = 0; x < w * 4; x++) {
					out[x] = 11;
					out[w * 4 + x] = 22;
				}
			},
		};

		const uniforms: GlUniformLocations = {
			volume: null,
			volumeDim: null,
			sliceOrigin: null,
			axisU: null,
			axisV: null,
			axisNorm: null,
			windowWidth: null,
			windowLevel: null,
			invert: null,
			slabMode: null,
			slabSteps: null,
			trilinear: null,
			interpolationMode: null,
			colorMap: null,
			sharpenAmount: null,
			gamma: null,
			useSoftKnee: null,
			softKneeCeiling: null,
			airCutoffHU: null,
			flipY: { name: "u_flipY" },
		};
		const coords: GlSliceCoordinates = {
			widthPx: 2,
			heightPx: 2,
			pixelSpacingX: 1,
			pixelSpacingY: 1,
			sliceOrigin: [0, 0, 0],
			axisU: [1, 0, 0],
			axisV: [0, 1, 0],
			axisNorm: [0, 0, 1],
			slabModeCode: 0,
			slabSteps: 1,
		};
		const canvas = { width: 2, height: 2 };

		const res = dispatchSliceDrawPipeline(
			glWithRead,
			canvas,
			null,
			null,
			{ width: 2, height: 2, depth: 2 },
			{} as WebGLProgram,
			uniforms,
			coords,
			{ windowWidth: 4000, windowLevel: 500 },
			0,
			0,
			null,
			true,
		);
		assert.ok(res?.pixelData);
		assert.equal(mock.uniform1iCalls.find((c) => c.name === "u_flipY")?.value, 1);
		assert.equal(res.pixelData.buffer, lastReadPixelsBuf, "Must wrap readPixels buffer zero-copy");
		assert.equal(res.pixelData[0], 11);
		assert.equal(res.pixelData[8], 22);

		// With targetCanvas -> u_flipY must stay 0 so targetCanvas is never upside-down
		mock.uniform1iCalls.length = 0;
		const targetCanvas = {
			width: 2,
			height: 2,
			getContext: () => ({ drawImage: () => {} }),
		};
		const resWithTarget = dispatchSliceDrawPipeline(
			glWithRead,
			canvas,
			null,
			null,
			{ width: 2, height: 2, depth: 2 },
			{} as WebGLProgram,
			uniforms,
			coords,
			{ windowWidth: 4000, windowLevel: 500 },
			0,
			0,
			targetCanvas,
			true,
		);
		assert.ok(resWithTarget?.pixelData);
		assert.equal(mock.uniform1iCalls.find((c) => c.name === "u_flipY")?.value, 0);
		assert.equal(resWithTarget.pixelData[0], 22);
		assert.equal(resWithTarget.pixelData[8], 11);
	});

	it("7. All 4 shaders expose R16F sampler3D single-texture lookup while preserving R16I fallback", () => {
		const pairs: Array<[string, string, string]> = [
			["planar MPR", CBCT_MPR_FRAGMENT_SHADER, CBCT_MPR_FRAGMENT_SHADER_R16F],
			["panoramic curved", CBCT_PANORAMIC_CURVED_FRAGMENT_SHADER, CBCT_PANORAMIC_CURVED_FRAGMENT_SHADER_R16F],
			["cross-section", CBCT_CROSS_SECTION_FRAGMENT_SHADER, CBCT_CROSS_SECTION_FRAGMENT_SHADER_R16F],
			["volume 3D", CBCT_VOLUME_3D_FRAGMENT_SHADER, CBCT_VOLUME_3D_FRAGMENT_SHADER_R16F],
		];

		for (const [label, r16i, r16f] of pairs) {
			assert.ok(r16i.includes("uniform isampler3D u_volume;"), `${label} R16I must use isampler3D`);
			assert.ok(r16f.includes("uniform sampler3D u_volume;"), `${label} R16F must use sampler3D`);
			assert.ok(r16f.includes("texture(u_volume, texUvw).r"), `${label} R16F must use single hardware texture() fetch`);
			assert.ok(!r16f.includes("c000"), `${label} R16F must not contain 8-point manual trilinear fetches`);
		}

		assert.ok(CBCT_MPR_VERTEX_SHADER.includes("uniform int u_flipY;"));
		assert.ok(CBCT_CROSS_SECTION_VERTEX_SHADER.includes("uniform int u_flipY;"));
	});
});
