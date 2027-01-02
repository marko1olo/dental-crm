/**
 * directoryWatcher.ts — Layer 2: Кроссплатформенное определение путей томографов,
 * рекурсивный поиск исследований и мониторинг горячих папок (fs.watch) с debouncing.
 */

import { existsSync, lstatSync, realpathSync, statSync, readdirSync, watch, type FSWatcher } from "node:fs";
import { lstat, open, readdir, realpath } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { BoundedStringSet, BoundedTtlMap } from "../../../lib/boundedTtlMap.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import { computeFileSha256Stream, DEBOUNCE_FILE_STABILIZE_MS, JUNK_VIEWER_PATH_REGEX } from "./types.js";
import { isSupportedDicomArchiveExt } from "./archiveInspector.js";

const logger = createApiLogger("dicomDirectoryWatcher");
const MAX_HOT_FILE_STABILITY_RETRIES = 40;
const DEFAULT_HOT_STABILITY_INTERVAL_MS = 400;
const DEFAULT_HOT_REQUIRED_STABLE_PASSES = 2;
const DEFAULT_MAX_WATCH_DEPTH = 6;
const DEFAULT_MAX_FALLBACK_WATCH_DIRS = 256;
const WATCH_DEDUPE_LIMIT = 10_000;
const DEFAULT_MAX_HANDLER_FAILURE_ATTEMPTS = 3;
const DEFAULT_HANDLER_FAILURE_BACKOFF_MS = 1000;
const HANDLER_FAILURE_CACHE_TTL_MS = 30 * 60_000;

function isSkippedWatchSubdirName(dirName: string): boolean {
	const dirLower = dirName.toLowerCase();
	return (
		dirLower === "node_modules" ||
		dirLower === ".git" ||
		dirLower === "dist" ||
		dirLower === "build" ||
		dirLower === "temp" ||
		dirLower === "tmp" ||
		JUNK_VIEWER_PATH_REGEX.test(dirName)
	);
}

function hasSkippedWatchSubdirSegment(relPath: string): boolean {
	const parts = relPath.split(/[\\/]+/).filter(Boolean);
	for (let i = 0; i < parts.length - 1; i += 1) {
		const seg = parts[i];
		if (seg && isSkippedWatchSubdirName(seg)) {
			return true;
		}
	}
	return false;
}

export async function isPathInsideRootWithoutSymlinks(rootDir: string, targetPath: string): Promise<boolean> {
	const resolvedRoot = path.resolve(rootDir);
	const resolvedTarget = path.resolve(targetPath);
	const rel = path.relative(resolvedRoot, resolvedTarget);
	if (!rel || rel === "." || rel.startsWith("..") || path.isAbsolute(rel)) {
		return false;
	}
	const segments = rel.split(/[\\/]+/).filter(Boolean);
	let current = resolvedRoot;
	for (const seg of segments) {
		current = path.join(current, seg);
		const st = await lstat(current);
		if (st.isSymbolicLink()) return false;
	}
	const [realRoot, realTarget] = await Promise.all([realpath(resolvedRoot), realpath(resolvedTarget)]);
	const realRel = path.relative(realRoot, realTarget);
	return Boolean(realRel && realRel !== "." && !realRel.startsWith("..") && !path.isAbsolute(realRel));
}

const HOT_BLOCKED_EXECUTABLE_NAMES = new Set(["autorun.inf", "desktop.ini", "thumbs.db"]);
const HOT_BENIGN_OS_METADATA_NAMES = new Set(["desktop.ini", "thumbs.db"]);
const HOT_BLOCKED_EXECUTABLE_EXTS = new Set([
	".exe", ".dll", ".sys", ".drv", ".bat", ".cmd", ".ps1", ".psm1",
	".vbs", ".vbe", ".js", ".jse", ".wsf", ".wsh", ".msi", ".msp",
	".scr", ".com", ".cpl", ".hta", ".lnk",
]);

function isBenignOsMetadataFile(fileName: string): boolean {
	const normalized = fileName.trim().replace(/[. ]+$/, "").toLowerCase();
	return HOT_BENIGN_OS_METADATA_NAMES.has(normalized);
}

