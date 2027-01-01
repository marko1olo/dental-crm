import type { MprOverlayParams } from "./cbctOverlayTypes";
import {
	SAGITTAL_MPR_AXIS_SPEC,
	drawOrthogonalMprOverlay,
} from "./cbctOrthogonalOverlayRenderer";

export function drawSagittalMprOverlay(
	ctx: CanvasRenderingContext2D,
	params: MprOverlayParams,
): void {
	drawOrthogonalMprOverlay(ctx, params, SAGITTAL_MPR_AXIS_SPEC);
}
