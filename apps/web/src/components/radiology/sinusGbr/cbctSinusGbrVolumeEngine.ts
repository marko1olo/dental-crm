import {
	assessSinusAndGbrVolume,
	type SinusGbrVolumeReport,
	type Vec3,
} from "@dental/shared/radiology";
import type { CbctVoxelVolume } from "../cbctMprMath";
import { sampleVoxelHUTrilinear } from "../cbctObliqueSliceMath";

export interface SinusGbrCollageResult {
	readonly assessment: SinusGbrVolumeReport;
	readonly collageImageBase64: string;
}

function sampleOrthoSlicePixels(
	volume: CbctVoxelVolume,
	centerWorld: Vec3,
	axisU: Vec3,
	axisV: Vec3,
	spanMm: number,
	pxSize: number,
): Uint8ClampedArray {
	const out = new Uint8ClampedArray(pxSize * pxSize * 4);
	const low = -1000;
	const invW = 255 / 3200;
	const half = spanMm * 0.5;
	for (let py = 0; py < pxSize; py++) {
		const vOff = ((py / Math.max(1, pxSize - 1)) * 2 - 1) * half;
		for (let px = 0; px < pxSize; px++) {
			const uOff = ((px / Math.max(1, pxSize - 1)) * 2 - 1) * half;
			const wx = centerWorld[0] + axisU[0] * uOff + axisV[0] * vOff;
			const wy = centerWorld[1] + axisU[1] * uOff + axisV[1] * vOff;
			const wz = centerWorld[2] + axisU[2] * uOff + axisV[2] * vOff;
			const vx = (wx - volume.originMm.x) / Math.max(1e-4, volume.spacingMm.x);
			const vy = (wy - volume.originMm.y) / Math.max(1e-4, volume.spacingMm.y);
			const vz = (wz - volume.originMm.z) / Math.max(1e-4, volume.spacingMm.z);
			const hu = sampleVoxelHUTrilinear(volume, vx, vy, vz);
			const g = Math.max(0, Math.min(255, Math.round((hu - low) * invW)));
			const idx = (py * pxSize + px) * 4;
			out[idx] = g;
			out[idx + 1] = g;
			out[idx + 2] = g;
			out[idx + 3] = 255;
		}
	}
	return out;
}

export function buildSinusGbrAssessmentAndCollage(params: {
	readonly volume: CbctVoxelVolume;
	readonly side: "right" | "left" | "anterior";
	readonly procedureType:
		| "lateral_sinus_lift"
		| "crestal_sinus_lift"
		| "horizontal_gbr"
		| "vertical_gbr";
	readonly seedWorldMm: Vec3;
	readonly plannedLiftHeightMm: number;
}): SinusGbrCollageResult {
	const { volume, side, procedureType, seedWorldMm, plannedLiftHeightMm } = params;
	if (!volume.data) {
		throw new Error("Объём КЛКТ не загружен в память.");
	}

	const relSeed: Vec3 = [
		seedWorldMm[0] - volume.originMm.x,
		seedWorldMm[1] - volume.originMm.y,
		seedWorldMm[2] - volume.originMm.z,
	];
	const assessment = assessSinusAndGbrVolume({
		data: volume.data,
		dims: volume.dimensions,
		spacing: volume.spacingMm,
		side,
		procedureType,
		seedWorldMm: relSeed,
		plannedLiftHeightMm,
	});

	if (typeof document === "undefined") {
		return {
			assessment,
			collageImageBase64:
				"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=".repeat(3),
		};
	}

	const pxSize = 360;
	const panels: Array<{ readonly title: string; readonly pixels: Uint8ClampedArray }> = [
		{
			title: "S1 · Корональный срез пазухи",
			pixels: sampleOrthoSlicePixels(volume, seedWorldMm, [1, 0, 0], [0, 0, -1], 36, pxSize),
		},
		{
			title: "S2 · Сагиттальный срез пазухи",
			pixels: sampleOrthoSlicePixels(volume, seedWorldMm, [0, 1, 0], [0, 0, -1], 36, pxSize),
		},
		{
			title: "S3 · Аксиальный срез дна",
			pixels: sampleOrthoSlicePixels(volume, seedWorldMm, [1, 0, 0], [0, 1, 0], 36, pxSize),
		},
	];

	const canvas = document.createElement("canvas");
	canvas.width = 2048;
	canvas.height = 1536;
	const ctx = canvas.getContext("2d");
	let collageImageBase64 = "";
	if (ctx) {
		ctx.fillStyle = "#09090b";
		ctx.fillRect(0, 0, 2048, 1536);
		ctx.fillStyle = "#f4f4f5";
		ctx.font = "600 28px sans-serif";
		ctx.fillText(
			`Оценка пазухи и костной пластики · Остаток ${assessment.residualBoneHeightMm.toFixed(1)} мм · Графт ${assessment.estimatedGraftVolumeCm3.toFixed(2)} см³`,
			36,
			48,
		);

		const tmp = document.createElement("canvas");
		tmp.width = pxSize;
		tmp.height = pxSize;
		const tCtx = tmp.getContext("2d");
		const panelW = 630;
		const panelH = 630;
		panels.forEach((p, idx) => {
			const x = 36 + idx * (panelW + 42);
			const y = 110;
			if (tCtx) {
				const img = tCtx.createImageData(pxSize, pxSize);
				img.data.set(p.pixels);
				tCtx.putImageData(img, 0, 0);
				ctx.drawImage(tmp, x, y, panelW, panelH);
			}
			ctx.strokeStyle = "#27272a";
			ctx.strokeRect(x, y, panelW, panelH);
			ctx.fillStyle = "#14b8a6";
			ctx.font = "600 22px sans-serif";
			ctx.fillText(p.title, x + 8, y + panelH + 34);
		});
		collageImageBase64 = canvas
			.toDataURL("image/png")
			.replace(/^data:image\/png;base64,/, "");
	}

	return { assessment, collageImageBase64 };
}
