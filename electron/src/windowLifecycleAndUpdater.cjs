/**
 * DENTE Dental CRM — Window State, GPU Crash-Loop Fallback & Safe Atomic Updater (Wave B6)
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { setTimeout: delay } = require("node:timers/promises");
const { createDesktopLogger } = require("./desktopLogger.cjs");
const { createPreUpdateBackupSnapshot } = require("./autoBackupVaultRunner.cjs");
const {
	DEFAULT_HDD_THROTTLE_BPS,
	DEFAULT_MIN_DISK_FLOOR_BYTES,
	TokenBucketThrottleTransform,
	checkDiskFreeSpaceGuard,
	evaluateUpdateSafetyGate,
	writeJsonDurableSync,
} = require("./zeroBrickFleetGuard.cjs");
const {
	ensureEmbeddedBackendStarted,
	probeApiHealth,
	stopManagedServices,
} = require("./embeddedServerSupervisor.cjs");

const logger = createDesktopLogger("WindowLifecycleUpdater");

const GPU_STATE_FILE_NAME = "gpu-crash-state.json";
const UPDATE_FLAG_FILE_NAME = "update-in-progress.flag";
const UPDATE_RECOVERY_REPORT_FILE_NAME = "update-recovery-report.json";
const UPDATE_PREFS_FILE_NAME = "update-prefs.json";
const MAX_UPDATE_VERSION_LENGTH = 32;
const STRICT_SEMVER_RE =
	/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const FORBIDDEN_PROTO_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const POST_UPDATE_HEALTH_TIMEOUT_MS = 60_000;
const SLOW_FIRST_LAUNCH_THRESHOLD_MS = 5_000;
const SLOW_FIRST_LAUNCH_MESSAGE_RU =
	"Первый запуск после обновления занимает чуть больше времени: проверяем базу и файлы клиники. Данные на месте.";
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const DEFAULT_MAX_UPDATE_DOWNLOAD_BYTES = 1024 * 1024 * 1024; // 1 GiB

async function computeDirectorySizeBytesBounded(dirPath, { maxEntries = 50_000, maxDepth = 16 } = {}) {
	if (!dirPath || typeof dirPath !== "string") return 0;
	let totalBytes = 0;
	let seen = 0;
	const stack = [{ dir: path.resolve(dirPath), depth: 0 }];
	while (stack.length > 0 && seen < maxEntries) {
		const current = stack.pop();
		if (!current || current.depth > maxDepth) continue;
		let entries;
		try {
			entries = await fsp.readdir(current.dir, { withFileTypes: true });
		} catch (err) {
			const code = err && typeof err === "object" && "code" in err ? String(err.code) : "";
			if (code !== "ENOENT" && code !== "ENOTDIR") {
				logger.warn("Failed to scan directory while sizing PGDATA for update safety gate", {
					dir: current.dir,
					error: err instanceof Error ? err.message : String(err),
				});
			}
			continue;
		}
		for (const entry of entries) {
			seen += 1;
			if (seen > maxEntries) break;
			if (entry.isSymbolicLink()) continue;
			const fullPath = path.join(current.dir, entry.name);
			if (entry.isDirectory()) {
				stack.push({ dir: fullPath, depth: current.depth + 1 });
			} else if (entry.isFile()) {
				try {
					const st = await fsp.lstat(fullPath);
					if (!st.isSymbolicLink() && st.isFile()) {
						totalBytes += st.size;
					}
				} catch (statErr) {
					const code = statErr && typeof statErr === "object" && "code" in statErr ? String(statErr.code) : "";
					if (code !== "ENOENT") {
						logger.debug("Skipped unreadable file during PGDATA size scan", {
							fullPath,
							error: statErr instanceof Error ? statErr.message : String(statErr),
						});
					}
				}
			}
		}
	}
	return totalBytes;
}

async function fetchActiveUpdateBlockers(apiBaseUrl, { authToken = "", timeoutMs = 1500, fetchImpl = globalThis.fetch } = {}) {
	if (!apiBaseUrl || typeof apiBaseUrl !== "string" || typeof fetchImpl !== "function") {
		return { available: false, reason: "telemetry_not_configured" };
	}
	let healthUrl;
	try {
		const parsed = new URL(apiBaseUrl.trim());
		if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
			return { available: false, reason: "unsupported_protocol" };
		}
		healthUrl = `${parsed.origin}/api/health/ready`;
	} catch {
		return { available: false, reason: "invalid_api_base_url" };
	}
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), Math.max(100, Number(timeoutMs) || 1500));
	if (typeof timer.unref === "function") timer.unref();
	try {
		const headers = {};
		if (typeof authToken === "string" && authToken.trim()) {
			headers.Authorization = `Bearer ${authToken.trim()}`;
		}
		const res = await fetchImpl(healthUrl, { method: "GET", headers, signal: controller.signal });
		if (!res || !res.ok) {
			return { available: false, reason: `http_${res?.status || "error"}` };
		}
		const data = await res.json();
		if (!data || typeof data !== "object") {
			return { available: false, reason: "invalid_payload" };
		}
		const hasSagas = typeof data.activeFiscalSagasCount === "number" && Number.isFinite(data.activeFiscalSagasCount);
		const hasPrints = typeof data.activeKktPrintsCount === "number" && Number.isFinite(data.activeKktPrintsCount);
		const hasLeases = typeof data.activeOfflineLeasesCount === "number" && Number.isFinite(data.activeOfflineLeasesCount);
		if (!hasSagas || !hasPrints || !hasLeases) {
			return { available: false, reason: "counters_incomplete" };
		}
		return {
			available: true,
			activeFiscalSagasCount: Math.max(0, Math.trunc(data.activeFiscalSagasCount)),
			activeKktPrintsCount: Math.max(0, Math.trunc(data.activeKktPrintsCount)),
			activeOfflineLeasesCount: Math.max(0, Math.trunc(data.activeOfflineLeasesCount)),
		};
	} catch (err) {
		logger.warn("Failed to probe local API active operation counters before update", {
			healthUrl,
			error: err instanceof Error ? err.message : String(err),
		});
		return { available: false, reason: err instanceof Error ? err.message : String(err) };
	} finally {
		clearTimeout(timer);
	}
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

function writeJsonAtomically(filePath, data) {
	writeJsonDurableSync(filePath, data);
}

function readJsonSafely(filePath) {
	if (!filePath || !fs.existsSync(filePath)) return null;
	try {
		const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
		return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
	} catch (err) {
		logger.warn("Failed to parse state JSON file", {
			filePath,
			error: err instanceof Error ? err.message : String(err),
		});
		return null;
	}
}

function resolveGpuStatePath(userDataDir) {
	if (!userDataDir || typeof userDataDir !== "string") return null;
	return path.join(path.resolve(userDataDir), GPU_STATE_FILE_NAME);
}

function evaluateGpuCrashPolicy(userDataDir) {
	const statePath = resolveGpuStatePath(userDataDir);
	const state = readJsonSafely(statePath) || {
		consecutiveCrashes: 0,
		pendingBoot: false,
		gpuDisabled: false,
		lastBootAttemptAt: null,
		lastCrashAt: null,
		lastCrashReason: null,
	};
	const disableGpu = Boolean(
		state.gpuDisabled || (state.pendingBoot && Number(state.consecutiveCrashes || 0) >= 2),
	);
	return { disableGpu, state, statePath };
}

function markGpuBootStarted(userDataDir) {
	const { statePath, state } = evaluateGpuCrashPolicy(userDataDir);
	if (!statePath) return { disableGpu: false, state };

	const nextCrashes = state.pendingBoot ? Number(state.consecutiveCrashes || 0) + 1 : 1;
	const gpuDisabled = Boolean(state.gpuDisabled || nextCrashes >= 2);
	const nextState = {
		...state,
		consecutiveCrashes: nextCrashes,
		pendingBoot: true,
		gpuDisabled,
		disabledReason: gpuDisabled ? state.disabledReason || "crash_loop_detected" : null,
		lastBootAttemptAt: new Date().toISOString(),
	};
	writeJsonAtomically(statePath, nextState);
	return { disableGpu: gpuDisabled, state: nextState };
}

function recordGpuCrashEvent(userDataDir, reason = "gpu_process_gone") {
	const { statePath, state } = evaluateGpuCrashPolicy(userDataDir);
	if (!statePath) return null;

	const nextCrashes = Number(state.consecutiveCrashes || 0) + 1;
	const gpuDisabled = Boolean(state.gpuDisabled || nextCrashes >= 2);
	const nextState = {
		...state,
		consecutiveCrashes: nextCrashes,
		pendingBoot: true,
		gpuDisabled,
		disabledReason: gpuDisabled ? String(reason) : null,
		lastCrashAt: new Date().toISOString(),
		lastCrashReason: String(reason),
	};
	writeJsonAtomically(statePath, nextState);
	logger.warn("Recorded GPU/renderer crash marker", {
		consecutiveCrashes: nextCrashes,
		gpuDisabled,
		reason,
	});
	return nextState;
}

function markGpuBootHealthy(userDataDir) {
	const { statePath, state } = evaluateGpuCrashPolicy(userDataDir);
	if (!statePath) return null;
	const nextState = {
		...state,
		pendingBoot: false,
		consecutiveCrashes: 0,
		lastHealthyAt: new Date().toISOString(),
	};
	writeJsonAtomically(statePath, nextState);
	return nextState;
}

function applyGpuCommandLineSwitches(app, userDataDir) {
	if (!app || !app.commandLine) {
		return { disableGpu: false, skipped: true };
	}

	const prePolicy = evaluateGpuCrashPolicy(userDataDir);
	const bootState = userDataDir ? markGpuBootStarted(userDataDir) : { disableGpu: false };
	const disableGpu = Boolean(prePolicy.disableGpu || bootState.disableGpu);

	if (disableGpu) {
		if (typeof app.disableHardwareAcceleration === "function") {
			app.disableHardwareAcceleration();
		}
		app.commandLine.appendSwitch("disable-gpu");
		logger.warn("GPU crash-loop fallback activated (--disable-gpu)");
	} else {
		// Apply high-performance GPU switches only when crash-loop guard & low-spec mode are off
		const rawLowSpec =
			String(process.env.DENTE_LOW_SPEC ?? "").trim() ||
			String(process.env.DENTE_LOW_SPEC_MODE ?? "").trim();
		const isLowSpec = rawLowSpec === "1";
		if (!isLowSpec) {
			app.commandLine.appendSwitch("force_high_performance_gpu");
			app.commandLine.appendSwitch("enable-gpu-rasterization");
			app.commandLine.appendSwitch("enable-zero-copy");
			app.commandLine.appendSwitch("ignore-gpu-blocklist");
		}
	}
	app.commandLine.appendSwitch("disk-cache-size", "268435456");
	app.commandLine.appendSwitch("media-cache-size", "134217728");

	return { disableGpu, skipped: false };
}

function resolveAutoUpdater(explicitUpdater) {
	if (explicitUpdater !== undefined) return explicitUpdater;
	try {
		return require("electron-updater").autoUpdater;
	} catch (reqErr) {
		logger.debug("electron-updater not bundled in current environment", {
			error: reqErr instanceof Error ? reqErr.message : String(reqErr),
		});
		return null;
	}
}

function resolvePackageVersionSafe() {
	try {
		const pkg = require("../package.json");
		if (pkg && typeof pkg.version === "string" && pkg.version.trim().length > 0) {
			return pkg.version.trim();
		}
	} catch (err) {
		logger.debug("desktop package.json version unavailable", {
			error: err instanceof Error ? err.message : String(err),
		});
	}
	return "unknown";
}

function resolveUpdatePrefsPath(userDataDir) {
	if (!userDataDir || typeof userDataDir !== "string") return null;
	return path.join(path.resolve(userDataDir), UPDATE_PREFS_FILE_NAME);
}

function isValidStrictSemver(value) {
	if (typeof value !== "string") return false;
	if (value.length === 0 || value.length > MAX_UPDATE_VERSION_LENGTH) return false;
	if (FORBIDDEN_PROTO_KEYS.has(value)) return false;
	if (value.includes("..")) return false;
	return STRICT_SEMVER_RE.test(value);
}

function compareStrictSemver(a, b) {
	if (!isValidStrictSemver(a) || !isValidStrictSemver(b)) return null;
	const parse = (v) => {
		const [mainAndPre] = v.split("+");
		const dashIdx = mainAndPre.indexOf("-");
		const coreStr = dashIdx === -1 ? mainAndPre : mainAndPre.slice(0, dashIdx);
		const preStr = dashIdx === -1 ? null : mainAndPre.slice(dashIdx + 1);
		return {
			core: coreStr.split(".").map((n) => Number.parseInt(n, 10)),
			pre: preStr ? preStr.split(".") : null,
		};
	};
	const pa = parse(a);
	const pb = parse(b);
	for (let i = 0; i < 3; i += 1) {
		if (pa.core[i] !== pb.core[i]) return pa.core[i] > pb.core[i] ? 1 : -1;
	}
	if (!pa.pre && !pb.pre) return 0;
	if (!pa.pre) return 1;
	if (!pb.pre) return -1;
	const len = Math.max(pa.pre.length, pb.pre.length);
	for (let i = 0; i < len; i += 1) {
		const ia = pa.pre[i];
		const ib = pb.pre[i];
		if (ia === undefined) return -1;
		if (ib === undefined) return 1;
		if (ia === ib) continue;
		const na = /^\d+$/.test(ia);
		const nb = /^\d+$/.test(ib);
		if (na && nb) return Number.parseInt(ia, 10) > Number.parseInt(ib, 10) ? 1 : -1;
		if (na) return -1;
		if (nb) return 1;
		return ia > ib ? 1 : -1;
	}
	return 0;
}

function isStrictSemverUpgrade(candidateVersion, currentVersion) {
	const cmp = compareStrictSemver(candidateVersion, currentVersion);
	return cmp !== null && cmp > 0;
}

function normalizeSkipVersionOrThrow(version) {
	if (version === null) return null;
	if (!isValidStrictSemver(version)) {
		const err = new Error("Указана некорректная версия обновления.");
		err.code = "INVALID_UPDATE_VERSION";
		throw err;
	}
	return version;
}

function readUpdatePrefs(userDataDir) {
	const raw = readJsonSafely(resolveUpdatePrefsPath(userDataDir));
	if (!raw) {
		return { skipVersion: null, installOnQuit: false };
	}
	const hasSkip = Object.prototype.hasOwnProperty.call(raw, "skipVersion");
	const rawSkip = hasSkip ? raw.skipVersion : null;
	const skipVersion = isValidStrictSemver(rawSkip) ? rawSkip : null;
	if (rawSkip !== null && rawSkip !== undefined && skipVersion === null) {
		logger.warn("Ignoring invalid persisted skipVersion in update-prefs.json");
	}
	const hasInstallOnQuit = Object.prototype.hasOwnProperty.call(raw, "installOnQuit");
	const rawInstallOnQuit = hasInstallOnQuit ? raw.installOnQuit : false;
	return {
		skipVersion,
		installOnQuit: rawInstallOnQuit === true,
	};
}

function setSkipUpdateVersion(userDataDir, version) {
	const normalized = normalizeSkipVersionOrThrow(version);
	const prefsPath = resolveUpdatePrefsPath(userDataDir);
	const current = readUpdatePrefs(userDataDir);
	const next = { skipVersion: normalized, installOnQuit: current.installOnQuit };
	if (prefsPath) {
		writeJsonAtomically(prefsPath, next);
	}
	return next;
}

function setInstallUpdateOnQuit(userDataDir, enabled) {
	if (typeof enabled !== "boolean") {
		const err = new Error("Некорректное значение параметра установки при выходе.");
		err.code = "INVALID_INSTALL_ON_QUIT";
		throw err;
	}
	const prefsPath = resolveUpdatePrefsPath(userDataDir);
	const current = readUpdatePrefs(userDataDir);
	const next = { skipVersion: current.skipVersion, installOnQuit: enabled };
	if (prefsPath) {
		writeJsonAtomically(prefsPath, next);
	}
	return next;
}

/**
 * Translates raw Electron updater / TLS / Win32 UAC errors into calm clinical Russian.
 */
