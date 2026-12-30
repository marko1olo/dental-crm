/**
 * cbctAreaArrowTools.ts — Чистая геометрия, hit-test и Canvas2D-рендер инструментов
 * `Площадь` (R — замкнутый полигон на срезе, мм²) и `Стрелка с подписью` (T — выноска, без XSS).
 *
 * Strict TypeScript: без `any`, без `!`, без `as unknown as`, без HTML-строк.
 */

import {
	CRISP_OVERLAY_BORDER_CYAN,
	CRISP_OVERLAY_BORDER_GOLD,
} from "../../cbctCaliperNerveMath";
import {
	CRISP_OVERLAY_PAD_BG,
	drawMeasurementDeleteButton,
} from "../../cbctOverlayDecorationMath";
import {
	type CbctVoxelVolume,
	type MprPlane,
	type Point2D,
	type Point3D,
	type ViewportTransform,
	slicePxToScreenPx,
	worldMmToSlicePx,
} from "../../cbctMprMath";

export const CBCT_MAX_AREA_POINTS = 64;
export const CBCT_MIN_AREA_MM2 = 0.05;
export const CBCT_MIN_ARROW_LENGTH_MM = 0.5;
export const CBCT_MAX_ARROW_LABEL_LEN = 160;
export const CBCT_AREA_CLOSE_RADIUS_PX = 12;
export const CBCT_ARROW_MAX_LINE_WIDTH_PX = 236;
export const CBCT_ARROW_FALLBACK_MAX_LINE_CHARS = 32;
export const CBCT_ARROW_LINE_HEIGHT_PX = 14;
export const CBCT_ARROW_BADGE_PAD_X = 7;
export const CBCT_ARROW_BADGE_PAD_Y = 4;
export const CBCT_ARROW_DELETE_RESERVE_PX = 24;
export const CBCT_ARROW_CANVAS_MARGIN_PX = 4;

export interface CbctCanvasBounds {
	readonly width: number;
	readonly height: number;
}

export interface CbctAreaMeasurement {
	readonly id: string;
	readonly plane: MprPlane;
	readonly pointsMm: readonly Point3D[];
	readonly areaMm2: number;
	readonly perimeterMm: number;
	readonly fdiTooth?: string | null | undefined;
	readonly label?: string | undefined;
	readonly isVisible?: boolean | undefined;
}

export interface CbctActiveAreaDraft {
	readonly plane: MprPlane;
	readonly pointsMm: readonly Point3D[];
	readonly cursorMm: Point3D;
}

export interface CbctArrowAnnotation {
	readonly id: string;
	readonly plane: MprPlane;
	readonly tipMm: Point3D;
	readonly tailMm: Point3D;
	readonly text: string;
	readonly fdiTooth?: string | null | undefined;
	readonly isVisible?: boolean | undefined;
}

export interface CbctPendingArrowDraft {
	readonly plane: MprPlane;
	readonly tipMm: Point3D;
	readonly tailMm: Point3D;
}

export interface AreaOrArrowHit {
	readonly type: "area_polygon" | "arrow_note";
	readonly id: string;
	readonly plane: MprPlane;
	readonly isDeleteButtonHit: boolean;
}

function isFinitePoint3D(pt: Point3D): boolean {
	return Number.isFinite(pt.x) && Number.isFinite(pt.y) && Number.isFinite(pt.z);
}

/** Projects a 3D world point (mm) onto the active orthogonal plane's 2D coordinates (mm). */
export function projectPointToOrtho2D(pt: Point3D, plane: MprPlane): Point2D {
	if (plane === "coronal") return { x: pt.x, y: pt.z };
	if (plane === "sagittal") return { x: pt.y, y: pt.z };
	return { x: pt.x, y: pt.y };
}

/** Computes closed polygon area in mm² using the Shoelace formula on the orthogonal plane. */
export function computePolygonAreaMm2(pointsMm: readonly Point3D[], plane: MprPlane): number {
	if (pointsMm.length < 3) return 0;
	let sum = 0;
	const n = pointsMm.length;
	for (let i = 0; i < n; i++) {
		const cur = pointsMm[i];
		const next = pointsMm[(i + 1) % n];
		if (!cur || !next || !isFinitePoint3D(cur) || !isFinitePoint3D(next)) return 0;
		const a = projectPointToOrtho2D(cur, plane);
		const b = projectPointToOrtho2D(next, plane);
		sum += a.x * b.y - b.x * a.y;
	}
	return Number((Math.abs(sum) * 0.5).toFixed(2));
}

