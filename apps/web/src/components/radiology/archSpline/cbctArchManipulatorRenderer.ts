import {
	type CbctVoxelVolume,
	worldMmToSlicePx,
	slicePxToScreenPx,
	type ViewportTransform,
} from "../cbctMprMath";
import type { Point2D } from "../cbctCaliperNerveMath";
import type { DentalArchAnchor, DentalArchCurve } from "./cbctArchSplineTypes";
import { collapseToAdaptiveMagneticHandles } from "@dental/shared/radiology";

export type ArchControlDisplayMode = "magnetic_5" | "full_16";

export interface DentalArchAnchorHitResult {
	readonly anchor: DentalArchAnchor;
	readonly index: number;
	readonly screenPx: Point2D;
	readonly distancePx: number;
	readonly controlMode?: ArchControlDisplayMode | undefined;
}

const PRIMARY_TEAL = "#0d9488";
const PRIMARY_TEAL_RING = "rgba(13, 148, 136, 0.28)";
const PRIMARY_TEAL_DRAG = "rgba(13, 148, 136, 0.44)";
const REVIEW_AMBER = "#d97706";

function resolveAdaptiveHandles(archCurve: DentalArchCurve) {
	if (archCurve.magneticControlPoints && archCurve.magneticControlPoints.length >= 2) {
		return archCurve.magneticControlPoints;
	}
	return collapseToAdaptiveMagneticHandles(
		archCurve.anchors.map((a) => ({ xMm: a.positionMm.x, yMm: a.positionMm.y })),
		{
			jawType: archCurve.jawType,
			fovSizeTier: archCurve.fovSizeTier,
			anatomicalSpan: archCurve.anatomicalSpan,
			isEdentulous: archCurve.isEdentulous,
		},
	);
}

/** Hit-tests screen pointer against dental arch control points on Axial plane (24x24px hitbox). */
export function hitTestDentalArchControlPoint(
	pointerScreenPx: Point2D,
	archCurve: DentalArchCurve,
	volume: CbctVoxelVolume,
	transform?: { readonly panX?: number; readonly panY?: number; readonly zoom?: number } | undefined,
	hitRadiusPx = 12,
	crosshairZMm = 0,
	controlMode: ArchControlDisplayMode = "full_16",
): DentalArchAnchorHitResult | null {
	if (!archCurve?.anchors?.length || !volume) return null;

	const activeTransform: ViewportTransform = {
		panX: transform?.panX ?? 0,
		panY: transform?.panY ?? 0,
		zoom: transform?.zoom ?? 1.0,
	};
	let closestHit: DentalArchAnchorHitResult | null = null;
	let minDistance = Infinity;

	if (controlMode === "magnetic_5") {
		const handles = resolveAdaptiveHandles(archCurve);
		for (let i = 0; i < handles.length; i++) {
			const mpt = handles[i];
			if (!mpt) continue;
			const slicePx = worldMmToSlicePx({ x: mpt.xMm, y: mpt.yMm, z: crosshairZMm }, "axial", volume);
			const screenPx = slicePxToScreenPx(slicePx, activeTransform);
			const dist = Math.hypot(pointerScreenPx.x - screenPx.x, pointerScreenPx.y - screenPx.y);
			if (dist <= Math.max(12, hitRadiusPx) && dist < minDistance) {
				minDistance = dist;
				const syntheticAnchor: DentalArchAnchor = {
					id: `mag-${i}`,
					toothFdi: mpt.role,
					labelRu: mpt.label,
					positionMm: { x: mpt.xMm, y: mpt.yMm },
					isQuadrantRight: i < Math.floor(handles.length / 2),
				};
				closestHit = {
					anchor: syntheticAnchor,
					index: i,
					screenPx,
					distancePx: Number(dist.toFixed(2)),
					controlMode: "magnetic_5",
				};
			}
		}
		return closestHit;
	}

	for (let i = 0; i < archCurve.anchors.length; i++) {
		const anchor = archCurve.anchors[i];
		if (!anchor) continue;
		const slicePx = worldMmToSlicePx({ x: anchor.positionMm.x, y: anchor.positionMm.y, z: crosshairZMm }, "axial", volume);
		const screenPx = slicePxToScreenPx(slicePx, activeTransform);
		const dist = Math.hypot(pointerScreenPx.x - screenPx.x, pointerScreenPx.y - screenPx.y);
		if (dist <= hitRadiusPx && dist < minDistance) {
			minDistance = dist;
			closestHit = { anchor, index: i, screenPx, distancePx: Number(dist.toFixed(2)), controlMode: "full_16" };
		}
	}

	return closestHit;
}

