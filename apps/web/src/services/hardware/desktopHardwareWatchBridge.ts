/**
 * desktopHardwareWatchBridge.ts — Typed Electron Watch Folder -> clinicEventBus Bridge (08P / 08N).
 *
 * Subscribes safely to `dente:dicom-file-detected` and `dente:hardware-file-detected`
 * exposed through `contextBridge` (`contextIsolation: true`), rejects unsafe paths/executables,
 * deduplicates paired channel deliveries by SHA-256 (bounded FIFO cache), and emits typed
 * `clinicEventBus` notifications (`radiology:xray-updated` / `odontogram:photo-captured`).
 */

import { emitClinicEvent } from "../../lib/clinicEventBus.js";
import {
	drainDesktopPendingWatchEvents,
	subscribeDesktopDicomFiles,
	subscribeDesktopHardwareFiles,
} from "../../native/desktop/twainAndDicomBridge.js";
import type {
	DesktopDicomFileEvent,
	DesktopHardwareFileEvent,
} from "../../native/desktop/types.js";
import { logger } from "../../utils/logger.js";

const MAX_SEEN_WATCH_KEYS = 256;

const BLOCKED_EXECUTABLE_NAMES = new Set(["autorun.inf", "desktop.ini", "thumbs.db"]);
const BLOCKED_EXECUTABLE_EXTS = new Set([
	".exe",
	".dll",
	".sys",
	".drv",
	".bat",
	".cmd",
	".ps1",
	".psm1",
	".vbs",
	".vbe",
	".js",
	".jse",
	".wsf",
	".wsh",
	".msi",
	".msp",
	".scr",
	".com",
	".cpl",
	".hta",
	".reg",
]);

export type DesktopWatchRejectionCode =
	| "INVALID_PAYLOAD"
	| "PATH_TRAVERSAL_REJECTED"
	| "UNC_PATH_REJECTED"
	| "EXECUTABLE_BLOCKED";

export interface DesktopWatchRejection {
	readonly code: DesktopWatchRejectionCode;
	readonly reason: string;
	readonly fileName?: string | undefined;
	readonly channel: "dicom" | "hardware";
}

export interface DesktopWatchBridgeEvent {
	readonly source: "electron-watch-folder";
	readonly channel: "dicom" | "hardware";
	readonly targetBusEvent: "radiology:xray-updated" | "odontogram:photo-captured";
	readonly callbackId?: string | undefined;
	readonly filePath: string;
	readonly fileName: string;
	readonly fileSize: number;
	readonly sha256?: string | undefined;
	readonly patientId?: string | undefined;
	readonly toothCode?: string | undefined;
	readonly vendor?: string | undefined;
	readonly modality?: string | undefined;
	readonly fileCategory?: string | undefined;
	readonly photoProtocolSlot?: DesktopHardwareFileEvent["photoProtocolSlot"] | undefined;
	readonly previewStatus?: string | undefined;
	readonly hasRawData?: boolean | undefined;
	readonly detectedAt: string;
}

export interface DesktopHardwareWatchBridgeOptions {
	readonly onFileDetected?: ((event: DesktopWatchBridgeEvent) => void) | undefined;
	readonly onRejected?: ((rejection: DesktopWatchRejection) => void) | undefined;
}

