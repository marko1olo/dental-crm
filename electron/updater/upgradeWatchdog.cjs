"use strict";

/**
 * DENTE CRM — 30-Second Post-Upgrade Watchdog & Automatic Rollback Engine (W28).
 *
 * After an A/B slot flip sets { pendingVerification: true, failedAttempts: 0 }:
 *   - Probes loopback API health (GET http://127.0.0.1:<port>/api/health), DDL status, and renderer readiness
 *     for up to 30 seconds (configurable via DI for deterministic testing).
 *   - On healthy boot: clears pendingVerification and commits activeVersion / activeVersionSeq atomically.
 *   - On failure: increments failedAttempts; when failedAttempts >= 2 (maxFailedAttempts),
 *     automatically reverts active_slot.json to previous healthy slot, quarantines the poisoned version,
 *     and invokes restoreCheckpointFn(preUpgradeCheckpointPath) to restore PG18 state if needed.
 */

const http = require("node:http");
const { setTimeout: delay } = require("node:timers/promises");
const {
	assertDataBinarySeparation,
	readActiveSlotState,
	writeActiveSlotStateAtomic,
} = require("./abSlotManager.cjs");

const DEFAULT_WATCHDOG_TIMEOUT_MS = 30_000;
const DEFAULT_POLL_INTERVAL_MS = 500;
const DEFAULT_MAX_FAILED_ATTEMPTS = 2;

const ALLOWED_LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

/**
 * Creates a real loopback HTTP health prober strictly locked to 127.0.0.1.
 */
function createLoopbackHealthProber({
	port,
	host = "127.0.0.1",
	healthPath = "/api/health",
	timeoutMs = 2000,
}) {
	if (!ALLOWED_LOOPBACK_HOSTS.has(host)) {
		throw new Error(`NON_LOOPBACK_HEALTH_HOST_FORBIDDEN:${host}`);
	}
	if (!Number.isInteger(port) || port <= 0 || port > 65535) {
		throw new Error(`INVALID_HEALTH_PORT:${String(port)}`);
	}

	return function probeLoopbackHealth() {
		return new Promise((resolve) => {
			let settled = false;
			const finish = (result) => {
				if (settled) return;
				settled = true;
				resolve(result);
			};

			const req = http.request(
				{
					host,
					port,
					path: healthPath,
					method: "GET",
					timeout: timeoutMs,
				},
				(res) => {
					const chunks = [];
					res.on("data", (chunk) => chunks.push(chunk));
					res.on("end", () => {
						const bodyText = Buffer.concat(chunks).toString("utf8");
						const statusOk = typeof res.statusCode === "number" && res.statusCode >= 200 && res.statusCode < 300;
						if (!statusOk) {
							finish({ ok: false, reason: `HTTP ${res.statusCode ?? 0}` });
							return;
						}
						if (bodyText.trim().length === 0) {
							finish({ ok: true, reason: "HTTP 2xx" });
							return;
						}
						let parsed = null;
						let parseError = null;
						try {
							parsed = JSON.parse(bodyText);
						} catch (err) {
							parseError = err instanceof Error ? err.message : String(err);
						}
						if (parsed && typeof parsed === "object" && parsed.ok === false) {
							finish({ ok: false, reason: String(parsed.reason || "health payload ok=false") });
							return;
						}
						finish({
							ok: true,
							reason: parseError ? `HTTP ${res.statusCode} (non-JSON body)` : `HTTP ${res.statusCode}`,
						});
					});
					res.on("error", (err) => {
						finish({ ok: false, reason: err instanceof Error ? err.message : String(err) });
					});
				},
			);

			req.on("timeout", () => {
				req.destroy(new Error(`Health probe timed out after ${timeoutMs}ms`));
			});
			req.on("error", (err) => {
				finish({ ok: false, reason: err instanceof Error ? err.message : String(err) });
			});
			req.end();
		});
	};
}

function normalizeProbeOutcome(raw) {
	if (raw === true) {
		return { ok: true, reason: "ok" };
	}
	if (raw && typeof raw === "object" && raw.ok === true) {
		return { ok: true, reason: String(raw.reason || "ok") };
	}
	if (raw && typeof raw === "object" && typeof raw.reason === "string") {
		return { ok: false, reason: raw.reason };
	}
	return { ok: false, reason: "probe returned unhealthy" };
}

async function evaluateBootReadiness({ probeHealthFn, probeDdlReadyFn, probeRendererReadyFn }) {
	const health = normalizeProbeOutcome(await probeHealthFn());
	if (!health.ok) {
		return { ok: false, stage: "api_health", reason: health.reason };
	}

	if (typeof probeDdlReadyFn === "function") {
		const ddl = normalizeProbeOutcome(await probeDdlReadyFn());
		if (!ddl.ok) {
			return { ok: false, stage: "ddl_ready", reason: ddl.reason };
		}
	}

	if (typeof probeRendererReadyFn === "function") {
		const renderer = normalizeProbeOutcome(await probeRendererReadyFn());
		if (!renderer.ok) {
			return { ok: false, stage: "renderer_ready", reason: renderer.reason };
		}
	}

	return { ok: true, stage: "all_healthy", reason: "API health, DDL, and renderer confirmed" };
}

/**
 * Executes the 30s post-upgrade healthcheck watchdog.
 */
