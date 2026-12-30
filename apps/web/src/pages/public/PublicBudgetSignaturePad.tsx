import * as React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
	AlertCircle,
	CheckCircle2,
	FileSignature,
	RotateCcw,
} from "lucide-react";
import { DenteButton } from "../../components/ui/DenteButton";
import { DenteCheckbox } from "../../components/ui/DenteCheckbox";
import { DenteInput } from "../../components/ui/DenteInput";

export interface PublicBudgetSignaturePadProps {
	defaultSignerName?: string | undefined;
	isSubmitting: boolean;
	error?: string | null | undefined;
	onSign: (data: { signaturePng: string; signerName: string }) => Promise<void> | void;
	agreementText?: string | undefined;
	submitButtonText?: string | undefined;
}

const DARK_THEME_NAMES = new Set([
	"dark",
	"night",
	"oled",
	"ocean",
	"emerald",
	"cyber_xray",
]);

function parseRgbLuminance(color: string): number | null {
	const raw = color.trim().toLowerCase();
	if (/^#[0-9a-f]{3}$/.test(raw)) {
		const r = Number.parseInt(`${raw[1]}${raw[1]}`, 16) / 255;
		const g = Number.parseInt(`${raw[2]}${raw[2]}`, 16) / 255;
		const b = Number.parseInt(`${raw[3]}${raw[3]}`, 16) / 255;
		return 0.2126 * r + 0.7152 * g + 0.0722 * b;
	}
	if (/^#[0-9a-f]{6}$/.test(raw)) {
		const r = Number.parseInt(raw.slice(1, 3), 16) / 255;
		const g = Number.parseInt(raw.slice(3, 5), 16) / 255;
		const b = Number.parseInt(raw.slice(5, 7), 16) / 255;
		return 0.2126 * r + 0.7152 * g + 0.0722 * b;
	}
	const rgbMatch = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(raw);
	if (rgbMatch) {
		const r = Number(rgbMatch[1]) / 255;
		const g = Number(rgbMatch[2]) / 255;
		const b = Number(rgbMatch[3]) / 255;
		return 0.2126 * r + 0.7152 * g + 0.0722 * b;
	}
	return null;
}

export function resolveSignaturePadInkColor(targetEl?: Element | null): string {
	const rootEl = typeof document !== "undefined" ? document.documentElement : null;
	const rawTheme = rootEl?.getAttribute("data-theme")?.trim().toLowerCase() ?? "";
	const isDarkByTheme = DARK_THEME_NAMES.has(rawTheme);
	const isExplicitLight = rawTheme !== "" && !isDarkByTheme;
	const isDarkFallback =
		isDarkByTheme ||
		(!isExplicitLight &&
			Boolean(
				rootEl?.classList.contains("dark") ||
					(typeof window !== "undefined" &&
						typeof window.matchMedia === "function" &&
						window.matchMedia("(prefers-color-scheme: dark)").matches),
			));

	if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
		const sampleEl = targetEl ?? rootEl;
		if (sampleEl) {
			const computedInk = window.getComputedStyle(sampleEl).getPropertyValue("--ink").trim();
			const computedBg = window.getComputedStyle(sampleEl).getPropertyValue("--paper-soft").trim();
			const inkLum = parseRgbLuminance(computedInk);
			const bgLum = parseRgbLuminance(computedBg);
			if (computedInk && inkLum !== null && bgLum !== null && Math.abs(inkLum - bgLum) >= 0.3) {
				return computedInk;
			}
			if (computedInk && inkLum !== null) {
				const inkLooksLight = inkLum >= 0.5;
				if (inkLooksLight === isDarkFallback) {
					return computedInk;
				}
			}
		}
	}

	return isDarkFallback ? "#e9f2ef" : "#0f1e1b";
}

/**
 * Экспортирует подпись в печатный PNG с контрастными тёмными чернилами на прозрачном фоне,
 * чтобы штрих, нарисованный светлыми чернилами в тёмной теме, гарантированно читался на белой бумаге A4.
 */
