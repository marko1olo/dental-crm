/**
 * DENTE Dental CRM — Honest TWAIN / WIA / HotFolder Scanner Bridge
 *
 * Scans real Windows TWAIN data sources (`C:\Windows\twain_32\*.ds`),
 * queries WIA (`WIA.DeviceManager`), validates configured HotFolders,
 * and streams detected radiograph files without hardcoded phantom sensors.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { createDesktopLogger } = require("./desktopLogger.cjs");
const {
	detectHardwareVendorFromPath,
	detectInstalledDentalHardware,
	parseHotFolderFilenameMetadata,
} = require("./dentalHardwareCatalog.cjs");
const {
	isBlockedExecutableName,
	isPathAllowed,
	isProtectedDesktopDataPath,
	validateEntryInsideRoot,
} = require("./pathGuard.cjs");
const {
	readJsonDurableSync,
	writeJsonDurableSync,
} = require("./zeroBrickFleetGuard.cjs");

const execFileAsync = promisify(execFile);
const logger = createDesktopLogger("TwainWiaScannerBridge");

const activeWatchers = new Map();
const MAX_ACTIVE_WATCHERS = 32;
const MAX_HANDLED_FILES_PER_WATCHER = 2048;
const HANDLED_HASH_PREFIX_LENGTH = 32;
const MAX_HOTFOLDER_READ_BYTES = 16 * 1024 * 1024;
const MAX_INLINE_PREVIEW_BYTES = 256 * 1024;
const MAX_PENDING_WATCH_EVENTS = 128;
const PENDING_WATCH_EVENTS_FILENAME = "pending-watch-events.json";
const DEFAULT_STABILITY_INTERVAL_MS = 400;
const DEFAULT_REQUIRED_STABLE_PASSES = 2;
const MAX_STABILITY_ATTEMPTS = 40;
const memoryPendingWatchQueue = { droppedOverflow: 0, items: [] };
const SUPPORTED_WATCH_EXTENSIONS = new Set([
	".dcm",
	".dicom",
	".ima",
	".stl",
	".ply",
	".obj",
	".pdf",
	".tif",
	".tiff",
	".jpg",
	".jpeg",
	".png",
	".bmp",
	".webp",
	".zip",
	".7z",
	".rar",
]);

function computeStreamingFileSha256(filePath) {
	return new Promise((resolve, reject) => {
		const hash = crypto.createHash("sha256");
		const rs = fs.createReadStream(filePath, { highWaterMark: 64 * 1024 });
		rs.on("data", (chunk) => hash.update(chunk));
		rs.on("error", reject);
		rs.on("end", () => resolve(hash.digest("hex")));
	});
}

async function probeFileUnlocked(filePath) {
	const handle = await fs.promises.open(filePath, "r");
	try {
		await handle.stat();
		return true;
	} finally {
		await handle.close();
	}
}

function unrefDelay(ms) {
	return new Promise((resolve) => {
		const t = setTimeout(resolve, Math.max(1, ms));
		if (typeof t.unref === "function") t.unref();
	});
}

function resolvePendingQueuePath(userDataDir) {
	if (typeof userDataDir !== "string" || !userDataDir.trim()) {
		return null;
	}
	return path.join(path.resolve(userDataDir.trim()), PENDING_WATCH_EVENTS_FILENAME);
}

function buildPendingWatchQueueRecord(payload) {
	const hasInlinePreview = Boolean(payload?.thumbnailDataUri);
	const rawPreviewStatus =
		typeof payload?.previewStatus === "string" && payload.previewStatus.trim().length > 0
			? payload.previewStatus
			: "preview_unavailable";
	return {
		callbackId: payload?.callbackId,
		filePath: String(payload?.filePath || ""),
		fileName: String(payload?.fileName || ""),
		fileSize: Number.isFinite(payload?.fileSize) && payload.fileSize >= 0 ? payload.fileSize : 0,
		sha256: typeof payload?.sha256 === "string" ? payload.sha256 : undefined,
		toothCode: typeof payload?.toothCode === "string" ? payload.toothCode : undefined,
		patientId: typeof payload?.patientId === "string" ? payload.patientId : undefined,
		vendor: typeof payload?.vendor === "string" ? payload.vendor : undefined,
		modality: typeof payload?.modality === "string" ? payload.modality : undefined,
		fileCategory: typeof payload?.fileCategory === "string" ? payload.fileCategory : undefined,
		photoProtocolSlot: payload?.photoProtocolSlot,
		detectedAt:
			typeof payload?.detectedAt === "string" && payload.detectedAt.trim().length > 0
				? payload.detectedAt
				: new Date().toISOString(),
		thumbnailDataUri: null,
		previewStatus: hasInlinePreview ? "preview_on_disk" : rawPreviewStatus,
		hasRawData: false,
	};
}

function buildPendingEventKey(record) {
	if (record?.sha256 && record.sha256.trim().length > 0) {
		return `sha256:${record.sha256.trim().toLowerCase()}`;
	}
	return `file:${record?.filePath || ""}|${record?.fileSize || 0}|${record?.detectedAt || ""}`;
}

function readPendingQueueState(userDataDir) {
	const queuePath = resolvePendingQueuePath(userDataDir);
	if (!queuePath) {
		return {
			queuePath: null,
			state: {
				droppedOverflow: memoryPendingWatchQueue.droppedOverflow,
				items: memoryPendingWatchQueue.items.slice(),
			},
		};
	}
	const raw = readJsonDurableSync(queuePath);
	const items = Array.isArray(raw?.items)
		? raw.items.filter((item) => item && typeof item === "object" && typeof item.filePath === "string")
		: [];
	const droppedOverflow =
		Number.isInteger(raw?.droppedOverflow) && raw.droppedOverflow > 0 ? raw.droppedOverflow : 0;
	return { queuePath, state: { droppedOverflow, items } };
}

function writePendingQueueState(queuePath, state) {
	if (!queuePath) {
		memoryPendingWatchQueue.droppedOverflow = state.droppedOverflow;
		memoryPendingWatchQueue.items = state.items.slice(0, MAX_PENDING_WATCH_EVENTS);
		return;
	}
	writeJsonDurableSync(queuePath, {
		version: 1,
		droppedOverflow: state.droppedOverflow,
		items: state.items,
		updatedAtIso: new Date().toISOString(),
	});
}

function enqueuePendingWatchEvent(payload, options = {}) {
	const record = buildPendingWatchQueueRecord(payload);
	if (!record.filePath || !record.fileName) {
		return { queued: false, reason: "invalid_payload", queueSize: 0, droppedOverflow: 0 };
	}
	const { queuePath, state } = readPendingQueueState(options.userDataDir);
	const dedupeKey = buildPendingEventKey(record);
	if (state.items.some((item) => buildPendingEventKey(item) === dedupeKey)) {
		return {
			queued: false,
			duplicate: true,
			queueSize: state.items.length,
			droppedOverflow: state.droppedOverflow,
		};
	}

	let droppedNow = 0;
	while (state.items.length >= MAX_PENDING_WATCH_EVENTS) {
		state.items.shift();
		state.droppedOverflow += 1;
		droppedNow += 1;
	}
	if (droppedNow > 0) {
		logger.warn("Pending Watch Folder queue reached capacity; evicted oldest event(s)", {
			maxItems: MAX_PENDING_WATCH_EVENTS,
			droppedNow,
			totalDroppedOverflow: state.droppedOverflow,
		});
	}
	state.items.push(record);
	try {
		writePendingQueueState(queuePath, state);
	} catch (err) {
		logger.warn("Failed to persist pending Watch Folder event queue", {
			queuePath,
			error: err instanceof Error ? err.message : String(err),
		});
		return {
			queued: false,
			reason: "persist_failed",
			queueSize: state.items.length,
			droppedOverflow: state.droppedOverflow,
		};
	}
	return {
		queued: true,
		queueSize: state.items.length,
		droppedOverflow: state.droppedOverflow,
	};
}

function drainPendingWatchEvents(options = {}) {
	const { queuePath, state } = readPendingQueueState(options.userDataDir);
	const requestedMax = Number.parseInt(String(options.maxItems ?? MAX_PENDING_WATCH_EVENTS), 10);
	const limit = Number.isFinite(requestedMax) && requestedMax > 0
		? Math.min(MAX_PENDING_WATCH_EVENTS, requestedMax)
		: MAX_PENDING_WATCH_EVENTS;

	if (state.items.length === 0 && state.droppedOverflow === 0) {
		return { events: [], remaining: 0, droppedOverflow: 0 };
	}

	const events = state.items.slice(0, limit);
	const rest = state.items.slice(limit);
	const droppedOverflow = state.droppedOverflow;
	try {
		writePendingQueueState(queuePath, { droppedOverflow: 0, items: rest });
	} catch (err) {
		logger.warn("Failed to persist drained Watch Folder queue state", {
			queuePath,
			error: err instanceof Error ? err.message : String(err),
		});
	}
	return {
		events,
		remaining: rest.length,
		droppedOverflow,
	};
}

function clearPendingWatchEventsForTest() {
	memoryPendingWatchQueue.droppedOverflow = 0;
	memoryPendingWatchQueue.items = [];
}

/**
 * 08P / MANDATE §4 HotFolder Gate:
 * 1. Rejects Zip-Slip (`..`, absolute paths, null bytes, UNC) via `pathGuard`.
 * 2. Rejects executables (`.exe/.bat/.cmd/.ps1/.dll/...`) with `EXECUTABLE_BLOCKED`.
 * 3. Rejects symlinks (`lstat`) and realpath escapes (`SYMLINK_REJECTED`).
 * 4. Enforces 2-pass stability (`400ms × 2` on `(size, mtimeMs)` + `fs.open` lock check).
 * 5. Computes streaming SHA-256 (0 `readFileSync`) for deterministic deduplication.
 */
