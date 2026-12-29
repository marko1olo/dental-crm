/**
 * visiographHotFolderEngine.ts — Autonomous Hot Folder Watcher & 1-Click Tooth Linker Engine.
 *
 * Implements Mandates 8e (Doctor Autonomy, zero sensor lock-in), 8s (Canonical Authority).
 * Features:
 * - Vendor hot folder routing (Vatech, Carestream, Dexis, Planmeca, KaVo, Sirona, etc.)
 * - File System Access API directory watcher with capability detection
 * - Background simulated & hardware dropped file event listeners
 * - Anti-spam queue debouncing with badge counter (+N новых)
 * - 1-Click instant attachment to EMR Form 043/у protocol via `dente:attach-photo-to-visit`
 * - Direct RVG capture viewer launcher via `dente:open-direct-rvg`
 *
 * Conforms to monorepo anti-monolith limit (<500 lines).
 */

import { routeIncomingHotFolder } from "../components/radiology/sensorGateway/hotFolderRouting";
import {
	detectRadiologySensorBrand,
	extractTeethFromRadiologyFilename,
	readRadiologyFileForCapture,
	persistRvgScanToServer,
} from "../components/radiology/directRvgFileValidation";
import { VisiographPacsWatcherService } from "../services/hardware/visiographPacsWatcher";
import { isDemoPatientId } from "./demoMode";
import { logger } from "../utils/logger";
import { onClinicEvent } from "./clinicEventBus";
import type { SensorBrandId } from "../components/radiology/sensorGateway/types";
import type {
	VisiographDetectedScan,
	HotFolderWatcherConfig,
	HotFolderScanSimulatedDetail,
	SensorFileDroppedDetail,
	VisiographScanListener,
} from "./visiographHotFolderTypes";
import { emitClinicEvent } from "./clinicEventBus";

export * from "./visiographHotFolderTypes";

export function formatScanFileSize(bytes: number): string {
	if (!bytes || bytes <= 0) return "0 Б";
	if (bytes < 1024) return `${bytes} Б`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}

export function isFileSystemAccessSupported(): boolean {
	return typeof window !== "undefined" && "showDirectoryPicker" in window;
}

export const DEFAULT_HOT_FOLDER_EXTENSIONS: readonly string[] = [
	".dcm",
	".dicom",
	".tif",
	".tiff",
	".png",
	".jpg",
	".jpeg",
	".bmp",
];

export const SENSOR_BRAND_NAMES: Record<string, string> = {
	vatech: "Vatech EzSensor HD",
	carestream: "Carestream / Kodak RVG 5200 / 6200",
	kavo: "KaVo Gendex GXS-700",
	fona: "FONA CDRelite / Schick",
	woodpecker: "Woodpecker i-Sensor H1 / H2",
	planmeca: "Planmeca ProSensor HD",
	sirona: "Dentsply Sirona XIOS XG Supreme",
	dexis: "Dexis Titanium / Platinum",
	acteon: "Acteon / Sopro Sopix2 / PSPIX",
	handy: "Handy HDR-500 / HDR-600",
	myray: "MyRay Zen-X",
	owandy: "Owandy Opteo / One",
	eighteeth: "Eighteeth NanoPix 1 / 2",
	xpect_vision: "Xpect Vision Photon-Counting",
	duerr: "Dürr Dental VistaRay",
	generic: "Универсальный радиовизиограф",
};

interface DirectoryHandleWithValues extends FileSystemDirectoryHandle {
	values(): AsyncIterable<FileSystemHandle>;
}

export class VisiographHotFolderEngine {
	private static instance: VisiographHotFolderEngine | null = null;

	private config: Required<HotFolderWatcherConfig>;
	private listeners = new Set<VisiographScanListener>();
	private scanQueue: VisiographDetectedScan[] = [];
	private currentActiveScan: VisiographDetectedScan | null = null;
	private debounceTimer: ReturnType<typeof setTimeout> | null = null;
	private pollTimer: ReturnType<typeof setInterval> | null = null;
	private activeDirectoryHandle: FileSystemDirectoryHandle | null = null;
	private seenFiles = new Set<string>();
	private createdObjectUrls = new Set<string>();
	private isDestroyed = false;

	private trackObjectUrl(url: string): string {
		if (url.startsWith("blob:")) {
			this.createdObjectUrls.add(url);
		}
		return url;
	}

