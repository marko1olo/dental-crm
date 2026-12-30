import {
	ROMEXIS_COLORS,
	drawCalibratedMillimeterRulers,
	drawRomexisSlabCorridor,
	drawObliqueCrosshairWithRotationHandles,
	drawCbctMeasurementRuler,
	drawCbctAngleMeasurement,
	drawCbctProbeMarker,
	calculateAngleBetween3Points3D,
	worldMmToSlicePx,
	slicePxToScreenPx,
	worldMmToVoxel,
} from "../cbctMprMath";
import { checkImplantSliceIntersection } from "../implantSafetyEngine";
import {
	calculateNerveDistanceGating,
	drawMandibularNerveBadge,
} from "../cbctCaliperNerveMath";
import type { MprOverlayParams } from "./cbctOverlayTypes";
import { drawOrthoAreaAndArrowOverlays } from "./measurements/cbctAreaArrowTools";

export function drawCoronalMprOverlay(
	ctx: CanvasRenderingContext2D,
	params: MprOverlayParams,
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

	const metadata = {
		widthPx: volume.dimensions.width,
		heightPx: volume.dimensions.depth,
		pixelSpacingX: volume.spacingMm.x,
		pixelSpacingY: volume.spacingMm.z,
	};
	const vox = worldMmToVoxel(crosshairMm, volume);
	const zPx = metadata.heightPx - 1 - vox.z;

	ctx.save();
	ctx.translate(transform.panX, transform.panY);
	ctx.scale(transform.zoom, transform.zoom);

	let coronalImplantPEntry: { x: number; y: number } | null = null;
	let coronalImplantStatusColor = "#10b981";

	if (studioMode === "implant" && implant3DWorld) {
		const coronalGate = checkImplantSliceIntersection(
			implant3DWorld,
			"coronal",
			crosshairMm.y,
			2.5,
		);
		if (coronalGate.isIntersecting) {
			ctx.save();
			ctx.globalAlpha = coronalGate.alpha;
			const vEntry = worldMmToVoxel(implant3DWorld.entry3D, volume);
			const vApex = worldMmToVoxel(implant3DWorld.apex3D, volume);
			const depthMax = volume.dimensions.depth - 1;

			const pEntry = { x: vEntry.x, y: depthMax - vEntry.z };
			const pApex = { x: vApex.x, y: depthMax - vApex.z };
			coronalImplantPEntry = pEntry;

			const spX = volume.spacingMm.x || 0.4;
			const rPlatPx = (implant3DWorld.platformDiameterMm / 2.0) / spX;
			const rApexPx = (implant3DWorld.apexDiameterMm / 2.0) / spX;
			const rHaloPlatPx = rPlatPx + 2.0 / spX;
			const rHaloApexPx = rApexPx + 2.0 / spX;

			const dx = pApex.x - pEntry.x;
			const dy = pApex.y - pEntry.y;
			const len = Math.hypot(dx, dy) || 1.0;
			const nx = -dy / len;
			const ny = dx / len;

			const statusColor = nerveAuditResult.isDangerous
				? "#ef4444"
				: nerveAuditResult.isWarning
					? "#f59e0b"
					: "#10b981";
			coronalImplantStatusColor = statusColor;
			const statusFill = nerveAuditResult.isDangerous
				? "rgba(239, 68, 68, 0.45)"
				: nerveAuditResult.isWarning
					? "rgba(245, 158, 11, 0.4)"
					: "rgba(16, 185, 129, 0.35)";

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
				const midY = (p1.y + p2.y) / 2.0;
				const deltaY = Math.abs(midY - crosshairMm.y);
				const gating = calculateNerveDistanceGating(deltaY);

				if (!gating.isVisible) continue;

				const p1Px = worldMmToSlicePx(p1, "coronal", volume);
				const p2Px = worldMmToSlicePx(p2, "coronal", volume);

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
			const deltaY = Math.abs(pt.y - crosshairMm.y);
			const gating = calculateNerveDistanceGating(deltaY);

			if (!gating.isVisible) continue;

			const p = worldMmToSlicePx(pt, "coronal", volume);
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
	const hasValidScale =
		!volume.isDisposed &&
		Boolean(volume.data) &&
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

	if (coronalImplantPEntry && implant3DWorld) {
		const pEntryScreen = slicePxToScreenPx(coronalImplantPEntry, transform);
		const badgeY = Math.max(2, pEntryScreen.y - 18);
		ctx.save();
		ctx.fillStyle = "rgba(9, 9, 11, 0.9)";
		ctx.strokeStyle = coronalImplantStatusColor;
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
		ctx.fillStyle = coronalImplantStatusColor;
		ctx.fill();
		ctx.fillStyle = "#ffffff";
		ctx.font = "bold 8.5px monospace";
		ctx.textAlign = "center";
		ctx.textBaseline = "middle";
		ctx.fillText(`#${implant3DWorld.targetToothFdi}`, pEntryScreen.x, badgeY + 6);
		ctx.restore();
	}

	for (const r of rulers) {
		if (r.plane === "coronal" && r.isVisible !== false) {
			const p1 = slicePxToScreenPx(
				worldMmToSlicePx(r.startMm, "coronal", volume),
				transform,
			);
			const p2 = slicePxToScreenPx(
				worldMmToSlicePx(r.endMm, "coronal", volume),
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
	if (activeRuler && activeRuler.plane === "coronal") {
		const p1 = slicePxToScreenPx(
			worldMmToSlicePx(activeRuler.startMm, "coronal", volume),
			transform,
		);
		const p2 = slicePxToScreenPx(
			worldMmToSlicePx(activeRuler.currentMm, "coronal", volume),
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
		if (a.plane === "coronal" && a.isVisible !== false) {
			const p1 = slicePxToScreenPx(
				worldMmToSlicePx(a.startMm, "coronal", volume),
				transform,
			);
			const pv = slicePxToScreenPx(
				worldMmToSlicePx(a.vertexMm, "coronal", volume),
				transform,
			);
			const p2 = slicePxToScreenPx(
				worldMmToSlicePx(a.endMm, "coronal", volume),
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

	for (const pm of probeMarkers) {
		if (pm.plane === "coronal" && pm.isVisible !== false) {
			const p = slicePxToScreenPx(
				worldMmToSlicePx(pm.worldMm, "coronal", volume),
				transform,
			);
			const isSelected = selectedMeasurement?.id === pm.id;
			drawCbctProbeMarker(ctx, p, pm.hu, pm.tissueName, isSelected);
		}
	}
	if (activeProbe && activeProbe.plane === "coronal" && activeTool === "probe") {
		const p = slicePxToScreenPx(
			worldMmToSlicePx(activeProbe.worldMm, "coronal", volume),
			transform,
		);
		drawCbctProbeMarker(ctx, p, activeProbe.hu, activeProbe.tissueName, true);
	}

	drawOrthoAreaAndArrowOverlays(ctx, {
		plane: "coronal",
		volume,
		transform,
		invertColors,
		areaMeasurements: params.areaMeasurements,
		activeArea: params.activeArea,
		arrowAnnotations: params.arrowAnnotations,
		activeArrow: params.activeArrow,
		selectedId: selectedMeasurement?.id ?? null,
	});

	const centerScreen = slicePxToScreenPx({ x: vox.x, y: zPx }, transform);
	drawObliqueCrosshairWithRotationHandles(ctx, {
		widthPx: metadata.widthPx,
		heightPx: metadata.heightPx,
		centerPx: centerScreen,
		plane: "coronal",
		rotationDeg: obliqueAngles.coronalTiltDeg,
		activeHandle:
			activeRotationHandle?.plane === "coronal"
				? activeRotationHandle.handle
				: null,
		hoveredHandle:
			hoveredHandle?.plane === "coronal" ? hoveredHandle.handle : null,
		showHandles: true,
		showAngleBadge: true,
		invertColors,
		isHovered,
	});
}
