"use strict";

/**
 * DENTE Dental CRM — Warm LAN Standby Sync & Failover Promote Daemon (HYB-GAP-4 / HYB-03)
 *
 * Runs on a designated secondary clinic PC (`nodeRole = "warm_standby"`) with NO active write-PG18:
 * - Periodically (15-30 min) streams encrypted `DENTETB2` snapshots + incremental `DENTEMV1` deltas
 *   from the clinic Primary PC (`https://dente.local:4443` / `*.lan.dentecrm.ru:4443`).
 * - Enforces HDD throttling (`<= 15 MB/s` via `TokenBucketThrottleTransform`) and RAM/priority
 *   arbitration via `ElectronResourceLeaseArbitrator` (immediately pauses/aborts when KKT or CBCT runs).
 * - Persists state atomically (`writeJsonDurableSync`) and files via `.tmp -> fsync -> rename`.
 * - Implements `promoteToMainHost()` with monotonic `fencingEpoch += 1` to prevent split-brain
 *   if the old primary PC later comes back online.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { createDesktopLogger } = require("./desktopLogger.cjs");
const {
	DEFAULT_HDD_THROTTLE_BPS,
	ElectronResourceLeaseArbitrator,
	TokenBucketThrottleTransform,
	readJsonDurableSync,
	writeJsonDurableSync,
} = require("./zeroBrickFleetGuard.cjs");
const { saveWorkstationLocalConfig } = require("./workstationIdentityBridge.cjs");

const logger = createDesktopLogger("WarmStandbySyncDaemon");

const DEFAULT_STANDBY_SYNC_INTERVAL_MS = 15 * 60_000;
const MIN_STANDBY_SYNC_INTERVAL_MS = 5 * 60_000;
const MAX_STANDBY_SYNC_INTERVAL_MS = 30 * 60_000;
const DEFAULT_STANDBY_FETCH_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_DELTA_PAGES = 20;
const MAX_ALLOWED_DELTA_PAGES = 100;
const STANDBY_LEASE_RAM_MB = 48;
const DENTETB2_MAGIC_PREFIX = "DENTETB2";
const DENTEMV1_MAGIC_PREFIX = "DENTEMV1";
const MAX_MEDIA_DELTA_RESPONSE_BYTES = 16 * 1024 * 1024;
const BACKUP_SNAPSHOT_PATH = "/api/backup/snapshot";
const BACKUP_MEDIA_DELTA_PATH = "/api/backup/media-vault/delta";
const BACKUP_MEDIA_CHUNKS_PREFIX = "/api/backup/media-vault/chunks/";

async function readJsonResponseWithLimit(res, maxBytes = MAX_MEDIA_DELTA_RESPONSE_BYTES) {
	const rawContentLength = res.headers?.get?.("content-length");
	if (rawContentLength && /^\d+$/.test(rawContentLength.trim())) {
		const declaredLen = Number.parseInt(rawContentLength.trim(), 10);
		if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
			throw new Error(`DENTEMV1 media delta response exceeds size limit (${declaredLen} bytes)`);
		}
	}
	if (!res.body || typeof res.body.getReader !== "function") {
		const rawText = typeof res.text === "function" ? await res.text() : JSON.stringify(await res.json());
		if (Buffer.byteLength(rawText, "utf8") > maxBytes) {
			throw new Error(`DENTEMV1 media delta response exceeds size limit (${maxBytes} bytes)`);
		}
		return JSON.parse(rawText);
	}
	const reader = res.body.getReader();
	const chunks = [];
	let totalBytes = 0;
	while (true) {
		const { done, value } = await reader.read();
		if (done) break;
		const buf = Buffer.isBuffer(value) ? value : Buffer.from(value);
		totalBytes += buf.length;
		if (totalBytes > maxBytes) {
			await reader.cancel("MEDIA_DELTA_RESPONSE_TOO_LARGE").catch((cancelErr) => {
				logger.warn("Failed to cancel oversized media delta stream", {
					error: cancelErr instanceof Error ? cancelErr.message : String(cancelErr),
				});
			});
			throw new Error(`DENTEMV1 media delta response exceeds size limit (${maxBytes} bytes)`);
		}
		chunks.push(buf);
	}
	return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function resolveStandbyDir(userDataDir) {
	if (!userDataDir || typeof userDataDir !== "string") {
		throw new Error("userDataDir is required for WarmStandbySyncDaemon");
	}
	return path.join(path.resolve(userDataDir), "warm-standby");
}

function buildInitialStandbyState(primaryServerUrl = null) {
	return {
		version: 1,
		roleStatus: "standby_idle",
		primaryServerUrl: primaryServerUrl ? String(primaryServerUrl).replace(/\/+$/, "") : null,
		fencingEpoch: 1,
		fencedByPeerEpoch: null,
		splitBrainDetectedAtIso: null,
		lastSeqId: 0,
		lastDbChangeLogSeqId: 0,
		lastMediaVaultMtimeMs: 0,
		lastSnapshotPath: null,
		lastSnapshotSha256: null,
		lastSnapshotBytes: 0,
		lastSnapshotAtIso: null,
		lastMediaVaultSyncAtIso: null,
		mediaChunksSynced: 0,
		primaryReachable: false,
		consecutivePrimaryFailures: 0,
		primaryUnreachableSinceIso: null,
		promotedAtIso: null,
		promoteReason: null,
		lastError: null,
		updatedAtIso: new Date().toISOString(),
	};
}

function normalizeLoadedStandbyState(loaded, primaryServerUrl) {
	if (!loaded || typeof loaded !== "object") return buildInitialStandbyState(primaryServerUrl);
	const rawLastSeq = Number.isInteger(loaded.lastSeqId) && loaded.lastSeqId >= 0 ? loaded.lastSeqId : 0;
	const hasExplicitMedia =
		Number.isInteger(loaded.lastMediaVaultMtimeMs) && loaded.lastMediaVaultMtimeMs >= 0;
	const hasExplicitDb =
		Number.isInteger(loaded.lastDbChangeLogSeqId) && loaded.lastDbChangeLogSeqId >= 0;
	const looksLikeLegacyMtimeMs = !hasExplicitMedia && !hasExplicitDb && rawLastSeq >= 1_000_000_000_000;
	const lastMediaVaultMtimeMs = hasExplicitMedia
		? loaded.lastMediaVaultMtimeMs
		: looksLikeLegacyMtimeMs
			? rawLastSeq
			: 0;
	const lastDbChangeLogSeqId = hasExplicitDb
		? loaded.lastDbChangeLogSeqId
		: looksLikeLegacyMtimeMs
			? 0
			: rawLastSeq;
	return {
		...buildInitialStandbyState(primaryServerUrl),
		...loaded,
		lastMediaVaultMtimeMs,
		lastDbChangeLogSeqId,
		lastSeqId: lastDbChangeLogSeqId,
	};
}

function checkFencingEpochConflict(localEpoch, peerEpoch) {
	const local = Number.isInteger(localEpoch) ? localEpoch : 1;
	const peer = Number.isInteger(peerEpoch) ? peerEpoch : 1;
	if (peer > local) {
		return {
			fenced: true,
			action: "standby_reconcile",
			code: "SPLIT_BRAIN_FENCED",
			localEpoch: local,
			peerEpoch: peer,
		};
	}
	return {
		fenced: false,
		action: "continue",
		code: "EPOCH_OK",
		localEpoch: local,
		peerEpoch: peer,
	};
}

function toNodeReadable(body) {
	if (!body) return Readable.from([]);
	if (typeof body.pipe === "function") return body;
	if (typeof body.getReader === "function") {
		return Readable.fromWeb(body);
	}
	if (Buffer.isBuffer(body) || typeof body === "string" || body instanceof Uint8Array) {
		return Readable.from([Buffer.from(body)]);
	}
	return Readable.from([]);
}

async function computeFileSha256Stream(filePath) {
	const hash = crypto.createHash("sha256");
	await new Promise((resolve, reject) => {
		const rs = fs.createReadStream(filePath);
		rs.on("data", (chunk) => hash.update(chunk));
		rs.on("error", reject);
		rs.on("end", resolve);
	});
	return hash.digest("hex");
}

async function fetchWithLinkedTimeout(fetchFn, url, init, parentSignal, timeoutMs) {
	const reqController = new AbortController();
	const onParentAbort = () => reqController.abort(parentSignal?.reason);
	if (parentSignal) {
		if (parentSignal.aborted) {
			reqController.abort(parentSignal.reason);
		} else {
			parentSignal.addEventListener("abort", onParentAbort, { once: true });
		}
	}
	const timer = setTimeout(
		() => reqController.abort(new Error(`WARM_STANDBY_HTTP_TIMEOUT (${timeoutMs}ms)`)),
		Math.max(50, Number(timeoutMs) || DEFAULT_STANDBY_FETCH_TIMEOUT_MS),
	);
	if (typeof timer.unref === "function") timer.unref();
	try {
		return await fetchFn(url, { ...init, signal: reqController.signal });
	} finally {
		clearTimeout(timer);
		if (parentSignal) {
			parentSignal.removeEventListener("abort", onParentAbort);
		}
	}
}

function resolveSafeSameOriginUrl(rawUrl, primaryUrl, fallbackPath, label = "endpoint") {
	const primaryParsed = new URL(primaryUrl);
	if (primaryParsed.protocol !== "http:" && primaryParsed.protocol !== "https:") {
		throw new Error(`Unsupported primaryServerUrl protocol: ${primaryParsed.protocol}`);
	}
	const fallbackUrl = `${primaryUrl}${fallbackPath}`;
	if (typeof rawUrl !== "string" || !rawUrl.trim()) {
		return fallbackUrl;
	}
	const resolved = new URL(rawUrl.trim(), `${primaryUrl}/`);
	if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
		throw new Error(`Refusing non-HTTP ${label}: ${resolved.protocol}`);
	}
	if (resolved.origin !== primaryParsed.origin) {
		throw new Error(
			`Refusing cross-origin ${label} (expected ${primaryParsed.origin}, got ${resolved.origin})`,
		);
	}
	if (resolved.username || resolved.password) {
		throw new Error(`Refusing ${label} with embedded credentials`);
	}
	return resolved.toString();
}

function resolveSafeMediaChunkUrl(rawDownloadUrl, primaryUrl, fallbackSha256) {
	return resolveSafeSameOriginUrl(
		rawDownloadUrl,
		primaryUrl,
		`${BACKUP_MEDIA_CHUNKS_PREFIX}${encodeURIComponent(fallbackSha256)}`,
		"media chunk downloadUrl",
	);
}

/**
 * Builds and validates a same-origin URL for `GET /api/backup/media-vault/delta`.
 * Single SSOT for both initial pull and `hasMore` cursor pagination so query params
 * (`sinceSeq`, `limit`) never drift and cross-origin/credentialed URLs fail closed.
 */