export function exportSignatureCanvasForPrint(
	sourceCanvas: HTMLCanvasElement,
	inkColor = "#0f1e1b",
): string {
	if (typeof document === "undefined" || typeof document.createElement !== "function") {
		return sourceCanvas.toDataURL("image/png");
	}
	const width = sourceCanvas.width;
	const height = sourceCanvas.height;
	if (width <= 0 || height <= 0) {
		return sourceCanvas.toDataURL("image/png");
	}
	const exportCanvas = document.createElement("canvas");
	exportCanvas.width = width;
	exportCanvas.height = height;
	const ctx = exportCanvas.getContext("2d");
	if (!ctx) {
		return sourceCanvas.toDataURL("image/png");
	}
	ctx.clearRect(0, 0, width, height);
	ctx.drawImage(sourceCanvas, 0, 0);
	ctx.globalCompositeOperation = "source-in";
	ctx.fillStyle = inkColor;
	ctx.fillRect(0, 0, width, height);
	ctx.globalCompositeOperation = "source-over";
	return exportCanvas.toDataURL("image/png");
}

export const PublicBudgetSignaturePad: React.FC<PublicBudgetSignaturePadProps> = ({
	defaultSignerName = "",
	isSubmitting,
	error,
	onSign,
	agreementText = "С планом лечения, условиями гарантии и стоимостью услуг согласен",
	submitButtonText = "Подписать и согласовать смету",
}) => {
	const canvasRef = useRef<HTMLCanvasElement | null>(null);
	const [isDrawing, setIsDrawing] = useState<boolean>(false);
	const [hasStrokes, setHasStrokes] = useState<boolean>(false);
	const [pointsCount, setPointsCount] = useState<number>(0);
	const [signerName, setSignerName] = useState<string>(defaultSignerName);
	const [agreedToTerms, setAgreedToTerms] = useState<boolean>(true);
	const [localError, setLocalError] = useState<string | null>(null);

	const lastPointRef = useRef<{ x: number; y: number } | null>(null);
	const strokePointsCountRef = useRef<number>(0);
	const totalLengthRef = useRef<number>(0);
	const inkColorRef = useRef<string>("#0f1e1b");

	const applyCanvasInkColor = useCallback(() => {
		const canvas = canvasRef.current;
		if (!canvas) return;
		const nextInk = resolveSignaturePadInkColor(canvas);
		const prevInk = inkColorRef.current;
		inkColorRef.current = nextInk;
		const ctx = canvas.getContext("2d");
		if (!ctx) return;

		// Если штрихи уже нарисованы — перекрашиваем существующие мазки под новую тему без потери подписи
		if (strokePointsCountRef.current > 0 && prevInk !== nextInk && canvas.width > 0 && canvas.height > 0) {
			ctx.save();
			ctx.setTransform(1, 0, 0, 1, 0, 0);
			ctx.globalCompositeOperation = "source-in";
			ctx.fillStyle = nextInk;
			ctx.fillRect(0, 0, canvas.width, canvas.height);
			ctx.restore();
		}

		ctx.lineCap = "round";
		ctx.lineJoin = "round";
		ctx.lineWidth = 2.5;
		ctx.strokeStyle = nextInk;
	}, []);

	useEffect(() => {
		if (defaultSignerName && !signerName) {
			setSignerName(defaultSignerName);
		}
	}, [defaultSignerName, signerName]);

	// Setup Retina canvas resolution and styles
	const setupCanvas = useCallback(() => {
		const canvas = canvasRef.current;
		if (!canvas) return;

		const rect = canvas.getBoundingClientRect();
		const effectiveWidth = rect.width > 0 ? rect.width : 360;
		const effectiveHeight = rect.height > 0 ? rect.height : 155;
		const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;

		let snapshot: HTMLCanvasElement | null = null;
		if (strokePointsCountRef.current > 0 && canvas.width > 0 && canvas.height > 0 && typeof document !== "undefined") {
			snapshot = document.createElement("canvas");
			snapshot.width = canvas.width;
			snapshot.height = canvas.height;
			const snapCtx = snapshot.getContext("2d");
			snapCtx?.drawImage(canvas, 0, 0);
		}

		canvas.width = effectiveWidth * dpr;
		canvas.height = effectiveHeight * dpr;

		const ctx = canvas.getContext("2d");
		if (ctx) {
			ctx.scale(dpr, dpr);
			if (snapshot) {
				ctx.drawImage(snapshot, 0, 0, effectiveWidth, effectiveHeight);
			}
			applyCanvasInkColor();
		}
	}, [applyCanvasInkColor]);

	useEffect(() => {
		const timer = setTimeout(setupCanvas, 100);
		window.addEventListener("resize", setupCanvas);
		let observer: MutationObserver | null = null;
		if (typeof MutationObserver !== "undefined" && typeof document !== "undefined" && document.documentElement) {
			observer = new MutationObserver(() => {
				applyCanvasInkColor();
			});
			observer.observe(document.documentElement, {
				attributes: true,
				attributeFilter: ["data-theme", "class"],
			});
		}
		return () => {
			clearTimeout(timer);
			window.removeEventListener("resize", setupCanvas);
			observer?.disconnect();
		};
	}, [setupCanvas, applyCanvasInkColor]);

	const getCanvasCoords = (e: React.MouseEvent | React.TouchEvent) => {
		const canvas = canvasRef.current;
		if (!canvas) return { x: 0, y: 0 };
		const rect = canvas.getBoundingClientRect();

		if ("touches" in e) {
			const touch = e.touches[0];
			if (!touch) return { x: 0, y: 0 };
			return {
				x: touch.clientX - rect.left,
				y: touch.clientY - rect.top,
			};
		}
		return {
			x: e.clientX - rect.left,
			y: e.clientY - rect.top,
		};
	};

	const startDrawing = (e: React.MouseEvent | React.TouchEvent) => {
		if ("touches" in e) {
			e.preventDefault();
		}
		const { x, y } = getCanvasCoords(e);
		const ctx = canvasRef.current?.getContext("2d");
		if (!ctx) return;

		ctx.beginPath();
		ctx.moveTo(x, y);
		lastPointRef.current = { x, y };
		strokePointsCountRef.current += 1;
		setPointsCount(strokePointsCountRef.current);
		setIsDrawing(true);
		setLocalError(null);
	};

	const draw = (e: React.MouseEvent | React.TouchEvent) => {
		if (!isDrawing) return;
		if ("touches" in e) {
			e.preventDefault();
		}
		const { x, y } = getCanvasCoords(e);
		const ctx = canvasRef.current?.getContext("2d");
		if (!ctx || !lastPointRef.current) return;

		const lastPoint = lastPointRef.current;
		const dist = Math.hypot(x - lastPoint.x, y - lastPoint.y);
		if (dist < 1.5) return; // Подавление микро-дребезга сенсора

		strokePointsCountRef.current += 1;
		totalLengthRef.current += dist;
		setPointsCount(strokePointsCountRef.current);

		// Плавная аппроксимация мазков чернил через квадратичные кривые Безье
		const midPointX = (lastPoint.x + x) / 2;
		const midPointY = (lastPoint.y + y) / 2;
		ctx.quadraticCurveTo(lastPoint.x, lastPoint.y, midPointX, midPointY);
		ctx.stroke();

		lastPointRef.current = { x, y };
		if (strokePointsCountRef.current >= 15 && totalLengthRef.current >= 35) {
			setHasStrokes(true);
		}
	};

	const stopDrawing = () => {
		if (!isDrawing) return;
		const ctx = canvasRef.current?.getContext("2d");
		if (ctx && lastPointRef.current) {
			ctx.lineTo(lastPointRef.current.x, lastPointRef.current.y);
			ctx.stroke();
		}
		lastPointRef.current = null;
		setIsDrawing(false);
		if (strokePointsCountRef.current >= 15 && totalLengthRef.current >= 35) {
			setHasStrokes(true);
		}
	};

	const clearCanvas = () => {
		const canvas = canvasRef.current;
		if (!canvas) return;
		const ctx = canvas.getContext("2d");
		if (!ctx) return;
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		setupCanvas();
		lastPointRef.current = null;
		strokePointsCountRef.current = 0;
		totalLengthRef.current = 0;
		setPointsCount(0);
		setHasStrokes(false);
		setLocalError(null);
	};

	const handleSubmit = () => {
		if (isSubmitting) return;
		if (!canvasRef.current || !hasStrokes || pointsCount < 15) {
			setLocalError("Пожалуйста, поставьте полноценную личную подпись в поле выше (не менее 15 точек росчерка).");
			return;
		}
		if (!signerName.trim()) {
			setLocalError("Пожалуйста, укажите имя или фамилию подписывающего лица.");
			return;
		}
		if (!agreedToTerms) {
			setLocalError("Необходимо подтвердить согласие с условиями документа.");
			return;
		}

		setLocalError(null);
		const signaturePng = exportSignatureCanvasForPrint(canvasRef.current);
		onSign({ signaturePng, signerName: signerName.trim() });
	};

	const effectiveError = localError || error;

	return (
		<div className="bg-[var(--paper)] border border-[var(--line)] rounded-2xl p-5 shadow-xl space-y-4">
			{/* Header bar: Strict legal icon + Secondary Clear Button */}
			<div className="flex items-center justify-between gap-3">
				<label className="text-xs font-semibold text-[var(--ink)] flex items-center gap-1.5 min-w-0">
					<FileSignature className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
					<span className="truncate">Подпись пациента (ПЭП)</span>
				</label>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={clearCanvas}
					title="Очистить поле подписи"
					leftIcon={<RotateCcw className="w-3.5 h-3.5 shrink-0" />}
				>
					Очистить
				</DenteButton>
			</div>

			{/* Signature Canvas container with baseline signature guide */}
			<div className="relative bg-[var(--paper-soft)] border border-[var(--line)] rounded-xl overflow-hidden touch-none h-[155px]">
				{/* Базовая направляющая линия подписи и юридический ориентир */}
				<div className="absolute left-6 right-6 bottom-5 pointer-events-none select-none flex flex-col gap-1.5 z-0">
					<div className="flex items-center gap-2 text-[var(--ink-muted)]">
						<span className="text-xs font-serif text-[var(--ink-muted)] select-none">✕</span>
						<div className="flex-1 border-b border-dashed border-[var(--line-strong)]" />
					</div>
					<div className="flex justify-between items-center text-[10px] text-[var(--ink-muted)] font-medium px-4">
						<span>Личная подпись пациента</span>
						<span className="text-[9px] text-[var(--ink-muted)]">Электронная подпись (ПЭП)</span>
					</div>
				</div>

				<canvas
					ref={canvasRef}
					onMouseDown={startDrawing}
					onMouseMove={draw}
					onMouseUp={stopDrawing}
					onMouseLeave={stopDrawing}
					onTouchStart={startDrawing}
					onTouchMove={draw}
					onTouchEnd={stopDrawing}
					onTouchCancel={stopDrawing}
					style={{ touchAction: "none", userSelect: "none", overscrollBehavior: "contain" }}
					className="w-full h-full cursor-crosshair block relative z-10 bg-transparent touch-none select-none overscroll-contain"
				/>
				{!hasStrokes && (
					<div className="absolute inset-0 flex items-center justify-center pointer-events-none text-[var(--ink-muted)] text-xs font-medium z-0">
						Распишитесь пальцем или стилусом здесь
					</div>
				)}
			</div>

			{/* Signer full name input */}
			<div className="space-y-1">
				<DenteInput
					id="signerNameInput"
					label="ФИО подписывающего лица:"
					type="text"
					value={signerName}
					onChange={(e) => setSignerName(e.target.value)}
					placeholder="Иванов И.И."
					className="w-full text-xs py-2 px-3 bg-[var(--paper-soft)] border border-[var(--line)] rounded-xl text-[var(--ink)] outline-none focus:border-[var(--primary)] transition"
				/>
			</div>

			{/* Consent checkbox */}
			<DenteCheckbox
				checked={agreedToTerms}
				onChange={(e) => setAgreedToTerms(e.target.checked)}
				label={agreementText}
			/>

			{effectiveError && (
				<div className="p-3 bg-[var(--danger-soft)] border border-[var(--bad-line)] rounded-xl text-xs text-[var(--danger)] flex items-start gap-2">
					<AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
					<span>{effectiveError}</span>
				</div>
			)}

			{/* Primary CTA (Natural Thumb Zone, touch target >= 44px, Mandate 8e: never disabled) */}
			<DenteButton
				variant="primary"
				size="lg"
				fullWidth
				clinicalAutonomy
				onClick={handleSubmit}
				loading={isSubmitting}
				leftIcon={!isSubmitting ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : undefined}
			>
				{submitButtonText}
			</DenteButton>
		</div>
	);
};
