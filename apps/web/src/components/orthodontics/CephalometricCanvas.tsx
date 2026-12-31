/**
 * @dental/web/components/orthodontics/CephalometricCanvas.tsx
 *
 * Интерактивный холст боковой рентгенограммы ТРГ и анатомических ориентиров (DEF-ORTHO-01, Мандаты 8b, 8e, 8am).
 * Поддерживает:
 * 1. Реальный рендеринг рентгенограммы ТРГ (<img> с сохранением пропорций и аппаратными фильтрами).
 * 2. Интерактивный SVG-оверлей плоскостей (FH, SN, Ba-N, NA, NB, Y-axis, MP, резцы).
 * 3. 16 анатомических точек (S, N, A, B, Pog, Gn, Me, Go, Ba, Pt, Or, Po, U1t, U1a, L1t, L1a)
 *    с поддержкой Pointer / Touch Drag-and-Drop перемещения координат [x, y].
 * 4. Дропзона для загрузки снимка ТРГ (DICOM/JPG/PNG).
 */

import React, { useState, useRef, useCallback, useEffect } from "react";
import { ZoomIn, ZoomOut, RotateCcw, Ruler, Hand } from "lucide-react";
import { DenteButton } from "../ui/DenteButton";
import { DenteFileDropzone } from "../ui/DenteFileDropzone";
import { showToast } from "../GlobalToast";
import { DARKROOM_TOKEN_SCOPE } from "../imaging/darkroomTokens";
import { resolveOcclusalPlane } from "./cephalometric/cephalometricEngine";
import {
	TRG_MAX_MM_PER_PIXEL,
	TRG_MIN_MM_PER_PIXEL,
	calibrateTrgByRulerPoints,
	detectTrgRulerTicks,
	validateTrgImageSuitability,
} from "../radiology/cephModal/trgImageCalibration";
import {
	extractEmbeddedImagesFromPdfAsync,
	PDF_DEFAULT_MAX_BYTES,
} from "../radiology/mpr/pdfEmbeddedImageExtractor";
import { logger } from "../../utils/logger";

export type XrayFilterMode = "normal" | "invert" | "contrast" | "bone_enhance";
export const SAMPLE_TRG_CEPHALOGRAM_URL = "/radiology/sample_trg_cephalogram.jpg";

export interface PointCoord {
	x: number;
	y: number;
}

export interface CephalometricCanvasProps {
	readonly imageUrl?: string | null | undefined;
	readonly landmarks?: Record<string, PointCoord> | undefined;
	readonly onLandmarkChange?: ((id: string, pt: PointCoord) => void) | undefined;
	readonly onRemoveLandmark?: ((id: string) => void) | undefined;
	readonly activeTargetKey?: string | null | undefined;
	readonly onSelectTargetKey?: ((key: string | null) => void) | undefined;
	readonly onImageUpload?: ((url: string) => void) | undefined;
	readonly filterMode?: XrayFilterMode | undefined;
	readonly onFilterModeChange?: ((mode: XrayFilterMode) => void) | undefined;
	readonly brightness?: number | undefined;
	readonly contrast?: number | undefined;
	readonly showPolygon?: boolean | undefined;
	readonly onTogglePolygon?: (() => void) | undefined;
	readonly showPlanes?: boolean | undefined;
	readonly onTogglePlanes?: (() => void) | undefined;
	readonly showLabels?: boolean | undefined;
	readonly onToggleLabels?: (() => void) | undefined;
	readonly scaleMmPerPixel?: number | undefined;
	readonly onScaleChange?: ((scale: number) => void) | undefined;
	readonly onLoadPreset?: (() => void) | undefined;
	readonly onResetLandmarks?: (() => void) | undefined;
	readonly onRunAiAutoPlacement?: (() => void) | undefined;
	readonly isAiInferring?: boolean | undefined;
	readonly aiBackendBadge?: string | undefined;
	readonly aiBackendLabel?: string | undefined;
	readonly aiBackendPref?: string | undefined;
	readonly onChangeAiBackendPref?: ((pref: string) => void) | undefined;
	readonly aiInferenceStats?: unknown;
	readonly darkroom?: boolean | undefined;
	readonly children?: React.ReactNode | undefined;
	readonly className?: string | undefined;
}

const LANDMARK_DISPLAY_LABELS: Readonly<Record<string, string>> = {
	Pog_prime: "Pog'",
};

const LANDMARK_COLORS: Record<string, string> = {
	S: "var(--primary)",
	N: "var(--primary)",
	Or: "var(--primary)",
	Po: "var(--primary)",
	ANS: "var(--primary)",
	PNS: "var(--primary)",
	A: "var(--primary)",
	B: "var(--primary)",
	Pog: "var(--primary)",
	Gn: "var(--primary)",
	Me: "var(--primary)",
	Go: "var(--primary)",
	Ba: "var(--primary)",
	Ar: "var(--primary)",
	Pt: "var(--primary)",
	Prn: "#f43f5e",
	Ls: "#f43f5e",
	Li: "#f43f5e",
	Pog_prime: "#f43f5e",
	U1t: "#22c55e",
	U1a: "#22c55e",
	L1t: "#22c55e",
	L1a: "#22c55e",
	U1T: "#22c55e",
	U1A: "#22c55e",
	L1T: "#22c55e",
	L1A: "#22c55e",
};

