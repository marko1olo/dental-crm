/**
 * DENTE Dental CRM — 3D CT / CBCT Viewer Detection, Launch & Popout Window Bridge
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile, spawn } = require("node:child_process");
const { pipeline } = require("node:stream/promises");
const { promisify } = require("node:util");
const yauzl = require("yauzl");
const { createDesktopLogger } = require("./desktopLogger.cjs");
const ctScanner = require("./ctDownloadsScanner.cjs");
const { isBlockedExecutableName, validateEntryInsideRoot } = require("./pathGuard.cjs");

const execFileAsync = promisify(execFile);
const logger = createDesktopLogger("CtViewerBridge");
const cbctPopoutWindows = new Map();
const activeCtTempDirs = new Map();
const CT_TEMP_ROOT_DIR = path.join(os.tmpdir(), "DenteCT");
const DEFAULT_CT_TEMP_TTL_MS = 24 * 60 * 60 * 1000;
const CT_TEMP_DIR_NAME_RE = /^ct_\d+_[0-9a-f]+$/i;
const UNIX_FILE_TYPE_MASK = 0o170000;
const UNIX_SYMLINK_MODE = 0o120000;
const MAX_EXTERNAL_ZIP_ENTRY_BYTES = 128 * 1024 * 1024;
const MAX_EXTERNAL_ZIP_TOTAL_BYTES = 1024 * 1024 * 1024;
const DCM_ASSOC_TIMEOUT_MS = 500;
const DCM_ASSOC_MAX_BUFFER_BYTES = 64 * 1024;

function isProcessAlive(pid) {
	if (!Number.isInteger(pid) || pid <= 0) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch (err) {
		const code = err && typeof err === "object" && "code" in err ? String(err.code) : "";
		return code === "EPERM";
	}
}

function isBlockedArchiveExecutableName(entryName) {
	const normalized = String(entryName || "").trim().replace(/[. ]+$/, "");
	return isBlockedExecutableName(normalized);
}

async function removeCtTempDirQuietly(dirPath) {
	if (!dirPath) return false;
	const resolved = path.resolve(dirPath);
	const tracked = activeCtTempDirs.get(resolved);
	if (tracked && Number.isInteger(tracked.pid) && tracked.pid > 0 && isProcessAlive(tracked.pid)) {
		logger.warn("Skipped removing CT temp dir with live PID", { dirPath: resolved, pid: tracked.pid });
		return false;
	}
	try {
		await fs.promises.rm(dirPath, { recursive: true, force: true });
		activeCtTempDirs.delete(path.resolve(dirPath));
		return true;
	} catch (err) {
		logger.debug("Failed to remove temporary CT extraction folder", {
			dirPath,
			error: err instanceof Error ? err.message : String(err),
		});
		return false;
	}
}

function getActiveCtTempDirs() {
	return Array.from(activeCtTempDirs.entries()).map(([dirPath, meta]) => ({
		dirPath,
		...meta,
	}));
}

async function cleanupStaleCtTempDirs({
	tempRootDir = CT_TEMP_ROOT_DIR,
	maxAgeMs = DEFAULT_CT_TEMP_TTL_MS,
	nowMs = Date.now(),
	isPidAliveFn = isProcessAlive,
	includeActiveClosed = false,
} = {}) {
	const result = { removed: [], skippedActive: [], skippedFresh: [], errors: [] };
	let entries;
	try {
		entries = await fs.promises.readdir(tempRootDir, { withFileTypes: true });
	} catch (err) {
		const code = err && typeof err === "object" && "code" in err ? String(err.code) : "";
		if (code !== "ENOENT") {
			result.errors.push({ dirPath: tempRootDir, error: err instanceof Error ? err.message : String(err) });
			logger.debug("Unable to read CT temp directory for cleanup", {
				tempRootDir,
				error: err instanceof Error ? err.message : String(err),
			});
		}
		return result;
	}

	const effectiveMaxAgeMs = Math.max(0, Number.isFinite(maxAgeMs) ? maxAgeMs : DEFAULT_CT_TEMP_TTL_MS);
	for (const entry of entries) {
		if (!CT_TEMP_DIR_NAME_RE.test(entry.name)) continue;
		const fullPath = path.resolve(tempRootDir, entry.name);
		let st;
		try {
			st = await fs.promises.lstat(fullPath);
		} catch (statErr) {
			result.errors.push({ dirPath: fullPath, error: statErr instanceof Error ? statErr.message : String(statErr) });
			continue;
		}
		if (st.isSymbolicLink() || !st.isDirectory()) continue;

		const tracked = activeCtTempDirs.get(fullPath);
		if (tracked && Number.isInteger(tracked.pid) && tracked.pid > 0 && isPidAliveFn(tracked.pid)) {
			result.skippedActive.push(fullPath);
			continue;
		}

		const ageMs = nowMs - st.mtimeMs;
		const shouldRemoveClosed = includeActiveClosed && Boolean(tracked && (!tracked.pid || !isPidAliveFn(tracked.pid)));
		if (shouldRemoveClosed || ageMs >= effectiveMaxAgeMs) {
			try {
				await fs.promises.rm(fullPath, { recursive: true, force: true });
				activeCtTempDirs.delete(fullPath);
				result.removed.push(fullPath);
			} catch (rmErr) {
				result.errors.push({ dirPath: fullPath, error: rmErr instanceof Error ? rmErr.message : String(rmErr) });
				logger.debug("Failed to cleanup stale CT temp folder", {
					fullPath,
					error: rmErr instanceof Error ? rmErr.message : String(rmErr),
				});
			}
		} else {
			result.skippedFresh.push(fullPath);
		}
	}

	return result;
}

async function pathExistsAsync(targetPath) {
	if (!targetPath) return false;
	try {
		await fs.promises.access(targetPath);
		return true;
	} catch (err) {
		const code = err && typeof err === "object" && "code" in err ? String(err.code) : "";
		if (code && code !== "ENOENT" && code !== "ENOTDIR") {
			logger.debug("pathExistsAsync check failed", {
				targetPath,
				error: err instanceof Error ? err.message : String(err),
			});
		}
		return false;
	}
}

async function getWindowsDcmAssociation(deps = {}) {
	const platform = deps.platform || process.platform;
	if (platform !== "win32") return null;
	const runExec = typeof deps.execFileAsyncFn === "function" ? deps.execFileAsyncFn : execFileAsync;
	const checkExists = typeof deps.pathExistsFn === "function" ? deps.pathExistsFn : pathExistsAsync;
	const execOpts = {
		encoding: "utf8",
		timeout: Number.isFinite(deps.timeoutMs) ? Math.max(50, deps.timeoutMs) : DCM_ASSOC_TIMEOUT_MS,
		maxBuffer: DCM_ASSOC_MAX_BUFFER_BYTES,
		windowsHide: true,
		...(deps.signal ? { signal: deps.signal } : {}),
	};
	try {
		const assocRes = await runExec("cmd.exe", ["/d", "/c", "assoc", ".dcm"], execOpts);
		const assocOutput = String(assocRes?.stdout ?? "").trim();
		const fileType = assocOutput.split("=")[1]?.trim();
		if (fileType && /^[A-Za-z0-9._-]+$/.test(fileType)) {
			const ftypeRes = await runExec("cmd.exe", ["/d", "/c", "ftype", fileType], execOpts);
			const ftypeOutput = String(ftypeRes?.stdout ?? "").trim();
			const rawCmd = ftypeOutput.split("=")[1]?.trim();
			if (rawCmd) {
				const match = rawCmd.match(/"([^"]+)"|(\S+)/);
				const exePath = match ? match[1] || match[2] : null;
				if (exePath && (await checkExists(exePath))) {
					return { exePath, name: path.basename(exePath, ".exe") };
				}
			}
		}
	} catch (err) {
		const errObj = err && typeof err === "object" ? err : null;
		const code = errObj && "code" in errObj ? errObj.code : undefined;
		const killed = Boolean(errObj && "killed" in errObj && errObj.killed);
		const msg = err instanceof Error ? err.message : String(err);
		if (killed || code === "ETIMEDOUT" || code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" || code === "ABORT_ERR") {
			logger.warn("Windows .dcm association lookup timed out or aborted", { code, killed, error: msg });
		} else {
			logger.debug("No Windows .dcm association registered", { code, error: msg });
		}
	}
	return null;
}

async function detectInstalledCtViewers(deps = {}) {
	const installed = [];
	const dcmAssociation = await getWindowsDcmAssociation(deps);
	const checkExists = typeof deps.pathExistsFn === "function" ? deps.pathExistsFn : pathExistsAsync;

	for (const candidate of ctScanner.KNOWN_CT_VIEWER_CANDIDATES) {
		let foundPath = null;
		for (const p of candidate.paths) {
			if (await checkExists(p)) {
				foundPath = p;
				break;
			}
		}
		if (foundPath) {
			const isAssocDefault = Boolean(
				dcmAssociation && dcmAssociation.exePath.toLowerCase() === foundPath.toLowerCase(),
			);
			installed.push({
				id: candidate.id,
				name: candidate.name,
				vendor: candidate.vendor,
				exePath: foundPath,
				iconKey: candidate.iconKey,
				isDefault: isAssocDefault,
			});
		}
	}

	if (
		dcmAssociation &&
		!installed.some((v) => v.exePath.toLowerCase() === dcmAssociation.exePath.toLowerCase())
	) {
		installed.unshift({
			id: "system-associated-dcm",
			name: `${dcmAssociation.name} (Системный просмотрщик .dcm)`,
			vendor: "system_default",
			exePath: dcmAssociation.exePath,
			iconKey: "dcm",
			isDefault: true,
		});
	}

	const hasDefault = installed.some((v) => v.isDefault);
	installed.push({
		id: "dente-cbct-studio",
		name: "Встроенная 3D-студия КТ",
		vendor: "dente",
		exePath: "internal://cbct-studio",
		iconKey: "dente",
		isDefault: !hasDefault && installed.length === 0,
	});

	if (!installed.some((v) => v.isDefault) && installed.length > 0) {
		installed[0].isDefault = true;
	}

	return installed;
}

/**
 * Streams a ZIP archive safely into an isolated temp folder using `yauzl` (0 `readFileSync`):
 * - Rejects symlink archives, Unix symlink entries, Zip-Slip (`..`, absolute paths, drive letters), and executable entries (`.exe/.bat/.ps1/.dll`).
 * - Enforces strict per-entry (128 MiB) and total (1024 MiB) decompressed byte ceilings against Zip-Bombs.
 * - Cleans up temp folder immediately on extraction failure and sweeps expired stale `ct_*` dirs.
 */