/** Computes closed polygon perimeter in mm on the orthogonal plane. */
export function computePolygonPerimeterMm(pointsMm: readonly Point3D[], plane: MprPlane): number {
	if (pointsMm.length < 2) return 0;
	let total = 0;
	const n = pointsMm.length;
	for (let i = 0; i < n; i++) {
		const cur = pointsMm[i];
		const next = pointsMm[(i + 1) % n];
		if (!cur || !next || !isFinitePoint3D(cur) || !isFinitePoint3D(next)) return 0;
		const a = projectPointToOrtho2D(cur, plane);
		const b = projectPointToOrtho2D(next, plane);
		total += Math.hypot(b.x - a.x, b.y - a.y);
	}
	return Number(total.toFixed(1));
}

/** Computes arithmetic centroid of polygon vertices in 3D world space (mm). */
export function computePolygonCentroidMm(pointsMm: readonly Point3D[]): Point3D | null {
	if (pointsMm.length === 0) return null;
	let sx = 0;
	let sy = 0;
	let sz = 0;
	let valid = 0;
	for (const pt of pointsMm) {
		if (!isFinitePoint3D(pt)) continue;
		sx += pt.x;
		sy += pt.y;
		sz += pt.z;
		valid += 1;
	}
	if (valid === 0) return null;
	return {
		x: Number((sx / valid).toFixed(2)),
		y: Number((sy / valid).toFixed(2)),
		z: Number((sz / valid).toFixed(2)),
	};
}

/** Finalizes a closed area polygon if it has >= 3 valid vertices and non-trivial area. */
export function finalizeAreaPolygon(
	id: string,
	plane: MprPlane,
	pointsMm: readonly Point3D[],
): CbctAreaMeasurement | null {
	const safePoints = pointsMm
		.filter((pt) => isFinitePoint3D(pt))
		.slice(0, CBCT_MAX_AREA_POINTS);
	if (safePoints.length < 3) return null;
	const areaMm2 = computePolygonAreaMm2(safePoints, plane);
	if (!Number.isFinite(areaMm2) || areaMm2 < CBCT_MIN_AREA_MM2) return null;
	const perimeterMm = computePolygonPerimeterMm(safePoints, plane);
	return {
		id,
		plane,
		pointsMm: safePoints,
		areaMm2,
		perimeterMm,
		isVisible: true,
	};
}

/** Strips ASCII control characters, collapses whitespace, and caps length for safe Canvas/React text. */
export function sanitizeArrowLabelText(raw: string): string {
	let cleaned = "";
	for (let i = 0; i < raw.length; i++) {
		const code = raw.charCodeAt(i);
		if (code < 0x20 || code === 0x7f) {
			cleaned += " ";
		} else {
			cleaned += raw.charAt(i);
		}
	}
	return cleaned.replace(/\s+/g, " ").trim().slice(0, CBCT_MAX_ARROW_LABEL_LEN);
}

/** Creates a validated arrow annotation requiring finite endpoints, min length, and non-empty text. */
export function createArrowAnnotation(
	id: string,
	plane: MprPlane,
	tipMm: Point3D,
	tailMm: Point3D,
	rawText: string,
): CbctArrowAnnotation | null {
	if (!isFinitePoint3D(tipMm) || !isFinitePoint3D(tailMm)) return null;
	const lenMm = Math.hypot(tailMm.x - tipMm.x, tailMm.y - tipMm.y, tailMm.z - tipMm.z);
	if (!Number.isFinite(lenMm) || lenMm < CBCT_MIN_ARROW_LENGTH_MM) return null;
	const text = sanitizeArrowLabelText(rawText);
	if (text.length === 0) return null;
	return {
		id,
		plane,
		tipMm,
		tailMm,
		text,
		isVisible: true,
	};
}