function isHotBlockedExecutable(fileName: string): boolean {
	// Strip NTFS trailing spaces/dots so "evil.exe " or "evil.bat." cannot bypass extension filter
	const normalized = fileName.trim().replace(/[. ]+$/, "").toLowerCase();
	if (HOT_BLOCKED_EXECUTABLE_NAMES.has(normalized)) return true;
	return HOT_BLOCKED_EXECUTABLE_EXTS.has(path.extname(normalized));
}

export function validateHotFolderCandidatePath(
	rootDir: string,
	candidatePath: string,
): { ok: true; resolvedPath: string } | { ok: false; code: "PATH_TRAVERSAL_REJECTED" | "EXECUTABLE_BLOCKED" } {
	if (!candidatePath || candidatePath.includes("\0")) {
		return { ok: false, code: "PATH_TRAVERSAL_REJECTED" };
	}
	const resolvedRoot = path.resolve(rootDir);
	const resolvedCandidate = path.resolve(resolvedRoot, candidatePath);
	const rel = path.relative(resolvedRoot, resolvedCandidate);
	if (!rel || rel === "." || rel.startsWith("..") || path.isAbsolute(rel)) {
		return { ok: false, code: "PATH_TRAVERSAL_REJECTED" };
	}
	if (isHotBlockedExecutable(path.basename(resolvedCandidate))) {
		return { ok: false, code: "EXECUTABLE_BLOCKED" };
	}
	return { ok: true, resolvedPath: resolvedCandidate };
}

/**
 * Получение путей сканирования на macOS (системные папки, OsiriX, Horos, внешние тома /Volumes)
 */
export function getMacWatchPaths(homedir?: string): string[] {
	const rawHome = homedir || os.homedir();
	const home = rawHome.replace(/\\/g, "/");
	const paths: string[] = [
		path.posix.join(home, "Downloads"),
		path.posix.join(home, "Desktop"),
		path.posix.join(home, "Documents"),
		path.posix.join(home, "Documents", "OsiriX Data"),
		path.posix.join(home, "Library", "Application Support", "OsiriX"),
		path.posix.join(home, "Library", "Application Support", "Horos"),
		"/Library/Application Support/OsiriX",
		"/Library/Application Support/Horos",
	];

	// Внешние тома macOS: /Volumes/*/DICOM и /Volumes/*/CT_Export
	const volumesRoot = "/Volumes";
	try {
		if (existsSync(volumesRoot) && statSync(volumesRoot).isDirectory()) {
			const entries = readdirSync(volumesRoot, { withFileTypes: true });
			for (const entry of entries) {
				if (entry.isDirectory()) {
					paths.push(path.posix.join(volumesRoot, entry.name, "DICOM"));
					paths.push(path.posix.join(volumesRoot, entry.name, "CT_Export"));
				}
			}
		}
	} catch (err: unknown) {
		logger.debug({ err: safeLogError(err), volumesRoot }, "macOS /Volumes scan skipped");
	}

	return paths;
}

/**
 * Получение путей сканирования на Windows
 */
export function getWindowsWatchPaths(homedir?: string): string[] {
	const home = homedir || os.homedir();
	return [
		path.join(home, "Downloads"),
		path.join(home, "Desktop"),
		path.join(home, "Documents"),
		"C:\\EzDent-i\\Data",
		"C:\\EzDent-i\\Export",
		"C:\\Ez3D-i\\Export",
		"C:\\Romexis\\Studies",
		"C:\\Romexis\\Export",
		"C:\\Planmeca",
		"C:\\Sidexis\\Export",
		"C:\\KaVo\\Export",
		"C:\\CT_Export",
		"D:\\DICOM",
		"D:\\CT_Export",
		"D:\\Export",
	];
}

/**
 * Получение стандартных путей сканирования на рабочих станциях клиники (с поддержкой macOS, Windows и Linux)
 */
export function getDefaultWatchPaths(platformOverride?: string, homedirOverride?: string): string[] {
	const envPaths = process.env.DENTAL_DICOM_CRAWLER_PATHS
		? process.env.DENTAL_DICOM_CRAWLER_PATHS.split(/[;|]/).map((p) => p.trim()).filter(Boolean)
		: [];

	const currentPlatform = platformOverride ?? os.platform();
	const home = homedirOverride ?? os.homedir();

	let candidates: string[] = [];
	if (currentPlatform === "darwin") {
		candidates = [...envPaths, ...getMacWatchPaths(home)];
	} else if (currentPlatform === "win32") {
		candidates = [...envPaths, ...getWindowsWatchPaths(home)];
	} else {
		// Linux & others
		candidates = [
			...envPaths,
			path.join(home, "Downloads"),
			path.join(home, "Desktop"),
			path.join(home, "Documents"),
			path.join(home, ".local", "share", "dentedental", "dicom"),
		];
	}

	const existing = candidates.filter((p) => {
		try {
			return existsSync(p) && statSync(p).isDirectory();
		} catch (err: unknown) {
			logger.debug({ err: safeLogError(err), path: p }, "Watch path stat skipped");
			return false;
		}
	});

	return Array.from(new Set(existing.map((p) => path.resolve(p))));
}

