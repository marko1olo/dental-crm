/**
 * DENTE CRM — Alveolar Ridge Cross-Section Canvas Overlay Engine
 * Standards: Planmeca Romexis 3D / Vatech Ez3D-i / Carl Misch (2008), Mandate 8b (<= 120 lines).
 */

import type { CrossSectionSliceData } from "../../../../dentalCurveEngine";
import type { ClinicalImplantSpec, ClinicalImplantPose } from "../implantCatalog";
import { calculateImplantCrossSectionGeometry } from "../implantCatalog";
import type { RidgeMorphometryResult } from "../../../../cbctRidgeCaliperMath";
import { get16BitLut, huToLutIndex } from "../../../../cbctLutMath";

export interface CrossSectionRenderOptions {
	slice: CrossSectionSliceData;
	morphometry: RidgeMorphometryResult | null;
	showMorphometry: boolean;
	showGrid: boolean;
	selectedImplant?: ClinicalImplantSpec | undefined;
	implantPose?: ClinicalImplantPose | undefined;
	jawType?: "mandible" | "maxilla" | undefined;
	isActive: boolean;
	windowWidth?: number | undefined;
	windowLevel?: number | undefined;
	gamma?: number | undefined;
	airCutoffHU?: number | undefined;
	softKnee?: boolean | undefined;
}

