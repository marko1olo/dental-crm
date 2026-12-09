import type { PanoramicOverlayParams } from "./types";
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
		const centerZMm = activePano.centerZMm ?? (archCurve.planeZMm ?? 0.0);
		const panoHMm = activePano.heightMm ?? 74.0;
		const zTopMm = centerZMm + panoHMm / 2.0;
		const zBottomMm = centerZMm - panoHMm / 2.0;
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
