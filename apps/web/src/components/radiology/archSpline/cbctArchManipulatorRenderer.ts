import {
	type CbctVoxelVolume,
	worldMmToSlicePx,
	slicePxToScreenPx,
	type ViewportTransform,
} from "../cbctMprMath";
import type { Point2D } from "../cbctCaliperNerveMath";
import type { DentalArchAnchor, DentalArchCurve } from "./cbctArchSplineTypes";
import { collapseToMagneticControlPoints } from "@dental/shared/radiology";

export type ArchControlDisplayMode = "magnetic_5" | "full_16";

export interface DentalArchAnchorHitResult {
	readonly anchor: DentalArchAnchor;
	readonly index: number;
	readonly screenPx: Point2D;
	readonly distancePx: number;
	readonly controlMode?: ArchControlDisplayMode | undefined;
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
		panX: transform?.panX ?? 0, panY: transform?.panY ?? 0, zoom: transform?.zoom ?? 1.0,
	};
	let closestHit: DentalArchAnchorHitResult | null = null;
	let minDistance = Infinity;

	if (controlMode === "magnetic_5") {
		const pts5 =
			archCurve.magneticControlPoints && archCurve.magneticControlPoints.length === 5
				? archCurve.magneticControlPoints
				: collapseToMagneticControlPoints(
						archCurve.anchors.map((a) => ({ xMm: a.positionMm.x, yMm: a.positionMm.y })),
					);
		for (let i = 0; i < pts5.length; i++) {
			const mpt = pts5[i];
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
					isQuadrantRight: i < 2,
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

/** Renders interactive 24x24px dental arch control points (5 magnetic handles or 16 FDI landmarks). */
export function drawDentalArchControlPointManipulators(
	ctx: CanvasRenderingContext2D,
	options: DrawDentalArchManipulatorsOptions,
): void {
	const {
		archCurve, volume, transform, crosshairZMm = 0,
		selectedAnchorIdx = null, hoveredAnchorIdx = null, draggingAnchorIdx = null,
		activeToothFdi = null, invertColors = false, controlMode = "full_16",
	} = options;

	if (!archCurve?.anchors?.length || !volume) return;

	const activeTransform: ViewportTransform = {
		panX: transform?.panX ?? 0, panY: transform?.panY ?? 0, zoom: transform?.zoom ?? 1.0,
	};
	ctx.save();

	if (controlMode === "magnetic_5") {
		const pts5 =
			archCurve.magneticControlPoints && archCurve.magneticControlPoints.length === 5
				? archCurve.magneticControlPoints
				: collapseToMagneticControlPoints(
						archCurve.anchors.map((a) => ({ xMm: a.positionMm.x, yMm: a.positionMm.y })),
					);
		for (let i = 0; i < pts5.length; i++) {
			const mpt = pts5[i];
			if (!mpt) continue;
			const isDragging = draggingAnchorIdx === i;
			const isHovered = hoveredAnchorIdx === i;
			const isSelected = selectedAnchorIdx === i;
			const slicePx = worldMmToSlicePx({ x: mpt.xMm, y: mpt.yMm, z: crosshairZMm }, "axial", volume);
			const screen = slicePxToScreenPx(slicePx, activeTransform);

			// 24x24px tactile ergonomic magnetic handle
			ctx.fillStyle = isDragging
				? "rgba(13, 148, 136, 0.42)"
				: isHovered || isSelected
					? "rgba(45, 212, 191, 0.28)"
					: "rgba(9, 9, 11, 0.65)";
			ctx.strokeStyle = isDragging ? "#06b6d4" : "#0d9488";
			ctx.lineWidth = isDragging || isHovered ? 2.2 : 1.75;
			ctx.beginPath();
			ctx.arc(screen.x, screen.y, isDragging ? 13 : 11, 0, Math.PI * 2);
			ctx.fill();
			ctx.stroke();

			ctx.fillStyle = invertColors ? "#0d9488" : "#2dd4bf";
			ctx.beginPath();
			ctx.arc(screen.x, screen.y, 4.2, 0, Math.PI * 2);
			ctx.fill();

			ctx.fillStyle = "#ffffff";
			ctx.beginPath();
			ctx.arc(screen.x, screen.y, 1.6, 0, Math.PI * 2);
			ctx.fill();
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
			ctx.fillStyle = "rgba(0, 0, 0, 0.75)";
			ctx.beginPath(); ctx.arc(screen.x, screen.y, 14, 0, Math.PI * 2); ctx.fill();
			ctx.fillStyle = "rgba(6, 182, 212, 0.35)"; ctx.strokeStyle = "#06b6d4"; ctx.lineWidth = 2.0;
			ctx.beginPath(); ctx.arc(screen.x, screen.y, 12, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
			ctx.fillStyle = "#ffffff"; ctx.beginPath(); ctx.arc(screen.x, screen.y, 4, 0, Math.PI * 2); ctx.fill();
		} else if (isHovered) {
			ctx.fillStyle = "rgba(0, 0, 0, 0.7)";
			ctx.beginPath(); ctx.arc(screen.x, screen.y, 14, 0, Math.PI * 2); ctx.fill();
			ctx.fillStyle = "rgba(45, 212, 191, 0.22)"; ctx.strokeStyle = "rgba(45, 212, 191, 0.95)"; ctx.lineWidth = 1.5;
			ctx.beginPath(); ctx.arc(screen.x, screen.y, 12, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
			ctx.fillStyle = "#2dd4bf"; ctx.strokeStyle = "#09090b"; ctx.lineWidth = 1.0;
			ctx.beginPath(); ctx.arc(screen.x, screen.y, 3.0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
			ctx.fillStyle = "#ffffff"; ctx.beginPath(); ctx.arc(screen.x, screen.y, 1.2, 0, Math.PI * 2); ctx.fill();
		} else if (isSelected) {
			ctx.fillStyle = "rgba(45, 212, 191, 0.25)"; ctx.strokeStyle = "#2dd4bf"; ctx.lineWidth = 1.5;
			ctx.beginPath(); ctx.arc(screen.x, screen.y, 8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
			ctx.fillStyle = "#ffffff"; ctx.beginPath(); ctx.arc(screen.x, screen.y, 3.0, 0, Math.PI * 2); ctx.fill();
		} else {
			ctx.fillStyle = invertColors ? "#0d9488" : "#2dd4bf";
			ctx.strokeStyle = invertColors ? "#ffffff" : "#09090b"; ctx.lineWidth = 1.0;
			ctx.beginPath(); ctx.arc(screen.x, screen.y, 3.0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
		}
	}
	ctx.restore();
}