async function inspectAndStabilizeWatchFile(rootDir, entryName, options = {}) {
	const resolvedRoot = path.resolve(String(rootDir || ""));
	const entryCheck = validateEntryInsideRoot(resolvedRoot, String(entryName || ""));
	if (!entryCheck.allowed) {
		return {
			accepted: false,
			code: "PATH_TRAVERSAL_REJECTED",
			reason: entryCheck.reason,
		};
	}

	if (isBlockedExecutableName(entryName)) {
		return {
			accepted: false,
			code: "EXECUTABLE_BLOCKED",
			reason: `Blocked executable file in Watch Folder: ${path.basename(entryName)}`,
		};
	}

	const ext = path.extname(entryName).toLowerCase();
	if (!SUPPORTED_WATCH_EXTENSIONS.has(ext)) {
		return {
			accepted: false,
			code: "UNSUPPORTED_EXTENSION",
			reason: `Unsupported Watch Folder extension: ${ext || "(none)"}`,
		};
	}

	const fullPath = entryCheck.resolvedPath;
	let initialLstat;
	try {
		initialLstat = await fs.promises.lstat(fullPath);
	} catch (err) {
		return {
			accepted: false,
			code: "FILE_INACCESSIBLE",
			reason: err instanceof Error ? err.message : String(err),
		};
	}

	if (initialLstat.isSymbolicLink()) {
		return {
			accepted: false,
			code: "SYMLINK_REJECTED",
			reason: "Symbolic links are forbidden inside Watch Folder",
		};
	}
	if (!initialLstat.isFile()) {
		return {
			accepted: false,
			code: "NOT_A_REGULAR_FILE",
			reason: "Target entry is not a regular file",
		};
	}

	const pathVerdict = isPathAllowed(fullPath, [resolvedRoot]);
	if (!pathVerdict.allowed) {
		return {
			accepted: false,
			code: "SYMLINK_REJECTED",
			reason: pathVerdict.reason,
		};
	}

	const stabilityIntervalMs = Math.max(10, Number(options.stabilityIntervalMs) || DEFAULT_STABILITY_INTERVAL_MS);
	const requiredPasses = Math.max(2, Number(options.requiredStablePasses) || DEFAULT_REQUIRED_STABLE_PASSES);
	const maxAttempts = Math.max(requiredPasses + 1, Number(options.maxAttempts) || MAX_STABILITY_ATTEMPTS);

	let prevSize = initialLstat.size;
	let prevMtimeMs = Math.trunc(initialLstat.mtimeMs);
	let stablePasses = 0;

	for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
		if (options.isCancelled?.()) {
			return { accepted: false, code: "WATCHER_CLOSED", reason: "Watcher closed during stability probe" };
		}
		await unrefDelay(stabilityIntervalMs);
		if (options.isCancelled?.()) {
			return { accepted: false, code: "WATCHER_CLOSED", reason: "Watcher closed during stability probe" };
		}

		let cur;
		try {
			cur = await fs.promises.lstat(fullPath);
		} catch (err) {
			return {
				accepted: false,
				code: "FILE_DISAPPEARED",
				reason: err instanceof Error ? err.message : String(err),
			};
		}
		if (cur.isSymbolicLink() || !cur.isFile()) {
			return { accepted: false, code: "SYMLINK_REJECTED", reason: "Entry changed to symlink or non-file" };
		}

		const curMtimeMs = Math.trunc(cur.mtimeMs);
		if (cur.size > 0 && cur.size === prevSize && curMtimeMs === prevMtimeMs) {
			try {
				await probeFileUnlocked(fullPath);
				stablePasses += 1;
				if (stablePasses >= requiredPasses) {
					const sha256 = await computeStreamingFileSha256(fullPath);
					return {
						accepted: true,
						code: "STABLE_READY",
						filePath: fullPath,
						fileName: path.basename(fullPath),
						ext,
						sizeBytes: cur.size,
						mtimeMs: cur.mtimeMs,
						sha256,
					};
				}
			} catch (lockErr) {
				const errCode = lockErr && typeof lockErr === "object" ? lockErr.code : undefined;
				if (errCode !== "EBUSY" && errCode !== "EACCES" && errCode !== "EPERM") {
					return {
						accepted: false,
						code: "FILE_LOCK_PROBE_ERROR",
						reason: lockErr instanceof Error ? lockErr.message : String(lockErr),
					};
				}
				stablePasses = 0;
			}
		} else {
			prevSize = cur.size;
			prevMtimeMs = curMtimeMs;
			stablePasses = 0;
		}
	}

	return {
		accepted: false,
		code: "FILE_UNSTABLE_TIMEOUT",
		reason: `File did not stabilize after ${maxAttempts} checks (${stabilityIntervalMs}ms interval)`,
	};
}

