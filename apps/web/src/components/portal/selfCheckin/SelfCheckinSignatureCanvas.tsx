import React, { useCallback, useEffect, useRef, useState } from "react";
import { escapeHtml } from "@dental/shared";
import { formatInClinicTz, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { CheckCircle2, FileSignature, RotateCcw } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import { triggerHaptic } from "../../../native/mobileBridge";
import { getEffectiveClinicTimezoneFromStore } from "../../../lib/effectiveClinicTimezone";
import {
	exportSignatureCanvasForPrint,
	resolveSignaturePadInkColor,
} from "../../../pages/public/PublicBudgetSignaturePad";

const STRICT_PNG_DATA_URL_RE = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/i;
const MAX_SIGNATURE_PNG_DATA_URL_CHARS = 512 * 1024; // 512 KB cap for 4 GB RAM safety

export function buildSelfCheckinTouchSignatureSvg(params: {
	readonly signaturePng: string;
	readonly signerPhone?: string | undefined;
	readonly now?: Date | undefined;
	readonly clinicTimezone?: string | null | undefined;
}): string {
	const trimmedPng = String(params.signaturePng ?? "").trim();
	const safePngHref =
		trimmedPng.length <= MAX_SIGNATURE_PNG_DATA_URL_CHARS && STRICT_PNG_DATA_URL_RE.test(trimmedPng)
			? escapeHtml(trimmedPng)
			: "";
	const imageEl = safePngHref
		? `<image href="${safePngHref}" x="12" y="10" width="140" height="70" preserveAspectRatio="xMidYMid meet"/>`
		: "";
	const clinicTz = resolveClinicTimeZone(params.clinicTimezone);
	const nowStr = escapeHtml(formatInClinicTz(params.now ?? new Date(), clinicTz, "DD.MM.YYYY HH:mm"));
	const phoneFormatted = escapeHtml(
		params.signerPhone ? `***-**-${params.signerPhone.slice(-4)}` : "Терминал / Смартфон",
	);
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 340 90" width="340" height="90"><rect width="100%" height="100%" fill="#f0fdf4" stroke="#16a34a" stroke-width="1.5" stroke-dasharray="4,4" rx="8"/>${imageEl}<text x="165" y="32" font-family="sans-serif" font-size="11" font-weight="bold" fill="#15803d">ЛИЧНАЯ ПОДПИСЬ ПАЦИЕНТА</text><text x="165" y="50" font-family="sans-serif" font-size="10" fill="#166534">Сенсорный экран • ${phoneFormatted}</text><text x="165" y="68" font-family="sans-serif" font-size="9" fill="#64748b">${nowStr}</text></svg>`;
}

export interface SelfCheckinSignatureCanvasProps {
	readonly consentTitle: string;
	readonly signerPhone?: string | undefined;
	readonly isSubmitting?: boolean | undefined;
	readonly onConfirmSignature: (signatureSvg: string) => void;
	readonly onCancel?: (() => void) | undefined;
}

export const SelfCheckinSignatureCanvas: React.FC<SelfCheckinSignatureCanvasProps> = ({
	consentTitle,
	signerPhone,
	isSubmitting = false,
	onConfirmSignature,
	onCancel,
}) => {
	const canvasRef = useRef<HTMLCanvasElement | null>(null);
	const [isDrawing, setIsDrawing] = useState(false);
	const [hasStrokes, setHasStrokes] = useState(false);
	const [pointsCount, setPointsCount] = useState(0);
	const [error, setError] = useState<string | null>(null);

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

		// При смене темы перекрашиваем уже нарисованные мазки без потери подписи пациента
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

	const setupCanvas = useCallback(() => {
		const canvas = canvasRef.current;
		if (!canvas) return;

		const rect = canvas.getBoundingClientRect();
		const effectiveWidth = rect.width > 0 ? rect.width : 340;
		const effectiveHeight = rect.height > 0 ? rect.height : 140;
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
		const timer = setTimeout(setupCanvas, 50);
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

	const getCanvasCoords = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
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

	const startDrawing = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
		if ("touches" in e) {
			e.preventDefault();
		}
		const { x, y } = getCanvasCoords(e);
		const ctx = canvasRef.current?.getContext("2d");
		if (!ctx) return;

		if (strokePointsCountRef.current === 0) {
			applyCanvasInkColor();
		}
		ctx.beginPath();
		ctx.moveTo(x, y);
		lastPointRef.current = { x, y };
		strokePointsCountRef.current += 1;
		setPointsCount(strokePointsCountRef.current);
		setIsDrawing(true);
		setError(null);
		triggerHaptic("light");
	};

	const draw = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
		if (!isDrawing) return;
		if ("touches" in e) {
			e.preventDefault();
		}
		const { x, y } = getCanvasCoords(e);
		const ctx = canvasRef.current?.getContext("2d");
		if (!ctx || !lastPointRef.current) return;

		const lastPoint = lastPointRef.current;
		const dist = Math.hypot(x - lastPoint.x, y - lastPoint.y);
		if (dist < 1.2) return;

		strokePointsCountRef.current += 1;
		totalLengthRef.current += dist;
		setPointsCount(strokePointsCountRef.current);

		const midPointX = (lastPoint.x + x) / 2;
		const midPointY = (lastPoint.y + y) / 2;
		ctx.quadraticCurveTo(lastPoint.x, lastPoint.y, midPointX, midPointY);
		ctx.stroke();

		lastPointRef.current = { x, y };
		if (strokePointsCountRef.current >= 10 && totalLengthRef.current >= 25) {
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
		if (strokePointsCountRef.current >= 10 && totalLengthRef.current >= 25) {
			setHasStrokes(true);
		}
	};

	const clearCanvas = () => {
		triggerHaptic("medium");
		const canvas = canvasRef.current;
		if (!canvas) return;
		const ctx = canvas.getContext("2d");
		if (!ctx) return;
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		lastPointRef.current = null;
		strokePointsCountRef.current = 0;
		totalLengthRef.current = 0;
		setPointsCount(0);
		setHasStrokes(false);
		setError(null);
		setupCanvas();
	};

	const handleConfirm = () => {
		if (isSubmitting) return;
		if (!canvasRef.current || !hasStrokes || pointsCount < 10) {
			triggerHaptic("error");
			setError("Пожалуйста, распишитесь пальцем в поле выше (не менее 10 точек росчерка).");
			return;
		}

		triggerHaptic("success");
		const signaturePng = exportSignatureCanvasForPrint(canvasRef.current);
		const clinicTz = getEffectiveClinicTimezoneFromStore();
		const signatureSvg = buildSelfCheckinTouchSignatureSvg({
			signaturePng,
			signerPhone,
			clinicTimezone: clinicTz,
		});

		onConfirmSignature(signatureSvg);
	};

	return (
		<div
			className="signature-pad-container"
			style={{
				padding: "12px",
				borderRadius: "14px",
				backgroundColor: "var(--paper-soft, var(--paper))",
				border: "1px solid var(--line)",
				marginTop: "10px",
			}}
			data-testid="selfcheckin-touch-signature-pad"
		>
			<div
				style={{
					display: "flex",
					alignItems: "center",
					justifyContent: "space-between",
					marginBottom: "8px",
				}}
			>
				<span
					style={{
						fontSize: "13px",
						fontWeight: 700,
						color: "var(--ink)",
						display: "flex",
						alignItems: "center",
						gap: "6px",
					}}
				>
					<FileSignature size={16} className="text-[var(--primary-text)]" />
					<span>Распишитесь пальцем на экране:</span>
				</span>

				<DenteButton
					variant="secondary"
					size="sm"
					onClick={clearCanvas}
					className="signature-pad-btn signature-pad-btn-outline"
					title="Очистить роспись и повторить ввод"
					data-testid="signature-clear-btn"
					leftIcon={<RotateCcw className="w-4 h-4 shrink-0" />}
				>
					Очистить
				</DenteButton>
			</div>

			{/* Interactive Retina Canvas */}
			<div
				className="signature-pad-canvas-wrapper"
				style={{
					position: "relative",
					width: "100%",
					height: "140px",
					borderRadius: "10px",
					border: hasStrokes ? "2px solid var(--primary)" : "2px dashed var(--line)",
					backgroundColor: "var(--paper)",
					overflow: "hidden",
					touchAction: "none",
					cursor: "crosshair",
				}}
			>
				<canvas
					ref={canvasRef}
					className="signature-pad-canvas touch-none select-none overscroll-contain"
					style={{
						width: "100%",
						height: "100%",
						display: "block",
						touchAction: "none",
						userSelect: "none",
						overscrollBehavior: "contain",
					}}
					onMouseDown={startDrawing}
					onMouseMove={draw}
					onMouseUp={stopDrawing}
					onMouseLeave={stopDrawing}
					onTouchStart={startDrawing}
					onTouchMove={draw}
					onTouchEnd={stopDrawing}
					onTouchCancel={stopDrawing}
					data-testid="touchscreen-signature-canvas"
				/>

				{!hasStrokes && (
					<div
						className="signature-pad-placeholder"
						style={{
							position: "absolute",
							inset: 0,
							display: "flex",
							flexDirection: "column",
							alignItems: "center",
							justifyContent: "center",
							color: "var(--muted)",
							pointerEvents: "none",
							userSelect: "none",
							fontSize: "13px",
							fontWeight: 500,
							opacity: 0.7,
						}}
					>
						<FileSignature size={24} style={{ marginBottom: "4px" }} />
						<span>Проведите роспись пальцем или стилусом</span>
					</div>
				)}
			</div>

			{error && (
				<div
					style={{
						color: "var(--danger, #dc2626)",
						fontSize: "12px",
						fontWeight: 600,
						marginTop: "6px",
					}}
					data-testid="signature-error-msg"
				>
					{error}
				</div>
			)}

			{/* Action confirmation row */}
			<div className="flex gap-2 mt-2.5 items-center">
				<DenteButton
					variant={hasStrokes ? "primary" : "secondary"}
					size="lg"
					fullWidth
					clinicalAutonomy
					onClick={handleConfirm}
					leftIcon={<CheckCircle2 className="w-4 h-4 shrink-0" />}
					title={isSubmitting ? "Сохраняем подпись" : "Подтвердить роспись на сенсорном экране"}
					data-testid="confirm-touch-signature-btn"
				>
					Подтвердить подпись пальцем
				</DenteButton>

				{onCancel && (
					<DenteButton
						variant="secondary"
						size="md"
						onClick={onCancel}
					>
						Отмена
					</DenteButton>
				)}
			</div>
		</div>
	);
};
