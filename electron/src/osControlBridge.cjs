/**
 * DENTE Dental CRM — Electron Native OS Control Bridge
 *
 * Facade combining zero-latency Electron native APIs (`clipboard`, `desktopCapturer`,
 * `screen`, `nativeImage`, `getPrintersAsync`) with the warm STA Win32 worker
 * (`win32DesktopWorker.cjs`), hard PID protection, and Cyrillic-safe clipboard typing.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { createDesktopLogger } = require("./desktopLogger.cjs");
const { isPathAllowed } = require("./pathGuard.cjs");
const { readPostmasterPid } = require("./pg18ProcessManager.cjs");
const printerBridge = require("./printerAndSerialBridge.cjs");
const { Win32DesktopWorker } = require("./win32DesktopWorker.cjs");

const execFileAsync = promisify(execFile);
const logger = createDesktopLogger("OsControlBridge");

const DEFAULT_MAX_SCREEN_WIDTH = 1600;
const DEFAULT_MAX_CAPTURE_FILES = 50;
const DEFAULT_MAX_CAPTURE_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_WORKER_CAPTURE_BYTES = 64 * 1024 * 1024;
const CAPTURE_FILE_NAME_RE = /^screen_\d+_\d+\.png$/;
const CYRILLIC_RE = /[\u0400-\u04FF]/;
const PROTECTED_PROCESS_NAMES = new Set([
	"postgres",
	"pg_ctl",
	"postmaster",
	"dente",
	"dente dental crm",
	"dente-dental-crm",
]);

function unpackWorkerResult(res) {
	if (!res || !res.ok) {
		return res || { ok: false, code: "WIN32_OP_FAILED", error: "Win32 worker returned empty response." };
	}
	const data = res.data && typeof res.data === "object" && !Array.isArray(res.data) ? res.data : {};
	const failed = data.found === false || data.ok === false || data.focused === false;
	if (failed) {
		const code =
			typeof data.code === "string" && data.code
				? data.code
				: data.found === false
					? "UI_ELEMENT_NOT_FOUND"
					: data.focused === false
						? "WINDOW_FOCUS_FAILED"
						: "WIN32_OP_FAILED";
		const error =
			typeof data.error === "string" && data.error
				? data.error
				: data.found === false
					? "UI element not found"
					: data.focused === false
						? "Failed to focus target window"
						: "Win32 operation did not succeed";
		return { ...data, ok: false, code, error, data };
	}
	return { ...data, ok: true, data };
}

function loadElectronModule(override) {
	if (override !== undefined) return override;
	try {
		return require("electron");
	} catch (err) {
		logger.debug("Electron module unavailable in Node test harness", {
			error: err instanceof Error ? err.message : String(err),
		});
		return null;
	}
}

function createOsControlBridge(deps = {}) {
	const platform = deps.platform || process.platform;
	const worker = deps.worker || new Win32DesktopWorker({ platform, spawnFn: deps.spawnFn });
	const getElectron = () => loadElectronModule(deps.electronApi);
	// Callers hosting embedded API must supply `getProtectedPids` (returning `apiChildProcess.pid`)
	// or set `process.env.DENTE_API_PID`; generic `node` is intentionally not blanket-protected.
	const getProtectedPids = typeof deps.getProtectedPids === "function" ? deps.getProtectedPids : () => [];
	const getApiPid = typeof deps.getApiPid === "function" ? deps.getApiPid : () => null;
	const getMainWindow = typeof deps.getMainWindow === "function" ? deps.getMainWindow : () => null;
	const getCapturesDir = () =>
		deps.capturesDir ||
		process.env.DENTE_CAPTURES_DIR ||
		path.join(os.tmpdir(), "dente-captures");
	const resolveAllowedOutputDirs = () => {
		const defaultCapturesDir = getCapturesDir();
		const configuredDropzoneRoot =
			deps.dropzoneRoot ||
			process.env.DENTAL_DROPZONE_PATH ||
			process.env.DENTE_DROPZONE_ROOT ||
			(platform === "win32"
				? path.join(process.env.SYSTEMDRIVE || "C:", "DentalClinic", "XRayDropzone")
				: null);
		const candidates = Array.isArray(deps.allowedOutputDirs)
			? [...deps.allowedOutputDirs, deps.capturesDir]
			: [
					defaultCapturesDir,
					path.join(os.tmpdir(), "dente-captures"),
					process.env.DENTE_CAPTURES_DIR,
					process.env.DENTAL_DROPZONE_PATH,
					process.env.DENTE_DROPZONE_ROOT,
					configuredDropzoneRoot,
				];
		return Array.from(
			new Set(
				candidates
					.filter((item) => typeof item === "string" && item.trim().length > 0)
					.map((item) => path.resolve(item.trim())),
			),
		);
	};
	const validateCaptureOutputDir = (rawOutputDir) => {
		const useDefault = rawOutputDir === undefined || rawOutputDir === null || rawOutputDir === "";
		if (!useDefault && typeof rawOutputDir !== "string") {
			return {
				ok: false,
				code: "OUTPUT_DIR_FORBIDDEN",
				error: "outputDir must be a string path inside an allowed captures or dropzone directory.",
			};
		}
		const targetRaw = useDefault ? getCapturesDir() : rawOutputDir.trim();
		if (!targetRaw || targetRaw.includes("\0") || targetRaw.replace(/\\/g, "/").split("/").includes("..")) {
			return {
				ok: false,
				code: "OUTPUT_DIR_FORBIDDEN",
				error: "outputDir contains forbidden path traversal or empty value.",
			};
		}
		const verdict = isPathAllowed(targetRaw, resolveAllowedOutputDirs());
		if (!verdict.allowed) {
			return {
				ok: false,
				code: "OUTPUT_DIR_FORBIDDEN",
				error: `Refusing to write screen capture outside allowed directories (${verdict.reason}).`,
			};
		}
		return { ok: true, outputDir: verdict.resolvedPath };
	};
	const runExecFile = typeof deps.execFileAsyncFn === "function" ? deps.execFileAsyncFn : execFileAsync;

	function resolveProtectedPidSet() {
		const set = new Set([process.pid]);
		if (Number.isInteger(process.ppid) && process.ppid > 0) set.add(process.ppid);
		for (const envName of ["DENTE_PG_PID", "DENTE_ELECTRON_PID", "DENTE_API_PID"]) {
			const envPid = Number.parseInt(String(process.env[envName] || ""), 10);
			if (Number.isInteger(envPid) && envPid > 0) set.add(envPid);
		}
		const pgDataDir = deps.pgDataDir || process.env.DENTE_PGDATA || null;
		const postmasterPid = pgDataDir ? readPostmasterPid(pgDataDir) : null;
		if (Number.isInteger(postmasterPid) && postmasterPid > 0) set.add(postmasterPid);
		const injectedApiPid = Number(getApiPid());
		if (Number.isInteger(injectedApiPid) && injectedApiPid > 0) set.add(injectedApiPid);
		for (const pid of getProtectedPids() || []) {
			if (Number.isInteger(pid) && pid > 0) set.add(pid);
		}
		return set;
	}

	function requireHwnd(params) {
		const hwnd = Number(params?.hwnd);
		if (!Number.isInteger(hwnd) || hwnd <= 0) {
			return null;
		}
		return hwnd;
	}

	async function listWindows() {
		const res = await worker.call("windows.list", {});
		if (!res.ok) return res;
		return { ok: true, windows: Array.isArray(res.data?.windows) ? res.data.windows : [] };
	}

	async function performWindowAction(action, params = {}) {
		if (action === "list") return await listWindows();
		const hwnd = requireHwnd(params);
		if (!hwnd) {
			return { ok: false, code: "INVALID_HWND", error: "Valid positive window handle (hwnd) is required." };
		}
		if (action === "focus") return unpackWorkerResult(await worker.call("windows.focus", { hwnd }));
		if (action === "minimize") return unpackWorkerResult(await worker.call("windows.minimize", { hwnd }));
		if (action === "maximize") return unpackWorkerResult(await worker.call("windows.maximize", { hwnd }));
		if (action === "restore") return unpackWorkerResult(await worker.call("windows.restore", { hwnd }));
		if (action === "close") {
			const listed = await listWindows();
			if (!listed.ok) {
				return {
					ok: false,
					code: "WINDOW_PID_CHECK_FAILED",
					error: "Не удалось проверить владельца окна перед закрытием.",
				};
			}
			const targetWin = listed.windows.find((w) => Number(w?.hwnd) === hwnd);
			if (!targetWin) {
				return { ok: false, code: "WINDOW_NOT_FOUND", error: `Окно hwnd=${hwnd} не найдено.` };
			}
			const targetPid = Number(targetWin.pid);
			if (!Number.isInteger(targetPid) || targetPid <= 0) {
				return {
					ok: false,
					code: "WINDOW_PID_CHECK_FAILED",
					error: "Не удалось определить PID окна перед закрытием.",
				};
			}
			if (resolveProtectedPidSet().has(targetPid)) {
				return {
					ok: false,
					code: "PROTECTED_PID",
					error: `Отказ закрыть защищённое окно DENTE/PG18 (PID ${targetPid}).`,
				};
			}
			const inspected = await inspectProcess(targetPid);
			if (!inspected.ok) {
				return {
					ok: false,
					code: "WINDOW_PID_CHECK_FAILED",
					error: `Не удалось проверить процесс окна перед закрытием (PID ${targetPid}).`,
				};
			}
			if (inspected.process?.protected) {
				return {
					ok: false,
					code: "PROTECTED_PID",
					error: `Отказ закрыть защищённое окно ${inspected.process.name} (PID ${targetPid}).`,
				};
			}
			return unpackWorkerResult(await worker.call("windows.close", { hwnd }));
		}
		if (action === "move_resize") {
			const x = params.x === undefined ? 0 : Number(params.x);
			const y = params.y === undefined ? 0 : Number(params.y);
			const width = Number(params.width);
			const height = Number(params.height);
			if (
				!Number.isFinite(x) ||
				!Number.isFinite(y) ||
				x < -32768 ||
				x > 32768 ||
				y < -32768 ||
				y > 32768 ||
				!Number.isFinite(width) ||
				!Number.isFinite(height) ||
				width < 50 ||
				height < 50 ||
				width > 16384 ||
				height > 16384
			) {
				return { ok: false, code: "INVALID_BOUNDS", error: "x/y must be finite (-32768..32768) and width/height must be 50..16384." };
			}
			return unpackWorkerResult(await worker.call("windows.move_resize", { hwnd, x, y, width, height }));
		}
		return { ok: false, code: "UNKNOWN_WINDOW_ACTION", error: `Unsupported window action: ${action}` };
	}

	async function readClipboardText() {
		const el = getElectron();
		if (el?.clipboard?.readText) {
			return { ok: true, text: String(el.clipboard.readText() ?? "") };
		}
		const res = await worker.call("clipboard.read_text", {});
		if (!res.ok) return res;
		return { ok: true, text: String(res.data?.text ?? "") };
	}

	async function writeClipboardText(text) {
		const safeText = String(text ?? "");
		const el = getElectron();
		if (el?.clipboard?.writeText) {
			if (safeText === "" && typeof el.clipboard.clear === "function") {
				el.clipboard.clear();
			} else {
				el.clipboard.writeText(safeText);
			}
			return { ok: true, written: true, length: safeText.length };
		}
		const res = await worker.call("clipboard.write_text", { text: safeText });
		if (!res.ok) return res;
		return { ok: true, written: true, length: safeText.length };
	}

	async function readClipboardImage() {
		const el = getElectron();
		if (!el?.clipboard?.readImage) {
			return { ok: false, code: "CLIPBOARD_IMAGE_UNAVAILABLE", error: "Electron clipboard image API is unavailable outside desktop shell." };
		}
		const img = el.clipboard.readImage();
		if (!img || img.isEmpty()) {
			return { ok: true, empty: true, dataUri: null, width: 0, height: 0 };
		}
		const size = img.getSize();
		return { ok: true, empty: false, dataUri: img.toDataURL(), width: size.width, height: size.height };
	}

	async function writeClipboardImage(dataUriOrBase64) {
		const el = getElectron();
		if (!el?.clipboard?.writeImage || !el?.nativeImage?.createFromBuffer) {
			return { ok: false, code: "CLIPBOARD_IMAGE_UNAVAILABLE", error: "Electron clipboard image API is unavailable outside desktop shell." };
		}
		const raw = String(dataUriOrBase64 || "").trim();
		if (!raw) return { ok: false, code: "EMPTY_IMAGE", error: "Image payload is empty." };
		const b64 = raw.includes("base64,") ? raw.slice(raw.indexOf("base64,") + 7) : raw;
		const img = el.nativeImage.createFromBuffer(Buffer.from(b64, "base64"));
		if (!img || img.isEmpty()) {
			return { ok: false, code: "INVALID_IMAGE", error: "Unable to decode clipboard image." };
		}
		el.clipboard.writeImage(img);
		const size = img.getSize();
		return { ok: true, written: true, width: size.width, height: size.height };
	}

	async function performClipboardAction(action, params = {}) {
		if (action === "read_text") return await readClipboardText();
		if (action === "write_text") return await writeClipboardText(params.text);
		if (action === "read_image") return await readClipboardImage();
		if (action === "write_image") return await writeClipboardImage(params.imageBase64 || params.dataUri);
		return { ok: false, code: "UNKNOWN_CLIPBOARD_ACTION", error: `Unsupported clipboard action: ${action}` };
	}

	async function typeTextCyrillicSafe(text) {
		const safeText = String(text ?? "");
		if (!safeText) return { ok: true, typed: true, length: 0, method: "noop" };
		const el = getElectron();
		let clipboardHasNonText = false;
		if (CYRILLIC_RE.test(safeText) && el?.clipboard?.readText && el?.clipboard?.writeText) {
			if (typeof el.clipboard.readImage === "function") {
				try {
					const existingImg = el.clipboard.readImage();
					if (existingImg && typeof existingImg.isEmpty === "function" && !existingImg.isEmpty()) {
						clipboardHasNonText = true;
					}
				} catch (imgErr) {
					logger.debug("Clipboard image check before Cyrillic paste failed", {
						error: imgErr instanceof Error ? imgErr.message : String(imgErr),
					});
				}
			}
			if (!clipboardHasNonText && typeof el.clipboard.readHTML === "function") {
				try {
					const existingHtml = el.clipboard.readHTML();
					if (typeof existingHtml === "string" && existingHtml.length > 0) {
						clipboardHasNonText = true;
					}
				} catch (htmlErr) {
					logger.debug("Clipboard HTML check before Cyrillic paste failed", {
						error: htmlErr instanceof Error ? htmlErr.message : String(htmlErr),
					});
				}
			}
			if (!clipboardHasNonText && typeof el.clipboard.availableFormats === "function") {
				try {
					const formats = el.clipboard.availableFormats();
					if (
						Array.isArray(formats) &&
						formats.some((fmt) => {
							const lower = String(fmt || "").toLowerCase();
							return lower.includes("html") || lower.includes("rtf") || lower.startsWith("image/");
						})
					) {
						clipboardHasNonText = true;
					}
				} catch (fmtErr) {
					logger.debug("Clipboard formats check before Cyrillic paste failed", {
						error: fmtErr instanceof Error ? fmtErr.message : String(fmtErr),
					});
				}
			}
		}
		if (!clipboardHasNonText && CYRILLIC_RE.test(safeText) && el?.clipboard?.readText && el?.clipboard?.writeText) {
			let prevText = null;
			try {
				prevText = el.clipboard.readText();
			} catch (err) {
				logger.debug("Failed to snapshot clipboard before Cyrillic paste", {
					error: err instanceof Error ? err.message : String(err),
				});
			}
			el.clipboard.writeText(safeText);
			const pasteChord = platform === "darwin" ? ["cmd", "v"] : ["ctrl", "v"];
			const pasteRes = await worker.call("input.hotkey", { keys: pasteChord });
			const restoreDelayMs = Number.isFinite(deps.clipboardRestoreDelayMs)
				? Math.max(10, Number(deps.clipboardRestoreDelayMs))
				: 350;
			const restoreTimer = setTimeout(() => {
				if (prevText !== null) {
					try {
						const currentText = el.clipboard.readText();
						if (currentText !== safeText) {
							logger.debug("Skipped clipboard restore because user copied new content during paste window");
							return;
						}
						if (typeof el.clipboard.readHTML === "function") {
							const currentHtml = el.clipboard.readHTML();
							if (typeof currentHtml === "string" && currentHtml.length > 0) {
								logger.debug("Skipped clipboard restore because rich HTML content is now present");
								return;
							}
						}
						if (typeof el.clipboard.readImage === "function") {
							const currentImg = el.clipboard.readImage();
							if (currentImg && typeof currentImg.isEmpty === "function" && !currentImg.isEmpty()) {
								logger.debug("Skipped clipboard restore because image content is now present");
								return;
							}
						}
						if (prevText === "" && typeof el.clipboard.clear === "function") {
							el.clipboard.clear();
						} else {
							el.clipboard.writeText(prevText);
						}
					} catch (restoreErr) {
						logger.debug("Failed to restore clipboard after Cyrillic paste", {
							error: restoreErr instanceof Error ? restoreErr.message : String(restoreErr),
						});
					}
				}
			}, restoreDelayMs);
			if (typeof restoreTimer.unref === "function") restoreTimer.unref();
			if (pasteRes.ok) {
				return { ok: true, typed: true, length: safeText.length, method: "clipboard_paste" };
			}
		}
		const uniRes = unpackWorkerResult(await worker.call("input.type_text", { text: safeText }));
		if (!uniRes.ok) return uniRes;
		return { ok: true, typed: true, length: safeText.length, method: "send_input_unicode" };
	}

	function isFiniteInRange(value, min, max) {
		return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
	}

	async function performInputAction(action, params = {}) {
		const MIN_COORD = -32768;
		const MAX_COORD = 32768;
		const MIN_SCROLL = -10_000;
		const MAX_SCROLL = 10_000;
		if (action === "mouse_move") {
			const x = Number(params.x);
			const y = Number(params.y);
			if (!isFiniteInRange(x, MIN_COORD, MAX_COORD) || !isFiniteInRange(y, MIN_COORD, MAX_COORD)) {
				return { ok: false, code: "INVALID_COORDINATES", error: "Координаты x/y должны быть конечными числами (-32768..32768)." };
			}
			return await worker.call("input.mouse_move", { x: Math.round(x), y: Math.round(y) });
		}
		if (action === "mouse_click") {
			const hasX = params.x !== undefined && params.x !== null;
			const hasY = params.y !== undefined && params.y !== null;
			const nextParams = {};
			if (hasX || hasY) {
				const x = Number(params.x);
				const y = Number(params.y);
				if (!isFiniteInRange(x, MIN_COORD, MAX_COORD) || !isFiniteInRange(y, MIN_COORD, MAX_COORD)) {
					return { ok: false, code: "INVALID_COORDINATES", error: "Координаты x/y должны быть конечными числами (-32768..32768)." };
				}
				nextParams.x = Math.round(x);
				nextParams.y = Math.round(y);
			}
			if (params.button !== undefined) {
				const btn = String(params.button).toLowerCase();
				if (btn !== "left" && btn !== "right" && btn !== "middle") {
					return { ok: false, code: "INVALID_MOUSE_BUTTON", error: "Кнопка мыши должна быть left, right или middle." };
				}
				nextParams.button = btn;
			}
			if (params.clicks !== undefined) {
				const clicks = Number(params.clicks);
				if (!Number.isInteger(clicks) || clicks < 1 || clicks > 3) {
					return { ok: false, code: "INVALID_CLICKS", error: "Число кликов должно быть целым от 1 до 3." };
				}
				nextParams.clicks = clicks;
			}
			return await worker.call("input.mouse_click", nextParams);
		}
		if (action === "mouse_drag") {
			const fromX = Number(params.fromX);
			const fromY = Number(params.fromY);
			const toX = Number(params.toX);
			const toY = Number(params.toY);
			if (
				!isFiniteInRange(fromX, MIN_COORD, MAX_COORD) ||
				!isFiniteInRange(fromY, MIN_COORD, MAX_COORD) ||
				!isFiniteInRange(toX, MIN_COORD, MAX_COORD) ||
				!isFiniteInRange(toY, MIN_COORD, MAX_COORD)
			) {
				return { ok: false, code: "INVALID_COORDINATES", error: "Координаты перетаскивания должны быть конечными числами (-32768..32768)." };
			}
			return await worker.call("input.mouse_drag", {
				fromX: Math.round(fromX),
				fromY: Math.round(fromY),
				toX: Math.round(toX),
				toY: Math.round(toY),
			});
		}
		if (action === "scroll") {
			const nextParams = {};
			if (params.x !== undefined && params.x !== null || params.y !== undefined && params.y !== null) {
				const x = Number(params.x);
				const y = Number(params.y);
				if (!isFiniteInRange(x, MIN_COORD, MAX_COORD) || !isFiniteInRange(y, MIN_COORD, MAX_COORD)) {
					return { ok: false, code: "INVALID_COORDINATES", error: "Координаты прокрутки должны быть конечными числами (-32768..32768)." };
				}
				nextParams.x = Math.round(x);
				nextParams.y = Math.round(y);
			}
			const deltaY = params.deltaY === undefined ? -120 : Number(params.deltaY);
			if (!isFiniteInRange(deltaY, MIN_SCROLL, MAX_SCROLL)) {
				return { ok: false, code: "INVALID_SCROLL_DELTA", error: "Шаг прокрутки должен быть конечным числом (-10000..10000)." };
			}
			nextParams.deltaY = Math.round(deltaY);
			return await worker.call("input.scroll", nextParams);
		}
		if (action === "type_text") return await typeTextCyrillicSafe(params.text);
		if (action === "press_key") return await worker.call("input.press_key", { key: String(params.key || "") });
		if (action === "hotkey") {
			const keys = Array.isArray(params.keys) ? params.keys.map((k) => String(k)) : [];
			if (keys.length === 0) return { ok: false, code: "INVALID_HOTKEY", error: "keys array must not be empty." };
			return await worker.call("input.hotkey", { keys });
		}
		return { ok: false, code: "UNKNOWN_INPUT_ACTION", error: `Unsupported input action: ${action}` };
	}

	async function performUiAutomationAction(action, params = {}) {
		if (action === "tree") return unpackWorkerResult(await worker.call("ui.tree", params));
		if (action === "find") return unpackWorkerResult(await worker.call("ui.find", params));
		if (action === "click_element") return unpackWorkerResult(await worker.call("ui.click_element", params));
		if (action === "set_value") return unpackWorkerResult(await worker.call("ui.set_value", params));
		if (action === "read_value") return unpackWorkerResult(await worker.call("ui.read_value", params));
		return { ok: false, code: "UNKNOWN_UI_ACTION", error: `Unsupported UI automation action: ${action}` };
	}

	async function writeCaptureFileSafely(dir, fileName, buffer) {
		const dirStat = await fs.promises.lstat(dir);
		if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
			const err = new Error("Каталог сохранения скриншотов не должен быть символической ссылкой.");
			err.code = "OUTPUT_DIR_FORBIDDEN";
			throw err;
		}
		const targetPath = path.join(dir, fileName);
		try {
			const existingStat = await fs.promises.lstat(targetPath);
			if (existingStat.isSymbolicLink()) {
				const err = new Error("Отказ перезаписи символической ссылки при сохранении скриншота.");
				err.code = "OUTPUT_DIR_FORBIDDEN";
				throw err;
			}
		} catch (statErr) {
			const code = statErr && typeof statErr === "object" && "code" in statErr ? String(statErr.code) : "";
			if (code !== "ENOENT") throw statErr;
		}
		const tmpPath = path.join(dir, `.${fileName}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`);
		let fh = null;
		try {
			fh = await fs.promises.open(tmpPath, "wx", 0o600);
			await fh.writeFile(buffer);
			await fh.sync();
			await fh.close();
			fh = null;
			await fs.promises.rename(tmpPath, targetPath);
			return targetPath;
		} catch (err) {
			if (fh) {
				try { await fh.close(); } catch (closeErr) { logger.debug("Capture tmp close failed", { error: closeErr instanceof Error ? closeErr.message : String(closeErr) }); }
			}
			try { await fs.promises.unlink(tmpPath); } catch (unlinkErr) {
				const code = unlinkErr && typeof unlinkErr === "object" && "code" in unlinkErr ? String(unlinkErr.code) : "";
				if (code !== "ENOENT") logger.debug("Capture tmp unlink failed", { tmpPath, error: unlinkErr instanceof Error ? unlinkErr.message : String(unlinkErr) });
			}
			throw err;
		}
	}

	async function rotateOldCaptures(dir) {
		const maxFiles =
			Number.isInteger(deps.maxCaptureFiles) && deps.maxCaptureFiles > 0
				? deps.maxCaptureFiles
				: DEFAULT_MAX_CAPTURE_FILES;
		const maxAgeMs =
			Number.isFinite(deps.maxCaptureAgeMs) && deps.maxCaptureAgeMs > 0
				? deps.maxCaptureAgeMs
				: DEFAULT_MAX_CAPTURE_AGE_MS;
		const nowMs = Date.now();
		let entries;
		try {
			entries = await fs.promises.readdir(dir, { withFileTypes: true });
		} catch (err) {
			logger.debug("Capture rotation readdir skipped", { dir, error: err instanceof Error ? err.message : String(err) });
			return;
		}
		const files = [];
		for (const entry of entries) {
			if (!entry.isFile() || !CAPTURE_FILE_NAME_RE.test(entry.name)) continue;
			const fullPath = path.join(dir, entry.name);
			try {
				const st = await fs.promises.lstat(fullPath);
				if (st.isSymbolicLink() || !st.isFile()) continue;
				if (nowMs - st.mtimeMs > maxAgeMs) {
					await fs.promises.unlink(fullPath);
					continue;
				}
				files.push({ fullPath, mtimeMs: st.mtimeMs });
			} catch (err) {
				logger.debug("Capture rotation entry skipped", { fullPath, error: err instanceof Error ? err.message : String(err) });
			}
		}
		files.sort((a, b) => b.mtimeMs - a.mtimeMs);
		for (const oldFile of files.slice(maxFiles)) {
			try {
				await fs.promises.unlink(oldFile.fullPath);
			} catch (err) {
				logger.debug("Capture rotation unlink skipped", { fullPath: oldFile.fullPath, error: err instanceof Error ? err.message : String(err) });
			}
		}
	}

	async function captureScreen(params = {}) {
		let validatedOutputDir = null;
		if (params.saveToDisk !== false) {
			const dirVerdict = validateCaptureOutputDir(params.outputDir);
			if (!dirVerdict.ok) {
				return dirVerdict;
			}
			validatedOutputDir = dirVerdict.outputDir;
		}
		const screenIndex = Math.max(0, Number(params.targetScreenIndex ?? params.screenIndex ?? 0) || 0);
		const maxWidth = Math.max(320, Math.min(3840, Number(params.maxWidth) || DEFAULT_MAX_SCREEN_WIDTH));
		const roi = params.roi && Number.isFinite(params.roi.width) && Number.isFinite(params.roi.height)
			? {
					x: Math.max(0, Math.round(Number(params.roi.x) || 0)),
					y: Math.max(0, Math.round(Number(params.roi.y) || 0)),
					width: Math.max(10, Math.round(Number(params.roi.width))),
					height: Math.max(10, Math.round(Number(params.roi.height))),
				}
			: null;

		let pngBuffer = null;
		let width = 0;
		let height = 0;
		let source = "win32_worker";

		const el = getElectron();
		if (el?.desktopCapturer?.getSources && el?.screen?.getAllDisplays) {
			try {
				const displays = el.screen.getAllDisplays();
				const display = displays[Math.min(screenIndex, Math.max(0, displays.length - 1))];
				const targetSize = display ? display.size : { width: 1920, height: 1080 };
				const sources = await el.desktopCapturer.getSources({
					types: ["screen"],
					thumbnailSize: { width: targetSize.width, height: targetSize.height },
				});
				const chosen = sources[Math.min(screenIndex, Math.max(0, sources.length - 1))];
				if (chosen?.thumbnail && !chosen.thumbnail.isEmpty()) {
					let img = chosen.thumbnail;
					if (roi) {
						const imgSize = img.getSize();
						const cropRect = {
							x: Math.min(Math.max(0, roi.x), Math.max(0, imgSize.width - 10)),
							y: Math.min(Math.max(0, roi.y), Math.max(0, imgSize.height - 10)),
							width: Math.min(roi.width, Math.max(10, imgSize.width - roi.x)),
							height: Math.min(roi.height, Math.max(10, imgSize.height - roi.y)),
						};
						img = img.crop(cropRect);
					}
					const curSize = img.getSize();
					if (curSize.width > maxWidth) {
						img = img.resize({ width: maxWidth });
					}
					const finalSize = img.getSize();
					pngBuffer = img.toPNG();
					width = finalSize.width;
					height = finalSize.height;
					source = "electron_desktop_capturer";
				}
			} catch (err) {
				logger.warn("Electron desktopCapturer failed, falling back to Win32 worker", {
					error: err instanceof Error ? err.message : String(err),
				});
			}
		}

		if (!pngBuffer) {
			const tempDirVerdict = validatedOutputDir
				? { ok: true, outputDir: validatedOutputDir }
				: validateCaptureOutputDir(undefined);
			if (!tempDirVerdict.ok) return tempDirVerdict;
			await fs.promises.mkdir(tempDirVerdict.outputDir, { recursive: true });
			const tempCapturePath = path.join(
				tempDirVerdict.outputDir,
				`screen_tmp_${process.pid}_${Date.now()}_${crypto.randomBytes(6).toString("hex")}.png`,
			);
			const res = await worker.call("screen.capture", { screenIndex, roi, outputPath: tempCapturePath });
			if (!res.ok) return res;
			const workerFilePath = typeof res.data?.filePath === "string" ? path.resolve(res.data.filePath) : "";
			if (!workerFilePath) {
				return { ok: false, code: "SCREEN_CAPTURE_EMPTY", error: "Screen capture returned empty file path." };
			}
			const fileVerdict = isPathAllowed(workerFilePath, [tempDirVerdict.outputDir]);
			if (!fileVerdict.allowed) {
				return { ok: false, code: "OUTPUT_DIR_FORBIDDEN", error: "Worker screen capture path escaped allowed directory." };
			}
			try {
				const st = await fs.promises.lstat(fileVerdict.resolvedPath);
				if (st.isSymbolicLink() || !st.isFile() || st.size === 0 || st.size > MAX_WORKER_CAPTURE_BYTES) {
					return { ok: false, code: "SCREEN_CAPTURE_INVALID", error: "Worker screen capture file is invalid or exceeds size limit." };
				}
				pngBuffer = await fs.promises.readFile(fileVerdict.resolvedPath);
			} finally {
				try {
					await fs.promises.unlink(fileVerdict.resolvedPath);
				} catch (unlinkErr) {
					const code = unlinkErr && typeof unlinkErr === "object" && "code" in unlinkErr ? String(unlinkErr.code) : "";
					if (code !== "ENOENT") logger.debug("Worker capture temp unlink failed", { error: unlinkErr instanceof Error ? unlinkErr.message : String(unlinkErr) });
				}
			}
			width = Number(res.data?.width) || 0;
			height = Number(res.data?.height) || 0;
			if (el?.nativeImage?.createFromBuffer && width > maxWidth) {
				const resized = el.nativeImage.createFromBuffer(pngBuffer).resize({ width: maxWidth });
				if (!resized.isEmpty()) {
					pngBuffer = resized.toPNG();
					const rs = resized.getSize();
					width = rs.width;
					height = rs.height;
				}
			}
		}

		let savedPath = null;
		if (params.saveToDisk !== false && validatedOutputDir) {
			await fs.promises.mkdir(validatedOutputDir, { recursive: true });
			savedPath = await writeCaptureFileSafely(
				validatedOutputDir,
				`screen_${Date.now()}_${screenIndex}.png`,
				pngBuffer,
			);
			await rotateOldCaptures(validatedOutputDir);
		}

		const sha256 = crypto.createHash("sha256").update(pngBuffer).digest("hex");
		let dataUriThumbnail;
		if (params.includeThumbnail === true && el?.nativeImage?.createFromBuffer) {
			const img = el.nativeImage.createFromBuffer(pngBuffer);
			if (!img.isEmpty()) {
				const size = img.getSize();
				const thumb = size.width > 1024 ? img.resize({ width: 1024 }) : img;
				const jpegBuf = thumb.toJPEG(72);
				if (jpegBuf.length <= 150 * 1024) {
					dataUriThumbnail = `data:image/jpeg;base64,${jpegBuf.toString("base64")}`;
				}
			}
		}

		return {
			ok: true,
			source,
			width,
			height,
			screenIndex,
			bytes: pngBuffer.length,
			sizeBytes: pngBuffer.length,
			sha256,
			filePath: savedPath,
			savedPath,
			...(dataUriThumbnail ? { dataUriThumbnail } : {}),
		};
	}

	async function listProcesses(filterName) {
		const filterLower = typeof filterName === "string" ? filterName.trim().toLowerCase() : "";
		if (platform === "win32") {
			try {
				const ps = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-Process | Select-Object Id,ProcessName,MainWindowTitle,@{N='MemoryMb';E={[math]::Round($_.WorkingSet64/1MB,1)}},CPU | ConvertTo-Json -Compress";
				const { stdout } = await runExecFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], {
					encoding: "utf8",
					timeout: 5000,
					windowsHide: true,
				});
				const raw = String(stdout || "").trim();
				const parsed = raw ? JSON.parse(raw) : [];
				const list = Array.isArray(parsed) ? parsed : [parsed];
				const protectedSet = resolveProtectedPidSet();
				const processes = list
					.filter((p) => p && Number.isInteger(Number(p.Id)))
					.map((p) => ({
						pid: Number(p.Id),
						name: String(p.ProcessName || ""),
						windowTitle: p.MainWindowTitle ? String(p.MainWindowTitle) : "",
						memoryMb: Number(p.MemoryMb || 0),
						cpuSeconds: typeof p.CPU === "number" ? Number(p.CPU.toFixed(2)) : null,
						protected:
							protectedSet.has(Number(p.Id)) ||
							PROTECTED_PROCESS_NAMES.has(String(p.ProcessName || "").toLowerCase()),
					}))
					.filter((p) => !filterLower || p.name.toLowerCase().includes(filterLower) || p.windowTitle.toLowerCase().includes(filterLower))
					.slice(0, 200);
				return { ok: true, processes };
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				return { ok: false, code: "PROCESS_LIST_FAILED", error: msg };
			}
		}
		try {
			const { stdout } = await runExecFile("ps", ["-axo", "pid=,rss=,pcpu=,comm="], {
				encoding: "utf8",
				timeout: 5000,
			});
			const protectedSet = resolveProtectedPidSet();
			const processes = String(stdout || "")
				.split(/\r?\n/)
				.map((line) => line.trim())
				.filter(Boolean)
				.map((line) => {
					const m = line.match(/^(\d+)\s+(\d+)\s+([\d.,]+)\s+(.+)$/);
					if (!m) return null;
					const procPid = Number.parseInt(m[1], 10);
					const rssKb = Number.parseInt(m[2], 10);
					const cpuPct = Number.parseFloat(m[3].replace(",", "."));
					const rawComm = m[4].trim();
					const procName = path.basename(rawComm);
					return {
						pid: procPid,
						name: procName,
						windowTitle: "",
						memoryMb: Number.isFinite(rssKb) ? Number((rssKb / 1024).toFixed(1)) : 0,
						cpuSeconds: Number.isFinite(cpuPct) ? Number(cpuPct.toFixed(2)) : null,
						protected:
							protectedSet.has(procPid) ||
							PROTECTED_PROCESS_NAMES.has(procName.toLowerCase()),
					};
				})
				.filter((p) => p !== null && (!filterLower || p.name.toLowerCase().includes(filterLower)))
				.slice(0, 200);
			return { ok: true, processes };
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			return { ok: false, code: "PROCESS_LIST_FAILED", error: msg };
		}
	}

	async function inspectProcess(pid) {
		const targetPid = Number(pid);
		if (!Number.isInteger(targetPid) || targetPid <= 0) {
			return { ok: false, code: "INVALID_PID", error: "PID must be a positive integer." };
		}
		if (platform === "win32") {
			try {
				const ps = `[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-Process -Id ${targetPid} -ErrorAction SilentlyContinue | Select-Object Id,ProcessName,MainWindowTitle,@{N='MemoryMb';E={[math]::Round($_.WorkingSet64/1MB,1)}},CPU | ConvertTo-Json -Compress`;
				const { stdout } = await runExecFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], {
					encoding: "utf8",
					timeout: 5000,
					windowsHide: true,
				});
				const raw = String(stdout || "").replace(/^\uFEFF+/, "").trim();
				if (!raw) {
					return { ok: false, code: "PROCESS_NOT_FOUND", error: `Process PID ${targetPid} not found.` };
				}
				const parsed = JSON.parse(raw);
				const p = Array.isArray(parsed) ? parsed[0] : parsed;
				if (!p || !Number.isInteger(Number(p.Id))) {
					return { ok: false, code: "PROCESS_NOT_FOUND", error: `Process PID ${targetPid} not found.` };
				}
				const protectedSet = resolveProtectedPidSet();
				const procPid = Number(p.Id);
				const procName = String(p.ProcessName || "");
				return {
					ok: true,
					process: {
						pid: procPid,
						name: procName,
						windowTitle: p.MainWindowTitle ? String(p.MainWindowTitle) : "",
						memoryMb: Number(p.MemoryMb || 0),
						cpuSeconds: typeof p.CPU === "number" ? Number(p.CPU.toFixed(2)) : null,
						protected:
							protectedSet.has(procPid) ||
							PROTECTED_PROCESS_NAMES.has(procName.toLowerCase()),
					},
				};
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				return { ok: false, code: "PROCESS_INSPECT_FAILED", error: msg };
			}
		}
		const res = await listProcesses();
		if (!res.ok) return res;
		const found = res.processes.find((p) => p.pid === targetPid);
		if (!found) return { ok: false, code: "PROCESS_NOT_FOUND", error: `Process PID ${targetPid} not found.` };
		return { ok: true, process: found };
	}

	async function killProcess(pid) {
		const targetPid = Number(pid);
		if (!Number.isInteger(targetPid) || targetPid <= 0) {
			return { ok: false, code: "INVALID_PID", error: "PID must be a positive integer." };
		}
		if (resolveProtectedPidSet().has(targetPid)) {
			return { ok: false, code: "PROTECTED_PID", error: `Refusing to terminate protected DENTE process PID ${targetPid}.` };
		}
		if (platform === "win32") {
			const inspected = await inspectProcess(targetPid);
			if (!inspected.ok) {
				return inspected;
			}
			if (inspected.process.protected) {
				return {
					ok: false,
					code: "PROTECTED_PID",
					error: `Refusing to terminate protected process ${inspected.process.name} (PID ${targetPid}).`,
				};
			}
			try {
				await runExecFile("taskkill.exe", ["/PID", String(targetPid), "/T", "/F"], {
					timeout: 5000,
					windowsHide: true,
				});
				return { ok: true, killed: true, pid: targetPid };
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				return { ok: false, code: "PROCESS_KILL_FAILED", error: msg };
			}
		}
		const inspected = await inspectProcess(targetPid);
		if (!inspected.ok) {
			return inspected;
		}
		if (inspected.process.protected) {
			return {
				ok: false,
				code: "PROTECTED_PID",
				error: `Refusing to terminate protected process ${inspected.process.name} (PID ${targetPid}).`,
			};
		}
		try {
			process.kill(targetPid, "SIGTERM");
			return { ok: true, killed: true, pid: targetPid };
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			return { ok: false, code: "PROCESS_KILL_FAILED", error: msg };
		}
	}

	async function performProcessAction(action, params = {}) {
		if (action === "list") return await listProcesses(params.filterName);
		if (action === "inspect") return await inspectProcess(params.pid);
		if (action === "kill") return await killProcess(params.pid);
		return { ok: false, code: "UNKNOWN_PROCESS_ACTION", error: `Unsupported process action: ${action}` };
	}

	async function getSystemStatus() {
		const cpus = os.cpus();
		const totalMemBytes = os.totalmem();
		const freeMemBytes = os.freemem();
		const targetDisk = process.env.DENTE_DATA_DIR || os.homedir() || os.tmpdir();
		let disk = null;
		if (typeof fs.promises.statfs === "function") {
			try {
				const st = await fs.promises.statfs(targetDisk);
				const blockSize = Number(st.bsize || 0);
				disk = {
					path: targetDisk,
					totalBytes: Number(st.blocks || 0) * blockSize,
					freeBytes: Number(st.bavail || st.bfree || 0) * blockSize,
				};
			} catch (err) {
				logger.debug("statfs probe failed", { targetDisk, error: err instanceof Error ? err.message : String(err) });
			}
		}
		const [printers, serialPorts] = await Promise.all([
			printerBridge.getSystemPrinters(getMainWindow),
			platform === "win32"
				? printerBridge.getWindowsSerialPorts({ platform })
				: printerBridge.getPosixSerialPorts({ platform }),
		]);
		return {
			ok: true,
			platform,
			hostname: os.hostname(),
			uptimeSeconds: Math.round(os.uptime()),
			cpu: { model: cpus[0]?.model || "unknown", cores: cpus.length, loadAvg: os.loadavg() },
			memory: { totalBytes: totalMemBytes, freeBytes: freeMemBytes, usedBytes: Math.max(0, totalMemBytes - freeMemBytes) },
			disk,
			printers,
			serialPorts,
		};
	}

	async function dispose() {
		await worker.dispose();
	}

	return {
		listWindows,
		performWindowAction,
		performClipboardAction,
		performInputAction,
		performUiAutomationAction,
		captureScreen,
		performProcessAction,
		getSystemStatus,
		dispose,
	};
}

let defaultOsControlBridgeInstance = null;
function getDefaultOsControlBridge() {
	if (!defaultOsControlBridgeInstance) {
		defaultOsControlBridgeInstance = createOsControlBridge();
	}
	return defaultOsControlBridgeInstance;
}

const defaultOsControlBridge = {
	listWindows: (...args) => getDefaultOsControlBridge().listWindows(...args),
	performWindowAction: (...args) => getDefaultOsControlBridge().performWindowAction(...args),
	performClipboardAction: (...args) => getDefaultOsControlBridge().performClipboardAction(...args),
	performInputAction: (...args) => getDefaultOsControlBridge().performInputAction(...args),
	performUiAutomationAction: (...args) => getDefaultOsControlBridge().performUiAutomationAction(...args),
	captureScreen: (...args) => getDefaultOsControlBridge().captureScreen(...args),
	performProcessAction: (...args) => getDefaultOsControlBridge().performProcessAction(...args),
	getSystemStatus: (...args) => getDefaultOsControlBridge().getSystemStatus(...args),
	dispose: async () => {
		if (!defaultOsControlBridgeInstance) return;
		await defaultOsControlBridgeInstance.dispose();
	},
};

module.exports = {
	createOsControlBridge,
	defaultOsControlBridge,
};