function formatUpdateErrorMessageRu(err) {
	const code = err && typeof err === "object" && "code" in err ? err.code : undefined;
	const errno = err && typeof err === "object" && "errno" in err ? err.errno : undefined;
	const rawMessage = err instanceof Error ? err.message : String(err ?? "");

	if (
		code === 1223 ||
		code === "1223" ||
		errno === 1223 ||
		code === "ERROR_CANCELLED" ||
		/\b1223\b|ERROR_CANCELLED|cancelled by the user|canceled by the user/i.test(rawMessage)
	) {
		return {
			errorCode: "UAC_CANCELLED",
			messageRu:
				"Windows не получил разрешение на установку обновления. Нажмите на мигающий значок щита на панели задач и повторите запуск.",
		};
	}

	if (
		/^(CERT_|ERR_TLS_|UNABLE_TO_VERIFY|DEPTH_ZERO_SELF_SIGNED|SELF_SIGNED_CERT)/i.test(String(code ?? "")) ||
		/CERT_HAS_EXPIRED|CERT_NOT_YET_VALID|ERR_TLS_|SSLCertVerificationError|UNABLE_TO_VERIFY_LEAF_SIGNATURE|DEPTH_ZERO_SELF_SIGNED_CERT|certificate has expired|certificate is not yet valid|unable to verify/i.test(
			rawMessage,
		)
	) {
		return {
			errorCode: "TLS_OR_CLOCK",
			messageRu:
				"Не удалось проверить защищённое соединение с сервером обновлений. Проверьте дату, время и часовой пояс на компьютере, затем повторите попытку.",
		};
	}

	if (
		/^(ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN)$/i.test(String(code ?? "")) ||
		/ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|fetch failed|network error/i.test(rawMessage)
	) {
		return {
			errorCode: "NETWORK",
			messageRu:
				"Нет связи с сервером обновлений. Проверьте интернет и повторите попытку позже.",
		};
	}

	return {
		errorCode: "UPDATE_ERROR",
		messageRu: "Не удалось проверить обновления. Повторите попытку позже.",
	};
}

