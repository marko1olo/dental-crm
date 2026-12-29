/**
 * DENTE CRM — Local Visiograph & PACS Watch Folder Service.
 *
 * Implements real-time monitoring of local clinic radiography folders
 * (TWAIN DSM / DICOM watch folders) for dental sensors (Vatech, Planmeca, Carestream, CS, Sirona):
 * - Watches local incoming scan folder (`C:\DentalImages\Incoming` / custom path)
 * - Automatic association with the currently open patient in the clinic chart
 * - Instant radiograph preview generation (base64 / Canvas)
 * - Real-time event broadcasting to Patient Card, EMR Visit Note, and Odontogram
 * - Local-first zero-latency workflow: doctor sees the X-ray on screen within milliseconds!
 */

import { formatShortEntityCode } from "@dental/shared";
import {
	isDesktopApp,
	subscribeDesktopDicomFiles,
	unwatchDesktopDicomFolder,
	watchDesktopDicomFolder,
	type DesktopDicomFileEvent,
} from "../../native/desktopBridge.js";
import type { RadiographyScanEvent, VisiographWatchConfig } from "./hardwareTypes.js";
import { buildImagingStudyFileUrl } from "../imagingApi.js";
import { logger } from "../../utils/logger.js";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { isPlainRecord } from "../../lib/apiResponseHandler";

type RadiographyScanListener = (event: RadiographyScanEvent) => void;
type RadiographyModality = RadiographyScanEvent["modality"];

function parseRadiographyModality(value: string | undefined): RadiographyModality | undefined {
	switch (value) {
		case "IO":
		case "DX":
		case "PX":
		case "CT":
		case "CR":
			return value;
		default:
			return undefined;
	}
}

export class VisiographPacsWatcherService {
	private static activeConfig: VisiographWatchConfig = {
		folderPath: "C:\\DentalImages\\Incoming",
		allowedExtensions: [".dcm", ".dicom", ".ima", ".tif", ".tiff", ".jpg", ".jpeg", ".png", ".bmp"],
		autoAttachToPatient: true,
	};

	private static isWatching = false;
	private static scanListeners = new Set<RadiographyScanListener>();
	private static desktopUnsubscribe: (() => void) | null = null;
	private static recentScans: RadiographyScanEvent[] = [];

	/**
	 * Binds the visiograph watcher to the active patient & visit currently open on the doctor's screen.
	 */
	public static bindToActivePatient(patientId?: string, visitId?: string): void {
		this.activeConfig = {
			...this.activeConfig,
			activePatientId: patientId,
			activeVisitId: visitId,
		};
	}

	/**
	 * Updates watch configuration.
	 */
	public static setConfig(config: Partial<VisiographWatchConfig>): void {
		this.activeConfig = { ...this.activeConfig, ...config };
	}

	/**
	 * Retrieves current watch configuration.
	 */
	public static getConfig(): VisiographWatchConfig {
		return { ...this.activeConfig };
	}

	/**
	 * Subscribes to incoming radiography scan captures.
	 */
	public static onNewScanDetected(listener: RadiographyScanListener): () => void {
		this.scanListeners.add(listener);
		return () => {
			this.scanListeners.delete(listener);
		};
	}

	/**
	 * Returns list of recent captures.
	 */
	public static getRecentScans(): RadiographyScanEvent[] {
		return [...this.recentScans];
	}

	/**
	 * Resolves diagnostic window presets (Window Center / Window Width) for dental radiography.
	 */
	public static getDiagnosticWindowPresets(preset: "bone" | "soft_tissue" | "endodontics"): { windowCenter: number; windowWidth: number } {
		switch (preset) {
			case "bone":
				return { windowCenter: 300, windowWidth: 1500 };
			case "endodontics":
				return { windowCenter: 500, windowWidth: 2000 };
			case "soft_tissue":
			default:
				return { windowCenter: 40, windowWidth: 400 };
		}
	}

	/**
	 * Inspects DICOM Part 10 file preamble (128 bytes preamble + 4 bytes 'DICM' magic at offset 128).
	 */
	public static parseDicomHeaderPreamble(buffer: Uint8Array): {
		isStandardDicom: boolean;
		hasMagicPrefix: boolean;
		detectedPreambleLength: number;
	} {
		if (!buffer || buffer.length < 132) {
			return { isStandardDicom: false, hasMagicPrefix: false, detectedPreambleLength: 0 };
		}

		// Check 'DICM' at byte offset 128..131
		const magic = String.fromCharCode(
			buffer[128] ?? 0,
			buffer[129] ?? 0,
			buffer[130] ?? 0,
			buffer[131] ?? 0,
		);
		const hasMagicPrefix = magic === "DICM";

		return {
			isStandardDicom: hasMagicPrefix,
			hasMagicPrefix,
			detectedPreambleLength: hasMagicPrefix ? 132 : 0,
		};
	}

