/**
 * apps/web/src/components/documents/studio/useCanvasSigner.ts
 *
 * Канонический хук рисования подписи стилусом/пальцем на Canvas (Мандаты 8e, 8n).
 */

import { escapeHtml, sanitizeImageDataUrl, sanitizeSignatureSvg } from "@dental/shared";
import { useRef, useCallback } from "react";
import { clientLogger } from "../../../services/logging/clientLogger.js";

export function useCanvasSigner(onClear?: () => void) {
	const canvasRef = useRef<HTMLCanvasElement | null>(null);
	const isDrawingRef = useRef<boolean>(false);

	const getCanvasCoords = useCallback((e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
		const canvas = canvasRef.current;
		if (!canvas) return null;
		const rect = canvas.getBoundingClientRect();
		let clientX = 0;
		let clientY = 0;
		if ("touches" in e) {
			const touch = e.touches[0] ?? (e as React.TouchEvent<HTMLCanvasElement>).changedTouches?.[0];
			if (!touch) return null;
			clientX = touch.clientX;
			clientY = touch.clientY;
		} else {
			clientX = e.clientX;
			clientY = e.clientY;
		}
		return { x: clientX - rect.left, y: clientY - rect.top, ctx: canvas.getContext("2d") };
	}, []);

	const startDrawing = useCallback((e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
		const coords = getCanvasCoords(e);
		if (!coords?.ctx) return;
		isDrawingRef.current = true;
		coords.ctx.beginPath();
		coords.ctx.moveTo(coords.x, coords.y);
	}, [getCanvasCoords]);

	const draw = useCallback((e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
		if (!isDrawingRef.current) return;
		const coords = getCanvasCoords(e);
		if (!coords?.ctx) return;
		coords.ctx.lineWidth = 2.5;
		coords.ctx.lineCap = "round";
		coords.ctx.strokeStyle = "#0d9488";
		coords.ctx.lineTo(coords.x, coords.y);
		coords.ctx.stroke();
	}, [getCanvasCoords]);

	const stopDrawing = useCallback(() => {
		isDrawingRef.current = false;
	}, []);

	const clearCanvas = useCallback(() => {
		const canvas = canvasRef.current;
		if (!canvas) return;
		const ctx = canvas.getContext("2d");
		if (!ctx) return;
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		onClear?.();
	}, [onClear]);

	const getSignatureDataUrl = useCallback((): string | undefined => {
		const canvas = canvasRef.current;
		if (!canvas) return undefined;
		try {
			return canvas.toDataURL("image/png");
		} catch (err) {
			clientLogger.warn("Не удалось экспортировать подпись с холста", err, {
				module: "useCanvasSigner",
			});
			return undefined;
		}
	}, []);

	return {
		canvasRef,
		startDrawing,
		draw,
		stopDrawing,
		clearCanvas,
		getSignatureDataUrl,
	};
}

/**
 * Хелпер безопасного рендеринга подписи: если строка начинается с data:image/ или base64 —
 * возвращает тег img, если начинается с <svg — возвращает сырой векторный SVG.
 */
export function renderSignatureElementHtml(sigStr: string | undefined, alt = "Подпись"): string {
	if (!sigStr) return "";
	const trimmed = sigStr.trim();
	if (/^<svg[\s>]/i.test(trimmed)) {
		return sanitizeSignatureSvg(trimmed);
	}
	const safeSrc = sanitizeImageDataUrl(trimmed);
	if (!safeSrc) return "";
	return `<img src="${safeSrc}" alt="${escapeHtml(alt)}" style="max-height: 48px; max-width: 240px; object-fit: contain; display: block;" />`;
}
