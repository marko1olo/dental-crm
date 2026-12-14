import { useCallback, useEffect, useRef } from "react";
import {
	calculatePhysicalDistanceMm, calculateCurvedCanalLengthMm, calculateLesionAreaGaussMm2, type ViewerPoint2D,
	type ViewerRulerMeasurement, type ViewerCurvedMeasurement, type ViewerAreaMeasurement,
} from "../../dentalViewerMath.js";
import { drawRuler, drawCurvedCanal, drawLesionContour, drawMagnifierOverlay } from "../../dentalViewerCanvasDraw.js";
import type { ViewerTool } from "../types.js";

interface UseSensorViewerCanvasRendererProps {
	containerRef: React.RefObject<HTMLDivElement | null>; canvasRef: React.RefObject<HTMLCanvasElement | null>;
	rawImageRef: React.MutableRefObject<HTMLImageElement | null>; filteredCanvasRef: React.MutableRefObject<HTMLCanvasElement | null>;
	activeImageUrl: string; zoom: number; panX: number; panY: number; activeTool: ViewerTool;
	magnifierPos: ViewerPoint2D | null; calibratedMmPerPx: number; measurements: readonly ViewerRulerMeasurement[];
	draftStart: ViewerPoint2D | null; draftCurrent: ViewerPoint2D | null; curvedCanals: readonly ViewerCurvedMeasurement[];
	draftCurvedPoints: ViewerPoint2D[]; lesionContours: readonly ViewerAreaMeasurement[]; draftLesionPoints: ViewerPoint2D[];
	updateFilteredBuffer: () => void;
}

export function useSensorViewerCanvasRenderer(p: UseSensorViewerCanvasRendererProps) {
	const paramsRef = useRef(p);
	paramsRef.current = p;

	const renderScene = useCallback(() => {
		const cur = paramsRef.current;
		const canvas = cur.canvasRef.current;
		const img = cur.rawImageRef.current;
		if (!canvas || !img || img.naturalWidth === 0 || img.naturalHeight === 0) return;

		const ctx = canvas.getContext("2d");
		if (!ctx) return;

		canvas.width = canvas.parentElement?.clientWidth || 800;
		canvas.height = canvas.parentElement?.clientHeight || 600;

		ctx.save();
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		ctx.fillStyle = "#020617";
		ctx.fillRect(0, 0, canvas.width, canvas.height);

		const isCompactMobile = canvas.width <= 480;
		const fitScale = Math.min(
			(canvas.width * 0.92) / img.width,
			(canvas.height * (isCompactMobile ? 0.42 : 0.88)) / img.height,
			2.0,
		);
		const effectiveScale = fitScale * cur.zoom;
		const centerY = isCompactMobile ? canvas.height * 0.25 : canvas.height / 2;

		ctx.translate(canvas.width / 2 + cur.panX, centerY + cur.panY);
		ctx.scale(effectiveScale, effectiveScale);
		ctx.translate(-img.width / 2, -img.height / 2);

		ctx.imageSmoothingEnabled = true;
		ctx.imageSmoothingQuality = "high";

		const filteredCanvas = cur.filteredCanvasRef.current;
		if (filteredCanvas) {
			ctx.drawImage(filteredCanvas, 0, 0, img.width, img.height);
		} else {
			ctx.drawImage(img, 0, 0);
		}

		for (const r of cur.measurements) {
			drawRuler(ctx, { x: r.startX, y: r.startY }, { x: r.endX, y: r.endY }, r.label || `${r.lengthMm.toFixed(1)} мм`);
		}

		if (cur.draftStart && cur.draftCurrent) {
			const distMm = calculatePhysicalDistanceMm(cur.draftStart, cur.draftCurrent, cur.calibratedMmPerPx);
			drawRuler(ctx, cur.draftStart, cur.draftCurrent, `${distMm.toFixed(1)} мм`, "#f59e0b");
		}

		for (const canal of cur.curvedCanals) {
			drawCurvedCanal(ctx, canal.points, canal.totalLengthMm, canal.label, canal.color);
		}

		if (cur.draftCurvedPoints.length > 0) {
			const draftLengthMm = calculateCurvedCanalLengthMm(cur.draftCurvedPoints, cur.calibratedMmPerPx);
			drawCurvedCanal(ctx, cur.draftCurvedPoints, draftLengthMm, `WL: ${draftLengthMm.toFixed(1)} мм (в процессе)`, "#f59e0b", true);
		}

		for (const lesion of cur.lesionContours) {
			drawLesionContour(ctx, lesion.points, lesion.areaMm2, lesion.perimeterMm, lesion.label, lesion.color);
		}

		if (cur.draftLesionPoints.length > 0) {
			const draftArea = calculateLesionAreaGaussMm2(cur.draftLesionPoints, cur.calibratedMmPerPx);
			drawLesionContour(ctx, cur.draftLesionPoints, draftArea, undefined, draftArea > 0 ? `Очаг: ${draftArea.toFixed(1)} мм²` : "Очаг...", "#f59e0b", true);
		}

		ctx.restore();

		if (cur.activeTool === "magnifier" && cur.magnifierPos) {
			drawMagnifierOverlay({
				ctx, canvasWidth: canvas.width, canvasHeight: canvas.height,
				img, filteredCanvas, magnifierPos: cur.magnifierPos,
				zoom: effectiveScale, panX: cur.panX, panY: cur.panY,
				magnificationFactor: 2.5, radius: 95,
			});
		}
	}, []);

	useEffect(() => {
		if (!p.activeImageUrl) return;
		const img = new Image();
		if (!p.activeImageUrl.startsWith("data:") && !p.activeImageUrl.startsWith("blob:")) {
			img.crossOrigin = "anonymous";
		}
		let isCancelled = false;
		const paintLoaded = () => {
			if (isCancelled) return;
			paramsRef.current.rawImageRef.current = img;
			paramsRef.current.updateFilteredBuffer();
			renderScene();
		};
		img.onload = paintLoaded;
		img.src = p.activeImageUrl;
		if (img.complete && img.naturalWidth > 0) {
			paintLoaded();
		}
		return () => { isCancelled = true; img.onload = null; };
	}, [p.activeImageUrl, renderScene]);

	useEffect(() => {
		renderScene();
	}, [
		p.zoom, p.panX, p.panY, p.activeTool, p.magnifierPos,
		p.measurements, p.draftStart, p.draftCurrent,
		p.curvedCanals, p.draftCurvedPoints, p.lesionContours, p.draftLesionPoints,
		p.updateFilteredBuffer, renderScene,
	]);

	useEffect(() => {
		if (!p.containerRef.current) return;
		const observer = new ResizeObserver(() => renderScene());
		observer.observe(p.containerRef.current);
		return () => observer.disconnect();
	}, [renderScene, p.containerRef]);

	return { renderScene };
}
