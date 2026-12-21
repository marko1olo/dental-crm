/**
 * crawlerDaemon.ts — Layer 4: Координатор фонового демона мониторинга DICOM (DicomCrawlerDaemon).
 * Интегрирует наблюдателей директорий, инспектор архивов и конвейер импорта КТ.
 */

import { existsSync, watch, type FSWatcher } from "node:fs";
import { mkdir, stat } from "node:fs/promises";
import path from "node:path";
import { EventEmitter } from "node:events";
import type { FileHandle } from "node:fs/promises";
import { dicomStoragePackagingService } from "../DicomStoragePackagingService.js";
import { BoundedTtlMap } from "../../../lib/boundedTtlMap.js";
import {
	DEBOUNCE_FILE_STABILIZE_MS,
	type DicomCrawlerDiscoveredStudy,
	type DicomArchiveInspectionResult,
	type DicomCrawlerDaemonConfig,
	type DicomCrawlerDaemonStatus,
	type DicomCrawlerScanReport,
	type ZipCentralEntry,
	type StudyUnpackMetadata,
	type CrawlerPipelineContext,
} from "./types.js";
import {
	inspectZipForDicom as inspectZip,
	readZipEntryPrefix as readPrefix,
	unpackZipArchive as unpackZip,
} from "./archiveInspector.js";
import {
	getMacWatchPaths as getMacPaths,
	getWindowsWatchPaths as getWinPaths,
	getDefaultWatchPaths as getDefaultPaths,
	getDefaultHotFolders as getDefaultHot,
	findArchivesAndFolders as findFolders,
} from "./directoryWatcher.js";
import {
	processArchiveCandidate as processArchive,
	processFolderCandidate as processFolder,
} from "./ingestPipeline.js";
import { dicomIngestLogger } from "../ingest/dicomIngestLogger.js";

const MAX_CRAWLER_ERRORS = 200;
const MAX_STUDY_REGISTRY_ENTRIES = 5000;
const MAX_FILE_STABILITY_RETRIES = 40;

export class DicomCrawlerDaemon extends EventEmitter {
	private config: DicomCrawlerDaemonConfig;
	private intervalTimer: NodeJS.Timeout | null = null;
	private fileWatchers: FSWatcher[] = [];
	private pendingFileChecks = new BoundedTtlMap<string, NodeJS.Timeout>({
		maxEntries: 2000,
		ttlMs: 10 * 60_000,
		onEvict: (_path, timer) => {
			clearTimeout(timer);
		},
	});
	private isScanning = false;
	private lastScanAt: Date | null = null;
	private lastScanDurationMs = 0;
	private errors: string[] = [];

	// Ограниченный реестр обнаруженных исследований: StudyInstanceUID -> Study
	private registeredStudies = new BoundedTtlMap<string, DicomCrawlerDiscoveredStudy>({
		maxEntries: MAX_STUDY_REGISTRY_ENTRIES,
	});

	// Ограниченный индекс отпечатков: Fingerprint -> StudyInstanceUID
	private fingerprintIndex = new BoundedTtlMap<string, string>({
		maxEntries: MAX_STUDY_REGISTRY_ENTRIES,
	});

	// Статистика
	private totalArchivesFound = 0;
	private totalArchivesUnpacked = 0;
	private duplicatesAvoided = 0;
	private totalJunkFilesSkipped = 0;
	private totalJunkBytesFiltered = 0;

	constructor(configOverrides?: Partial<DicomCrawlerDaemonConfig>) {
		super();
		const defaultCache = dicomStoragePackagingService.getSystemStorageDir();
		this.config = {
			enabled: configOverrides?.enabled ?? true,
			watchPaths: configOverrides?.watchPaths ?? this.getDefaultWatchPaths(),
			pollIntervalMinutes: configOverrides?.pollIntervalMinutes ?? 15,
			autoUnpack: configOverrides?.autoUnpack ?? true,
			cacheDir: configOverrides?.cacheDir ?? defaultCache,
			hotFolders: configOverrides?.hotFolders ?? this.getDefaultHotFolders(),
			defaultOrganizationId: configOverrides?.defaultOrganizationId ?? null,
		};
	}

	public getMacWatchPaths(homedir?: string): string[] {
		return getMacPaths(homedir);
	}

	public getWindowsWatchPaths(homedir?: string): string[] {
		return getWinPaths(homedir);
	}

	public getDefaultWatchPaths(platformOverride?: string, homedirOverride?: string): string[] {
		return getDefaultPaths(platformOverride, homedirOverride);
	}