async function checkForDesktopUpdates(app, options = {}) {
	const currentVersion =
		app && typeof app.getVersion === "function" && app.getVersion()
			? app.getVersion()
			: resolvePackageVersionSafe();
	const userDataDir =
		options.userDataDir ||
		(app && typeof app.getPath === "function" ? app.getPath("userData") : null);
	const prefs = readUpdatePrefs(userDataDir);
	try {
		const autoUpdater = resolveAutoUpdater(options.autoUpdater);
		if (autoUpdater) {
			autoUpdater.autoDownload = true;
			autoUpdater.autoInstallOnAppQuit = false;
			const updateCheck = await autoUpdater.checkForUpdates();
			const latestVersion = updateCheck?.updateInfo?.version || currentVersion;
			const hasUpdate = Boolean(
				updateCheck?.updateInfo &&
					(options.allowRollback === true
						? latestVersion !== currentVersion
						: isStrictSemverUpgrade(latestVersion, currentVersion)),
			);
			if (hasUpdate && prefs.skipVersion && latestVersion === prefs.skipVersion && !options.ignoreSkipped) {
				return {
					updateAvailable: false,
					skippedVersion: latestVersion,
					installOnQuit: prefs.installOnQuit,
					currentVersion,
					latestVersion,
					releaseNotes: "Эта версия обновления временно пропущена.",
				};
			}
			return {
				updateAvailable: hasUpdate,
				currentVersion,
				latestVersion,
				skipVersion: prefs.skipVersion,
				installOnQuit: prefs.installOnQuit,
				releaseNotes: updateCheck?.updateInfo?.releaseNotes || undefined,
			};
		}
		return {
			updateAvailable: false,
			currentVersion,
			latestVersion: currentVersion,
			skipVersion: prefs.skipVersion,
			installOnQuit: prefs.installOnQuit,
			releaseNotes: "Установлена актуальная версия DENTE Desktop.",
		};
	} catch (err) {
		const formatted = formatUpdateErrorMessageRu(err);
		logger.warn("Desktop update check failed", {
			errorCode: formatted.errorCode,
			error: err instanceof Error ? err.message : String(err),
		});
		return {
			updateAvailable: false,
			currentVersion,
			latestVersion: currentVersion,
			skipVersion: prefs.skipVersion,
			installOnQuit: prefs.installOnQuit,
			errorCode: formatted.errorCode,
			error: formatted.messageRu,
		};
	}
}

function isPathStrictlyInside(rootDir, targetPath) {
	const rel = path.relative(rootDir, targetPath);
	return rel !== "" && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/**
 * Throttled streaming directory copier for cold PGDATA snapshots/restores.
 * Caps disk throughput via `TokenBucketThrottleTransform` (<= 15 MB/s), checks free space
 * before copying and via `DiskSpaceSentinel` during copy, rejects symlinks and path escapes,
 * and fsyncs copied files so power loss never leaves silently torn snapshots.
 */
async function copyDirectoryThrottled(srcDir, dstDir, options = {}) {
	const resolvedSrc = path.resolve(srcDir);
	const resolvedDst = path.resolve(dstDir);
	if (resolvedSrc === resolvedDst || isPathStrictlyInside(resolvedSrc, resolvedDst)) {
		const err = new Error("Нельзя копировать каталог PGDATA сам в себя.");
		err.code = "PGDATA_COPY_SELF_CONTAINMENT";
		throw err;
	}
	const srcStat = await fsp.lstat(resolvedSrc);
	if (srcStat.isSymbolicLink() || !srcStat.isDirectory()) {
		const err = new Error("Каталог PGDATA не должен быть символической ссылкой или файлом.");
		err.code = "PGDATA_SYMLINK_FORBIDDEN";
		throw err;
	}

	const totalBytes = await computeDirectorySizeBytesBounded(resolvedSrc);
	if (options.skipDiskCheck !== true) {
		const diskTargetDir = path.dirname(resolvedDst);
		await fsp.mkdir(diskTargetDir, { recursive: true });
		const minFloorBytes =
			typeof options.minFloorBytes === "number" && Number.isFinite(options.minFloorBytes) && options.minFloorBytes >= 0
				? options.minFloorBytes
				: DEFAULT_MIN_DISK_FLOOR_BYTES;
		const requiredMultiplier =
			typeof options.requiredSpaceMultiplier === "number" && Number.isFinite(options.requiredSpaceMultiplier) && options.requiredSpaceMultiplier >= 1
				? options.requiredSpaceMultiplier
				: 1.25;
		const diskGuard = await checkDiskFreeSpaceGuard({
			targetDir: diskTargetDir,
			pgdataSizeBytes: totalBytes,
			minFloorBytes: Math.max(minFloorBytes, Math.ceil(totalBytes * requiredMultiplier)),
			statfsFn: typeof options.statfsFn === "function" ? options.statfsFn : null,
		});
		if (!diskGuard.ok) {
			const err = new Error(
				`Недостаточно свободного места для копирования базы данных (доступно ${Math.round(diskGuard.freeBytes / (1024 * 1024))} МБ).`,
			);
			err.code = "ENOSPC";
			throw err;
		}
	}

	const bytesPerSec = Math.max(
		64 * 1024,
		Math.min(DEFAULT_HDD_THROTTLE_BPS, Number(options.bytesPerSec) || DEFAULT_HDD_THROTTLE_BPS),
	);
	let carriedTokens = bytesPerSec;
	let carriedLastRefillMs = Date.now();
	const copyFileStreamFn =
		typeof options.copyFileStreamFn === "function" ? options.copyFileStreamFn : null;
	const onProgress = typeof options.onProgress === "function" ? options.onProgress : null;
	const diskSentinel = options.diskSentinel || null;
	const signal = options.signal || null;

	await fsp.mkdir(resolvedDst, { recursive: true, mode: 0o700 });
	let copiedBytes = 0;
	let filesCopied = 0;

	const stack = [{ src: resolvedSrc, dst: resolvedDst }];
	while (stack.length > 0) {
		if (signal?.aborted) {
			const abortErr = new Error("Копирование каталога базы данных прервано.");
			abortErr.code = "ABORT_ERR";
			throw abortErr;
		}
		const current = stack.pop();
		if (!current) continue;
		const entries = await fsp.readdir(current.src, { withFileTypes: true });
		for (const entry of entries) {
			const entrySrc = path.join(current.src, entry.name);
			const entryDst = path.join(current.dst, entry.name);
			if (!isPathStrictlyInside(resolvedSrc, entrySrc) || !isPathStrictlyInside(resolvedDst, entryDst)) {
				const err = new Error("Обнаружен выход пути за пределы каталога PGDATA.");
				err.code = "PGDATA_PATH_ESCAPE";
				throw err;
			}
			const st = await fsp.lstat(entrySrc);
			if (st.isSymbolicLink()) {
				const err = new Error(`Символическая ссылка внутри PGDATA отклонена: ${entry.name}`);
				err.code = "PGDATA_SYMLINK_FORBIDDEN";
				throw err;
			}
			if (st.isDirectory()) {
				await fsp.mkdir(entryDst, { recursive: true, mode: 0o700 });
				stack.push({ src: entrySrc, dst: entryDst });
				continue;
			}
			if (!st.isFile()) continue;

			if (diskSentinel && typeof diskSentinel.shouldPauseHeavyTasks === "function" && diskSentinel.shouldPauseHeavyTasks()) {
				const err = new Error("Копирование базы данных остановлено: критически мало места на диске.");
				err.code = "ENOSPC";
				throw err;
			}
			const fileThrottle = new TokenBucketThrottleTransform({ bytesPerSec });
			fileThrottle.tokens = carriedTokens;
			fileThrottle.lastRefillMs = carriedLastRefillMs;
			if (copyFileStreamFn) {
				try {
					await copyFileStreamFn(entrySrc, entryDst, { throttle: fileThrottle, sizeBytes: st.size, signal });
				} finally {
					carriedTokens = fileThrottle.tokens;
					carriedLastRefillMs = fileThrottle.lastRefillMs;
				}
			} else {
				const writeMode = (st.mode & 0o666) | 0o600;
				const readStream = fs.createReadStream(entrySrc, { highWaterMark: 64 * 1024 });
				const writeStream = fs.createWriteStream(entryDst, { mode: writeMode });
				try {
					if (signal) {
						await pipeline(readStream, fileThrottle, writeStream, { signal });
					} else {
						await pipeline(readStream, fileThrottle, writeStream);
					}
				} finally {
					carriedTokens = fileThrottle.tokens;
					carriedLastRefillMs = fileThrottle.lastRefillMs;
				}
				let fh = null;
				try {
					fh = await fsp.open(entryDst, "r+");
					await fh.sync();
				} finally {
					if (fh) {
						await fh.close();
					}
				}
			}
			copiedBytes += st.size;
			filesCopied += 1;
			if (onProgress) {
				onProgress({ copiedBytes, totalBytes, filesCopied, currentFile: entry.name });
			}
			if (diskSentinel && typeof diskSentinel.checkNow === "function" && filesCopied % 64 === 0) {
				const snap = await diskSentinel.checkNow();
				if (snap?.pauseHeavyTasks) {
					const err = new Error("Копирование базы данных остановлено: закончилось свободное место.");
					err.code = "ENOSPC";
					throw err;
				}
			}
		}
	}

	return {
		copiedBytes,
		totalBytes,
		filesCopied,
		bytesPerSec,
	};
}

async function createColdPgDataSnapshot(pgDataDir, userDataDir, targetVersion, options = {}) {
	if (!pgDataDir || !(await pathExistsAsync(path.join(pgDataDir, "PG_VERSION")))) {
		return null;
	}
	const safeVer = String(targetVersion || "next").replace(/[^a-zA-Z0-9._-]/g, "-");
	const stamp = new Date().toISOString().replace(/[:.]/g, "-");
	const baseDir = userDataDir
		? path.join(path.resolve(userDataDir), "backups", "pre-update")
		: path.dirname(path.resolve(pgDataDir));
	const snapshotDir = path.join(baseDir, `pgdata-before-v${safeVer}-${stamp}`);
	const tmpSnapshotDir = `${snapshotDir}.tmp`;
	await fs.promises.mkdir(path.dirname(snapshotDir), { recursive: true });
	try {
		await copyDirectoryThrottled(pgDataDir, tmpSnapshotDir, options);
		await fs.promises.rename(tmpSnapshotDir, snapshotDir);
		return snapshotDir;
	} catch (err) {
		try {
			await fs.promises.rm(tmpSnapshotDir, { recursive: true, force: true });
		} catch (cleanupErr) {
			logger.warn("Failed to remove incomplete cold PGDATA temp snapshot", {
				tmpSnapshotDir,
				error: cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr),
			});
		}
		try {
			await fs.promises.rm(snapshotDir, { recursive: true, force: true });
		} catch (cleanupErr) {
			logger.warn("Failed to remove incomplete cold PGDATA snapshot", {
				snapshotDir,
				error: cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr),
			});
		}
		throw err;
	}
}