async function runPostUpgradeWatchdog({
	layout,
	probeHealthFn,
	probeDdlReadyFn = null,
	probeRendererReadyFn = null,
	restoreCheckpointFn = null,
	timeoutMs = DEFAULT_WATCHDOG_TIMEOUT_MS,
	pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
	maxFailedAttempts,
}) {
	assertDataBinarySeparation(layout);
	if (typeof probeHealthFn !== "function") {
		throw new Error("WATCHDOG_PROBE_HEALTH_FN_REQUIRED");
	}

	const state = readActiveSlotState(layout);
	if (!state) {
		return { ok: false, status: "missing_slot_state", state: null };
	}
	if (!state.pendingVerification) {
		return { ok: true, status: "already_verified", state };
	}

	const failureLimit = Math.max(
		1,
		Number.isInteger(maxFailedAttempts)
			? maxFailedAttempts
			: Number.isInteger(state.maxFailedAttempts)
				? state.maxFailedAttempts
				: DEFAULT_MAX_FAILED_ATTEMPTS,
	);

	const deadline = Date.now() + Math.max(0, timeoutMs);
	let lastFailureReason = "Watchdog readiness timeout expired";
	let lastFailureStage = "api_health";

	while (true) {
		try {
			const readiness = await evaluateBootReadiness({
				probeHealthFn,
				probeDdlReadyFn,
				probeRendererReadyFn,
			});
			if (readiness.ok) {
				const confirmedState = {
					...state,
					activeVersion: state.pendingVersion || state.activeVersion,
					activeVersionSeq:
						Number.isSafeInteger(state.pendingVersionSeq) && state.pendingVersionSeq > 0
							? state.pendingVersionSeq
							: state.activeVersionSeq,
					pendingVersion: null,
					pendingVersionSeq: null,
					pendingVerification: false,
					failedAttempts: 0,
					updatedAtIso: new Date().toISOString(),
				};
				writeActiveSlotStateAtomic(layout, confirmedState);
				return {
					ok: true,
					status: "confirmed",
					activeSlot: confirmedState.active,
					activeVersion: confirmedState.activeVersion,
					state: confirmedState,
				};
			}
			lastFailureStage = readiness.stage;
			lastFailureReason = readiness.reason;
		} catch (err) {
			lastFailureStage = "probe_exception";
			lastFailureReason = err instanceof Error ? err.message : String(err);
		}

		const remainingMs = deadline - Date.now();
		if (remainingMs <= 0) {
			break;
		}
		await delay(Math.min(pollIntervalMs, remainingMs));
	}

	const nextFailedAttempts = (Number(state.failedAttempts) || 0) + 1;
	const failureReason = `Watchdog failed at ${lastFailureStage} within ${timeoutMs}ms: ${lastFailureReason}`;

	if (nextFailedAttempts < failureLimit) {
		const retryPendingState = {
			...state,
			failedAttempts: nextFailedAttempts,
			lastRollbackReason: failureReason,
			updatedAtIso: new Date().toISOString(),
		};
		writeActiveSlotStateAtomic(layout, retryPendingState);
		return {
			ok: false,
			status: "attempt_failed_retry_pending",
			failedAttempts: nextFailedAttempts,
			maxFailedAttempts: failureLimit,
			reason: failureReason,
			state: retryPendingState,
		};
	}

	let checkpointRestored = false;
	let checkpointRestoreError = null;
	if (typeof restoreCheckpointFn === "function" && state.preUpgradeCheckpointPath) {
		try {
			await restoreCheckpointFn({
				checkpointPath: state.preUpgradeCheckpointPath,
				pgdataDir: layout.pgdataDir,
				failedVersion: state.pendingVersion,
			});
			checkpointRestored = true;
		} catch (err) {
			checkpointRestoreError = err instanceof Error ? err.message : String(err);
			process.stderr.write(
				`[UpgradeWatchdog] Checkpoint restore failed during rollback for ${String(state.pendingVersion)}: ${checkpointRestoreError}\n`,
			);
		}
	}

	const quarantined = new Set(Array.isArray(state.quarantinedVersions) ? state.quarantinedVersions : []);
	if (state.pendingVersion) {
		quarantined.add(state.pendingVersion);
	}

	const rolledBackState = {
		...state,
		active: state.previous,
		previous: state.active,
		pendingVersion: null,
		pendingVersionSeq: null,
		pendingVerification: false,
		failedAttempts: 0,
		quarantinedVersions: Array.from(quarantined),
		lastRollbackReason: `${failureReason} (auto-rollback after ${nextFailedAttempts}/${failureLimit} failed attempts)`,
		updatedAtIso: new Date().toISOString(),
	};
	writeActiveSlotStateAtomic(layout, rolledBackState);

	return {
		ok: false,
		status: "rolled_back",
		restoredSlot: rolledBackState.active,
		failedSlot: state.active,
		failedVersion: state.pendingVersion,
		failedAttempts: nextFailedAttempts,
		checkpointRestored,
		...(checkpointRestoreError ? { checkpointRestoreError } : {}),
		reason: rolledBackState.lastRollbackReason,
		state: rolledBackState,
	};
}

module.exports = {
	DEFAULT_MAX_FAILED_ATTEMPTS,
	DEFAULT_POLL_INTERVAL_MS,
	DEFAULT_WATCHDOG_TIMEOUT_MS,
	createLoopbackHealthProber,
	runPostUpgradeWatchdog,
};
