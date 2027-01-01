"use strict";

/**
 * DENTE Dental CRM — Warm LAN Standby Daemon (`H-67` / `HYB-GAP-4`)
 *
 * Composes `../warmStandbySyncDaemon.cjs` (DENTETB2 + DENTEMV1 streaming, SHA-256,
 * HDD throttling <= 15 MB/s, ResourceLeaseArbitrator, atomic write, local promote)
 * and adds:
 * - Exponential backoff with jitter on primary host failures (safe AbortController + unref timers).
 * - Ed25519 / custom signature verification on `x-dente-snapshot-signature` before overwriting disk snapshot.
 * - Cluster heartbeat (`POST /api/network/lan-standby/heartbeat`) with split-brain fencing guard
 *   and remote cluster failover promote (`POST /api/network/lan-standby/promote`).
 */

const crypto = require("node:crypto");
const { createDesktopLogger } = require("../desktopLogger.cjs");
const { generateUuidV7 } = require("../zeroBrickFleetGuard.cjs");
const {
	BACKUP_SNAPSHOT_PATH,
	BACKUP_MEDIA_DELTA_PATH,
	BACKUP_MEDIA_CHUNKS_PREFIX,
	DEFAULT_STANDBY_SYNC_INTERVAL_MS,
	MAX_STANDBY_SYNC_INTERVAL_MS,
	MIN_STANDBY_SYNC_INTERVAL_MS,
	STANDBY_LEASE_RAM_MB,
	checkFencingEpochConflict,
	createWarmStandbySyncDaemon,
} = require("../warmStandbySyncDaemon.cjs");

const logger = createDesktopLogger("WarmLanStandbyDaemon");

const STANDBY_NODE_ID_HEADER = "x-dente-standby-node-id";
const STANDBY_TIMESTAMP_HEADER = "x-dente-standby-timestamp";
const STANDBY_NONCE_HEADER = "x-dente-standby-nonce";
const STANDBY_SIGNATURE_HEADER = "x-dente-standby-signature";
const EMPTY_SHA256_HEX = crypto.createHash("sha256").update(Buffer.alloc(0)).digest("hex");

function computeStandbyBodySha256Hex(rawBody) {
	if (rawBody === undefined || rawBody === null) {
		return EMPTY_SHA256_HEX;
	}
	return crypto.createHash("sha256").update(rawBody).digest("hex");
}

function extractPathWithQuery(rawUrl) {
	const parsed = new URL(String(rawUrl));
	return `${parsed.pathname}${parsed.search}`;
}

function buildStandbyCanonicalString(params) {
	return [
		String(params.method || "GET").toUpperCase(),
		params.pathWithQuery,
		params.organizationId || "",
		params.nodeId,
		params.timestamp,
		params.nonce,
		params.bodySha256Hex,
	].join("\n");
}

function signStandbyRequest({
	secret,
	method,
	pathWithQuery,
	organizationId = "",
	nodeId,
	timestampSec,
	nonce,
	rawBody,
}) {
	const timestamp = String(Math.trunc(timestampSec));
	const normalizedMethod = String(method || "GET").toUpperCase();
	const bodySha256Hex =
		normalizedMethod === "GET" || normalizedMethod === "HEAD"
			? EMPTY_SHA256_HEX
			: computeStandbyBodySha256Hex(rawBody);
	const canonical = buildStandbyCanonicalString({
		method: normalizedMethod,
		pathWithQuery,
		organizationId: organizationId || "",
		nodeId,
		timestamp,
		nonce,
		bodySha256Hex,
	});
	const digest = crypto
		.createHmac("sha256", secret)
		.update(canonical, "utf8")
		.digest("base64url");
	return {
		[STANDBY_NODE_ID_HEADER]: nodeId,
		[STANDBY_TIMESTAMP_HEADER]: timestamp,
		[STANDBY_NONCE_HEADER]: nonce,
		[STANDBY_SIGNATURE_HEADER]: `sha256=${digest}`,
		...(organizationId ? { "x-dente-organization-id": organizationId } : {}),
	};
}