async function extractCtZipWithMeta(zipPath, options = {}) {
	if (typeof zipPath !== "string" || !zipPath.trim() || zipPath.includes("\0")) {
		throw new Error("INVALID_CT_ZIP_PATH");
	}
	const resolvedZip = path.resolve(zipPath.trim());
	const zipStat = await fs.promises.lstat(resolvedZip);
	if (zipStat.isSymbolicLink() || !zipStat.isFile()) {
		throw new Error("SYMLINK_OR_NON_FILE_ZIP_REJECTED");
	}

	const tempRootDir = options.tempRootDir ? path.resolve(options.tempRootDir) : CT_TEMP_ROOT_DIR;
	if (!options.skipStaleCleanup) {
		await cleanupStaleCtTempDirs({
			tempRootDir,
			...(Number.isFinite(options.maxAgeMs) ? { maxAgeMs: options.maxAgeMs } : {}),
		});
	}

	const extractFolder = path.join(
		tempRootDir,
		`ct_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`,
	);
	await fs.promises.mkdir(extractFolder, { recursive: true });

	try {
		await new Promise((resolve, reject) => {
			yauzl.open(resolvedZip, { lazyEntries: true }, (openErr, zipfile) => {
				if (openErr || !zipfile) {
					reject(openErr || new Error("FAILED_TO_OPEN_CT_ZIP"));
					return;
				}
				let totalWritten = 0;
				let finished = false;
				const done = (err) => {
					if (finished) return;
					finished = true;
					try {
						zipfile.close();
					} catch (closeErr) {
						logger.debug("CT ZIP handle already closed", {
							error: closeErr instanceof Error ? closeErr.message : String(closeErr),
						});
					}
					if (err) reject(err);
					else resolve();
				};

				zipfile.on("error", (zipErr) => {
					const msg = zipErr instanceof Error ? zipErr.message : String(zipErr);
					if (/invalid relative path|absolute path/i.test(msg)) {
						done(new Error(`ZIP_SLIP_BLOCKED:${msg}`));
						return;
					}
					done(zipErr);
				});
				zipfile.on("end", () => done(null));
				zipfile.on("entry", (entry) => {
					if (finished) return;
					const entryName = String(entry.fileName || "");
					const unixFileType = (entry.externalFileAttributes >>> 16) & UNIX_FILE_TYPE_MASK;
					if (unixFileType === UNIX_SYMLINK_MODE) {
						logger.warn("Blocked Unix symlink inside CT archive", { entryName });
						done(new Error(`ZIP_SYMLINK_BLOCKED:${entryName}`));
						return;
					}
					if (entryName.endsWith("/") || entryName.endsWith("\\")) {
						zipfile.readEntry();
						return;
					}
					const containment = validateEntryInsideRoot(extractFolder, entryName);
					if (!containment.allowed) {
						logger.warn("Blocked Zip-Slip entry in CT archive", {
							entryName,
							reason: containment.reason,
						});
						done(new Error(`ZIP_SLIP_BLOCKED:${containment.reason}`));
						return;
					}
					if (isBlockedArchiveExecutableName(entryName)) {
						logger.debug("Skipped executable payload inside CT archive", { entryName });
						zipfile.readEntry();
						return;
					}
					if (
						entry.uncompressedSize > MAX_EXTERNAL_ZIP_ENTRY_BYTES ||
						totalWritten + entry.uncompressedSize > MAX_EXTERNAL_ZIP_TOTAL_BYTES
					) {
						done(new Error("ZIP_BOMB_LIMIT_EXCEEDED"));
						return;
					}

					zipfile.openReadStream(entry, async (streamErr, readStream) => {
						if (streamErr || !readStream) {
							done(streamErr || new Error("ZIP_STREAM_OPEN_FAILED"));
							return;
						}
						try {
							const targetDir = path.dirname(containment.resolvedPath);
							// Reject any symlink directory under extractFolder (defense-in-depth).
							const relCheck = path.relative(extractFolder, targetDir);
							if (relCheck && relCheck !== ".") {
								let cur = extractFolder;
								for (const seg of relCheck.split(path.sep)) {
									cur = path.join(cur, seg);
									try {
										const st = await fs.promises.lstat(cur);
										if (st.isSymbolicLink()) {
											throw new Error(`ZIP_SYMLINK_BLOCKED:${entryName}`);
										}
									} catch (stErr) {
										const code = stErr && typeof stErr === "object" && "code" in stErr ? String(stErr.code) : "";
										if (code !== "ENOENT") throw stErr;
									}
								}
							}
							try {
								const leafStat = await fs.promises.lstat(containment.resolvedPath);
								if (leafStat.isSymbolicLink() || leafStat.isDirectory()) {
									throw new Error(`ZIP_SYMLINK_BLOCKED:${entryName}`);
								}
								throw new Error(`ZIP_DUPLICATE_ENTRY_BLOCKED:${entryName}`);
							} catch (leafErr) {
								const code = leafErr && typeof leafErr === "object" && "code" in leafErr ? String(leafErr.code) : "";
								if (code !== "ENOENT") throw leafErr;
							}
							await fs.promises.mkdir(targetDir, { recursive: true });
							let entryBytes = 0;
							readStream.on("data", (chunk) => {
								entryBytes += chunk.length;
								totalWritten += chunk.length;
								if (entryBytes > MAX_EXTERNAL_ZIP_ENTRY_BYTES || totalWritten > MAX_EXTERNAL_ZIP_TOTAL_BYTES) {
									readStream.destroy(new Error("ZIP_BOMB_LIMIT_EXCEEDED"));
								}
							});
							await pipeline(readStream, fs.createWriteStream(containment.resolvedPath, { flags: "wx", mode: 0o600 }));
							zipfile.readEntry();
						} catch (pipeErr) {
							done(pipeErr);
						}
					});
				});
				zipfile.readEntry();
			});
		});
	} catch (extractErr) {
		await removeCtTempDirQuietly(extractFolder);
		throw extractErr;
	}

	function findDicomTarget(dir, depth = 0) {
		if (depth > 4) return null;
		try {
			const entries = fs.readdirSync(dir, { withFileTypes: true });
			const dicomdir = entries.find((e) => e.isFile() && e.name.toUpperCase() === "DICOMDIR");
			if (dicomdir) return path.join(dir, dicomdir.name);
			const hasDcm = entries.some(
				(e) => e.isFile() && (e.name.toLowerCase().endsWith(".dcm") || /^[0-9A-Fa-f._-]+$/.test(e.name)),
			);
			if (hasDcm) return dir;
			for (const e of entries) {
				if (e.isDirectory()) {
					const sub = findDicomTarget(path.join(dir, e.name), depth + 1);
					if (sub) return sub;
				}
			}
		} catch (err) {
			logger.debug("Skipping unreadable directory during DICOMDIR search", {
				dir,
				error: err instanceof Error ? err.message : String(err),
			});
		}
		return null;
	}

	return {
		extractFolder,
		targetPath: findDicomTarget(extractFolder) || extractFolder,
	};
}