export function computeAreaBadgeLayout(
	pointsPx: readonly Point2D[],
	areaMm2: number,
	isActive: boolean,
): { readonly cx: number; readonly cy: number; readonly label: string; readonly badgeW: number; readonly badgeH: number; readonly delBtnX: number } {
	let sx = 0;
	let sy = 0;
	const n = Math.max(1, pointsPx.length);
	for (const p of pointsPx) {
		sx += p.x;
		sy += p.y;
	}
	const cx = sx / n;
	const cy = sy / n;
	const label = `${areaMm2.toFixed(1).replace(".", ",")} мм²`;
	const estTextW = Math.max(44, label.length * 7.2);
	const badgeW = isActive ? estTextW + 39 : estTextW + 14;
	const badgeH = 22;
	const delBtnX = cx + badgeW * 0.5 - 14;
	return { cx, cy, label, badgeW, badgeH, delBtnX };
}

/** Wraps sanitized canvas label text by word (and splits oversized words) without ellipsis truncation. */
export function wrapCanvasLabelLines(
	text: string,
	maxLineChars = CBCT_ARROW_FALLBACK_MAX_LINE_CHARS,
	maxWidthPx?: number | undefined,
	measureTextWidth?: ((line: string) => number) | undefined,
): readonly string[] {
	const safe = sanitizeArrowLabelText(text);
	if (safe.length === 0) return [];
	const safeMaxChars = Math.max(1, Math.floor(maxLineChars));
	const useMetric =
		typeof measureTextWidth === "function" &&
		typeof maxWidthPx === "number" &&
		Number.isFinite(maxWidthPx) &&
		maxWidthPx > 0;
	const fitsLine = (candidate: string): boolean =>
		useMetric ? measureTextWidth(candidate) <= maxWidthPx : Array.from(candidate).length <= safeMaxChars;

	const splitOversizedWord = (word: string): string[] => {
		const chars = Array.from(word);
		const chunks: string[] = [];
		let chunk = "";
		for (const ch of chars) {
			const next = chunk + ch;
			if (chunk.length > 0 && !fitsLine(next)) {
				chunks.push(chunk);
				chunk = ch;
			} else {
				chunk = next;
			}
		}
		if (chunk.length > 0) chunks.push(chunk);
		return chunks;
	};

	const lines: string[] = [];
	let current = "";
	for (const word of safe.split(" ")) {
		if (!word) continue;
		if (current.length === 0) {
			if (fitsLine(word)) {
				current = word;
			} else {
				const parts = splitOversizedWord(word);
				for (let i = 0; i < parts.length - 1; i++) {
					const part = parts[i];
					if (part) lines.push(part);
				}
				current = parts[parts.length - 1] ?? "";
			}
		} else {
			const candidate = `${current} ${word}`;
			if (fitsLine(candidate)) {
				current = candidate;
			} else {
				lines.push(current);
				if (fitsLine(word)) {
					current = word;
				} else {
					const parts = splitOversizedWord(word);
					for (let i = 0; i < parts.length - 1; i++) {
						const part = parts[i];
						if (part) lines.push(part);
					}
					current = parts[parts.length - 1] ?? "";
				}
			}
		}
	}
	if (current.length > 0) lines.push(current);
	return lines;
}

function readCanvasBounds(ctx: CanvasRenderingContext2D): CbctCanvasBounds | undefined {
	const rawCanvas: unknown = ctx.canvas;
	if (typeof rawCanvas !== "object" || rawCanvas === null) return undefined;
	if (!("width" in rawCanvas) || !("height" in rawCanvas)) return undefined;
	const width: unknown = rawCanvas.width;
	const height: unknown = rawCanvas.height;
	if (
		typeof width === "number" &&
		Number.isFinite(width) &&
		width > 0 &&
		typeof height === "number" &&
		Number.isFinite(height) &&
		height > 0
	) {
		return { width, height };
	}
	return undefined;
}

