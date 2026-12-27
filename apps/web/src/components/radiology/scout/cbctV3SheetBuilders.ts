/**
 * cbctV3SheetBuilders.ts — Layer 3 builders for V3.1 diagnostic sheets 01..06.
 * Strictly reuses SSOT reconstruction engines; zero Node native imports.
 */

import { extractAxialMIPSlab } from "../cbctAutoArchEngine";
import {
	DEFAULT_OBLIQUE_ROTATION,
	extractObliqueMprSlice,
	type CbctVoxelVolume,
} from "../cbctMprMath";
import {
	applyPanoramicLocalContrastRgba,
	calculateArchTangentsAndNormals,
	extractSingleCrossSectionSlice,
	reconstructPanoramicView,
	type DentalArchCurve,
} from "../dentalCurveEngine";
import { offsetArchAlongOutwardNormal } from "./opgMultimodalBatchBuilder";
import {
	computeAdaptiveAxialLevels,
	computeAdaptiveCoronalLevels,
	computeDentalRoiBounds,
	computePanelHistogramStats,
	cropRgba,
	mipToGrayRgba,
	orientOutwardNormal,
	type CbctV3CrossSectionStation,
	type CbctV3DiagnosticSheet,
	type SheetPanelSpec,
} from "./cbctV3PackTypes";
import { composeDiagnosticSheet } from "./cbctV3RgbaFallbackComposer";

export interface V3SheetRenderContext {
	readonly volume: CbctVoxelVolume;
	readonly mandibleArch: DentalArchCurve;
	readonly calibration: ReturnType<typeof import("../cbctAutoArchEngine").calibrateVolumeFromCbct>;
	readonly zLo: number;
	readonly zHi: number;
	readonly physZ: number;
	readonly occlusalMidZ: number;
	readonly alignedStepMm: number;
	readonly fullHeightMm: number;
	readonly alignedCenterZ: number;
	readonly alignedWidthPx: number;
	readonly alignedHeightPx: number;
	readonly jpegQuality: number;
	readonly maxBytesPerSheet: number;
	readonly preferPng: boolean;
}