function isValidPgDataCandidate(dirPath) {
	if (!dirPath) return false;
	try {
		return fs.existsSync(path.join(dirPath, "PG_VERSION"));
	} catch (err) {
		logger.debug("Failed to probe PG_VERSION in recovery candidate", {
			dirPath,
			error: err instanceof Error ? err.message : String(err),
		});
		return false;
	}
}

/**
 * Crash recovery for power loss between `rename(pgDataDir, brokenBackupDir)` and
 * `rename(stagingDir, pgDataDir)` (or after an interrupted rollback).
 * Restores the newest valid sibling snapshot/backup into `pgDataDir` ONLY when `pgDataDir`
 * is missing `PG_VERSION`, never overwriting an intact live cluster.
 */
async function recoverOrphanedPgDataRenameIfNeeded(pgDataDir) {
	if (!pgDataDir || typeof pgDataDir !== "string") {
		return { recovered: false, reason: "no_pgdata_dir" };
	}
	const resolvedPgData = path.resolve(pgDataDir);
	if (isValidPgDataCandidate(resolvedPgData)) {
		return { recovered: false, reason: "pgdata_intact" };
	}
	const parentDir = path.dirname(resolvedPgData);
	const baseName = path.basename(resolvedPgData);
	if (!fs.existsSync(parentDir)) {
		return { recovered: false, reason: "parent_missing" };
	}

	let entries = [];
	try {
		entries = await fs.promises.readdir(parentDir, { withFileTypes: true });
	} catch (err) {
		logger.warn("Unable to scan PGDATA parent dir for interrupted rename recovery", {
			parentDir,
			error: err instanceof Error ? err.message : String(err),
		});
		return { recovered: false, reason: "readdir_failed", error: err instanceof Error ? err.message : String(err) };
	}

	const baseLower = process.platform === "win32" ? baseName.toLowerCase() : baseName;
	const rollbackPrefix = `${baseLower}.rollback-`;
	const failedPrefix = `${baseLower}.failed-update-`;
	const candidates = [];
	for (const entry of entries) {
		if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
		const nameLower = process.platform === "win32" ? entry.name.toLowerCase() : entry.name;
		let kind = null;
		let stamp = "";
		if (nameLower.startsWith(rollbackPrefix)) {
			kind = "rollback_staging";
			stamp = entry.name.slice(rollbackPrefix.length);
		} else if (nameLower.startsWith(failedPrefix)) {
			kind = "failed_update_backup";
			stamp = entry.name.slice(failedPrefix.length);
		}
		if (!kind) continue;
		const fullPath = path.join(parentDir, entry.name);
		if (!isValidPgDataCandidate(fullPath)) continue;
		candidates.push({ fullPath, kind, stamp, name: entry.name });
	}

	if (candidates.length === 0) {
		return { recovered: false, reason: "no_recovery_candidate" };
	}

	// Prefer the newest complete rollback staging dir (pre-update clean snapshot), else newest failed-update backup.
	candidates.sort((a, b) => {
		const prioA = a.kind === "rollback_staging" ? 0 : 1;
		const prioB = b.kind === "rollback_staging" ? 0 : 1;
		if (prioA !== prioB) return prioA - prioB;
		return b.stamp.localeCompare(a.stamp);
	});
	const chosen = candidates[0];

	let displacedBrokenDir = null;
	try {
		if (await pathExistsAsync(resolvedPgData)) {
			const stamp = new Date().toISOString().replace(/[:.]/g, "-");
			displacedBrokenDir = `${resolvedPgData}.incomplete-${stamp}`;
			await fs.promises.rename(resolvedPgData, displacedBrokenDir);
		}
		await fs.promises.rename(chosen.fullPath, resolvedPgData);
		logger.warn("Recovered missing PGDATA after interrupted update rename", {
			pgDataDir: resolvedPgData,
			sourceDir: chosen.fullPath,
			sourceKind: chosen.kind,
			displacedBrokenDir,
		});
		return {
			recovered: true,
			pgDataDir: resolvedPgData,
			sourceDir: chosen.fullPath,
			sourceKind: chosen.kind,
			displacedBrokenDir,
		};
	} catch (err) {
		const errorMsg = err instanceof Error ? err.message : String(err);
		logger.error("Failed to recover orphaned PGDATA after interrupted rename", {
			pgDataDir: resolvedPgData,
			sourceDir: chosen.fullPath,
			error: errorMsg,
		});
		if (displacedBrokenDir && !(await pathExistsAsync(resolvedPgData)) && (await pathExistsAsync(displacedBrokenDir))) {
			try {
				await fs.promises.rename(displacedBrokenDir, resolvedPgData);
			} catch (revertErr) {
				logger.error("Failed to restore displaced incomplete PGDATA dir", {
					displacedBrokenDir,
					error: revertErr instanceof Error ? revertErr.message : String(revertErr),
				});
			}
		}
		return { recovered: false, reason: "rename_failed", sourceDir: chosen.fullPath, error: errorMsg };
	}
}