export function computeArrowBadgeLayout(
	tailPx: Point2D,
	text: string,
	isActive: boolean,
	canvasBounds?: CbctCanvasBounds | undefined,
	measureTextWidth?: ((line: string) => number) | undefined,
): {
	readonly badgeX: number;
	readonly badgeY: number;
	readonly badgeW: number;
	readonly badgeH: number;
	readonly displayText: string;
	readonly lines: readonly string[];
	readonly lineHeight: number;
	readonly padY: number;
	readonly delBtnX: number;
	readonly delBtnY: number;
} {
	const safe = sanitizeArrowLabelText(text);
	const hasValidBounds = Boolean(
		canvasBounds &&
			Number.isFinite(canvasBounds.width) &&
			canvasBounds.width > 0 &&
			Number.isFinite(canvasBounds.height) &&
			canvasBounds.height > 0,
	);
	const extraW = isActive
		? CBCT_ARROW_BADGE_PAD_X * 2 + CBCT_ARROW_DELETE_RESERVE_PX
		: CBCT_ARROW_BADGE_PAD_X * 2;
	const maxLineWidthPx =
		hasValidBounds && canvasBounds
			? Math.max(
					16,
					Math.min(
						CBCT_ARROW_MAX_LINE_WIDTH_PX,
						canvasBounds.width - CBCT_ARROW_CANVAS_MARGIN_PX * 2 - extraW,
					),
				)
			: CBCT_ARROW_MAX_LINE_WIDTH_PX;
	const maxLineChars =
		hasValidBounds && canvasBounds
			? Math.max(4, Math.floor(maxLineWidthPx / 7))
			: CBCT_ARROW_FALLBACK_MAX_LINE_CHARS;
	const lines = wrapCanvasLabelLines(safe, maxLineChars, maxLineWidthPx, measureTextWidth);
	const widthFn = measureTextWidth ?? ((line: string) => Array.from(line).length * 6.8);
	const measuredMaxW = lines.reduce((acc, line) => Math.max(acc, widthFn(line)), 0);
	const minTextW = hasValidBounds ? Math.min(36, maxLineWidthPx) : 36;
	const estTextW = Math.max(minTextW, measuredMaxW);
	const badgeW = estTextW + extraW;
	const badgeH = Math.max(
		22,
		Math.max(1, lines.length) * CBCT_ARROW_LINE_HEIGHT_PX + CBCT_ARROW_BADGE_PAD_Y * 2,
	);
	let badgeX = tailPx.x - badgeW * 0.5;
	let badgeY = tailPx.y - badgeH * 0.5;
	if (hasValidBounds && canvasBounds) {
		const minX = CBCT_ARROW_CANVAS_MARGIN_PX;
		const maxX = Math.max(minX, canvasBounds.width - badgeW - CBCT_ARROW_CANVAS_MARGIN_PX);
		badgeX = Math.max(minX, Math.min(maxX, badgeX));
		const minY = CBCT_ARROW_CANVAS_MARGIN_PX;
		const maxY = Math.max(minY, canvasBounds.height - badgeH - CBCT_ARROW_CANVAS_MARGIN_PX);
		badgeY = Math.max(minY, Math.min(maxY, badgeY));
	}
	const delBtnX = badgeX + badgeW - 14;
	const delBtnY = badgeY + badgeH * 0.5;
	return {
		badgeX,
		badgeY,
		badgeW,
		badgeH,
		displayText: lines.join("\n"),
		lines,
		lineHeight: CBCT_ARROW_LINE_HEIGHT_PX,
		padY: CBCT_ARROW_BADGE_PAD_Y,
		delBtnX,
		delBtnY,
	};
}

function isPointInPolygon2D(pt: Point2D, polygon: readonly Point2D[]): boolean {
	if (polygon.length < 3) return false;
	let inside = false;
	for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
		const pi = polygon[i];
		const pj = polygon[j];
		if (!pi || !pj) continue;
		const intersects =
			(pi.y > pt.y) !== (pj.y > pt.y) &&
			pt.x < ((pj.x - pi.x) * (pt.y - pi.y)) / (pj.y - pi.y || 1e-6) + pi.x;
		if (intersects) inside = !inside;
	}
	return inside;
}

function distanceToSegment2D(pt: Point2D, a: Point2D, b: Point2D): number {
	const vx = b.x - a.x;
	const vy = b.y - a.y;
	const len2 = vx * vx + vy * vy;
	if (len2 <= 1e-6) return Math.hypot(pt.x - a.x, pt.y - a.y);
	const t = Math.max(0, Math.min(1, ((pt.x - a.x) * vx + (pt.y - a.y) * vy) / len2));
	return Math.hypot(pt.x - (a.x + t * vx), pt.y - (a.y + t * vy));
}