function buildMediaVaultDeltaUrl({
	primaryUrl,
	sinceSeq = 0,
	rawEndpoint = null,
	overwriteSinceSeq = false,
	limit = null,
}) {
	const safeSinceSeq = Number.isInteger(sinceSeq) && sinceSeq >= 0 ? sinceSeq : 0;
	const parsedLimit = limit !== null && limit !== undefined ? Number.parseInt(String(limit), 10) : Number.NaN;
	const validLimit = Number.isInteger(parsedLimit) && parsedLimit >= 1 && parsedLimit <= 1000 ? parsedLimit : null;
	const params = new URLSearchParams();
	params.set("sinceSeq", String(safeSinceSeq));
	if (validLimit !== null) {
		params.set("limit", String(validLimit));
	}
	const fallbackPath = `${BACKUP_MEDIA_DELTA_PATH}?${params.toString()}`;
	const safeUrl = resolveSafeSameOriginUrl(rawEndpoint, primaryUrl, fallbackPath, "mediaDeltaEndpoint");
	if (typeof rawEndpoint !== "string" || !rawEndpoint.trim()) {
		return safeUrl;
	}
	const parsed = new URL(safeUrl);
	parsed.hash = "";
	if (overwriteSinceSeq || !parsed.searchParams.has("sinceSeq")) {
		parsed.searchParams.set("sinceSeq", String(safeSinceSeq));
	}
	if (validLimit !== null && !parsed.searchParams.has("limit")) {
		parsed.searchParams.set("limit", String(validLimit));
	}
	return parsed.toString();
}

