import type { MprOverlayParams } from "./cbctOverlayTypes";
import {
	CORONAL_MPR_AXIS_SPEC,
	drawOrthogonalMprOverlay,
} from "./cbctOrthogonalOverlayRenderer";

export function drawCoronalMprOverlay(
	ctx: CanvasRenderingContext2D,
	params: MprOverlayParams,
): void {
	drawOrthogonalMprOverlay(ctx, params, CORONAL_MPR_AXIS_SPEC);
}
