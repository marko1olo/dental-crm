import type { PanoramicOverlayParams } from "./types";
import { mapSliceToPanoramicX, projectPointOntoArchSpline } from "../../dentalCurveEngine";

export function renderImplantProjection(
	ctx: CanvasRenderingContext2D,
	activeCrossSection: NonNullable<PanoramicOverlayParams["activeCrossSection"]>,
	implant3DWorld: NonNullable<PanoramicOverlayParams["implant3DWorld"]>,
	activePano: PanoramicOverlayParams["activePano"],
	archCurve: PanoramicOverlayParams["archCurve"],
	nerveAuditResult: PanoramicOverlayParams["nerveAuditResult"],
	prosthetic?: PanoramicOverlayParams["prosthetic"],
	ghostCorrection?: PanoramicOverlayParams["ghostCorrection"],
): { panoX: number; yEntryPx: number; statusColor: string } {
	const panoW = activePano.widthPx;
	const panoH = activePano.heightPx;
	const panoHMm = activePano.heightMm ?? 74.0;
	const totalArchLen = archCurve.totalArcLengthMm || 100.0;
	const denomW = Math.max(1, panoW - 1);
	const pxPerMmX = denomW / totalArchLen;
	const pxPerMmY = panoH / panoHMm;
	const zTopMm = (activePano.centerZMm ?? (archCurve.planeZMm ?? 0.0)) + panoHMm / 2.0;

	const entryArc = archCurve.splinePointsMm.length >= 2
		? projectPointOntoArchSpline({ x: implant3DWorld.entry3D.x, y: implant3DWorld.entry3D.y }, archCurve.splinePointsMm)
		: null;
	const panoXEntry = entryArc
		? Math.max(0, Math.min(denomW, (entryArc.distanceAlongArchMm / totalArchLen) * denomW))
		: mapSliceToPanoramicX(activeCrossSection, panoW, totalArchLen);

	const apexArc = archCurve.splinePointsMm.length >= 2
		? projectPointOntoArchSpline({ x: implant3DWorld.apex3D.x, y: implant3DWorld.apex3D.y }, archCurve.splinePointsMm)
		: null;
	const mdTiltDeg = prosthetic?.mesioDistalDeg ?? 0;
	const lengthMm = Math.max(4, Math.hypot(
		implant3DWorld.apex3D.x - implant3DWorld.entry3D.x,
		implant3DWorld.apex3D.y - implant3DWorld.entry3D.y,
		implant3DWorld.apex3D.z - implant3DWorld.entry3D.z,
	));
	const mdShiftPx = Math.sin((mdTiltDeg * Math.PI) / 180) * lengthMm * pxPerMmX;
	const rawApexX = apexArc
		? (apexArc.distanceAlongArchMm / totalArchLen) * denomW
		: panoXEntry;
	// Include explicit mesio-distal surgical tilt along the OPG panoramic arc
	const panoXApex = Math.max(0, Math.min(denomW, rawApexX + mdShiftPx));

	const yEntryPx = Math.max(0, Math.min(panoH - 1, ((zTopMm - implant3DWorld.entry3D.z) / panoHMm) * panoH));
	const yApexPx = Math.max(0, Math.min(panoH - 1, ((zTopMm - implant3DWorld.apex3D.z) / panoHMm) * panoH));

	const dx = panoXApex - panoXEntry;
	const dy = yApexPx - yEntryPx;
	const axisLenPx = Math.hypot(dx, dy) || 1;
	// Perpendicular unit normal in screen space for tilted implant polygon width
	const nx = -dy / axisLenPx;
	const ny = dx / axisLenPx;

	const rPlatPx = (implant3DWorld.platformDiameterMm / 2.0) * pxPerMmY;
	const rApexPx = (implant3DWorld.apexDiameterMm / 2.0) * pxPerMmY;
	const rHaloPlatPx = rPlatPx + 2.0 * pxPerMmY;
	const rHaloApexPx = rApexPx + 2.0 * pxPerMmY;

	const statusColor = nerveAuditResult.isDangerous ? "#ef4444" : nerveAuditResult.isWarning ? "#f59e0b" : "#10b981";
	const statusFill = nerveAuditResult.isDangerous ? "rgba(239, 68, 68, 0.55)" : nerveAuditResult.isWarning ? "rgba(245, 158, 11, 0.45)" : "rgba(16, 185, 129, 0.4)";

	// 1. 3D Safety Halo tilted along implant axis
	ctx.strokeStyle = statusColor;
	ctx.lineWidth = 1.5;
	ctx.setLineDash([3, 2]);
	ctx.beginPath();
	ctx.moveTo(panoXEntry - nx * rHaloPlatPx, yEntryPx - ny * rHaloPlatPx);
	ctx.lineTo(panoXEntry + nx * rHaloPlatPx, yEntryPx + ny * rHaloPlatPx);
	ctx.lineTo(panoXApex + nx * rHaloApexPx, yApexPx + ny * rHaloApexPx);
	ctx.lineTo(panoXApex - nx * rHaloApexPx, yApexPx - ny * rHaloApexPx);
	ctx.closePath();
	ctx.stroke();
	ctx.setLineDash([]);

	// 2. Crown-Down Virtual Crown + Screw Shaft Exit Ray (green <=15°, amber >15°)
	if (prosthetic?.showVirtualCrown !== false) {
		const crownH = (prosthetic?.crownHeightMm ?? 8.0) * pxPerMmY;
		const crownHalfW = Math.max(rPlatPx * 1.45, 3.2 * pxPerMmX);
		const cxTop = panoXEntry - (dx / axisLenPx) * crownH;
		const cyTop = yEntryPx - (dy / axisLenPx) * crownH;

		ctx.save();
		ctx.fillStyle = "rgba(248, 250, 252, 0.14)";
		ctx.strokeStyle = "rgba(226, 232, 240, 0.55)";
		ctx.lineWidth = 1.2;
		ctx.beginPath();
		ctx.moveTo(panoXEntry - nx * rPlatPx, yEntryPx - ny * rPlatPx);
		ctx.lineTo(panoXEntry + nx * rPlatPx, yEntryPx + ny * rPlatPx);
		ctx.lineTo(cxTop + nx * crownHalfW, cyTop + ny * crownHalfW);
		ctx.lineTo(cxTop - nx * crownHalfW, cyTop - ny * crownHalfW);
		ctx.closePath();
		ctx.fill();
		ctx.stroke();

		// Screw shaft ray with MUA compensation bend
		const muaDeg = prosthetic?.abutmentAngleDeg ?? 0;
		const effectiveDeg = Math.max(0, Math.abs(mdTiltDeg) - muaDeg);
		const shaftAngleRad = ((mdTiltDeg >= 0 ? -effectiveDeg : effectiveDeg) * Math.PI) / 180;
		const rayLenPx = 18 * pxPerMmY;
		const crownDirY = dy >= 0 ? -1 : 1;
		const rayEndX = panoXEntry + Math.sin(shaftAngleRad) * rayLenPx;
		const rayEndY = yEntryPx + crownDirY * Math.cos(shaftAngleRad) * rayLenPx;
		ctx.strokeStyle = effectiveDeg <= 15 ? "#10b981" : "#f59e0b";
		ctx.lineWidth = 1.8;
		ctx.setLineDash([4, 2]);
		ctx.beginPath();
		ctx.moveTo(panoXEntry, yEntryPx);
		ctx.lineTo(rayEndX, rayEndY);
		ctx.stroke();
		ctx.setLineDash([]);
		ctx.restore();
	}

	// 3. Tilted Implant Body
	ctx.fillStyle = statusFill;
	ctx.strokeStyle = statusColor;
	ctx.lineWidth = 2.0;
	ctx.beginPath();
	ctx.moveTo(panoXEntry - nx * rPlatPx, yEntryPx - ny * rPlatPx);
	ctx.lineTo(panoXEntry + nx * rPlatPx, yEntryPx + ny * rPlatPx);
	ctx.lineTo(panoXApex + nx * rApexPx, yApexPx + ny * rApexPx);
	ctx.lineTo(panoXApex - nx * rApexPx, yApexPx - ny * rApexPx);
	ctx.closePath();
	ctx.fill();
	ctx.stroke();

	// 4. True tilted surgical axis centerline
	ctx.strokeStyle = "#ffffff";
	ctx.lineWidth = 1.1;
	ctx.beginPath();
	ctx.moveTo(panoXEntry, yEntryPx);
	ctx.lineTo(panoXApex, yApexPx);
	ctx.stroke();

	// 5. Advisory Ghost-axis overlay (from «Проверить позицию»)
	if (ghostCorrection) {
		const gDzPx = (ghostCorrection.dzMm ?? 0) * pxPerMmY;
		const gEntryY = yEntryPx - gDzPx;
		const gMdShiftPx = Math.sin((ghostCorrection.mesioDistalDeg * Math.PI) / 180) * lengthMm * pxPerMmX;
		const gApexX = panoXEntry + gMdShiftPx;
		const gApexY = gEntryY + Math.cos((ghostCorrection.mesioDistalDeg * Math.PI) / 180) * lengthMm * pxPerMmY;
		ctx.save();
		ctx.strokeStyle = "#22d3ee";
		ctx.lineWidth = 2.0;
		ctx.setLineDash([5, 4]);
		ctx.beginPath();
		ctx.moveTo(panoXEntry, gEntryY);
		ctx.lineTo(gApexX, gApexY);
		ctx.stroke();
		ctx.setLineDash([]);
		ctx.restore();
	}

	return { panoX: panoXEntry, yEntryPx, statusColor };
}