async function restoreColdPgDataSnapshot(pgDataSnapshotDir, pgDataDir, options = {}) {
	if (!pgDataSnapshotDir || !(await pathExistsAsync(path.join(pgDataSnapshotDir, "PG_VERSION")))) {
		return { restored: false, reason: "snapshot_missing" };
	}
	if (!pgDataDir) {
		return { restored: false, reason: "pgDataDir_missing" };
	}

	const resolvedSnapshotDir = path.resolve(pgDataSnapshotDir);
	const resolvedPgDataDir = path.resolve(pgDataDir);
	try {
		const snapStat = await fsp.lstat(resolvedSnapshotDir);
		if (snapStat.isSymbolicLink() || !snapStat.isDirectory()) {
			return { restored: false, reason: "snapshot_symlink_forbidden" };
		}
	} catch (err) {
		return {
			restored: false,
			reason: "snapshot_missing",
			error: err instanceof Error ? err.message : String(err),
		};
	}
	try {
		const pgStat = await fsp.lstat(resolvedPgDataDir);
		if (pgStat.isSymbolicLink() || !pgStat.isDirectory()) {
			return { restored: false, reason: "pgdata_symlink_forbidden" };
		}
	} catch (err) {
		if (!err || err.code !== "ENOENT") {
			return {
				restored: false,
				reason: "pgdata_stat_failed",
				error: err instanceof Error ? err.message : String(err),
			};
		}
	}

	const stamp = new Date().toISOString().replace(/[:.]/g, "-");
	const stagingDir = `${resolvedPgDataDir}.rollback-${stamp}`;
	let brokenBackupDir = null;
	let oldRenamed = false;
	try {
		await fs.promises.mkdir(path.dirname(resolvedPgDataDir), { recursive: true });
		// Stage snapshot into a sibling temp directory FIRST with HDD throttle so a mid-copy crash never corrupts live pgDataDir.
		await copyDirectoryThrottled(resolvedSnapshotDir, stagingDir, {
			minFloorBytes: 512 * 1024 * 1024,
			requiredSpaceMultiplier: 1.15,
			...options,
		});

		if (await pathExistsAsync(resolvedPgDataDir)) {
			brokenBackupDir = `${resolvedPgDataDir}.failed-update-${stamp}`;
			await fs.promises.rename(resolvedPgDataDir, brokenBackupDir);
			oldRenamed = true;
		}
		await fs.promises.rename(stagingDir, resolvedPgDataDir);
		return { restored: true, pgDataDir: resolvedPgDataDir, brokenBackupDir };
	} catch (err) {
		const errorMsg = err instanceof Error ? err.message : String(err);
		logger.error("Failed to restore cold PGDATA snapshot", {
			pgDataDir,
			pgDataSnapshotDir,
			stagingDir,
			brokenBackupDir,
			error: errorMsg,
		});
		if (oldRenamed && brokenBackupDir && (await pathExistsAsync(brokenBackupDir))) {
			try {
				if (!(await pathExistsAsync(pgDataDir))) {
					await fs.promises.rename(brokenBackupDir, pgDataDir);
				}
			} catch (revertErr) {
				logger.error("Failed to revert broken PGDATA backup rename after restore failure", {
					brokenBackupDir,
					pgDataDir,
					error: revertErr instanceof Error ? revertErr.message : String(revertErr),
				});
			}
		}
		if (await pathExistsAsync(stagingDir)) {
			try {
				await fs.promises.rm(stagingDir, { recursive: true, force: true });
			} catch (cleanupErr) {
				logger.warn("Failed to remove incomplete PGDATA rollback staging directory", {
					stagingDir,
					error: cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr),
				});
			}
		}
		return { restored: false, reason: "restore_copy_failed", error: errorMsg, brokenBackupDir };
	}
}

async function installDesktopUpdate(options = {}) {
	const userDataDir = options.userDataDir || null;
	const currentVersion = options.currentVersion || options.app?.getVersion?.() || "0.1.0";
	const targetVersion = options.targetVersion || "next";
	const pgDataDir = options.pgDataDir || (userDataDir ? path.join(userDataDir, "pgdata") : null);

	try {
		const safetyGateWarnings = [];
		let pgdataSizeBytes;
		if (typeof options.pgdataSizeBytes === "number" && Number.isFinite(options.pgdataSizeBytes) && options.pgdataSizeBytes >= 0) {
			pgdataSizeBytes = options.pgdataSizeBytes;
		} else if (pgDataDir && (await pathExistsAsync(pgDataDir))) {
			pgdataSizeBytes = await computeDirectorySizeBytesBounded(pgDataDir);
		} else {
			pgdataSizeBytes = 0;
		}

		let freeDiskBytes;
		if (typeof options.freeDiskBytes === "number" && Number.isFinite(options.freeDiskBytes) && options.freeDiskBytes >= 0) {
			freeDiskBytes = options.freeDiskBytes;
		} else {
			const diskTargetDir = userDataDir || (pgDataDir ? path.dirname(path.resolve(pgDataDir)) : null);
			if (!diskTargetDir) {
				return {
					success: false,
					stage: "safety_gate",
					errorCode: "DISK_SPACE_CHECK_FAILED",
					error: "Не удалось определить каталог для проверки свободного места перед обновлением.",
				};
			}
			try {
				const diskGuard = await checkDiskFreeSpaceGuard({
					targetDir: diskTargetDir,
					pgdataSizeBytes,
					statfsFn: typeof options.statfsFn === "function" ? options.statfsFn : null,
				});
				freeDiskBytes = diskGuard.freeBytes;
			} catch (diskErr) {
				logger.warn("Free disk space check failed before update; aborting fail-closed", {
					diskTargetDir,
					error: diskErr instanceof Error ? diskErr.message : String(diskErr),
				});
				return {
					success: false,
					stage: "safety_gate",
					errorCode: "DISK_SPACE_CHECK_FAILED",
					error: "Не удалось проверить свободное место на диске перед обновлением. Освободите место и повторите попытку.",
				};
			}
		}

		const hasExplicitSagas = typeof options.activeFiscalSagasCount === "number" && Number.isFinite(options.activeFiscalSagasCount);
		const hasExplicitPrints = typeof options.activeKktPrintsCount === "number" && Number.isFinite(options.activeKktPrintsCount);
		const hasExplicitLeases = typeof options.activeOfflineLeasesCount === "number" && Number.isFinite(options.activeOfflineLeasesCount);
		let activeFiscalSagasCount = hasExplicitSagas ? options.activeFiscalSagasCount : 0;
		let activeKktPrintsCount = hasExplicitPrints ? options.activeKktPrintsCount : 0;
		let activeOfflineLeasesCount = hasExplicitLeases ? options.activeOfflineLeasesCount : 0;

		if (!hasExplicitSagas || !hasExplicitPrints || !hasExplicitLeases) {
			if (options.apiBaseUrl) {
				const telemetry = await fetchActiveUpdateBlockers(options.apiBaseUrl, {
					authToken: options.authToken,
					fetchImpl: options.fetchImpl,
				});
				if (telemetry.available) {
					if (!hasExplicitSagas) activeFiscalSagasCount = telemetry.activeFiscalSagasCount;
					if (!hasExplicitPrints) activeKktPrintsCount = telemetry.activeKktPrintsCount;
					if (!hasExplicitLeases) activeOfflineLeasesCount = telemetry.activeOfflineLeasesCount;
				} else {
					safetyGateWarnings.push(`active_ops_telemetry_unavailable:${telemetry.reason}`);
					if (options.strictActiveOpsGate === true) {
						return {
							success: false,
							stage: "safety_gate",
							errorCode: "ACTIVE_OPS_TELEMETRY_UNAVAILABLE",
							error: "Не удалось проверить активные операции кассы перед обновлением. Повторите попытку позже.",
							safetyGateWarnings,
						};
					}
				}
			} else {
				safetyGateWarnings.push("active_ops_telemetry_not_configured");
				if (options.strictActiveOpsGate === true) {
					return {
						success: false,
						stage: "safety_gate",
						errorCode: "ACTIVE_OPS_TELEMETRY_UNAVAILABLE",
						error: "Не удалось проверить активные операции кассы перед обновлением. Повторите попытку позже.",
						safetyGateWarnings,
					};
				}
			}
		}

		const safetyGate = evaluateUpdateSafetyGate({
			freeDiskBytes,
			pgdataSizeBytes,
			activeFiscalSagasCount,
			activeKktPrintsCount,
			activeOfflineLeasesCount,
			targetVersion,
			quarantinedVersions: Array.isArray(options.quarantinedVersions) ? options.quarantinedVersions : [],
			bootStateCorrupted: options.bootStateCorrupted === true,
		});
		if (!safetyGate.allowed) {
			return {
				success: false,
				stage: "safety_gate",
				errorCode: safetyGate.code,
				error: safetyGate.reason,
				...(safetyGateWarnings.length > 0 ? { safetyGateWarnings } : {}),
			};
		}

		const backupFn =
			typeof options.runPreUpdateBackup === "function"
				? options.runPreUpdateBackup
				: createPreUpdateBackupSnapshot;

		const backupResult = await backupFn({
			userDataDir,
			apiBaseUrl: options.apiBaseUrl,
			authToken: options.authToken,
			encryptionKey: options.encryptionKey,
			pgPassword: options.pgPassword,
			pgHost: options.pgHost,
			pgPort: options.pgPort,
			pgUser: options.pgUser,
			pgDatabase: options.pgDatabase,
			pgDumpPath: options.pgDumpPath,
			targetVersion,
		});

		if (!backupResult?.success) {
			return {
				success: false,
				stage: "pre_update_backup",
				error:
					backupResult?.error ||
					"Обновление остановлено: не удалось создать обязательную резервную копию перед обновлением.",
			};
		}

		if (options.installOnQuit === true) {
			const prefs = setInstallUpdateOnQuit(userDataDir, true);
			return {
				success: true,
				installOnQuit: prefs.installOnQuit,
				backupFilePath: backupResult.filePath || null,
				...(safetyGateWarnings.length > 0 ? { safetyGateWarnings } : {}),
				message: "Резервная копия создана. Обновление установится при закрытии программы.",
			};
		}

		const stopFn =
			typeof options.stopManagedServices === "function"
				? options.stopManagedServices
				: stopManagedServices;
		await stopFn();

		let pgDataSnapshotDir = null;
		if (pgDataDir && (await pathExistsAsync(path.join(pgDataDir, "PG_VERSION")))) {
			pgDataSnapshotDir = await createColdPgDataSnapshot(pgDataDir, userDataDir, targetVersion, {
				bytesPerSec: options.throttleBytesPerSec,
				diskSentinel: options.diskSentinel,
				statfsFn: options.statfsFn,
			});
		}

		let flagPath = null;
		if (userDataDir) {
			flagPath = path.join(path.resolve(userDataDir), UPDATE_FLAG_FILE_NAME);
			writeJsonAtomically(flagPath, {
				fromVersion: currentVersion,
				targetVersion,
				startedAt: new Date().toISOString(),
				backupMode: backupResult.mode || "unknown",
				backupFilePath: backupResult.filePath || null,
				pgDataSnapshotDir,
				pgDataDir,
			});
		}

		const autoUpdater = resolveAutoUpdater(options.autoUpdater);
		if (autoUpdater?.quitAndInstall) {
			autoUpdater.quitAndInstall(false, true);
			return {
				success: true,
				quitAndInstallTriggered: true,
				flagPath,
				backupFilePath: backupResult.filePath || null,
				pgDataSnapshotDir,
				...(safetyGateWarnings.length > 0 ? { safetyGateWarnings } : {}),
				message: "Резервная копия создана, службы остановлены. Запуск установки обновления...",
			};
		}

		return {
			success: true,
			quitAndInstallTriggered: false,
			flagPath,
			backupFilePath: backupResult.filePath || null,
			pgDataSnapshotDir,
			...(safetyGateWarnings.length > 0 ? { safetyGateWarnings } : {}),
			message: "Пред-обновительный снимок создан. Обновление готово к установке при следующем перезапуске.",
		};
	} catch (err) {
		const formatted = formatUpdateErrorMessageRu(err);
		logger.error("Desktop update install preparation failed", {
			fromVersion: currentVersion,
			targetVersion,
			errorCode: formatted.errorCode,
			error: err instanceof Error ? err.message : String(err),
		});
		return {
			success: false,
			stage: "install_prepare",
			errorCode: formatted.errorCode,
			error: formatted.messageRu,
		};
	}
}