export async function buildOpgMultiwindowSheet(
	ctx: V3SheetRenderContext,
): Promise<CbctV3DiagnosticSheet> {
	const {
		volume,
		mandibleArch,
		alignedCenterZ,
		fullHeightMm,
		alignedWidthPx,
		alignedHeightPx,
		alignedStepMm,
		jpegQuality,
		maxBytesPerSheet,
		preferPng,
	} = ctx;

	const opgStd = reconstructPanoramicView(volume, mandibleArch, {
		centerZMm: alignedCenterZ,
		heightMm: fullHeightMm,
		widthPx: alignedWidthPx,
		heightPx: alignedHeightPx,
		pixelSpacingMm: alignedStepMm,
		focalTroughThicknessMm: 16,
		enableVariableTrough: true,
		projectionMode: "ray_sum",
		autoExposure: true,
		sharpenAmount: 0.25,
		localContrastAmount: 0.22,
	});
	const opgMetal = reconstructPanoramicView(volume, mandibleArch, {
		centerZMm: alignedCenterZ,
		heightMm: fullHeightMm,
		widthPx: alignedWidthPx,
		heightPx: alignedHeightPx,
		pixelSpacingMm: alignedStepMm,
		focalTroughThicknessMm: 10,
		enableVariableTrough: false,
		projectionMode: "mip",
		windowWidth: 3200,
		windowLevel: 1950,
		gamma: 0.95,
	});
	const opgBone = reconstructPanoramicView(volume, mandibleArch, {
		centerZMm: alignedCenterZ,
		heightMm: fullHeightMm,
		widthPx: alignedWidthPx,
		heightPx: alignedHeightPx,
		pixelSpacingMm: alignedStepMm,
		focalTroughThicknessMm: 10,
		enableVariableTrough: false,
		projectionMode: "average",
		autoExposure: false,
		windowWidth: 2900,
		windowLevel: 500,
		airCutoffHU: -1000,
		gamma: 1.0,
	});
	applyPanoramicLocalContrastRgba(opgBone.pixelData, opgBone.widthPx, opgBone.heightPx, 0.5, {
		radius: 8,
		maxDeltaLuma: 30,
		sinusProtectLow: 6,
		sinusProtectHigh: 28,
	});
	// Continuous photographic negative mapped cleanly into [14..242] (zero torn #000 holes in #FFF sinuses)
	const opgInvertPos = reconstructPanoramicView(volume, mandibleArch, {
		centerZMm: alignedCenterZ,
		heightMm: fullHeightMm,
		widthPx: alignedWidthPx,
		heightPx: alignedHeightPx,
		pixelSpacingMm: alignedStepMm,
		focalTroughThicknessMm: 12,
		enableVariableTrough: true,
		projectionMode: "average",
		autoExposure: false,
		windowWidth: 2600,
		windowLevel: 480,
		airCutoffHU: -1000,
		gamma: 1.0,
		invert: false,
	});
	const opgInvertRgba = new Uint8ClampedArray(opgInvertPos.pixelData.length);
	for (let i = 0; i < opgInvertPos.pixelData.length; i += 4) {
		const gPos = opgInvertPos.pixelData[i] ?? 0;
		const gInv = Math.round(242 - (gPos / 255) * 228);
		opgInvertRgba[i] = gInv;
		opgInvertRgba[i + 1] = gInv;
		opgInvertRgba[i + 2] = gInv;
		opgInvertRgba[i + 3] = 255;
	}
	const s1Panels: SheetPanelSpec[] = [
		{ id: "STD_16MM", titleRu: "1. Стандартная ОПТГ", titleAscii: "1. STD OPG", subtitle: "T=16MM AUTO", rgba: opgStd.pixelData, width: opgStd.widthPx, height: opgStd.heightPx, drawGrid: true, leftLabel: "R", rightLabel: "L", mmPerPx: alignedStepMm, footerRightRu: `Z=${alignedCenterZ} мм`, footerRightAscii: `Z=${alignedCenterZ}` },
		{ id: "METAL_ENDO", titleRu: "2. Металл и каналы", titleAscii: "2. ENDO/METAL", subtitle: "MIP WL=1950 WW=3200", rgba: opgMetal.pixelData, width: opgMetal.widthPx, height: opgMetal.heightPx, drawGrid: true, leftLabel: "R", rightLabel: "L", mmPerPx: alignedStepMm, footerRightRu: "Штифты и пломбы" },
		{ id: "HIGH_BONE", titleRu: "3. Кость и апексы", titleAscii: "3. BONE/APEX", subtitle: "WL=500 WW=2900", rgba: opgBone.pixelData, width: opgBone.widthPx, height: opgBone.heightPx, drawGrid: true, leftLabel: "R", rightLabel: "L", mmPerPx: alignedStepMm, footerRightRu: "Очаги и пазухи" },
		{ id: "INVERT_NEG", titleRu: "4. Плавный негатив", titleAscii: "4. INVERT SMOOTH", subtitle: "WL=480 WW=2600", rgba: opgInvertRgba, width: opgInvertPos.widthPx, height: opgInvertPos.heightPx, drawGrid: true, leftLabel: "R", rightLabel: "L", mmPerPx: alignedStepMm, footerRightRu: "Непрерывный контраст" },
	];
	const s1Img = await composeDiagnosticSheet({
		sheetTitleRu: `01 · Мультиоконная ОПТГ (${alignedStepMm} мм/px)`,
		sheetSubtitleRu: `Единая сетка ${alignedWidthPx}×${alignedHeightPx} px · Координаты A..J × 0..1000 совпадают во всех 4 окнах`,
		columns: 2,
		rows: 2,
		cellWidthPx: 890,
		cellHeightPx: 465,
		panels: s1Panels,
		jpegQuality,
		maxBytesPerSheet,
		preferPng,
	});
	return {
		id: "OPG_MULTIWINDOW_02MM",
		index: 1,
		labelRu: "Мультиоконная ОПТГ",
		...s1Img,
		mmPerPx: alignedStepMm,
		gridCols: 10,
		gridRows: 10,
		panelStats: s1Panels.map((p) => computePanelHistogramStats(p.id, p.rgba)),
	};
}

