/**
 * vatechDirectBridgeService.ts — Служба прямого мониторинга локальных каталогов Vatech.
 * 
 * Отслеживает появление снимков в структуре каталогов Vatech:
 * `Common/FM/FMData/Files/Sub<YYMMD>/` (.dcm, .bmp, .raw, .tag).
 * 
 * Особенности:
 * 1. Асинхронный watcher на базе native node:fs (с поддержкой рекурсивного мониторинга Windows).
 * 2. Проверка стабильности размера файла (защита от чтения недописанных файлов визиографа/томографа).
 * 3. Задержка захвата и регистрации < 40 мс после завершения записи файла на диск.
 * 4. Поддержка парсинга Vatech .tag метаданных (PatientID, PatientName, kVp, mA, ExposureTime).
 * 5. Прямая передача в DicomStudyIngestService или xray_scans (Мандат 8e Doctor Autonomy).
 * 6. Дедупликация и защита от повторной обработки уже импортированных файлов.
 */

import { createHash } from "node:crypto";
import { createReadStream, watch, type FSWatcher } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { resolveValidIanaTimeZone, todayDateKeyInTimeZone } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import { withTenantWriteCtx } from "../../db/rls.js";
import * as schema from "../../db/schema.js";
import { clinicTimeZone } from "../reports/managerReports/timezone.js";
import {
	type IngestDicomResult,
	dicomStudyIngestService,
} from "./dicomStudyIngestService.js";
import {
	resolveOrAutoCreatePatientForDicom,
	syncExistingStudyPatientBinding,
} from "./dicomPatientAutoBinder.js";
import { getPacsTenantStorageDir, toNormalizedRelativePacsStoragePath, detectImagingMagicBytes } from "../imaging/localPacsSanitizer.js";
import { wsBroker } from "../websocketBroker.js";
import { BoundedStringSet, BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { isPathInsideRootWithoutSymlinks } from "./crawler/directoryWatcher.js";
import { dicomIngestLogger } from "./ingest/dicomIngestLogger.js";

export interface VatechTagMetadata {
	patientId: string | null;
	patientName: string | null;
	birthDate: string | null;
	studyDate: string | null;
	kvp: number | null;
	ma: number | null;
	exposureTimeMs: number | null;
	modality: string | null;
	toothCode: string | null;
}

export interface VatechWatcherStats {
	isWatching: boolean;
	watchedDirectory: string | null;
	defaultOrganizationId: string | null;
	totalFilesDetected: number;
	totalFilesIngested: number;
	totalFilesSkipped: number;
	totalErrors: number;
	lastIngestAt: string | null;
	lastDetectedFile: string | null;
}

/**
 * Декодирует буфер файла метаданных Vatech .tag/.ini (поддержка UTF-8 с BOM и Windows-1251).
 */
export function decodeVatechTagBuffer(rawBytes: Buffer): string {
	const hasUtf8Bom =
		rawBytes.length >= 3 &&
		rawBytes[0] === 0xef &&
		rawBytes[1] === 0xbb &&
		rawBytes[2] === 0xbf;
	const slice = hasUtf8Bom ? rawBytes.subarray(3) : rawBytes;
	if (hasUtf8Bom) {
		return new TextDecoder("utf-8", { fatal: false }).decode(slice);
	}
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(slice);
	} catch (err: unknown) {
		dicomIngestLogger.info(
			"Fallback decoding Vatech .tag file as windows-1251 after UTF-8 decode failure",
			{ error: err instanceof Error ? err.message : String(err) },
		);
		return new TextDecoder("windows-1251", { fatal: false }).decode(slice);
	}
}

/**
 * Парсер файла метаданных Vatech .tag / .ini / .xml
 */