/**
 * Получение горячих папок для real-time fs.watch (с поддержкой macOS и Windows)
 */
export function getDefaultHotFolders(platformOverride?: string, homedirOverride?: string): string[] {
	const currentPlatform = platformOverride ?? os.platform();
	const home = homedirOverride ?? os.homedir();

	let candidates: string[] = [];
	if (currentPlatform === "darwin") {
		candidates = [
			path.join(home, "Downloads"),
			path.join(home, "Desktop"),
			path.join(home, "Documents", "OsiriX Data"),
		];
		const volumesRoot = "/Volumes";
		try {
			if (existsSync(volumesRoot) && statSync(volumesRoot).isDirectory()) {
				const entries = readdirSync(volumesRoot, { withFileTypes: true });
				for (const entry of entries) {
					if (entry.isDirectory()) {
						candidates.push(path.join(volumesRoot, entry.name, "DICOM"));
						candidates.push(path.join(volumesRoot, entry.name, "CT_Export"));
					}
				}
			}
		} catch (err: unknown) {
			logger.debug({ err: safeLogError(err), volumesRoot }, "macOS /Volumes hot-folder scan skipped");
		}
	} else if (currentPlatform === "win32") {
		candidates = [
			path.join(home, "Downloads"),
			path.join(home, "Desktop"),
			"C:\\EzDent-i\\Export",
			"C:\\Romexis\\Export",
			"D:\\CT_Export",
		];
	} else {
		candidates = [
			path.join(home, "Downloads"),
			path.join(home, "Desktop"),
		];
	}

	return candidates.filter((p) => {
		try {
			return existsSync(p) && statSync(p).isDirectory();
		} catch (err: unknown) {
			logger.debug({ err: safeLogError(err), path: p }, "Hot-folder path stat skipped");
			return false;
		}
	});
}

/**
 * Рекурсивный поиск архивов .zip/.7z/.rar и папок в директории
 */
export async function findArchivesAndFolders(
	currentPath: string,
	maxDepth: number,
	currentDepth = 0,
): Promise<{ archives: string[]; folders: string[] }> {
	if (currentDepth > maxDepth) return { archives: [], folders: [] };

	const archives: string[] = [];
	const folders: string[] = [];

	let entries;
	try {
		entries = await readdir(currentPath, { withFileTypes: true });
	} catch (err: unknown) {
		logger.debug({ err: safeLogError(err), currentPath }, "DICOM directory readdir skipped");
		return { archives, folders };
	}

	let hasDicomInCurrent = false;

	for (const entry of entries) {
		if (entry.isSymbolicLink()) continue;
		if (entry.isFile()) {
			const ext = path.extname(entry.name).toLowerCase();
			if (isSupportedDicomArchiveExt(entry.name)) {
				archives.push(path.join(currentPath, entry.name));
			} else if (
				ext === ".dcm" ||
				ext === ".dicom" ||
				ext === ".ima" ||
				/^DICOMDIR$/i.test(entry.name) ||
				/^(?:CT|IMG|SERIES|SLICE)[0-9_.-]/i.test(entry.name)
			) {
				hasDicomInCurrent = true;
			}
		} else if (entry.isDirectory()) {
			// Пропускаем служебные каталоги и сторонние просмотрщики
			const dirLower = entry.name.toLowerCase();
			if (
				dirLower === "node_modules" ||
				dirLower === ".git" ||
				dirLower === "dist" ||
				dirLower === "build" ||
				dirLower === "temp" ||
				dirLower === "tmp" ||
				JUNK_VIEWER_PATH_REGEX.test(entry.name)
			) {
				continue;
			}
			const sub = path.join(currentPath, entry.name);
			const subRes = await findArchivesAndFolders(sub, maxDepth, currentDepth + 1);
			archives.push(...subRes.archives);
			folders.push(...subRes.folders);
			await new Promise((r) => setImmediate(r));
		}
	}

	if (hasDicomInCurrent) {
		folders.push(currentPath);
	}

	return { archives, folders };
}

