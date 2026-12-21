/**
 * radiologyExportService.ts — Клинический сервис экспорта снимков и протоколов радиодиагностики.
 *
 * Архитектурные стандарты:
 * - Мандат 8b: Sweet Spot 280–350 строк.
 * - Мандат 8e: Автономия врача (0 блокировок, автоматическая привязка к карте).
 * - Мандат 8n: Суверенитет соло-врача и малой клиники.
 */

import { generateUuidV7 } from "@dental/shared";
import { logger } from "../../utils/logger.js";
import { isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler.js";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders.js";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function mapViewKindToImagingStudyKind(
	viewKind?: ClinicalSnapshotPayload["viewKind"],
): "periapical" | "bitewing" | "opg" | "ceph" | "cbct" | "photo" | "other" {
	switch (viewKind) {
		case "bitewing":
			return "bitewing";
		case "panoramic_mpr":
			return "opg";
		case "tele_xray":
			return "ceph";
		case "mpr_axial":
		case "mpr_sagittal":
		case "mpr_coronal":
		case "visiograph_3d":
			return "cbct";
		case "periapical_2d":
			return "periapical";
		default:
			return "other";
	}
}
import { VISIOGRAPH_WINDOW_PRESETS, type VisiographWindowPreset } from "../dicom/VisiographWindowPresets.js";

export interface HighDpiCaptureOptions {
	pixelRatio?: number | undefined;
	contrast?: number | undefined;
	brightness?: number | undefined;
	invert?: boolean | undefined;
	mimeType?: "image/jpeg" | "image/png" | undefined;
	quality?: number | undefined;
	burnInHeader?: {
		patientId?: string | undefined;
		toothCode?: string | undefined;
		capturedAt?: string | undefined;
		finding?: string | undefined;
	} | undefined;
}

export interface ClinicalSnapshotPayload {
	patientId: string;
	imageDataUri: string;
	thumbnailDataUri?: string | undefined;
	viewKind?:
		| "mpr_axial"
		| "mpr_sagittal"
		| "mpr_coronal"
		| "panoramic_mpr"
		| "visiograph_3d"
		| "periapical_2d"
		| "bitewing"
		| "tele_xray"
		| undefined;
	fdiToothCode?: string | undefined;
	toothCode?: string | undefined;
	preset?: VisiographWindowPreset | undefined;
	nerveDistanceMm?: number | undefined;
	boneDensity?: { averageHU?: number; opticalDensity?: number; classification: string } | undefined;
	implantDetails?: { diameterMm: number; lengthMm: number; system?: string | undefined } | undefined;
	aiProtocolLog?: string | undefined;
	clinicalNote?: string | undefined;
	radiologicalFinding?: string | undefined;
	capturedAt?: string | undefined;
	exposureTimeSec?: number | undefined;
	exposureParameters?: {
		exposureTimeSec?: number | undefined;
		mAs?: number | undefined;
		kVp?: number | undefined;
		sensorType?: string | undefined;
	} | undefined;
	contrast?: number | undefined;
	brightness?: number | undefined;
	gamma?: number | undefined;
	sharpness?: number | undefined;
	calibration?: { scaleMmPerPx: number; referenceType?: string | undefined; referenceMm?: number | undefined } | undefined;
	measurements?: {
		rulers?: Array<{ label?: string | undefined; lengthMm: number }> | undefined;
		angles?: Array<{ label?: string | undefined; angleDeg: number; deviationFromVerticalDeg?: number | undefined }> | undefined;
		lesions?: Array<{ areaMm2: number; equivalentDiameterMm: number; classificationLabel: string; treatmentRecommendation?: string | undefined }> | undefined;
	} | undefined;
}

export interface ClinicalExportOutcome {
	success: boolean;
	scanId?: string | undefined;
	message: string;
	protocol043Text: string;
}

export function formatViewKindLabel(kind?: string): string {
	switch (kind) {
		case "mpr_axial":
			return "3D КЛКТ / Аксиальный срез (Axial MPR)";
		case "mpr_sagittal":
			return "3D КЛКТ / Сагиттальный срез (Sagittal MPR)";
		case "mpr_coronal":
			return "3D КЛКТ / Корональный срез (Coronal MPR)";
		case "panoramic_mpr":
			return "Панорамная томография (Curved Panoramic MPR / ОПТГ)";
		case "visiograph_3d":
			return "3D Визиография / Объемная реконструкция КЛКТ";
		case "periapical_2d":
			return "Прицельная 2D визиография (Периапикальный снимок)";
		case "bitewing":
			return "Интерпроксимальная визиография (Bitewing)";
		case "tele_xray":
			return "Телерентгенография ТРГ (Cephalometric)";
		default:
			return "Рентгенологическое исследование зубочелюстной системы";
	}
}

export function captureHighDpiCanvas(
	sourceCanvas: HTMLCanvasElement,
	options: HighDpiCaptureOptions = {},
): string {
	const pixelRatio = Math.max(1, options.pixelRatio ?? (typeof window !== "undefined" ? window.devicePixelRatio || 2 : 2));
	const contrast = options.contrast ?? 100;
	const brightness = options.brightness ?? 100;
	const invert = options.invert ?? false;
	const mimeType = options.mimeType ?? "image/jpeg";
	const quality = options.quality ?? 0.92;

	const srcW = sourceCanvas.width || 800;
	const srcH = sourceCanvas.height || 600;
	const scale = pixelRatio > 1 && srcW < 2400 ? pixelRatio : 1;
	const targetWidth = Math.round(srcW * scale);
	const targetHeight = Math.round(srcH * scale);

	if (typeof document === "undefined") return sourceCanvas.toDataURL(mimeType, quality);

	const canvas = document.createElement("canvas");
	canvas.width = targetWidth;
	canvas.height = targetHeight;
	const ctx = canvas.getContext("2d");
	if (!ctx) return sourceCanvas.toDataURL(mimeType, quality);

	ctx.imageSmoothingEnabled = true;
	ctx.imageSmoothingQuality = "high";

	const filterParts: string[] = [];
	if (contrast !== 100) filterParts.push(`contrast(${contrast}%)`);
	if (brightness !== 100) filterParts.push(`brightness(${brightness}%)`);
	if (invert) filterParts.push("invert(100%)");
	if (filterParts.length > 0) ctx.filter = filterParts.join(" ");

	ctx.drawImage(sourceCanvas, 0, 0, targetWidth, targetHeight);
	ctx.filter = "none";

	if (options.burnInHeader) {
		const { toothCode, capturedAt, finding } = options.burnInHeader;
		const barHeight = Math.max(26, Math.round(targetHeight * 0.05));
		ctx.fillStyle = "rgba(0, 0, 0, 0.78)";
		ctx.fillRect(0, targetHeight - barHeight, targetWidth, barHeight);
		ctx.fillStyle = "#ffffff";
		ctx.font = `bold ${Math.max(11, Math.round(barHeight * 0.42))}px sans-serif`;
		ctx.textBaseline = "middle";
		const dateStr = capturedAt ? new Date(capturedAt).toLocaleString("ru-RU") : new Date().toLocaleString("ru-RU");
		const toothStr = toothCode ? ` | Зуб № ${toothCode} (FDI)` : "";
		const findingStr = finding ? ` | ${finding}` : "";
		ctx.fillText(`DENTE · ${dateStr}${toothStr}${findingStr}`, 12, targetHeight - barHeight / 2);
	}
	return canvas.toDataURL(mimeType, quality);
}

export async function captureImageWithAdjustments(
	imageSource: HTMLImageElement | string,
	options: HighDpiCaptureOptions = {},
): Promise<string> {
	if (typeof document === "undefined") return typeof imageSource === "string" ? imageSource : imageSource.src;
	let img: HTMLImageElement;
	if (typeof imageSource === "string") {
		img = new Image();
		img.crossOrigin = "anonymous";
		await new Promise<void>((resolve, reject) => {
			img.onload = () => resolve();
			img.onerror = reject;
			img.src = imageSource;
		});
	} else {
		img = imageSource;
	}
	const canvas = document.createElement("canvas");
	canvas.width = img.naturalWidth || img.width || 800;
	canvas.height = img.naturalHeight || img.height || 600;
	const ctx = canvas.getContext("2d");
	if (!ctx) return typeof imageSource === "string" ? imageSource : imageSource.src;
	ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
	return captureHighDpiCanvas(canvas, options);
}

export async function createSnapshotThumbnail(
	source: string | HTMLCanvasElement,
	maxDimension = 200,
	quality = 0.85,
): Promise<string> {
	if (typeof document === "undefined") {
		return typeof source === "string" ? source : source.toDataURL("image/jpeg", quality);
	}

	let img: HTMLImageElement | HTMLCanvasElement;
	if (typeof source === "string") {
		const image = new Image();
		image.crossOrigin = "anonymous";
		await new Promise<void>((resolve, reject) => {
			image.onload = () => resolve();
			image.onerror = reject;
			image.src = source;
		});
		img = image;
	} else {
		img = source;
	}

	const srcW = "naturalWidth" in img ? img.naturalWidth || img.width || 800 : img.width || 800;
	const srcH = "naturalHeight" in img ? img.naturalHeight || img.height || 600 : img.height || 600;
	let w = srcW;
	let h = srcH;
	if (w > maxDimension || h > maxDimension) {
		if (w > h) { h = Math.round((h * maxDimension) / w); w = maxDimension; }
		else { w = Math.round((w * maxDimension) / h); h = maxDimension; }
	}

	const canvas = document.createElement("canvas");
	canvas.width = Math.max(1, w);
	canvas.height = Math.max(1, h);
	const ctx = canvas.getContext("2d");
	if (!ctx) return typeof source === "string" ? source : source.toDataURL("image/jpeg", quality);

	ctx.imageSmoothingEnabled = true;
	ctx.imageSmoothingQuality = "high";
	ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
	return canvas.toDataURL("image/jpeg", quality);
}

export function downloadSnapshotLocally(imageDataUri: string, filename = "mpr_snapshot.jpg"): void {
	if (typeof window === "undefined") return;
	const link = document.createElement("a");
	link.href = imageDataUri;
	link.download = filename;
	document.body.appendChild(link);
	link.click();
	document.body.removeChild(link);
}

export function buildForm043ProtocolText(payload: ClinicalSnapshotPayload): string {
	const lines: string[] = [];
	lines.push("--- ПРОТОКОЛ ЛУЧЕВОГО ОБСЛЕДОВАНИЯ И 3D-ПЛАНИРОВАНИЯ ---");
	const dateStr = payload.capturedAt ? new Date(payload.capturedAt).toLocaleString("ru-RU") : new Date().toLocaleString("ru-RU");
	lines.push(`Дата и время: ${dateStr}`);

	const tooth = payload.fdiToothCode || payload.toothCode;
	if (tooth) lines.push(`Область зуба (FDI): № ${tooth}`);
	if (payload.viewKind) lines.push(`Вид исследования: ${formatViewKindLabel(payload.viewKind)}`);

	const exp = payload.exposureParameters;
	const expTime = exp?.exposureTimeSec ?? payload.exposureTimeSec;
	if (exp || expTime !== undefined) {
		const expParts: string[] = [];
		if (expTime !== undefined) expParts.push(`Экспозиция: ${expTime.toFixed(2)} с`);
		if (exp?.kVp !== undefined) expParts.push(`Анодное напряжение: ${exp.kVp} кВ`);
		if (exp?.mAs !== undefined) expParts.push(`Ток/время: ${exp.mAs} мАс`);
		if (exp?.sensorType) expParts.push(`Датчик: ${exp.sensorType}`);
		if (expParts.length > 0) lines.push(`Параметры экспозиции: ${expParts.join(", ")}`);
	}

	const is3D = Boolean(payload.viewKind?.startsWith("mpr") || String(payload.viewKind ?? "") === "cbct");
	const preset = payload.preset ?? (is3D ? VISIOGRAPH_WINDOW_PRESETS.bone : undefined);
	if (preset) {
		lines.push(`Режим контрастирования: ${preset.label} (Окно WW: ${preset.windowWidth}, Уровень WL: ${preset.windowCenter})`);
	}

	if (payload.contrast !== undefined || payload.brightness !== undefined || payload.gamma !== undefined || payload.sharpness !== undefined) {
		const adj: string[] = [];
		if (payload.brightness !== undefined) adj.push(`Яркость: ${payload.brightness}%`);
		if (payload.contrast !== undefined) adj.push(`Контрастность: ${payload.contrast}%`);
		if (payload.gamma !== undefined) adj.push(`Гамма: ${payload.gamma.toFixed(2)}`);
		if (payload.sharpness !== undefined) adj.push(`Резкость (USM): ${payload.sharpness}%`);
		lines.push(`Пользовательская коррекция: ${adj.join(", ")}`);
	}

	if (payload.calibration) {
		const ref = payload.calibration.referenceType ? ` (${payload.calibration.referenceType}${payload.calibration.referenceMm ? ` ${payload.calibration.referenceMm} мм` : ""})` : "";
		lines.push(`Калибровка масштаба: 1 px = ${(payload.calibration.scaleMmPerPx ?? 0).toFixed(4)} мм${ref}`);
	}

	if (payload.measurements) {
		const { rulers = [], angles = [], lesions = [] } = payload.measurements;
		if (rulers.length > 0) lines.push(`Линейные замеры: ${rulers.map((r, i) => `${r.label || `L${i + 1}`}: ${(r.lengthMm ?? 0).toFixed(1)} мм`).join(", ")}`);
		if (angles.length > 0) lines.push(`Угловые измерения: ${angles.map((a, i) => `${a.label || `∠${i + 1}`}: ${(a.angleDeg ?? 0).toFixed(1)}°${a.deviationFromVerticalDeg !== undefined ? ` (наклон: ${(a.deviationFromVerticalDeg ?? 0).toFixed(1)}°)` : ""}`).join(", ")}`);
		if (lesions.length > 0) {
			for (let i = 0; i < lesions.length; i++) {
				const les = lesions[i];
				if (les) lines.push(`Очаг деструкции #${i + 1}: ${les.classificationLabel} — площадь: ${(les.areaMm2 ?? 0).toFixed(1)} мм² (экв. Ø: ${(les.equivalentDiameterMm ?? 0).toFixed(1)} мм)${les.treatmentRecommendation ? ` [Тактика: ${les.treatmentRecommendation}]` : ""}`);
			}
		}
	}

	if (payload.radiologicalFinding) lines.push(`Рентгенологическая картина: ${payload.radiologicalFinding}`);
	if (payload.boneDensity) {
		if (payload.boneDensity.averageHU !== undefined) {
			lines.push(`Плотность костной ткани (Misch): ${payload.boneDensity.classification} (среднее значение: ${Math.round(payload.boneDensity.averageHU)} HU)`);
		} else {
			const densityVal = payload.boneDensity.opticalDensity ?? 0;
			lines.push(`Оптическая плотность костной ткани: ${payload.boneDensity.classification} (интенсивность: ${Math.round(densityVal)})`);
		}
	}
	if (payload.implantDetails) lines.push(`Параметры планируемого имплантата: Ø ${(payload.implantDetails.diameterMm ?? 0).toFixed(1)} мм × L ${(payload.implantDetails.lengthMm ?? 0).toFixed(1)} мм${payload.implantDetails.system ? ` (Система: ${payload.implantDetails.system})` : ""}`);

	if (payload.nerveDistanceMm !== undefined && Number.isFinite(payload.nerveDistanceMm)) {
		const isDanger = payload.nerveDistanceMm < 2.0;
		lines.push(`Дистанция до нижнечелюстного канала (N. alveolaris inferior): ${payload.nerveDistanceMm.toFixed(1)} мм ${isDanger ? "[ВНИМАНИЕ: ОПАСНАЯ ЗОНА < 2.0 ММ! ВЫСОКИЙ РИСК ТРАВМАТИЗАЦИИ НЕРВА]" : "[Безопасный коридор ≥ 2.0 мм]"}`);
	}

	if (payload.aiProtocolLog) lines.push(`Заключение ИИ-анализа: ${payload.aiProtocolLog}`);
	if (payload.clinicalNote) lines.push(`Клинические примечания врача: ${payload.clinicalNote}`);
	lines.push("Снимок и протокол прикреплены к электронной медицинской карте (ЭМК).");
	return lines.join("\n");
}

export const buildClinicalVisitProtocolText = buildForm043ProtocolText;

export async function exportSnapshotToClinicalRecord(
	payload: ClinicalSnapshotPayload,
	authHeaders: Record<string, string> = {},
): Promise<ClinicalExportOutcome> {
	const protocol043 = buildForm043ProtocolText(payload);
	const tooth = payload.fdiToothCode || payload.toothCode;

	if (!payload.patientId || !UUID_REGEX.test(payload.patientId)) {
		return {
			success: false,
			message: "Пациент не выбран. Выберите сохранённого пациента для прикрепления снимка к медицинской карте.",
			protocol043Text: protocol043,
		};
	}

	if (!payload.imageDataUri || !payload.imageDataUri.startsWith("data:image/")) {
		return {
			success: false,
			message: "Не удалось получить графический снимок из области просмотра.",
			protocol043Text: protocol043,
		};
	}

	try {
		const summaryTitle = tooth
			? `Снимок зуба ${tooth} — Протокол лучевого исследования`
			: "Рентгенологический снимок — Протокол лучевого исследования";
		const res = await fetch("/api/imaging/studies", {
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
				...authHeaders,
			}),
			body: JSON.stringify({
				patientId: payload.patientId,
				imageBase64: payload.imageDataUri,
				title: summaryTitle,
				kind: mapViewKindToImagingStudyKind(payload.viewKind),
				sourceKind: "manual_upload",
				sourceName: `snapshot_${payload.viewKind || "xray"}_${tooth || "jaw"}`.slice(0, 160),
				toothCode: tooth || null,
				aiSummary: (protocol043 || summaryTitle).slice(0, 2000),
			}),
		});

		if (!res.ok) {
			let errText = "";
			try {
				errText = await res.text();
			} catch (readErr) {
				logger.warn("[radiologyExportService] Не удалось прочитать тело ошибки ответа сервера:", readErr);
			}
			logger.error(`[radiologyExportService] Ошибка сохранения снимка в карту (${res.status}): ${errText}`);
			return {
				success: false,
				message: `Сервер вернул ошибку (${res.status}) при сохранении снимка в медицинскую карту.`,
				protocol043Text: protocol043,
			};
		}

		const rawJson: unknown = unwrapApiEnvelope(await res.json());
		const scanId =
			isPlainRecord(rawJson) && typeof rawJson.id === "string"
				? rawJson.id
				: undefined;
		return {
			success: true,
			scanId,
			message: "Снимок и протокол лучевого обследования прикреплены к медицинской карте пациента.",
			protocol043Text: protocol043,
		};
	} catch (err) {
		logger.error("[radiologyExportService] Исключение при экспорте снимка:", err);
		return {
			success: false,
			message: "Сетевой сбой при отправке снимка в амбулаторную карту пациента.",
			protocol043Text: protocol043,
		};
	}
}