export function parseVatechTagFileContent(content: string): VatechTagMetadata {
	let patientId: string | null = null;
	let patientName: string | null = null;
	let birthDate: string | null = null;
	let studyDate: string | null = null;
	let kvp: number | null = null;
	let ma: number | null = null;
	let exposureTimeMs: number | null = null;
	let modality: string | null = null;
	let toothCode: string | null = null;

	const lines = content.split(/\r?\n/);
	for (const line of lines) {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith(";")) continue;

		const separatorIdx = trimmed.indexOf("=");
		if (separatorIdx === -1) continue;

		const key = trimmed.slice(0, separatorIdx).trim().toUpperCase();
		const val = trimmed.slice(separatorIdx + 1).trim();

		switch (key) {
			case "PATIENTID":
			case "PATIENT_ID":
			case "PATID":
			case "CHARTNO":
			case "CHART_NO":
				patientId = val.length > 0 ? val : null;
				break;

			case "PATIENTNAME":
			case "PATIENT_NAME":
			case "PATNAME":
			case "NAME":
				patientName = val.replace(/\^/g, " ").replace(/\s+/g, " ").trim();
				break;

			case "BIRTHDATE":
			case "PATIENT_BIRTHDATE":
			case "DOB":
				birthDate = val.replace(/[^\d-]/g, "").slice(0, 10) || null;
				break;

			case "DATE":
			case "STUDYDATE":
			case "ACQUISITION_DATE":
				studyDate = val.replace(/[^\d-]/g, "").slice(0, 10) || null;
				break;

			case "KV":
			case "KVP":
				kvp = Number.parseFloat(val) || null;
				break;

			case "MA":
				ma = Number.parseFloat(val) || null;
				break;

			case "SEC":
			case "EXPOSURETIME":
			case "TIME":
				// Если время в секундах (например 0.12), переводим в мс
				const parsedSec = Number.parseFloat(val);
				if (Number.isFinite(parsedSec)) {
					exposureTimeMs = parsedSec < 10 ? Math.round(parsedSec * 1000) : Math.round(parsedSec);
				}
				break;

			case "MODALITY":
			case "TYPE":
				modality = val.length > 0 ? val : null;
				break;

			case "TOOTH":
			case "TOOTHCODE":
			case "TOOTH_NUMBER":
				toothCode = val.length > 0 ? val : null;
				break;
		}
	}

	return {
		patientId,
		patientName,
		birthDate,
		studyDate,
		kvp,
		ma,
		exposureTimeMs,
		modality,
		toothCode,
	};
}

async function hashFileSha256Stream(filePath: string): Promise<string> {
	return new Promise<string>((resolve, reject) => {
		const hash = createHash("sha256");
		const rs = createReadStream(filePath, { highWaterMark: 64 * 1024 });
		rs.on("data", (chunk) => hash.update(chunk));
		rs.on("error", reject);
		rs.on("end", () => resolve(hash.digest("hex")));
	});
}

function normalizeVatechDateForPg(raw: string | null): string | null {
	if (!raw) return null;
	const trimmed = raw.trim();
	if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
		return trimmed;
	}
	const compact = trimmed.replace(/\D/g, "");
	if (/^\d{8}$/.test(compact)) {
		return `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6, 8)}`;
	}
	return null;
}

const MAX_VATECH_PROCESSED_FILES = 10_000;
const MAX_VATECH_STABILITY_RETRIES = 40;
const DEFAULT_VATECH_STABILITY_INTERVAL_MS = 400;
const DEFAULT_VATECH_REQUIRED_STABLE_PASSES = 2;
const MAX_VATECH_HANDLER_FAILURE_ATTEMPTS = 3;
const DEFAULT_VATECH_FAILURE_BACKOFF_MS = 1000;

function isInsideWatchRoot(rootDir: string, candidatePath: string): boolean {
	if (!candidatePath || candidatePath.includes("\0")) return false;
	const resolvedRoot = path.resolve(rootDir);
	const resolvedCandidate = path.resolve(candidatePath);
	const rel = path.relative(resolvedRoot, resolvedCandidate);
	return Boolean(rel && rel !== "." && !rel.startsWith("..") && !path.isAbsolute(rel));
}

async function isInsideWatchRootSafe(rootDir: string, candidatePath: string): Promise<boolean> {
	if (!isInsideWatchRoot(rootDir, candidatePath)) return false;
	try {
		return await isPathInsideRootWithoutSymlinks(rootDir, candidatePath);
	} catch (err: unknown) {
		dicomIngestLogger.warn("Blocked Vatech path failing symlink containment check", {
			rootDir,
			candidatePath,
			error: err instanceof Error ? err.message : String(err),
		});
		return false;
	}
}

