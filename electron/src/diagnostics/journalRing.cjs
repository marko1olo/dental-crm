"use strict";

/**
 * DENTE Dental CRM — Anonymized Ring Diagnostic Journal (`journal-last.jsonl`).
 *
 * Bounded in-memory and on-disk JSONL ring buffer for 4 GB RAM / 5400 RPM HDD workstations:
 *   - Strict FIFO eviction by both `maxEntries` and `maxFileBytes`.
 *   - Reuses SSOT PHI/secret scrubbing from `../supportBundleBuilder.cjs`.
 *   - Atomic durability (tmp -> fsync -> close -> rename) and `.unref()` coalesced flush timer.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { createDesktopLogger } = require("../desktopLogger.cjs");
const { scrubSupportText, scrubSupportValue } = require("../supportBundleBuilder.cjs");

const logger = createDesktopLogger("DiagnosticJournal");

const DEFAULT_JOURNAL_FILENAME = "journal-last.jsonl";
const DEFAULT_MAX_ENTRIES = 200;
const DEFAULT_MAX_FILE_BYTES = 512 * 1024;
const DEFAULT_MAX_MESSAGE_CHARS = 400;
const DEFAULT_FLUSH_DELAY_MS = 500;
const ALLOWED_KINDS = new Set(["lifecycle", "action", "error", "gpu", "update"]);

function resolveJournalFilePath(userDataDir, fileName = DEFAULT_JOURNAL_FILENAME) {
	if (!userDataDir || typeof userDataDir !== "string" || !userDataDir.trim()) {
		return null;
	}
	const safeName = path.basename(String(fileName || DEFAULT_JOURNAL_FILENAME));
	return path.join(path.resolve(userDataDir.trim()), "logs", safeName);
}

function breakCycles(value, depth = 0, seen = new WeakSet()) {
	if (depth > 6 || value === null || value === undefined) return value;
	if (typeof value === "bigint") return value.toString();
	if (value instanceof Date) return value.toISOString();
	if (value instanceof Error) {
		return {
			error: value.message,
			...(value.code ? { code: String(value.code) } : {}),
		};
	}
	if (typeof value !== "object") return value;
	if (seen.has(value)) return "[Circular]";
	seen.add(value);
	if (Array.isArray(value)) {
		return value.slice(0, 32).map((item) => breakCycles(item, depth + 1, seen));
	}
	const out = {};
	for (const [k, v] of Object.entries(value).slice(0, 32)) {
		out[k] = breakCycles(v, depth + 1, seen);
	}
	return out;
}

function sanitizeJournalEntry(kind, message, meta, maxMessageChars = DEFAULT_MAX_MESSAGE_CHARS) {
	const safeKind = ALLOWED_KINDS.has(kind) ? kind : "action";
	const safeMessage = scrubSupportText(String(message ?? "")).slice(0, maxMessageChars);
	const entry = {
		timestampIso: new Date().toISOString(),
		kind: safeKind,
		message: safeMessage,
	};
	if (meta !== undefined && meta !== null) {
		entry.meta = scrubSupportValue(breakCycles(meta));
	}
	return entry;
}

function writeTextAtomicSync(filePath, content) {
	const dir = path.dirname(filePath);
	fs.mkdirSync(dir, { recursive: true });
	const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}-${crypto.randomBytes(6).toString("hex")}`;
	let fd = null;
	try {
		fd = fs.openSync(tmpPath, "w", 0o600);
		fs.writeSync(fd, content, 0, "utf8");
		fs.fsyncSync(fd);
		fs.closeSync(fd);
		fd = null;
		fs.renameSync(tmpPath, filePath);
	} catch (err) {
		if (fd !== null) {
			try {
				fs.closeSync(fd);
			} catch (closeErr) {
				logger.warn("Failed to close journal temp descriptor", {
					error: closeErr instanceof Error ? closeErr.message : String(closeErr),
				});
			}
		}
		if (fs.existsSync(tmpPath)) {
			try {
				fs.unlinkSync(tmpPath);
			} catch (unlinkErr) {
				logger.warn("Failed to remove journal temp file", {
					error: unlinkErr instanceof Error ? unlinkErr.message : String(unlinkErr),
				});
			}
		}
		throw err;
	}
}

function parseJsonlEntries(rawText) {
	const parsed = [];
	let skipped = 0;
	for (const line of String(rawText || "").split(/\r?\n/)) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		try {
			const obj = JSON.parse(trimmed);
			if (
				obj &&
				typeof obj === "object" &&
				!Array.isArray(obj) &&
				typeof obj.timestampIso === "string" &&
				typeof obj.message === "string"
			) {
				parsed.push(obj);
			} else {
				skipped += 1;
			}
		} catch (err) {
			skipped += 1;
			logger.debug("Skipped malformed journal JSONL line", {
				error: err instanceof Error ? err.message : String(err),
			});
		}
	}
	return { entries: parsed, skipped };
}

function serializeWithinLimits(entries, maxEntries, maxFileBytes) {
	while (entries.length > maxEntries) {
		entries.shift();
	}
	let lines = entries.map((e) => JSON.stringify(e));
	let serialized = lines.length > 0 ? `${lines.join("\n")}\n` : "";
	while (entries.length > 0 && Buffer.byteLength(serialized, "utf8") > maxFileBytes) {
		entries.shift();
		lines.shift();
		serialized = lines.length > 0 ? `${lines.join("\n")}\n` : "";
	}
	return serialized;
}

function createJournalRing({
	userDataDir = null,
	filePath: explicitFilePath = null,
	fileName = DEFAULT_JOURNAL_FILENAME,
	maxEntries = DEFAULT_MAX_ENTRIES,
	maxFileBytes = DEFAULT_MAX_FILE_BYTES,
	maxMessageChars = DEFAULT_MAX_MESSAGE_CHARS,
	flushDelayMs = DEFAULT_FLUSH_DELAY_MS,
	loadExisting = true,
} = {}) {
	const capEntries = Math.max(1, Math.min(2000, Math.floor(Number(maxEntries) || DEFAULT_MAX_ENTRIES)));
	const capBytes = Math.max(512, Math.floor(Number(maxFileBytes) || DEFAULT_MAX_FILE_BYTES));
	const capMsg = Math.max(40, Math.min(2000, Math.floor(Number(maxMessageChars) || DEFAULT_MAX_MESSAGE_CHARS)));
	const targetPath = explicitFilePath ? path.resolve(explicitFilePath) : resolveJournalFilePath(userDataDir, fileName);

	const entries = [];
	let dirty = false;
	let flushTimer = null;

	if (loadExisting && targetPath && fs.existsSync(targetPath)) {
		try {
			const stat = fs.lstatSync(targetPath);
			if (stat.isSymbolicLink() || !stat.isFile()) {
				logger.warn("Refusing to load non-regular diagnostic journal file", { targetPath });
			} else {
				const raw = fs.readFileSync(targetPath, "utf8");
				const { entries: loaded, skipped } = parseJsonlEntries(raw);
				entries.push(...loaded);
				serializeWithinLimits(entries, capEntries, capBytes);
				if (skipped > 0) {
					logger.warn("Skipped malformed entries while loading diagnostic journal", { skipped });
				}
			}
		} catch (err) {
			logger.warn("Failed to load existing diagnostic journal", {
				error: err instanceof Error ? err.message : String(err),
			});
		}
	}

	function cancelTimer() {
		if (flushTimer !== null) {
			clearTimeout(flushTimer);
			flushTimer = null;
		}
	}

	function flushSync() {
		cancelTimer();
		const serialized = serializeWithinLimits(entries, capEntries, capBytes);
		if (!targetPath) {
			dirty = false;
			return { ok: true, filePath: null, entryCount: entries.length, bytes: Buffer.byteLength(serialized, "utf8") };
		}
		try {
			writeTextAtomicSync(targetPath, serialized);
			dirty = false;
			return { ok: true, filePath: targetPath, entryCount: entries.length, bytes: Buffer.byteLength(serialized, "utf8") };
		} catch (err) {
			const errorMsg = err instanceof Error ? err.message : String(err);
			logger.warn("Failed to flush diagnostic journal to disk", { error: errorMsg });
			return { ok: false, filePath: targetPath, error: errorMsg };
		}
	}

	function scheduleFlush() {
		if (!targetPath || flushTimer !== null) return;
		flushTimer = setTimeout(() => {
			flushTimer = null;
			if (dirty) flushSync();
		}, Math.max(0, Number(flushDelayMs) || 0));
		if (typeof flushTimer.unref === "function") {
			flushTimer.unref();
		}
	}

	function push(kind, message, meta) {
		const entry = sanitizeJournalEntry(kind, message, meta, capMsg);
		entries.push(entry);
		serializeWithinLimits(entries, capEntries, capBytes);
		dirty = true;
		scheduleFlush();
		return entry;
	}

	function snapshot() {
		return entries.map((e) => ({ ...e }));
	}

	function readEntries() {
		if (!targetPath || !fs.existsSync(targetPath)) {
			return snapshot();
		}
		try {
			const stat = fs.lstatSync(targetPath);
			if (stat.isSymbolicLink() || !stat.isFile()) {
				logger.warn("Refusing to read non-regular diagnostic journal file", { targetPath });
				return snapshot();
			}
			const raw = fs.readFileSync(targetPath, "utf8");
			return parseJsonlEntries(raw).entries;
		} catch (err) {
			logger.warn("Failed to read diagnostic journal from disk", {
				error: err instanceof Error ? err.message : String(err),
			});
			return snapshot();
		}
	}

	function clear() {
		cancelTimer();
		entries.length = 0;
		dirty = false;
		if (targetPath && fs.existsSync(targetPath)) {
			try {
				writeTextAtomicSync(targetPath, "");
			} catch (err) {
				logger.warn("Failed to clear diagnostic journal file", {
					error: err instanceof Error ? err.message : String(err),
				});
			}
		}
	}

	function dispose() {
		cancelTimer();
		if (dirty) flushSync();
	}

	return {
		filePath: targetPath,
		maxEntries: capEntries,
		maxFileBytes: capBytes,
		push,
		flushSync,
		snapshot,
		readEntries,
		clear,
		dispose,
	};
}

module.exports = {
	DEFAULT_JOURNAL_FILENAME,
	DEFAULT_MAX_ENTRIES,
	DEFAULT_MAX_FILE_BYTES,
	createJournalRing,
	parseJsonlEntries,
	resolveJournalFilePath,
	sanitizeJournalEntry,
};
