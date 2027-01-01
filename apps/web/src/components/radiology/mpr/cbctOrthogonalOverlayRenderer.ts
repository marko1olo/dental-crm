import {
	ROMEXIS_COLORS,
	drawCalibratedMillimeterRulers,
	drawRomexisSlabCorridor,
	drawObliqueCrosshairWithRotationHandles,
	drawCbctMeasurementRuler,
	drawCbctAngleMeasurement,
	drawCbctProbeMarker,
	calculateAngleBetween3Points3D,
	getOrthogonalSliceGeometry,
	worldMmToSlicePx,
	slicePxToScreenPx,
} from "../cbctMprMath";
import {
	auditMandibularNerveSafety3D,
	checkImplantSliceIntersection,
	type Implant3DWorldProjection,
} from "../implantSafetyEngine";
import { calculateNerveDistanceGating } from "../cbctCaliperNerveMath";
import type { MprOverlayParams } from "./cbctOverlayTypes";
import { drawOrthoAreaAndArrowOverlays } from "./measurements/cbctAreaArrowTools";

export type OrthogonalMprPlane = "coronal" | "sagittal";

export interface OrthogonalMprAxisSpec {
	readonly plane: OrthogonalMprPlane;
	readonly getWidthPx: (volume: MprOverlayParams["volume"]) => number;
	readonly getPixelSpacingX: (volume: MprOverlayParams["volume"]) => number;
	readonly getInPlaneVoxelX: (pt: { readonly x: number; readonly y: number }) => number;
	readonly getSliceCoordMm: (pt: { readonly x: number; readonly y: number }) => number;
	readonly getTiltDeg: (angles: MprOverlayParams["obliqueAngles"]) => number;
}

export const CORONAL_MPR_AXIS_SPEC: OrthogonalMprAxisSpec = {
	plane: "coronal",
	getWidthPx: (volume) => volume.dimensions.width,
	getPixelSpacingX: (volume) => volume.spacingMm.x,
	getInPlaneVoxelX: (pt) => pt.x,
	getSliceCoordMm: (pt) => pt.y,
	getTiltDeg: (angles) => angles.coronalTiltDeg,
};

export const SAGITTAL_MPR_AXIS_SPEC: OrthogonalMprAxisSpec = {
	plane: "sagittal",
	getWidthPx: (volume) => volume.dimensions.height,
	getPixelSpacingX: (volume) => volume.spacingMm.y,
	getInPlaneVoxelX: (pt) => pt.y,
	getSliceCoordMm: (pt) => pt.x,
	getTiltDeg: (angles) => angles.sagittalTiltDeg,
};

export const ORTHOGONAL_MPR_AXIS_SPECS: Readonly<Record<OrthogonalMprPlane, OrthogonalMprAxisSpec>> = {
	coronal: CORONAL_MPR_AXIS_SPEC,
	sagittal: SAGITTAL_MPR_AXIS_SPEC,
};

function isSameImplantProjection(
	a: Implant3DWorldProjection,
	b: Implant3DWorldProjection | null,
): boolean {
	if (!b) return false;
	if (a === b) return true;
	return (
		a.targetToothFdi === b.targetToothFdi &&
		a.entry3D.x === b.entry3D.x &&
		a.entry3D.y === b.entry3D.y &&
		a.entry3D.z === b.entry3D.z &&
		a.apex3D.x === b.apex3D.x &&
		a.apex3D.y === b.apex3D.y &&
		a.apex3D.z === b.apex3D.z
	);
}