function getFileBaseName(raw: string): string {
	const normalized = raw.replace(/\\/g, "/");
	const idx = normalized.lastIndexOf("/");
	return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

function getLowerExtension(fileName: string): string {
	const base = getFileBaseName(fileName).toLowerCase();
	const dotIdx = base.lastIndexOf(".");
	return dotIdx >= 0 ? base.slice(dotIdx) : "";
}

function hasPathTraversal(candidate: string): boolean {
	if (/%(?:2e|2f|5c|00)/i.test(candidate)) return true;
	const segments = candidate.replace(/\\/g, "/").split("/");
	return segments.includes("..");
}

function isBlockedExecutable(fileName: string): boolean {
	const base = getFileBaseName(fileName).toLowerCase();
	if (!base) return false;
	if (BLOCKED_EXECUTABLE_NAMES.has(base)) return true;
	return BLOCKED_EXECUTABLE_EXTS.has(getLowerExtension(base));
}

function isValidEventRecord(
	raw: unknown,
): raw is DesktopDicomFileEvent & Partial<DesktopHardwareFileEvent> {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
	const filePath = Reflect.get(raw, "filePath");
	const fileName = Reflect.get(raw, "fileName");
	const fileSize = Reflect.get(raw, "fileSize");
	if (typeof filePath !== "string" || typeof fileName !== "string") return false;
	if (typeof fileSize !== "number" || !Number.isFinite(fileSize) || fileSize < 0) return false;
	return true;
}

export function validateDesktopWatchEvent(
	raw: unknown,
	channel: "dicom" | "hardware",
):
	| { readonly ok: true; readonly event: DesktopWatchBridgeEvent }
	| { readonly ok: false; readonly rejection: DesktopWatchRejection } {
	if (!isValidEventRecord(raw)) {
		return {
			ok: false,
			rejection: {
				code: "INVALID_PAYLOAD",
				reason: "Событие мониторинга папки содержит некорректные поля",
				channel,
			},
		};
	}

	const filePath = raw.filePath.trim();
	const fileName = raw.fileName.trim();
	if (!filePath || !fileName) {
		return {
			ok: false,
			rejection: {
				code: "INVALID_PAYLOAD",
				reason: "Пустой путь или имя файла в событии мониторинга",
				channel,
			},
		};
	}

	if (filePath.includes("\0") || fileName.includes("\0")) {
		return {
			ok: false,
			rejection: {
				code: "PATH_TRAVERSAL_REJECTED",
				reason: "Обнаружен недопустимый нулевой символ в пути файла",
				fileName,
				channel,
			},
		};
	}

	if (/^(?:\\\\|\/\/)/.test(filePath) || /^(?:\\\\|\/\/)/.test(fileName)) {
		return {
			ok: false,
			rejection: {
				code: "UNC_PATH_REJECTED",
				reason: "Сетевые UNC-пути заблокированы в событиях мониторинга",
				fileName,
				channel,
			},
		};
	}

	if (hasPathTraversal(filePath) || hasPathTraversal(fileName)) {
		return {
			ok: false,
			rejection: {
				code: "PATH_TRAVERSAL_REJECTED",
				reason: "Путь файла содержит переход '..' или экранированную подмену",
				fileName,
				channel,
			},
		};
	}

	if (isBlockedExecutable(fileName) || isBlockedExecutable(filePath)) {
		return {
			ok: false,
			rejection: {
				code: "EXECUTABLE_BLOCKED",
				reason: "Исполняемые и служебные файлы заблокированы политикой безопасности",
				fileName,
				channel,
			},
		};
	}

	const isPhoto =
		raw.fileCategory === "photo" ||
		raw.modality === "PHOTO" ||
		Boolean(raw.photoProtocolSlot);
	const targetBusEvent: DesktopWatchBridgeEvent["targetBusEvent"] = isPhoto
		? "odontogram:photo-captured"
		: "radiology:xray-updated";

	const event: DesktopWatchBridgeEvent = {
		source: "electron-watch-folder",
		channel,
		targetBusEvent,
		...(raw.callbackId !== undefined ? { callbackId: raw.callbackId } : {}),
		filePath,
		fileName,
		fileSize: raw.fileSize,
		...(raw.sha256 !== undefined ? { sha256: raw.sha256 } : {}),
		...(raw.patientId !== undefined ? { patientId: raw.patientId } : {}),
		...(raw.toothCode !== undefined ? { toothCode: raw.toothCode } : {}),
		...(raw.vendor !== undefined ? { vendor: raw.vendor } : {}),
		...(raw.modality !== undefined ? { modality: raw.modality } : {}),
		...(raw.fileCategory !== undefined ? { fileCategory: raw.fileCategory } : {}),
		...(raw.photoProtocolSlot !== undefined
			? { photoProtocolSlot: raw.photoProtocolSlot }
			: {}),
		...(raw.previewStatus !== undefined ? { previewStatus: raw.previewStatus } : {}),
		...(raw.hasRawData !== undefined ? { hasRawData: raw.hasRawData } : {}),
		detectedAt:
			typeof raw.detectedAt === "string" && raw.detectedAt.trim().length > 0
				? raw.detectedAt
				: new Date().toISOString(),
	};

	return { ok: true, event };
}

function buildDedupeKey(event: DesktopWatchBridgeEvent): string {
	if (event.sha256 && event.sha256.trim().length > 0) {
		return `sha256:${event.sha256.trim().toLowerCase()}`;
	}
	return `file:${event.filePath}|${event.fileSize}|${event.detectedAt}`;
}

/**
 * Attaches typed listeners for Electron Watch Folder channels (`dente:dicom-file-detected`
 * and `dente:hardware-file-detected`) and forwards validated, deduplicated events onto
 * `clinicEventBus`. Safe no-op in pure browser mode. Returns an idempotent unsubscribe.
 */
export function attachDesktopHardwareWatchBridge(
	options?: DesktopHardwareWatchBridgeOptions,
): () => void {
	let disposed = false;
	const seenKeys = new Map<string, number>();

	const rememberKey = (key: string): boolean => {
		if (seenKeys.has(key)) return false;
		if (seenKeys.size >= MAX_SEEN_WATCH_KEYS) {
			const oldest = seenKeys.keys().next().value;
			if (oldest !== undefined) seenKeys.delete(oldest);
		}
		seenKeys.set(key, Date.now());
		return true;
	};

	const handleIncoming = (raw: unknown, channel: "dicom" | "hardware"): void => {
		if (disposed) return;
		const validated = validateDesktopWatchEvent(raw, channel);
		if (!validated.ok) {
			logger.warn("[desktopHardwareWatchBridge] rejected watch event", validated.rejection);
			options?.onRejected?.(validated.rejection);
			return;
		}
		const event = validated.event;
		if (!rememberKey(buildDedupeKey(event))) {
			return;
		}
		logger.info("[desktopHardwareWatchBridge] watch file detected", {
			channel: event.channel,
			targetBusEvent: event.targetBusEvent,
			fileName: event.fileName,
			fileSize: event.fileSize,
			vendor: event.vendor,
			modality: event.modality,
			previewStatus: event.previewStatus,
		});
		if (event.targetBusEvent === "odontogram:photo-captured") {
			emitClinicEvent("odontogram:photo-captured", event);
		} else {
			emitClinicEvent("radiology:xray-updated", event);
		}
		options?.onFileDetected?.(event);
	};

	const unsubDicom = subscribeDesktopDicomFiles((ev) => {
		handleIncoming(ev, "dicom");
	});
	const unsubHardware = subscribeDesktopHardwareFiles((ev) => {
		handleIncoming(ev, "hardware");
	});

	void drainDesktopPendingWatchEvents()
		.then((drained) => {
			if (disposed) return;
			if (drained.droppedOverflow > 0) {
				logger.warn("[desktopHardwareWatchBridge] dropped oldest pending watch events", {
					droppedOverflow: drained.droppedOverflow,
				});
			}
			for (const queuedEvent of drained.events) {
				handleIncoming(queuedEvent, "hardware");
			}
		})
		.catch((err: unknown) => {
			logger.warn("[desktopHardwareWatchBridge] pending watch drain failed", {
				error: err instanceof Error ? err.message : String(err),
			});
		});

	return () => {
		if (disposed) return;
		disposed = true;
		seenKeys.clear();
		unsubDicom();
		unsubHardware();
	};
}