function resolveMaxDeltaPages(rawValue) {
	const parsed = Number.parseInt(String(rawValue ?? DEFAULT_MAX_DELTA_PAGES), 10);
	if (!Number.isFinite(parsed) || parsed <= 0) {
		return DEFAULT_MAX_DELTA_PAGES;
	}
	return Math.max(1, Math.min(MAX_ALLOWED_DELTA_PAGES, parsed));
}

async function streamToAtomicFile({
	readable,
	targetPath,
	throttleBytesPerSec,
	signal,
	expectedMagicPrefix = null,
	expectedSha256 = null,
}) {
	await fsp.mkdir(path.dirname(targetPath), { recursive: true });
	const tmpPath = `${targetPath}.tmp-${process.pid}-${crypto.randomBytes(6).toString("hex")}`;
	const hash = crypto.createHash("sha256");
	const throttle = new TokenBucketThrottleTransform({
		bytesPerSec: Math.min(DEFAULT_HDD_THROTTLE_BPS, Math.max(64 * 1024, throttleBytesPerSec || DEFAULT_HDD_THROTTLE_BPS)),
	});
	const magicBuf = expectedMagicPrefix ? Buffer.from(expectedMagicPrefix, "ascii") : null;
	let headerSample = Buffer.alloc(0);
	let totalBytes = 0;

	const writeStream = fs.createWriteStream(tmpPath, { mode: 0o600 });
	throttle.on("data", (chunk) => {
		const bufChunk = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
		totalBytes += bufChunk.length;
		hash.update(bufChunk);
		if (magicBuf && headerSample.length < magicBuf.length) {
			const needed = magicBuf.length - headerSample.length;
			headerSample = Buffer.concat([headerSample, bufChunk.subarray(0, needed)]);
		}
	});

	try {
		await pipeline(readable, throttle, writeStream, ...(signal ? [{ signal }] : []));
		const actualSha256 = hash.digest("hex");

		// Verify magic header & SHA-256 BEFORE rename so a corrupted download NEVER destroys the last known-good failover snapshot on disk.
		if (magicBuf) {
			if (totalBytes < magicBuf.length) {
				throw new Error(`Invalid ${expectedMagicPrefix} payload: file too small`);
			}
			if (!headerSample.subarray(0, magicBuf.length).equals(magicBuf)) {
				throw new Error(`Invalid ${expectedMagicPrefix} payload: missing magic prefix`);
			}
		}
		if (expectedSha256 && actualSha256 !== expectedSha256.trim().toLowerCase()) {
			throw new Error(`${expectedMagicPrefix || "BACKUP"} SHA-256 mismatch (expected ${expectedSha256}, got ${actualSha256})`);
		}

		const fd = await fsp.open(tmpPath, "r+");
		try {
			await fd.sync();
		} finally {
			await fd.close();
		}
		await fsp.rename(tmpPath, targetPath);
		return {
			bytes: totalBytes,
			sha256: actualSha256,
			targetPath,
		};
	} catch (err) {
		try {
			if (fs.existsSync(tmpPath)) {
				await fsp.unlink(tmpPath);
			}
		} catch (cleanupErr) {
			logger.warn("Failed to remove partial warm standby temp file", {
				tmpPath,
				error: cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr),
			});
		}
		throw err;
	}
}

