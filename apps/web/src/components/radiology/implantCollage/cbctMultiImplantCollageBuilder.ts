import {
	evaluateMultiImplantBiomechanics,
	type MultiImplantBiomechanicsReport,
	type MultiImplantFixtureInput,
	type Vec3,
} from "@dental/shared/radiology";
import type { CbctVoxelVolume } from "../cbctMprMath";
import { sampleVoxelHUTrilinear } from "../cbctObliqueSliceMath";

export interface MultiImplantCollageResult {
	readonly biomechanics: MultiImplantBiomechanicsReport;
	readonly collageImageBase64: string;
}

function renderImplantCrossSection(
	volume: CbctVoxelVolume,
	implant: MultiImplantFixtureInput,
	pxSize: number,
): Uint8ClampedArray {
	const out = new Uint8ClampedArray(pxSize * pxSize * 4);
	const cx = (implant.platformMm[0] + implant.apexMm[0]) * 0.5;
	const cy = (implant.platformMm[1] + implant.apexMm[1]) * 0.5;
	const cz = (implant.platformMm[2] + implant.apexMm[2]) * 0.5;

	const ax: Vec3 = [
		implant.platformMm[0] - implant.apexMm[0],
		implant.platformMm[1] - implant.apexMm[1],
		implant.platformMm[2] - implant.apexMm[2],
	];
	const len = Math.max(1e-4, Math.hypot(ax[0], ax[1], ax[2]));
	const vAxis: Vec3 = [-ax[0] / len, -ax[1] / len, -ax[2] / len];
	const uAxisRaw: Vec3 = Math.abs(vAxis[2]) < 0.85 ? [0, 0, 1] : [1, 0, 0];
	const ux = vAxis[1] * uAxisRaw[2] - vAxis[2] * uAxisRaw[1];
	const uy = vAxis[2] * uAxisRaw[0] - vAxis[0] * uAxisRaw[2];
	const uz = vAxis[0] * uAxisRaw[1] - vAxis[1] * uAxisRaw[0];
	const uLen = Math.max(1e-4, Math.hypot(ux, uy, uz));
	const uAxis: Vec3 = [ux / uLen, uy / uLen, uz / uLen];

	const span = 24;
	const half = span * 0.5;
	for (let py = 0; py < pxSize; py++) {
		const vOff = ((py / Math.max(1, pxSize - 1)) * 2 - 1) * half;
		for (let px = 0; px < pxSize; px++) {
			const uOff = ((px / Math.max(1, pxSize - 1)) * 2 - 1) * half;
			const wx = cx + uAxis[0] * uOff + vAxis[0] * vOff;
			const wy = cy + uAxis[1] * uOff + vAxis[1] * vOff;
			const wz = cz + uAxis[2] * uOff + vAxis[2] * vOff;
			const vx = (wx - volume.originMm.x) / Math.max(1e-4, volume.spacingMm.x);
			const vy = (wy - volume.originMm.y) / Math.max(1e-4, volume.spacingMm.y);
			const vz = (wz - volume.originMm.z) / Math.max(1e-4, volume.spacingMm.z);
			const hu = sampleVoxelHUTrilinear(volume, vx, vy, vz);
			const g = Math.max(0, Math.min(255, Math.round(((hu + 1000) * 255) / 3800)));
			const idx = (py * pxSize + px) * 4;
			out[idx] = g;
			out[idx + 1] = g;
			out[idx + 2] = g;
			out[idx + 3] = 255;
		}
	}
	return out;
}

export function buildMultiImplantCollage(params: {
	readonly volume: CbctVoxelVolume;
	readonly protocolType:
		| "single_implant"
		| "all_on_4"
		| "all_on_6"
		| "zygomatic"
		| "custom_bridge";
	readonly jaw: "maxilla" | "mandible";
	readonly implants: readonly MultiImplantFixtureInput[];
	readonly cantileverPolicy?: "standard" | "conservative" | undefined;
}): MultiImplantCollageResult {
	const biomechanics = evaluateMultiImplantBiomechanics({
		protocolType: params.protocolType,
		jaw: params.jaw,
		cantileverPolicy: params.cantileverPolicy,
		implants: params.implants,
	});

	if (typeof document === "undefined") {
		return {
			biomechanics,
			collageImageBase64:
				"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=".repeat(3),
		};
	}

	const canvas = document.createElement("canvas");
	canvas.width = 2048;
	canvas.height = 1536;
	const ctx = canvas.getContext("2d");
	let collageImageBase64 = "";

	if (ctx) {
		ctx.fillStyle = "#09090b";
		ctx.fillRect(0, 0, 2048, 1536);
		ctx.fillStyle = "#f4f4f5";
		ctx.font = "600 26px sans-serif";
		ctx.fillText(
			`Комплексный план (${params.protocolType}) · Плечо опоры ${biomechanics.apSpreadMm.toFixed(1)} мм · Зазор втулок ${biomechanics.minSleeveClearanceMm.toFixed(1)} мм`,
			32,
			46,
		);

		const pxSize = 240;
		const tmp = document.createElement("canvas");
		tmp.width = pxSize;
		tmp.height = pxSize;
		const tCtx = tmp.getContext("2d");

		const cols = 4;
		const cellW = 472;
		const cellH = 660;
		for (let i = 0; i < params.implants.length && i < 8; i++) {
			const imp = params.implants[i];
			const bioImp = biomechanics.implants[i];
			if (!imp || !bioImp) continue;
			const col = i % cols;
			const row = Math.floor(i / cols);
			const x = 32 + col * (cellW + 24);
			const y = 80 + row * (cellH + 24);

			if (tCtx) {
				const pixels = renderImplantCrossSection(params.volume, imp, pxSize);
				const img = tCtx.createImageData(pxSize, pxSize);
				img.data.set(pixels);
				tCtx.putImageData(img, 0, 0);
				ctx.drawImage(tmp, x, y, cellW, cellH - 46);
			}
			ctx.strokeStyle = "#27272a";
			ctx.strokeRect(x, y, cellW, cellH - 46);
			ctx.fillStyle = "#14b8a6";
			ctx.font = "600 18px sans-serif";
			ctx.fillText(
				`M${i + 1} · Зуб ${imp.toothFdi} · MUA ${bioImp.recommendedMuaAngleDeg}° · Сверло ${bioImp.recommendedDrillLengthMm} мм`,
				x + 8,
				y + cellH - 14,
			);
		}
		collageImageBase64 = canvas
			.toDataURL("image/png")
			.replace(/^data:image\/png;base64,/, "");
	}

	return { biomechanics, collageImageBase64 };
}