async function waitForHealthWithinTimeout(apiBaseUrl, timeoutMs, probeFn, pollIntervalMs = 500) {
	const deadline = Date.now() + Math.max(0, timeoutMs);
	let lastProbe = { reachable: false, error: "not_probed" };

	while (Date.now() <= deadline) {
		lastProbe = await probeFn(apiBaseUrl, 500);
		if (lastProbe.reachable) {
			return { healthy: true, probe: lastProbe };
		}
		if (Date.now() >= deadline) break;
		await delay(pollIntervalMs, undefined, { ref: false });
	}
	return { healthy: false, probe: lastProbe };
}

async function verifyPostUpdateHealthOrRecover(options = {}) {
	const userDataDir = options.userDataDir;
	if (!userDataDir) {
		return { status: "no_user_data_dir", recovered: false };
	}
	const resolvedUserData = path.resolve(userDataDir);
	const flagPath = path.join(resolvedUserData, UPDATE_FLAG_FILE_NAME);
	const flagData = readJsonSafely(flagPath);
	if (!flagData) {
		return { status: "no_pending_update", recovered: false };
	}

	const probeFn = typeof options.probeApiHealth === "function" ? options.probeApiHealth : probeApiHealth;
	const stopFn = typeof options.stopManagedServices === "function" ? options.stopManagedServices : stopManagedServices;
	const startFn =
		typeof options.startManagedBackend === "function"
			? options.startManagedBackend
			: () => ensureEmbeddedBackendStarted({ userDataDir: resolvedUserData });
	const timeoutMs = Number.isFinite(options.healthTimeoutMs)
		? Math.max(0, options.healthTimeoutMs)
		: POST_UPDATE_HEALTH_TIMEOUT_MS;
	const pollIntervalMs = Number.isFinite(options.pollIntervalMs) ? Math.max(10, options.pollIntervalMs) : 500;

	const healthCheck = await waitForHealthWithinTimeout(options.apiBaseUrl, timeoutMs, probeFn, pollIntervalMs);
	if (healthCheck.healthy) {
		try {
			if (fs.existsSync(flagPath)) fs.unlinkSync(flagPath);
		} catch (unlinkErr) {
			logger.warn("Failed to remove update-in-progress.flag after healthy boot", unlinkErr);
		}
		return {
			status: "verified_ok",
			recovered: false,
			fromVersion: flagData.fromVersion,
			targetVersion: flagData.targetVersion,
		};
	}

	logger.error("Post-update /api/health verification failed; initiating automatic snapshot recovery", {
		apiBaseUrl: options.apiBaseUrl,
		reason: healthCheck.probe?.error || `HTTP ${healthCheck.probe?.statusCode || "unreachable"}`,
	});

	await stopFn();

	let snapshotRestore = { restored: false, reason: "not_attempted" };
	let restoreError = null;
	try {
		if (typeof options.restoreSnapshot === "function") {
			snapshotRestore = await options.restoreSnapshot(flagData);
		} else if (!flagData.pgDataSnapshotDir) {
			snapshotRestore = {
				restored: false,
				reason: flagData.backupFilePath
					? "snapshot_missing_manual_backup_available"
					: "snapshot_missing",
				...(flagData.backupFilePath ? { backupFilePath: flagData.backupFilePath } : {}),
			};
		} else {
			const expectedSnapshotsRoot = path.join(resolvedUserData, "backups", "pre-update");
			const resolvedSnap = path.resolve(String(flagData.pgDataSnapshotDir));
			const resolvedTargetPg = flagData.pgDataDir ? path.resolve(String(flagData.pgDataDir)) : "";
			if (
				!isPathStrictlyInside(expectedSnapshotsRoot, resolvedSnap) ||
				!resolvedTargetPg ||
				!isPathStrictlyInside(resolvedUserData, resolvedTargetPg)
			) {
				snapshotRestore = {
					restored: false,
					reason: "untrusted_recovery_path",
					error: "Путь восстановления в update-in-progress.flag выходит за пределы каталога данных клиники.",
				};
			} else {
				snapshotRestore = await restoreColdPgDataSnapshot(resolvedSnap, resolvedTargetPg);
			}
		}
	} catch (err) {
		restoreError = err instanceof Error ? err.message : String(err);
		logger.error("Post-update snapshot restore threw unexpectedly", { error: restoreError });
		snapshotRestore = { restored: false, reason: "restore_exception", error: restoreError };
	}

	let restartResult = null;
	let restartError = null;
	let healthyAfterRollback = false;
	if (snapshotRestore?.restored) {
		try {
			restartResult = await startFn();
			const recheck = await waitForHealthWithinTimeout(
				options.apiBaseUrl,
				Math.min(timeoutMs, 15_000),
				probeFn,
				pollIntervalMs,
			);
			healthyAfterRollback = recheck.healthy;
		} catch (err) {
			restartError = err instanceof Error ? err.message : String(err);
			logger.error("Post-rollback backend restart failed", { error: restartError });
		}
	}

	const rollbackSucceeded = Boolean(snapshotRestore?.restored) && healthyAfterRollback;
	const reportPath = path.join(resolvedUserData, UPDATE_RECOVERY_REPORT_FILE_NAME);
	const report = {
		status: rollbackSucceeded ? "rolled_back" : "recovery_failed",
		recovered: Boolean(snapshotRestore?.restored),
		healthyAfterRollback,
		fromVersion: flagData.fromVersion,
		targetVersion: flagData.targetVersion,
		failureReason: healthCheck.probe?.error || `status=${healthCheck.probe?.statusCode || "timeout"}`,
		restoreError: restoreError || snapshotRestore?.error || null,
		restartError,
		backupFilePath: flagData.backupFilePath || null,
		pgDataSnapshotDir: flagData.pgDataSnapshotDir || null,
		brokenPgDataBackupDir: snapshotRestore?.brokenBackupDir || null,
		restartResult,
		recoveredAt: new Date().toISOString(),
	};
	writeJsonAtomically(reportPath, report);

	if (rollbackSucceeded) {
		try {
			if (fs.existsSync(flagPath)) fs.unlinkSync(flagPath);
		} catch (unlinkErr) {
			logger.warn("Failed to remove update-in-progress.flag after rollback", unlinkErr);
		}
	} else {
		writeJsonAtomically(flagPath, {
			...flagData,
			status: "recovery_failed",
			recoveryFailedAt: report.recoveredAt,
			failureReason: report.failureReason,
			restoreError: report.restoreError,
			restartError: report.restartError,
		});
		logger.error("Retained update-in-progress.flag in recovery_failed state after unsuccessful rollback", {
			flagPath,
			recovered: report.recovered,
			healthyAfterRollback,
		});
	}

	return report;
}

function getLastUpdateRecoveryReport(userDataDir) {
	if (!userDataDir) return null;
	return readJsonSafely(path.join(path.resolve(userDataDir), UPDATE_RECOVERY_REPORT_FILE_NAME));
}