async function extractCtZipForExternalViewer(zipPath, options = {}) {
	const extracted = await extractCtZipWithMeta(zipPath, options);
	return extracted.targetPath;
}

function buildVendorCtCliArgs(viewerId, targetExe, effectiveStudyPath) {
	if (!effectiveStudyPath) return [];
	let dicomDirTarget = null;
	try {
		if (fs.existsSync(effectiveStudyPath) && fs.statSync(effectiveStudyPath).isDirectory()) {
			const files = fs.readdirSync(effectiveStudyPath);
			const dicomDirName = files.find((f) => /^dicomdir(\.dir)?$/i.test(f));
			if (dicomDirName) dicomDirTarget = path.join(effectiveStudyPath, dicomDirName);
		}
	} catch (err) {
		logger.debug("Could not inspect study directory for DICOMDIR", {
			effectiveStudyPath,
			error: err instanceof Error ? err.message : String(err),
		});
	}

	const pathToUse = dicomDirTarget || effectiveStudyPath;
	const lowerId = (viewerId || "").toLowerCase();
	const lowerExe = path.basename(targetExe || "").toLowerCase();

	if (lowerId.includes("romexis") || lowerExe.includes("romexis") || lowerId.includes("newtom") || lowerId.includes("nnt") || lowerExe.includes("nnt")) {
		return ["-study", pathToUse];
	}
	if (
		lowerId.includes("ez3d-i") || lowerId.includes("vatech") || lowerExe.includes("ez3d-i") ||
		lowerId.includes("sidexis") || lowerId.includes("galileos") || lowerId.includes("sirona") ||
		lowerExe.includes("sidexis") || lowerExe.includes("galileos") ||
		lowerId.includes("carestream") || lowerId.includes("cs3d") || lowerExe.includes("cs 3d imaging") || lowerExe.includes("csimaging")
	) {
		return ["/open", pathToUse];
	}
	if (lowerId.includes("ondemand3d") || lowerExe.includes("ondemand3d")) {
		return dicomDirTarget ? ["-dicomdir", dicomDirTarget] : ["-f", effectiveStudyPath];
	}
	return [pathToUse];
}