export async function buildOpgBuccalLingualSinusSheet(
	ctx: V3SheetRenderContext,
): Promise<CbctV3DiagnosticSheet> {
	const {
		volume,
		mandibleArch,
		alignedCenterZ,
		fullHeightMm,
		alignedWidthPx,
		alignedHeightPx,
		alignedStepMm,
		jpegQuality,
		maxBytesPerSheet,
		preferPng,
	} = ctx;

	const buccArch = offsetArchAlongOutwardNormal(mandibleArch, 3.5, volume);
	const lingArch = offsetArchAlongOutwardNormal(mandibleArch, -3.5, volume);
	const opgBucc = reconstructPanoramicView(volume, buccArch, {
		centerZMm: alignedCenterZ,
		heightMm: fullHeightMm,
		widthPx: alignedWidthPx,
		heightPx: alignedHeightPx,
		pixelSpacingMm: alignedStepMm,
		focalTroughThicknessMm: 7,
		enableVariableTrough: false,
		projectionMode: "ray_sum",
		autoExposure: true,
		sharpenAmount: 0.25,
		localContrastAmount: 0.22,
	});
	const opgLing = reconstructPanoramicView(volume, lingArch, {
		centerZMm: alignedCenterZ,
		heightMm: fullHeightMm,
		widthPx: alignedWidthPx,
		heightPx: alignedHeightPx,
		pixelSpacingMm: alignedStepMm,
		focalTroughThicknessMm: 7,
		enableVariableTrough: false,
		projectionMode: "ray_sum",
		autoExposure: true,
		sharpenAmount: 0.25,
		localContrastAmount: 0.22,
	});
	const opgMip = reconstructPanoramicView(volume, mandibleArch, {
		centerZMm: alignedCenterZ,
		heightMm: fullHeightMm,
		widthPx: alignedWidthPx,
		heightPx: alignedHeightPx,
		pixelSpacingMm: alignedStepMm,
		focalTroughThicknessMm: 14,
		enableVariableTrough: false,
		projectionMode: "mip",
		windowWidth: 4200,
		windowLevel: 1350,
		gamma: 1.1,
	});
	const opgSinus = reconstructPanoramicView(volume, mandibleArch, {
		centerZMm: alignedCenterZ,
		heightMm: fullHeightMm,
		widthPx: alignedWidthPx,
		heightPx: alignedHeightPx,
		pixelSpacingMm: alignedStepMm,
		focalTroughThicknessMm: 14,
		enableVariableTrough: false,
		projectionMode: "average",
		autoExposure: false,
		windowWidth: 2400,
		windowLevel: 260,
		airCutoffHU: -1000,
		gamma: 0.92,
	});
	const s2Panels: SheetPanelSpec[] = [
		{ id: "V2_BUCC_ALIGNED", titleRu: "1. Щёчный слой (+3.5 мм)", titleAscii: "1. V2+BUCC", subtitle: "T=7MM AUTO", rgba: opgBucc.pixelData, width: opgBucc.widthPx, height: opgBucc.heightPx, drawGrid: true, leftLabel: "R", rightLabel: "L", mmPerPx: alignedStepMm, footerRightRu: "Вестибулярный срез" },
		{ id: "V3_LING_ALIGNED", titleRu: "2. Язычный слой (−3.5 мм)", titleAscii: "2. V3-LING", subtitle: "T=7MM AUTO", rgba: opgLing.pixelData, width: opgLing.widthPx, height: opgLing.heightPx, drawGrid: true, leftLabel: "R", rightLabel: "L", mmPerPx: alignedStepMm, footerRightRu: "Нёбный и язычный срез" },
		{ id: "V1_MIP", titleRu: "3. Плотный максимум", titleAscii: "3. V1 MIP", subtitle: "T=14MM WL=1350 WW=4200", rgba: opgMip.pixelData, width: opgMip.widthPx, height: opgMip.heightPx, drawGrid: true, leftLabel: "R", rightLabel: "L", mmPerPx: alignedStepMm, footerRightRu: "Эмаль, склероз, металл" },
		{ id: "SOFT_SINUS_14MM", titleRu: "4. Пазухи и мягкие ткани", titleAscii: "4. SOFT/SINUS", subtitle: "T=14MM WL=260 WW=2400", rgba: opgSinus.pixelData, width: opgSinus.widthPx, height: opgSinus.heightPx, drawGrid: true, leftLabel: "R", rightLabel: "L", mmPerPx: alignedStepMm, footerRightRu: "Слизистая пазух и дно" },
	];
	const s2Img = await composeDiagnosticSheet({
		sheetTitleRu: "02 · Слои 4-в-1: щёчно, язычно, максимум и пазухи",
		sheetSubtitleRu: `Выровненная сетка ${alignedWidthPx}×${alignedHeightPx} px (${alignedStepMm} мм/px)`,
		columns: 2,
		rows: 2,
		cellWidthPx: 890,
		cellHeightPx: 465,
		panels: s2Panels,
		jpegQuality,
		maxBytesPerSheet,
		preferPng,
	});
	return {
		id: "OPG_BUCCAL_LINGUAL_SINUS",
		index: 2,
		labelRu: "Выровненные слои ОПТГ",
		...s2Img,
		mmPerPx: alignedStepMm,
		gridCols: 10,
		gridRows: 10,
		panelStats: s2Panels.map((p) => computePanelHistogramStats(p.id, p.rgba)),
	};
}