export function hitTestAreaOrArrow(
	pointerPx: Point2D,
	plane: MprPlane,
	volume: CbctVoxelVolume,
	transform: ViewportTransform,
	areas: readonly CbctAreaMeasurement[],
	arrows: readonly CbctArrowAnnotation[],
	selectedId: string | null | undefined,
	canvasBounds?: CbctCanvasBounds | undefined,
): AreaOrArrowHit | null {
	for (let i = arrows.length - 1; i >= 0; i--) {
		const arrow = arrows[i];
		if (!arrow || arrow.plane !== plane || arrow.isVisible === false) continue;
		const tipPx = slicePxToScreenPx(worldMmToSlicePx(arrow.tipMm, plane, volume), transform);
		const tailPx = slicePxToScreenPx(worldMmToSlicePx(arrow.tailMm, plane, volume), transform);
		const isSelected = selectedId === arrow.id;
		const layout = computeArrowBadgeLayout(tailPx, arrow.text, isSelected, canvasBounds);
		if (
			isSelected &&
			Math.hypot(pointerPx.x - layout.delBtnX, pointerPx.y - layout.delBtnY) <= 12
		) {
			return { type: "arrow_note", id: arrow.id, plane, isDeleteButtonHit: true };
		}
		const insideBadge =
			pointerPx.x >= layout.badgeX &&
			pointerPx.x <= layout.badgeX + layout.badgeW &&
			pointerPx.y >= layout.badgeY &&
			pointerPx.y <= layout.badgeY + layout.badgeH;
		if (insideBadge || distanceToSegment2D(pointerPx, tipPx, tailPx) <= 10) {
			return { type: "arrow_note", id: arrow.id, plane, isDeleteButtonHit: false };
		}
	}

	for (let i = areas.length - 1; i >= 0; i--) {
		const area = areas[i];
		if (!area || area.plane !== plane || area.isVisible === false) continue;
		const ptsPx = area.pointsMm.map((pt) => slicePxToScreenPx(worldMmToSlicePx(pt, plane, volume), transform));
		const isSelected = selectedId === area.id;
		const layout = computeAreaBadgeLayout(ptsPx, area.areaMm2, isSelected);
		if (isSelected && Math.hypot(pointerPx.x - layout.delBtnX, pointerPx.y - layout.cy) <= 12) {
			return { type: "area_polygon", id: area.id, plane, isDeleteButtonHit: true };
		}
		const insideBadge =
			pointerPx.x >= layout.cx - layout.badgeW * 0.5 &&
			pointerPx.x <= layout.cx + layout.badgeW * 0.5 &&
			pointerPx.y >= layout.cy - layout.badgeH * 0.5 &&
			pointerPx.y <= layout.cy + layout.badgeH * 0.5;
		if (insideBadge || isPointInPolygon2D(pointerPx, ptsPx)) {
			return { type: "area_polygon", id: area.id, plane, isDeleteButtonHit: false };
		}
		for (let k = 0; k < ptsPx.length; k++) {
			const a = ptsPx[k];
			const b = ptsPx[(k + 1) % ptsPx.length];
			if (a && b && distanceToSegment2D(pointerPx, a, b) <= 8) {
				return { type: "area_polygon", id: area.id, plane, isDeleteButtonHit: false };
			}
		}
	}

	return null;
}