export interface DrawDentalArchManipulatorsOptions {
	readonly archCurve: DentalArchCurve;
	readonly volume: CbctVoxelVolume;
	readonly transform?: { readonly panX?: number; readonly panY?: number; readonly zoom?: number } | undefined;
	readonly crosshairZMm?: number;
	readonly selectedAnchorIdx?: number | null;
	readonly hoveredAnchorIdx?: number | null;
	readonly draggingAnchorIdx?: number | null;
	readonly activeToothFdi?: string | null;
	readonly invertColors?: boolean;
	readonly controlMode?: ArchControlDisplayMode | undefined;
}

/** Renders interactive dental arch control points (adaptive 2..5 magnetic handles or 16 FDI landmarks). */
export function drawDentalArchControlPointManipulators(
	ctx: CanvasRenderingContext2D,
	options: DrawDentalArchManipulatorsOptions,
): void {
	const {
		archCurve,
		volume,
		transform,
		crosshairZMm = 0,
		selectedAnchorIdx = null,
		hoveredAnchorIdx = null,
		draggingAnchorIdx = null,
		activeToothFdi = null,
		invertColors = false,
		controlMode = "full_16",
	} = options;

	if (!archCurve?.anchors?.length || !volume) return;

	const activeTransform: ViewportTransform = {
		panX: transform?.panX ?? 0,
		panY: transform?.panY ?? 0,
		zoom: transform?.zoom ?? 1.0,
	};
	ctx.save();

	const accentColor = archCurve.archFitStatus === "needs_manual_click" ? REVIEW_AMBER : PRIMARY_TEAL;
	if (controlMode === "magnetic_5") {
		const handles = resolveAdaptiveHandles(archCurve);
		for (let i = 0; i < handles.length; i++) {
			const mpt = handles[i];
			if (!mpt) continue;
			const isDragging = draggingAnchorIdx === i;
			const isHovered = hoveredAnchorIdx === i;
			const isSelected = selectedAnchorIdx === i;
			const slicePx = worldMmToSlicePx({ x: mpt.xMm, y: mpt.yMm, z: crosshairZMm }, "axial", volume);
			const screen = slicePxToScreenPx(slicePx, activeTransform);

			ctx.fillStyle = isDragging
				? PRIMARY_TEAL_DRAG
				: isHovered || isSelected
					? PRIMARY_TEAL_RING
					: invertColors
						? "rgba(255, 255, 255, 0.82)"
						: "rgba(9, 9, 11, 0.72)";
			ctx.strokeStyle = accentColor;
			ctx.lineWidth = isDragging || isHovered ? 2.2 : 1.75;
			ctx.beginPath();
			ctx.arc(screen.x, screen.y, isDragging ? 13 : 11, 0, Math.PI * 2);
			ctx.fill();
			ctx.stroke();

			ctx.fillStyle = accentColor;
			ctx.beginPath();
			ctx.arc(screen.x, screen.y, 4.2, 0, Math.PI * 2);
			ctx.fill();

			ctx.fillStyle = "#ffffff";
			ctx.beginPath();
			ctx.arc(screen.x, screen.y, 1.6, 0, Math.PI * 2);
			ctx.fill();

			// Render honest anatomical handle label when hovered, selected, or dragged
			if ((isDragging || isHovered || isSelected) && mpt.label) {
				ctx.font = "500 11px system-ui, -apple-system, sans-serif";
				const textW = ctx.measureText(mpt.label).width;
				const padX = 6;
				const boxW = textW + padX * 2;
				const boxH = 18;
				const bx = screen.x - boxW * 0.5;
				const by = screen.y - 29;
				ctx.fillStyle = invertColors ? "rgba(255, 255, 255, 0.94)" : "rgba(9, 9, 11, 0.88)";
				ctx.strokeStyle = PRIMARY_TEAL;
				ctx.lineWidth = 1;
				ctx.beginPath();
				ctx.roundRect(bx, by, boxW, boxH, 5);
				ctx.fill();
				ctx.stroke();
				ctx.fillStyle = invertColors ? "#0f172a" : "#f8fafc";
				ctx.textAlign = "center";
				ctx.textBaseline = "middle";
				ctx.fillText(mpt.label, screen.x, by + boxH * 0.5 + 0.5);
			}
		}
		ctx.restore();
		return;
	}

	for (let i = 0; i < archCurve.anchors.length; i++) {
		const anchor = archCurve.anchors[i];
		if (!anchor) continue;
		const isDragging = draggingAnchorIdx === i;
		const isHovered = hoveredAnchorIdx === i;
		const isSelected = selectedAnchorIdx === i || (activeToothFdi !== null && anchor.toothFdi === activeToothFdi);
		const slicePx = worldMmToSlicePx({ x: anchor.positionMm.x, y: anchor.positionMm.y, z: crosshairZMm }, "axial", volume);
		const screen = slicePxToScreenPx(slicePx, activeTransform);

		if (isDragging) {
			ctx.fillStyle = "rgba(0, 0, 0, 0.72)";
			ctx.beginPath(); ctx.arc(screen.x, screen.y, 14, 0, Math.PI * 2); ctx.fill();
			ctx.fillStyle = PRIMARY_TEAL_DRAG; ctx.strokeStyle = PRIMARY_TEAL; ctx.lineWidth = 2.0;
			ctx.beginPath(); ctx.arc(screen.x, screen.y, 12, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
			ctx.fillStyle = "#ffffff"; ctx.beginPath(); ctx.arc(screen.x, screen.y, 4, 0, Math.PI * 2); ctx.fill();
		} else if (isHovered) {
			ctx.fillStyle = "rgba(0, 0, 0, 0.68)";
			ctx.beginPath(); ctx.arc(screen.x, screen.y, 14, 0, Math.PI * 2); ctx.fill();
			ctx.fillStyle = PRIMARY_TEAL_RING; ctx.strokeStyle = PRIMARY_TEAL; ctx.lineWidth = 1.5;
			ctx.beginPath(); ctx.arc(screen.x, screen.y, 12, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
			ctx.fillStyle = PRIMARY_TEAL; ctx.strokeStyle = invertColors ? "#ffffff" : "#09090b"; ctx.lineWidth = 1.0;
			ctx.beginPath(); ctx.arc(screen.x, screen.y, 3.0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
			ctx.fillStyle = "#ffffff"; ctx.beginPath(); ctx.arc(screen.x, screen.y, 1.2, 0, Math.PI * 2); ctx.fill();
		} else if (isSelected) {
			ctx.fillStyle = PRIMARY_TEAL_RING; ctx.strokeStyle = PRIMARY_TEAL; ctx.lineWidth = 1.5;
			ctx.beginPath(); ctx.arc(screen.x, screen.y, 8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
			ctx.fillStyle = "#ffffff"; ctx.beginPath(); ctx.arc(screen.x, screen.y, 3.0, 0, Math.PI * 2); ctx.fill();
		} else {
			ctx.fillStyle = PRIMARY_TEAL;
			ctx.strokeStyle = invertColors ? "#ffffff" : "#09090b"; ctx.lineWidth = 1.0;
			ctx.beginPath(); ctx.arc(screen.x, screen.y, 3.0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
		}
	}
	ctx.restore();
}