function createWarmStandbySyncDaemon(options = {}) {
	const standbyDir = resolveStandbyDir(options.userDataDir);
	const statePath = path.join(standbyDir, "state.json");
	const mediaDir = path.join(standbyDir, "media-vault");
	const snapshotPath = path.join(standbyDir, "latest.dentetb2");

	const resourceArbitrator = options.resourceArbitrator || new ElectronResourceLeaseArbitrator();
	const diskSentinel = options.diskSentinel || null;
	const fetchFn = options.fetchFn || globalThis.fetch;
	const throttleBytesPerSec = Math.min(
		DEFAULT_HDD_THROTTLE_BPS,
		Number(options.throttleBytesPerSec) || DEFAULT_HDD_THROTTLE_BPS,
	);
	const intervalMs = options.allowShortIntervalForTest
		? Math.max(50, Number(options.intervalMs) || DEFAULT_STANDBY_SYNC_INTERVAL_MS)
		: Math.min(
				MAX_STANDBY_SYNC_INTERVAL_MS,
				Math.max(MIN_STANDBY_SYNC_INTERVAL_MS, Number(options.intervalMs) || DEFAULT_STANDBY_SYNC_INTERVAL_MS),
			);

	const getPrimaryServerUrl = () => {
		const raw = typeof options.primaryServerUrl === "function" ? options.primaryServerUrl() : options.primaryServerUrl;
		return raw ? String(raw).replace(/\/+$/, "") : null;
	};
	const getAuthToken = () => {
		const raw = typeof options.authToken === "function" ? options.authToken() : options.authToken;
		return typeof raw === "string" ? raw.trim() : "";
	};

	let state = normalizeLoadedStandbyState(readJsonDurableSync(statePath), getPrimaryServerUrl());
	let timer = null;
	let loopRunning = false;
	let isSyncing = false;
	let activeAbortController = null;

	function persistState(patch) {
		state = {
			...state,
			...patch,
			updatedAtIso: new Date().toISOString(),
		};
		writeJsonDurableSync(statePath, state);
		if (typeof options.onStatusChange === "function") {
			try {
				options.onStatusChange(getStatus());
			} catch (err) {
				logger.warn("Warm standby status listener threw", {
					error: err instanceof Error ? err.message : String(err),
				});
			}
		}
		return state;
	}

	function getStatus() {
		const hasSnapshotOnDisk = Boolean(state.lastSnapshotPath && fs.existsSync(state.lastSnapshotPath));
		return {
			...state,
			standbyDir,
			statePath,
			running: loopRunning || Boolean(timer),
			isSyncing,
			throttleBytesPerSec,
			intervalMs,
			canPromote: hasSnapshotOnDisk && state.roleStatus !== "promoted_main_host",
		};
	}

	function buildAuthHeaders() {
		const headers = { "x-dente-standby-epoch": String(state.fencingEpoch) };
		const token = getAuthToken();
		if (token) headers.Authorization = `Bearer ${token}`;
		return headers;
	}

	async function syncOnce(overrides = {}) {
		if (isSyncing) {
			return { ok: false, skipped: true, reason: "sync_already_in_progress", status: getStatus() };
		}
		if (state.roleStatus === "promoted_main_host") {
			return { ok: false, skipped: true, reason: "already_promoted_main_host", status: getStatus() };
		}

		const primaryUrl = (overrides.primaryServerUrl || getPrimaryServerUrl() || state.primaryServerUrl || "").replace(/\/+$/, "");
		if (!primaryUrl) {
			persistState({ roleStatus: "standby_idle", lastError: "primary_server_url_missing" });
			return { ok: false, reason: "primary_server_url_missing", status: getStatus() };
		}

		if (diskSentinel && typeof diskSentinel.shouldPauseHeavyTasks === "function" && diskSentinel.shouldPauseHeavyTasks()) {
			persistState({ roleStatus: "paused_low_disk", lastError: "low_disk_space" });
			return { ok: false, paused: true, reason: "low_disk_space", status: getStatus() };
		}

		const abortController = new AbortController();
		let evictedByHigherPriority = false;
		const lease = resourceArbitrator.acquire({
			workload: "backup_vault",
			holderId: "warm_standby_sync",
			requestedRamMb: STANDBY_LEASE_RAM_MB,
			ttlMs: 10 * 60_000,
			onEvict: () => {
				evictedByHigherPriority = true;
				abortController.abort(new Error("PREEMPTED_BY_PRIORITY_WORKLOAD"));
			},
		});

		if (!lease.granted) {
			persistState({ roleStatus: "paused_for_priority_workload", lastError: lease.reason });
			return { ok: false, paused: true, reason: lease.reason, status: getStatus() };
		}

		isSyncing = true;
		activeAbortController = abortController;
		persistState({ roleStatus: "syncing", primaryServerUrl: primaryUrl, lastError: null });

		try {
			const headers = buildAuthHeaders();
			const requestTimeoutMs = Number(overrides.requestTimeoutMs || options.requestTimeoutMs) || DEFAULT_STANDBY_FETCH_TIMEOUT_MS;
			const snapEndpoint = resolveSafeSameOriginUrl(
				overrides.snapshotEndpoint,
				primaryUrl,
				BACKUP_SNAPSHOT_PATH,
				"snapshotEndpoint",
			);
			const snapRes = await fetchWithLinkedTimeout(
				fetchFn,
				snapEndpoint,
				{ method: "GET", headers },
				abortController.signal,
				requestTimeoutMs,
			);

			const peerEpochHeader = snapRes.headers?.get?.("x-dente-fencing-epoch");
			if (peerEpochHeader) {
				const peerEpoch = Number.parseInt(peerEpochHeader, 10);
				const epochCheck = checkFencingEpochConflict(state.fencingEpoch, peerEpoch);
				if (epochCheck.fenced) {
					const localEpoch = state.fencingEpoch;
					if (snapRes.body && typeof snapRes.body.cancel === "function") {
						await snapRes.body.cancel().catch((cancelErr) => {
							logger.warn("Failed to cancel snapshot stream after split-brain fence", {
								error: cancelErr instanceof Error ? cancelErr.message : String(cancelErr),
							});
						});
					}
					persistState({
						roleStatus: "standby_reconcile",
						fencedByPeerEpoch: peerEpoch,
						splitBrainDetectedAtIso: new Date().toISOString(),
						lastError: "SPLIT_BRAIN_FENCED",
					});
					logger.warn("Split-brain epoch mismatch detected; refusing silent epoch overwrite", {
						localEpoch,
						peerEpoch,
					});
					return {
						ok: false,
						fenced: true,
						code: "SPLIT_BRAIN_FENCED",
						localEpoch,
						peerEpoch,
						status: getStatus(),
					};
				}
			}

			const dbSeqHeader = snapRes.headers?.get?.("x-dente-db-change-log-seq-id");
			let nextDbChangeLogSeqId = Number.isInteger(state.lastDbChangeLogSeqId) ? state.lastDbChangeLogSeqId : 0;
			if (dbSeqHeader && /^\d+$/.test(dbSeqHeader.trim())) {
				const parsedDbSeq = Number.parseInt(dbSeqHeader.trim(), 10);
				if (Number.isSafeInteger(parsedDbSeq) && parsedDbSeq > nextDbChangeLogSeqId) {
					nextDbChangeLogSeqId = parsedDbSeq;
				}
			}

			if (!snapRes.ok) {
				throw new Error(`Snapshot pull failed: HTTP ${snapRes.status}`);
			}

			const expectedSha256 = snapRes.headers?.get?.("x-dente-snapshot-sha256")?.trim().toLowerCase() || null;
			const streamed = await streamToAtomicFile({
				readable: toNodeReadable(snapRes.body),
				targetPath: snapshotPath,
				throttleBytesPerSec,
				signal: abortController.signal,
				expectedMagicPrefix: DENTETB2_MAGIC_PREFIX,
				expectedSha256,
			});

			// Pull incremental DENTEMV1 media vault delta manifest & chunks (bounded hasMore pagination)
			let mediaChunksSynced = state.mediaChunksSynced;
			let nextMediaVaultMtimeMs = Number.isInteger(state.lastMediaVaultMtimeMs) ? state.lastMediaVaultMtimeMs : 0;
			let mediaSyncedAtIso = state.lastMediaVaultSyncAtIso;
			let deltaPagesFetched = 0;
			let deltaHasMore = false;
			let mediaDeltaDegraded = false;
			let mediaDeltaError = null;
			const maxDeltaPages = resolveMaxDeltaPages(overrides.maxDeltaPages ?? options.maxDeltaPages);
			let deltaEndpoint = buildMediaVaultDeltaUrl({
				primaryUrl,
				sinceSeq: nextMediaVaultMtimeMs,
				rawEndpoint: overrides.mediaDeltaEndpoint,
				limit: overrides.deltaLimit ?? options.deltaLimit,
			});
			try {
				for (let page = 0; page < maxDeltaPages; page += 1) {
					if (evictedByHigherPriority || abortController.signal.aborted) {
						throw new Error("WARM_STANDBY_DELTA_ABORTED");
					}
					const pageStartMediaSeq = nextMediaVaultMtimeMs;
					const deltaRes = await fetchWithLinkedTimeout(
						fetchFn,
						deltaEndpoint,
						{ method: "GET", headers },
						abortController.signal,
						requestTimeoutMs,
					);
					if (!deltaRes.ok) {
						mediaDeltaDegraded = true;
						mediaDeltaError = `DENTEMV1 media delta failed: HTTP ${deltaRes.status}`;
						logger.warn("DENTEMV1 media delta request failed", {
							status: deltaRes.status,
							page,
							sinceSeq: pageStartMediaSeq,
						});
						break;
					}
					const deltaJson = await readJsonResponseWithLimit(deltaRes, MAX_MEDIA_DELTA_RESPONSE_BYTES);
					const items = Array.isArray(deltaJson?.items) ? deltaJson.items : [];
					for (const item of items) {
						if (evictedByHigherPriority || abortController.signal.aborted) {
							throw new Error("WARM_STANDBY_DELTA_ABORTED");
						}
						if (!item || typeof item.sha256 !== "string" || !/^[a-f0-9]{16,64}$/i.test(item.sha256)) continue;
						const expectedChunkSha = item.sha256.toLowerCase();
						const chunkTarget = path.join(mediaDir, `${expectedChunkSha}.dentemv1`);
						if (fs.existsSync(chunkTarget)) continue;
						const chunkUrl = resolveSafeMediaChunkUrl(item.downloadUrl, primaryUrl, item.sha256);
						const chunkRes = await fetchWithLinkedTimeout(
							fetchFn,
							chunkUrl,
							{ method: "GET", headers },
							abortController.signal,
							requestTimeoutMs,
						);
						if (!chunkRes.ok) {
							throw new Error(`DENTEMV1 chunk ${item.sha256} failed: HTTP ${chunkRes.status}`);
						}
						const mediaHeaderSha = chunkRes.headers?.get?.("x-dente-media-sha256")?.trim().toLowerCase() || "";
						if (mediaHeaderSha && mediaHeaderSha !== expectedChunkSha) {
							throw new Error(`DENTEMV1 chunk sha256 mismatch (expected ${expectedChunkSha}, got ${mediaHeaderSha})`);
						}
						const blobShaHeader = chunkRes.headers?.get?.("x-dente-media-blob-sha256")?.trim().toLowerCase() || "";
						const expectedStreamSha256 = /^[a-f0-9]{64}$/.test(blobShaHeader)
							? blobShaHeader
							: expectedChunkSha.length === 64
								? expectedChunkSha
								: null;
						await streamToAtomicFile({
							readable: toNodeReadable(chunkRes.body),
							targetPath: chunkTarget,
							throttleBytesPerSec,
							signal: abortController.signal,
							expectedMagicPrefix: DENTEMV1_MAGIC_PREFIX,
							expectedSha256: expectedStreamSha256,
						});
						mediaChunksSynced += 1;
					}
					const candidateDbSeq = Number.isInteger(deltaJson?.currentDbChangeLogSeqId)
						? deltaJson.currentDbChangeLogSeqId
						: null;
					if (candidateDbSeq !== null && candidateDbSeq > nextDbChangeLogSeqId) {
						nextDbChangeLogSeqId = candidateDbSeq;
					}
					const rawCandidateMediaSeq = deltaJson?.nextMediaVaultMtimeMs ?? deltaJson?.nextSeqId;
					const candidateNextMediaSeq = Number.isInteger(rawCandidateMediaSeq) ? rawCandidateMediaSeq : null;
					if (candidateNextMediaSeq !== null && candidateNextMediaSeq >= nextMediaVaultMtimeMs) {
						nextMediaVaultMtimeMs = candidateNextMediaSeq;
					}
					mediaSyncedAtIso = new Date().toISOString();
					deltaPagesFetched += 1;
					if (deltaJson?.hasMore !== true) {
						deltaHasMore = false;
						break;
					}
					deltaHasMore = true;
					if (candidateNextMediaSeq === null || candidateNextMediaSeq <= pageStartMediaSeq) {
						logger.warn("DENTEMV1 media delta cursor did not advance; stopping pagination", {
							page,
							pageStartSeq: pageStartMediaSeq,
							reportedNextSeqId: rawCandidateMediaSeq ?? null,
						});
						break;
					}
					if (page === maxDeltaPages - 1) {
						logger.warn("DENTEMV1 media delta reached maxDeltaPages cap for this sync cycle", {
							maxDeltaPages,
							lastMediaVaultMtimeMs: nextMediaVaultMtimeMs,
						});
						break;
					}
					deltaEndpoint = buildMediaVaultDeltaUrl({
						primaryUrl,
						sinceSeq: nextMediaVaultMtimeMs,
						rawEndpoint: deltaEndpoint,
						overwriteSinceSeq: true,
					});
				}
			} catch (mediaErr) {
				if (evictedByHigherPriority || abortController.signal.aborted) {
					throw mediaErr;
				}
				mediaDeltaDegraded = true;
				mediaDeltaError = mediaErr instanceof Error ? mediaErr.message : String(mediaErr);
				logger.warn("Incremental DENTEMV1 delta pull deferred", {
					error: mediaDeltaError,
				});
			}

			const nextFailures = mediaDeltaDegraded ? state.consecutivePrimaryFailures + 1 : 0;
			persistState({
				roleStatus: mediaDeltaDegraded ? "degraded" : "standby_idle",
				lastSnapshotPath: snapshotPath,
				lastSnapshotSha256: streamed.sha256,
				lastSnapshotBytes: streamed.bytes,
				lastSnapshotAtIso: new Date().toISOString(),
				lastMediaVaultSyncAtIso: mediaSyncedAtIso,
				mediaChunksSynced,
				lastDbChangeLogSeqId: nextDbChangeLogSeqId,
				lastMediaVaultMtimeMs: nextMediaVaultMtimeMs,
				lastSeqId: nextDbChangeLogSeqId,
				primaryReachable: true,
				consecutivePrimaryFailures: nextFailures,
				primaryUnreachableSinceIso: mediaDeltaDegraded
					? (state.primaryUnreachableSinceIso || null)
					: null,
				lastError: mediaDeltaDegraded ? mediaDeltaError : null,
			});

			return {
				ok: !mediaDeltaDegraded,
				...(mediaDeltaDegraded
					? {
							mediaDeltaDegraded: true,
							error: mediaDeltaError,
						}
					: {}),
				snapshotBytes: streamed.bytes,
				snapshotSha256: streamed.sha256,
				mediaChunksSynced,
				lastSeqId: nextDbChangeLogSeqId,
				lastDbChangeLogSeqId: nextDbChangeLogSeqId,
				lastMediaVaultMtimeMs: nextMediaVaultMtimeMs,
				deltaPagesFetched,
				deltaHasMore,
				status: getStatus(),
			};
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			if (evictedByHigherPriority) {
				persistState({
					roleStatus: "paused_for_priority_workload",
					lastError: "preempted_by_priority_workload",
				});
				return { ok: false, paused: true, reason: "preempted_by_priority_workload", status: getStatus() };
			}
			const failures = state.consecutivePrimaryFailures + 1;
			persistState({
				roleStatus: "error",
				primaryReachable: false,
				consecutivePrimaryFailures: failures,
				primaryUnreachableSinceIso: state.primaryUnreachableSinceIso || new Date().toISOString(),
				lastError: msg,
			});
			logger.warn("Warm LAN standby sync cycle failed", { error: msg, failures });
			return { ok: false, error: msg, status: getStatus() };
		} finally {
			isSyncing = false;
			activeAbortController = null;
			const leaseIdToRelease = lease?.lease?.leaseId ?? lease?.leaseId;
			if (leaseIdToRelease) {
				resourceArbitrator.release(leaseIdToRelease);
			}
		}
	}

	async function promoteToMainHost(promoteOptions = {}) {
		if (!state.lastSnapshotPath || !fs.existsSync(state.lastSnapshotPath)) {
			return {
				ok: false,
				code: "NO_VALID_STANDBY_SNAPSHOT",
				error: "Нет локальной резервной копии DENTETB2 для аварийного переключения.",
			};
		}

		const actualSha = await computeFileSha256Stream(state.lastSnapshotPath);
		if (state.lastSnapshotSha256 && actualSha !== state.lastSnapshotSha256) {
			return {
				ok: false,
				code: "STANDBY_SNAPSHOT_CORRUPTED",
				error: "Контрольная сумма резервной копии DENTETB2 не совпадает — переключение заблокировано.",
			};
		}

		stop();
		const nextEpoch = (Number.isInteger(state.fencingEpoch) ? state.fencingEpoch : 1) + 1;
		const promoteReason = String(promoteOptions.reason || "primary_host_unavailable");
		const promotedAtIso = new Date().toISOString();

		const saveConfigFn = promoteOptions.saveWorkstationConfigFn || saveWorkstationLocalConfig;
		const savedConfig = await saveConfigFn(
			{
				nodeRole: "server_host",
				fencingEpoch: nextEpoch,
				clinicServerUrl: null,
			},
			{ userDataDir: options.userDataDir },
		);

		let restoreResult = null;
		if (typeof promoteOptions.restoreSnapshotFn === "function") {
			restoreResult = await promoteOptions.restoreSnapshotFn({
				snapshotPath: state.lastSnapshotPath,
				snapshotSha256: actualSha,
				mediaDir,
				fencingEpoch: nextEpoch,
			});
		}

		let serverHostResult = null;
		if (typeof promoteOptions.startServerHostFn === "function") {
			serverHostResult = await promoteOptions.startServerHostFn({
				nodeRole: "server_host",
				fencingEpoch: nextEpoch,
				userDataDir: options.userDataDir,
			});
		}

		persistState({
			roleStatus: "promoted_main_host",
			fencingEpoch: nextEpoch,
			promotedAtIso,
			promoteReason,
			lastError: null,
		});

		logger.info("Warm LAN Standby promoted to Main Host", {
			fencingEpoch: nextEpoch,
			snapshotPath: state.lastSnapshotPath,
			promoteReason,
		});

		return {
			ok: true,
			fencingEpoch: nextEpoch,
			previousEpoch: nextEpoch - 1,
			snapshotPath: state.lastSnapshotPath,
			snapshotSha256: actualSha,
			workstationConfig: savedConfig?.config || null,
			restoreResult,
			serverHostResult,
			status: getStatus(),
		};
	}

	function scheduleNextSync() {
		if (!loopRunning) return;
		if (timer) {
			clearTimeout(timer);
			timer = null;
		}
		const failures = Math.max(0, Number(state.consecutivePrimaryFailures) || 0);
		let delayMs = intervalMs;
		if (failures > 0) {
			const expFactor = Math.pow(2, Math.min(6, failures - 1));
			const maxDelay = Math.max(intervalMs, MAX_STANDBY_SYNC_INTERVAL_MS);
			const rawDelay = Math.min(maxDelay, intervalMs * expFactor);
			const jitterUnit = crypto.randomBytes(2).readUInt16BE(0) / 0xffff;
			delayMs = Math.max(50, Math.round(rawDelay * (0.85 + jitterUnit * 0.3)));
		}
		timer = setTimeout(async () => {
			timer = null;
			if (!loopRunning) return;
			await syncOnce();
			scheduleNextSync();
		}, delayMs);
		if (typeof timer.unref === "function") timer.unref();
	}

	function start() {
		if (loopRunning) return;
		loopRunning = true;
		scheduleNextSync();
	}

	function stop() {
		loopRunning = false;
		if (timer) {
			clearTimeout(timer);
			timer = null;
		}
		if (activeAbortController) {
			activeAbortController.abort(new Error("WARM_STANDBY_DAEMON_STOPPED"));
			activeAbortController = null;
		}
	}

	return {
		start,
		stop,
		syncOnce,
		promoteToMainHost,
		getStatus,
		checkFencingEpochConflict: (peerEpoch) => checkFencingEpochConflict(state.fencingEpoch, peerEpoch),
	};
}

module.exports = {
	BACKUP_SNAPSHOT_PATH,
	BACKUP_MEDIA_DELTA_PATH,
	BACKUP_MEDIA_CHUNKS_PREFIX,
	DEFAULT_MAX_DELTA_PAGES,
	MAX_ALLOWED_DELTA_PAGES,
	DEFAULT_STANDBY_SYNC_INTERVAL_MS,
	MIN_STANDBY_SYNC_INTERVAL_MS,
	MAX_STANDBY_SYNC_INTERVAL_MS,
	STANDBY_LEASE_RAM_MB,
	checkFencingEpochConflict,
	buildMediaVaultDeltaUrl,
	resolveSafeMediaChunkUrl,
	createWarmStandbySyncDaemon,
};