function copyHeadersWithoutAuth(rawHeaders) {
	const out = {};
	if (!rawHeaders) return out;
	if (typeof rawHeaders.forEach === "function") {
		rawHeaders.forEach((value, key) => {
			if (String(key).toLowerCase() !== "authorization") {
				out[key] = value;
			}
		});
		return out;
	}
	if (Array.isArray(rawHeaders)) {
		for (const entry of rawHeaders) {
			if (Array.isArray(entry) && entry.length >= 2 && String(entry[0]).toLowerCase() !== "authorization") {
				out[entry[0]] = entry[1];
			}
		}
		return out;
	}
	for (const [key, value] of Object.entries(rawHeaders)) {
		if (String(key).toLowerCase() !== "authorization" && value !== undefined) {
			out[key] = value;
		}
	}
	return out;
}

const DEFAULT_BACKOFF_BASE_MS = 15_000;
const DEFAULT_BACKOFF_MAX_MS = 15 * 60_000;
const DEFAULT_HTTP_TIMEOUT_MS = 10_000;

/**
 * Computes exponential backoff delay with optional bounded jitter.
 */
function computeBackoffDelayMs({
	consecutiveFailures,
	baseIntervalMs = DEFAULT_STANDBY_SYNC_INTERVAL_MS,
	minBackoffMs = DEFAULT_BACKOFF_BASE_MS,
	maxBackoffMs = DEFAULT_BACKOFF_MAX_MS,
	jitterRatio = 0.2,
	randomFn = Math.random,
}) {
	if (!Number.isFinite(consecutiveFailures) || consecutiveFailures <= 0) {
		return Math.max(10, Math.trunc(baseIntervalMs));
	}
	const expFactor = Math.pow(2, Math.min(10, Math.trunc(consecutiveFailures) - 1));
	const rawDelay = Math.min(maxBackoffMs, Math.max(10, Math.trunc(minBackoffMs * expFactor)));
	const safeJitter = Math.max(0, Math.min(0.5, Number(jitterRatio) || 0));
	if (safeJitter === 0) return rawDelay;
	const rand = Number(randomFn());
	const centered = Number.isFinite(rand) ? (rand * 2 - 1) * safeJitter : 0;
	return Math.max(10, Math.round(rawDelay * (1 + centered)));
}

/**
 * Verifies an Ed25519 signature (base64) over the canonical snapshot SHA-256 hex digest.
 */
function verifySnapshotEd25519Signature({ sha256, signatureB64, publicKeyPem }) {
	if (!sha256 || typeof sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(sha256.trim())) {
		return { valid: false, reason: "missing_or_invalid_sha256_header" };
	}
	if (!signatureB64 || typeof signatureB64 !== "string" || signatureB64.trim().length === 0) {
		return { valid: false, reason: "missing_snapshot_signature" };
	}
	if (!publicKeyPem || typeof publicKeyPem !== "string" || publicKeyPem.trim().length === 0) {
		return { valid: false, reason: "missing_public_key_pem" };
	}
	try {
		const pubKey = crypto.createPublicKey(publicKeyPem);
		const payload = Buffer.from(sha256.trim().toLowerCase(), "utf8");
		const sigBuf = Buffer.from(signatureB64.trim(), "base64");
		const ok = crypto.verify(null, payload, pubKey, sigBuf);
		return ok ? { valid: true } : { valid: false, reason: "ed25519_verification_failed" };
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		return { valid: false, reason: `ed25519_error:${msg}` };
	}
}

function resolveOptionalValue(maybeFn) {
	return typeof maybeFn === "function" ? maybeFn() : maybeFn;
}

