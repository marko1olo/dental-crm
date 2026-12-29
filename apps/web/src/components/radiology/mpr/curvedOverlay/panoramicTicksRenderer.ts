import type { PanoramicOverlayParams } from "./types";
import {
	panoramicWorldMmToSlicePx,
	resolvePanoProjectionContext,
} from "../../cbctCoordinateMath";
import { ROMEXIS_COLORS } from "../../cbctMprMath";
import { mapSliceToPanoramicX, getPanoramicSliceFanTicks } from "../../dentalCurveEngine";

export function renderFanTicks(
	ctx: CanvasRenderingContext2D,
	crossSections: PanoramicOverlayParams["crossSections"],
	activeCrossSection: PanoramicOverlayParams["activeCrossSection"],
	activePano: PanoramicOverlayParams["activePano"],
	archCurve: PanoramicOverlayParams["archCurve"],
	hoveredToothMarkerFdi: PanoramicOverlayParams["hoveredToothMarkerFdi"],
	canvasHeight: number,
): void {
	const projCtx = resolvePanoProjectionContext(archCurve, activePano, archCurve.totalArcLengthMm);
	const { archGeometry, hasExtendedSpline, hasOffsetFallback, startExtendMm, totalArcLengthMm } = projCtx;
	const denomW = Math.max(1, activePano.widthPx - 1);
	const mapSliceX = (slice: NonNullable<PanoramicOverlayParams["activeCrossSection"]>): number => {
		if (archGeometry && hasExtendedSpline) {
			const px = panoramicWorldMmToSlicePx(
				slice.centerPointMm,
				activePano,
				archGeometry.totalArcLengthMm,
				{ archGeometry },
			).x;
			return Math.round(Math.max(0, Math.min(denomW, px)));
		}
		if (hasOffsetFallback) {
			const ratio = Math.max(0, Math.min(1, (slice.distanceAlongArchMm + startExtendMm) / totalArcLengthMm));
			return Math.round(ratio * denomW);
		}
		return mapSliceToPanoramicX(slice, activePano.widthPx, archCurve.totalArcLengthMm);
	};

	const rawFanTicks = getPanoramicSliceFanTicks(crossSections, activePano.widthPx, archCurve.totalArcLengthMm);
	const fanTicks = (hasExtendedSpline || hasOffsetFallback)
		? rawFanTicks.map((tick, idx) => {
			const slice = crossSections[idx];
			return slice ? { ...tick, panoX: mapSliceX(slice) } : tick;
		})
		: rawFanTicks;
	const activeX = activeCrossSection ? mapSliceX(activeCrossSection) : null;

	for (const tick of fanTicks) {
		const isHovered = hoveredToothMarkerFdi !== null && tick.nearestToothFdi === String(hoveredToothMarkerFdi);
		ctx.strokeStyle = isHovered ? "#38bdf8" : tick.isMajor ? "rgba(255, 255, 255, 0.7)" : "rgba(255, 255, 255, 0.25)";
		ctx.lineWidth = isHovered || tick.isMajor ? 1.5 : 1.0;
		const tickHeightPx = tick.isMajor ? 10 : 5;
		ctx.beginPath();
		ctx.moveTo(tick.panoX, canvasHeight - 1);
		ctx.lineTo(tick.panoX, canvasHeight - 1 - tickHeightPx);
		ctx.stroke();
	}

	if (activeX !== null) {
		ctx.strokeStyle = ROMEXIS_COLORS.crossSection;
		ctx.lineWidth = 2.0;
		ctx.beginPath();
		ctx.moveTo(activeX, 0);
		ctx.lineTo(activeX, canvasHeight);
		ctx.stroke();
	}
}