export async function buildAxialZStackSheet(
	ctx: V3SheetRenderContext,
	roi: ReturnType<typeof computeDentalRoiBounds>,
): Promise<{ sheet: CbctV3DiagnosticSheet; axialLevelsMm: number[] }> {
	const { volume, calibration, occlusalMidZ, jpegQuality, maxBytesPerSheet, preferPng } = ctx;
	const axialLevelsMm = computeAdaptiveAxialLevels(volume, occlusalMidZ);
	const s3Panels: SheetPanelSpec[] = axialLevelsMm.map((zMm) => {
		const isOcclusion = Math.abs(zMm - occlusalMidZ) <= 3.5;
		const ww = isOcclusion ? 4600 : 3200;
		const wl = isOcclusion ? 1200 : 750;
		const slab = extractAxialMIPSlab(volume, zMm, 3.2, "mip", { suppressMetalArtifacts: true, calibration });
		const fullRgba = mipToGrayRgba(slab.data, slab.width, slab.height, ww, wl, 1.05);
		const cropped = cropRgba(fullRgba, slab.width, slab.height, roi.x0, roi.y0, roi.w, roi.h);
		const zLabel = zMm >= 0 ? `+${zMm.toFixed(1)}` : zMm.toFixed(1);
		return {
			id: `AXIAL_Z_${zLabel}`,
			titleRu: `Z = ${zLabel} мм`,
			titleAscii: `Z=${zLabel}MM`,
			subtitle: `WL=${wl} WW=${ww}`,
			rgba: cropped.rgba,
			width: cropped.width,
			height: cropped.height,
			drawGrid: true,
			leftLabel: "R",
			rightLabel: "L",
			mmPerPx: slab.spacingMm.x,
			footerRightRu: "Плита 3.2 мм",
		};
	});
	const s3Img = await composeDiagnosticSheet({
		sheetTitleRu: `03 · Аксиальный стек Z (${axialLevelsMm[0]} → ${axialLevelsMm[axialLevelsMm.length - 1]} мм)`,
		sheetSubtitleRu: `Зубная зона ${Math.round(roi.roiSpanX)}×${Math.round(roi.roiSpanY)} мм · Плита 3.2 мм · Чистая сетка 0..1000`,
		columns: 4,
		rows: 2,
		cellWidthPx: 465,
		cellHeightPx: 430,
		panels: s3Panels,
		jpegQuality,
		maxBytesPerSheet,
		preferPng,
	});
	return {
		axialLevelsMm,
		sheet: {
			id: "AXIAL_ZSTACK_4X2",
			index: 3,
			labelRu: "Аксиальный стек 4×2",
			...s3Img,
			mmPerPx: volume.spacingMm.x || 0.25,
			gridCols: 10,
			gridRows: 10,
			panelStats: s3Panels.map((p) => computePanelHistogramStats(p.id, p.rgba)),
		},
	};
}

