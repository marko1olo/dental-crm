"use strict";

/**
 * DENTE CRM — Zero-Brick A/B Slot Manager (W28).
 *
 * Architectural guarantees:
 *   1. Physical separation of immutable clinic data (%PROGRAMDATA%\DenteCRM\data\)
 *      from binary application slots (%PROGRAMFILES%\DenteCRM\slot_a & slot_b).
 *   2. Atomic fsync+rename persistence for active_slot.json (survives abrupt power loss).
 *   3. Mandatory pre-upgrade checkpoint in backups/pre_upgrade/before_<ver>.dt2.
 *   4. Quiet Upgrade Window guard: NEVER restarts during an active visit, live dictation,
 *      pending PaymentFiscalSaga, or active KKT receipt print.
 */

const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { verifySignedReleaseManifest } = require("./manifestVerifier.cjs");

const VALID_SLOTS = new Set(["a", "b"]);
const DEFAULT_MAX_FAILED_ATTEMPTS = 2;

function isPathNested(parentDir, childDir) {
	const parent = path.resolve(parentDir);
	const child = path.resolve(childDir);
	const rel = path.relative(parent, child);
	return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/**
 * Resolves the canonical Zero-Brick directory layout separating data from A/B binary slots.
 */
function resolveSlotLayout({ programFilesRoot, programDataRoot } = {}) {
	const binRoot = path.resolve(
		programFilesRoot ||
			path.join(process.env.PROGRAMFILES || process.env.ProgramFiles || "C:\\Program Files", "DenteCRM"),
	);
	const dataDir = path.resolve(
		programDataRoot ||
			path.join(process.env.PROGRAMDATA || process.env.ProgramData || "C:\\ProgramData", "DenteCRM", "data"),
	);

	return {
		binRoot,
		slotADir: path.join(binRoot, "slot_a"),
		slotBDir: path.join(binRoot, "slot_b"),
		dataDir,
		pgdataDir: path.join(dataDir, "pgdata"),
		sttModelsDir: path.join(dataDir, "app_data", "models", "stt"),
		preUpgradeBackupsDir: path.join(dataDir, "backups", "pre_upgrade"),
		logsDir: path.join(dataDir, "logs"),
		activeSlotFile: path.join(dataDir, "active_slot.json"),
	};
}

/**
 * Hard guard enforcing that clinic data (pgdata / stt / backups) NEVER lives inside slot_a or slot_b.
 */
function assertDataBinarySeparation(layout) {
	const slots = [layout.slotADir, layout.slotBDir];
	const protectedDataPaths = [
		layout.dataDir,
		layout.pgdataDir,
		layout.sttModelsDir,
		layout.preUpgradeBackupsDir,
	];

	for (const slotDir of slots) {
		for (const dataPath of protectedDataPaths) {
			if (isPathNested(slotDir, dataPath) || isPathNested(dataPath, slotDir)) {
				throw new Error(
					`DATA_BINARY_ISOLATION_VIOLATION: data path "${dataPath}" overlaps binary slot "${slotDir}"`,
				);
			}
		}
	}
	return true;
}

function getSlotDirectory(layout, slotKey) {
	if (slotKey === "a") return layout.slotADir;
	if (slotKey === "b") return layout.slotBDir;
	throw new Error(`INVALID_SLOT_KEY: ${String(slotKey)}`);
}

function getInactiveSlotKey(activeSlotKey) {
	return activeSlotKey === "a" ? "b" : "a";
}

/**
 * Atomically persists JSON using open -> write -> fsync -> close -> rename.
 */
function writeActiveSlotStateAtomic(layout, state) {
	assertDataBinarySeparation(layout);
	const filePath = layout.activeSlotFile;
	fs.mkdirSync(path.dirname(filePath), { recursive: true });
	const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
	const serialized = `${JSON.stringify(state, null, 2)}\n`;
	let fd = null;
	try {
		fd = fs.openSync(tmpPath, "w", 0o600);
		fs.writeSync(fd, serialized, 0, "utf8");
		fs.fsyncSync(fd);
		fs.closeSync(fd);
		fd = null;
		fs.renameSync(tmpPath, filePath);
	} catch (err) {
		if (fd !== null) {
			try {
				fs.closeSync(fd);
			} catch (closeErr) {
				err.cleanupCloseError = closeErr instanceof Error ? closeErr.message : String(closeErr);
			}
		}
		if (fs.existsSync(tmpPath)) {
			try {
				fs.unlinkSync(tmpPath);
			} catch (unlinkErr) {
				err.cleanupUnlinkError = unlinkErr instanceof Error ? unlinkErr.message : String(unlinkErr);
			}
		}
		throw err;
	}
	return state;
}

function readActiveSlotState(layout) {
	assertDataBinarySeparation(layout);
	if (!fs.existsSync(layout.activeSlotFile)) {
		return null;
	}
	const raw = fs.readFileSync(layout.activeSlotFile, "utf8");
	const parsed = JSON.parse(raw);
	if (!parsed || typeof parsed !== "object" || !VALID_SLOTS.has(parsed.active)) {
		throw new Error("CORRUPT_ACTIVE_SLOT_STATE");
	}
	return parsed;
}

function initActiveSlotState(
	layout,
	{
		active = "a",
		activeVersion = "1.0.0",
		activeVersionSeq = 1,
		maxFailedAttempts = DEFAULT_MAX_FAILED_ATTEMPTS,
	} = {},
) {
	assertDataBinarySeparation(layout);
	if (fs.existsSync(layout.activeSlotFile)) {
		return readActiveSlotState(layout);
	}
	const initialSlot = VALID_SLOTS.has(active) ? active : "a";
	const initialState = {
		schemaVersion: 1,
		active: initialSlot,
		previous: getInactiveSlotKey(initialSlot),
		activeVersion,
		activeVersionSeq,
		pendingVersion: null,
		pendingVersionSeq: null,
		pendingVerification: false,
		failedAttempts: 0,
		maxFailedAttempts: Math.max(1, maxFailedAttempts),
		preUpgradeCheckpointPath: null,
		quarantinedVersions: [],
		lastRollbackReason: null,
		updatedAtIso: new Date().toISOString(),
	};
	return writeActiveSlotStateAtomic(layout, initialState);
}

/**
 * Evaluates Quiet Upgrade Window before permitting a slot flip / application restart.
 */
function evaluateQuietUpgradeWindow(activity = {}) {
	const blockingReasons = [];
	if (activity.activeVisitInProgress === true || Number(activity.activeVisitsCount || 0) > 0) {
		blockingReasons.push({
			code: "QUIET_WINDOW_ACTIVE_VISIT",
			message: "Active clinical patient visit is in progress",
		});
	}
	if (activity.activeDictationInProgress === true || Number(activity.activeDictationsCount || 0) > 0) {
		blockingReasons.push({
			code: "QUIET_WINDOW_ACTIVE_DICTATION",
			message: "Live voice dictation session is in progress",
		});
	}
	if (Number(activity.pendingPaymentFiscalSagas || 0) > 0) {
		blockingReasons.push({
			code: "QUIET_WINDOW_PAYMENT_FISCAL_SAGA",
			message: `Pending PaymentFiscalSaga count is ${activity.pendingPaymentFiscalSagas}`,
		});
	}
	if (Number(activity.activeKktPrints || 0) > 0) {
		blockingReasons.push({
			code: "QUIET_WINDOW_ACTIVE_KKT_PRINT",
			message: `Active KKT fiscal receipt prints in flight: ${activity.activeKktPrints}`,
		});
	}
	return {
		allowed: blockingReasons.length === 0,
		blockingReasons,
	};
}

function sanitizeVersionForFilename(version) {
	return String(version || "unknown").replace(/[^a-zA-Z0-9._-]/g, "_");
}

/**
 * Captures a pre-upgrade DENTETB2 checkpoint inside %PROGRAMDATA%\DenteCRM\data\backups\pre_upgrade\.
 */
async function createPreUpgradeCheckpoint({ layout, currentVersion, createCheckpointFn }) {
	assertDataBinarySeparation(layout);
	if (typeof createCheckpointFn !== "function") {
		throw new Error("PRE_UPGRADE_CHECKPOINT_FN_REQUIRED");
	}
	await fsp.mkdir(layout.preUpgradeBackupsDir, { recursive: true });
	const safeVer = sanitizeVersionForFilename(currentVersion);
	const checkpointPath = path.join(layout.preUpgradeBackupsDir, `before_${safeVer}_${Date.now()}.dt2`);

	await createCheckpointFn({
		checkpointPath,
		pgdataDir: layout.pgdataDir,
		currentVersion,
	});

	let stat;
	try {
		stat = await fsp.stat(checkpointPath);
	} catch {
		throw new Error(`PRE_UPGRADE_CHECKPOINT_MISSING:${checkpointPath}`);
	}
	if (!stat.isFile() || stat.size <= 0) {
		throw new Error(`PRE_UPGRADE_CHECKPOINT_EMPTY:${checkpointPath}`);
	}

	return {
		ok: true,
		checkpointPath,
		sizeBytes: stat.size,
	};
}

/**
 * Full atomic A/B upgrade staging & slot switch pipeline:
 *   1. Assert data/binary separation.
 *   2. Verify Ed25519 signature, anti-rollback versionSeq, quarantine, and per-file SHA-256 in target slot.
 *   3. Enforce Quiet Upgrade Window (defer cleanly if visit/dictation/PaymentFiscalSaga active).
 *   4. Capture pre-upgrade checkpoint (.dt2) in immutable data dir.
 *   5. Atomically flip active_slot.json with pendingVerification: true, failedAttempts: 0.
 */
async function stageAndSwitchSlot({
	layout,
	manifest,
	manifestBytes,
	signatureBase64,
	publicKeyPem,
	activityProvider,
	createCheckpointFn,
	maxFailedAttempts = DEFAULT_MAX_FAILED_ATTEMPTS,
}) {
	assertDataBinarySeparation(layout);
	const currentState = initActiveSlotState(layout, { maxFailedAttempts });
	if (currentState.pendingVerification) {
		return {
			ok: false,
			code: "UPGRADE_ALREADY_PENDING_VERIFICATION",
			reason: "Previous slot switch has not been verified by watchdog yet",
			state: currentState,
		};
	}

	const targetSlot = getInactiveSlotKey(currentState.active);
	const targetSlotDir = getSlotDirectory(layout, targetSlot);

	const verification = await verifySignedReleaseManifest({
		manifest,
		manifestBytes,
		signatureBase64,
		publicKeyPem,
		slotDir: targetSlotDir,
		currentVersionSeq: currentState.activeVersionSeq,
		quarantinedVersions: currentState.quarantinedVersions,
	});
	if (!verification.ok) {
		return {
			ok: false,
			code: verification.code,
			reason: verification.reason,
			verification,
			state: currentState,
		};
	}

	const activity = typeof activityProvider === "function" ? await activityProvider() : {};
	const quietWindow = evaluateQuietUpgradeWindow(activity);
	if (!quietWindow.allowed) {
		return {
			ok: false,
			deferred: true,
			code: "QUIET_WINDOW_BUSY",
			reason: quietWindow.blockingReasons.map((r) => r.message).join("; "),
			blockingReasons: quietWindow.blockingReasons,
			state: currentState,
		};
	}

	const checkpoint = await createPreUpgradeCheckpoint({
		layout,
		currentVersion: currentState.activeVersion,
		createCheckpointFn,
	});

	const nextState = {
		schemaVersion: 1,
		active: targetSlot,
		previous: currentState.active,
		activeVersion: currentState.activeVersion,
		activeVersionSeq: currentState.activeVersionSeq,
		pendingVersion: manifest.version,
		pendingVersionSeq: manifest.versionSeq,
		pendingVerification: true,
		failedAttempts: 0,
		maxFailedAttempts: Math.max(1, maxFailedAttempts),
		preUpgradeCheckpointPath: checkpoint.checkpointPath,
		quarantinedVersions: [...currentState.quarantinedVersions],
		lastRollbackReason: currentState.lastRollbackReason,
		updatedAtIso: new Date().toISOString(),
	};

	writeActiveSlotStateAtomic(layout, nextState);

	return {
		ok: true,
		code: "SLOT_SWITCHED_PENDING_VERIFICATION",
		previousSlot: currentState.active,
		targetSlot,
		targetSlotDir,
		checkpointPath: checkpoint.checkpointPath,
		state: nextState,
	};
}

module.exports = {
	DEFAULT_MAX_FAILED_ATTEMPTS,
	assertDataBinarySeparation,
	createPreUpgradeCheckpoint,
	evaluateQuietUpgradeWindow,
	getInactiveSlotKey,
	getSlotDirectory,
	initActiveSlotState,
	readActiveSlotState,
	resolveSlotLayout,
	stageAndSwitchSlot,
	writeActiveSlotStateAtomic,
};