export type HotFileHandler = (targetPath: string) => Promise<void>;
export type HotFileOpenFn = (
	filePath: string,
	flags: string,
) => Promise<{ close: () => Promise<void> }>;

const RETRYABLE_LOCK_ERROR_CODES = new Set(["EBUSY", "EACCES", "EPERM", "ETXTBSY"]);
const MAX_LOCK_BACKOFF_MS = 2000;

function getErrCode(err: unknown): string {
	return err && typeof err === "object" && "code" in err ? String(Reflect.get(err, "code")) : "";
}

export interface HotFolderWatchOptions {
	readonly stabilityIntervalMs?: number | undefined;
	readonly requiredStablePasses?: number | undefined;
	readonly maxStabilityRetries?: number | undefined;
	readonly deduplicateBySha256?: boolean | undefined;
	readonly forceNonRecursiveFallback?: boolean | undefined;
	readonly maxWatchDepth?: number | undefined;
	readonly maxFallbackWatchDirs?: number | undefined;
	readonly maxHandlerFailureAttempts?: number | undefined;
	readonly handlerFailureBackoffMs?: number | undefined;
	readonly openFileFn?: HotFileOpenFn | undefined;
}

/**
 * Контроллер для наблюдения за каталогами (fs.watch с поддержкой подпапок) с защитой
 * от множественных событий, Zip-Slip/symlink-петель/executable атак,
 * 2-проходной стабилизацией (400ms × 2 + fs.open) и SHA-256 дедупликацией.
 */
export class HotFolderWatchController {
	private watchers: FSWatcher[] = [];
	private closed = false;
	private watcherGeneration = 0;
	private fallbackSetupPromises: Promise<void>[] = [];
	private readonly stabilityIntervalMs: number;
	private readonly requiredStablePasses: number;
	private readonly maxStabilityRetries: number;
	private readonly deduplicateBySha256: boolean;
	private readonly forceNonRecursiveFallback: boolean;
	private readonly maxWatchDepth: number;
	private readonly maxFallbackWatchDirs: number;
	private readonly maxHandlerFailureAttempts: number;
	private readonly handlerFailureBackoffMs: number;
	private readonly openFileFn: HotFileOpenFn;
	private readonly handledContentHashes = new BoundedStringSet(WATCH_DEDUPE_LIMIT);
	private readonly inFlightContentHashes = new BoundedStringSet(WATCH_DEDUPE_LIMIT);
	private readonly failedContentRetries = new BoundedTtlMap<
		string,
		{ attempts: number; nextRetryAt: number }
	>({
		maxEntries: WATCH_DEDUPE_LIMIT,
		ttlMs: HANDLER_FAILURE_CACHE_TTL_MS,
	});
	private readonly watchedSubdirPaths = new BoundedStringSet(WATCH_DEDUPE_LIMIT);
	private readonly visitedRealDirs = new BoundedStringSet(WATCH_DEDUPE_LIMIT);
	private pendingFileChecks = new BoundedTtlMap<string, NodeJS.Timeout>({
		maxEntries: 2000,
		ttlMs: 10 * 60_000,
		onEvict: (_path, timer) => {
			clearTimeout(timer);
		},
	});

	constructor(options?: HotFolderWatchOptions) {
		this.stabilityIntervalMs = Math.max(
			10,
			options?.stabilityIntervalMs ?? DEFAULT_HOT_STABILITY_INTERVAL_MS,
		);
		this.requiredStablePasses = Math.max(
			1,
			options?.requiredStablePasses ?? DEFAULT_HOT_REQUIRED_STABLE_PASSES,
		);
		this.maxStabilityRetries = Math.max(
			1,
			options?.maxStabilityRetries ?? MAX_HOT_FILE_STABILITY_RETRIES,
		);
		this.deduplicateBySha256 = options?.deduplicateBySha256 !== false;
		this.forceNonRecursiveFallback = options?.forceNonRecursiveFallback === true;
		this.maxWatchDepth = Math.max(0, options?.maxWatchDepth ?? DEFAULT_MAX_WATCH_DEPTH);
		this.maxFallbackWatchDirs = Math.max(1, options?.maxFallbackWatchDirs ?? DEFAULT_MAX_FALLBACK_WATCH_DIRS);
		this.maxHandlerFailureAttempts = Math.max(
			1,
			options?.maxHandlerFailureAttempts ?? DEFAULT_MAX_HANDLER_FAILURE_ATTEMPTS,
		);
		this.handlerFailureBackoffMs = Math.max(
			0,
			options?.handlerFailureBackoffMs ?? DEFAULT_HANDLER_FAILURE_BACKOFF_MS,
		);
		this.openFileFn = options?.openFileFn ?? ((filePath, flags) => open(filePath, flags));
	}