	public getDefaultHotFolders(platformOverride?: string, homedirOverride?: string): string[] {
		return getDefaultHot(platformOverride, homedirOverride);
	}

	public start(organizationId?: string): void {
		if (organizationId) {
			this.config.defaultOrganizationId = organizationId;
		}
		if (this.intervalTimer) return;
		this.config.enabled = true;

		try {
			if (!existsSync(this.config.cacheDir)) {
				void mkdir(this.config.cacheDir, { recursive: true }).catch((err: unknown) => {
					dicomIngestLogger.warn("Не удалось асинхронно создать cacheDir для DICOM", err, {
						cacheDir: this.config.cacheDir,
					});
				});
			}
		} catch (err) {
			dicomIngestLogger.warn("Не удалось проверить/создать cacheDir при запуске демона", err, {
				cacheDir: this.config.cacheDir,
			});
		}

		void this.scanNow().catch((err: unknown) => {
			dicomIngestLogger.warn("Сбой стартового сканирования DICOM", err);
		});

		const intervalMs = Math.max(60000, this.config.pollIntervalMinutes * 60 * 1000);
		const timer = setInterval(() => {
			void this.scanNow().catch((err: unknown) => {
				dicomIngestLogger.warn("Сбой периодического сканирования DICOM", err);
			});
		}, intervalMs);
		timer.unref();
		this.intervalTimer = timer;

		this.setupHotFolderWatchers();
		this.emit("started");
	}

	public stop(): void {
		if (this.intervalTimer) {
			clearInterval(this.intervalTimer);
			this.intervalTimer = null;
		}
		for (const watcher of this.fileWatchers) {
			try {
				watcher.close();
			} catch (err) {
				dicomIngestLogger.warn("Ошибка закрытия fileWatcher при остановке демона", err);
			}
		}
		this.fileWatchers = [];
		for (const timer of this.pendingFileChecks.values()) {
			clearTimeout(timer);
		}
		this.pendingFileChecks.clear();
		this.config.enabled = false;
		this.emit("stopped");
	}

	public isRunning(): boolean {
		return this.intervalTimer !== null;
	}

	public updateConfig(newConfig: Partial<DicomCrawlerDaemonConfig>): DicomCrawlerDaemonStatus {
		if (newConfig.watchPaths !== undefined) {
			this.config.watchPaths = Array.from(new Set(newConfig.watchPaths.map((p) => path.resolve(p))));
		}
		if (newConfig.hotFolders !== undefined) {
			this.config.hotFolders = Array.from(new Set(newConfig.hotFolders.map((p) => path.resolve(p))));
			this.setupHotFolderWatchers();
		}
		if (newConfig.autoUnpack !== undefined) {
			this.config.autoUnpack = newConfig.autoUnpack;
		}
		if (newConfig.defaultOrganizationId !== undefined) {
			this.config.defaultOrganizationId = newConfig.defaultOrganizationId;
		}
		if (newConfig.pollIntervalMinutes !== undefined) {
			this.config.pollIntervalMinutes = Math.max(1, newConfig.pollIntervalMinutes);
			if (this.isRunning()) {
				const activeOrgId = this.config.defaultOrganizationId ?? undefined;
				this.stop();
				this.start(activeOrgId);
			}
		}
		if (newConfig.enabled !== undefined) {
			if (newConfig.enabled && !this.isRunning()) {
				this.start(this.config.defaultOrganizationId ?? undefined);
			}
			if (!newConfig.enabled && this.isRunning()) this.stop();
		}
		return this.getStatus();
	}

	public getStatus(): DicomCrawlerDaemonStatus {
		return {
			isRunning: this.isRunning(),
			isScanning: this.isScanning,
			enabled: this.config.enabled,
			autoUnpack: this.config.autoUnpack,
			defaultOrganizationId: this.config.defaultOrganizationId ?? null,
			lastScanAt: this.lastScanAt ? this.lastScanAt.toISOString() : null,
			lastScanDurationMs: this.lastScanDurationMs,
			totalStudiesFound: this.registeredStudies.size,
			totalArchivesFound: this.totalArchivesFound,
			totalArchivesUnpacked: this.totalArchivesUnpacked,
			duplicatesAvoided: this.duplicatesAvoided,
			totalJunkFilesSkipped: this.totalJunkFilesSkipped,
			totalJunkBytesFiltered: this.totalJunkBytesFiltered,
			scannedDirectories: this.config.watchPaths,
			discoveredStudies: Array.from(this.registeredStudies.values()).slice(0, 50),
			errors: this.errors.slice(-10),
		};
	}

