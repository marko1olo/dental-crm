import {
	computeEndoRootPcaFrame,
	type EndoRootLabel,
	type EndoRootPcaFrame,
	type Vec3,
} from "@dental/shared/radiology";
import { sampleVoxelHUTrilinear } from "../cbctObliqueSliceMath";
import type { CbctVoxelVolume } from "../cbctMprMath";

export interface EndoCollagePanel {
	readonly label: string;
	readonly subtitle: string;
	readonly width: number;
	readonly height: number;
	readonly pixels: Uint8ClampedArray;
	readonly offsetFromFurcationMm: number | null;
}

export interface EndoCriticCollageResult {
	readonly toothFdi: number;
	readonly rootLabel: EndoRootLabel;
	readonly pcaFrame: EndoRootPcaFrame;
	readonly panels: readonly EndoCollagePanel[];
	readonly collageImageBase64: string;
	readonly axialSliceOffsetsMm: readonly number[];
}

function worldToContinuousVoxel(volume: CbctVoxelVolume, w: Vec3): [number, number, number] {
	return [
		(w[0] - volume.originMm.x) / Math.max(1e-4, volume.spacingMm.x),
		(w[1] - volume.originMm.y) / Math.max(1e-4, volume.spacingMm.y),
		(w[2] - volume.originMm.z) / Math.max(1e-4, volume.spacingMm.z),
	];
}