	private revokeAllObjectUrls(): void {
		if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
			for (const url of this.createdObjectUrls) {
				URL.revokeObjectURL(url);
			}
		}
		this.createdObjectUrls.clear();
	}

	// Event bus unsubscribers for safe cleanup
	private unsubSimulatedEvent: (() => void) | null = null;
	private unsubFileDroppedEvent: (() => void) | null = null;

	public constructor(config?: HotFolderWatcherConfig) {
		this.config = {
			pollIntervalMs: config?.pollIntervalMs ?? 2500,
			debounceWindowMs: config?.debounceWindowMs ?? 350,
			allowedExtensions: config?.allowedExtensions ?? DEFAULT_HOT_FOLDER_EXTENSIONS,
			defaultBrand: config?.defaultBrand ?? "generic",
		};

		this.unsubSimulatedEvent = onClinicEvent("radiology:hotfolder-scan-simulated", (detail) => {
			if (detail && typeof detail === "object" && "fileName" in detail && typeof detail.fileName === "string") {
				this.simulateIncomingScan(detail as HotFolderScanSimulatedDetail);
			}
		});
		this.unsubFileDroppedEvent = onClinicEvent("radiology:sensor-file-dropped", (detail) => {
			if (detail && typeof detail === "object" && "file" in detail && detail.file instanceof File) {
				const sensorDetail = detail as SensorFileDroppedDetail;
				void this.handleDroppedFile(sensorDetail.file, sensorDetail.folderPath, sensorDetail.tooth);
			}
		});
	}

	public static getInstance(config?: HotFolderWatcherConfig): VisiographHotFolderEngine {
		if (!VisiographHotFolderEngine.instance || VisiographHotFolderEngine.instance.isDestroyed) {
			VisiographHotFolderEngine.instance = new VisiographHotFolderEngine(config);
		}
		return VisiographHotFolderEngine.instance;
	}

	public subscribe(listener: VisiographScanListener): () => void {
		this.listeners.add(listener);
		if (this.currentActiveScan) {
			const queuedAfter = Math.max(0, this.scanQueue.length - 1);
			listener(this.currentActiveScan, queuedAfter);
		}
		return () => {
			this.listeners.delete(listener);
		};
	}

	public getCurrentScan(): VisiographDetectedScan | null {
		return this.currentActiveScan;
	}

	public getDefaultBrand(): SensorBrandId {
		return this.config.defaultBrand;
	}

	public getQueue(): readonly VisiographDetectedScan[] {
		return this.scanQueue;
	}

	public getQueuedCount(): number {
		if (!this.currentActiveScan) return 0;
		return Math.max(0, this.scanQueue.length - 1);
	}

	public dismissCurrentScan(): void {
		if (this.scanQueue.length > 0) {
			this.scanQueue.shift();
		}
		if (this.scanQueue.length > 0) {
			this.currentActiveScan = this.scanQueue[0] || null;
		} else {
			this.currentActiveScan = null;
		}
		this.notifyListeners();
	}

	public clearQueue(): void {
		this.scanQueue = [];
		this.currentActiveScan = null;
		this.revokeAllObjectUrls();
		this.notifyListeners();
	}

	public attachScanToVisit(scan: VisiographDetectedScan, toothNumber?: string): void {
		if (typeof window === "undefined") return;

		const targetTooth = toothNumber || scan.detectedTooth || undefined;
		const imageUrl =
			scan.thumbnailUrl ||
			(scan.file && typeof URL !== "undefined" && typeof URL.createObjectURL === "function"
				? this.trackObjectUrl(URL.createObjectURL(scan.file))
				: "");
		const scanName = targetTooth ? `Рентген RVG: зуб ${targetTooth} (${scan.brandName})` : `Рентген RVG (${scan.brandName})`;

		// Native event intercepted in useVisitDiagnosticsTab.ts
		emitClinicEvent("visit:attach-photo", {
					url: imageUrl,
					name: scanName,
					toothNumber: targetTooth,
					photoType: "xray",
					studyId: scan.studyId,
				});

		this.dismissCurrentScan();
	}

	public openScanInDirectViewer(scan: VisiographDetectedScan, toothNumber?: string): void {
		if (typeof window === "undefined") return;

		const targetTooth = toothNumber || scan.detectedTooth || undefined;
		const imageUrl =
			scan.thumbnailUrl ||
			(scan.file && typeof URL !== "undefined" && typeof URL.createObjectURL === "function"
				? this.trackObjectUrl(URL.createObjectURL(scan.file))
				: "");

		// Direct event to launch DirectRvgCaptureModal with preloaded image
		emitClinicEvent("radiology:open-rvg", {
					imageUrl,
					tooth: targetTooth,
					brandName: scan.brandName,
					fileName: scan.fileName,
					studyId: scan.studyId,
				});

		this.dismissCurrentScan();
	}

	public ingestScan(scan: VisiographDetectedScan): void {
		this.scanQueue.push(scan);

		if (!this.currentActiveScan) {
			this.currentActiveScan = scan;
		}

		if (this.debounceTimer) {
			clearTimeout(this.debounceTimer);
		}

		this.debounceTimer = setTimeout(() => {
			if (!this.currentActiveScan || !this.scanQueue.includes(this.currentActiveScan)) {
				this.currentActiveScan = this.scanQueue[0] || null;
			}
			this.notifyListeners();
		}, this.config.debounceWindowMs);
	}

	public simulateIncomingScan(detail: HotFolderScanSimulatedDetail): VisiographDetectedScan {
		const fullPath = detail.folderPath ? `${detail.folderPath}\\${detail.fileName}` : detail.fileName;
		const route = routeIncomingHotFolder(fullPath);
		const resolvedBrand = detail.brand || route.brand;
		const brandName = SENSOR_BRAND_NAMES[resolvedBrand] || detectRadiologySensorBrand(fullPath);
		const extracted = extractTeethFromRadiologyFilename(detail.fileName);
		const detectedTooth = detail.tooth || (extracted.length > 0 ? extracted[0] : undefined);
		const fileSize = detail.fileSize || 1845200;
		const extMatch = detail.fileName.match(/\.[^.]+$/);
		const fileType = extMatch ? extMatch[0].toLowerCase() : ".dcm";
		const activePatientId = VisiographPacsWatcherService.getConfig().activePatientId;

		const scan: VisiographDetectedScan = {
			id: `rvg-scan-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
			fileName: detail.fileName,
			fileSize,
			formattedSize: formatScanFileSize(fileSize),
			fileType,
			brand: resolvedBrand,
			brandName,
			modelId: detail.modelId || route.defaultModelId,
			modelName: brandName,
			folderPath: detail.folderPath || route.matchedFolder,
			detectedAtIso: new Date().toISOString(),
			thumbnailUrl: detail.imageUrl || "",
			detectedTooth,
			confidence: route.confidence,
		};

		this.ingestScan(scan);

		VisiographPacsWatcherService.dispatchScanEvent({
			filePath: scan.thumbnailUrl || "",
			fileName: detail.fileName,
			fileSize,
			patientId: activePatientId,
			toothCode: detectedTooth,
			modality: "IO",
			thumbnailDataUri: scan.thumbnailUrl,
		});

		return scan;
	}

	public async handleDroppedFile(file: File, folderPath?: string, tooth?: string): Promise<VisiographDetectedScan> {
		const pathOrName = folderPath ? `${folderPath}\\${file.name}` : file.name;
		const route = routeIncomingHotFolder(pathOrName);
		const brandName = SENSOR_BRAND_NAMES[route.brand] || detectRadiologySensorBrand(pathOrName);
		const extracted = extractTeethFromRadiologyFilename(file.name);
		const detectedTooth = tooth || (extracted.length > 0 ? extracted[0] : undefined);
		const extMatch = file.name.match(/\.[^.]+$/);
		const fileType = extMatch ? extMatch[0].toLowerCase() : ".dcm";

		let thumbnailUrl: string | undefined;
		try {
			const captureRes = await readRadiologyFileForCapture(file);
			thumbnailUrl = captureRes.imageUrl;
		} catch (captureErr) {
			logger.debug("[VisiographHotFolderEngine] Capture preview fallback to objectURL", captureErr);
			if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
				try {
					thumbnailUrl = this.trackObjectUrl(URL.createObjectURL(file));
				} catch (urlErr) {
					logger.debug("[VisiographHotFolderEngine] createObjectURL fallback failed", urlErr);
					thumbnailUrl = undefined;
				}
			}
		}

		let studyId: string | undefined;
		const activeConfig = VisiographPacsWatcherService.getConfig();
		const targetPatientId = activeConfig.activePatientId;
		if (targetPatientId && thumbnailUrl && !isDemoPatientId(targetPatientId)) {
			try {
				const saveRes = await persistRvgScanToServer({
					patientId: targetPatientId,
					capturedImage: thumbnailUrl,
					selectedTeeth: detectedTooth ? [detectedTooth] : [],
					clinicalNotes: `Автозахват визиографа (${brandName}): ${file.name}`,
				});
				if (saveRes.success && saveRes.data && typeof saveRes.data === "object" && "id" in saveRes.data) {
					studyId = String((saveRes.data as { id: string }).id);
				}
			} catch (saveErr) {
				logger.warn("[VisiographHotFolderEngine] Background persist error:", saveErr);
			}
		}

		const scan: VisiographDetectedScan = {
			id: studyId || `rvg-dropped-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
			fileName: file.name,
			fileSize: file.size,
			formattedSize: formatScanFileSize(file.size),
			fileType,
			brand: route.brand,
			brandName,
			modelId: route.defaultModelId,
			modelName: brandName,
			folderPath: folderPath || route.matchedFolder,
			detectedAtIso: new Date().toISOString(),
			thumbnailUrl,
			file,
			detectedTooth,
			confidence: route.confidence,
			studyId,
		};

		this.ingestScan(scan);

		// Единый мост: синхронизируем с VisiographPacsWatcherService для DirectRvgCaptureModal
		VisiographPacsWatcherService.dispatchScanEvent({
			filePath: thumbnailUrl || "",
			fileName: file.name,
			fileSize: file.size,
			patientId: targetPatientId,
			toothCode: detectedTooth,
			modality: "IO",
			thumbnailDataUri: thumbnailUrl,
			studyId,
		});

		return scan;
	}

	public async startDirectoryWatcher(handle: FileSystemDirectoryHandle): Promise<void> {
		this.stopDirectoryWatcher();
		this.activeDirectoryHandle = handle;

		// Initial scan to populate seenFiles so we don't spam old files
		await this.scanDirectoryHandle(handle, true);

		this.pollTimer = setInterval(() => {
			void this.scanDirectoryHandle(handle, false);
		}, this.config.pollIntervalMs);
	}

	public stopDirectoryWatcher(): void {
		if (this.pollTimer) {
			clearInterval(this.pollTimer);
			this.pollTimer = null;
		}
		this.activeDirectoryHandle = null;
	}

	private async scanDirectoryHandle(handle: FileSystemDirectoryHandle, isInitialPrime: boolean): Promise<void> {
		try {
			const entries = (handle as DirectoryHandleWithValues).values();
			for await (const entry of entries) {
				if (entry.kind === "file") {
					const fileName = entry.name as string;
					const lower = fileName.toLowerCase();
					const isAllowed = this.config.allowedExtensions.some((ext) => lower.endsWith(ext));
					if (!isAllowed) continue;

					const fileHandle = entry as FileSystemFileHandle;
					const file = await fileHandle.getFile();
					const fileKey = `${fileName}:${file.size}:${file.lastModified}`;

					if (this.seenFiles.has(fileKey)) {
						continue;
					}

					this.seenFiles.add(fileKey);

					if (!isInitialPrime) {
						await this.handleDroppedFile(file, `C:\\${handle.name}`);
					}
				}
			}
		} catch (watchErr) {
			logger.debug("[VisiographHotFolderEngine] Hot-folder poll skipped (permission or directory unavailable)", watchErr);
		}
	}

	private handleSimulatedEvent(e: Event): void {
		const custom = e as CustomEvent<HotFolderScanSimulatedDetail>;
		if (custom.detail?.fileName) {
			this.simulateIncomingScan(custom.detail);
		}
	}

	private handleFileDroppedEvent(e: Event): void {
		const custom = e as CustomEvent<SensorFileDroppedDetail>;
		if (custom.detail?.file) {
			void this.handleDroppedFile(custom.detail.file, custom.detail.folderPath, custom.detail.tooth);
		}
	}

	private notifyListeners(): void {
		const count = this.getQueuedCount();
		for (const listener of this.listeners) {
			try {
				listener(this.currentActiveScan, count);
			} catch (listenerErr) {
				logger.warn("[VisiographHotFolderEngine] Scan listener threw an error", listenerErr);
			}
		}
	}

	public destroy(): void {
		this.isDestroyed = true;
		this.stopDirectoryWatcher();
		this.revokeAllObjectUrls();
		if (this.debounceTimer) {
			clearTimeout(this.debounceTimer);
			this.debounceTimer = null;
		}
		if (this.unsubSimulatedEvent) {
			this.unsubSimulatedEvent();
			this.unsubSimulatedEvent = null;
		}
		if (this.unsubFileDroppedEvent) {
			this.unsubFileDroppedEvent();
			this.unsubFileDroppedEvent = null;
		}
		this.listeners.clear();
		this.scanQueue = [];
		this.currentActiveScan = null;
		VisiographHotFolderEngine.instance = null;
	}
}

export function getVisiographHotFolderEngine(): VisiographHotFolderEngine {
	return VisiographHotFolderEngine.getInstance();
}