function parseContentRangeHeader(headerValue) {
	if (typeof headerValue !== "string") return null;
	const match = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(headerValue.trim());
	if (!match) return null;
	const start = Number.parseInt(match[1], 10);
	const end = Number.parseInt(match[2], 10);
	const total = match[3] === "*" ? null : Number.parseInt(match[3], 10);
	if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start) return null;
	if (total !== null && (!Number.isSafeInteger(total) || total <= end)) return null;
	return { start, end, total };
}

function computeFileSha256Stream(filePath) {
	return new Promise((resolve, reject) => {
		const hash = crypto.createHash("sha256");
		let sizeBytes = 0;
		const stream = fs.createReadStream(filePath, { highWaterMark: 64 * 1024 });
		stream.on("data", (chunk) => {
			sizeBytes += chunk.length;
			hash.update(chunk);
		});
		stream.on("error", reject);
		stream.on("end", () => resolve({ sha256: hash.digest("hex"), sizeBytes }));
	});
}

function timingSafeHexEqual(aHex, bHex) {
	const a = Buffer.from(String(aHex || "").toLowerCase(), "utf8");
	const b = Buffer.from(String(bHex || "").toLowerCase(), "utf8");
	if (a.length !== b.length || a.length === 0) return false;
	return crypto.timingSafeEqual(a, b);
}

/**
 * Resolves a calm first-launch/post-update banner payload without blocking fast starts.
 */
function resolvePostUpdateSlowStartNotice({
	elapsedMs,
	isFirstLaunchOrPostUpdate = false,
	thresholdMs = SLOW_FIRST_LAUNCH_THRESHOLD_MS,
} = {}) {
	if (!isFirstLaunchOrPostUpdate) {
		return { showBanner: false, messageRu: null, thresholdMs };
	}
	if (!Number.isFinite(elapsedMs) || elapsedMs < thresholdMs) {
		return { showBanner: false, messageRu: null, thresholdMs };
	}
	return {
		showBanner: true,
		messageRu: SLOW_FIRST_LAUNCH_MESSAGE_RU,
		thresholdMs,
	};
}

/**
 * Downloads an update artifact with strict HTTPS check, HTTP Range resume (206 / 416 /
 * ETag + If-Range + Content-Range validation with safe reset to byte 0 on mismatch),
 * streaming SHA-256 verification, and optional Ed25519 signature verification before rename.
 */
async function downloadUpdateArtifactWithResume({
	url,
	destPath,
	expectedSha256,
	signatureBase64 = null,
	publicKeyPem = null,
	fetchImpl = globalThis.fetch,
	allowHttpForTest = false,
	maxDownloadBytes = DEFAULT_MAX_UPDATE_DOWNLOAD_BYTES,
	onProgress = null,
} = {}) {
	if (!Number.isSafeInteger(maxDownloadBytes) || maxDownloadBytes <= 0) {
		return { ok: false, code: "INVALID_MAX_DOWNLOAD_BYTES", error: "Указан некорректный лимит размера загрузки обновления." };
	}
	if (!url || typeof url !== "string") {
		return { ok: false, code: "INVALID_URL", error: "Не указан адрес файла обновления." };
	}
	let parsedUrl;
	try {
		parsedUrl = new URL(url);
	} catch {
		return { ok: false, code: "INVALID_URL", error: "Некорректный адрес файла обновления." };
	}
	if (parsedUrl.protocol !== "https:" && !(allowHttpForTest && parsedUrl.protocol === "http:")) {
		return { ok: false, code: "HTTPS_REQUIRED", error: "Обновление принимается только по защищённому соединению HTTPS." };
	}
	if (!destPath || typeof destPath !== "string") {
		return { ok: false, code: "INVALID_DEST", error: "Не указан путь сохранения файла обновления." };
	}
	if (typeof expectedSha256 !== "string" || !SHA256_HEX_RE.test(expectedSha256.trim())) {
		return { ok: false, code: "INVALID_EXPECTED_SHA256", error: "Отсутствует контрольная сумма SHA-256 обновления." };
	}
	if (typeof fetchImpl !== "function") {
		return { ok: false, code: "FETCH_UNAVAILABLE", error: "Сетевой клиент недоступен." };
	}

	const resolvedDest = path.resolve(destPath);
	const partPath = `${resolvedDest}.part`;
	const metaPath = `${partPath}.meta.json`;
	await fsp.mkdir(path.dirname(resolvedDest), { recursive: true });

	const assertNotSymlinkIfExists = async (candidatePath) => {
		try {
			const st = await fsp.lstat(candidatePath);
			if (st.isSymbolicLink()) {
				return { ok: false, code: "SYMLINK_FORBIDDEN", error: "Символическая ссылка в пути загрузки обновления запрещена." };
			}
			return { ok: true, stat: st };
		} catch (err) {
			if (err && err.code === "ENOENT") {
				return { ok: true, stat: null };
			}
			return {
				ok: false,
				code: "STAT_FAILED",
				error: err instanceof Error ? err.message : "Не удалось проверить файл загрузки обновления.",
			};
		}
	};

	const destCheck = await assertNotSymlinkIfExists(resolvedDest);
	if (!destCheck.ok) return destCheck;
	const partCheck = await assertNotSymlinkIfExists(partPath);
	if (!partCheck.ok) return partCheck;
	const metaCheck = await assertNotSymlinkIfExists(metaPath);
	if (!metaCheck.ok) return metaCheck;

	const readMeta = () => {
		const raw = readJsonSafely(metaPath);
		if (!raw || typeof raw.etag !== "string" || !raw.etag.trim()) return null;
		return { etag: raw.etag.trim(), url: typeof raw.url === "string" ? raw.url : null };
	};
	const resetPartial = async () => {
		await fsp.rm(partPath, { force: true });
		await fsp.rm(metaPath, { force: true });
	};

	let existingBytes = 0;
	let savedMeta = readMeta();
	if (partCheck.stat) {
		if (!partCheck.stat.isFile()) {
			return { ok: false, code: "SYMLINK_FORBIDDEN", error: "Временный файл загрузки должен быть обычным файлом." };
		}
		if (partCheck.stat.size > 0) {
			if (savedMeta && savedMeta.url && savedMeta.url !== url) {
				await resetPartial();
				savedMeta = null;
			} else {
				existingBytes = partCheck.stat.size;
			}
		}
	}

	let resumedFromBytes = 0;
	let resetOccurred = false;
	let attempt = 0;
	let finalResponse = null;

	while (attempt < 2) {
		attempt += 1;
		const headers = {};
		if (existingBytes > 0) {
			headers.Range = `bytes=${existingBytes}-`;
			if (savedMeta?.etag) {
				headers["If-Range"] = savedMeta.etag;
			}
		}

		const response = await fetchImpl(url, { method: "GET", headers, redirect: "error" });
		const responseEtag = response.headers?.get?.("etag")?.trim() || null;

		if (response.status === 416 && existingBytes > 0 && attempt === 1) {
			logger.warn("Update Range resume returned 416; resetting partial download to byte 0", { existingBytes });
			await resetPartial();
			existingBytes = 0;
			savedMeta = null;
			resetOccurred = true;
			continue;
		}

		if (response.status === 206 && existingBytes > 0) {
			const contentRange = parseContentRangeHeader(response.headers?.get?.("content-range"));
			const missingEtag = !savedMeta?.etag || !responseEtag;
			const etagChanged = missingEtag || savedMeta.etag !== responseEtag;
			if (!contentRange || contentRange.start !== existingBytes || etagChanged) {
				logger.warn("Update Range resume mismatch (ETag/Content-Range); restarting from byte 0", {
					existingBytes,
					contentRange,
					etagChanged,
				});
				if (response.body && typeof response.body.cancel === "function") {
					await response.body.cancel().catch((cancelErr) => {
						logger.debug("Body cancel after Range mismatch failed", cancelErr);
					});
				}
				await resetPartial();
				existingBytes = 0;
				savedMeta = null;
				resetOccurred = true;
				continue;
			}
			resumedFromBytes = existingBytes;
			finalResponse = { response, isAppend: true, responseEtag, totalBytes: contentRange.total };
			break;
		}

		if (response.status === 200) {
			if (existingBytes > 0) {
				await resetPartial();
				existingBytes = 0;
				resetOccurred = true;
			}
			const rawLen = Number.parseInt(response.headers?.get?.("content-length") || "", 10);
			finalResponse = {
				response,
				isAppend: false,
				responseEtag,
				totalBytes: Number.isFinite(rawLen) && rawLen > 0 ? rawLen : null,
			};
			break;
		}

		return {
			ok: false,
			code: `HTTP_${response.status}`,
			error: `Сервер обновлений вернул неожиданный ответ (${response.status}).`,
		};
	}

	if (!finalResponse || !finalResponse.response.body) {
		return { ok: false, code: "EMPTY_RESPONSE", error: "Не удалось получить файл обновления." };
	}

	if (finalResponse.totalBytes !== null && finalResponse.totalBytes > maxDownloadBytes) {
		if (finalResponse.response.body && typeof finalResponse.response.body.cancel === "function") {
			await finalResponse.response.body.cancel().catch((cancelErr) => {
				logger.debug("Body cancel after oversized update failed", cancelErr);
			});
		}
		await resetPartial();
		return {
			ok: false,
			code: "ARTIFACT_TOO_LARGE",
			error: "Размер файла обновления превышает допустимый лимит.",
		};
	}

	if (finalResponse.responseEtag) {
		writeJsonAtomically(metaPath, { etag: finalResponse.responseEtag, url, updatedAt: new Date().toISOString() });
	}

	const preWritePartCheck = await assertNotSymlinkIfExists(partPath);
	if (!preWritePartCheck.ok) return preWritePartCheck;
	if (!finalResponse.isAppend && preWritePartCheck.stat) {
		await fsp.rm(partPath, { force: true });
	}
	const noFollowFlag = typeof fs.constants.O_NOFOLLOW === "number" ? fs.constants.O_NOFOLLOW : 0;
	const writeStream = fs.createWriteStream(
		partPath,
		finalResponse.isAppend
			? { flags: fs.constants.O_WRONLY | fs.constants.O_APPEND | noFollowFlag, mode: 0o600 }
			: { flags: "wx", mode: 0o600 },
	);
	const nodeReadable =
		typeof finalResponse.response.body.getReader === "function"
			? Readable.fromWeb(finalResponse.response.body)
			: finalResponse.response.body;

	let writtenBytes = resumedFromBytes;
	try {
		await new Promise((resolve, reject) => {
			let settled = false;
			const fail = (err) => {
				if (settled) return;
				settled = true;
				nodeReadable.destroy();
				writeStream.destroy();
				reject(err);
			};
			nodeReadable.on("error", fail);
			writeStream.on("error", fail);
			nodeReadable.on("data", (chunk) => {
				const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
				writtenBytes += buf.byteLength;
				if (writtenBytes > maxDownloadBytes) {
					const overflowErr = new Error("Размер файла обновления превышает допустимый лимит.");
					overflowErr.code = "ARTIFACT_TOO_LARGE";
					fail(overflowErr);
					return;
				}
				if (typeof onProgress === "function") {
					onProgress({ downloadedBytes: writtenBytes, totalBytes: finalResponse.totalBytes });
				}
				if (!writeStream.write(buf)) {
					nodeReadable.pause();
					writeStream.once("drain", () => nodeReadable.resume());
				}
			});
			nodeReadable.on("end", () => {
				if (settled) return;
				writeStream.end(() => {
					if (!settled) {
						settled = true;
						resolve();
					}
				});
			});
		});
	} catch (err) {
		const errCode = err && typeof err === "object" && "code" in err ? String(err.code) : "";
		if (errCode === "ARTIFACT_TOO_LARGE") {
			await resetPartial();
			return {
				ok: false,
				code: "ARTIFACT_TOO_LARGE",
				error: "Размер файла обновления превышает допустимый лимит.",
			};
		}
		return {
			ok: false,
			code: "STREAM_ERROR",
			error: err instanceof Error ? err.message : "Обрыв при загрузке обновления.",
		};
	}

	const actual = await computeFileSha256Stream(partPath);
	if (!timingSafeHexEqual(expectedSha256.trim(), actual.sha256)) {
		await resetPartial();
		return {
			ok: false,
			code: "SHA256_MISMATCH",
			error: "Контрольная сумма файла обновления не совпала. Файл отклонён.",
			expectedSha256: expectedSha256.trim().toLowerCase(),
			actualSha256: actual.sha256,
		};
	}

	if (!signatureBase64 || !publicKeyPem) {
		await resetPartial();
		return {
			ok: false,
			code: "SIGNATURE_REQUIRED",
			error: "Отсутствует цифровая подпись файла обновления.",
		};
	}
	try {
		const pubKey = crypto.createPublicKey(publicKeyPem);
		const sigBuf = Buffer.from(String(signatureBase64).trim(), "base64");
		const payloadBuf = Buffer.from(actual.sha256.toLowerCase(), "utf8");
		const validSig = sigBuf.length === 64 && crypto.verify(null, payloadBuf, pubKey, sigBuf);
		if (!validSig) {
			await resetPartial();
			return {
				ok: false,
				code: "INVALID_SIGNATURE",
				error: "Цифровая подпись обновления недействительна. Файл отклонён.",
			};
		}
	} catch (sigErr) {
		await resetPartial();
		return {
			ok: false,
			code: "SIGNATURE_ERROR",
			error: sigErr instanceof Error ? sigErr.message : "Ошибка проверки подписи обновления.",
		};
	}

	await fsp.rename(partPath, resolvedDest);
	await fsp.rm(metaPath, { force: true });
	return {
		ok: true,
		destPath: resolvedDest,
		sizeBytes: actual.sizeBytes,
		sha256: actual.sha256,
		resumedFromBytes,
		resetOccurred,
	};
}