function normalizeExePathForCompare(targetPath, platform = process.platform) {
	if (typeof targetPath !== "string" || !targetPath.trim()) return "";
	const resolved = path.resolve(targetPath.trim());
	return platform === "win32" ? resolved.toLowerCase() : resolved;
}

async function isAllowedCtViewerExecutable(targetExe, deps = {}) {
	const platform = deps.platform || process.platform;
	const normalizedTarget = normalizeExePathForCompare(targetExe, platform);
	if (!normalizedTarget) return false;

	const candidates = Array.isArray(deps.knownCandidates)
		? deps.knownCandidates
		: ctScanner.KNOWN_CT_VIEWER_CANDIDATES;
	for (const candidate of candidates) {
		if (!candidate || !Array.isArray(candidate.paths)) continue;
		for (const candidatePath of candidate.paths) {
			if (normalizeExePathForCompare(candidatePath, platform) === normalizedTarget) {
				return true;
			}
		}
	}

	const getAssoc =
		typeof deps.getDcmAssociationFn === "function" ? deps.getDcmAssociationFn : getWindowsDcmAssociation;
	const dcmAssociation = await getAssoc(deps);
	if (
		dcmAssociation?.exePath &&
		normalizeExePathForCompare(dcmAssociation.exePath, platform) === normalizedTarget
	) {
		return true;
	}
	return false;
}