	public setupWatchers(
		folders: string[],
		onFileEvent: HotFileHandler,
		onError?: (errMessage: string) => void,
	): void {
		this.closeWatchers();
		this.closed = false;
		const setupStartedAtMs = Date.now();
		this.fallbackSetupPromises = [];

		for (const hotDir of folders) {
			if (!existsSync(hotDir)) continue;
			try {
				const dirStat = lstatSync(hotDir);
				if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) continue;
				const resolvedHotDir = path.resolve(hotDir);
				const realRoot = realpathSync(resolvedHotDir);
				if (!this.forceNonRecursiveFallback) {
					try {
						const watcher = watch(resolvedHotDir, { recursive: true }, (_eventType, filename) => {
							if (!filename || this.closed) return;
							const relName = filename.toString();
							if (hasSkippedWatchSubdirSegment(relName)) return;
							this.scheduleFileDebounce(resolvedHotDir, relName, onFileEvent);
						});
						watcher.on("error", (err) => {
							const msg = `Ошибка fs.watch для ${resolvedHotDir}: ${String(err)}`;
							logger.warn({ err: safeLogError(err), resolvedHotDir }, "DICOM hot-folder watcher error");
							onError?.(msg);
						});
						this.visitedRealDirs.add(realRoot);
						this.watchedSubdirPaths.add(resolvedHotDir);
						this.watchers.push(watcher);
						continue;
					} catch (recursiveErr) {
						logger.info(
							{ err: safeLogError(recursiveErr), resolvedHotDir },
							"Recursive fs.watch unavailable; falling back to bounded non-recursive subtree watchers",
						);
					}
				}
				this.fallbackSetupPromises.push(
					this.attachNonRecursiveSubtreeWatchers(
						resolvedHotDir,
						resolvedHotDir,
						0,
						this.watcherGeneration,
						setupStartedAtMs,
						onFileEvent,
						onError,
					),
				);
			} catch (err) {
				if (onError) {
					onError(`Не удалось подключить fs.watch к ${hotDir}: ${String(err)}`);
				}
			}
		}
	}

	public async waitForWatchersReady(): Promise<void> {
		await Promise.allSettled(this.fallbackSetupPromises);
	}

	private async attachNonRecursiveSubtreeWatchers(
		rootDir: string,
		currentDir: string,
		currentDepth: number,
		generation: number,
		setupStartedAtMs: number,
		onFileEvent: HotFileHandler,
		onError?: (errMessage: string) => void,
	): Promise<void> {
		if (this.closed || generation !== this.watcherGeneration || currentDepth > this.maxWatchDepth) return;
		if (this.watchers.length >= this.maxFallbackWatchDirs) {
			logger.warn(
				{ rootDir, currentDir, maxFallbackWatchDirs: this.maxFallbackWatchDirs },
				"DICOM fallback watcher directory limit reached",
			);
			return;
		}
		if (this.watchedSubdirPaths.has(currentDir)) return;

		let realDir: string;
		try {
			const st = await lstat(currentDir);
			if (st.isSymbolicLink() || !st.isDirectory()) return;
			realDir = await realpath(currentDir);
		} catch (err: unknown) {
			logger.debug({ err: safeLogError(err), currentDir }, "DICOM fallback watcher lstat/realpath skipped");
			return;
		}
		if (this.closed || generation !== this.watcherGeneration) return;
		if (this.visitedRealDirs.has(realDir)) return;
		if (this.watchers.length >= this.maxFallbackWatchDirs || this.watchedSubdirPaths.has(currentDir)) return;
		this.visitedRealDirs.add(realDir);
		this.watchedSubdirPaths.add(currentDir);

		try {
			const watcher = watch(currentDir, { recursive: false }, (_eventType, filename) => {
				if (!filename || this.closed || generation !== this.watcherGeneration) return;
				const candidateAbs = path.resolve(currentDir, filename.toString());
				const relFromRoot = path.relative(rootDir, candidateAbs);
				if (!relFromRoot || relFromRoot === "." || hasSkippedWatchSubdirSegment(relFromRoot)) return;
				const check = validateHotFolderCandidatePath(rootDir, relFromRoot);
				if (!check.ok) {
					logger.warn(
						{ rootDir, candidateNameOrPath: relFromRoot, code: check.code },
						"Blocked unsafe watch event in DICOM hot folder",
					);
					return;
				}
				void (async () => {
					try {
						const entryStat = await lstat(check.resolvedPath);
						if (this.closed || generation !== this.watcherGeneration) return;
						if (!entryStat.isSymbolicLink() && entryStat.isDirectory()) {
							const childName = path.basename(check.resolvedPath);
							if (!isSkippedWatchSubdirName(childName)) {
								await this.attachNonRecursiveSubtreeWatchers(
									rootDir,
									check.resolvedPath,
									currentDepth + 1,
									generation,
									setupStartedAtMs,
									onFileEvent,
									onError,
								);
							}
							return;
						}
					} catch (statErr: unknown) {
						if (getErrCode(statErr) !== "ENOENT") {
							logger.debug({ err: safeLogError(statErr), resolvedPath: check.resolvedPath }, "Fallback watcher entry stat skipped");
						}
					}
					if (!this.closed && generation === this.watcherGeneration) {
						this.scheduleFileDebounce(rootDir, relFromRoot, onFileEvent);
					}
				})();
			});
			watcher.on("error", (err) => {
				const msg = `Ошибка fs.watch для ${currentDir}: ${String(err)}`;
				logger.warn({ err: safeLogError(err), currentDir }, "DICOM fallback hot-folder watcher error");
				onError?.(msg);
			});
			this.watchers.push(watcher);
		} catch (err) {
			if (onError) {
				onError(`Не удалось подключить fs.watch к ${currentDir}: ${String(err)}`);
			}
			return;
		}

		let entries;
		try {
			entries = await readdir(currentDir, { withFileTypes: true });
		} catch (err: unknown) {
			logger.debug({ err: safeLogError(err), currentDir }, "DICOM fallback watcher readdir skipped");
			return;
		}
		for (const entry of entries) {
			if (this.closed || generation !== this.watcherGeneration) break;
			if (entry.isSymbolicLink()) continue;
			const entryPath = path.join(currentDir, entry.name);
			if (entry.isFile()) {
				// Catch files created during the async fs.promises attach window (0 missed startup events)
				try {
					const st = await lstat(entryPath);
					if (
						!this.closed &&
						generation === this.watcherGeneration &&
						!st.isSymbolicLink() &&
						st.isFile() &&
						st.mtimeMs >= setupStartedAtMs
					) {
						const relFromRoot = path.relative(rootDir, entryPath);
						if (relFromRoot && !hasSkippedWatchSubdirSegment(relFromRoot)) {
							this.scheduleFileDebounce(rootDir, relFromRoot, onFileEvent);
						}
					}
				} catch (fileStatErr: unknown) {
					if (getErrCode(fileStatErr) !== "ENOENT") {
						logger.debug({ err: safeLogError(fileStatErr), entryPath }, "Fallback startup file probe skipped");
					}
				}
				continue;
			}
			if (this.watchers.length >= this.maxFallbackWatchDirs) continue;
			if (!entry.isDirectory()) continue;
			if (isSkippedWatchSubdirName(entry.name)) continue;
			await this.attachNonRecursiveSubtreeWatchers(
				rootDir,
				entryPath,
				currentDepth + 1,
				generation,
				setupStartedAtMs,
				onFileEvent,
				onError,
			);
		}
	}

	public closeWatchers(): void {
		this.closed = true;
		this.watcherGeneration += 1;
		this.fallbackSetupPromises = [];
		for (const timer of this.pendingFileChecks.values()) {
			clearTimeout(timer);
		}
		this.pendingFileChecks.clear();

		for (const w of this.watchers) {
			try {
				w.close();
			} catch (err: unknown) {
				logger.debug({ err: safeLogError(err) }, "fs.watch handle close cleanup error");
			}
		}
		this.watchers = [];
		this.watchedSubdirPaths.clear();
		this.visitedRealDirs.clear();
	}

	public scheduleCandidate(
		rootDir: string,
		candidateNameOrPath: string,
		handler: HotFileHandler,
	): { accepted: boolean; reason?: "CLOSED" | "PATH_TRAVERSAL_REJECTED" | "EXECUTABLE_BLOCKED" | "OS_METADATA_IGNORED" } {
		if (this.closed) return { accepted: false, reason: "CLOSED" };
		if (isBenignOsMetadataFile(path.basename(candidateNameOrPath))) {
			logger.debug(
				{ rootDir, candidateNameOrPath },
				"Ignored benign OS metadata file in DICOM hot folder",
			);
			return { accepted: false, reason: "OS_METADATA_IGNORED" };
		}
		const check = validateHotFolderCandidatePath(rootDir, candidateNameOrPath);
		if (!check.ok) {
			logger.warn(
				{ rootDir, candidateNameOrPath, code: check.code },
				"Rejected unsafe hot-folder watch candidate",
			);
			return { accepted: false, reason: check.code };
		}
		this.scheduleFileDebounce(rootDir, check.resolvedPath, handler);
		return { accepted: true };
	}

	private scheduleFileDebounce(
		rootDir: string,
		candidateNameOrPath: string,
		handler: HotFileHandler,
	): void {
		if (this.closed) return;
		if (isBenignOsMetadataFile(path.basename(candidateNameOrPath))) {
			return;
		}
		const check = validateHotFolderCandidatePath(rootDir, candidateNameOrPath);
		if (!check.ok) {
			logger.warn(
				{ rootDir, candidateNameOrPath, code: check.code },
				"Blocked unsafe watch event in DICOM hot folder",
			);
			return;
		}
		const targetPath = check.resolvedPath;
		const existingTimer = this.pendingFileChecks.get(targetPath);
		if (existingTimer) {
			clearTimeout(existingTimer);
			this.pendingFileChecks.delete(targetPath);
		}

		const timer = setTimeout(() => {
			void this.checkFileStabilityAndHandle(rootDir, targetPath, -1, -1, 0, 0, handler);
		}, this.stabilityIntervalMs);
		timer.unref?.();
		this.pendingFileChecks.set(targetPath, timer);
	}

	private async checkFileStabilityAndHandle(
		rootDir: string,
		targetPath: string,
		lastSize: number,
		lastMtimeMs: number,
		stablePasses: number,
		retryCount: number,
		handler: HotFileHandler,
	): Promise<void> {
		this.pendingFileChecks.delete(targetPath);
		if (this.closed) return;

		try {
			let st: Awaited<ReturnType<typeof lstat>>;
			try {
				st = await lstat(targetPath);
			} catch (statErr: unknown) {
				if (getErrCode(statErr) === "ENOENT") return;
				throw statErr;
			}
			if (this.closed) return;
			if (st.isSymbolicLink()) {
				logger.warn({ targetPath }, "Rejected symlink in DICOM hot folder");
				return;
			}
			if (!st.isFile()) return;
			if (!(await isPathInsideRootWithoutSymlinks(rootDir, targetPath))) {
				logger.warn({ rootDir, targetPath }, "Rejected file escaping DICOM hot folder via symlinked parent");
				return;
			}

			if (st.size === 0) {
				if (retryCount < 10) {
					const timer = setTimeout(() => {
						void this.checkFileStabilityAndHandle(
							rootDir,
							targetPath,
							-1,
							-1,
							0,
							retryCount + 1,
							handler,
						);
					}, this.stabilityIntervalMs);
					timer.unref?.();
					this.pendingFileChecks.set(targetPath, timer);
				}
				return;
			}

			const matchesPrevious = st.size === lastSize && st.mtimeMs === lastMtimeMs;
			const nextStablePasses = matchesPrevious ? stablePasses + 1 : 0;

			if (nextStablePasses < this.requiredStablePasses) {
				if (retryCount >= this.maxStabilityRetries) {
					logger.warn(
						{ targetPath, retryCount, size: st.size },
						"DICOM hot-folder stability retry limit reached",
					);
					return;
				}
				const timer = setTimeout(() => {
					void this.checkFileStabilityAndHandle(
						rootDir,
						targetPath,
						st.size,
						st.mtimeMs,
						nextStablePasses,
						retryCount + 1,
						handler,
					);
				}, this.stabilityIntervalMs);
				timer.unref?.();
				this.pendingFileChecks.set(targetPath, timer);
				return;
			}

			// Verify file is not exclusively locked by scanner writer or antivirus (e.g. MsMpEng)
			try {
				const fh = await this.openFileFn(targetPath, "r");
				try {
					// Access verified; close immediately before streaming hash/handler
				} finally {
					await fh.close();
				}
			} catch (lockErr: unknown) {
				const code = getErrCode(lockErr);
				if (RETRYABLE_LOCK_ERROR_CODES.has(code)) {
					if (retryCount >= this.maxStabilityRetries) {
						logger.warn(
							{ targetPath, code, retryCount },
							"DICOM hot-folder lock retry limit reached; file stayed locked by writer/antivirus",
						);
						return;
					}
					const backoffMs = Math.min(
						MAX_LOCK_BACKOFF_MS,
						this.stabilityIntervalMs * 2 ** Math.min(retryCount, 4),
					);
					logger.debug(
						{ targetPath, code, retryCount, backoffMs },
						"DICOM hot-folder file temporarily locked; scheduling retry with backoff",
					);
					const timer = setTimeout(() => {
						void this.checkFileStabilityAndHandle(
							rootDir,
							targetPath,
							st.size,
							st.mtimeMs,
							0,
							retryCount + 1,
							handler,
						);
					}, backoffMs);
					timer.unref?.();
					this.pendingFileChecks.set(targetPath, timer);
					return;
				}
				throw lockErr;
			}
			if (this.closed) return;

			let computedSha256: string | null = null;
			if (this.deduplicateBySha256) {
				computedSha256 = await computeFileSha256Stream(targetPath);
				if (
					this.handledContentHashes.has(computedSha256) ||
					this.inFlightContentHashes.has(computedSha256)
				) {
					logger.debug(
						{ targetPath, sha256: computedSha256 },
						"Skipped duplicate hot-folder file by SHA-256",
					);
					return;
				}
				const retryState = this.failedContentRetries.get(computedSha256);
				if (retryState) {
					if (retryState.attempts >= this.maxHandlerFailureAttempts) {
						logger.warn(
							{ targetPath, sha256: computedSha256, attempts: retryState.attempts },
							"Skipped hot-folder file after reaching max handler failure attempts",
						);
						return;
					}
					if (Date.now() < retryState.nextRetryAt) {
						logger.debug(
							{ targetPath, sha256: computedSha256, nextRetryAt: retryState.nextRetryAt },
							"Skipped hot-folder file during failure backoff window",
						);
						return;
					}
				}
				this.inFlightContentHashes.add(computedSha256);
			}

			// Размер и mtimeMs стабильны по 2 проходам, файл открывается — передаём в обработчик.
			// SHA-256 фиксируется строго ПОСЛЕ успешного handler(), а сбои ограничены retry+backoff.
			try {
				await handler(targetPath);
				if (computedSha256) {
					this.failedContentRetries.delete(computedSha256);
					this.handledContentHashes.add(computedSha256);
				}
			} catch (handlerErr: unknown) {
				if (computedSha256) {
					const prevAttempts = this.failedContentRetries.get(computedSha256)?.attempts ?? 0;
					const attempts = prevAttempts + 1;
					const backoffDelay =
						attempts >= this.maxHandlerFailureAttempts
							? HANDLER_FAILURE_CACHE_TTL_MS
							: this.handlerFailureBackoffMs * 2 ** Math.max(0, attempts - 1);
					this.failedContentRetries.set(computedSha256, {
						attempts,
						nextRetryAt: Date.now() + backoffDelay,
					});
					logger.warn(
						{
							err: safeLogError(handlerErr),
							targetPath,
							sha256: computedSha256,
							attempts,
							maxAttempts: this.maxHandlerFailureAttempts,
							backoffDelayMs: backoffDelay,
						},
						"Hot-folder handler failed; SHA-256 was not cached permanently so bounded retry can succeed",
					);
				} else {
					logger.warn(
						{ err: safeLogError(handlerErr), targetPath },
						"Hot-folder handler failed",
					);
				}
			} finally {
				if (computedSha256) {
					this.inFlightContentHashes.delete(computedSha256);
				}
			}
		} catch (err: unknown) {
			logger.debug({ err: safeLogError(err), targetPath }, "Transient hot-file stability probe error");
		}
	}
}