	/**
	 * Parses tooth code and modality hints from file name or metadata.
	 */
	public static parseScanMetadata(fileName: string): {
		toothCode?: string | undefined;
		patientId?: string | undefined;
		modality: "IO" | "DX" | "PX" | "CT" | "CR";
		windowCenter?: number | undefined;
		windowWidth?: number | undefined;
	} {
		const lowerName = fileName.toLowerCase();

		// Tooth code extraction: matches 11-48 (FDI permanent) or 51-85 (FDI primary)
		let toothCode: string | undefined = undefined;
		const toothMatch = fileName.match(/(?:(?:^|[_\-\s])tooth[_\-\s]?|(?:^|[_\-\s])t[_\-\s]?|[_\-\s])([1-4][1-8]|5[1-5]|6[1-5]|7[1-5]|8[1-5])(?:[_\-\s\.]|$)/i);
		if (toothMatch) {
			toothCode = toothMatch[1];
		}

		// Modality detection
		let modality: "IO" | "DX" | "PX" | "CT" | "CR" = "IO";
		if (lowerName.includes("pano") || lowerName.includes("optg") || lowerName.includes("px")) {
			modality = "PX";
		} else if (lowerName.includes("cbct") || lowerName.includes("ct") || lowerName.includes("3d")) {
			modality = "CT";
		} else if (lowerName.includes("cr")) {
			modality = "CR";
		} else if (lowerName.endsWith(".dcm") || lowerName.endsWith(".dicom")) {
			modality = "IO";
		} else {
			modality = "DX";
		}

		// Default dental windowing
		const windowConfig = this.getDiagnosticWindowPresets(modality === "IO" ? "endodontics" : "bone");

		// Patient ID extraction if present in filename: e.g. "P10293_tooth16.dcm" or "uuid_tooth16.dcm"
		let patientId: string | undefined = undefined;
		const patientMatch = fileName.match(/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}|pat[_\-]?[0-9a-z]+)/i);
		if (patientMatch) {
			patientId = patientMatch[1];
		}

		return {
			toothCode,
			patientId,
			modality,
			windowCenter: windowConfig.windowCenter,
			windowWidth: windowConfig.windowWidth,
		};
	}

	/**
	 * Dispatches scan event to all registered listeners.
	 */
	public static dispatchScanEvent(rawEvent: Partial<RadiographyScanEvent> & { filePath: string; fileName: string; studyId?: string | undefined }): RadiographyScanEvent {
		const metadata = this.parseScanMetadata(rawEvent.fileName);
		const targetPatientId = rawEvent.patientId || metadata.patientId || this.activeConfig.activePatientId;
		const targetToothCode = rawEvent.toothCode || metadata.toothCode;
		const thumbnailDataUri = rawEvent.thumbnailDataUri;

		const event: RadiographyScanEvent = {
			filePath: rawEvent.filePath,
			fileName: rawEvent.fileName,
			fileSize: rawEvent.fileSize || 0,
			detectedAt: rawEvent.detectedAt || new Date().toISOString(),
			patientName: rawEvent.patientName,
			patientId: targetPatientId,
			toothCode: targetToothCode,
			studyId: rawEvent.studyId,
			modality: rawEvent.modality || metadata.modality,
			thumbnailDataUri,
			previewReady: Boolean(thumbnailDataUri),
			windowCenter: metadata.windowCenter,
			windowWidth: metadata.windowWidth,
		};

		this.recentScans.unshift(event);
		if (this.recentScans.length > 50) {
			this.recentScans.pop();
		}

		for (const listener of this.scanListeners) {
			try {
				listener(event);
			} catch (err) {
				logger.error("[VisiographPacsWatcherService] Scan listener error:", err);
			}
		}

		if (typeof window !== "undefined" && (thumbnailDataUri || rawEvent.studyId)) {
			try {
				emitClinicEvent("visit:attach-photo", {
							url: thumbnailDataUri || rawEvent.filePath,
							name: targetToothCode ? `Рентген RVG: зуб ${targetToothCode}` : "Рентген RVG (без привязки к зубу)",
							toothNumber: targetToothCode || undefined,
							photoType: "xray",
							studyId: rawEvent.studyId,
						});
			} catch (dispatchErr) {
				logger.debug("[VisiographPacsWatcherService] Failed to dispatch attach-photo event", dispatchErr);
			}
		}

		return event;
	}

	/**
	 * Handles real-time WebSocket IMAGING_STUDY_INGESTED event from DicomStudyIngestService / VatechDirectBridge.
	 * Immediately (<50ms) maps into RadiographyScanEvent and dispatches to listeners for chairside doctor autonomy.
	 */
	public static handleWebSocketImagingIngested(payload: unknown): RadiographyScanEvent | null {
		if (!isPlainRecord(payload)) return null;
		const modalityStr = String(payload.modality ?? "").toLowerCase();
		const isIntraoral = modalityStr === "intraoral" || modalityStr === "io" || modalityStr === "rvg" || modalityStr === "periapical" || modalityStr === "bitewing";
		if (!isIntraoral) return null;

		const studyId = String(payload.studyId ?? payload.xrayScanId ?? "");
		if (!studyId) return null;

		const fileUrl = buildImagingStudyFileUrl(studyId);
		const patientId = typeof payload.patientId === "string" ? payload.patientId : this.activeConfig.activePatientId;
		const patientName = typeof payload.patientFullName === "string" ? payload.patientFullName : undefined;
		const title = typeof payload.title === "string" ? payload.title : `Снимок визиографа ${formatShortEntityCode(studyId, 8)}`;
		const toothCode = typeof payload.toothCode === "string" ? payload.toothCode : undefined;

		return this.dispatchScanEvent({
			filePath: fileUrl,
			fileName: `${title}.dcm`,
			patientId,
			patientName,
			toothCode,
			studyId,
			modality: "IO",
			thumbnailDataUri: fileUrl,
			detectedAt: new Date().toISOString(),
		});
	}

	/**
	 * Starts watching the local visiograph / PACS folder.
	 */
	public static async startWatching(
		folderPath?: string,
		options?: Partial<VisiographWatchConfig>,
	): Promise<{ success: boolean; error?: string }> {
		if (folderPath) {
			this.activeConfig = { ...this.activeConfig, folderPath };
		}
		if (options) {
			this.activeConfig = { ...this.activeConfig, ...options };
		}

		const targetFolder = this.activeConfig.folderPath;

		if (isDesktopApp()) {
			const result = await watchDesktopDicomFolder(targetFolder, "visiograph-pacs-watcher");
			if (!result.success) {
				return { success: false, error: result.error || "Не удалось запустить наблюдение за папкой снимков" };
			}

			if (!this.desktopUnsubscribe) {
				this.desktopUnsubscribe = subscribeDesktopDicomFiles((desktopEvent: DesktopDicomFileEvent) => {
					const parsedModality = parseRadiographyModality(desktopEvent.modality);
					this.dispatchScanEvent({
						filePath: desktopEvent.filePath,
						fileName: desktopEvent.fileName,
						fileSize: desktopEvent.fileSize,
						detectedAt: desktopEvent.detectedAt,
						patientName: desktopEvent.patientName,
						patientId: desktopEvent.patientId,
						toothCode: desktopEvent.toothCode,
						...(parsedModality ? { modality: parsedModality } : {}),
						thumbnailDataUri: desktopEvent.thumbnailDataUri ?? undefined,
					});
				});
			}

			this.isWatching = true;
			return { success: true };
		}

		// Web / browser mode
		this.isWatching = true;
		return { success: true };
	}

	/**
	 * Stops watching local folder.
	 */
	public static async stopWatching(): Promise<{ success: boolean }> {
		if (isDesktopApp() && this.activeConfig.folderPath) {
			await unwatchDesktopDicomFolder(this.activeConfig.folderPath);
		}

		if (this.desktopUnsubscribe) {
			this.desktopUnsubscribe();
			this.desktopUnsubscribe = null;
		}

		this.isWatching = false;
		return { success: true };
	}

	/**
	 * Checks if currently watching.
	 */
	public static isCurrentlyWatching(): boolean {
		return this.isWatching;
	}

	/**
	 * Clears recent scans state.
	 */
	public static clearRecentScans(): void {
		this.recentScans = [];
	}
}
