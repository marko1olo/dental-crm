import type React from "react";
import type {
	CbctVoxelVolume,
	MprPlane,
	ObliqueRotationAngles,
	Point2D,
	Point3D,
	ViewportTransform,
} from "../../cbctMprMath";
import {
	DEFAULT_VIEWPORT_TRANSFORM,
	mapCanvasPointerToWorldMmWithTransform,
} from "../../cbctMprMath";
import type { DentalArchCurve } from "../../dentalCurveEngine";
import {
	hitTestDentalArchControlPoint,
	updateDentalArchAnchorPosition,
	updateMagneticArchControlPoint,
	type ArchControlDisplayMode,
} from "../../dentalCurveEngine";
import {
	extractAxialMIPSlab,
	snapWorldPointToAlveolarRidge,
	type AxialMIPSlab,
	type CbctHuCalibrationResult,
} from "../../cbctAutoArchEngine";
import type { StudioMode } from "../cbctStudioTypes";
import { DENTAL_ARCH_ANCHOR_HIT_RADIUS } from "./constants";

/**
 * Layer 2: Dental Arch Spline Anchor Interaction Handlers (Adaptive 2..5 Magnetic + 16-point modes).
 * Caches the 6 mm working-grid snap MIP keyed by `(volume.id, Math.round(z * 2))` so mousemove
 * drag runs at 60 FPS with zero per-event full-slab extraction.
 */
interface SnapMipCacheEntry {
	key: string;
	slab: AxialMIPSlab;
}
let cachedSnapMip: SnapMipCacheEntry | null = null;

function getOrBuildSnapMip(
	volume: CbctVoxelVolume,
	zMm: number,
	calibration?: CbctHuCalibrationResult,
): AxialMIPSlab {
	const cacheKey = `${volume.id}:${Math.round(zMm * 2)}`;
	if (cachedSnapMip && cachedSnapMip.key === cacheKey) {
		return cachedSnapMip.slab;
	}
	const slab = extractAxialMIPSlab(volume, zMm, 6.0, "mip", {
		suppressMetalArtifacts: true,
		skipGlareMap: true,
		maxGridDim: 256,
		...(calibration !== undefined ? { calibration } : {}),
	});
	cachedSnapMip = { key: cacheKey, slab };
	return slab;
}

export function clearSnapMipCache(): void {
	cachedSnapMip = null;
}

export interface DentalArchInteractionContext {
	plane: MprPlane;
	showDentalArch: boolean;
	archCurve: DentalArchCurve;
	studioMode: StudioMode;
	pointerPx: Point2D;
	volume: CbctVoxelVolume;
	axialTransform: ViewportTransform;
	crosshairZ: number;
	setIsDraggingArchAnchor: React.Dispatch<React.SetStateAction<number | null>>;
	archControlMode?: ArchControlDisplayMode | undefined;
	setIsDraggingArchCurve?: ((dragging: boolean) => void) | undefined;
}

/**
 * Hit tests dental arch control point on Axial plane.
 * Returns true if an anchor point was hit and dragging started.
 */
export function handleDentalArchMouseDownHit(
	ctx: DentalArchInteractionContext,
): boolean {
	const {
		plane,
		showDentalArch,
		archCurve,
		studioMode,
		pointerPx,
		volume,
		axialTransform,
		crosshairZ,
		setIsDraggingArchAnchor,
		archControlMode = "full_16",
		setIsDraggingArchCurve,
	} = ctx;

	if (
		plane === "axial" &&
		showDentalArch &&
		archCurve &&
		studioMode === "panoramic"
	) {
		const archHit = hitTestDentalArchControlPoint(
			pointerPx,
			archCurve,
			volume,
			axialTransform,
			DENTAL_ARCH_ANCHOR_HIT_RADIUS,
			crosshairZ,
			archControlMode,
		);
		if (archHit) {
			setIsDraggingArchAnchor(archHit.index);
			setIsDraggingArchCurve?.(true);
			return true;
		}
	}
	return false;
}

