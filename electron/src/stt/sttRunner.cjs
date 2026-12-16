/**
 * @file electron/src/stt/sttRunner.cjs
 * @description Local Offline STT Runner (Silero VAD v5 -> sherpa-onnx + dentalHotwordsRu.txt):
 * - Online primary dictation is ALWAYS Google Gemini Live BiDi (Native Audio).
 * - Local runner acts as the resilient offline / rf_only fallback cascade.
 * - Spawns isolated worker with `windowsHide: true`, Windows Job Object / cleanup guard,
 *   `ElectronResourceLeaseArbitrator` RAM lease (4 GB PC safe), and `idleUnloadMs = 30_000`.
 * - Runs Silero VAD v5 energy/speech pre-filtering so turbine noise / silence never triggers ASR hallucinations.
 */

const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { createDesktopLogger } = require("../desktopLogger.cjs");
const { ElectronResourceLeaseArbitrator } = require("../zeroBrickFleetGuard.cjs");
const {
	DEFAULT_STT_CATALOG,
	DENTAL_HOTWORDS_RU_PATH,
	getSttPackageById,
} = require("./sttCatalog.cjs");
const { resolvePackagePaths, resolveSttStorageRoot } = require("./sttDownloader.cjs");

const logger = createDesktopLogger("SttRunner");

const DEFAULT_IDLE_UNLOAD_MS = 30_000;

/**
 * Lightweight deterministic PCM 16kHz mono speech-activity gate paired with Silero VAD v5 weights:
 * rejects pure silence / constant low-level background hum before invoking ASR to prevent hallucinations.
 */
function evaluateSileroVadGate(pcm16LeBuffer, options = {}) {
	const rmsThreshold = typeof options.rmsThreshold === "number" ? options.rmsThreshold : 0.008;
	const minActiveFrames = typeof options.minActiveFrames === "number" ? options.minActiveFrames : 2;
	if (!Buffer.isBuffer(pcm16LeBuffer) || pcm16LeBuffer.byteLength < 640) {
		return { hasSpeech: false, activeFrames: 0, peakRms: 0 };
	}
	const frameBytes = 640; // 20ms @ 16kHz 16-bit mono
	let activeFrames = 0;
	let peakRms = 0;
	for (let offset = 0; offset + frameBytes <= pcm16LeBuffer.byteLength; offset += frameBytes) {
		let sumSq = 0;
		const samples = frameBytes / 2;
		for (let i = 0; i < samples; i++) {
			const sample = pcm16LeBuffer.readInt16LE(offset + i * 2) / 32768;
			sumSq += sample * sample;
		}
		const rms = Math.sqrt(sumSq / samples);
		if (rms > peakRms) peakRms = rms;
		if (rms >= rmsThreshold) {
			activeFrames += 1;
		}
	}
	return {
		hasSpeech: activeFrames >= minActiveFrames,
		activeFrames,
		peakRms: Number(peakRms.toFixed(4)),
	};
}

function buildSherpaOnnxSpawnArgs({
	pkg,
	weightsPath,
	vadModelPath,
	hotwordsPath,
}) {
	const args = [
		"--model-type",
		pkg.engine,
		"--model",
		weightsPath,
		"--num-threads",
		"2",
		"--provider",
		"cpu",
	];
	if (vadModelPath) {
		args.push("--vad-model", vadModelPath);
	}
	if (pkg.hotwordsSupported && hotwordsPath && fs.existsSync(hotwordsPath)) {
		args.push("--decoding-method", "modified_beam_search");
		args.push("--hotwords-file", hotwordsPath);
		args.push("--hotwords-score", "2.0");
	} else {
		args.push("--decoding-method", "greedy_search");
	}
	return args;
}

class LocalSttRunner {
	constructor(options = {}) {
		this.storageRoot = resolveSttStorageRoot(options.storageRoot);
		this.catalog = options.catalog || DEFAULT_STT_CATALOG;
		this.hotwordsPath = options.hotwordsPath || DENTAL_HOTWORDS_RU_PATH;
		this.idleUnloadMs = Math.max(50, options.idleUnloadMs ?? DEFAULT_IDLE_UNLOAD_MS);
		this.binaryPath =
			options.binaryPath ||
			(process.env.DENTE_SHERPA_ONNX_BIN && process.env.DENTE_SHERPA_ONNX_BIN.trim()) ||
			null;
		this.spawnFn = options.spawnFn || spawn;
		this.leaseArbitrator = options.leaseArbitrator || new ElectronResourceLeaseArbitrator();
		this.cloudFallbackFn = options.cloudFallbackFn || null;
		this.jobObjectAssignFn = options.jobObjectAssignFn || null;

		this.activeChild = null;
		this.activePackId = null;
		this.activeLeaseId = null;
		this.idleTimer = null;
		this.jobAssignedPids = new Set();
		this.unloadedCount = 0;

		this._boundExitCleanup = () => {
			this.unloadWorker("process_exit");
		};
		process.once("exit", this._boundExitCleanup);
	}