export const CephalometricCanvas: React.FC<CephalometricCanvasProps> = ({
	imageUrl,
	landmarks = {},
	onLandmarkChange,
	onRemoveLandmark,
	activeTargetKey,
	onSelectTargetKey,
	onImageUpload,
	filterMode = "normal",
	brightness = 100,
	contrast = 100,
	showPolygon = true,
	showPlanes = true,
	showLabels = true,
	scaleMmPerPixel,
	onScaleChange,
	darkroom = false,
	children,
	className,
}) => {
	const containerRef = useRef<HTMLDivElement>(null);
	const svgRef = useRef<SVGSVGElement>(null);
	const imgRef = useRef<HTMLImageElement>(null);

	const [draggingKey, setDraggingKey] = useState<string | null>(null);
	const [zoom, setZoom] = useState<number>(1);
	const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
	const [isPanning, setIsPanning] = useState<boolean>(false);
	const [panStart, setPanStart] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
	const [isHandToolActive, setIsHandToolActive] = useState<boolean>(false);

	// SEV-2-03: Реальные габариты снимка для исключения геометрического дрифта SVG
	const [imageDimensions, setImageDimensions] = useState<{ width: number; height: number }>({ width: 800, height: 800 });
	const [imageLoadError, setImageLoadError] = useState<boolean>(false);

	useEffect(() => {
		setImageLoadError(false);
	}, [imageUrl]);

	// Двухточечная калибровка линейки (DEF-ORTHO-05, 10/50 мм)
	const [isCalibrating, setIsCalibrating] = useState<boolean>(false);
	const [calibPoint1, setCalibPoint1] = useState<PointCoord>({ x: 120, y: 700 });
	const [calibPoint2, setCalibPoint2] = useState<PointCoord>({ x: 453, y: 700 }); // ~333px = 50mm
	const [calibDistanceMm, setCalibDistanceMm] = useState<number>(50);
	const [calibErrorRu, setCalibErrorRu] = useState<string | null>(null);
	const [detectedTicks, setDetectedTicks] = useState<{
		readonly tickStepPx: number;
		readonly tickCount: number;
		readonly confidence01: number;
	} | null>(null);
	const [draggingCalib, setDraggingCalib] = useState<"p1" | "p2" | null>(null);
	const activeObjectUrlRef = useRef<string | null>(null);

	useEffect(() => {
		setDetectedTicks(null);
	}, [imageUrl]);

	useEffect(() => {
		return () => {
			if (activeObjectUrlRef.current && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
				URL.revokeObjectURL(activeObjectUrlRef.current);
				activeObjectUrlRef.current = null;
			}
		};
	}, []);

	const calibPixelDist = Math.hypot(calibPoint2.x - calibPoint1.x, calibPoint2.y - calibPoint1.y);
	const calibPreview = calibrateTrgByRulerPoints({
		imageWidthPx: imageDimensions.width,
		imageHeightPx: imageDimensions.height,
		p1: calibPoint1,
		p2: calibPoint2,
		knownLengthMm: calibDistanceMm,
		allowOutsideBounds: true,
	});
	const calculatedScale = calibPreview.ok ? calibPreview.mmPerPixel : scaleMmPerPixel;

	const handleApplyCalibration = () => {
		const check = calibrateTrgByRulerPoints({
			imageWidthPx: imageDimensions.width,
			imageHeightPx: imageDimensions.height,
			p1: calibPoint1,
			p2: calibPoint2,
			knownLengthMm: calibDistanceMm,
		});
		if (!check.ok) {
			setCalibErrorRu(`${check.titleRu} ${check.hintRu}`.trim());
			showToast(check.titleRu, "warning");
			return;
		}
		setCalibErrorRu(null);
		setDetectedTicks(null);
		if (onScaleChange) {
			onScaleChange(Math.round(check.mmPerPixel * 10000) / 10000);
		}
		showToast(check.summaryRu, "success");
		setIsCalibrating(false);
	};

	const handleDetectRulerTicks = () => {
		const img = imgRef.current;
		if (!img || !img.naturalWidth || !img.naturalHeight) {
			const msg = "Сначала дождитесь загрузки снимка ТРГ.";
			setDetectedTicks(null);
			setCalibErrorRu(msg);
			showToast(msg, "warning");
			return;
		}
		const pad = 16;
		const cropX = Math.max(0, Math.floor(Math.min(calibPoint1.x, calibPoint2.x) - pad));
		const cropY = Math.max(0, Math.floor(Math.min(calibPoint1.y, calibPoint2.y) - pad));
		const cropRight = Math.min(img.naturalWidth, Math.ceil(Math.max(calibPoint1.x, calibPoint2.x) + pad));
		const cropBottom = Math.min(img.naturalHeight, Math.ceil(Math.max(calibPoint1.y, calibPoint2.y) + pad));
		const cropW = cropRight - cropX;
		const cropH = cropBottom - cropY;
		if (cropW < 2 || cropH < 2) {
			const msg = "Переместите точки линейки внутрь снимка и попробуйте снова.";
			setDetectedTicks(null);
			setCalibErrorRu(msg);
			showToast(msg, "warning");
			return;
		}

		const canvas = document.createElement("canvas");
		canvas.width = cropW;
		canvas.height = cropH;
		const ctx = canvas.getContext("2d", { willReadFrequently: true });
		if (!ctx) {
			const msg = "Не удалось прочитать область линейки. Настройте масштаб вручную по двум точкам.";
			setDetectedTicks(null);
			setCalibErrorRu(msg);
			showToast(msg, "warning");
			return;
		}

		let imageData: ImageData;
		try {
			ctx.drawImage(img, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
			imageData = ctx.getImageData(0, 0, cropW, cropH);
		} catch (err: unknown) {
			logger.warn("[CephalometricCanvas] Unable to read ruler region pixels", err);
			const msg = "Не удалось прочитать пиксели линейки. Загрузите снимок файлом с диска или укажите масштаб вручную.";
			setDetectedTicks(null);
			setCalibErrorRu(msg);
			showToast(msg, "warning");
			return;
		}

		const res = detectTrgRulerTicks(
			{ width: cropW, height: cropH, data: imageData.data, channels: 4 },
			{ x: calibPoint1.x - cropX, y: calibPoint1.y - cropY },
			{ x: calibPoint2.x - cropX, y: calibPoint2.y - cropY },
		);
		if (!res.ok) {
			setDetectedTicks(null);
			setCalibErrorRu(res.reasonRu);
			showToast(res.reasonRu, "warning");
			return;
		}

		setCalibErrorRu(null);
		setDetectedTicks({
			tickStepPx: res.tickStepPx,
			tickCount: res.tickCount,
			confidence01: res.confidence01,
		});
		const stepLabel = res.tickStepPx.toFixed(1).replace(".", ",");
		showToast(`Найдено ${res.tickCount} делений · шаг ${stepLabel} пикс.`, "success");
	};

	const handleApplyDetectedTickAs1Mm = () => {
		if (!detectedTicks || !Number.isFinite(detectedTicks.tickStepPx) || detectedTicks.tickStepPx <= 0) return;
		const mmPerPx = 1 / detectedTicks.tickStepPx;
		if (!Number.isFinite(mmPerPx) || mmPerPx < TRG_MIN_MM_PER_PIXEL || mmPerPx > TRG_MAX_MM_PER_PIXEL) {
			setCalibErrorRu("Шаг между делениями выходит за допустимый масштаб снимка. Сверьте цену деления линейки.");
			return;
		}
		setCalibErrorRu(null);
		const rounded = Math.round(mmPerPx * 10000) / 10000;
		if (onScaleChange) {
			onScaleChange(rounded);
		}
		showToast(`Масштаб: ${rounded.toFixed(3).replace(".", ",")} мм/пикс. (1 деление = 1 мм)`, "success");
		setIsCalibrating(false);
	};

	// DEF-ORTHO-SEV2-01: Начало панорамирования (Hand tool, Middle click, Space, Alt)
	const handlePointerDown = (e: React.PointerEvent) => {
		if (draggingKey || draggingCalib) return;
		if (e.button === 1 || isHandToolActive || e.altKey) {
			e.preventDefault();
			e.stopPropagation();
			(e.currentTarget as Element).setPointerCapture(e.pointerId);
			setIsPanning(true);
			setPanStart({ x: e.clientX - pan.x, y: e.clientY - pan.y });
		}
	};

	// DEF-ORTHO-SEV2-01: Плавное зумирование колесом мыши (Wheel zoom)
	const handleWheel = (e: React.WheelEvent) => {
		e.preventDefault();
		const zoomFactor = e.deltaY < 0 ? 1.15 : 0.85;
		setZoom((prev) => Math.min(3.5, Math.max(0.4, Number((prev * zoomFactor).toFixed(2)))));
	};

	const touchStartDistRef = useRef<number | null>(null);
	const touchStartZoomRef = useRef<number>(1);

	// Сенсорный жест двух пальцев (Apple HIG Pinch-to-Zoom)
	const handleTouchStart = (e: React.TouchEvent) => {
		if (e.touches.length === 2) {
			const t1 = e.touches[0];
			const t2 = e.touches[1];
			if (t1 && t2) {
				touchStartDistRef.current = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
				touchStartZoomRef.current = zoom;
			}
		}
	};

	const handleTouchMove = (e: React.TouchEvent) => {
		if (e.touches.length === 2 && touchStartDistRef.current !== null && touchStartDistRef.current > 0) {
			const t1 = e.touches[0];
			const t2 = e.touches[1];
			if (t1 && t2) {
				const currentDist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
				const ratio = currentDist / touchStartDistRef.current;
				const nextZoom = Math.min(3.5, Math.max(0.4, Number((touchStartZoomRef.current * ratio).toFixed(2))));
				setZoom(nextZoom);
			}
		}
	};

	const handleTouchEnd = (e: React.TouchEvent) => {
		if (e.touches.length < 2) {
			touchStartDistRef.current = null;
		}
	};

	// CSS-фильтры рентгенограммы
	const getFilterStyle = (): string => {
		const parts: string[] = [];
		if (filterMode === "invert") parts.push("invert(100%)");
		if (filterMode === "contrast") parts.push("contrast(160%) brightness(110%)");
		if (filterMode === "bone_enhance") parts.push("contrast(180%) brightness(120%) grayscale(100%)");
		if (brightness !== 100) parts.push(`brightness(${brightness}%)`);
		if (contrast !== 100) parts.push(`contrast(${contrast}%)`);
		return parts.length > 0 ? parts.join(" ") : "none";
	};

	// Перевод координат экрана в систему координат SVG (0..800 x 0..800)
	const getSvgCoords = useCallback((clientX: number, clientY: number): PointCoord | null => {
		if (!svgRef.current) return null;
		const pt = svgRef.current.createSVGPoint();
		pt.x = clientX;
		pt.y = clientY;
		const ctm = svgRef.current.getScreenCTM();
		if (!ctm) return null;
		const inverted = ctm.inverse();
		const svgPt = pt.matrixTransform(inverted);
		return { x: Math.round(svgPt.x), y: Math.round(svgPt.y) };
	}, []);

	// Обработка начала драга точки
	const handlePointerDownPoint = (e: React.PointerEvent, key: string) => {
		e.stopPropagation();
		(e.target as Element).setPointerCapture(e.pointerId);
		setDraggingKey(key);
		if (onSelectTargetKey) {
			onSelectTargetKey(key);
		}
	};

	// Обработка перемещения точки и панорамирования
	const handlePointerMove = (e: React.PointerEvent) => {
		if (draggingCalib) {
			const coords = getSvgCoords(e.clientX, e.clientY);
			if (coords) {
				if (draggingCalib === "p1") setCalibPoint1(coords);
				if (draggingCalib === "p2") setCalibPoint2(coords);
			}
			return;
		}

		if (draggingKey && onLandmarkChange) {
			const coords = getSvgCoords(e.clientX, e.clientY);
			if (coords) {
				onLandmarkChange(draggingKey, coords);
			}
			return;
		}

		if (isPanning) {
			setPan({
				x: e.clientX - panStart.x,
				y: e.clientY - panStart.y,
			});
		}
	};

	// Обработка отпускания точки и окончания панорамирования
	const handlePointerUp = (e: React.PointerEvent) => {
		if (draggingCalib) {
			try {
				(e.target as Element).releasePointerCapture(e.pointerId);
			} catch (err: unknown) {
				logger.debug("[CephalometricCanvas] Calibration releasePointerCapture skipped:", err);
			}
			setDraggingCalib(null);
		}
		if (draggingKey) {
			try {
				(e.target as Element).releasePointerCapture(e.pointerId);
			} catch (err: unknown) {
				logger.debug("[CephalometricCanvas] Landmark releasePointerCapture skipped:", err);
			}
			setDraggingKey(null);
		}
		if (isPanning) {
			try {
				(e.currentTarget as Element).releasePointerCapture(e.pointerId);
			} catch (err: unknown) {
				logger.debug("[CephalometricCanvas] Pan releasePointerCapture skipped:", err);
			}
			setIsPanning(false);
		}
	};

	// Клик по холсту для расстановки активного ориентира
	const handleCanvasClick = (e: React.MouseEvent) => {
		if (draggingKey || isPanning || draggingCalib || isHandToolActive) return;
		if (activeTargetKey && onLandmarkChange) {
			const coords = getSvgCoords(e.clientX, e.clientY);
			if (coords) {
				onLandmarkChange(activeTargetKey, coords);
			}
		}
	};

	// Загрузка файла через input или DnD (включая безопасное извлечение снимка из PDF)
	const handleFileSelect = (file: File) => {
		const isPdf =
			file.type === "application/pdf" || /\.pdf$/i.test(file.name.trim());
		if (isPdf) {
			if (file.size > PDF_DEFAULT_MAX_BYTES) {
				const maxMb = Math.max(1, Math.round(PDF_DEFAULT_MAX_BYTES / (1024 * 1024)));
				showToast(
					`Файл PDF слишком большой (предел ${maxMb} МБ). Сохраните снимок отдельной картинкой PNG или JPEG.`,
					"error",
				);
				return;
			}
			void (async () => {
				try {
					const buf = await file.arrayBuffer();
					const extracted = await extractEmbeddedImagesFromPdfAsync(buf, {
						maxBytes: PDF_DEFAULT_MAX_BYTES,
					});
					if (!extracted.ok) {
						showToast(`${extracted.titleRu} ${extracted.hintRu}`.trim(), "error");
						return;
					}
					const firstImage = extracted.images[0];
					if (!firstImage) {
						showToast("В выбранном PDF не найдены встроенные снимки.", "warning");
						return;
					}
					const copied = firstImage.bytes.slice();
					const blob = new Blob([copied], { type: firstImage.mimeType });
					if (activeObjectUrlRef.current && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
						URL.revokeObjectURL(activeObjectUrlRef.current);
					}
					const nextUrl = URL.createObjectURL(blob);
					activeObjectUrlRef.current = nextUrl;
					onImageUpload?.(nextUrl);
				} catch (err: unknown) {
					logger.warn("[CephalometricCanvas] PDF image extraction failed:", err);
					showToast("Не удалось открыть PDF со снимком. Проверьте файл или сохраните снимок в PNG/JPEG.", "error");
				}
			})();
			return;
		}
		const reader = new FileReader();
		reader.onload = () => {
			if (typeof reader.result === "string" && onImageUpload) {
				onImageUpload(reader.result);
			}
		};
		reader.onerror = () => {
			logger.warn("[CephalometricCanvas] FileReader failed for TRG file", reader.error);
			showToast("Не удалось прочитать файл снимка ТРГ. Попробуйте выбрать его снова.", "error");
		};
		reader.readAsDataURL(file);
	};

	const handleDrop = (e: React.DragEvent) => {
		e.preventDefault();
		if (e.dataTransfer.files && e.dataTransfer.files[0]) {
			handleFileSelect(e.dataTransfer.files[0]);
		}
	};

	// Получение точки с поддержкой регистра (U1t / U1T, L1a / L1A)
	const getPt = (key: string): PointCoord | undefined => {
		return landmarks[key] || landmarks[key.toLowerCase()] || landmarks[key.toUpperCase()];
	};

	// Ключевые анатомические плоскости (DEF-ORTHO-01)
	const pS = getPt("S");
	const pN = getPt("N");
	const pPo = getPt("Po");
	const pOr = getPt("Or");
	const pBa = getPt("Ba") || getPt("Po");
	const pA = getPt("A");
	const pB = getPt("B");
	const pPog = getPt("Pog");
	const pGn = getPt("Gn") || pPog;
	const pMe = getPt("Me");
	const pGo = getPt("Go");
	const pANS = getPt("ANS");
	const pPNS = getPt("PNS");
	const pPrn = getPt("Prn");
	const pLs = getPt("Ls");
	const pLi = getPt("Li");
	const pPogPrime = getPt("Pog_prime") || getPt("Pog");
	const pU1t = getPt("U1t") || getPt("U1T");
	const pU1a = getPt("U1a") || getPt("U1A");
	const pL1t = getPt("L1t") || getPt("L1T");
	const pL1a = getPt("L1a") || getPt("L1A");

	const stageViewport = (
		<div
			className={`relative w-full ${darkroom ? "aspect-[800/560] max-h-[215px] sm:max-h-none" : "h-full"} overflow-hidden flex items-center justify-center ${
				isHandToolActive ? (isPanning ? "cursor-grabbing" : "cursor-grab") : ""
			}`}
			onDrop={handleDrop}
			onDragOver={(e) => e.preventDefault()}
			onPointerDown={handlePointerDown}
			onPointerMove={handlePointerMove}
			onPointerUp={handlePointerUp}
			onPointerLeave={() => {
				if (isPanning) setIsPanning(false);
			}}
			onTouchStart={handleTouchStart}
			onTouchMove={handleTouchMove}
			onTouchEnd={handleTouchEnd}
			onTouchCancel={handleTouchEnd}
			onWheel={handleWheel}
		>
			{!imageUrl ? (
				<DenteFileDropzone
					testId="ceph-dropzone"
					accept="image/*,.dcm,.pdf,application/pdf"
					showImagePreviews={false}
					title="Для проведения цефалометрического анализа требуется реальный рентгеновский снимок"
					description="Загрузите или перетащите файл боковой ТРГ (DICOM, PDF, TIFF, JPG, PNG)"
					selectLabel="Выбрать снимок ТРГ"
					onFilesSelected={(files) => {
						if (files[0]) handleFileSelect(files[0]);
					}}
					className="m-4 max-w-md"
				/>
			) : imageLoadError ? (
				<div
					role="alert"
					data-testid="ceph-image-load-error"
					style={DARKROOM_TOKEN_SCOPE}
					className="m-4 max-w-md rounded-xl border border-[var(--warn-border)] bg-[var(--palette-graphite-900)] p-4 text-center text-xs text-[var(--palette-graphite-200)] space-y-2"
				>
					<div className="font-semibold text-[var(--warn-fg)]">Не удалось отобразить снимок ТРГ</div>
					<p className="m-0 text-[var(--palette-graphite-300)]">Проверьте формат файла и загрузите снимок снова (PNG, JPEG, DICOM или PDF).</p>
					<DenteFileDropzone
						testId="ceph-dropzone-retry"
						accept="image/*,.dcm,.pdf,application/pdf"
						showImagePreviews={false}
						title="Загрузить другой снимок"
						selectLabel="Выбрать файл"
						onFilesSelected={(files) => {
							if (files[0]) {
								setImageLoadError(false);
								handleFileSelect(files[0]);
							}
						}}
						className="mt-2"
					/>
				</div>
			) : (
				<div
					className="relative w-full h-full flex items-center justify-center pointer-events-none"
					style={{
						transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
						transformOrigin: "center center",
						transition: isPanning || draggingKey ? "none" : "transform 0.1s ease-out",
					}}
				>
					{/* Оба слоя (<img> object-contain и <svg> xMidYMid meet) делят общий контейнер без схлопывания в 0x0 */}
					<div
						className="relative w-full h-full pointer-events-auto"
						onClick={handleCanvasClick}
					>
						{/* Изображение рентгенограммы ТРГ */}
						<img
							ref={imgRef}
							src={imageUrl}
							alt="Боковая телерентгенограмма (ТРГ)"
							className="absolute inset-0 w-full h-full object-contain pointer-events-none block"
							style={{ filter: getFilterStyle() }}
							draggable={false}
							onError={() => {
								logger.warn("[CephalometricCanvas] Failed to decode TRG image URL");
								setImageLoadError(true);
							}}
							onLoad={(e) => {
								const img = e.currentTarget;
								setImageLoadError(false);
								if (img.naturalWidth && img.naturalHeight) {
									setImageDimensions({ width: img.naturalWidth, height: img.naturalHeight });
									const suitability = validateTrgImageSuitability({
										width: img.naturalWidth,
										height: img.naturalHeight,
									});
									if (!suitability.ok) {
										showToast(`${suitability.titleRu} ${suitability.hintRu}`.trim(), "warning");
									}
								}
							}}
						/>

						{/* Интерактивный векторный SVG-оверлей плоскостей и ориентиров */}
						<svg
							ref={svgRef}
							viewBox={`0 0 ${imageDimensions.width} ${imageDimensions.height}`}
							preserveAspectRatio="xMidYMid meet"
							className="absolute inset-0 w-full h-full"
							style={{ overflow: "visible", pointerEvents: "auto" }}
						>
							{/* 1. Краниофациальный полигон */}
							{showPolygon && pS && pN && pA && pB && pMe && pGo && (
								<polygon
									points={`${pS.x},${pS.y} ${pN.x},${pN.y} ${pA.x},${pA.y} ${pB.x},${pB.y} ${pPog ? `${pPog.x},${pPog.y} ` : ""}${pGn ? `${pGn.x},${pGn.y} ` : ""}${pMe.x},${pMe.y} ${pGo.x},${pGo.y}`}
									fill={darkroom ? "rgba(13, 148, 136, 0.14)" : "var(--primary-subtle)"}
									stroke="var(--primary)"
									strokeWidth="1.5"
									strokeDasharray="4 3"
								/>
							)}

						{/* 2. Анатомические плоскости (DEF-ORTHO-01) */}
						{showPlanes && (
							<g className="ceph-planes" opacity="0.85">
								{/* Франкфуртская горизонталь FH: Po -> Or (желтая) */}
								{pPo && pOr && (
									<line
										x1={pPo.x} y1={pPo.y} x2={pOr.x} y2={pOr.y}
										stroke="#fbbf24" strokeWidth="2" strokeDasharray="5 2"
									/>
								)}

								{/* Основание черепа SN: S -> N (бирюзовая) */}
								{pS && pN && (
									<line
										x1={pS.x} y1={pS.y} x2={pN.x} y2={pN.y}
										stroke="var(--primary)" strokeWidth="2"
									/>
								)}

								{/* Линия Ba-N (или Po-N) */}
								{pBa && pN && (
									<line
										x1={pBa.x} y1={pBa.y} x2={pN.x} y2={pN.y}
										stroke="#818cf8" strokeWidth="1.5" strokeDasharray="3 3"
									/>
								)}

								{/* Линия NA (Steiner SNA) */}
								{pN && pA && (
									<line
										x1={pN.x} y1={pN.y} x2={pA.x} y2={pA.y}
										stroke="#f43f5e" strokeWidth="1.5"
									/>
								)}

								{/* Линия NB (Steiner SNB) */}
								{pN && pB && (
									<line
										x1={pN.x} y1={pN.y} x2={pB.x} y2={pB.y}
										stroke="#f43f5e" strokeWidth="1.5"
									/>
								)}

								{/* Ростовая ось Y-axis: S -> Gn */}
								{pS && pGn && (
									<line
										x1={pS.x} y1={pS.y} x2={pGn.x} y2={pGn.y}
										stroke="#c084fc" strokeWidth="1.5" strokeDasharray="4 2"
									/>
								)}

								{/* Мандибулярная плоскость MP: Go -> Me */}
								{pGo && pMe && (
									<line
										x1={pGo.x} y1={pGo.y} x2={pMe.x} y2={pMe.y}
										stroke="#34d399" strokeWidth="1.8"
									/>
								)}

								{/* Небная плоскость ANS -> PNS */}
								{pANS && pPNS && (
									<line
										x1={pANS.x} y1={pANS.y} x2={pPNS.x} y2={pPNS.y}
										stroke="#a78bfa" strokeWidth="1.5" strokeDasharray="3 2"
									/>
								)}

								{/* Эстетическая линия Риккетса E-line: Prn -> Pog' */}
								{pPrn && pPogPrime && (
									<line
										x1={pPrn.x} y1={pPrn.y} x2={pPogPrime.x} y2={pPogPrime.y}
										stroke="#f43f5e" strokeWidth="1.8" strokeDasharray="5 3"
									/>
								)}

								{/* Ось верхнего резца U1a -> U1t */}
								{pU1a && pU1t && (
									<line
										x1={pU1a.x} y1={pU1a.y} x2={pU1t.x} y2={pU1t.y}
										stroke="#22c55e" strokeWidth="1.8"
									/>
								)}

								{/* Ось нижнего резца L1a -> L1t */}
								{pL1a && pL1t && (
									<line
										x1={pL1a.x} y1={pL1a.y} x2={pL1t.x} y2={pL1t.y}
										stroke="#22c55e" strokeWidth="1.8"
									/>
								)}

								{/* Окклюзионная плоскость OP (Downs / Jacobson Wits) */}
								{(() => {
									const op = resolveOcclusalPlane(landmarks);
									if (!op) return null;
									return (
										<line
											x1={op.p1.x}
											y1={op.p1.y}
											x2={op.p2.x}
											y2={op.p2.y}
											stroke="#10b981"
											strokeWidth="2"
											strokeDasharray="6 3"
										/>
									);
								})()}
							</g>
						)}

						{/* 3. 16 интерактивных анатомических точек с Drag-and-Drop */}
						<g className="ceph-landmarks">
							{Object.entries(landmarks).map(([key, pt]) => {
								if (!pt) return null;
								const isActive = key === activeTargetKey || key === draggingKey;
								const color = LANDMARK_COLORS[key] || "var(--primary)";

								const displayLabel = LANDMARK_DISPLAY_LABELS[key] ?? key;

								return (
									<g
										key={key}
										transform={`translate(${pt.x}, ${pt.y})`}
										className="cursor-move"
										onPointerDown={(e) => handlePointerDownPoint(e, key)}
										onContextMenu={(e) => {
											e.preventDefault();
											if (onRemoveLandmark) onRemoveLandmark(key);
										}}
									>
										{/* Хитбокс для удобного захвата пальцем / мышью */}
										<circle r="14" fill="transparent" />

										{/* Внешний акцентный ореол активной точки */}
										{isActive && (
											<circle
												r="10"
												fill="none"
												stroke="var(--palette-teal-300)"
												strokeWidth="2.5"
												className="animate-ping"
												opacity="0.75"
											/>
										)}

										{/* Основная точка ориентира */}
										<circle
											r={isActive ? 6.5 : 5}
											fill={color}
											stroke="#ffffff"
											strokeWidth="2"
											className="transition-transform hover:scale-125"
										/>

										{/* Подпись точки */}
										{showLabels && (
											<g transform="translate(8, -6)">
												<rect
													x="-2"
													y="-10"
													width={displayLabel.length * 8 + 6}
													height="14"
													rx="3"
													fill="rgba(2, 6, 23, 0.85)"
												/>
												<text
													fill="#f8fafc"
													fontSize="10"
													fontWeight="bold"
													fontFamily="system-ui, sans-serif"
												>
													{displayLabel}
												</text>
											</g>
										)}
									</g>
								);
							})}
						</g>

						{/* 4. Интерактивная 2-точечная калибровочная линейка (DEF-ORTHO-05) */}
						{isCalibrating && (
							<g className="ceph-calibration-ruler" pointerEvents="auto">
								<line
									x1={calibPoint1.x}
									y1={calibPoint1.y}
									x2={calibPoint2.x}
									y2={calibPoint2.y}
									stroke="var(--primary)"
									strokeWidth="2.5"
									strokeDasharray="6 3"
								/>
								<g transform={`translate(${(calibPoint1.x + calibPoint2.x) / 2}, ${(calibPoint1.y + calibPoint2.y) / 2 - 14})`}>
									<rect
										x="-50"
										y="-10"
										width="100"
										height="20"
										rx="5"
										fill="rgba(11, 17, 16, 0.92)"
										stroke="var(--palette-teal-300)"
										strokeWidth="1"
									/>
									<text
										fill="var(--palette-teal-300)"
										fontSize="11"
										fontWeight="bold"
										textAnchor="middle"
										dominantBaseline="central"
										fontFamily="system-ui, monospace"
									>
										{calibDistanceMm} мм ({Math.round(calibPixelDist)} px)
									</text>
								</g>
								{/* Точка 1 */}
								<g
									transform={`translate(${calibPoint1.x}, ${calibPoint1.y})`}
									className="cursor-move"
									onPointerDown={(e) => {
										e.stopPropagation();
										(e.target as Element).setPointerCapture(e.pointerId);
										setDraggingCalib("p1");
									}}
								>
									<circle r="18" fill="transparent" />
									<circle r="7" fill="var(--primary)" stroke="#ffffff" strokeWidth="2.5" />
									<line x1="-12" y1="0" x2="12" y2="0" stroke="var(--primary)" strokeWidth="1.5" />
									<line x1="0" y1="-12" x2="0" y2="12" stroke="var(--primary)" strokeWidth="1.5" />
								</g>
								{/* Точка 2 */}
								<g
									transform={`translate(${calibPoint2.x}, ${calibPoint2.y})`}
									className="cursor-move"
									onPointerDown={(e) => {
										e.stopPropagation();
										(e.target as Element).setPointerCapture(e.pointerId);
										setDraggingCalib("p2");
									}}
								>
									<circle r="18" fill="transparent" />
									<circle r="7" fill="var(--primary)" stroke="#ffffff" strokeWidth="2.5" />
									<line x1="-12" y1="0" x2="12" y2="0" stroke="var(--primary)" strokeWidth="1.5" />
									<line x1="0" y1="-12" x2="0" y2="12" stroke="var(--primary)" strokeWidth="1.5" />
								</g>
							</g>
						)}
					</svg>
					</div>
				</div>
			)}

			{/* Верхняя панель двухточечной калибровки (DEF-ORTHO-05) */}
			{isCalibrating && imageUrl && (
				<div
					data-testid="ceph-calibration-panel"
					className="absolute top-2.5 left-1/2 -translate-x-1/2 z-20 flex flex-wrap items-center gap-2 p-2 rounded-xl backdrop-blur-md shadow-xl text-xs max-w-[94vw] bg-[var(--palette-graphite-900)] border border-[rgba(150,180,172,0.28)] text-[var(--palette-graphite-100)]"
				>
					<div className="flex items-center gap-1.5 font-medium pl-1">
						<Ruler className="w-4 h-4 text-[var(--palette-teal-300)] shrink-0" />
						<span>Калибровка масштаба:</span>
					</div>
					<div className="flex items-center p-0.5 rounded-xl border bg-[var(--palette-graphite-950)] border-[rgba(150,180,172,0.28)]">
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => setCalibDistanceMm(10)}
							className={`h-7 min-h-0 px-2.5 rounded-lg font-medium ${
								calibDistanceMm === 10
									? "!bg-[var(--palette-graphite-750)] !text-[var(--palette-graphite-100)]"
									: "!text-[var(--palette-graphite-300)] hover:!text-[var(--palette-graphite-100)] hover:!bg-[var(--palette-graphite-850)]"
							}`}
						>
							10 мм
						</DenteButton>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => setCalibDistanceMm(50)}
							className={`h-7 min-h-0 px-2.5 rounded-lg font-medium ${
								calibDistanceMm === 50
									? "!bg-[var(--palette-graphite-750)] !text-[var(--palette-graphite-100)]"
									: "!text-[var(--palette-graphite-300)] hover:!text-[var(--palette-graphite-100)] hover:!bg-[var(--palette-graphite-850)]"
							}`}
						>
							50 мм
						</DenteButton>
					</div>
					<div className="font-mono tabular-nums px-1 text-[var(--palette-graphite-200)]">
						{calibPixelDist.toFixed(1)} пикс. → <strong className="text-[var(--palette-teal-300)]">{calculatedScale !== undefined && Number.isFinite(calculatedScale) && calculatedScale > 0 ? `${calculatedScale.toFixed(4)} мм/пикс.` : "—"}</strong>
					</div>
					{detectedTicks && (
						<div
							role="status"
							data-testid="ceph-ruler-ticks-result"
							className="w-full flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[rgba(150,180,172,0.28)] bg-[var(--palette-graphite-850)] px-2.5 py-1.5 text-[11px] text-[var(--palette-graphite-200)]"
						>
							<span>
								Найдено {detectedTicks.tickCount} делений · шаг {detectedTicks.tickStepPx.toFixed(1).replace(".", ",")} пикс.
							</span>
							{1 / detectedTicks.tickStepPx >= TRG_MIN_MM_PER_PIXEL && 1 / detectedTicks.tickStepPx <= TRG_MAX_MM_PER_PIXEL && (
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									data-testid="ceph-apply-tick-1mm-btn"
									onClick={handleApplyDetectedTickAs1Mm}
									className="h-7 min-h-0 px-2 rounded-md text-[11px] !bg-[var(--palette-graphite-900)] !border-[rgba(150,180,172,0.28)] !text-[var(--palette-teal-300)]"
								>
									Задать как 1 мм
								</DenteButton>
							)}
						</div>
					)}
					{calibErrorRu && (
						<div
							role="status"
							data-testid="ceph-calibration-error"
							className="w-full rounded-lg border border-[var(--bad-line)] bg-[var(--bad-bg)] px-2.5 py-1 text-[11px] text-[var(--bad-fg)]"
						>
							{calibErrorRu}
						</div>
					)}
					<div className="flex items-center gap-1.5 ml-auto">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							data-testid="ceph-detect-ruler-ticks-btn"
							onClick={handleDetectRulerTicks}
							className="h-8 min-h-0 px-2.5 rounded-lg !bg-[var(--palette-graphite-800)] !border-[rgba(150,180,172,0.28)] !text-[var(--palette-graphite-200)] hover:!text-[var(--palette-graphite-100)] hover:!bg-[var(--palette-graphite-750)]"
							title="Найти повторяющиеся риски вдоль проведённого отрезка линейки"
						>
							Найти деления
						</DenteButton>
						<DenteButton
							type="button"
							variant="primary"
							size="sm"
							onClick={handleApplyCalibration}
							className="h-8 min-h-0 px-3 rounded-lg font-medium"
						>
							Применить
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => {
								setIsCalibrating(false);
								setDetectedTicks(null);
								setCalibErrorRu(null);
							}}
							className="h-8 min-h-0 px-2.5 rounded-lg !bg-[var(--palette-graphite-800)] !border-[rgba(150,180,172,0.28)] !text-[var(--palette-graphite-200)] hover:!text-[var(--palette-graphite-100)] hover:!bg-[var(--palette-graphite-750)]"
						>
							Отмена
						</DenteButton>
					</div>
				</div>
			)}
		</div>
	);

	const zoomToolbar = imageUrl ? (
		<div
					className={
						darkroom
							? "w-full flex items-center justify-between gap-1 px-2 sm:px-2.5 py-1.5 border-t border-[rgba(150,180,172,0.28)] bg-[var(--palette-graphite-900)] text-[var(--palette-graphite-200)]"
							: "absolute bottom-3 left-3 z-10 flex items-center gap-1.5 p-1.5 rounded-xl bg-[var(--palette-graphite-900)] border border-[rgba(150,180,172,0.28)] text-[var(--palette-graphite-200)] backdrop-blur-md shadow-lg"
					}
				>
					<div className="flex items-center gap-0.5 sm:gap-1 min-w-0">
						<DenteButton
							type="button"
							variant={isHandToolActive ? "primary" : "ghost"}
							size={darkroom ? "sm" : "md"}
							data-testid="ceph-hand-pan-toggle"
							onClick={() => setIsHandToolActive((prev) => !prev)}
							className={`${
								darkroom
									? "min-h-[36px] max-md:min-h-[44px] min-w-[36px] max-md:w-11 max-md:min-w-[44px] !px-0 rounded-lg"
									: "min-h-[36px] max-md:min-h-[44px] min-w-[36px] max-md:w-11 max-md:min-w-[44px] px-0 rounded-lg"
							} ${
								isHandToolActive
									? "shadow-xs"
									: "!text-[var(--palette-graphite-200)] hover:!text-[var(--palette-graphite-100)] hover:!bg-[var(--palette-graphite-750)]"
							}`}
							leftIcon={<Hand size={darkroom ? 16 : 18} />}
							title="Режим панорамирования (Рука / Space / Колесико)"
							aria-label="Режим панорамирования"
						/>
						<DenteButton
							type="button"
							variant="ghost"
							size={darkroom ? "sm" : "md"}
							onClick={() => setZoom((z) => Math.min(3, z + 0.2))}
							className="min-h-[36px] max-md:min-h-[44px] min-w-[36px] max-md:w-11 max-md:min-w-[44px] !px-0 rounded-lg !text-[var(--palette-graphite-200)] hover:!text-[var(--palette-graphite-100)] hover:!bg-[var(--palette-graphite-750)]"
							leftIcon={<ZoomIn size={darkroom ? 16 : 18} />}
							title="Увеличить снимок"
							aria-label="Увеличить снимок"
						/>
						<DenteButton
							type="button"
							variant="ghost"
							size={darkroom ? "sm" : "md"}
							onClick={() => setZoom((z) => Math.max(0.5, z - 0.2))}
							className="min-h-[36px] max-md:min-h-[44px] min-w-[36px] max-md:w-11 max-md:min-w-[44px] !px-0 rounded-lg !text-[var(--palette-graphite-200)] hover:!text-[var(--palette-graphite-100)] hover:!bg-[var(--palette-graphite-750)]"
							leftIcon={<ZoomOut size={darkroom ? 16 : 18} />}
							title="Уменьшить снимок"
							aria-label="Уменьшить снимок"
						/>
						<DenteButton
							type="button"
							variant="ghost"
							size={darkroom ? "sm" : "md"}
							onClick={() => {
								setZoom(1);
								setPan({ x: 0, y: 0 });
							}}
							className="min-h-[36px] max-md:min-h-[44px] min-w-[36px] max-md:w-11 max-md:min-w-[44px] !px-0 rounded-lg !text-[var(--palette-graphite-200)] hover:!text-[var(--palette-graphite-100)] hover:!bg-[var(--palette-graphite-750)]"
							leftIcon={<RotateCcw size={darkroom ? 16 : 18} />}
							title="Сбросить зум и панорамирование"
							aria-label="Сбросить зум и панорамирование"
						/>
						<DenteButton
							type="button"
							variant={isCalibrating ? "primary" : "ghost"}
							size={darkroom ? "sm" : "md"}
							data-testid="ceph-calibration-toggle"
							onClick={() => setIsCalibrating((prev) => !prev)}
							leftIcon={<Ruler size={darkroom ? 15 : 16} />}
							className={`${
								darkroom
									? "min-h-[36px] max-md:min-h-[44px] !px-2 max-md:!text-xs rounded-lg text-xs font-medium"
									: "min-h-[36px] max-md:min-h-[44px] px-3 rounded-lg text-xs font-medium"
							} ${
								isCalibrating
									? "shadow-xs"
									: "!text-[var(--palette-graphite-200)] hover:!text-[var(--palette-graphite-100)] hover:!bg-[var(--palette-graphite-750)]"
							}`}
							title="Интерактивная двухточечная калибровка линейки (10/50 мм)"
							aria-label="Калибровка линейки"
						>
							<span className={darkroom ? "" : "hidden sm:inline"}>
								Линейка{scaleMmPerPixel !== undefined && Number.isFinite(scaleMmPerPixel) && scaleMmPerPixel > 0 ? <span className="hidden sm:inline"> ({scaleMmPerPixel.toFixed(3)} мм/пикс.)</span> : null}
							</span>
						</DenteButton>
					</div>
					<span className="text-xs font-mono px-1.5 font-semibold tabular-nums shrink-0 text-[var(--palette-teal-300)]">
						{Math.round(zoom * 100)}%
					</span>
		</div>
	) : null;

	return (
		<div
			ref={containerRef}
			data-testid="cephalometric-canvas"
			className={
				darkroom
					? `w-full relative select-none overflow-hidden flex flex-col ceph-canvas-dark bg-[var(--palette-graphite-950)] text-[var(--palette-graphite-100)] ${className || ""}`
					: `w-full h-full relative select-none overflow-hidden flex items-center justify-center ceph-canvas-dark bg-[var(--palette-graphite-950)] text-[var(--palette-graphite-100)] ${className || ""}`
			}
		>
			{stageViewport}
			{zoomToolbar}
			{children}
		</div>
	);
};

export default CephalometricCanvas;