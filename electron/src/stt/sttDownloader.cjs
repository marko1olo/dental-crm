/**
 * @file electron/src/stt/sttDownloader.cjs
 * @description Streaming On-Demand STT model downloader for Electron Desktop (W05):
 * - Downloads into isolated `app_data/models/stt/.tmp/<packId>.part` (never inside slot_a/slot_b or DENTETB2).
 * - Supports HTTP Range resume, incremental SHA-256 verification before atomic rename,
 *   AbortController cancellation, IPC progress notifications, and disk-space reclamation on delete.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { Readable } = require("node:stream");
const { createDesktopLogger } = require("../desktopLogger.cjs");
const {
	DEFAULT_STT_CATALOG,
	assertPermissiveLicense,
	getSttPackageById,
	isPendingReleaseSha256,
} = require("./sttCatalog.cjs");

const logger = createDesktopLogger("SttDownloader");

function resolveSttStorageRoot(overrideRoot = null) {
	if (overrideRoot && typeof overrideRoot === "string" && overrideRoot.trim().length > 0) {
		return path.resolve(overrideRoot.trim());
	}
	const envDir = process.env.DENTE_ON_DEVICE_STT_DIR && process.env.DENTE_ON_DEVICE_STT_DIR.trim();
	if (envDir) {
		return path.resolve(envDir);
	}
	const appDataDir =
		(process.env.DENTE_DATA_DIR && process.env.DENTE_DATA_DIR.trim()) ||
		path.join(os.tmpdir(), "dente-crm-runtime");
	const normalized = path.resolve(appDataDir);
	if (path.basename(normalized).toLowerCase() === "app_data") {
		return path.join(normalized, "models", "stt");
	}
	return path.join(normalized, "app_data", "models", "stt");
}

function resolvePackagePaths(storageRoot, pkg) {
	const safePackId = path.basename(pkg.id);
	const safeEntryName = path.basename(pkg.entryFileName);
	const tmpDir = path.join(storageRoot, ".tmp");
	const packDir = path.join(storageRoot, safePackId);
	return {
		tmpDir,
		tmpPath: path.join(tmpDir, `${safePackId}.part`),
		packDir,
		finalWeightsPath: path.join(packDir, safeEntryName),
		verifiedMetaPath: path.join(packDir, ".verified.json"),
	};
}

async function computeFileSha256Stream(filePath) {
	return new Promise((resolve, reject) => {
		const hash = crypto.createHash("sha256");
		const stream = fs.createReadStream(filePath, { highWaterMark: 64 * 1024 });
		stream.on("data", (chunk) => hash.update(chunk));
		stream.on("error", reject);
		stream.on("end", () => resolve(hash.digest("hex")));
	});
}

async function measureDirectoryBytes(dirPath) {
	let total = 0;
	try {
		const entries = await fsp.readdir(dirPath, { withFileTypes: true });
		for (const entry of entries) {
			const full = path.join(dirPath, entry.name);
			if (entry.isDirectory()) {
				total += await measureDirectoryBytes(full);
			} else if (entry.isFile()) {
				const st = await fsp.stat(full);
				total += st.size;
			}
		}
	} catch (err) {
		if (!err || err.code !== "ENOENT") {
			logger.warn("Failed to measure STT package directory bytes", {
				dirPath,
				error: err instanceof Error ? err.message : String(err),
			});
		}
	}
	return total;
}

class SttPackageDownloader {
	constructor(options = {}) {
		this.storageRoot = resolveSttStorageRoot(options.storageRoot);
		this.catalog = options.catalog || DEFAULT_STT_CATALOG;
		this.fetchImpl = options.fetchImpl || globalThis.fetch;
		this.activeDownloads = new Map();
		this.progressListeners = new Set();
	}

	onProgress(listener) {
		this.progressListeners.add(listener);
		return () => this.progressListeners.delete(listener);
	}

	emitProgress(payload) {
		for (const listener of this.progressListeners) {
			try {
				listener(payload);
			} catch (err) {
				logger.warn("STT download progress listener error", {
					error: err instanceof Error ? err.message : String(err),
				});
			}
		}
	}

	cancelDownload(packId) {
		const controller = this.activeDownloads.get(packId);
		if (!controller) return false;
		controller.abort(new Error("DOWNLOAD_CANCELLED_BY_USER"));
		return true;
	}

	async verifyInstalledPackage(packId) {
		const pkg = getSttPackageById(packId, this.catalog);
		if (!pkg) {
			return { installed: false, valid: false, reason: "PACKAGE_NOT_FOUND", weightsPath: null, sizeBytes: 0 };
		}
		if (typeof pkg.sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(pkg.sha256)) {
			return { installed: false, valid: false, reason: "INVALID_EXPECTED_SHA256", weightsPath: null, sizeBytes: 0 };
		}
		if (isPendingReleaseSha256(pkg.sha256)) {
			return { installed: false, valid: false, reason: "PENDING_RELEASE_SHA256", weightsPath: null, sizeBytes: 0 };
		}
		const { finalWeightsPath } = resolvePackagePaths(this.storageRoot, pkg);
		try {
			const st = await fsp.stat(finalWeightsPath);
			if (!st.isFile() || st.size === 0) {
				return { installed: false, valid: false, reason: "EMPTY_FILE", weightsPath: finalWeightsPath, sizeBytes: 0 };
			}
			const actualSha = await computeFileSha256Stream(finalWeightsPath);
			if (actualSha.toLowerCase() !== pkg.sha256.toLowerCase()) {
				return {
					installed: true,
					valid: false,
					reason: "SHA256_MISMATCH",
					weightsPath: finalWeightsPath,
					actualSha256: actualSha,
					sizeBytes: st.size,
				};
			}
			return {
				installed: true,
				valid: true,
				reason: "READY",
				weightsPath: finalWeightsPath,
				actualSha256: actualSha,
				sizeBytes: st.size,
			};
		} catch (err) {
			if (err && err.code === "ENOENT") {
				return { installed: false, valid: false, reason: "NOT_DOWNLOADED", weightsPath: null, sizeBytes: 0 };
			}
			return {
				installed: false,
				valid: false,
				reason: err instanceof Error ? err.message : String(err),
				weightsPath: null,
				sizeBytes: 0,
			};
		}
	}

	async listPackagesStatus() {
		const results = [];
		for (const pkg of this.catalog) {
			const check = await this.verifyInstalledPackage(pkg.id);
			results.push({
				...pkg,
				status: this.activeDownloads.has(pkg.id)
					? "downloading"
					: check.valid
						? "ready"
						: check.installed
							? "corrupted"
							: "not_downloaded",
				installedBytes: check.sizeBytes,
				weightsPath: check.valid ? check.weightsPath : null,
			});
		}
		return {
			storageRoot: this.storageRoot,
			excludedFromBackup: true,
			packages: results,
		};
	}

	/**
	 * Streams weights into `app_data/models/stt/.tmp/<packId>.part`, verifies SHA-256
	 * against the signed catalog, and atomically renames into `app_data/models/stt/<packId>/`.
	 */
	async downloadPackage(packId, options = {}) {
		const pkg = getSttPackageById(packId, this.catalog);
		if (!pkg) {
			throw new Error(`STT_PACKAGE_NOT_FOUND:${packId}`);
		}
		assertPermissiveLicense(pkg);
		if (typeof pkg.sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(pkg.sha256)) {
			throw new Error(`STT_INVALID_SHA256:${packId}`);
		}
		if (isPendingReleaseSha256(pkg.sha256)) {
			throw new Error(
				`STT_SHA256_PENDING_RELEASE: Package '${packId}' does not have a signed release SHA-256 checksum yet.`,
			);
		}

		if (this.activeDownloads.has(packId)) {
			throw new Error(`STT_DOWNLOAD_ALREADY_ACTIVE:${packId}`);
		}

		const { tmpDir, tmpPath, packDir, finalWeightsPath, verifiedMetaPath } = resolvePackagePaths(
			this.storageRoot,
			pkg,
		);
		await fsp.mkdir(tmpDir, { recursive: true });
		await fsp.mkdir(packDir, { recursive: true });

		const controller = new AbortController();
		this.activeDownloads.set(packId, controller);

		const resumeEnabled = options.resume !== false;
		let existingPartBytes = 0;
		if (resumeEnabled) {
			try {
				const st = await fsp.stat(tmpPath);
				if (st.isFile() && st.size > 0 && st.size < pkg.sizeBytes) {
					existingPartBytes = st.size;
				} else if (st.isFile() && st.size >= pkg.sizeBytes) {
					await fsp.rm(tmpPath, { force: true });
				}
			} catch (err) {
				if (!err || err.code !== "ENOENT") {
					logger.debug("Checking partial download failed; starting clean", {
						packId,
						error: err instanceof Error ? err.message : String(err),
					});
				}
			}
		} else {
			await fsp.rm(tmpPath, { force: true });
		}

		const candidateUrls = [
			...(options.downloadUrlOverride ? [options.downloadUrlOverride] : [pkg.cdnUrl]),
			...(Array.isArray(pkg.fallbackUrls) ? pkg.fallbackUrls : []),
		];

		let lastErr = null;
		let completed = false;
		let finalBytes = 0;

		try {
			for (const url of candidateUrls) {
				if (controller.signal.aborted) {
					throw new Error("STT_DOWNLOAD_CANCELLED");
				}
				try {
					const headers = {};
					if (existingPartBytes > 0) {
						headers.Range = `bytes=${existingPartBytes}-`;
					}
					const response = await this.fetchImpl(url, {
						method: "GET",
						headers,
						signal: controller.signal,
					});
					if (!response.ok || !response.body) {
						throw new Error(`HTTP_${response.status}_DOWNLOADING_${packId}`);
					}

					const isPartialResume = response.status === 206 && existingPartBytes > 0;
					const contentLen = Number.parseInt(response.headers.get("content-length") || "", 10);
					const totalBytes = Number.isFinite(contentLen) && contentLen > 0
						? (isPartialResume ? existingPartBytes + contentLen : contentLen)
						: pkg.sizeBytes;

					let downloadedBytes = isPartialResume ? existingPartBytes : 0;
					const writeStream = fs.createWriteStream(tmpPath, {
						flags: isPartialResume ? "a" : "w",
					});

					// Compute SHA-256 on the fly when starting from byte 0; otherwise hash full .part after finish
					const liveHash = !isPartialResume ? crypto.createHash("sha256") : null;
					const nodeReadable =
						typeof response.body.getReader === "function"
							? Readable.fromWeb(response.body)
							: response.body;

					const chunkIdleTimeoutMs = Math.max(50, Number(options.chunkIdleTimeoutMs) || 30_000);
					await new Promise((resolve, reject) => {
						let settled = false;
						let idleTimer = null;
						const clearIdle = () => {
							if (idleTimer) {
								clearTimeout(idleTimer);
								idleTimer = null;
							}
						};
						const failStream = (err) => {
							if (settled) return;
							settled = true;
							clearIdle();
							controller.signal.removeEventListener("abort", onAbort);
							nodeReadable.destroy();
							writeStream.destroy();
							reject(err);
						};
						const resetIdle = () => {
							clearIdle();
							idleTimer = setTimeout(() => {
								const timeoutErr = new Error(`STT_DOWNLOAD_IDLE_TIMEOUT:${packId}`);
								failStream(timeoutErr);
								controller.abort(timeoutErr);
							}, chunkIdleTimeoutMs);
							if (typeof idleTimer.unref === "function") idleTimer.unref();
						};
						const onAbort = () => {
							failStream(new Error("STT_DOWNLOAD_CANCELLED"));
						};
						controller.signal.addEventListener("abort", onAbort, { once: true });
						resetIdle();

						writeStream.on("error", failStream);
						nodeReadable.on("error", failStream);
						nodeReadable.on("data", (chunk) => {
							if (settled) return;
							resetIdle();
							const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
							downloadedBytes += buf.byteLength;
							if (liveHash) {
								liveHash.update(buf);
							}
							const progressPct = totalBytes > 0
								? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100))
								: 0;
							this.emitProgress({
								packId,
								status: "downloading",
								downloadedBytes,
								totalBytes: Math.max(totalBytes, downloadedBytes),
								progressPct,
							});
							if (!writeStream.write(buf)) {
								nodeReadable.pause();
								writeStream.once("drain", () => nodeReadable.resume());
							}
						});
						nodeReadable.on("end", () => {
							if (settled) return;
							clearIdle();
							controller.signal.removeEventListener("abort", onAbort);
							writeStream.end(() => {
								if (!settled) {
									settled = true;
									resolve();
								}
							});
						});
					});

					this.emitProgress({
						packId,
						status: "verifying",
						downloadedBytes,
						totalBytes: downloadedBytes,
						progressPct: 99,
					});

					const actualSha = liveHash
						? liveHash.digest("hex").toLowerCase()
						: (await computeFileSha256Stream(tmpPath)).toLowerCase();

					if (actualSha !== pkg.sha256.toLowerCase()) {
						await fsp.rm(tmpPath, { force: true });
						existingPartBytes = 0;
						const mismatchErr = new Error(
							`STT_SHA256_MISMATCH: expected ${pkg.sha256.slice(0, 12)}, got ${actualSha.slice(0, 12)}`,
						);
						this.emitProgress({
							packId,
							status: "error",
							downloadedBytes: 0,
							totalBytes: downloadedBytes,
							progressPct: 0,
							errorCode: "SHA256_MISMATCH",
						});
						throw mismatchErr;
					}

					// Atomic rename into final verified directory
					await fsp.rename(tmpPath, finalWeightsPath);
					const meta = {
						packId: pkg.id,
						engine: pkg.engine,
						license: pkg.license,
						verifiedSha256: actualSha,
						sizeBytes: downloadedBytes,
						verifiedAtIso: new Date().toISOString(),
					};
					await fsp.writeFile(verifiedMetaPath, JSON.stringify(meta, null, 2), "utf8");

					finalBytes = downloadedBytes;
					completed = true;
					this.emitProgress({
						packId,
						status: "ready",
						downloadedBytes,
						totalBytes: downloadedBytes,
						progressPct: 100,
					});
					break;
				} catch (candidateErr) {
					lastErr = candidateErr;
					const msg = candidateErr instanceof Error ? candidateErr.message : String(candidateErr);
					if (msg.includes("STT_DOWNLOAD_CANCELLED") || msg.includes("STT_SHA256_MISMATCH") || msg.includes("STT_DOWNLOAD_IDLE_TIMEOUT")) {
						throw candidateErr;
					}
					logger.warn("STT package download candidate failed; trying next mirror", {
						packId,
						url,
						error: msg,
					});
				}
			}

			if (!completed) {
				throw lastErr || new Error(`STT_DOWNLOAD_FAILED:${packId}`);
			}

			return {
				ok: true,
				packId: pkg.id,
				weightsPath: finalWeightsPath,
				sizeBytes: finalBytes,
				sha256: pkg.sha256.toLowerCase(),
			};
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			// On cancel or corruption, clean up .tmp so no corrupted leftovers stay
			if (msg.includes("STT_DOWNLOAD_CANCELLED") || msg.includes("STT_SHA256_MISMATCH") || options.cleanupTmpOnError === true) {
				await fsp.rm(tmpPath, { force: true }).catch((rmErr) => {
					logger.debug("Cleanup of partial STT download failed", {
						tmpPath,
						error: rmErr instanceof Error ? rmErr.message : String(rmErr),
					});
				});
			}
			throw err;
		} finally {
			this.activeDownloads.delete(packId);
		}
	}

	async deletePackage(packId) {
		const pkg = getSttPackageById(packId, this.catalog);
		if (!pkg) {
			return { ok: false, removed: false, freedBytes: 0 };
		}
		this.cancelDownload(packId);
		const { packDir, tmpPath } = resolvePackagePaths(this.storageRoot, pkg);
		const dirBytes = await measureDirectoryBytes(packDir);
		let tmpBytes = 0;
		try {
			const st = await fsp.stat(tmpPath);
			if (st.isFile()) tmpBytes = st.size;
		} catch (err) {
			if (!err || err.code !== "ENOENT") {
				logger.debug("Stat tmpPath skipped during delete", {
					tmpPath,
					error: err instanceof Error ? err.message : String(err),
				});
			}
		}

		await fsp.rm(packDir, { recursive: true, force: true });
		await fsp.rm(tmpPath, { force: true });

		return {
			ok: true,
			removed: dirBytes > 0 || tmpBytes > 0,
			freedBytes: dirBytes + tmpBytes,
		};
	}
}

module.exports = {
	SttPackageDownloader,
	computeFileSha256Stream,
	resolvePackagePaths,
	resolveSttStorageRoot,
};