function toggleFullScreen(mainWindow, flag) {
	if (!mainWindow) {
		const target = flag !== undefined ? Boolean(flag) : false;
		return { isFullScreen: target, isKiosk: false };
	}
	const target = flag !== undefined ? Boolean(flag) : !mainWindow.isFullScreen();
	mainWindow.setFullScreen(target);
	return { isFullScreen: mainWindow.isFullScreen(), isKiosk: mainWindow.isKiosk?.() || false };
}

function toggleKioskMode(mainWindow, flag) {
	if (!mainWindow) {
		const target = flag !== undefined ? Boolean(flag) : false;
		return { isFullScreen: target, isKiosk: target };
	}
	const target = flag !== undefined ? Boolean(flag) : !(mainWindow.isKiosk?.() || false);
	if (mainWindow.setKiosk) mainWindow.setKiosk(target);
	else mainWindow.setFullScreen(target);
	return { isFullScreen: mainWindow.isFullScreen?.() || false, isKiosk: mainWindow.isKiosk?.() || false };
}

function getWindowState(mainWindow) {
	if (!mainWindow) return { isFullScreen: false, isKiosk: false, isMaximized: false };
	return {
		isFullScreen: mainWindow.isFullScreen(),
		isKiosk: mainWindow.isKiosk?.() || false,
		isMaximized: mainWindow.isMaximized?.() || false,
	};
}

function bindWindowHotkeys(mainWindow, onToggleFullScreen) {
	mainWindow.webContents.on("before-input-event", (event, input) => {
		if (input.type !== "keyDown") return;
		const key = input.key.toLowerCase();
		if (input.key === "F5" || ((input.control || input.meta) && key === "r")) {
			event.preventDefault();
			if (!mainWindow.isDestroyed()) mainWindow.webContents.send("dente:desktop-soft-refresh");
		} else if (input.key === "F11") {
			event.preventDefault();
			onToggleFullScreen();
		} else if ((input.control || input.meta) && key === "p") {
			event.preventDefault();
			if (!mainWindow.isDestroyed()) mainWindow.webContents.send("dente:desktop-print-request");
		} else if ((input.control || input.meta) && (key === "s" || key === "ы")) {
			event.preventDefault();
			if (!mainWindow.isDestroyed()) mainWindow.webContents.send("dente:desktop-save-request");
		} else if ((input.control || input.meta) && (key === "k" || key === "л")) {
			event.preventDefault();
			if (!mainWindow.isDestroyed()) mainWindow.webContents.send("dente:desktop-search-request");
		} else if (input.key === "Escape") {
			if (!mainWindow.isDestroyed()) mainWindow.webContents.send("dente:desktop-escape-request");
		}
	});
}

module.exports = {
	GPU_STATE_FILE_NAME,
	UPDATE_FLAG_FILE_NAME,
	UPDATE_RECOVERY_REPORT_FILE_NAME,
	UPDATE_PREFS_FILE_NAME,
	MAX_UPDATE_VERSION_LENGTH,
	POST_UPDATE_HEALTH_TIMEOUT_MS,
	DEFAULT_MAX_UPDATE_DOWNLOAD_BYTES,
	SLOW_FIRST_LAUNCH_THRESHOLD_MS,
	SLOW_FIRST_LAUNCH_MESSAGE_RU,
	computeDirectorySizeBytesBounded,
	fetchActiveUpdateBlockers,
	evaluateGpuCrashPolicy,
	markGpuBootStarted,
	recordGpuCrashEvent,
	markGpuBootHealthy,
	applyGpuCommandLineSwitches,
	isValidStrictSemver,
	compareStrictSemver,
	isStrictSemverUpgrade,
	readUpdatePrefs,
	setSkipUpdateVersion,
	setInstallUpdateOnQuit,
	formatUpdateErrorMessageRu,
	checkForDesktopUpdates,
	copyDirectoryThrottled,
	createColdPgDataSnapshot,
	restoreColdPgDataSnapshot,
	recoverOrphanedPgDataRenameIfNeeded,
	installDesktopUpdate,
	verifyPostUpdateHealthOrRecover,
	getLastUpdateRecoveryReport,
	parseContentRangeHeader,
	resolvePostUpdateSlowStartNotice,
	downloadUpdateArtifactWithResume,
	toggleFullScreen,
	toggleKioskMode,
	getWindowState,
	bindWindowHotkeys,
};
