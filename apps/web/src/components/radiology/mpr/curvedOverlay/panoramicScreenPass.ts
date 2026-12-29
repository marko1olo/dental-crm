import type { PanoramicOverlayParams } from "./types";
import { drawCalibratedMillimeterRulers, slicePxToScreenPx } from "../../cbctMprMath";
import { buildPanoArchGeometry, panoramicWorldMmToSlicePx } from "../../cbctCoordinateMath";
import { drawScreenSpaceMeasurements } from "./screenSpaceMeasurements";

export function drawPanoramicScreenPass(
	ctx: CanvasRenderingContext2D,
	params: PanoramicOverlayParams,
	worldResult: { panoImplantX: number | null; panoImplantYEntry: number | null; panoImplantStatusColor: string },
): void {
	const {
		activePano, archCurve, invertColors, transform, implant3DWorld,
		rulers = [], activeRuler = null, angles = [], activeAngle = null,
		selectedMeasurement = null, hoveredMeasurementHandle = null, draggingMeasurementHandle = null,
	} = params;

	const panoSpacingX = activePano.widthPx > 0 ? archCurve.totalArcLengthMm / activePano.widthPx : 0;
	const panoSpacingY = activePano.heightPx > 0 ? (activePano.heightMm ?? 74.0) / activePano.heightPx : 0;
	const hasValidPanoScale =
		Boolean(params.volume && !params.volume.isDisposed && params.volume.data) &&
		activePano.widthPx > 0 &&
		activePano.heightPx > 0 &&
		Number.isFinite(panoSpacingX) && panoSpacingX > 0 &&
		Number.isFinite(panoSpacingY) && panoSpacingY > 0;

	drawCalibratedMillimeterRulers(ctx, {
		widthPx: activePano.widthPx,
		heightPx: activePano.heightPx,
		pixelSpacingMmX: panoSpacingX,
		pixelSpacingMmY: panoSpacingY,
		showScaleBar: hasValidPanoScale,
		invertColors,
		transform,
	});

	if (worldResult.panoImplantX !== null && worldResult.panoImplantYEntry !== null && implant3DWorld) {
		const pEntryScreen = slicePxToScreenPx(
			{ x: worldResult.panoImplantX, y: worldResult.panoImplantYEntry },
			transform,
		);
		const badgeY = Math.max(2, pEntryScreen.y - 18);
		const badgeCenterX = Math.max(15, Math.min(ctx.canvas.width - 15, pEntryScreen.x));
		const tipX = Math.max(badgeCenterX - 8, Math.min(badgeCenterX + 8, pEntryScreen.x));
		ctx.save();
		ctx.fillStyle = "rgba(9, 9, 11, 0.9)";
		ctx.strokeStyle = worldResult.panoImplantStatusColor;
		ctx.lineWidth = 1;
		ctx.beginPath();
		if (typeof ctx.roundRect === "function") {
			ctx.roundRect(badgeCenterX - 13, badgeY, 26, 12, 3);
		} else {
			ctx.rect(badgeCenterX - 13, badgeY, 26, 12);
		}
		ctx.fill();
		ctx.stroke();
		ctx.beginPath();
		ctx.moveTo(tipX - 3, badgeY + 12);
		ctx.lineTo(tipX, badgeY + 15);
		ctx.lineTo(tipX + 3, badgeY + 12);
		ctx.closePath();
		ctx.fillStyle = worldResult.panoImplantStatusColor;
		ctx.fill();
		ctx.fillStyle = "#ffffff";
		ctx.font = "bold 8.5px monospace";
		ctx.textAlign = "center";
		ctx.textBaseline = "middle";
		ctx.fillText(`#${implant3DWorld.targetToothFdi}`, badgeCenterX, badgeY + 6);
		ctx.restore();
	}

	const panoArchGeometry = buildPanoArchGeometry(archCurve, activePano, archCurve.totalArcLengthMm);
	drawScreenSpaceMeasurements(
		ctx,
		"panoramic",
		(pt) =>
			slicePxToScreenPx(
				panoramicWorldMmToSlicePx(
					pt,
					activePano,
					panoArchGeometry?.totalArcLengthMm ?? archCurve.totalArcLengthMm,
					panoArchGeometry ? { archGeometry: panoArchGeometry } : undefined,
				),
				transform,
			),
		invertColors,
		rulers,
		activeRuler,
		angles,
		activeAngle,
		selectedMeasurement?.id,
		hoveredMeasurementHandle,
		draggingMeasurementHandle,
	);
}
