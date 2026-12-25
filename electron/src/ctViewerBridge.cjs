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
const MAX_EXTERNAL_ZIP_ENTRY_BYTES = 128 * 1024 * 1024;
const MAX_EXTERNAL_ZIP_TOTAL_BYTES = 1024 * 1024 * 1024;
const DCM_ASSOC_TIMEOUT_MS = 500;
const DCM_ASSOC_MAX_BUFFER_BYTES = 64 * 1024;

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
		name: "DENTE 3D MPR Студия (Встроенная)",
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
 * - Rejects symlink archives, Zip-Slip (`..`, absolute paths, drive letters), and executable entries (`.exe/.bat/.ps1/.dll`).
 * - Enforces strict per-entry (128 MiB) and total (1024 MiB) decompressed byte ceilings against Zip-Bombs.
 */
async function extractCtZipForExternalViewer(zipPath) {
	if (typeof zipPath !== "string" || !zipPath.trim() || zipPath.includes("\0")) {
		throw new Error("INVALID_CT_ZIP_PATH");
	}
	const resolvedZip = path.resolve(zipPath.trim());
	const zipStat = await fs.promises.lstat(resolvedZip);
	if (zipStat.isSymbolicLink() || !zipStat.isFile()) {
		throw new Error("SYMLINK_OR_NON_FILE_ZIP_REJECTED");
	}

	const extractFolder = path.join(
		os.tmpdir(),
		"DenteCT",
		`ct_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`,
	);
	await fs.promises.mkdir(extractFolder, { recursive: true });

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
				if (isBlockedExecutableName(entryName)) {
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
						await fs.promises.mkdir(path.dirname(containment.resolvedPath), { recursive: true });
						let entryBytes = 0;
						readStream.on("data", (chunk) => {
							entryBytes += chunk.length;
							totalWritten += chunk.length;
							if (entryBytes > MAX_EXTERNAL_ZIP_ENTRY_BYTES || totalWritten > MAX_EXTERNAL_ZIP_TOTAL_BYTES) {
								readStream.destroy(new Error("ZIP_BOMB_LIMIT_EXCEEDED"));
							}
						});
						await pipeline(readStream, fs.createWriteStream(containment.resolvedPath, { mode: 0o600 }));
						zipfile.readEntry();
					} catch (pipeErr) {
						done(pipeErr);
					}
				});
			});
			zipfile.readEntry();
		});
	});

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

	return findDicomTarget(extractFolder) || extractFolder;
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

async function launchExternalCtViewer({ viewerId, exePath, studyPath, getLoopbackBaseUrl, getMainWindow } = {}) {
	if (exePath === "internal://cbct-studio" || viewerId === "dente-cbct-studio") {
		return await openCbctPopoutWindow({
			studyId: studyPath,
			title: "DENTE 3D MPR Студия КТ",
			getLoopbackBaseUrl,
			getMainWindow,
		});
	}

	let targetExe = exePath;
	if (!targetExe && viewerId) {
		const candidate = ctScanner.KNOWN_CT_VIEWER_CANDIDATES.find(
			(c) => c.id === viewerId || c.id.includes(viewerId) || viewerId.includes(c.id),
		);
		if (candidate) targetExe = candidate.paths.find((p) => fs.existsSync(p)) || undefined;
	}

	if (!targetExe) {
		return {
			success: false,
			viewerName: viewerId || "Неизвестный просмотрщик",
			error: "Не указан исполняемый файл или просмотрщик КТ не найден на данном компьютере",
			canFallbackToInternalStudio: true,
		};
	}
	if (!fs.existsSync(targetExe)) {
		return {
			success: false,
			viewerName: path.basename(targetExe),
			error: `Исполняемый файл КТ-просмотрщика не найден по пути: ${targetExe}`,
			canFallbackToInternalStudio: true,
		};
	}
	if (studyPath && !fs.existsSync(studyPath)) {
		return {
			success: false,
			viewerName: path.basename(targetExe),
			error: `Папка исследования или DICOM-файл не найден: ${studyPath}`,
			canFallbackToInternalStudio: true,
		};
	}

	let effectiveStudyPath = studyPath;
	if (studyPath) {
		const lowerStudy = studyPath.toLowerCase();
		if (lowerStudy.endsWith(".zip")) {
			try {
				effectiveStudyPath = await extractCtZipForExternalViewer(studyPath);
			} catch (extractErr) {
				logger.warn("Automatic CT ZIP extraction failed, using original path", extractErr);
			}
		} else if (lowerStudy.endsWith(".7z")) {
			logger.warn("Automatic extraction of .7z CT archives is not supported via yauzl; passing original path", {
				studyPath,
			});
		}
	}

	try {
		const args = buildVendorCtCliArgs(viewerId, targetExe, effectiveStudyPath);
		const child = spawn(targetExe, args, {
			cwd: path.dirname(targetExe),
			detached: true,
			stdio: "ignore",
			shell: false,
			windowsHide: false,
		});
		child.unref();

		return {
			success: true,
			pid: child.pid,
			viewerName: path.basename(targetExe),
			commandLine: `${targetExe} ${args.join(" ")}`,
		};
	} catch (err) {
		return {
			success: false,
			viewerName: path.basename(targetExe),
			error: `Ошибка запуска КТ-просмотрщика: ${err instanceof Error ? err.message : String(err)}`,
			canFallbackToInternalStudio: true,
		};
	}
}

async function openCbctPopoutWindow(params = {}) {
	const studyId = params?.studyId || "default";
	const query = new URLSearchParams();
	if (params?.studyId) query.set("studyId", params.studyId);
	if (params?.patientId) query.set("patientId", params.patientId);
	const urlPath = `/cbct-studio?${query.toString()}`;

	if (cbctPopoutWindows.has(studyId)) {
		const existingWin = cbctPopoutWindows.get(studyId);
		if (existingWin && !existingWin.isDestroyed()) {
			existingWin.show();
			existingWin.focus();
			return { success: true, windowId: existingWin.id, isNewWindow: false, url: urlPath };
		}
		cbctPopoutWindows.delete(studyId);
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
			success: true,
			windowId: 999,
			isNewWindow: true,
			url: urlPath,
			viewerName: "DENTE 3D MPR Studio Popout (Harness)",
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
		title: params?.title || "DENTE 3D MPR Студия КТ — Независимое окно",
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

	cbctPopoutWindows.set(studyId, popoutWin);
	popoutWin.on("closed", () => {
		cbctPopoutWindows.delete(studyId);
	});

	return { success: true, windowId: popoutWin.id, isNewWindow: true, url: urlPath };
}

module.exports = {
	...ctScanner,
	getWindowsDcmAssociation,
	detectInstalledCtViewers,
	extractCtZipForExternalViewer,
	buildVendorCtCliArgs,
	launchExternalCtViewer,
	openCbctPopoutWindow,
};