async function launchExternalCtViewer({
	viewerId,
	exePath,
	studyPath,
	organizationId,
	orgId,
	getLoopbackBaseUrl,
	getMainWindow,
	tempRootDir,
	spawnFn,
} = {}, deps = {}) {
	if (exePath === "internal://cbct-studio" || viewerId === "dente-cbct-studio") {
		return await openCbctPopoutWindow({
			organizationId: organizationId ?? orgId,
			studyId: studyPath,
			title: "3D-студия КТ",
			getLoopbackBaseUrl,
			getMainWindow,
		});
	}

	const candidates = Array.isArray(deps.knownCandidates)
		? deps.knownCandidates
		: ctScanner.KNOWN_CT_VIEWER_CANDIDATES;
	let targetExe = exePath;
	if (!targetExe && viewerId) {
		const candidate = candidates.find(
			(c) => c.id === viewerId || c.id.includes(viewerId) || viewerId.includes(c.id),
		);
		if (candidate) targetExe = candidate.paths.find((p) => fs.existsSync(p)) || undefined;
	}

	if (!targetExe) {
		return {
			success: false,
			viewerName: viewerId || "Неизвестный просмотрщик",
			error: "Не указан исполняемый файл или просмотрщик КТ не найден на этом компьютере",
			canFallbackToInternalStudio: true,
		};
	}
	const allowedViewer = await isAllowedCtViewerExecutable(targetExe, deps);
	if (!allowedViewer) {
		logger.warn("Blocked untrusted executable path passed to launchExternalCtViewer", {
			viewerId,
			viewerName: path.basename(targetExe),
		});
		return {
			success: false,
			code: "UNTRUSTED_CT_VIEWER_PATH",
			viewerName: path.basename(targetExe),
			error: "Запуск разрешён только для известных просмотрщиков КТ или системного обработчика .dcm.",
			canFallbackToInternalStudio: true,
		};
	}
	let exeStat;
	try {
		exeStat = fs.lstatSync(targetExe);
	} catch (err) {
		const code = err && typeof err === "object" && "code" in err ? String(err.code) : "";
		if (code === "ENOENT" || code === "ENOTDIR") {
			return {
				success: false,
				viewerName: path.basename(targetExe),
				error: `Исполняемый файл КТ-просмотрщика не найден по пути: ${targetExe}`,
				canFallbackToInternalStudio: true,
			};
		}
		return {
			success: false,
			viewerName: path.basename(targetExe),
			error: `Не удалось проверить исполняемый файл КТ-просмотрщика: ${err instanceof Error ? err.message : String(err)}`,
			canFallbackToInternalStudio: true,
		};
	}
	if (exeStat.isSymbolicLink() || !exeStat.isFile()) {
		logger.warn("Blocked symlink or non-file executable in launchExternalCtViewer", {
			viewerId,
			viewerName: path.basename(targetExe),
		});
		return {
			success: false,
			code: "SYMLINK_VIEWER_PATH_BLOCKED",
			viewerName: path.basename(targetExe),
			error: "Символическую ссылку нельзя использовать как программу для просмотра КТ.",
			canFallbackToInternalStudio: true,
		};
	}
	if (studyPath) {
		let studyStat;
		try {
			studyStat = fs.lstatSync(studyPath);
		} catch (err) {
			const code = err && typeof err === "object" && "code" in err ? String(err.code) : "";
			if (code === "ENOENT" || code === "ENOTDIR") {
				return {
					success: false,
					viewerName: path.basename(targetExe),
					error: `Папка исследования или DICOM-файл не найден: ${studyPath}`,
					canFallbackToInternalStudio: true,
				};
			}
			return {
				success: false,
				viewerName: path.basename(targetExe),
				error: `Не удалось проверить путь исследования: ${err instanceof Error ? err.message : String(err)}`,
				canFallbackToInternalStudio: true,
			};
		}
		if (studyStat && studyStat.isSymbolicLink && studyStat.isSymbolicLink()) {
			logger.warn("Blocked symlink studyPath passed to external CT viewer", { studyPath, viewerId });
			return {
				success: false,
				code: "SYMLINK_STUDY_PATH_BLOCKED",
				viewerName: path.basename(targetExe),
				error: "Символическую ссылку нельзя указать как путь к исследованию.",
				canFallbackToInternalStudio: true,
			};
		}
	}

	let effectiveStudyPath = studyPath;
	let extractedTempRoot = null;
	if (studyPath) {
		const lowerStudy = studyPath.toLowerCase();
		if (lowerStudy.endsWith(".7z") || lowerStudy.endsWith(".rar")) {
			const archiveExt = lowerStudy.endsWith(".7z") ? ".7z" : ".rar";
			logger.warn("External CT viewer launch refused for unextracted archive", {
				studyPath,
				archiveExt,
				viewerId,
			});
			return {
				success: false,
				code: "UNSUPPORTED_EXTERNAL_ARCHIVE_FORMAT",
				archiveFormat: archiveExt,
				viewerName: path.basename(targetExe),
				error: `Внешний просмотрщик не открывает архивы ${archiveExt} напрямую. Распакуйте архив и повторите запуск, добавьте его в папку импорта снимков или откройте исследование во встроенной 3D-студии КТ.`,
				canFallbackToInternalStudio: true,
			};
		}
		if (lowerStudy.endsWith(".zip")) {
			try {
				const extracted = await extractCtZipWithMeta(studyPath, {
					...(tempRootDir ? { tempRootDir } : {}),
				});
				effectiveStudyPath = extracted.targetPath;
				extractedTempRoot = extracted.extractFolder;
			} catch (extractErr) {
				const msg = extractErr instanceof Error ? extractErr.message : String(extractErr);
				logger.warn("CT ZIP extraction failed; refusing to pass raw archive to external viewer", {
					studyPath,
					error: msg,
				});
				const code = msg.startsWith("ZIP_SYMLINK_BLOCKED")
					? "ZIP_SYMLINK_BLOCKED"
					: msg.startsWith("ZIP_SLIP_BLOCKED")
						? "ZIP_SLIP_BLOCKED"
						: msg.includes("ZIP_BOMB_LIMIT_EXCEEDED")
							? "ZIP_BOMB_LIMIT_EXCEEDED"
							: "CT_ZIP_EXTRACT_FAILED";
				return {
					success: false,
					code,
					viewerName: path.basename(targetExe),
					error:
						code === "ZIP_SYMLINK_BLOCKED" || code === "ZIP_SLIP_BLOCKED"
							? "Архив КТ содержит небезопасные ссылки или пути и заблокирован перед запуском просмотрщика."
							: code === "ZIP_BOMB_LIMIT_EXCEEDED"
								? "Архив КТ превышает безопасный лимит распаковки."
								: "Не удалось распаковать архив КТ для внешнего просмотрщика. Проверьте файл или откройте исследование во встроенной 3D-студии КТ.",
					canFallbackToInternalStudio: true,
				};
			}
		}
	}

	const runSpawn = typeof spawnFn === "function" ? spawnFn : spawn;
	try {
		const args = buildVendorCtCliArgs(viewerId, targetExe, effectiveStudyPath);
		const child = runSpawn(targetExe, args, {
			cwd: path.dirname(targetExe),
			detached: true,
			stdio: "ignore",
			shell: false,
			windowsHide: false,
		});
		if (extractedTempRoot) {
			const resolvedRoot = path.resolve(extractedTempRoot);
			activeCtTempDirs.set(resolvedRoot, {
				pid: child?.pid ?? null,
				createdAtMs: Date.now(),
			});
			if (typeof child?.once === "function") {
				const graceMs = Number.isFinite(deps.tempCleanupGraceMs) ? Math.max(0, Number(deps.tempCleanupGraceMs)) : 5000;
				const releasePidLock = () => {
					const existing = activeCtTempDirs.get(resolvedRoot);
					if (existing) {
						activeCtTempDirs.set(resolvedRoot, {
							...existing,
							pid: null,
							exitedAtMs: Date.now(),
						});
					}
					if (graceMs === 0) {
						void removeCtTempDirQuietly(resolvedRoot);
					} else {
						const timer = setTimeout(() => {
							void removeCtTempDirQuietly(resolvedRoot);
						}, graceMs);
						if (typeof timer.unref === "function") timer.unref();
					}
				};
				child.once("exit", releasePidLock);
				child.once("error", (spawnErr) => {
					logger.warn("External CT viewer process reported runtime error", {
						viewerId,
						targetExe,
						error: spawnErr instanceof Error ? spawnErr.message : String(spawnErr),
					});
					releasePidLock();
				});
			}
		}
		if (typeof child?.unref === "function") {
			child.unref();
		}

		return {
			success: true,
			pid: child?.pid,
			viewerName: path.basename(targetExe),
			commandLine: `${targetExe} ${args.join(" ")}`,
			...(extractedTempRoot ? { extractedTempRoot } : {}),
		};
	} catch (err) {
		if (extractedTempRoot) {
			await removeCtTempDirQuietly(extractedTempRoot);
		}
		return {
			success: false,
			viewerName: path.basename(targetExe),
			error: `Ошибка запуска КТ-просмотрщика: ${err instanceof Error ? err.message : String(err)}`,
			canFallbackToInternalStudio: true,
		};
	}
}