	private setupHotFolderWatchers(): void {
		for (const w of this.fileWatchers) {
			try {
				w.close();
			} catch (err) {
				dicomIngestLogger.warn("Ошибка закрытия fileWatcher при переинициализации", err);
			}
		}
		this.fileWatchers = [];

		for (const hotDir of this.config.hotFolders) {
			if (!existsSync(hotDir)) continue;
			try {
				const watcher = watch(hotDir, { recursive: false }, (_eventType, filename) => {
					if (!filename) return;
					const fullPath = path.join(hotDir, filename.toString());
					this.handleHotFileEvent(fullPath);
				});
				this.fileWatchers.push(watcher);
			} catch (err) {
				this.errors.push(`Не удалось подключить fs.watch к ${hotDir}: ${String(err)}`);
			}
		}
	}

	private pushError(message: string): void {
		if (this.errors.length >= MAX_CRAWLER_ERRORS) {
			this.errors.splice(0, this.errors.length - MAX_CRAWLER_ERRORS + 1);
		}
		this.errors.push(message);
	}

	private trimErrors(): void {
		if (this.errors.length > MAX_CRAWLER_ERRORS) {
			this.errors.splice(0, this.errors.length - MAX_CRAWLER_ERRORS);
		}
	}

	private handleHotFileEvent(targetPath: string): void {
		const existingTimer = this.pendingFileChecks.get(targetPath);
		if (existingTimer) {
			clearTimeout(existingTimer);
			this.pendingFileChecks.delete(targetPath);
		}

		const timer = setTimeout(() => {
			void this.checkHotFileStabilityAndProcess(targetPath, 0, 0);
		}, 150);
		timer.unref();
		this.pendingFileChecks.set(targetPath, timer);
	}

	private async checkHotFileStabilityAndProcess(
		targetPath: string,
		lastSize: number,
		retryCount: number,
	): Promise<void> {
		this.pendingFileChecks.delete(targetPath);

		try {
			if (!this.config.enabled || !existsSync(targetPath)) return;
			const st = await stat(targetPath);
			if (!this.config.enabled) return;

			if (st.size === 0) {
				if (retryCount < 10) {
					const timer = setTimeout(() => {
						void this.checkHotFileStabilityAndProcess(targetPath, 0, retryCount + 1);
					}, 200);
					timer.unref();
					this.pendingFileChecks.set(targetPath, timer);
				}
				return;
			}

			// Если размер изменился с прошлой проверки — файл пишется аппаратом
			if (lastSize === 0 || st.size !== lastSize) {
				if (retryCount >= MAX_FILE_STABILITY_RETRIES) {
					this.pushError(`DICOM Crawler stability retry ceiling reached for ${targetPath}`);
					return;
				}
				const timer = setTimeout(() => {
					void this.checkHotFileStabilityAndProcess(targetPath, st.size, retryCount + 1);
				}, 150);
				timer.unref();
				this.pendingFileChecks.set(targetPath, timer);
				return;
			}

			// Размер стабилен! Приступаем к инжесту
			const orgId = await this.resolveOrganizationId();
			if (!orgId) return;

			if (st.isFile()) {
				const ext = path.extname(targetPath).toLowerCase();
				if (ext === ".zip") {
					await this.processArchiveCandidate(targetPath, orgId);
				}
			} else if (st.isDirectory()) {
				await this.processFolderCandidate(targetPath, orgId);
			}
		} catch (err) {
			const errMsg = `DICOM Crawler failed to process candidate ${targetPath}: ${String(err)}`;
			this.pushError(errMsg);
			dicomIngestLogger.error("DICOM Crawler failed to process candidate", err, { targetPath });
		}
	}