async function scanTwainDataSources(twainDirs = ["C:\\Windows\\twain_32", "C:\\Windows\\twain_64"]) {
	const sources = [];
	const dirs = Array.isArray(twainDirs) ? twainDirs : [twainDirs];

	async function walk(dirPath, depth) {
		if (depth > 2) return;
		let entries;
		try {
			entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
		} catch (err) {
			const code = err && typeof err === "object" ? err.code : undefined;
			if (code !== "ENOENT") {
				logger.warn("Unable to read TWAIN directory", { dirPath, error: err instanceof Error ? err.message : String(err) });
			}
			return;
		}

		for (const entry of entries) {
			const fullPath = path.join(dirPath, entry.name);
			if (entry.isDirectory()) {
				await walk(fullPath, depth + 1);
			} else if (entry.isFile() && entry.name.toLowerCase().endsWith(".ds")) {
				const baseName = path.basename(entry.name, ".ds");
				const vendor = detectHardwareVendorFromPath(fullPath);
				sources.push({
					id: `twain-ds-${baseName.toLowerCase().replace(/[^a-z0-9_-]/g, "-")}`,
					name: `${baseName} (TWAIN .ds)`,
					type: /cam/i.test(baseName) ? "camera" : /wia/i.test(baseName) ? "scanner" : "sensor",
					source: "twain_ds",
					vendor,
					driverPath: fullPath,
					driverInstalled: true,
					connected: false,
					status: "driver_detected",
				});
			}
		}
	}

	for (const dir of dirs) {
		if (typeof dir === "string" && dir.trim()) {
			await walk(dir.trim(), 0);
		}
	}

	return sources;
}

async function queryWiaDevices(options = {}) {
	if (typeof options.wiaQueryFn === "function") {
		return await options.wiaQueryFn();
	}
	if (process.platform !== "win32" || options.skipWia === true) {
		return [];
	}

	const psCommand = [
		"$mgr = New-Object -ComObject WIA.DeviceManager;",
		"$items = @();",
		"foreach ($d in $mgr.DeviceInfos) {",
		"  $name = $d.Properties['Name'].Value;",
		"  $items += [PSCustomObject]@{ DeviceID = $d.DeviceID; Name = $name; Type = [int]$d.Type };",
		"}",
		"$items | ConvertTo-Json -Compress",
	].join(" ");

	try {
		const { stdout } = await execFileAsync(
			"powershell.exe",
			["-NoProfile", "-NonInteractive", "-Command", psCommand],
			{ encoding: "utf8", timeout: Number(options.wiaTimeoutMs || 2000), windowsHide: true },
		);
		const trimmed = stdout.trim();
		if (!trimmed) return [];
		const parsed = JSON.parse(trimmed);
		const list = Array.isArray(parsed) ? parsed : [parsed];
		return list
			.filter((d) => d && (d.Name || d.DeviceID))
			.map((d) => {
				const name = String(d.Name || d.DeviceID);
				const deviceType = d.Type === 3 ? "camera" : "scanner";
				return {
					id: `wia-${String(d.DeviceID || name).toLowerCase().replace(/[^a-z0-9_-]/g, "-")}`,
					name: `${name} (WIA)`,
					type: deviceType,
					source: "wia",
					vendor: detectHardwareVendorFromPath(name),
					deviceId: String(d.DeviceID || ""),
					connected: true,
				};
			});
	} catch (err) {
		logger.warn("Windows WIA device query failed or timed out", {
			error: err instanceof Error ? err.message : String(err),
		});
		return [];
	}
}

function hasBinaryOnPath(binaryName, deps = {}) {
	if (typeof binaryName !== "string" || !binaryName.trim() || /[\\/\0]/.test(binaryName)) {
		return false;
	}
	const rawPath = typeof deps.pathEnv === "string" ? deps.pathEnv : process.env.PATH || "";
	const existsFn = typeof deps.existsSyncFn === "function" ? deps.existsSyncFn : fs.existsSync;
	const separator = typeof deps.pathDelimiter === "string" ? deps.pathDelimiter : path.delimiter;
	for (const rawDir of rawPath.split(separator)) {
		const dir = rawDir.trim();
		if (!dir) continue;
		const candidate = path.join(dir, binaryName.trim());
		if (existsFn(candidate)) {
			return true;
		}
	}
	return false;
}