/**
 * Updates pending anchor drag position (with 3mm magnetic ridge snap unless Alt held)
 * and schedules rAF update for 60 FPS coarsePreview dragging.
 */
export function handleDentalArchDragMouseMove(
	isDraggingArchAnchor: number,
	canvas: Pick<HTMLCanvasElement, "width" | "height">,
	pointerPx: Point2D,
	crosshairMm: Point3D,
	obliqueAngles: ObliqueRotationAngles,
	axialTransform: ViewportTransform,
	volume: CbctVoxelVolume,
	pendingArchAnchorMmRef: React.MutableRefObject<{
		index: number;
		positionMm: Point2D;
	} | null>,
	rafArchAnchorIdRef: React.MutableRefObject<number | null>,
	setArchCurve: React.Dispatch<React.SetStateAction<DentalArchCurve>>,
	archControlMode: ArchControlDisplayMode = "magnetic_5",
	altKey = false,
	calibration?: CbctHuCalibrationResult,
): void {
	const currentTransform = axialTransform ?? DEFAULT_VIEWPORT_TRANSFORM;
	const rawPointMm = mapCanvasPointerToWorldMmWithTransform(
		pointerPx,
		{ width: canvas.width, height: canvas.height },
		"axial",
		crosshairMm,
		obliqueAngles,
		currentTransform,
		volume,
	);
	let targetPoint: Point2D = { x: rawPointMm.x, y: rawPointMm.y };
	if (archControlMode === "magnetic_5" && !altKey && volume?.data) {
		const mip = getOrBuildSnapMip(volume, crosshairMm.z, calibration);
		targetPoint = snapWorldPointToAlveolarRidge(mip, targetPoint, 3.0, calibration);
	}
	pendingArchAnchorMmRef.current = {
		index: isDraggingArchAnchor,
		positionMm: targetPoint,
	};
	if (rafArchAnchorIdRef.current === null) {
		rafArchAnchorIdRef.current = requestAnimationFrame(() => {
			if (pendingArchAnchorMmRef.current) {
				const { index, positionMm } = pendingArchAnchorMmRef.current;
				setArchCurve((prev) =>
					archControlMode === "magnetic_5"
						? updateMagneticArchControlPoint(prev, index, positionMm)
						: updateDentalArchAnchorPosition(prev, index, positionMm),
				);
			}
			rafArchAnchorIdRef.current = null;
		});
	}
}

/**
 * Updates hovered arch anchor index when mouse moves across Axial canvas.
 */
export function handleDentalArchHoverMouseMove(
	plane: MprPlane,
	showDentalArch: boolean,
	archCurve: DentalArchCurve,
	studioMode: StudioMode,
	pointerPx: Point2D,
	volume: CbctVoxelVolume,
	axialTransform: ViewportTransform,
	crosshairZ: number,
	hoveredArchAnchorIdx: number | null,
	setHoveredArchAnchorIdx: React.Dispatch<React.SetStateAction<number | null>>,
	archControlMode: ArchControlDisplayMode = "full_16",
): void {
	if (
		plane === "axial" &&
		showDentalArch &&
		archCurve &&
		studioMode === "panoramic"
	) {
		const archHit = hitTestDentalArchControlPoint(
			pointerPx,
			archCurve,
			volume,
			axialTransform,
			DENTAL_ARCH_ANCHOR_HIT_RADIUS,
			crosshairZ,
			archControlMode,
		);
		if (archHit) {
			if (hoveredArchAnchorIdx !== archHit.index)
				setHoveredArchAnchorIdx(archHit.index);
		} else if (hoveredArchAnchorIdx !== null) {
			setHoveredArchAnchorIdx(null);
		}
	} else if (hoveredArchAnchorIdx !== null && plane === "axial") {
		setHoveredArchAnchorIdx(null);
	}
}