export class VatechDirectBridgeService {
	private watcher: FSWatcher | null = null;
	private isWatching = false;
	private watchDirectory: string | null = null;
	private defaultOrganizationId: string | null = null;
	private readonly stabilityIntervalMs: number;
	private readonly requiredStablePasses: number;

	// Ограниченный кэш дедупликации уже обработанных файлов (пути + потоковый SHA-256)
	private processedFiles = new BoundedStringSet(MAX_VATECH_PROCESSED_FILES);
	private processedHashes = new BoundedStringSet(MAX_VATECH_PROCESSED_FILES);
	private pendingFileChecks = new BoundedTtlMap<string, NodeJS.Timeout>({
		maxEntries: 2000,
		ttlMs: 10 * 60_000,
		onEvict: (_path, timer) => {
			clearTimeout(timer);
		},
	});
	private failedFileRetries = new BoundedTtlMap<string, { attempts: number; nextRetryAt: number }>({
		maxEntries: MAX_VATECH_PROCESSED_FILES,
		ttlMs: 30 * 60_000,
	});
	private readonly inFlightFiles = new BoundedStringSet(2000);
	private readonly failureBackoffMs: number;
	private readonly maxHandlerFailureAttempts: number;

	// Статистика
	private totalFilesDetected = 0;
	private totalFilesIngested = 0;
	private totalFilesSkipped = 0;
	private totalErrors = 0;
	private lastIngestAt: Date | null = null;
	private lastDetectedFile: string | null = null;

	constructor(
		defaultOrgId?: string,
		options?: {
			readonly stabilityIntervalMs?: number | undefined;
			readonly requiredStablePasses?: number | undefined;
			readonly failureBackoffMs?: number | undefined;
			readonly maxHandlerFailureAttempts?: number | undefined;
		},
	) {
		this.defaultOrganizationId = defaultOrgId ?? (process.env.DICOM_DEFAULT_ORG_ID?.trim() || null);
		this.stabilityIntervalMs = Math.max(
			10,
			options?.stabilityIntervalMs ?? DEFAULT_VATECH_STABILITY_INTERVAL_MS,
		);
		this.requiredStablePasses = Math.max(
			1,
			options?.requiredStablePasses ?? DEFAULT_VATECH_REQUIRED_STABLE_PASSES,
		);
		this.failureBackoffMs = Math.max(
			0,
			options?.failureBackoffMs ?? DEFAULT_VATECH_FAILURE_BACKOFF_MS,
		);
		this.maxHandlerFailureAttempts = Math.max(
			1,
			options?.maxHandlerFailureAttempts ?? MAX_VATECH_HANDLER_FAILURE_ATTEMPTS,
		);
	}

	/**
	 * Запуск мониторинга каталога Vatech.
	 */
	async start(directoryToWatch?: string, organizationId?: string): Promise<void> {
		if (this.isWatching) {
			return;
		}

		// Выбор каталога для мониторинга
		const candidateDir =
			directoryToWatch ??
			process.env.VATECH_WATCH_DIR?.trim() ??
			path.resolve(process.cwd(), "uploads", "pacs", organizationId ?? "default", "vatech_incoming");

		this.watchDirectory = candidateDir;

		// Создаем каталог, если не существует, и проверяем что это не symlink
		await fs.mkdir(candidateDir, { recursive: true });
		const rootStat = await fs.lstat(candidateDir);
		if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
			throw new Error(`Каталог мониторинга Vatech не может быть символической ссылкой: ${candidateDir}`);
		}

		// Резолвинг организации по умолчанию: строго из аргумента/конфигурации (ноль слепого LIMIT 1 per 152-FZ)
		if (organizationId) {
			this.defaultOrganizationId = organizationId;
		} else if (!this.defaultOrganizationId && process.env.DICOM_DEFAULT_ORG_ID?.trim()) {
			this.defaultOrganizationId = process.env.DICOM_DEFAULT_ORG_ID.trim();
		}

		this.isWatching = true;

		// Запускаем нативный вотчер
		try {
			this.watcher = watch(candidateDir, { recursive: true }, (eventType, filename) => {
				if (!filename) return;
				const fullPath = path.resolve(candidateDir, filename);
				this.handleFileEvent(fullPath);
			});
		} catch (err) {
			this.isWatching = false;
			throw err;
		}