function parseSaneDeviceList(stdout) {
	const devices = [];
	const lineRe = /^device `([^']+)' is a (.+)$/i;
	for (const rawLine of String(stdout || "").split(/\r?\n/)) {
		const match = lineRe.exec(rawLine.trim());
		if (!match?.[1] || !match?.[2]) continue;
		const deviceId = match[1].trim();
		const name = match[2].trim();
		devices.push({
			id: `sane-${deviceId.toLowerCase().replace(/[^a-z0-9_-]/g, "-")}`,
			name: `${name} (SANE)`,
			type: "scanner",
			source: "sane",
			vendor: detectHardwareVendorFromPath(`${deviceId} ${name}`),
			deviceId,
			connected: true,
		});
	}
	return devices;
}

async function querySaneDevices(options = {}) {
	if (typeof options.saneQueryFn === "function") {
		return await options.saneQueryFn();
	}
	const platform = options.platform || process.platform;
	if (platform === "win32" || options.skipSane === true) {
		return [];
	}
	const runExecFile =
		typeof options.execFileAsyncFn === "function" ? options.execFileAsyncFn : execFileAsync;
	try {
		const { stdout } = await runExecFile("scanimage", ["-L"], {
			encoding: "utf8",
			timeout: Number(options.saneTimeoutMs || 2000),
		});
		return parseSaneDeviceList(stdout);
	} catch (err) {
		const code = err && typeof err === "object" ? err.code : undefined;
		if (code === "ENOENT") {
			logger.debug("SANE scanimage not installed; skipping POSIX scanner probe");
			return [];
		}
		logger.warn("POSIX SANE device query failed or timed out", {
			platform,
			error: err instanceof Error ? err.message : String(err),
		});
		return [];
	}
}

function validateWatchFolderPathFormat(folderPath) {
	if (!folderPath || typeof folderPath !== "string" || !folderPath.trim()) {
		return { valid: false, error: "Путь HotFolder не указан" };
	}
	const trimmed = folderPath.trim();
	if (trimmed.includes("\0") || /^(?:\\\\|\/\/)/.test(trimmed)) {
		return { valid: false, error: "Недопустимый путь HotFolder" };
	}
	if (/%(?:2e|2f|5c|00)/i.test(trimmed)) {
		return { valid: false, error: "Путь HotFolder содержит недопустимые экранированные символы" };
	}
	const segments = trimmed.replace(/\\/g, "/").split("/");
	if (segments.includes("..")) {
		return { valid: false, error: "Путь HotFolder не должен содержать переходы '..'" };
	}
	if (!path.isAbsolute(trimmed)) {
		return { valid: false, error: "Путь HotFolder должен быть абсолютным" };
	}
	return { valid: true, trimmed };
}

async function validateHotFolderPath(folderPath) {
	const formatCheck = validateWatchFolderPathFormat(folderPath);
	if (!formatCheck.valid) {
		return { valid: false, exists: false, writable: false, error: formatCheck.error };
	}
	const resolved = path.resolve(formatCheck.trimmed);
	if (isProtectedDesktopDataPath(resolved)) {
		return { valid: false, exists: false, writable: false, path: resolved, error: "Запрещён доступ к каталогу базы данных" };
	}
	try {
		const lstat = await fs.promises.lstat(resolved);
		if (lstat.isSymbolicLink() || !lstat.isDirectory()) {
			return { valid: false, exists: true, writable: false, path: resolved, error: "Указанный путь не является обычной папкой" };
		}
		await fs.promises.access(resolved, fs.constants.R_OK);
		let writable = false;
		try {
			await fs.promises.access(resolved, fs.constants.W_OK);
			writable = true;
		} catch (writeErr) {
			logger.debug("HotFolder is read-only", { path: resolved, error: writeErr instanceof Error ? writeErr.message : String(writeErr) });
		}
		return {
			valid: true,
			exists: true,
			writable,
			path: resolved,
			vendor: detectHardwareVendorFromPath(resolved),
		};
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		return { valid: false, exists: false, writable: false, path: resolved, error: `Папка недоступна: ${msg}` };
	}
}

async function getTwainDevices(options = {}) {
	const [twainSources, wiaDevices, saneDevices] = await Promise.all([
		scanTwainDataSources(options.twainDirs),
		queryWiaDevices(options),
		querySaneDevices(options),
	]);

	const devices = [...twainSources, ...wiaDevices, ...saneDevices];
	const configuredHotFolders = Array.isArray(options.hotFolders) ? options.hotFolders : [];

	for (const folder of configuredHotFolders) {
		const check = await validateHotFolderPath(folder);
		const vendor = check.vendor || detectHardwareVendorFromPath(String(folder));
		devices.push({
			id: `hotfolder-${vendor}-${Buffer.from(String(folder)).toString("hex").slice(0, 8)}`,
			name: `HotFolder (${path.basename(String(folder)) || folder})`,
			type: "sensor",
			source: "hot_folder",
			vendor,
			folderPath: check.path || String(folder),
			connected: check.valid,
			...(check.error ? { error: check.error } : {}),
		});
	}

	if (options.includeInstalledPresets !== false) {
		const installed = detectInstalledDentalHardware();
		for (const hw of installed) {
			devices.push({
				id: `installed-${hw.vendor}-${hw.presetId}`,
				name: hw.name,
				type: hw.family === "photo_protocol" ? "camera" : hw.family === "document_scanner" ? "scanner" : "sensor",
				source: "installed_software",
				vendor: hw.vendor,
				folderPath: hw.detectedPath,
				driverInstalled: true,
				connected: false,
				status: "folder_configured",
			});
		}
	}

	return devices;
}

async function unlinkTempFileQuietly(filePath) {
	if (!filePath || typeof filePath !== "string") return;
	try {
		await fs.promises.unlink(filePath);
	} catch (unlinkErr) {
		const code = unlinkErr && typeof unlinkErr === "object" ? unlinkErr.code : undefined;
		if (code !== "ENOENT") {
			logger.debug("Failed to remove temporary scanner file", {
				filePath,
				error: unlinkErr instanceof Error ? unlinkErr.message : String(unlinkErr),
			});
		}
	}
}

async function readTempCaptureWithinLimit(filePath, deviceId) {
	let stat;
	try {
		stat = await fs.promises.lstat(filePath);
	} catch (err) {
		const code = err && typeof err === "object" ? err.code : undefined;
		if (code === "ENOENT") return { status: "missing", buffer: null };
		throw err;
	}
	if (stat.isSymbolicLink() || !stat.isFile()) {
		return {
			status: "rejected",
			result: {
				success: false,
				status: "invalid_temp_output",
				error: "Временный файл сканера недоступен или указывает на ссылку.",
				deviceId,
			},
		};
	}
	if (stat.size > MAX_HOTFOLDER_READ_BYTES) {
		return {
			status: "rejected",
			result: {
				success: false,
				status: "file_too_large",
				error: `Файл сканера превышает лимит (${stat.size} байт).`,
				deviceId,
			},
		};
	}
	return { status: "ok", buffer: await fs.promises.readFile(filePath) };
}

function resolveRadiographMime(filePath) {
	const ext = path.extname(filePath).toLowerCase();
	if (ext === ".dcm" || ext === ".dicom") return "application/dicom";
	if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
	if (ext === ".tif" || ext === ".tiff") return "image/tiff";
	return `image/${ext.replace(".", "")}`;
}

async function acquireViaWindowsWia(deviceId, options = {}, deps = {}) {
	const platform = deps.platform || process.platform;
	if (typeof deps.wiaAcquireFn === "function") {
		return await deps.wiaAcquireFn(deviceId, options);
	}
	if (platform !== "win32") {
		return null;
	}
	const runExecFile = typeof deps.execFileAsyncFn === "function" ? deps.execFileAsyncFn : execFileAsync;
	const tempDir = deps.tempDir || os.tmpdir();
	const targetOut = path.join(tempDir, `dente_wia_${Date.now()}_${crypto.randomBytes(4).toString("hex")}.jpg`);
	const psScript = [
		"$ErrorActionPreference = 'Stop'",
		"$dlg = New-Object -ComObject WIA.CommonDialog",
		"$img = $dlg.ShowAcquireImage()",
		"if ($img -ne $null) { $img.SaveFile($env:DENTE_WIA_OUT); Write-Output 'ACQUIRED' }",
	].join("; ");

	try {
		const { stdout } = await runExecFile(
			"powershell.exe",
			["-NoProfile", "-STA", "-Command", psScript],
			{
				timeout: options.wiaTimeoutMs || 15000,
				windowsHide: false,
				env: { ...process.env, DENTE_WIA_OUT: targetOut },
			},
		);
		if (String(stdout || "").includes("ACQUIRED")) {
			const readRes = await readTempCaptureWithinLimit(targetOut, deviceId);
			if (readRes.status === "rejected") {
				return readRes.result;
			}
			if (readRes.status === "ok" && readRes.buffer) {
				return {
					success: true,
					source: "wia",
					dataBase64: `data:image/jpeg;base64,${readRes.buffer.toString("base64")}`,
					deviceId,
					vendor: detectHardwareVendorFromPath(deviceId || ""),
				};
			}
		}
	} catch (err) {
		logger.debug("WIA ShowAcquireImage unavailable or cancelled, falling back to HotFolder", {
			deviceId,
			error: err instanceof Error ? err.message : String(err),
		});
	} finally {
		await unlinkTempFileQuietly(targetOut);
	}
	return null;
}

async function acquireViaOutOfProcessTwainHelper(deviceId, options = {}, deps = {}) {
	const helperPath =
		options.twainHelperPath ||
		process.env.DENTE_TWAIN_HELPER_PATH ||
		path.join(__dirname, "..", "sidecars", "dente-twain-helper", "dente-twain-helper.exe");
	const existsFn = typeof deps.existsSyncFn === "function" ? deps.existsSyncFn : fs.existsSync;
	if (!helperPath || !existsFn(helperPath)) {
		return null;
	}
	const runExec = typeof deps.execFileAsyncFn === "function" ? deps.execFileAsyncFn : execFileAsync;
	const tempDir = deps.tempDir || os.tmpdir();
	const tempOut = path.join(tempDir, `dente-twain-${Date.now()}_${crypto.randomBytes(4).toString("hex")}.png`);
	let validatedCandidatePath = null;
	try {
		const { stdout } = await runExec(
			helperPath,
			["--device-id", String(deviceId || "default"), "--output", tempOut],
			{ timeout: Number(options.timeoutMs || 15000), windowsHide: true },
		);
		const parsed = JSON.parse(String(stdout || "{}").trim());
		if (!parsed || !parsed.success) return null;
		let candidatePath = tempOut;
		if (parsed.filePath) {
			const tempVerdict = isPathAllowed(String(parsed.filePath), [tempDir]);
			if (!tempVerdict.allowed) {
				logger.warn("Blocked TWAIN helper filePath outside tempDir", {
					deviceId,
					reason: tempVerdict.reason,
				});
				return {
					success: false,
					status: "invalid_temp_output",
					error: "Временный файл модуля сканера указывает за пределы разрешённого каталога.",
					deviceId,
				};
			}
			candidatePath = tempVerdict.resolvedPath;
		}
		validatedCandidatePath = candidatePath;
		const readRes = await readTempCaptureWithinLimit(candidatePath, deviceId);
		if (readRes.status === "rejected") {
			return readRes.result;
		}
		const fileBuf = readRes.status === "ok" ? readRes.buffer : null;
		const pointsToTempOut = path.resolve(candidatePath) === path.resolve(tempOut);
		return {
			success: true,
			...(!pointsToTempOut && parsed.filePath ? { filePath: candidatePath } : {}),
			dataBase64: fileBuf
				? `data:image/png;base64,${fileBuf.toString("base64")}`
				: parsed.dataBase64,
			deviceId,
			vendor: detectHardwareVendorFromPath(deviceId || ""),
			source: "twain_out_of_process_helper",
		};
	} catch (err) {
		logger.warn("Out-of-process 32-bit TWAIN helper failed, falling back", {
			deviceId,
			error: err instanceof Error ? err.message : String(err),
		});
		return null;
	} finally {
		if (validatedCandidatePath && path.resolve(validatedCandidatePath) !== path.resolve(tempOut)) {
			await unlinkTempFileQuietly(validatedCandidatePath);
		}
		await unlinkTempFileQuietly(tempOut);
	}
}

async function acquireTwainImage(deviceId, options = {}, deps = {}) {
	const helperRes = await acquireViaOutOfProcessTwainHelper(deviceId, options, deps);
	if (helperRes) {
		return helperRes;
	}
	if (options.preferWia !== false && (!options.hotFolders || options.forceWia)) {
		const wiaResult = await acquireViaWindowsWia(deviceId, options, deps);
		if (wiaResult) {
			return wiaResult;
		}
	}

	const vendorKey = deviceId ? String(deviceId).replace(/^twain-/, "").split("-")[0] : "scans";
	const candidateFolders = [];
	if (Array.isArray(options.hotFolders)) {
		candidateFolders.push(...options.hotFolders);
	}
	candidateFolders.push(path.join("C:\\DenteHotFolder", vendorKey));

	for (const hotFolder of candidateFolders) {
		const validation = await validateHotFolderPath(hotFolder);
		if (!validation.valid) continue;

		try {
			const files = (await fs.promises.readdir(validation.path))
				.filter((f) => /\.(dcm|dicom|tif|tiff|png|jpg|jpeg)$/i.test(f))
				.sort();
			if (files.length > 0) {
				const latestName = files[files.length - 1];
				const inspection = await inspectAndStabilizeWatchFile(validation.path, latestName, {
					stabilityIntervalMs: options.stabilityIntervalMs,
					requiredStablePasses: options.requiredStablePasses,
					maxAttempts: options.maxAttempts,
				});
				if (!inspection.accepted) {
					return {
						success: false,
						status: inspection.code === "FILE_UNSTABLE_TIMEOUT" ? "file_unstable" : "file_rejected",
						code: inspection.code,
						error: inspection.reason,
						deviceId,
					};
				}
				if (inspection.sizeBytes > MAX_HOTFOLDER_READ_BYTES) {
					return {
						success: false,
						status: "file_too_large",
						error: `Файл снимка превышает лимит прямого буфера (${inspection.sizeBytes} байт). Используйте потоковую загрузку.`,
						deviceId,
					};
				}
				const fileBuf = await fs.promises.readFile(inspection.filePath);
				const mime = resolveRadiographMime(inspection.filePath);
				return {
					success: true,
					filePath: inspection.filePath,
					sha256: inspection.sha256,
					dataBase64: `data:${mime};base64,${fileBuf.toString("base64")}`,
					deviceId,
					vendor: detectHardwareVendorFromPath(deviceId || inspection.filePath),
				};
			}
		} catch (err) {
			return {
				success: false,
				status: "acquisition_error",
				error: `Ошибка чтения HotFolder: ${err instanceof Error ? err.message : String(err)}`,
				deviceId,
			};
		}
	}

	return {
		success: false,
		status: "hardware_offline",
		error: `Визиограф '${deviceId || "default"}' не передал снимок. Проверьте подключение датчика или папку HotFolder.`,
		deviceId,
		vendor: detectHardwareVendorFromPath(deviceId || ""),
	};
}

function setupDicomFolderWatch(folderPath, callbackId, getMainWindow, options = {}) {
	const formatCheck = validateWatchFolderPathFormat(folderPath);
	if (!formatCheck.valid) {
		return { success: false, error: formatCheck.error || "Не указана допустимая папка для мониторинга" };
	}
	const resolvedFolder = path.resolve(formatCheck.trimmed);
	if (isProtectedDesktopDataPath(resolvedFolder)) {
		return { success: false, error: "Мониторинг каталога базы данных запрещён" };
	}
	if (!fs.existsSync(resolvedFolder)) {
		return { success: false, error: "Указанная папка для мониторинга не существует" };
	}
	try {
		const folderLstat = fs.lstatSync(resolvedFolder);
		if (folderLstat.isSymbolicLink() || !folderLstat.isDirectory()) {
			return { success: false, error: "Целевая папка мониторинга не может быть символической ссылкой" };
		}
	} catch (err) {
		return { success: false, error: `Недоступная папка мониторинга: ${err instanceof Error ? err.message : String(err)}` };
	}

	if (activeWatchers.has(resolvedFolder)) {
		return { success: true };
	}
	if (activeWatchers.size >= MAX_ACTIVE_WATCHERS) {
		const oldestKey = activeWatchers.keys().next().value;
		if (oldestKey) unwatchDicomFolder(oldestKey);
	}

	try {
		const handledHashes = new Map();
		const inFlightPaths = new Set();
		const pendingTimers = new Map();
		let closed = false;

		const stabilityIntervalMs = Number(options.stabilityIntervalMs) || DEFAULT_STABILITY_INTERVAL_MS;
		const requiredStablePasses = Number(options.requiredStablePasses) || DEFAULT_REQUIRED_STABLE_PASSES;
		const maxAttempts = Number(options.maxAttempts) || MAX_STABILITY_ATTEMPTS;

		const watcher = fs.watch(resolvedFolder, (_eventType, fileName) => {
			if (!fileName || closed) return;
			const rawName = String(fileName);
			const entryCheck = validateEntryInsideRoot(resolvedFolder, rawName);
			if (!entryCheck.allowed) {
				if (typeof options.onRejected === "function") {
					options.onRejected({ fileName: rawName, code: "PATH_TRAVERSAL_REJECTED", reason: entryCheck.reason });
				}
				return;
			}
			if (isBlockedExecutableName(rawName)) {
				if (typeof options.onRejected === "function") {
					options.onRejected({ fileName: rawName, code: "EXECUTABLE_BLOCKED", reason: "Executable blocked" });
				}
				return;
			}
			const ext = path.extname(rawName).toLowerCase();
			if (!SUPPORTED_WATCH_EXTENSIONS.has(ext)) return;

			const fullPath = entryCheck.resolvedPath;
			if (inFlightPaths.has(fullPath)) return;

			const prevTimer = pendingTimers.get(fullPath);
			if (prevTimer) {
				clearTimeout(prevTimer);
				pendingTimers.delete(fullPath);
			}

			const triggerTimer = setTimeout(async () => {
				pendingTimers.delete(fullPath);
				if (closed || inFlightPaths.has(fullPath)) return;
				inFlightPaths.add(fullPath);
				try {
					const inspection = await inspectAndStabilizeWatchFile(resolvedFolder, rawName, {
						stabilityIntervalMs,
						requiredStablePasses,
						maxAttempts,
						isCancelled: () => closed,
					});
					if (!inspection.accepted) {
						if (typeof options.onRejected === "function") {
							options.onRejected({ fileName: rawName, code: inspection.code, reason: inspection.reason });
						}
						return;
					}

					const hashPrefix = inspection.sha256.slice(0, HANDLED_HASH_PREFIX_LENGTH);
					if (handledHashes.has(hashPrefix)) {
						if (typeof options.onDuplicate === "function") {
							options.onDuplicate({ filePath: inspection.filePath, sha256: inspection.sha256 });
						}
						return;
					}
					if (handledHashes.size >= MAX_HANDLED_FILES_PER_WATCHER) {
						const oldestHash = handledHashes.keys().next().value;
						if (oldestHash) handledHashes.delete(oldestHash);
					}
					handledHashes.set(hashPrefix, {
						filePath: inspection.filePath,
						detectedAtMs: Date.now(),
					});

					const meta = parseHotFolderFilenameMetadata(rawName, fullPath);
					const { toothCode, patientId, vendor, modality, fileCategory, photoProtocolSlot } = meta;
					let thumbnailDataUri = null;
					let previewStatus = "preview_unavailable";
					const isStandardImage = [".jpg", ".jpeg", ".png", ".bmp", ".webp"].includes(ext);

					if (isStandardImage && inspection.sizeBytes <= MAX_INLINE_PREVIEW_BYTES) {
						const imgBuf = await fs.promises.readFile(fullPath);
						const mime = ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : `image/${ext.slice(1)}`;
						thumbnailDataUri = `data:${mime};base64,${imgBuf.toString("base64")}`;
						previewStatus = "ready";
					} else if (
						ext === ".dcm" ||
						ext === ".dicom" ||
						ext === ".ima" ||
						inspection.sizeBytes > MAX_INLINE_PREVIEW_BYTES ||
						ext === ".zip" ||
						ext === ".7z" ||
						ext === ".rar"
					) {
						previewStatus = "requires_streaming_decode";
					}

					const basePayload = {
						callbackId,
						filePath: fullPath,
						fileName: rawName,
						fileSize: inspection.sizeBytes,
						sha256: inspection.sha256,
						toothCode,
						patientId,
						vendor,
						modality,
						detectedAt: new Date().toISOString(),
						thumbnailDataUri,
						previewStatus,
						hasRawData: Boolean(thumbnailDataUri),
					};
					const hardwarePayload = {
						...basePayload,
						fileCategory,
						photoProtocolSlot,
					};

					if (typeof options.onDetected === "function") {
						options.onDetected(hardwarePayload);
					}

					const mainWindow = typeof getMainWindow === "function" ? getMainWindow() : null;
					const canDeliverToWindow = Boolean(
						mainWindow &&
						!mainWindow.isDestroyed?.() &&
						mainWindow.webContents &&
						!mainWindow.webContents.isDestroyed?.() &&
						typeof mainWindow.webContents.send === "function",
					);
					if (canDeliverToWindow) {
						try {
							mainWindow.webContents.send("dente:dicom-file-detected", basePayload);
							mainWindow.webContents.send("dente:hardware-file-detected", hardwarePayload);
						} catch (sendErr) {
							logger.warn("Main window IPC delivery failed; queueing Watch Folder metadata", {
								fileName: rawName,
								error: sendErr instanceof Error ? sendErr.message : String(sendErr),
							});
							enqueuePendingWatchEvent(hardwarePayload, { userDataDir: options.userDataDir });
						}
					} else {
						enqueuePendingWatchEvent(hardwarePayload, { userDataDir: options.userDataDir });
					}
				} catch (err) {
					logger.debug("Transient read/lock skip during hot-folder event", {
						fullPath,
						error: err instanceof Error ? err.message : String(err),
					});
				} finally {
					inFlightPaths.delete(fullPath);
				}
			}, Math.min(100, stabilityIntervalMs));
			if (typeof triggerTimer.unref === "function") triggerTimer.unref();
			pendingTimers.set(fullPath, triggerTimer);
		});

		activeWatchers.set(resolvedFolder, {
			watcher,
			pendingTimers,
			markClosed: () => {
				closed = true;
				for (const timer of pendingTimers.values()) {
					clearTimeout(timer);
				}
				pendingTimers.clear();
			},
		});
		return { success: true };
	} catch (err) {
		return { success: false, error: `Ошибка мониторинга папки: ${err instanceof Error ? err.message : String(err)}` };
	}
}

function unwatchDicomFolder(folderPath) {
	const resolvedFolder = typeof folderPath === "string" && folderPath.trim() ? path.resolve(folderPath.trim()) : folderPath;
	const entry = activeWatchers.get(resolvedFolder) || activeWatchers.get(folderPath);
	if (entry) {
		entry.markClosed();
		try {
			entry.watcher.close();
		} catch (err) {
			logger.warn("Error closing directory watcher", { folderPath: resolvedFolder, error: err instanceof Error ? err.message : String(err) });
		}
		activeWatchers.delete(resolvedFolder);
		activeWatchers.delete(folderPath);
	}
	return { success: true };
}

function closeAllWatchers() {
	for (const [folderPath, entry] of activeWatchers.entries()) {
		entry.markClosed();
		try {
			entry.watcher.close();
		} catch (err) {
			logger.warn("Error closing directory watcher on shutdown", {
				folderPath,
				error: err instanceof Error ? err.message : String(err),
			});
		}
	}
	activeWatchers.clear();
}

function getActiveWatchFolders() {
	return Array.from(activeWatchers.keys());
}

/**
 * Strictly opt-in attachment of explicitly configured local Watch Folders.
 * Validates traversal/UNC/symlinks/protected DB paths, NEVER creates directories,
 * and skips missing paths instead of hardcoding vendor directories.
 */
async function attachConfiguredHardwareWatchers(configuredFolders, getMainWindow, options = {}) {
	if (options.optIn !== true) {
		return { success: true, disabled: true, attached: [], skipped: [], rejected: [] };
	}
	if (!Array.isArray(configuredFolders)) {
		return { success: false, disabled: false, attached: [], skipped: [], rejected: [{ folderPath: "", code: "INVALID_CONFIG", reason: "Список папок должен быть массивом" }] };
	}
	const callbackIdPrefix =
		typeof options.callbackIdPrefix === "string" && options.callbackIdPrefix.trim()
			? options.callbackIdPrefix.trim().slice(0, 64)
			: "auto-watch";
	const protectedDirs = Array.isArray(options.protectedDirs) ? options.protectedDirs : [];
	const attached = [];
	const skipped = [];
	const rejected = [];
	const seenResolved = new Set();

	for (const entry of configuredFolders) {
		const rawPath = typeof entry === "string" ? entry : entry && typeof entry === "object" ? entry.folderPath : "";
		const rawCallbackId =
			entry && typeof entry === "object" && typeof entry.callbackId === "string" && entry.callbackId.trim()
				? entry.callbackId.trim().slice(0, 128)
				: `${callbackIdPrefix}-${detectHardwareVendorFromPath(String(rawPath || ""))}`;

		const formatCheck = validateWatchFolderPathFormat(rawPath);
		if (!formatCheck.valid) {
			rejected.push({ folderPath: String(rawPath || ""), code: "PATH_REJECTED", reason: formatCheck.error });
			continue;
		}
		const resolved = path.resolve(formatCheck.trimmed);
		const dedupeKey = process.platform === "win32" ? resolved.toLowerCase() : resolved;
		if (seenResolved.has(dedupeKey)) {
			skipped.push({ folderPath: resolved, reason: "duplicate_entry" });
			continue;
		}
		seenResolved.add(dedupeKey);

		if (isProtectedDesktopDataPath(resolved, protectedDirs)) {
			rejected.push({ folderPath: resolved, code: "PROTECTED_DATA_PATH", reason: "Мониторинг каталога базы данных и резервных копий запрещён" });
			continue;
		}

		let lstat;
		try {
			lstat = await fs.promises.lstat(resolved);
		} catch (err) {
			const code = err && typeof err === "object" ? err.code : undefined;
			if (code === "ENOENT") {
				skipped.push({ folderPath: resolved, reason: "directory_not_found" });
			} else {
				rejected.push({ folderPath: resolved, code: "FOLDER_INACCESSIBLE", reason: err instanceof Error ? err.message : String(err) });
			}
			continue;
		}
		if (lstat.isSymbolicLink() || !lstat.isDirectory()) {
			rejected.push({ folderPath: resolved, code: "SYMLINK_OR_NOT_DIR", reason: "Целевой путь не является обычной папкой" });
			continue;
		}

		try {
			await fs.promises.access(resolved, fs.constants.R_OK);
		} catch (err) {
			rejected.push({ folderPath: resolved, code: "FOLDER_UNREADABLE", reason: err instanceof Error ? err.message : String(err) });
			continue;
		}

		const watchRes = setupDicomFolderWatch(resolved, rawCallbackId, getMainWindow, options.watchOptions);
		if (watchRes.success) {
			attached.push({ folderPath: resolved, callbackId: rawCallbackId, vendor: detectHardwareVendorFromPath(resolved) });
			logger.info("Attached configured Watch Folder", { path: resolved, callbackId: rawCallbackId });
		} else {
			rejected.push({ folderPath: resolved, code: "WATCH_SETUP_FAILED", reason: watchRes.error || "Ошибка запуска мониторинга" });
		}
	}

	return { success: true, disabled: false, attached, skipped, rejected };
}

function stopConfiguredHardwareWatchers(folders) {
	if (Array.isArray(folders) && folders.length > 0) {
		for (const folder of folders) {
			if (typeof folder === "string" && folder.trim()) {
				unwatchDicomFolder(folder);
			}
		}
	} else {
		closeAllWatchers();
	}
	return { success: true, activeFolders: getActiveWatchFolders() };
}

function setupAutoHardwareWatchers(_win, getMainWindow, options = {}) {
	const protectedDirs = Array.isArray(options?.protectedDirs) ? options.protectedDirs : [];
	const watchOptions = options?.userDataDir ? { userDataDir: options.userDataDir } : {};
	if (Array.isArray(options?.configuredFolders)) {
		const attached = [];
		for (const entry of options.configuredFolders) {
			const rawPath = typeof entry === "string" ? entry : entry && typeof entry === "object" ? entry.folderPath : "";
			const formatCheck = validateWatchFolderPathFormat(rawPath);
			if (!formatCheck.valid) continue;
			const resolved = path.resolve(formatCheck.trimmed);
			if (isProtectedDesktopDataPath(resolved, protectedDirs)) continue;
			let lstat;
			try {
				lstat = fs.lstatSync(resolved);
			} catch (err) {
				if (err && typeof err === "object" && err.code !== "ENOENT") {
					logger.debug("Skipping inaccessible configured Watch Folder", {
						path: resolved,
						error: err instanceof Error ? err.message : String(err),
					});
				}
				continue;
			}
			if (lstat.isSymbolicLink() || !lstat.isDirectory()) continue;
			const res = setupDicomFolderWatch(
				resolved,
				`auto-watch-${detectHardwareVendorFromPath(resolved)}`,
				getMainWindow,
				watchOptions,
			);
			if (res.success) {
				attached.push({ vendor: detectHardwareVendorFromPath(resolved), detectedPath: resolved, name: path.basename(resolved) });
			}
		}
		return attached;
	}
	if (options?.optIn !== true) {
		return [];
	}
	const detected = detectInstalledDentalHardware();
	const attached = [];
	for (const hw of detected) {
		if (hw.protocol !== "watch_folder" && hw.protocol !== "slida") continue;
		const formatCheck = validateWatchFolderPathFormat(hw.detectedPath);
		if (!formatCheck.valid) continue;
		const resolved = path.resolve(formatCheck.trimmed);
		if (isProtectedDesktopDataPath(resolved, protectedDirs)) continue;
		let lstat;
		try {
			lstat = fs.lstatSync(resolved);
		} catch (err) {
			logger.debug("Skipping unavailable auto-detected hardware folder", {
				path: resolved,
				error: err instanceof Error ? err.message : String(err),
			});
			continue;
		}
		if (lstat.isSymbolicLink() || !lstat.isDirectory()) continue;
		const res = setupDicomFolderWatch(resolved, `auto-watch-${hw.vendor}`, getMainWindow, watchOptions);
		if (res.success) {
			attached.push(hw);
			logger.info(`Auto-attached watch-folder for ${hw.name}`, { path: resolved });
		}
	}
	return attached;
}

module.exports = {
	MAX_HANDLED_FILES_PER_WATCHER,
	MAX_INLINE_PREVIEW_BYTES,
	MAX_PENDING_WATCH_EVENTS,
	PENDING_WATCH_EVENTS_FILENAME,
	DEFAULT_STABILITY_INTERVAL_MS,
	DEFAULT_REQUIRED_STABLE_PASSES,
	enqueuePendingWatchEvent,
	drainPendingWatchEvents,
	clearPendingWatchEventsForTest,
	computeStreamingFileSha256,
	inspectAndStabilizeWatchFile,
	scanTwainDataSources,
	queryWiaDevices,
	hasBinaryOnPath,
	parseSaneDeviceList,
	querySaneDevices,
	validateHotFolderPath,
	getTwainDevices,
	acquireViaOutOfProcessTwainHelper,
	acquireViaWindowsWia,
	acquireTwainImage,
	setupDicomFolderWatch,
	unwatchDicomFolder,
	getActiveWatchFolders,
	attachConfiguredHardwareWatchers,
	stopConfiguredHardwareWatchers,
	closeAllWatchers,
	setupAutoHardwareWatchers,
};