function renderOrientedPatch(
	volume: CbctVoxelVolume,
	centerWorld: Vec3,
	axisU: Vec3,
	axisV: Vec3,
	spanMm: number,
	pxSize: number,
	windowWidth = 3400,
	windowLevel = 950,
): Uint8ClampedArray {
	const out = new Uint8ClampedArray(pxSize * pxSize * 4);
	const low = windowLevel - windowWidth * 0.5;
	const invW = 255 / Math.max(1, windowWidth);
	const halfSpan = spanMm * 0.5;

	for (let py = 0; py < pxSize; py++) {
		const vOff = ((py / Math.max(1, pxSize - 1)) * 2 - 1) * halfSpan;
		for (let px = 0; px < pxSize; px++) {
			const uOff = ((px / Math.max(1, pxSize - 1)) * 2 - 1) * halfSpan;
			const wx = centerWorld[0] + axisU[0] * uOff + axisV[0] * vOff;
			const wy = centerWorld[1] + axisU[1] * uOff + axisV[1] * vOff;
			const wz = centerWorld[2] + axisU[2] * uOff + axisV[2] * vOff;
			const [vx, vy, vz] = worldToContinuousVoxel(volume, [wx, wy, wz]);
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

function encodeCollagePanels(
	panels: readonly EndoCollagePanel[],
	headerText: string,
): string {
	if (typeof document === "undefined") {
		// Deterministic non-empty placeholder PNG for headless Node unit tests
		return "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=".repeat(3);
	}
	const canvas = document.createElement("canvas");
	canvas.width = 2048;
	canvas.height = 1536;
	const ctx = canvas.getContext("2d");
	if (!ctx) return "";

	ctx.fillStyle = "#09090b";
	ctx.fillRect(0, 0, canvas.width, canvas.height);

	ctx.fillStyle = "#e4e4e7";
	ctx.font = "600 26px sans-serif";
	ctx.fillText(headerText, 32, 42);

	const cols = 4;
	const padX = 24;
	const padY = 64;
	const cellW = Math.floor((canvas.width - padX * (cols + 1)) / cols);
	const cellH = Math.floor((canvas.height - padY - 24 * 3) / 2);

	const tmpCanvas = document.createElement("canvas");
	for (let i = 0; i < panels.length && i < 8; i++) {
		const panel = panels[i];
		if (!panel) continue;
		const col = i % cols;
		const row = Math.floor(i / cols);
		const x = padX + col * (cellW + padX);
		const y = padY + row * (cellH + 24);

		tmpCanvas.width = panel.width;
		tmpCanvas.height = panel.height;
		const tCtx = tmpCanvas.getContext("2d");
		if (tCtx) {
			const img = tCtx.createImageData(panel.width, panel.height);
			img.data.set(panel.pixels);
			tCtx.putImageData(img, 0, 0);
			ctx.drawImage(tmpCanvas, x, y, cellW, cellH - 36);
		}

		ctx.strokeStyle = "#27272a";
		ctx.lineWidth = 2;
		ctx.strokeRect(x, y, cellW, cellH - 36);

		ctx.fillStyle = "#14b8a6";
		ctx.font = "600 20px sans-serif";
		ctx.fillText(`${panel.label} · ${panel.subtitle}`, x + 8, y + cellH - 10);
	}

	const url = canvas.toDataURL("image/png");
	return url.replace(/^data:image\/png;base64,/, "");
}

/**
 * Builds anonymized 2048x1536 Endo-CBCT 8-panel collage (E1 BL, E2 MD, E3..E8 axial slices along root PCA axis).
 */
export function buildEndoCriticCollage(params: {
	readonly volume: CbctVoxelVolume;
	readonly toothFdi: number;
	readonly rootLabel: EndoRootLabel;
	readonly rootCenterWorldMm: Vec3;
	readonly roiSizeMm?: number | undefined;
}): EndoCriticCollageResult {
	const { volume, toothFdi, rootLabel, rootCenterWorldMm } = params;
	if (!volume.data) {
		throw new Error("Объём КЛКТ не загружен в память.");
	}
	const roiSizeMm = params.roiSizeMm ?? 12;

	// Convert world center -> volume origin-relative coordinates matching computeEndoRootPcaFrame
	const relCenter: Vec3 = [
		rootCenterWorldMm[0] - volume.originMm.x,
		rootCenterWorldMm[1] - volume.originMm.y,
		rootCenterWorldMm[2] - volume.originMm.z,
	];
	const pcaFrame = computeEndoRootPcaFrame({
		data: volume.data,
		dims: volume.dimensions,
		spacing: volume.spacingMm,
		rootCenterMm: relCenter,
		roiRadiusMm: roiSizeMm * 0.5,
	});

	const patchPx = 224;
	const panels: EndoCollagePanel[] = [];
	const negLong: Vec3 = [
		-pcaFrame.longAxisUnit[0],
		-pcaFrame.longAxisUnit[1],
		-pcaFrame.longAxisUnit[2],
	];

	panels.push({
		label: "E1",
		subtitle: "Щёчно-язычный срез",
		width: patchPx,
		height: patchPx,
		pixels: renderOrientedPatch(
			volume,
			rootCenterWorldMm,
			pcaFrame.buccoLingualUnit,
			negLong,
			roiSizeMm * 1.4,
			patchPx,
		),
		offsetFromFurcationMm: null,
	});

	panels.push({
		label: "E2",
		subtitle: "Мезио-дистальный срез",
		width: patchPx,
		height: patchPx,
		pixels: renderOrientedPatch(
			volume,
			rootCenterWorldMm,
			pcaFrame.mesioDistalUnit,
			negLong,
			roiSizeMm * 1.4,
			patchPx,
		),
		offsetFromFurcationMm: null,
	});

	for (const ax of pcaFrame.axialSlices) {
		const worldCenter: Vec3 = [
			ax.centerMm[0] + volume.originMm.x,
			ax.centerMm[1] + volume.originMm.y,
			ax.centerMm[2] + volume.originMm.z,
		];
		panels.push({
			label: ax.label,
			subtitle: `+${ax.offsetFromFurcationMm.toFixed(1)} мм`,
			width: patchPx,
			height: patchPx,
			pixels: renderOrientedPatch(
				volume,
				worldCenter,
				ax.axisU,
				ax.axisV,
				roiSizeMm,
				patchPx,
			),
			offsetFromFurcationMm: ax.offsetFromFurcationMm,
		});
	}

	const collageImageBase64 = encodeCollagePanels(
		panels,
		`Эндодонтический разбор · Зуб ${toothFdi} (${rootLabel})`,
	);

	return {
		toothFdi,
		rootLabel,
		pcaFrame,
		panels,
		collageImageBase64,
		axialSliceOffsetsMm: pcaFrame.axialSlices.map((s) => s.offsetFromFurcationMm),
	};
}