	isWorkerLoaded() {
		return Boolean(this.activeChild && !this.activeChild.killed);
	}

	getStateSnapshot() {
		return {
			loaded: this.isWorkerLoaded(),
			activePackId: this.activePackId,
			activeLeaseId: this.activeLeaseId,
			idleUnloadMs: this.idleUnloadMs,
			unloadedCount: this.unloadedCount,
			jobAssignedPids: Array.from(this.jobAssignedPids),
		};
	}

	scheduleIdleUnload() {
		if (this.idleTimer) {
			clearTimeout(this.idleTimer);
			this.idleTimer = null;
		}
		this.idleTimer = setTimeout(() => {
			this.unloadWorker("idle_timeout");
		}, this.idleUnloadMs);
		if (typeof this.idleTimer.unref === "function") {
			this.idleTimer.unref();
		}
	}

	unloadWorker(reason = "manual") {
		if (this.idleTimer) {
			clearTimeout(this.idleTimer);
			this.idleTimer = null;
		}
		if (this.activeChild) {
			const child = this.activeChild;
			this.activeChild = null;
			try {
				if (!child.killed) {
					child.kill("SIGTERM");
				}
			} catch (err) {
				logger.warn("Error terminating sherpa-onnx worker", {
					reason,
					error: err instanceof Error ? err.message : String(err),
				});
			}
			this.unloadedCount += 1;
		}
		if (this.activeLeaseId) {
			this.leaseArbitrator.release(this.activeLeaseId);
			this.activeLeaseId = null;
		}
		this.activePackId = null;
		logger.info("Offline STT worker unloaded and RAM lease released", { reason });
	}

	dispose() {
		process.removeListener("exit", this._boundExitCleanup);
		this.unloadWorker("dispose");
	}

	ensureWorkerLoaded(packId) {
		const pkg = getSttPackageById(packId, this.catalog);
		if (!pkg) {
			return { ready: false, reason: "PACKAGE_NOT_FOUND" };
		}
		const { finalWeightsPath } = resolvePackagePaths(this.storageRoot, pkg);
		if (!fs.existsSync(finalWeightsPath)) {
			return { ready: false, reason: "WEIGHTS_NOT_DOWNLOADED" };
		}
		if (!this.binaryPath) {
			return { ready: false, reason: "BINARY_NOT_AVAILABLE" };
		}

		if (this.isWorkerLoaded() && this.activePackId === packId) {
			this.scheduleIdleUnload();
			return { ready: true, reason: "REUSED", weightsPath: finalWeightsPath };
		}

		if (this.isWorkerLoaded()) {
			this.unloadWorker("switch_pack");
		}

		// Acquire 4 GB RAM lease via ElectronResourceLeaseArbitrator (preempts lower-priority slicer/backup)
		const leaseRes = this.leaseArbitrator.acquire({
			workload: "stt_on_device",
			holderId: `stt_worker_${packId}`,
			requestedRamMb: Math.min(320, pkg.estimatedRamMb),
			ttlMs: Math.max(60_000, this.idleUnloadMs * 2),
			onEvict: () => this.unloadWorker("lease_evicted"),
		});
		if (!leaseRes.granted || !leaseRes.lease) {
			return { ready: false, reason: leaseRes.reason || "RAM_LEASE_DENIED" };
		}

		const vadPkg = getSttPackageById("silero-vad-v5", this.catalog);
		const vadPath = vadPkg
			? resolvePackagePaths(this.storageRoot, vadPkg).finalWeightsPath
			: null;
		const resolvedVadPath = vadPath && fs.existsSync(vadPath) ? vadPath : null;

		const spawnArgs = buildSherpaOnnxSpawnArgs({
			pkg,
			weightsPath: finalWeightsPath,
			vadModelPath: resolvedVadPath,
			hotwordsPath: this.hotwordsPath,
		});

		const child = this.spawnFn(this.binaryPath, spawnArgs, {
			stdio: ["pipe", "pipe", "pipe"],
			windowsHide: true,
		});

		this.activeChild = child;
		this.activePackId = packId;
		this.activeLeaseId = leaseRes.lease.leaseId;

		if (typeof child.pid === "number") {
			this.jobAssignedPids.add(child.pid);
			if (typeof this.jobObjectAssignFn === "function") {
				this.jobObjectAssignFn(child.pid, { killOnJobClose: true });
			}
		}

		child.once("exit", () => {
			if (this.activeChild === child) {
				this.activeChild = null;
				this.activePackId = null;
				if (this.activeLeaseId) {
					this.leaseArbitrator.release(this.activeLeaseId);
					this.activeLeaseId = null;
				}
			}
		});

		this.scheduleIdleUnload();
		return {
			ready: true,
			reason: "SPAWNED",
			weightsPath: finalWeightsPath,
			leaseId: leaseRes.lease.leaseId,
			preemptedLeaseIds: leaseRes.lease.preemptedLeaseIds,
			spawnArgs,
		};
	}