export function drawCbctAreaMeasurement(
	ctx: CanvasRenderingContext2D,
	pointsPx: readonly Point2D[],
	areaMm2: number,
	isActive = false,
	isDraftPreview = false,
	invertColors = false,
	isVisible = true,
): void {
	if (!isVisible || pointsPx.length < 2) return;
	const first = pointsPx[0];
	if (!first) return;
	ctx.save();
	const strokeColor = isActive
		? (invertColors ? "#c2410c" : "#f59e0b")
		: (invertColors ? "#0284c7" : "#22d3ee");
	const fillColor = isActive
		? "rgba(245, 158, 11, 0.16)"
		: "rgba(34, 211, 238, 0.14)";

	ctx.beginPath();
	ctx.moveTo(first.x, first.y);
	for (let i = 1; i < pointsPx.length; i++) {
		const p = pointsPx[i];
		if (p) ctx.lineTo(p.x, p.y);
	}
	if (pointsPx.length >= 3 && !isDraftPreview) {
		ctx.closePath();
		ctx.fillStyle = fillColor;
		ctx.fill();
	}
	ctx.shadowColor = "rgba(0, 0, 0, 0.9)";
	ctx.shadowBlur = 4;
	ctx.strokeStyle = strokeColor;
	ctx.lineWidth = isActive ? 2.0 : 1.5;
	if (isDraftPreview) ctx.setLineDash([4, 3]);
	ctx.stroke();
	ctx.setLineDash([]);

	for (let i = 0; i < pointsPx.length; i++) {
		const p = pointsPx[i];
		if (!p) continue;
		ctx.fillStyle = i === 0 && isDraftPreview ? "#f59e0b" : strokeColor;
		ctx.beginPath();
		ctx.arc(p.x, p.y, i === 0 && isDraftPreview ? 4.5 : 3.2, 0, Math.PI * 2);
		ctx.fill();
		ctx.strokeStyle = invertColors ? "#09090b" : "#ffffff";
		ctx.lineWidth = 1.2;
		ctx.stroke();
	}

	if (pointsPx.length >= 3) {
		const layout = computeAreaBadgeLayout(pointsPx, areaMm2, isActive && !isDraftPreview);
		ctx.font = "bold 11px monospace";
		const measuredW = ctx.measureText(layout.label).width;
		const badgeW = isActive && !isDraftPreview ? measuredW + 39 : measuredW + 14;
		ctx.fillStyle = CRISP_OVERLAY_PAD_BG;
		ctx.strokeStyle = isActive
			? (invertColors ? "#c2410c" : CRISP_OVERLAY_BORDER_GOLD)
			: (invertColors ? "#0284c7" : CRISP_OVERLAY_BORDER_CYAN);
		ctx.lineWidth = 1.0;
		ctx.beginPath();
		if (typeof ctx.roundRect === "function") {
			ctx.roundRect(layout.cx - badgeW * 0.5, layout.cy - layout.badgeH * 0.5, badgeW, layout.badgeH, 4);
		} else {
			ctx.rect(layout.cx - badgeW * 0.5, layout.cy - layout.badgeH * 0.5, badgeW, layout.badgeH);
		}
		ctx.fill();
		ctx.stroke();
		ctx.shadowBlur = 0;
		ctx.fillStyle = "#f8fafc";
		ctx.textBaseline = "middle";
		if (isActive && !isDraftPreview) {
			ctx.textAlign = "left";
			ctx.fillText(layout.label, layout.cx - badgeW * 0.5 + 8, layout.cy);
			drawMeasurementDeleteButton(ctx, layout.cx + badgeW * 0.5 - 14, layout.cy, 11);
		} else {
			ctx.textAlign = "center";
			ctx.fillText(layout.label, layout.cx, layout.cy);
		}
	}
	ctx.restore();
}

export function drawCbctArrowAnnotation(
	ctx: CanvasRenderingContext2D,
	tipPx: Point2D,
	tailPx: Point2D,
	text: string,
	isActive = false,
	invertColors = false,
	isVisible = true,
	canvasBounds?: CbctCanvasBounds | undefined,
): void {
	if (!isVisible) return;
	const dx = tipPx.x - tailPx.x;
	const dy = tipPx.y - tailPx.y;
	const len = Math.hypot(dx, dy);
	if (len < 2) return;

	ctx.save();
	const strokeColor = isActive
		? (invertColors ? "#c2410c" : "#f59e0b")
		: (invertColors ? "#0284c7" : "#22d3ee");

	ctx.shadowColor = "rgba(0, 0, 0, 0.9)";
	ctx.shadowBlur = 4;
	ctx.strokeStyle = strokeColor;
	ctx.fillStyle = strokeColor;
	ctx.lineWidth = isActive ? 2.2 : 1.8;

	ctx.beginPath();
	ctx.moveTo(tailPx.x, tailPx.y);
	ctx.lineTo(tipPx.x, tipPx.y);
	ctx.stroke();

	const angle = Math.atan2(dy, dx);
	const headLen = 10;
	ctx.beginPath();
	ctx.moveTo(tipPx.x, tipPx.y);
	ctx.lineTo(tipPx.x - headLen * Math.cos(angle - Math.PI / 6), tipPx.y - headLen * Math.sin(angle - Math.PI / 6));
	ctx.lineTo(tipPx.x - headLen * Math.cos(angle + Math.PI / 6), tipPx.y - headLen * Math.sin(angle + Math.PI / 6));
	ctx.closePath();
	ctx.fill();

	const safeText = sanitizeArrowLabelText(text);
	if (safeText.length > 0) {
		ctx.font = "600 11px sans-serif";
		const resolvedBounds = canvasBounds ?? readCanvasBounds(ctx);
		const layout = computeArrowBadgeLayout(
			tailPx,
			safeText,
			isActive,
			resolvedBounds,
			(line) => ctx.measureText(line).width,
		);
		ctx.fillStyle = CRISP_OVERLAY_PAD_BG;
		ctx.strokeStyle = isActive
			? (invertColors ? "#c2410c" : CRISP_OVERLAY_BORDER_GOLD)
			: (invertColors ? "#0284c7" : CRISP_OVERLAY_BORDER_CYAN);
		ctx.lineWidth = 1.0;
		ctx.beginPath();
		if (typeof ctx.roundRect === "function") {
			ctx.roundRect(layout.badgeX, layout.badgeY, layout.badgeW, layout.badgeH, 4);
		} else {
			ctx.rect(layout.badgeX, layout.badgeY, layout.badgeW, layout.badgeH);
		}
		ctx.fill();
		ctx.stroke();
		ctx.shadowBlur = 0;
		ctx.fillStyle = "#f8fafc";
		ctx.textAlign = "left";
		ctx.textBaseline = "middle";
		for (let i = 0; i < layout.lines.length; i++) {
			const line = layout.lines[i];
			if (!line) continue;
			const lineCenterY = layout.badgeY + layout.padY + layout.lineHeight * (i + 0.5);
			ctx.fillText(line, layout.badgeX + CBCT_ARROW_BADGE_PAD_X, lineCenterY);
		}
		if (isActive) {
			drawMeasurementDeleteButton(ctx, layout.delBtnX, layout.delBtnY, 11);
		}
	}
	ctx.restore();
}