export function drawOrthogonalMprOverlay(
	ctx: CanvasRenderingContext2D,
	params: MprOverlayParams,
	axisSpec: OrthogonalMprAxisSpec,
): void {
	const {
		volume,
		crosshairMm,
		transform,
		invertColors,
		slabMode,
		slabThicknessMm,
		rulers,
		activeRuler,
		angles,
		activeAngle,
		probeMarkers,
		activeProbe,
		selectedMeasurement,
		hoveredMeasurementHandle,
		draggingMeasurementHandle,
		activeTool,
		studioMode,
		implant3DWorld,
		implants3DWorld,
		nerveAuditResult,
		interpolatedNerve3D,
		nervePoints,
		selectedNerveNodeIdx,
		obliqueAngles,
		activeRotationHandle,
		hoveredHandle,
		showEdgeRulers,
		isHovered,
	} = params;

	const { plane } = axisSpec;
	const sliceCoordMm = axisSpec.getSliceCoordMm(crosshairMm);
	const metadata = getOrthogonalSliceGeometry(volume, plane);
	const crosshairSlicePx = worldMmToSlicePx(crosshairMm, plane, volume);
	const zPx = crosshairSlicePx.y;

	ctx.save();
	ctx.translate(transform.panX, transform.panY);
	ctx.scale(transform.zoom, transform.zoom);

	const renderedImplantBadges: Array<{
		pEntry: { x: number; y: number };
		statusColor: string;
		targetToothFdi: number;
	}> = [];
	const orthoImplants =
		implants3DWorld && implants3DWorld.length > 0
			? implants3DWorld
			: implant3DWorld
				? [implant3DWorld]
				: [];

	if (studioMode === "implant" && orthoImplants.length > 0) {
		for (const curImplant of orthoImplants) {
			const gate = checkImplantSliceIntersection(
				curImplant,
				plane,
				sliceCoordMm,
				2.5,
			);
			if (!gate.isIntersecting) continue;

			ctx.save();
			ctx.globalAlpha = gate.alpha;
			const pEntry = worldMmToSlicePx(curImplant.entry3D, plane, volume);
			const pApex = worldMmToSlicePx(curImplant.apex3D, plane, volume);

			const inPlaneSpacing = metadata.pixelSpacingX || 0.4;
			const rPlatPx = (curImplant.platformDiameterMm / 2.0) / inPlaneSpacing;
			const rApexPx = (curImplant.apexDiameterMm / 2.0) / inPlaneSpacing;
			const rHaloPlatPx = rPlatPx + 2.0 / inPlaneSpacing;
			const rHaloApexPx = rApexPx + 2.0 / inPlaneSpacing;

			const dx = pApex.x - pEntry.x;
			const dy = pApex.y - pEntry.y;
			const len = Math.hypot(dx, dy) || 1.0;
			const nx = -dy / len;
			const ny = dx / len;

			const safety =
				interpolatedNerve3D.length >= 2
					? auditMandibularNerveSafety3D(curImplant, interpolatedNerve3D)
					: isSameImplantProjection(curImplant, implant3DWorld)
						? nerveAuditResult
						: { isDangerous: false, isWarning: false };

			const statusColor = safety.isDangerous
				? "#ef4444"
				: safety.isWarning
					? "#f59e0b"
					: "#10b981";
			const statusFill = safety.isDangerous
				? "rgba(239, 68, 68, 0.45)"
				: safety.isWarning
					? "rgba(245, 158, 11, 0.4)"
					: "rgba(16, 185, 129, 0.35)";

			renderedImplantBadges.push({
				pEntry,
				statusColor,
				targetToothFdi: curImplant.targetToothFdi,
			});

			ctx.strokeStyle = statusColor;
			ctx.lineWidth = 1.5;
			ctx.setLineDash([3, 2]);
			ctx.beginPath();
			ctx.moveTo(pEntry.x + nx * rHaloPlatPx, pEntry.y + ny * rHaloPlatPx);
			ctx.lineTo(pApex.x + nx * rHaloApexPx, pApex.y + ny * rHaloApexPx);
			ctx.lineTo(pApex.x - nx * rHaloApexPx, pApex.y - ny * rHaloApexPx);
			ctx.lineTo(pEntry.x - nx * rHaloPlatPx, pEntry.y - ny * rHaloPlatPx);
			ctx.closePath();
			ctx.stroke();
			ctx.setLineDash([]);

			ctx.fillStyle = statusFill;
			ctx.strokeStyle = statusColor;
			ctx.lineWidth = 2.0;
			ctx.beginPath();
			ctx.moveTo(pEntry.x + nx * rPlatPx, pEntry.y + ny * rPlatPx);
			ctx.lineTo(pApex.x + nx * rApexPx, pApex.y + ny * rApexPx);
			ctx.lineTo(pApex.x - nx * rApexPx, pApex.y - ny * rApexPx);
			ctx.lineTo(pEntry.x - nx * rPlatPx, pEntry.y - ny * rPlatPx);
			ctx.closePath();
			ctx.fill();
			ctx.stroke();

			ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
			ctx.lineWidth = 1.0;
			ctx.beginPath();
			ctx.moveTo(pEntry.x, pEntry.y);
			ctx.lineTo(pApex.x, pApex.y);
			ctx.stroke();
			ctx.restore();
		}
	}

	if (slabMode !== "single" && slabThicknessMm > 1.0) {
		drawRomexisSlabCorridor(ctx, {
			orientation: "horizontal",
			centerPx: zPx,
			thicknessMm: slabThicknessMm,
			pixelSpacingMm: metadata.pixelSpacingY,
			lengthPx: metadata.widthPx,
			colorRgba: ROMEXIS_COLORS.axialRgba(0.65),
			fillColorRgba: ROMEXIS_COLORS.axialRgba(0.08),
		});
	}

	if (nervePoints.length > 0) {
		ctx.save();
		ctx.lineCap = "round";
		ctx.lineJoin = "round";

		if (interpolatedNerve3D.length > 1) {
			for (let i = 0; i < interpolatedNerve3D.length - 1; i++) {
				const p1 = interpolatedNerve3D[i];
				const p2 = interpolatedNerve3D[i + 1];
				if (!p1 || !p2) continue;
				const midSliceMm = (axisSpec.getSliceCoordMm(p1) + axisSpec.getSliceCoordMm(p2)) / 2.0;
				const deltaSliceMm = Math.abs(midSliceMm - sliceCoordMm);
				const gating = calculateNerveDistanceGating(deltaSliceMm);

				if (!gating.isVisible) continue;

				const p1Px = worldMmToSlicePx(p1, plane, volume);
				const p2Px = worldMmToSlicePx(p2, plane, volume);

				const haloWidthPx = Math.max(8, 4.0 / (metadata.pixelSpacingX || 0.4));
				ctx.lineWidth = haloWidthPx;
				ctx.setLineDash([5, 3]);
				ctx.strokeStyle = `rgba(245, 158, 11, ${Number((gating.alpha * 0.45).toFixed(3))})`;
				ctx.beginPath();
				ctx.moveTo(p1Px.x, p1Px.y);
				ctx.lineTo(p2Px.x, p2Px.y);
				ctx.stroke();

				ctx.lineWidth = 2.5;
				if (gating.isDashed) {
					ctx.setLineDash([4, 4]);
				} else {
					ctx.setLineDash([]);
				}
				ctx.strokeStyle = `rgba(245, 158, 11, ${Number(gating.alpha.toFixed(3))})`;
				ctx.beginPath();
				ctx.moveTo(p1Px.x, p1Px.y);
				ctx.lineTo(p2Px.x, p2Px.y);
				ctx.stroke();
			}
		}

		ctx.setLineDash([]);
		for (let i = 0; i < nervePoints.length; i++) {
			const pt = nervePoints[i];
			if (!pt) continue;
			const deltaSliceMm = Math.abs(axisSpec.getSliceCoordMm(pt) - sliceCoordMm);
			const gating = calculateNerveDistanceGating(deltaSliceMm);

			if (!gating.isVisible) continue;

			const p = worldMmToSlicePx(pt, plane, volume);
			const isSelected = selectedNerveNodeIdx === i;

			if (nervePoints.length === 1 && i === 0) {
				ctx.strokeStyle = "#10b981";
				ctx.lineWidth = 2.5;
				ctx.beginPath();
				ctx.arc(p.x, p.y, 8, 0, Math.PI * 2);
				ctx.stroke();

				ctx.fillStyle = "rgba(16, 185, 129, 0.45)";
				ctx.beginPath();
				ctx.arc(p.x, p.y, 8, 0, Math.PI * 2);
				ctx.fill();

				ctx.fillStyle = "#10b981";
				ctx.beginPath();
				ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
				ctx.fill();

				ctx.font = "bold 10px monospace";
				ctx.fillStyle = "#34d399";
				ctx.fillText("Seed 1: Foramen mentale", p.x + 11, p.y + 3);
			} else if (isSelected) {
				ctx.strokeStyle = "#38bdf8";
				ctx.lineWidth = 2.0;
				ctx.beginPath();
				ctx.arc(p.x, p.y, 7, 0, Math.PI * 2);
				ctx.stroke();

				ctx.fillStyle = "#38bdf8";
				ctx.beginPath();
				ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
				ctx.fill();
			} else {
				ctx.fillStyle = `rgba(251, 191, 36, ${Number(gating.alpha.toFixed(3))})`;
				ctx.beginPath();
				ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
				ctx.fill();
			}
		}
		ctx.restore();
	}

	ctx.restore();

	// PASS 2: SCREEN-SPACE
	const rawSpX = axisSpec.getPixelSpacingX(volume);
	const rawSpZ = volume.spacingMm.z;
	const hasValidScale =
		!volume.isDisposed &&
		Boolean(volume.data) &&
		Number.isFinite(rawSpX) && rawSpX > 0 &&
		Number.isFinite(rawSpZ) && rawSpZ > 0 &&
		Number.isFinite(metadata.pixelSpacingX) && metadata.pixelSpacingX > 0 &&
		Number.isFinite(metadata.pixelSpacingY) && metadata.pixelSpacingY > 0;
	drawCalibratedMillimeterRulers(ctx, {
		widthPx: metadata.widthPx,
		heightPx: metadata.heightPx,
		pixelSpacingMmX: metadata.pixelSpacingX,
		pixelSpacingMmY: metadata.pixelSpacingY,
		showXAxis: Boolean(showEdgeRulers),
		showYAxis: Boolean(showEdgeRulers),
		showScaleBar: hasValidScale,
		invertColors,
		transform,
	});

	for (const badge of renderedImplantBadges) {
		const pEntryScreen = slicePxToScreenPx(badge.pEntry, transform);
		const badgeY = Math.max(2, pEntryScreen.y - 18);
		ctx.save();
		ctx.fillStyle = "rgba(9, 9, 11, 0.9)";
		ctx.strokeStyle = badge.statusColor;
		ctx.lineWidth = 1;
		ctx.beginPath();
		if (typeof ctx.roundRect === "function") {
			ctx.roundRect(pEntryScreen.x - 13, badgeY, 26, 12, 3);
		} else {
			ctx.rect(pEntryScreen.x - 13, badgeY, 26, 12);
		}
		ctx.fill();
		ctx.stroke();
		ctx.beginPath();
		ctx.moveTo(pEntryScreen.x - 3, badgeY + 12);
		ctx.lineTo(pEntryScreen.x, badgeY + 15);
		ctx.lineTo(pEntryScreen.x + 3, badgeY + 12);
		ctx.closePath();
		ctx.fillStyle = badge.statusColor;
		ctx.fill();
		ctx.fillStyle = "#ffffff";
		ctx.font = "bold 8.5px monospace";
		ctx.textAlign = "center";
		ctx.textBaseline = "middle";
		ctx.fillText(`#${badge.targetToothFdi}`, pEntryScreen.x, badgeY + 6);
		ctx.restore();
	}

	for (const r of rulers) {
		if (r.plane === plane && r.isVisible !== false) {
			const p1 = slicePxToScreenPx(
				worldMmToSlicePx(r.startMm, plane, volume),
				transform,
			);
			const p2 = slicePxToScreenPx(
				worldMmToSlicePx(r.endMm, plane, volume),
				transform,
			);
			const isSelected = selectedMeasurement?.id === r.id;
			const activeH =
				hoveredMeasurementHandle?.id === r.id
					? hoveredMeasurementHandle.handleIndex
					: draggingMeasurementHandle?.id === r.id
						? draggingMeasurementHandle.handleIndex
						: null;
			drawCbctMeasurementRuler(
				ctx,
				p1,
				p2,
				r.distanceMm,
				isSelected,
				activeH,
				invertColors,
			);
		}
	}
	if (activeRuler && activeRuler.plane === plane) {
		const p1 = slicePxToScreenPx(
			worldMmToSlicePx(activeRuler.startMm, plane, volume),
			transform,
		);
		const p2 = slicePxToScreenPx(
			worldMmToSlicePx(activeRuler.currentMm, plane, volume),
			transform,
		);
		const dist = Math.hypot(
			activeRuler.currentMm.x - activeRuler.startMm.x,
			activeRuler.currentMm.y - activeRuler.startMm.y,
			activeRuler.currentMm.z - activeRuler.startMm.z,
		);
		drawCbctMeasurementRuler(ctx, p1, p2, dist, true, null, invertColors);
	}

	for (const a of angles) {
		if (a.plane === plane && a.isVisible !== false) {
			const p1 = slicePxToScreenPx(
				worldMmToSlicePx(a.startMm, plane, volume),
				transform,
			);
			const pv = slicePxToScreenPx(
				worldMmToSlicePx(a.vertexMm, plane, volume),
				transform,
			);
			const p2 = slicePxToScreenPx(
				worldMmToSlicePx(a.endMm, plane, volume),
				transform,
			);
			const isSelected = selectedMeasurement?.id === a.id;
			const activeH =
				hoveredMeasurementHandle?.id === a.id
					? hoveredMeasurementHandle.handleIndex
					: draggingMeasurementHandle?.id === a.id
						? draggingMeasurementHandle.handleIndex
						: null;
			drawCbctAngleMeasurement(ctx, p1, pv, p2, a.angleDeg, isSelected, activeH);
		}
	}
	if (activeAngle && activeAngle.plane === plane) {
		const p1 = slicePxToScreenPx(
			worldMmToSlicePx(activeAngle.startMm, plane, volume),
			transform,
		);
		const pv = activeAngle.vertexMm
			? slicePxToScreenPx(
					worldMmToSlicePx(activeAngle.vertexMm, plane, volume),
					transform,
				)
			: slicePxToScreenPx(
					worldMmToSlicePx(activeAngle.currentMm, plane, volume),
					transform,
				);
		const p2 = slicePxToScreenPx(
			worldMmToSlicePx(activeAngle.currentMm, plane, volume),
			transform,
		);
		const angleDeg = activeAngle.vertexMm
			? calculateAngleBetween3Points3D(
					activeAngle.startMm,
					activeAngle.vertexMm,
					activeAngle.currentMm,
				)
			: 0;
		drawCbctAngleMeasurement(ctx, p1, pv, p2, angleDeg, true, null);
	}

	for (const pm of probeMarkers) {
		if (pm.plane === plane && pm.isVisible !== false) {
			const p = slicePxToScreenPx(
				worldMmToSlicePx(pm.worldMm, plane, volume),
				transform,
			);
			const isSelected = selectedMeasurement?.id === pm.id;
			drawCbctProbeMarker(ctx, p, pm.hu, pm.tissueName, isSelected);
		}
	}
	if (activeProbe && activeProbe.plane === plane && activeTool === "probe") {
		const p = slicePxToScreenPx(
			worldMmToSlicePx(activeProbe.worldMm, plane, volume),
			transform,
		);
		drawCbctProbeMarker(ctx, p, activeProbe.hu, activeProbe.tissueName, true);
	}

	drawOrthoAreaAndArrowOverlays(ctx, {
		plane,
		volume,
		transform,
		invertColors,
		areaMeasurements: params.areaMeasurements,
		activeArea: params.activeArea,
		arrowAnnotations: params.arrowAnnotations,
		activeArrow: params.activeArrow,
		selectedId: selectedMeasurement?.id ?? null,
	});

	const centerScreen = slicePxToScreenPx(crosshairSlicePx, transform);
	drawObliqueCrosshairWithRotationHandles(ctx, {
		widthPx: metadata.widthPx,
		heightPx: metadata.heightPx,
		centerPx: centerScreen,
		plane,
		rotationDeg: axisSpec.getTiltDeg(obliqueAngles),
		activeHandle:
			activeRotationHandle?.plane === plane
				? activeRotationHandle.handle
				: null,
		hoveredHandle:
			hoveredHandle?.plane === plane ? hoveredHandle.handle : null,
		showHandles: true,
		showAngleBadge: true,
		invertColors,
		isHovered,
	});
}