async function openCbctPopoutWindow(params = {}) {
	const rawOrgId = params?.organizationId ?? params?.orgId ?? "";
	const orgId = typeof rawOrgId === "string" ? rawOrgId.trim() : "";
	if (!orgId) {
		return {
			success: false,
			code: "ORGANIZATION_ID_REQUIRED",
			error: "Не указана организация для открытия отдельного окна 3D-студии КТ.",
		};
	}
	const studyId = params?.studyId || "default";
	const windowKey = `${orgId}:${studyId}`;
	const query = new URLSearchParams();
	if (params?.studyId) query.set("studyId", params.studyId);
	if (params?.patientId) query.set("patientId", params.patientId);
	const urlPath = `/cbct-studio?${query.toString()}`;

	if (cbctPopoutWindows.has(windowKey)) {
		const existingWin = cbctPopoutWindows.get(windowKey);
		if (existingWin && !existingWin.isDestroyed()) {
			existingWin.show();
			existingWin.focus();
			return { success: true, windowId: existingWin.id, isNewWindow: false, url: urlPath };
		}
		cbctPopoutWindows.delete(windowKey);
	}

	let electron = null;
	try {
		electron = require("electron");
	} catch (err) {
		logger.debug("Electron module unavailable for popout", { error: err instanceof Error ? err.message : String(err) });
	}
	const BrowserWindow = electron?.BrowserWindow;
	if (!BrowserWindow) {
		return {
			success: false,
			code: "ELECTRON_BROWSER_WINDOW_UNAVAILABLE",
			error: "Отдельное окно 3D-студии КТ недоступно вне графической оболочки.",
			url: urlPath,
		};
	}

	const mainWindow = typeof params?.getMainWindow === "function" ? params.getMainWindow() : null;
	let targetDisplay = null;
	if (electron?.screen) {
		const displays = electron.screen.getAllDisplays();
		if (params?.targetDisplayId) {
			targetDisplay = displays.find((d) => d.id === params.targetDisplayId);
		} else if (displays.length > 1 && mainWindow && !mainWindow.isDestroyed()) {
			const mainBounds = mainWindow.getBounds();
			targetDisplay = displays.find((d) => d.bounds.x !== mainBounds.x || d.bounds.y !== mainBounds.y) || null;
		}
	}

	const winWidth = params?.width || 1400;
	const winHeight = params?.height || 900;
	const x = targetDisplay ? targetDisplay.bounds.x + Math.round((targetDisplay.bounds.width - winWidth) / 2) : undefined;
	const y = targetDisplay ? targetDisplay.bounds.y + Math.round((targetDisplay.bounds.height - winHeight) / 2) : undefined;

	const popoutWin = new BrowserWindow({
		width: winWidth,
		height: winHeight,
		x,
		y,
		minWidth: 1024,
		minHeight: 700,
		title: params?.title || "3D-студия КТ — отдельное окно",
		alwaysOnTop: false,
		backgroundColor: "#090d16",
		webPreferences: {
			contextIsolation: true,
			nodeIntegration: false,
			sandbox: true,
			webgl: true,
		},
	});

	// Popout studio only displays WebGL/DICOM content and must not navigate away or spawn child windows.
	popoutWin.webContents?.on?.("will-navigate", (event) => {
		event.preventDefault();
	});
	popoutWin.webContents?.setWindowOpenHandler?.(() => ({ action: "deny" }));

	const baseUrl =
		(typeof params?.getLoopbackBaseUrl === "function" ? params.getLoopbackBaseUrl() : null) ||
		process.env.DENTE_WEB_URL ||
		"http://127.0.0.1:5173";
	popoutWin.loadURL(`${baseUrl.replace(/\/+$/, "")}${urlPath}`);

	cbctPopoutWindows.set(windowKey, popoutWin);
	popoutWin.on("closed", () => {
		cbctPopoutWindows.delete(windowKey);
	});

	return { success: true, windowId: popoutWin.id, isNewWindow: true, url: urlPath };
}

module.exports = {
	...ctScanner,
	CT_TEMP_ROOT_DIR,
	DEFAULT_CT_TEMP_TTL_MS,
	cleanupStaleCtTempDirs,
	getActiveCtTempDirs,
	getWindowsDcmAssociation,
	detectInstalledCtViewers,
	extractCtZipForExternalViewer,
	buildVendorCtCliArgs,
	isAllowedCtViewerExecutable,
	launchExternalCtViewer,
	openCbctPopoutWindow,
};