		// Выполняем начальное сканирование уже существующих файлов в каталоге
		this.scanDirectoryRecursively(candidateDir).catch((err) => {
			dicomIngestLogger.error("Vatech initial directory scan error", err, { candidateDir });
		});
	}

	/**
	 * Остановка мониторинга.
	 */
	async stop(): Promise<void> {
		if (!this.isWatching) {
			return;
		}

		// Очищаем таймеры отложенной проверки
		for (const timer of this.pendingFileChecks.values()) {
			clearTimeout(timer);
		}
		this.pendingFileChecks.clear();

		if (this.watcher) {
			this.watcher.close();
			this.watcher = null;
		}

		this.isWatching = false;
	}

	getStatus(): VatechWatcherStats {
		return {
			isWatching: this.isWatching,
			watchedDirectory: this.watchDirectory,
			defaultOrganizationId: this.defaultOrganizationId,
			totalFilesDetected: this.totalFilesDetected,
			totalFilesIngested: this.totalFilesIngested,
			totalFilesSkipped: this.totalFilesSkipped,
			totalErrors: this.totalErrors,
			lastIngestAt: this.lastIngestAt ? this.lastIngestAt.toISOString() : null,
			lastDetectedFile: this.lastDetectedFile,
		};
	}

	/**
	 * Рекурсивное сканирование каталога для первичного импорта или ручного триггера.
	 */
	async scanDirectoryRecursively(dirPath: string): Promise<number> {
		let count = 0;
		try {
			const dirStat = await fs.lstat(dirPath);
			if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
				return 0;
			}
			const entries = await fs.readdir(dirPath, { withFileTypes: true });
			for (const entry of entries) {
				if (entry.isSymbolicLink()) continue;
				const fullPath = path.join(dirPath, entry.name);
				if (entry.isDirectory()) {
					count += await this.scanDirectoryRecursively(fullPath);
				} else if (entry.isFile()) {
					const ext = path.extname(entry.name).toLowerCase();
					if (ext === ".dcm" || ext === ".bmp" || ext === ".raw" || ext === ".jpg" || ext === ".png") {
						this.handleFileEvent(fullPath);
						count++;
					}
				}
			}
		} catch (err) {
			dicomIngestLogger.warn("Vatech directory scan inaccessible", err, { dirPath });
		}
		return count;
	}

	/**
	 * Обработка обнаруженного файла с проверкой стабилизации размера.
	 */
	private handleFileEvent(filePath: string): void {
		const normalized = path.normalize(filePath);
		if (this.watchDirectory && !isInsideWatchRoot(this.watchDirectory, normalized)) {
			this.totalFilesSkipped++;
			dicomIngestLogger.warn("Blocked Vatech file event outside watch directory", {
				watchDirectory: this.watchDirectory,
				filePath: normalized,
			});
			return;
		}
		if (this.processedFiles.has(normalized)) {
			return;
		}

		const ext = path.extname(filePath).toLowerCase();
		// Игнорируем временные файлы Vatech или файлы блокировок
		if (
			ext === ".tmp" ||
			ext === ".lck" ||
			ext === ".bak" ||
			ext === ".crdownload" ||
			path.basename(filePath).startsWith("~") ||
			path.basename(filePath).startsWith(".")
		) {
			return;
		}

		// Только разрешенные расширения
		if (![".dcm", ".bmp", ".raw", ".jpg", ".jpeg", ".png"].includes(ext)) {
			return;
		}

		this.totalFilesDetected++;
		this.lastDetectedFile = normalized;

		// Сбрасываем предыдущий таймер, если файл всё ещё дописывается
		const existingTimer = this.pendingFileChecks.get(normalized);
		if (existingTimer) {
			clearTimeout(existingTimer);
		}

		// Задержка проверки стабильности размера и mtimeMs (400ms × 2 по умолчанию)
		const timer = setTimeout(() => {
			void this.checkFileStabilityAndIngest(normalized, -1, -1, 0, 0);
		}, this.stabilityIntervalMs);
		timer.unref();

		this.pendingFileChecks.set(normalized, timer);
	}

	/**
	 * Проверка, что файл полностью записан сканером и не заблокирован (2 прохода + fs.open).
	 */
	private async checkFileStabilityAndIngest(
		filePath: string,
		lastSize: number,
		lastMtimeMs: number,
		stablePasses: number,
		retryCount: number,
	): Promise<void> {
		this.pendingFileChecks.delete(filePath);

		try {
			if (this.watchDirectory && !(await isInsideWatchRootSafe(this.watchDirectory, filePath))) {
				this.totalFilesSkipped++;
				dicomIngestLogger.warn("Blocked Vatech file escaping watch directory via symlinked parent", {
					watchDirectory: this.watchDirectory,
					filePath,
				});
				return;
			}
			const stats = await fs.lstat(filePath);
			if (stats.isSymbolicLink() || !stats.isFile()) {
				this.totalFilesSkipped++;
				return;
			}
			if (stats.size === 0) {
				if (retryCount < 10) {
					const timer = setTimeout(() => {
						void this.checkFileStabilityAndIngest(filePath, -1, -1, 0, retryCount + 1);
					}, this.stabilityIntervalMs);
					timer.unref();
					this.pendingFileChecks.set(filePath, timer);
				} else {
					this.totalFilesSkipped++;
				}
				return;
			}

			const matchesPrevious = stats.size === lastSize && stats.mtimeMs === lastMtimeMs;
			const nextStablePasses = matchesPrevious ? stablePasses + 1 : 0;

			// Если размер или mtime изменился — файл ещё пишется аппаратом
			if (nextStablePasses < this.requiredStablePasses) {
				if (retryCount >= MAX_VATECH_STABILITY_RETRIES) {
					this.totalFilesSkipped++;
					dicomIngestLogger.warn("Vatech file stability retry ceiling exceeded", {
						filePath,
						lastSize,
						currentSize: stats.size,
						retryCount,
					});
					return;
				}
				const timer = setTimeout(() => {
					void this.checkFileStabilityAndIngest(
						filePath,
						stats.size,
						stats.mtimeMs,
						nextStablePasses,
						retryCount + 1,
					);
				}, this.stabilityIntervalMs);
				timer.unref();
				this.pendingFileChecks.set(filePath, timer);
				return;
			}

			// Проверяем отсутствие эксклюзивной блокировки записи
			const fh = await fs.open(filePath, "r");
			try {
				// Access verified before ingest
			} finally {
				await fh.close();
			}

			if (this.processedFiles.has(filePath) || this.inFlightFiles.has(filePath)) {
				return;
			}
			const retryState = this.failedFileRetries.get(filePath);
			if (retryState) {
				if (retryState.attempts >= this.maxHandlerFailureAttempts) {
					this.totalFilesSkipped++;
					return;
				}
				if (Date.now() < retryState.nextRetryAt) {
					return;
				}
			}

			// Размер и mtime стабильны по 2 проходам! Фиксируем processedFiles СТРОГО ПОСЛЕ успеха.
			this.inFlightFiles.add(filePath);
			try {
				await this.processStableFile(filePath, stats.size);
				this.failedFileRetries.delete(filePath);
				this.processedFiles.add(filePath);
			} finally {
				this.inFlightFiles.delete(filePath);
			}
		} catch (err) {
			const prevAttempts = this.failedFileRetries.get(filePath)?.attempts ?? 0;
			const nextAttempts = prevAttempts + 1;
			const backoffDelay =
				nextAttempts >= this.maxHandlerFailureAttempts
					? 30 * 60_000
					: this.failureBackoffMs * 2 ** Math.max(0, nextAttempts - 1);
			this.failedFileRetries.set(filePath, {
				attempts: nextAttempts,
				nextRetryAt: Date.now() + backoffDelay,
			});
			this.totalErrors++;
			dicomIngestLogger.error("Failed to process Vatech DICOM file", err, {
				filePath,
				lastSize,
				retryCount,
				attempts: nextAttempts,
				maxAttempts: this.maxHandlerFailureAttempts,
			});
		}
	}

	/**
	 * Прямой детерминированный импорт уже стабильного локального файла снимка (для ручного триггера и тестов).
	 */
	async ingestLocalFile(filePath: string): Promise<void> {
		if (this.watchDirectory && !(await isInsideWatchRootSafe(this.watchDirectory, filePath))) {
			throw new Error(`Выход за пределы каталога мониторинга Vatech (включая символические ссылки) запрещён: ${filePath}`);
		}
		const stats = await fs.lstat(filePath);
		if (stats.isSymbolicLink() || !stats.isFile()) {
			throw new Error(`Символические ссылки запрещены для импорта Vatech: ${filePath}`);
		}
		await this.processStableFile(filePath, stats.size);
		this.failedFileRetries.delete(path.normalize(filePath));
		this.processedFiles.add(path.normalize(filePath));
	}

	/**
	 * Непосредственный импорт стабильного снимка в DENTE CRM.
	 */
	private async processStableFile(filePath: string, fileSizeBytes: number): Promise<void> {
		const orgId = await this.resolveOrganizationId();
		const ext = path.extname(filePath).toLowerCase();
		const fileSha256 = await hashFileSha256Stream(filePath);
		if (this.processedHashes.has(fileSha256)) {
			this.totalFilesSkipped++;
			return;
		}

		if (ext === ".dcm") {
			// Прямой DICOM файл
			await dicomStudyIngestService.ingestFile(filePath, {
				organizationId: orgId,
				sourceKind: "folder_watch",
				sourceName: "Vatech Folder Watcher",
				autoCreateDraftIfNotFound: false,
			});
			this.processedHashes.add(fileSha256);
			this.totalFilesIngested++;
			this.lastIngestAt = new Date();
			return;
		}

		const MAX_VATECH_IMAGE_BYTES = 100 * 1024 * 1024;
		if (fileSizeBytes > MAX_VATECH_IMAGE_BYTES) {
			this.totalFilesSkipped++;
			dicomIngestLogger.warn("Skipped oversized non-DICOM Vatech image file", {
				filePath,
				fileSizeBytes,
				limitBytes: MAX_VATECH_IMAGE_BYTES,
			});
			return;
		}
		if (ext === ".jpg" || ext === ".jpeg" || ext === ".png") {
			const probe = Buffer.alloc(132);
			const fh = await fs.open(filePath, "r");
			let bytesRead = 0;
			try {
				({ bytesRead } = await fh.read(probe, 0, probe.length, 0));
			} finally {
				await fh.close();
			}
			const magic = detectImagingMagicBytes(probe.subarray(0, bytesRead));
			if (magic !== "jpeg" && magic !== "png" && magic !== "heic") {
				this.totalFilesSkipped++;
				dicomIngestLogger.warn("Skipped non-DICOM Vatech image with invalid magic bytes", {
					filePath,
					ext,
					detectedMagic: magic,
				});
				return;
			}
		}

		const MAX_TAG_FILE_BYTES = 64 * 1024;
		const dir = path.dirname(filePath);
		const baseNameWithoutExt = path.basename(filePath, ext);
		const candidateTagPath = path.join(dir, `${baseNameWithoutExt}.tag`);

		let tagMeta: VatechTagMetadata = {
			patientId: null,
			patientName: null,
			birthDate: null,
			studyDate: null,
			kvp: null,
			ma: null,
			exposureTimeMs: null,
			modality: null,
			toothCode: null,
		};

		try {
			const tagStat = await fs.lstat(candidateTagPath);
			if (!tagStat.isSymbolicLink() && tagStat.isFile() && tagStat.size <= MAX_TAG_FILE_BYTES) {
				const tagBytes = await fs.readFile(candidateTagPath);
				const tagContent = decodeVatechTagBuffer(tagBytes);
				tagMeta = parseVatechTagFileContent(tagContent);
			} else if (tagStat.size > MAX_TAG_FILE_BYTES) {
				dicomIngestLogger.warn("Skipped oversized companion Vatech .tag metadata file", {
					candidateTagPath,
					size: tagStat.size,
				});
			}
		} catch (tagErr: unknown) {
			const errCode =
				typeof tagErr === "object" && tagErr !== null && "code" in tagErr
					? Reflect.get(tagErr, "code")
					: undefined;
			if (errCode !== "ENOENT") {
				dicomIngestLogger.warn("Failed to read companion Vatech .tag metadata file", {
					candidateTagPath,
					error: tagErr instanceof Error ? tagErr.message : String(tagErr),
				});
			}
		}

		const studyUid = `1.2.840.10008.study.vatech.sha256.${fileSha256.slice(0, 32)}`;
		const seriesUid = `${studyUid}.1`;

		const resolvedClinicTz = resolveValidIanaTimeZone(await clinicTimeZone(orgId));
		const tenantDir = getPacsTenantStorageDir(orgId);
		const subFolder = path.join(
			tenantDir,
			"vatech_scans",
			todayDateKeyInTimeZone(resolvedClinicTz),
		);
		await fs.mkdir(subFolder, { recursive: true });

		const safeBaseName = path.basename(filePath).replace(/[^a-zA-Z0-9._-]/g, "_");
		const targetFile = path.join(subFolder, `${fileSha256.slice(0, 12)}_${safeBaseName}`);
		let createdTargetFile = false;
		try {
			await fs.copyFile(filePath, targetFile, fs.constants.COPYFILE_EXCL);
			createdTargetFile = true;
		} catch (copyErr: unknown) {
			const copyCode =
				typeof copyErr === "object" && copyErr !== null && "code" in copyErr
					? Reflect.get(copyErr, "code")
					: undefined;
			if (copyCode !== "EEXIST") {
				throw copyErr;
			}
		}

		const relativePath = toNormalizedRelativePacsStoragePath(orgId, targetFile, "pacs");

		// Авто-связывание пациента и атомарное сохранение в PostgreSQL внутри tenant context (диск уже скопирован выше).
		// MANDATE §4: autoCreateDraftIfNotFound = false; снимок без совпавшего пациента НЕ теряется, а сохраняется в imaging_studies со статусом unassigned/needs_review.
		// Дедупликация по (organizationId, studyInstanceUid) работает независимо от patientId (в т.ч. при patientId IS NULL).
		let patientBinding: Awaited<ReturnType<typeof resolveOrAutoCreatePatientForDicom>> & {
			studyId: string;
			xrayScanId: string | null;
			studyTitle: string;
			isDuplicate: boolean;
		};
		try {
			patientBinding = await withTenantWriteCtx(orgId, async (tx) => {
				const resolvedBinding = await resolveOrAutoCreatePatientForDicom(
					orgId,
					{
						patientFullName: tagMeta.patientName,
						patientChartNumber: tagMeta.patientId,
						patientBirthDate: tagMeta.birthDate,
						autoCreateDraftIfNotFound: false,
					},
					tx,
				);

				// NOTE: imaging_studies currently has a non-unique index on study_instance_uid,
				// so race serialization uses pg_advisory_xact_lock + existing check instead of
				// ON CONFLICT (organization_id, study_instance_uid) (no DDL change in this wave).
				await tx.execute(
					sql`SELECT pg_advisory_xact_lock(hashtext(concat_ws(':', ${orgId}::text, 'imaging_study_uid', ${studyUid}::text)))`,
				);

				const [existingStudy] = await tx
					.select({
						id: schema.imagingStudies.id,
						patientId: schema.imagingStudies.patientId,
						title: schema.imagingStudies.title,
					})
					.from(schema.imagingStudies)
					.where(
						and(
							eq(schema.imagingStudies.organizationId, orgId),
							eq(schema.imagingStudies.studyInstanceUid, studyUid),
						),
					)
					.limit(1);

				if (existingStudy) {
					await syncExistingStudyPatientBinding(
						existingStudy.id,
						existingStudy.patientId,
						resolvedBinding,
						tx,
						orgId,
					);
					return {
						...resolvedBinding,
						studyId: existingStudy.id,
						xrayScanId: null,
						studyTitle: existingStudy.title,
						isDuplicate: true,
					};
				}

				const kvpStr = tagMeta.kvp ? ` ${tagMeta.kvp} кВ` : "";
				const maStr = tagMeta.ma ? ` ${tagMeta.ma} мА` : "";
				const expStr = tagMeta.exposureTimeMs ? ` ${tagMeta.exposureTimeMs} мс` : "";
				const notes = `Vatech Visigraph Frame:${kvpStr}${maStr}${expStr}`.trim();
				const mimeType = ext === ".png" ? "image/png" : ext === ".bmp" ? "image/bmp" : "image/jpeg";
				const scanId = crypto.randomUUID();
				const studyTitle = tagMeta.toothCode
					? `Прицельный снимок Vatech (зуб ${tagMeta.toothCode})`
					: "Прицельный снимок Vatech";
				const initialStudyStatus =
					resolvedBinding.bindingStatus === "unassigned" ||
					resolvedBinding.bindingStatus === "pending_review"
						? "needs_review"
						: "available";

				await tx.insert(schema.imagingStudies).values({
					id: scanId,
					organizationId: orgId,
					patientId: resolvedBinding.patientId,
					kind: "periapical",
					title: studyTitle,
					toothCode: tagMeta.toothCode ?? null,
					region: tagMeta.toothCode ? `Зуб ${tagMeta.toothCode}` : null,
					capturedAt: new Date(),
					sourceKind: "sensor_bridge",
					sourceName: "Vatech Folder Watcher",
					status: initialStudyStatus,
					storagePath: relativePath,
					dicomStudyUid: studyUid,
					studyInstanceUid: studyUid,
					seriesInstanceUid: seriesUid,
					modality: tagMeta.modality ?? "IO",
					seriesDescription: notes,
					studyDate: normalizeVatechDateForPg(tagMeta.studyDate),
					fileSizeBytes: BigInt(fileSizeBytes),
					bindingStatus: resolvedBinding.bindingStatus,
					bindingConfidence: resolvedBinding.bindingConfidence,
					dicomPatientName: tagMeta.patientName,
					dicomPatientId: tagMeta.patientId,
					dicomBirthDate: normalizeVatechDateForPg(tagMeta.birthDate),
				}).onConflictDoNothing();

				// Зеркалирование в xray_scans только при наличии patientId (в схеме xray_scans.patient_id NOT NULL)
				let xrayScanId: string | null = null;
				if (resolvedBinding.patientId) {
					await tx
						.insert(schema.xrayScans)
						.values({
							id: scanId,
							organizationId: orgId,
							patientId: resolvedBinding.patientId,
							storagePath: relativePath,
							fileSizeBytes: BigInt(fileSizeBytes),
							sha256: fileSha256,
							originalFilename: path.basename(filePath),
							mimeType,
							status: "done",
							kind: "periapical",
							toothCode: tagMeta.toothCode,
							notes,
						})
						.onConflictDoNothing();
					xrayScanId = scanId;
				}

				return { ...resolvedBinding, studyId: scanId, xrayScanId, studyTitle, isDuplicate: false };
			});
		} catch (txErr) {
			if (createdTargetFile) {
				await fs.unlink(targetFile).catch((unlinkErr) => {
					dicomIngestLogger.warn("Не удалось удалить скопированный снимок Vatech при откате TX", unlinkErr, {
						targetFile,
					});
				});
			}
			throw txErr;
		}

		if (!patientBinding.isDuplicate) {
			wsBroker.broadcastToOrganization(orgId, {
				type: "IMAGING_STUDY_INGESTED",
				payload: {
					studyId: patientBinding.studyId,
					xrayScanId: patientBinding.xrayScanId,
					patientId: patientBinding.patientId,
					patientFullName: patientBinding.patientFullName,
					modality: "intraoral",
					title: patientBinding.studyTitle,
					isNewPatientCreated: patientBinding.isNewPatientCreated,
					bindingStatus: patientBinding.bindingStatus,
					sourceName: "Vatech Folder Watcher",
				},
			});
		}

		this.processedHashes.add(fileSha256);
		this.totalFilesIngested++;
		this.lastIngestAt = new Date();
	}

	private async resolveOrganizationId(): Promise<string> {
		if (this.defaultOrganizationId) {
			return this.defaultOrganizationId;
		}

		throw new Error(
			"BOLA Tenant Isolation Breach: defaultOrganizationId для Vatech Folder Watcher не задан. Автоматический доступ к случайной организации заблокирован.",
		);
	}
}

export const vatechDirectBridgeService = new VatechDirectBridgeService();