	public async scanNow(explicitPaths?: string[]): Promise<DicomCrawlerScanReport> {
		if (this.isScanning) {
			return {
				scannedDirectoriesCount: 0,
				scannedDirectories: [],
				newStudiesDiscovered: 0,
				archivesFound: 0,
				archivesUnpacked: 0,
				duplicatesAvoided: 0,
				junkFilesSkipped: 0,
				junkBytesFiltered: 0,
				durationMs: 0,
				studies: Array.from(this.registeredStudies.values()),
			};
		}

		this.isScanning = true;
		const startTime = Date.now();
		const initialJunkFiles = this.totalJunkFilesSkipped;
		const initialJunkBytes = this.totalJunkBytesFiltered;
		const initialDuplicates = this.duplicatesAvoided;
		let newStudiesDiscovered = 0;
		let archivesFound = 0;
		let archivesUnpacked = 0;

		const targetRoots = explicitPaths && explicitPaths.length > 0 ? explicitPaths : this.config.watchPaths;

		try {
			const orgId = await this.resolveOrganizationId();
			if (!orgId) {
				return {
					scannedDirectoriesCount: 0,
					scannedDirectories: targetRoots,
					newStudiesDiscovered: 0,
					archivesFound: 0,
					archivesUnpacked: 0,
					duplicatesAvoided: 0,
					junkFilesSkipped: 0,
					junkBytesFiltered: 0,
					durationMs: 0,
					studies: [],
				};
			}

			for (const root of targetRoots) {
				if (!existsSync(root)) continue;

				try {
					const { archives, folders } = await this.findArchivesAndFolders(root, 3);

					for (const folder of folders) {
						const res = await this.processFolderCandidate(folder, orgId);
						if (res && res.status !== "duplicate_resolved") {
							newStudiesDiscovered++;
						}
						await new Promise((r) => setImmediate(r));
					}

					for (const archive of archives) {
						archivesFound++;
						this.totalArchivesFound++;
						const res = await this.processArchiveCandidate(archive, orgId);
						if (res) {
							if (res.status === "unpacked") {
								archivesUnpacked++;
								this.totalArchivesUnpacked++;
								newStudiesDiscovered++;
							} else if (res.status !== "duplicate_resolved") {
								newStudiesDiscovered++;
							}
						}
						await new Promise((r) => setImmediate(r));
					}
				} catch (err) {
					this.pushError(`Ошибка обхода корня ${root}: ${String(err)}`);
				}
			}
		} finally {
			this.trimErrors();
			this.lastScanAt = new Date();
			this.lastScanDurationMs = Date.now() - startTime;
			this.isScanning = false;
		}

		return {
			scannedDirectoriesCount: targetRoots.length,
			scannedDirectories: targetRoots,
			newStudiesDiscovered,
			archivesFound,
			archivesUnpacked,
			duplicatesAvoided: this.duplicatesAvoided - initialDuplicates,
			junkFilesSkipped: this.totalJunkFilesSkipped - initialJunkFiles,
			junkBytesFiltered: this.totalJunkBytesFiltered - initialJunkBytes,
			durationMs: this.lastScanDurationMs,
			studies: Array.from(this.registeredStudies.values()),
		};
	}

	public async findArchivesAndFolders(
		currentPath: string,
		maxDepth: number,
		currentDepth = 0,
	): Promise<{ archives: string[]; folders: string[] }> {
		return findFolders(currentPath, maxDepth, currentDepth);
	}

	public async inspectZipForDicom(filePath: string): Promise<DicomArchiveInspectionResult> {
		return inspectZip(filePath, this.errors);
	}

	public async readZipEntryPrefix(
		fileHandle: FileHandle,
		entry: ZipCentralEntry,
		maxBytes: number,
	): Promise<Buffer | null> {
		return readPrefix(fileHandle, entry, maxBytes);
	}

	public async unpackZipArchive(
		zipPath: string,
		destinationDir: string,
		studyMetadata?: StudyUnpackMetadata,
	): Promise<string[]> {
		return unpackZip(
			zipPath,
			destinationDir,
			studyMetadata,
			{
				onJunkSkipped: (bytes: number) => {
					this.totalJunkFilesSkipped++;
					this.totalJunkBytesFiltered += bytes;
				},
			},
			this.errors,
		);
	}

	public async processArchiveCandidate(
		archivePath: string,
		orgId: string,
	): Promise<DicomCrawlerDiscoveredStudy | null> {
		return processArchive(archivePath, orgId, this.createPipelineContext());
	}

	public async processFolderCandidate(
		folderPath: string,
		orgId: string,
	): Promise<DicomCrawlerDiscoveredStudy | null> {
		return processFolder(folderPath, orgId, this.createPipelineContext());
	}

	private createPipelineContext(): CrawlerPipelineContext {
		return {
			config: this.config,
			registeredStudies: this.registeredStudies,
			fingerprintIndex: this.fingerprintIndex,
			errors: this.errors,
			incrementDuplicatesAvoided: () => {
				this.duplicatesAvoided++;
			},
			incrementJunkSkipped: (bytes: number) => {
				this.totalJunkFilesSkipped++;
				this.totalJunkBytesFiltered += bytes;
			},
			emitEvent: (event: string, ...args: unknown[]) => {
				this.emit(event, ...args);
			},
		};
	}

	private async resolveOrganizationId(): Promise<string | null> {
		if (this.config.defaultOrganizationId) return this.config.defaultOrganizationId;
		return null;
	}
}

// Канонический синглтон демона поиска КТ
export const dicomCrawlerDaemon = new DicomCrawlerDaemon();