function createWarmLanStandbyDaemon(options = {}) {
	const rawFetch = options.fetchFn || globalThis.fetch;
	const isProduction = (options.nodeEnv ?? process.env.NODE_ENV) === "production";
	const allowUnsignedSnapshots = options.allowUnsignedSnapshotsForDev === true;
	const requireSignedSnapshot =
		options.requireSignedSnapshot === true ||
		Boolean(options.snapshotPublicKeyPem || options.verifySignatureFn) ||
		(isProduction && !allowUnsignedSnapshots);
	const baseIntervalMs = options.allowShortIntervalForTest
		? Math.max(25, Number(options.intervalMs) || DEFAULT_STANDBY_SYNC_INTERVAL_MS)
		: Math.min(
				MAX_STANDBY_SYNC_INTERVAL_MS,
				Math.max(MIN_STANDBY_SYNC_INTERVAL_MS, Number(options.intervalMs) || DEFAULT_STANDBY_SYNC_INTERVAL_MS),
			);
	const minBackoffMs = options.allowShortIntervalForTest
		? Math.max(20, Number(options.minBackoffMs) || 50)
		: Math.max(1_000, Number(options.minBackoffMs) || DEFAULT_BACKOFF_BASE_MS);
	const maxBackoffMs = options.allowShortIntervalForTest
		? Math.max(minBackoffMs, Number(options.maxBackoffMs) || 1_000)
		: Math.max(minBackoffMs, Number(options.maxBackoffMs) || DEFAULT_BACKOFF_MAX_MS);
	const jitterRatio = options.jitterRatio !== undefined ? Number(options.jitterRatio) : 0.15;

	let fencedByCluster = false;
	let clusterRegistered = false;
	let lastHeartbeatAtIso = null;
	let lastHeartbeatError = null;
	let lastSignatureVerifiedAtIso = null;
	let lastBackoffDelayMs = baseIntervalMs;
	let loopTimer = null;
	let loopRunning = false;
	let activeDaemonAbort = null;
	let activeSyncOverrides = null;

	const getPrimaryUrl = () => {
		const raw = resolveOptionalValue(options.primaryServerUrl);
		return raw ? String(raw).replace(/\/+$/, "") : "";
	};
	const getAuthToken = () => {
		const raw = resolveOptionalValue(options.authToken);
		return typeof raw === "string" ? raw.trim() : "";
	};
	const getHmacSecret = () => {
		const raw = resolveOptionalValue(options.hmacSecret);
		return typeof raw === "string" ? raw.trim() : "";
	};
	const getOrganizationId = () => {
		const raw = resolveOptionalValue(options.organizationId);
		return typeof raw === "string" ? raw.trim() : "";
	};
	const getNodeId = () => {
		const raw = resolveOptionalValue(options.nodeId);
		return typeof raw === "string" ? raw.trim() : "";
	};
	const getNowMs = () => (typeof options.nowFn === "function" ? Number(options.nowFn()) : Date.now());

	const buildStandbyMutationHeaders = ({ method, url, rawBody, nodeId, token, hmacSecret, organizationId }) => {
		const headers = {
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
		};
		if (hmacSecret) {
			if (!nodeId) {
				throw new Error("STANDBY_HMAC_NODE_ID_REQUIRED: nodeId is required when hmacSecret is configured");
			}
			Object.assign(
				headers,
				signStandbyRequest({
					secret: hmacSecret,
					method,
					pathWithQuery: extractPathWithQuery(url),
					organizationId,
					nodeId,
					timestampSec: Math.floor(getNowMs() / 1000),
					nonce: generateUuidV7(),
					rawBody,
				}),
			);
			return headers;
		}
		if (token) {
			headers.Authorization = `Bearer ${token}`;
		}
		return headers;
	};

	const signatureAwareFetch = async (url, init = {}) => {
		const isSnapshotReq = typeof url === "string" && url.includes(BACKUP_SNAPSHOT_PATH);
		const isBackupReq =
			typeof url === "string" &&
			(isSnapshotReq ||
				url.includes(BACKUP_MEDIA_DELTA_PATH) ||
				url.includes(BACKUP_MEDIA_CHUNKS_PREFIX));
		const hmacSecret = String(resolveOptionalValue(activeSyncOverrides?.hmacSecret) ?? getHmacSecret()).trim();
		let nextInit = init;
		if (isBackupReq && hmacSecret) {
			const nodeId = String(resolveOptionalValue(activeSyncOverrides?.nodeId) ?? getNodeId()).trim();
			if (!nodeId) {
				throw new Error("STANDBY_HMAC_NODE_ID_REQUIRED: nodeId is required when hmacSecret is configured");
			}
			const organizationId = String(
				resolveOptionalValue(activeSyncOverrides?.organizationId) ?? getOrganizationId(),
			).trim();
			const baseHeaders = copyHeadersWithoutAuth(init.headers);
			const method = String(init.method || "GET").toUpperCase();
			nextInit = {
				...init,
				headers: {
					...baseHeaders,
					...signStandbyRequest({
						secret: hmacSecret,
						method,
						pathWithQuery: extractPathWithQuery(url),
						organizationId,
						nodeId,
						timestampSec: Math.floor(getNowMs() / 1000),
						nonce: generateUuidV7(),
						rawBody: method === "GET" || method === "HEAD" ? undefined : init.body,
					}),
				},
			};
		}

		const res = await rawFetch(url, nextInit);
		if (!isSnapshotReq || !res || !res.ok || !requireSignedSnapshot) {
			return res;
		}

		const sha256 = res.headers?.get?.("x-dente-snapshot-sha256")?.trim().toLowerCase() || "";
		const signatureB64 = res.headers?.get?.("x-dente-snapshot-signature")?.trim() || "";

		let checkResult;
		if (typeof options.verifySignatureFn === "function") {
			const customOk = await options.verifySignatureFn({
				sha256,
				signatureB64,
				headers: res.headers,
				url,
			});
			checkResult = customOk === true ? { valid: true } : { valid: false, reason: "custom_signature_rejected" };
		} else {
			const publicKeyPem = resolveOptionalValue(options.snapshotPublicKeyPem);
			checkResult = verifySnapshotEd25519Signature({ sha256, signatureB64, publicKeyPem });
		}

		if (!checkResult.valid) {
			if (res.body && typeof res.body.cancel === "function") {
				try {
					await res.body.cancel();
				} catch (cancelErr) {
					logger.warn("Failed to cancel unsigned snapshot stream", {
						error: cancelErr instanceof Error ? cancelErr.message : String(cancelErr),
					});
				}
			}
			throw new Error(`SNAPSHOT_SIGNATURE_INVALID: ${checkResult.reason}`);
		}

		lastSignatureVerifiedAtIso = new Date().toISOString();
		return res;
	};

	const baseDaemon = createWarmStandbySyncDaemon({
		...options,
		fetchFn: signatureAwareFetch,
	});

	async function registerNode({ primaryUrl, nodeId, token, hmacSecret, organizationId, status, signal, overrides = {} }) {
		const displayName = String(overrides.displayName || resolveOptionalValue(options.displayName) || nodeId).trim().slice(0, 120);
		const lanOrigin = String(overrides.standbyLanOrigin || resolveOptionalValue(options.standbyLanOrigin) || primaryUrl).trim().replace(/\/+$/, "");
		const url = `${primaryUrl}/api/network/lan-standby/register`;
		const rawBody = JSON.stringify({
			nodeId,
			displayName,
			lanOrigin,
			role: "warm_standby",
			lastSyncedSeqId: status.lastDbChangeLogSeqId ?? status.lastSeqId ?? 0,
		});
		const headers = buildStandbyMutationHeaders({
			method: "POST",
			url,
			rawBody,
			nodeId,
			token,
			hmacSecret,
			organizationId,
		});
		try {
			const res = await rawFetch(url, {
				method: "POST",
				headers,
				body: rawBody,
				signal,
			});
			if (res.ok) {
				clusterRegistered = true;
				return { ok: true, statusCode: res.status };
			}
			logger.warn("Warm LAN standby register returned non-OK status", { status: res.status, nodeId });
			return { ok: false, statusCode: res.status };
		} catch (err) {
			logger.warn("Warm LAN standby register request failed", {
				nodeId,
				error: err instanceof Error ? err.message : String(err),
			});
			return { ok: false, error: err instanceof Error ? err.message : String(err) };
		}
	}

	async function sendHeartbeat(syncResult, overrides = {}) {
		const nodeId = String(overrides.nodeId || getNodeId()).trim();
		const primaryUrl = String(overrides.primaryServerUrl || getPrimaryUrl() || baseDaemon.getStatus().primaryServerUrl || "")
			.replace(/\/+$/, "");
		if (!nodeId || !primaryUrl || options.reportHeartbeat === false) {
			return { skipped: true, reason: "heartbeat_not_configured" };
		}

		const controller = new AbortController();
		const abortHandler = () => controller.abort();
		if (activeDaemonAbort) {
			activeDaemonAbort.signal.addEventListener("abort", abortHandler, { once: true });
		}
		const timeout = setTimeout(() => controller.abort(), Number(overrides.timeoutMs) || DEFAULT_HTTP_TIMEOUT_MS);
		if (typeof timeout.unref === "function") timeout.unref();

		try {
			const status = baseDaemon.getStatus();
			const token = overrides.authToken || getAuthToken();
			const hmacSecret = String(resolveOptionalValue(overrides.hmacSecret) ?? getHmacSecret()).trim();
			const organizationId = String(resolveOptionalValue(overrides.organizationId) ?? getOrganizationId()).trim();
			if (!clusterRegistered && options.autoRegister !== false) {
				await registerNode({
					primaryUrl,
					nodeId,
					token,
					hmacSecret,
					organizationId,
					status,
					signal: controller.signal,
					overrides,
				});
			}

			const postHeartbeat = () => {
				const url = `${primaryUrl}/api/network/lan-standby/heartbeat`;
				const rawBody = JSON.stringify({
					nodeId,
					fencingEpoch: status.fencingEpoch,
					lastSyncedSeqId: status.lastDbChangeLogSeqId ?? status.lastSeqId ?? 0,
					lastMediaVaultMtimeMs: status.lastMediaVaultMtimeMs ?? 0,
					lastSnapshotAt: status.lastSnapshotAtIso,
					snapshotSizeBytes: syncResult?.snapshotBytes ?? status.lastSnapshotBytes ?? null,
				});
				const headers = buildStandbyMutationHeaders({
					method: "POST",
					url,
					rawBody,
					nodeId,
					token,
					hmacSecret,
					organizationId,
				});
				return rawFetch(url, {
					method: "POST",
					headers,
					body: rawBody,
					signal: controller.signal,
				});
			};

			let res = await postHeartbeat();
			if (res.status === 404 && options.autoRegister !== false) {
				let errBody = null;
				try {
					errBody = await res.json();
				} catch {
					errBody = null;
				}
				if (!errBody || errBody.error === "NODE_NOT_FOUND") {
					clusterRegistered = false;
					const regRes = await registerNode({
						primaryUrl,
						nodeId,
						token,
						hmacSecret,
						organizationId,
						status,
						signal: controller.signal,
						overrides,
					});
					if (regRes.ok) {
						res = await postHeartbeat();
					}
				}
			}

			if (res.status === 409) {
				fencedByCluster = true;
				lastHeartbeatError = "FENCING_EPOCH_STALE";
				stop();
				logger.warn("Warm LAN standby fenced by primary cluster (409 FENCING_EPOCH_STALE)", { nodeId });
				return { ok: false, fenced: true, statusCode: 409, code: "FENCING_EPOCH_STALE" };
			}
			if (!res.ok) {
				lastHeartbeatError = `HEARTBEAT_HTTP_${res.status}`;
				logger.warn("Warm LAN standby heartbeat returned non-OK status", { status: res.status, nodeId });
				return { ok: false, statusCode: res.status, error: lastHeartbeatError };
			}

			lastHeartbeatAtIso = new Date().toISOString();
			lastHeartbeatError = null;
			return { ok: true, statusCode: res.status };
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			lastHeartbeatError = msg;
			logger.warn("Warm LAN standby heartbeat failed", { error: msg, nodeId });
			return { ok: false, error: msg };
		} finally {
			clearTimeout(timeout);
			if (activeDaemonAbort) {
				activeDaemonAbort.signal.removeEventListener("abort", abortHandler);
			}
		}
	}

	async function syncOnce(overrides = {}) {
		if (fencedByCluster) {
			return {
				ok: false,
				fenced: true,
				code: "FENCING_EPOCH_STALE",
				status: getStatus(),
			};
		}
		let res;
		activeSyncOverrides = overrides;
		try {
			res = await baseDaemon.syncOnce(overrides);
		} finally {
			activeSyncOverrides = null;
		}
		if (res.ok) {
			lastBackoffDelayMs = baseIntervalMs;
			const hb = await sendHeartbeat(res, overrides);
			return {
				...res,
				heartbeat: hb,
				status: getStatus(),
			};
		}

		const status = baseDaemon.getStatus();
		lastBackoffDelayMs = res.paused
			? baseIntervalMs
			: computeBackoffDelayMs({
					consecutiveFailures: status.consecutivePrimaryFailures,
					baseIntervalMs,
					minBackoffMs,
					maxBackoffMs,
					jitterRatio,
					randomFn: options.randomFn,
				});

		const isSigErr = typeof res.error === "string" && res.error.startsWith("SNAPSHOT_SIGNATURE_INVALID");
		return {
			...res,
			...(isSigErr ? { code: "SNAPSHOT_SIGNATURE_INVALID" } : {}),
			nextRetryDelayMs: lastBackoffDelayMs,
			status: getStatus(),
		};
	}

	async function promoteViaApi(promoteOptions = {}) {
		const clusterApiUrl = String(
			promoteOptions.clusterApiUrl || resolveOptionalValue(options.clusterApiUrl) || getPrimaryUrl() || "",
		).replace(/\/+$/, "");
		const standbyNodeId = String(promoteOptions.standbyNodeId || getNodeId()).trim();
		if (!clusterApiUrl || !standbyNodeId) {
			return { ok: false, skipped: true, reason: "cluster_api_or_node_id_missing" };
		}

		const controller = new AbortController();
		const timeout = setTimeout(() => controller.abort(), Number(promoteOptions.timeoutMs) || DEFAULT_HTTP_TIMEOUT_MS);
		if (typeof timeout.unref === "function") timeout.unref();

		try {
			const url = `${clusterApiUrl}/api/network/lan-standby/promote`;
			const rawBody = JSON.stringify({
				standbyNodeId,
				expectedFencingEpoch: Number(promoteOptions.expectedFencingEpoch ?? baseDaemon.getStatus().fencingEpoch),
				reason: String(promoteOptions.reason || "primary_host_unavailable"),
				forceEmergency: promoteOptions.forceEmergency === true,
			});
			const token = promoteOptions.authToken || getAuthToken();
			const hmacSecret = String(resolveOptionalValue(promoteOptions.hmacSecret) ?? getHmacSecret()).trim();
			const organizationId = String(resolveOptionalValue(promoteOptions.organizationId) ?? getOrganizationId()).trim();
			const headers = buildStandbyMutationHeaders({
				method: "POST",
				url,
				rawBody,
				nodeId: standbyNodeId,
				token,
				hmacSecret,
				organizationId,
			});

			const res = await rawFetch(url, {
				method: "POST",
				headers,
				body: rawBody,
				signal: controller.signal,
			});

			if (!res.ok) {
				const errCode = `PROMOTE_API_HTTP_${res.status}`;
				logger.warn("Remote cluster promote API returned non-OK status", { status: res.status, standbyNodeId });
				return { ok: false, statusCode: res.status, error: errCode };
			}
			const payload = await res.json();
			return { ok: true, payload };
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			logger.warn("Remote cluster promote API unreachable during failover (continuing local promote)", { error: msg });
			return { ok: false, error: msg };
		} finally {
			clearTimeout(timeout);
		}
	}

	async function promoteToMainHost(promoteOptions = {}) {
		stop();
		const previousEpoch = baseDaemon.getStatus().fencingEpoch;
		const localResult = await baseDaemon.promoteToMainHost(promoteOptions);
		if (!localResult.ok) {
			return localResult;
		}

		let clusterPromoteResult = null;
		if (promoteOptions.notifyClusterApi !== false) {
			clusterPromoteResult = await promoteViaApi({
				...promoteOptions,
				expectedFencingEpoch: promoteOptions.expectedFencingEpoch ?? previousEpoch,
			});
		}

		return {
			...localResult,
			clusterPromoteResult,
			status: getStatus(),
		};
	}

	function scheduleNextTick(delayMs) {
		if (!loopRunning) return;
		if (loopTimer) {
			clearTimeout(loopTimer);
			loopTimer = null;
		}
		loopTimer = setTimeout(async () => {
			if (!loopRunning) return;
			const res = await syncOnce();
			if (typeof options.onCycleComplete === "function") {
				try {
					options.onCycleComplete(res);
				} catch (err) {
					logger.warn("Warm LAN standby cycle listener threw", {
						error: err instanceof Error ? err.message : String(err),
					});
				}
			}
			if (!loopRunning || res.fenced) return;
			const nextDelay = res.ok || res.paused ? baseIntervalMs : (res.nextRetryDelayMs || baseIntervalMs);
			scheduleNextTick(nextDelay);
		}, Math.max(10, Math.trunc(delayMs)));
		if (typeof loopTimer.unref === "function") loopTimer.unref();
	}

	function start() {
		if (loopRunning || fencedByCluster) return;
		loopRunning = true;
		activeDaemonAbort = new AbortController();
		scheduleNextTick(baseIntervalMs);
	}

	function stop() {
		loopRunning = false;
		if (loopTimer) {
			clearTimeout(loopTimer);
			loopTimer = null;
		}
		if (activeDaemonAbort) {
			activeDaemonAbort.abort(new Error("WARM_LAN_STANDBY_STOPPED"));
			activeDaemonAbort = null;
		}
		baseDaemon.stop();
	}

	function getStatus() {
		const base = baseDaemon.getStatus();
		return {
			...base,
			roleStatus: fencedByCluster ? "fenced_split_brain" : base.roleStatus,
			fencedByCluster,
			running: loopRunning || base.running,
			requireSignedSnapshot,
			lastSignatureVerifiedAtIso,
			lastHeartbeatAtIso,
			lastHeartbeatError,
			nextScheduledDelayMs: lastBackoffDelayMs,
		};
	}

	return {
		start,
		stop,
		syncOnce,
		promoteToMainHost,
		promoteViaApi,
		getStatus,
		checkFencingEpochConflict: (peerEpoch) => baseDaemon.checkFencingEpochConflict(peerEpoch),
	};
}

module.exports = {
	DEFAULT_STANDBY_SYNC_INTERVAL_MS,
	MIN_STANDBY_SYNC_INTERVAL_MS,
	MAX_STANDBY_SYNC_INTERVAL_MS,
	STANDBY_LEASE_RAM_MB,
	DEFAULT_BACKOFF_BASE_MS,
	DEFAULT_BACKOFF_MAX_MS,
	STANDBY_NODE_ID_HEADER,
	STANDBY_TIMESTAMP_HEADER,
	STANDBY_NONCE_HEADER,
	STANDBY_SIGNATURE_HEADER,
	computeBackoffDelayMs,
	computeStandbyBodySha256Hex,
	buildStandbyCanonicalString,
	signStandbyRequest,
	verifySnapshotEd25519Signature,
	checkFencingEpochConflict,
	createWarmLanStandbyDaemon,
};