export async function buildCoronalStackSheet(
	ctx: V3SheetRenderContext,
	roi: ReturnType<typeof computeDentalRoiBounds>,
): Promise<{ sheet: CbctV3DiagnosticSheet; coronalLevelsMm: number[] }> {
	const { volume, mandibleArch, physZ, jpegQuality, maxBytesPerSheet, preferPng } = ctx;
	const coronalSpecs = computeAdaptiveCoronalLevels(volume, mandibleArch);
	const coronalLevelsMm = coronalSpecs.map((c) => c.y);
	const s4Panels: SheetPanelSpec[] = coronalSpecs.map((lv) => {
		const slice = extractObliqueMprSlice(
			volume,
			"coronal",
			{ x: 0, y: lv.y, z: 0 },
			DEFAULT_OBLIQUE_ROTATION,
			{ windowWidth: 3400, windowLevel: 780, slabMode: "average", slabThicknessMm: 4.0, interpolation: "trilinear" },
		);
		const cx0 = Math.max(0, Math.round((roi.roiMinX - volume.originMm.x) / slice.metadata.pixelSpacingX));
		const cw = Math.max(16, Math.min(slice.metadata.widthPx - cx0, Math.round(roi.roiSpanX / slice.metadata.pixelSpacingX)));
		const cropped = cropRgba(slice.data, slice.metadata.widthPx, slice.metadata.heightPx, cx0, 0, cw, slice.metadata.heightPx);
		return {
			id: `CORONAL_Y_${lv.y}`,
			titleRu: `${lv.labelRu} (Y=${lv.y} мм)`,
			titleAscii: `${lv.labelAscii} Y=${lv.y}`,
			subtitle: "4MM WL=780",
			rgba: cropped.rgba,
			width: cropped.width,
			height: cropped.height,
			drawGrid: true,
			leftLabel: "R",
			rightLabel: "L",
			mmPerPx: slice.metadata.pixelSpacingX,
			footerRightRu: lv.noteRu,
		};
	});
	const s4Img = await composeDiagnosticSheet({
		sheetTitleRu: "04 · Корональные срезы Y (изотропные, плита 4.0 мм)",
		sheetSubtitleRu: `Ширина зоны ${Math.round(roi.roiSpanX)} мм × высота ${Math.round(physZ)} мм`,
		columns: 2,
		rows: 2,
		cellWidthPx: 760,
		cellHeightPx: 500,
		panels: s4Panels,
		jpegQuality,
		maxBytesPerSheet,
		preferPng,
	});
	return {
		coronalLevelsMm,
		sheet: {
			id: "CORONAL_STACK_2X2",
			index: 4,
			labelRu: "Корональные срезы 2×2",
			...s4Img,
			mmPerPx: volume.spacingMm.x || 0.25,
			gridCols: 10,
			gridRows: 10,
			panelStats: s4Panels.map((p) => computePanelHistogramStats(p.id, p.rgba)),
		},
	};
}