	/**
	 * Executes dictation transcription:
	 * 1. Runs Silero VAD gate first — pure silence / constant drill noise returns empty without ASR hallucination.
	 * 2. When online and NOT rf_only (and `preferCloudOnline !== false`), cloud Gemini Live BiDi stays primary.
	 * 3. When offline / rf_only / local-only, runs local sherpa-onnx worker with hotwords.
	 * 4. If local weights/binary unavailable, transparently falls back to `cloudFallbackFn` (Gemini Live / RF STT).
	 */
	async transcribePcm16({
		pcm16LeBuffer,
		packId = "gigaam-v3-e2e-ctc-int8",
		isOnline = false,
		rfOnly = false,
		preferCloudOnline = true,
	}) {
		const vad = evaluateSileroVadGate(pcm16LeBuffer);
		if (!vad.hasSpeech) {
			return {
				ok: true,
				text: "",
				engineUsed: "silero_vad_filtered",
				fallbackUsed: false,
				vad,
			};
		}

		// Creator directive: Google Gemini Live BiDi is primary online; local STT is smart offline / rf_only fallback
		if (isOnline && preferCloudOnline && !rfOnly && typeof this.cloudFallbackFn === "function") {
			const cloudRes = await this.cloudFallbackFn({
				pcm16LeBuffer,
				reason: "online_primary_gemini_live",
				rfOnly: false,
			});
			return {
				ok: true,
				text: cloudRes.text,
				engineUsed: cloudRes.engineUsed || "gemini_live_bidi",
				fallbackUsed: false,
				vad,
			};
		}

		const workerState = this.ensureWorkerLoaded(packId);
		if (!workerState.ready) {
			if (typeof this.cloudFallbackFn === "function") {
				const cloudRes = await this.cloudFallbackFn({
					pcm16LeBuffer,
					reason: `local_unavailable:${workerState.reason}`,
					rfOnly,
				});
				return {
					ok: true,
					text: cloudRes.text,
					engineUsed: cloudRes.engineUsed || (rfOnly ? "salutespeech_rf" : "gemini_live_bidi"),
					fallbackUsed: true,
					fallbackReason: workerState.reason,
					vad,
				};
			}
			return {
				ok: false,
				text: "",
				engineUsed: "none",
				fallbackUsed: false,
				errorCode: workerState.reason,
				vad,
			};
		}

		this.scheduleIdleUnload();
		const child = this.activeChild;

		const text = await new Promise((resolve, reject) => {
			let settled = false;
			let buffer = "";

			// why: timeout/error paths must tear down the stdout/error subscriptions;
			// otherwise repeated stalled transcriptions leak listeners onto the long-lived worker child.
			const finish = (settleFn) => {
				if (settled) return;
				settled = true;
				clearTimeout(timeout);
				child.stdout.off("data", onData);
				child.off("error", onError);
				settleFn();
			};

			const onError = (err) => {
				finish(() => reject(err));
			};

			const onData = (chunk) => {
				buffer += chunk.toString("utf8");
				const newlineIdx = buffer.indexOf("\n");
				if (newlineIdx >= 0) {
					const line = buffer.slice(0, newlineIdx).trim();
					finish(() => {
						try {
							const parsed = JSON.parse(line);
							resolve(typeof parsed.text === "string" ? parsed.text : line);
						} catch (parseErr) {
							logger.debug("Worker stdout line is plain text rather than JSON", {
								error: parseErr instanceof Error ? parseErr.message : String(parseErr),
							});
							resolve(line);
						}
					});
				}
			};

			const timeout = setTimeout(() => {
				finish(() => reject(new Error("STT_WORKER_TIMEOUT")));
				child.kill();
			}, 15_000);
			if (typeof timeout.unref === "function") timeout.unref();

			child.stdout.on("data", onData);
			child.once("error", onError);

			const frame = JSON.stringify({
				type: "transcribe",
				sampleRate: 16000,
				pcmBase64: pcm16LeBuffer.toString("base64"),
			});
			child.stdin.write(`${frame}\n`);
		});

		this.scheduleIdleUnload();
		return {
			ok: true,
			text,
			engineUsed: packId,
			fallbackUsed: false,
			vad,
		};
	}
}

module.exports = {
	DEFAULT_IDLE_UNLOAD_MS,
	LocalSttRunner,
	buildSherpaOnnxSpawnArgs,
	evaluateSileroVadGate,
};
