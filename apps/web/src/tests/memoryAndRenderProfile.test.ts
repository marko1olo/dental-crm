/**
 * ═══════════════════════════════════════════════════════════════════════════
 * ECHELON 2: MEMORY & PERFORMANCE PROFILE TEST SUITE
 * Operation Chaos Singularity — Zero WebGL OOM Leaks, Isolated Speech Render
 * ═══════════════════════════════════════════════════════════════════════════
 */

import assert from "node:assert/strict";
import test, { describe } from "node:test";
import {
	disposeWebGlRenderingContext,
} from "@dental/shared";
import {
	type CbctVoxelVolume,
	createEmptyCbctVolume,
	disposeCbctVolume,
} from "../components/radiology/cbctMprMath";
import {
	clearModalBackStack,
	getModalBackStackDepth,
	handleHardwareBackAction,
	popModalBackHandler,
	pushModalBackHandler,
} from "../native/mobile/modalBackStack";
import { UnifiedAudioClient } from "../services/voice/audioClient/unifiedAudioClientCore";
import { VadDetector } from "../services/voice/audioClient/vadDetector";

describe("Echelon 2: Memory Disposal & Render Profiling Invariants", () => {
	// ── 1. WebGL & CBCT 20-Cycle Mount/Unmount Memory Disposal ──
	test("WebGL CBCT Lifecycle: 20 rapid open/close cycles dispose 100% of GPU textures, buffers & shaders", async () => {
		interface MockWebGlResourcePool {
			texturesAllocated: number;
			texturesDisposed: number;
			buffersAllocated: number;
			buffersDisposed: number;
			programsAllocated: number;
			programsDisposed: number;
			loseContextCalls: number;
		}

		const gpuPool: MockWebGlResourcePool = {
			texturesAllocated: 0,
			texturesDisposed: 0,
			buffersAllocated: 0,
			buffersDisposed: 0,
			programsAllocated: 0,
			programsDisposed: 0,
			loseContextCalls: 0,
		};

		const createMockGlContext = () => {
			const mockTextures = ["tex_axial", "tex_coronal", "tex_sagittal", "tex_3d_vr"];
			const mockBuffers = ["buf_quad_vbo", "buf_quad_ibo", "buf_lut_ssbo", "buf_roi_vbo"];
			const mockPrograms = ["prog_raymarch", "prog_mpr_slice"];

			gpuPool.texturesAllocated += mockTextures.length;
			gpuPool.buffersAllocated += mockBuffers.length;
			gpuPool.programsAllocated += mockPrograms.length;

			const mockGl = {
				deleteTexture: (t: string) => {
					if (t) gpuPool.texturesDisposed++;
				},
				deleteBuffer: (b: string) => {
					if (b) gpuPool.buffersDisposed++;
				},
				deleteProgram: (p: string) => {
					if (p) gpuPool.programsDisposed++;
				},
				getExtension: (ext: string) => {
					if (ext === "WEBGL_lose_context") {
						return {
							loseContext: () => {
								gpuPool.loseContextCalls++;
							},
						};
					}
					return null;
				},
			};

			return { mockGl, mockTextures, mockBuffers, mockPrograms };
		};

		// Perform 20 mount/unmount cycles
		const totalCycles = 20;
		for (let i = 0; i < totalCycles; i++) {
			const { mockGl, mockTextures, mockBuffers, mockPrograms } = createMockGlContext();

			// Component unmount invokes disposeWebGlRenderingContext
			const stats = disposeWebGlRenderingContext(mockGl, {
				textures: mockTextures,
				buffers: mockBuffers,
				programs: mockPrograms,
			});

			assert.equal(stats.texturesDisposed, 4);
			assert.equal(stats.buffersDisposed, 4);
			assert.equal(stats.programsDisposed, 2);
			assert.equal(stats.contextLostTriggered, true);
		}

		assert.equal(gpuPool.texturesAllocated, 20 * 4, "80 textures allocated across 20 cycles");
		assert.equal(gpuPool.texturesDisposed, 80, "All 80 textures strictly disposed");
		assert.equal(gpuPool.buffersAllocated, 20 * 4, "80 buffers allocated across 20 cycles");
		assert.equal(gpuPool.buffersDisposed, 80, "All 80 buffers strictly disposed");
		assert.equal(gpuPool.programsAllocated, 20 * 2, "40 shader programs compiled");
		assert.equal(gpuPool.programsDisposed, 40, "All 40 shader programs deleted");
		assert.equal(gpuPool.loseContextCalls, 20, "WebGL context lost triggered on every unmount");
		assert.equal(
			gpuPool.texturesAllocated - gpuPool.texturesDisposed,
			0,
			"Zero active GPU texture memory leaks",
		);
	});

	// ── 1b. Real CBCT Volume Array Disposal (Int16Array Zero-Leak Guarantee) ──
	test("CBCT Voxel Volume Lifecycle: 20 synthetic volumes (160x160x100 = 2.56M voxels) strictly freed on unmount", () => {
		const volumes: CbctVoxelVolume[] = [];

		for (let i = 0; i < 20; i++) {
			const vol = createEmptyCbctVolume(160, 160, 100, 0.4);
			assert.ok(vol.data instanceof Int16Array, "Volume allocated with Int16Array data buffer");
			assert.equal(vol.data.length, 160 * 160 * 100, "2,560,000 voxels allocated");
			assert.equal(vol.isDisposed, false, "Active volume is not disposed");
			volumes.push(vol);

			// Simulate component unmount
			disposeCbctVolume(vol);

			assert.equal(vol.data, null, "Volume data buffer must be set to null");
			assert.equal(vol.isDisposed, true, "isDisposed flag must be true");
		}

		assert.equal(volumes.length, 20);
		for (const v of volumes) {
			assert.equal(v.data, null, "All 20 volumes have null data buffers");
			assert.equal(v.isDisposed, true, "All 20 volumes marked as disposed");
		}
	});

	// ── 2. Speech Streaming Render Isolation ──
	test("Speech Streaming Isolation: 50 speech chunks update UnifiedAudioClient subscriber without extra work after unsubscribe", async () => {
		const client = new UnifiedAudioClient({
			preferredMode: "server_whisper",
			autoFallback: false,
			persistDraftKey: null,
			vadOptions: {
				enabled: true,
				speechThresholdRms: 0.016,
				silenceThresholdRms: 0.008,
				silenceTimeoutMs: 5000,
				maxSpeechDurationMs: 30000,
			},
		});

		let rmsUpdates = 0;
		let speakingChunks = 0;
		const pcmFrame = new Int16Array(160);

		const unsubscribe = client.subscribe({
			onRmsUpdate: (rms, isSpeaking) => {
				rmsUpdates++;
				if (rms > 0.1 && isSpeaking) speakingChunks++;
			},
		});

		for (let i = 1; i <= 50; i++) {
			client.getVadDetector().processPcmFrame(pcmFrame, 0.45 + (i % 5) * 0.1);
		}

		assert.equal(rmsUpdates, 50, "Subscriber received all 50 audio RMS frames");
		assert.equal(speakingChunks, 49, "Frames after speech onset report active speaking");

		unsubscribe();
		client.getVadDetector().processPcmFrame(pcmFrame, 0.5);
		assert.equal(rmsUpdates, 50, "Unsubscribed listener stops receiving frames immediately");

		client.dispose();
	});

	// ── 2b. Voice State Equality & Quantization Invariants ──
	test("Voice State Quantization: VadDetector noise frames stay idle and speech onset flips speaking state", () => {
		let speechStartCount = 0;
		const vad = new VadDetector(
			{
				enabled: true,
				speechThresholdRms: 0.016,
				silenceThresholdRms: 0.008,
				silenceTimeoutMs: 5000,
				minSpeechDurationMs: 300,
				maxSpeechDurationMs: 30000,
			},
			{
				onSpeechStart: () => {
					speechStartCount++;
				},
			},
		);

		const frame = new Int16Array(160);
		for (let i = 0; i < 10; i++) {
			vad.processPcmFrame(frame, 0.004 + (i % 3) * 0.002);
		}

		assert.equal(vad.getIsSpeaking(), false, "Background noise must not trigger speaking state");
		assert.equal(speechStartCount, 0, "Zero speech start transitions for noise");
		assert.equal(vad.getTotalBufferedSamples(), 0, "No audio buffered during noise");

		vad.processPcmFrame(frame, 0.08);
		assert.equal(vad.getIsSpeaking(), true, "Speech RMS above adaptive threshold activates speaking state");
		assert.equal(speechStartCount, 1, "Single speech start transition fired");
		assert.equal(vad.getTotalBufferedSamples(), 160, "Active speech PCM frame buffered");

		vad.dispose();
		assert.equal(vad.getIsSpeaking(), false, "Dispose resets speaking state and clears timers");
		assert.equal(vad.getTotalBufferedSamples(), 0);
	});

	// ── 3. Event Listener Teardown Verification ──
	test("Event Listener Hygiene: modalBackStack LIFO push, back handling and cleanup leave zero handlers", () => {
		clearModalBackStack();
		assert.equal(getModalBackStackDepth(), 0);

		const closedIds: string[] = [];
		const unregisterLow = pushModalBackHandler("modal-low", () => {
			closedIds.push("modal-low");
			return true;
		}, 10);
		const unregisterHigh = pushModalBackHandler("modal-high", () => {
			closedIds.push("modal-high");
			return true;
		}, 20);

		assert.equal(getModalBackStackDepth(), 2);
		assert.equal(handleHardwareBackAction(), true);
		assert.deepEqual(closedIds, ["modal-high"]);
		assert.equal(getModalBackStackDepth(), 1);

		assert.equal(popModalBackHandler("modal-low"), true);
		assert.equal(getModalBackStackDepth(), 0);
		assert.equal(handleHardwareBackAction(), false);

		unregisterHigh();
		unregisterLow();
		clearModalBackStack();
		assert.equal(getModalBackStackDepth(), 0);
	});
});

