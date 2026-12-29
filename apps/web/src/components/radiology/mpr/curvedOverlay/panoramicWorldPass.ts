import type { PanoramicOverlayParams } from "./types";
import { resolvePanoProjectionContext, world3DToPanoNorm } from "../../cbctCoordinateMath";
import { ROMEXIS_COLORS, drawRomexisSlabCorridor } from "../../cbctMprMath";
import { renderNerveProjection } from "./panoramicNerveRenderer";
import { renderImplantProjection } from "./panoramicImplantRenderer";
import { renderFanTicks } from "./panoramicTicksRenderer";

export interface PanoramicWorldPassResult {
	readonly panoImplantX: number | null;
	readonly panoImplantYEntry: number | null;
	readonly panoImplantStatusColor: string;
}

export function drawPanoramicWorldPass(
	ctx: CanvasRenderingContext2D,
	params: PanoramicOverlayParams,
): PanoramicWorldPassResult {
	const {
		activePano, volume, crosshairMm, transform, slabMode, slabThicknessMm,
		interpolatedNerve3D, archCurve, nervePoints, studioMode,
		activeCrossSection, implant3DWorld, nerveAuditResult, crossSections,
		hoveredToothMarkerFdi,
	} = params;
	const canvas = ctx.canvas;

	ctx.save();
	ctx.translate(transform.panX, transform.panY);
	ctx.scale(transform.zoom, transform.zoom);

	if (volume) {
		const projCtx = resolvePanoProjectionContext(archCurve, activePano, archCurve.totalArcLengthMm);
		const { archGeometry, centerZMm, heightMm: panoHMm, zTopMm, hasOffsetFallback, startExtendMm, totalArcLengthMm } = projCtx;
		const zBottomMm = centerZMm - panoHMm / 2.0;
		const hasTilt = Boolean(archGeometry?.occlusalPlaneTilt?.isCorrected && archGeometry.splinePointsMm.length >= 2);

		if (hasTilt && archGeometry) {
			const splinePts = archGeometry.splinePointsMm;
			const maxSamples = 64;
			const step = Math.max(1, Math.floor((splinePts.length - 1) / (maxSamples - 1)));
			const curvePts: Array<{ x: number; y: number }> = [];
			let hasVisibleSegment = false;
			const pushSplineSample = (pt: { readonly x: number; readonly y: number }) => {
				const mapped = world3DToPanoNorm(
					{ xMm: pt.x, yMm: pt.y, zMm: crosshairMm.z },
					archGeometry,
				);
				const xPx = hasOffsetFallback
					? Math.max(0, Math.min(1, (mapped.arcLengthMm + startExtendMm) / totalArcLengthMm)) * canvas.width
					: (mapped.uNorm / 1000) * canvas.width;
				const yPx = ((zTopMm - (crosshairMm.z - mapped.zOffsetMm)) / panoHMm) * activePano.heightPx;
				if (yPx >= 0 && yPx <= activePano.heightPx) hasVisibleSegment = true;
				curvePts.push({ x: xPx, y: yPx });
			};
			for (let i = 0; i < splinePts.length; i += step) {
				const pt = splinePts[i];
				if (pt) pushSplineSample(pt);
			}
			const lastIdx = splinePts.length - 1;
			const lastPt = splinePts[lastIdx];
			if (lastPt && lastIdx % step !== 0) {
				pushSplineSample(lastPt);
			}

			if (hasVisibleSegment && curvePts.length >= 2) {
				if (slabMode !== "single" && slabThicknessMm > 1.0) {
					const halfSlabPx = (slabThicknessMm / 2.0) * (activePano.heightPx / panoHMm);
					ctx.save();
					ctx.fillStyle = ROMEXIS_COLORS.axialRgba(0.08);
					ctx.beginPath();
					for (let i = 0; i < curvePts.length; i++) {
						const p = curvePts[i];
						if (!p) continue;
						if (i === 0) ctx.moveTo(p.x, p.y - halfSlabPx);
						else ctx.lineTo(p.x, p.y - halfSlabPx);
					}
					for (let i = curvePts.length - 1; i >= 0; i--) {
						const p = curvePts[i];
						if (!p) continue;
						ctx.lineTo(p.x, p.y + halfSlabPx);
					}
					ctx.closePath();
					ctx.fill();
					ctx.strokeStyle = ROMEXIS_COLORS.axialRgba(0.6);
					ctx.lineWidth = 1.0;
					ctx.setLineDash([4, 3]);
					for (const sign of [-1, 1] as const) {
						ctx.beginPath();
						for (let i = 0; i < curvePts.length; i++) {
							const p = curvePts[i];
							if (!p) continue;
							if (i === 0) ctx.moveTo(p.x, p.y + sign * halfSlabPx);
							else ctx.lineTo(p.x, p.y + sign * halfSlabPx);
						}
						ctx.stroke();
					}
					ctx.setLineDash([]);
					ctx.restore();
				}
				ctx.strokeStyle = ROMEXIS_COLORS.axial;
				ctx.lineWidth = 1.2;
				ctx.beginPath();
				for (let i = 0; i < curvePts.length; i++) {
					const p = curvePts[i];
					if (!p) continue;
					if (i === 0) ctx.moveTo(p.x, p.y);
					else ctx.lineTo(p.x, p.y);
				}
				ctx.stroke();
			}
		} else {
			const zPx = Math.round(((zTopMm - crosshairMm.z) / panoHMm) * activePano.heightPx);
			if (crosshairMm.z >= zBottomMm && crosshairMm.z <= zTopMm) {
				if (slabMode !== "single" && slabThicknessMm > 1.0) {
					drawRomexisSlabCorridor(ctx, {
						orientation: "horizontal", centerPx: zPx, thicknessMm: slabThicknessMm,
						pixelSpacingMm: panoHMm / activePano.heightPx, lengthPx: canvas.width,
						colorRgba: ROMEXIS_COLORS.axialRgba(0.6), fillColorRgba: ROMEXIS_COLORS.axialRgba(0.08),
					});
				}
				ctx.strokeStyle = ROMEXIS_COLORS.axial;
				ctx.lineWidth = 1.2;
				ctx.beginPath();
				ctx.moveTo(0, zPx);
				ctx.lineTo(canvas.width, zPx);
				ctx.stroke();
			}
		}
	}

	if (interpolatedNerve3D.length > 1) {
		renderNerveProjection(ctx, interpolatedNerve3D, nervePoints, archCurve, activePano);
	}

	let panoImplantX: number | null = null;
	let panoImplantYEntry: number | null = null;
	let panoImplantStatusColor = "#10b981";

	const implantsList =
		params.implants3DWorld && params.implants3DWorld.length > 0
			? params.implants3DWorld
			: implant3DWorld
				? [implant3DWorld]
				: [];
	const isUpperFdi = (fdi: number) => (fdi >= 11 && fdi <= 28) || (fdi >= 51 && fdi <= 65);
	const jawImplants = implantsList.filter((imp) => isUpperFdi(imp.targetToothFdi) === (archCurve.jawType === "maxilla"));
	const visibleImplants = jawImplants.length > 0 ? jawImplants : (implant3DWorld ? [implant3DWorld] : []);

	if (studioMode === "implant" && activeCrossSection && visibleImplants.length > 0) {
		for (const imp of visibleImplants) {
			const isPrimary =
				!implant3DWorld || imp.targetToothFdi === implant3DWorld.targetToothFdi;
			const res = renderImplantProjection(
				ctx,
				activeCrossSection,
				imp,
				activePano,
				archCurve,
				nerveAuditResult,
				isPrimary ? params.prosthetic : undefined,
				isPrimary ? params.ghostCorrection : undefined,
			);
			if (isPrimary) {
				panoImplantX = res.panoX;
				panoImplantYEntry = res.yEntryPx;
				panoImplantStatusColor = res.statusColor;
			}
		}
	}

	if (crossSections.length > 0) {
		renderFanTicks(ctx, crossSections, activeCrossSection, activePano, archCurve, hoveredToothMarkerFdi, canvas.height);
	}

	ctx.restore();
	return { panoImplantX, panoImplantYEntry, panoImplantStatusColor };
}