export function renderCrossSectionToCanvas(canvas: HTMLCanvasElement, opts: CrossSectionRenderOptions) {
	const ctx = canvas.getContext("2d");
	if (!ctx) return;
	const { slice, morphometry, showMorphometry, showGrid, selectedImplant, implantPose, isActive } = opts;
	const width = slice.widthPx, height = slice.heightPx;
	canvas.width = width; canvas.height = height;

	const lut = get16BitLut(opts.windowWidth ?? 4025, opts.windowLevel ?? 525, false, opts.gamma ?? 1.5, {
		airCutoffHU: opts.airCutoffHU ?? -500, enabled: opts.softKnee ?? false,
	});

	const imgData = ctx.createImageData(width, height);
	if (slice.rawHuData && slice.rawHuData.length === width * height) {
		for (let i = 0; i < slice.rawHuData.length; i++) {
			const hu = slice.rawHuData[i] ?? -1000;
			const g = lut[huToLutIndex(hu)] ?? 0;
			const idx = i * 4;
			imgData.data[idx] = g; imgData.data[idx + 1] = g; imgData.data[idx + 2] = g; imgData.data[idx + 3] = 255;
		}
	} else if (slice.pixelData) {
		const src = slice.pixelData;
		for (let i = 0; i < src.length; i += 4) {
			const g = src[i] ?? 0;
			imgData.data[i] = g; imgData.data[i + 1] = g; imgData.data[i + 2] = g; imgData.data[i + 3] = 255;
		}
	}
	ctx.putImageData(imgData, 0, 0);

	const pxPerMm = 1.0 / (slice.pixelSpacingMm || 0.25);
	if (showGrid) {
		ctx.save();
		ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
		ctx.lineWidth = 0.5;
		const step = 5.0 * pxPerMm;
		for (let x = step; x < width; x += step) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke(); }
		for (let y = step; y < height; y += step) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke(); }
		ctx.restore();
	}

	if (showMorphometry && morphometry?.isDetected) {
		ctx.save();
		const toX = (mm: number) => mm * pxPerMm, toY = (mm: number) => mm * pxPerMm;
		if (morphometry.w2Valid && morphometry.widthW2Mm >= 3.0 && morphometry.widthW2Mm <= 11.5) {
			ctx.strokeStyle = "#06b6d4"; ctx.lineWidth = 1.4; ctx.beginPath();
			ctx.moveTo(toX(morphometry.lineW2.buccal.x), toY(morphometry.lineW2.buccal.y));
			ctx.lineTo(toX(morphometry.lineW2.lingual.x), toY(morphometry.lineW2.lingual.y));
			ctx.stroke();
		}
		if (morphometry.w4Valid && morphometry.widthW4Mm >= 3.0 && morphometry.widthW4Mm <= 12.0) {
			ctx.strokeStyle = "#10b981"; ctx.lineWidth = 1.4; ctx.beginPath();
			ctx.moveTo(toX(morphometry.lineW4.buccal.x), toY(morphometry.lineW4.buccal.y));
			ctx.lineTo(toX(morphometry.lineW4.lingual.x), toY(morphometry.lineW4.lingual.y));
			ctx.stroke();
		}
		if (morphometry.w6Valid && morphometry.widthW6Mm >= 3.0 && morphometry.widthW6Mm <= 13.0) {
			ctx.strokeStyle = "#c084fc"; ctx.lineWidth = 1.4; ctx.beginPath();
			ctx.moveTo(toX(morphometry.lineW6.buccal.x), toY(morphometry.lineW6.buccal.y));
			ctx.lineTo(toX(morphometry.lineW6.lingual.x), toY(morphometry.lineW6.lingual.y));
			ctx.stroke();
		}
		ctx.fillStyle = "#f59e0b"; ctx.beginPath();
		ctx.arc(toX(morphometry.crestApexMm.x), toY(morphometry.crestApexMm.y), 2.0, 0, Math.PI * 2);
		ctx.fill();
		ctx.restore();
	}

	if (selectedImplant && implantPose) {
		ctx.save();
		const spacingMm = slice.pixelSpacingMm || 0.25;
		const heightMm = height * spacingMm;
		const isMaxilla = opts.jawType === "maxilla";
		const rawCrest = morphometry?.crestApexMm ?? {
			x: width * spacingMm * 0.5,
			y: isMaxilla ? heightMm * 0.62 : heightMm * 0.28,
		};
		const safetyMm = selectedImplant.safetyZoneMm ?? 2.0;
		let visualCrest: { x: number; y: number };
		if (isMaxilla) {
			const minCrestY = selectedImplant.lengthMm + safetyMm + 2.2;
			const maxCrestY = Math.max(minCrestY, heightMm - 5.0);
			const baseY = rawCrest.y < heightMm * 0.42 ? heightMm * 0.62 : rawCrest.y;
			visualCrest = {
				x: rawCrest.x,
				y: Math.min(maxCrestY, Math.max(minCrestY, baseY + Math.max(0, implantPose.depthMm))),
			};
		} else {
			const maxAllowedEntryY = Math.max(1.2, heightMm - selectedImplant.lengthMm - safetyMm - 2.2);
			visualCrest = {
				x: rawCrest.x,
				y: Math.min(rawCrest.y, Math.max(1.2, maxAllowedEntryY - Math.max(0, implantPose.depthMm))),
			};
		}
		const geom = calculateImplantCrossSectionGeometry(selectedImplant, implantPose, visualCrest);
		const toCx = (mm: number) => mm * pxPerMm;
		const toCy = (mm: number) => (isMaxilla ? 2 * visualCrest.y - mm : mm) * pxPerMm;

		// Subtle 2 mm amber safety margin outline
		ctx.strokeStyle = isActive ? "rgba(245, 158, 11, 0.72)" : "rgba(245, 158, 11, 0.45)";
		ctx.lineWidth = 1.25; ctx.setLineDash([3, 2]); ctx.beginPath();
		geom.safetyZonePolygonMm.forEach((pt, i) => { const x = toCx(pt.x), y = toCy(pt.y); if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); });
		ctx.closePath(); ctx.stroke(); ctx.setLineDash([]);

		// Translucent titanium / medical teal-blue fixture body (trabecular bone stays readable underneath)
		ctx.fillStyle = isActive ? "rgba(14, 165, 233, 0.34)" : "rgba(14, 165, 233, 0.22)";
		ctx.strokeStyle = "#0ea5e9"; ctx.lineWidth = 1.75; ctx.beginPath();
		geom.implantPolygonMm.forEach((pt, i) => { const x = toCx(pt.x), y = toCy(pt.y); if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); });
		ctx.closePath(); ctx.fill(); ctx.stroke();

		// Subtle virtual crown / abutment silhouette towards occlusal cavity
		const p0 = geom.implantPolygonMm[0];
		const p1 = geom.implantPolygonMm[1];
		if (p0 && p1) {
			const cx0 = toCx(p0.x), cy0 = toCy(p0.y);
			const cx1 = toCx(p1.x), cy1 = toCy(p1.y);
			const midX = (cx0 + cx1) * 0.5;
			const midY = (cy0 + cy1) * 0.5;
			const crownH = 5.5 * pxPerMm;
			const crownHalfW = Math.max(Math.abs(cx1 - cx0) * 0.78, 2.4 * pxPerMm);
			const crownOuterY = isMaxilla ? Math.min(height - 2, midY + crownH) : Math.max(2, midY - crownH);
			ctx.strokeStyle = "rgba(56, 189, 248, 0.55)";
			ctx.fillStyle = "rgba(56, 189, 248, 0.12)";
			ctx.lineWidth = 1.0;
			ctx.beginPath();
			ctx.moveTo(cx0, cy0);
			ctx.lineTo(midX - crownHalfW, crownOuterY);
			ctx.lineTo(midX + crownHalfW, crownOuterY);
			ctx.lineTo(cx1, cy1);
			ctx.closePath();
			ctx.fill();
			ctx.stroke();
		}
		ctx.restore();
	}

	// Crisp right-edge millimeter scale ruler (1 mm minor / 5 mm major ticks)
	ctx.save();
	ctx.strokeStyle = "rgba(226, 232, 240, 0.65)";
	ctx.fillStyle = "rgba(226, 232, 240, 0.8)";
	ctx.lineWidth = 1.0;
	ctx.font = "8px monospace";
	ctx.textAlign = "right";
	ctx.textBaseline = "middle";
	const totalMm = Math.floor(height / pxPerMm);
	const topSafePx = 22;
	for (let mm = 0; mm <= totalMm; mm += 1) {
		const y = Math.round(mm * pxPerMm) + 0.5;
		if (y < topSafePx) continue;
		const isMajor = mm % 5 === 0;
		const tickW = isMajor ? 7 : 3.5;
		ctx.beginPath();
		ctx.moveTo(width - tickW, y);
		ctx.lineTo(width - 1, y);
		ctx.stroke();
		if (isMajor && mm > 0 && mm < totalMm - 1) {
			ctx.fillText(`${mm}`, width - 9, y);
		}
	}
	ctx.restore();
}