export function drawOrthoAreaAndArrowOverlays(
	ctx: CanvasRenderingContext2D,
	params: {
		readonly plane: MprPlane;
		readonly volume: CbctVoxelVolume;
		readonly transform: ViewportTransform;
		readonly invertColors: boolean;
		readonly areaMeasurements?: readonly CbctAreaMeasurement[] | undefined;
		readonly activeArea?: CbctActiveAreaDraft | null | undefined;
		readonly arrowAnnotations?: readonly CbctArrowAnnotation[] | undefined;
		readonly activeArrow?: CbctPendingArrowDraft | null | undefined;
		readonly selectedId?: string | null | undefined;
	},
): void {
	const {
		plane,
		volume,
		transform,
		invertColors,
		areaMeasurements,
		activeArea,
		arrowAnnotations,
		activeArrow,
		selectedId,
	} = params;

	for (const area of areaMeasurements ?? []) {
		if (area.plane !== plane || area.isVisible === false) continue;
		const ptsPx = area.pointsMm.map((pt) => slicePxToScreenPx(worldMmToSlicePx(pt, plane, volume), transform));
		drawCbctAreaMeasurement(ctx, ptsPx, area.areaMm2, selectedId === area.id, false, invertColors, true);
	}

	if (activeArea && activeArea.plane === plane && activeArea.pointsMm.length > 0) {
		const draftPtsMm = [...activeArea.pointsMm, activeArea.cursorMm];
		const ptsPx = draftPtsMm.map((pt) => slicePxToScreenPx(worldMmToSlicePx(pt, plane, volume), transform));
		const draftAreaMm2 = computePolygonAreaMm2(draftPtsMm, plane);
		drawCbctAreaMeasurement(ctx, ptsPx, draftAreaMm2, true, true, invertColors, true);
	}

	for (const arrow of arrowAnnotations ?? []) {
		if (arrow.plane !== plane || arrow.isVisible === false) continue;
		const tipPx = slicePxToScreenPx(worldMmToSlicePx(arrow.tipMm, plane, volume), transform);
		const tailPx = slicePxToScreenPx(worldMmToSlicePx(arrow.tailMm, plane, volume), transform);
		drawCbctArrowAnnotation(ctx, tipPx, tailPx, arrow.text, selectedId === arrow.id, invertColors, true);
	}

	if (activeArrow && activeArrow.plane === plane) {
		const tipPx = slicePxToScreenPx(worldMmToSlicePx(activeArrow.tipMm, plane, volume), transform);
		const tailPx = slicePxToScreenPx(worldMmToSlicePx(activeArrow.tailMm, plane, volume), transform);
		drawCbctArrowAnnotation(ctx, tipPx, tailPx, "", true, invertColors, true);
	}
}