export async function buildCrossSectionsAndArchMapSheets(
	ctx: V3SheetRenderContext,
	roi: ReturnType<typeof computeDentalRoiBounds>,
	throwIfAbortedFn: (signal?: AbortSignal) => void,
	signal?: AbortSignal,
): Promise<{
	crossSectionsSheet: CbctV3DiagnosticSheet;
	archMapSheet: CbctV3DiagnosticSheet;
	crossSectionStations: CbctV3CrossSectionStation[];
}> {
	const { volume, mandibleArch, calibration, zLo, zHi, physZ, occlusalMidZ, jpegQuality, maxBytesPerSheet, preferPng } = ctx;
	const crossSectionStations: CbctV3CrossSectionStation[] = [];
	const vf = calculateArchTangentsAndNormals(mandibleArch.splinePointsMm);
	const orient = orientOutwardNormal(mandibleArch.splinePointsMm);
	const totalLen = Math.max(10, mandibleArch.totalArcLengthMm || 120);
	const csWidthMm = 28;
	const csHeightMm = Math.min(54, Math.max(24, physZ * 0.92));
	const csCenterZ = Number(
		Math.max(zLo + csHeightMm * 0.5, Math.min(zHi - csHeightMm * 0.5, occlusalMidZ - 0.8)).toFixed(2),
	);
	const csCount = 16;
	const s5Panels: SheetPanelSpec[] = [];

	for (let k = 0; k < csCount; k++) {
		const distMm = ((k + 0.5) / csCount) * totalLen;
		let best = vf[0];
		for (const node of vf) {
			if (node.distanceAlongArchMm >= distMm) {
				best = node;
				break;
			}
			best = node;
		}
		if (!best) continue;
		let bx = best.normal.x;
		let by = best.normal.y;
		const dotRef = bx * (best.point.x - orient.refX) + by * (best.point.y - orient.refY);
		if (Math.abs(dotRef) > 1e-3 ? dotRef < 0 : bx * orient.antX + by * orient.antY < 0) {
			bx = -bx;
			by = -by;
		}
		let nearFdi = "";
		let nearDist = Number.POSITIVE_INFINITY;
		for (const a of mandibleArch.anchors) {
			const d = Math.hypot(a.positionMm.x - best.point.x, a.positionMm.y - best.point.y);
			if (d < nearDist) {
				nearDist = d;
				nearFdi = a.toothFdi;
			}
		}
		crossSectionStations.push({
			idx: k + 1,
			sMm: Number(distMm.toFixed(1)),
			toothFdiHint: nearFdi,
			xMm: Number(best.point.x.toFixed(2)),
			yMm: Number(best.point.y.toFixed(2)),
			buccalX: bx,
			buccalY: by,
		});
		const anchor = mandibleArch.anchors.find((a) => a.toothFdi === nearFdi) ?? mandibleArch.anchors[0];
		if (!anchor) continue;
		// Negated buccal normal places B (buccal) on left and L (lingual) on right per basisMath convention
		const cs = extractSingleCrossSectionSlice(
			volume,
			{ x: best.point.x, y: best.point.y, z: csCenterZ },
			{ x: -bx, y: -by },
			k + 1,
			distMm,
			anchor,
			{
				widthMm: csWidthMm,
				heightMm: csHeightMm,
				pixelSpacingMm: 0.25,
				slabMode: "average",
				slabThicknessMm: 1.8,
				windowWidth: 3400,
				windowLevel: 800,
				gamma: 1.05,
				useGpu: false,
			},
		);
		s5Panels.push({
			id: `CS_${k + 1}`,
			titleRu: `Срез #${String(k + 1).padStart(2, "0")} · ${distMm.toFixed(0)} мм`,
			titleAscii: `CS#${String(k + 1).padStart(2, "0")}`,
			subtitle: nearFdi ? `~#${nearFdi}` : "",
			rgba: cs.pixelData,
			width: cs.widthPx,
			height: cs.heightPx,
			drawGrid: false,
			leftLabel: "B",
			rightLabel: "L",
			mmPerPx: cs.pixelSpacingMm,
			footerRightRu: `1.8 мм · ${csWidthMm}×${Math.round(csHeightMm)} мм`,
			footerRightAscii: `${csWidthMm}X${Math.round(csHeightMm)}`,
		});
	}

	const firstSt = crossSectionStations[0];
	const lastSt = crossSectionStations[crossSectionStations.length - 1];
	const s5Img = await composeDiagnosticSheet({
		sheetTitleRu: "05 · 16 поперечных срезов вдоль дуги НЧ (4×4)",
		sheetSubtitleRu: `Дуга s=${firstSt?.sMm.toFixed(0) ?? 0}..${lastSt?.sMm.toFixed(0) ?? 0} мм · B = щёчно, L = язычно · Плита 1.8 мм`,
		columns: 4,
		rows: 4,
		cellWidthPx: 290,
		cellHeightPx: 332,
		compact: true,
		panels: s5Panels,
		jpegQuality,
		maxBytesPerSheet,
		preferPng,
	});
	const crossSectionsSheet: CbctV3DiagnosticSheet = {
		id: "ARCH_CROSS_SECTIONS_4X4",
		index: 5,
		labelRu: "16 поперечных срезов",
		...s5Img,
		mmPerPx: 0.25,
		gridCols: 4,
		gridRows: 4,
		panelStats: s5Panels.map((p) => computePanelHistogramStats(p.id, p.rgba)),
	};
	throwIfAbortedFn(signal);

	const mapSlab = extractAxialMIPSlab(volume, occlusalMidZ, 6.0, "mip", {
		suppressMetalArtifacts: true,
		calibration,
	});
	const mapFull = mipToGrayRgba(mapSlab.data, mapSlab.width, mapSlab.height, 4200, 1000, 1.05);
	const mapCrop = cropRgba(mapFull, mapSlab.width, mapSlab.height, roi.x0, roi.y0, roi.w, roi.h);
	const s6Panel: SheetPanelSpec = {
		id: "CS_MAP",
		titleRu: "Карта дуги НЧ · позиции #01..16",
		titleAscii: "ARCH MAP CS 1..16",
		subtitle: `${Math.round(roi.roiSpanX)}×${Math.round(roi.roiSpanY)} MM`,
		rgba: mapCrop.rgba,
		width: mapCrop.width,
		height: mapCrop.height,
		drawGrid: true,
		leftLabel: "R",
		rightLabel: "L",
		mmPerPx: mapSlab.spacingMm.x,
		footerRightRu: "Номера совпадают с листом 05",
	};
	const s6Img = await composeDiagnosticSheet({
		sheetTitleRu: "06 · Карта дуги НЧ с позициями срезов 1..16",
		sheetSubtitleRu: "Бирюзовая точка отмечает щёчную сторону (B)",
		columns: 1,
		rows: 1,
		cellWidthPx: 940,
		cellHeightPx: 880,
		panels: [s6Panel],
		archMapOverlay: {
			splinePointsMm: mandibleArch.splinePointsMm,
			stations: crossSectionStations,
			roiMinX: roi.roiMinX,
			roiMinY: roi.roiMinY,
			roiSpanX: roi.roiSpanX,
			roiSpanY: roi.roiSpanY,
		},
		jpegQuality,
		maxBytesPerSheet,
		preferPng,
	});
	const archMapSheet: CbctV3DiagnosticSheet = {
		id: "SCOUT_ARCH_MAP_CS_TICKS",
		index: 6,
		labelRu: "Карта дуги с тиками",
		...s6Img,
		mmPerPx: mapSlab.spacingMm.x,
		gridCols: 10,
		gridRows: 10,
		panelStats: [computePanelHistogramStats(s6Panel.id, s6Panel.rgba)],
	};

	return { crossSectionsSheet, archMapSheet, crossSectionStations };
}
