import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import {
	CBCT_FOV_THRESHOLDS_MM,
	CBCT_QUALITY_THRESHOLDS,
	CBCT_VOXEL_THRESHOLDS_MM,
	evaluateCbctFov,
	evaluateCbctVoxelSpacing,
	formatSmallFovSummaryBanner,
	resolveContextualCbctFovBanner,
} from "../cbctFovAwareness";
import {
	TMJ_BILATERAL_FOV_THRESHOLD_MM,
	analyzeTmjCondyle,
} from "../cbctTmjCondyleMath";
import {
	formatCbctLoadErrorRu,
	formatInsufficientSlicesErrorRu,
} from "../useCbctDicomLoader";

function makeMinimalVolume(physicalSizeMm: { x: number; y: number; z: number }): CbctVoxelVolume {
	return {
		id: "test-fov-ssot",
		dimensions: { width: 4, height: 4, depth: 4 },
		spacingMm: { x: 0.25, y: 0.25, z: 0.25 },
		originMm: { x: 0, y: 0, z: 0 },
		physicalSizeMm,
		data: new Int16Array(4 * 4 * 4).fill(-1000),
		minHU: -1000,
		maxHU: -1000,
		isCalibrated: true,
		isDisposed: false,
	};
}

describe("CBCT FOV thresholds (inputcheck.pyd parity) & TMJ SSOT", () => {
	it("enforces panoramic min width of 80 mm while keeping full-arch demo CBCT clean", () => {
		assert.equal(CBCT_FOV_THRESHOLDS_MM.panoramicMinWidthMm, 80);

		for (const size of [
			{ x: 41, y: 50, z: 51 },
			{ x: 60, y: 60, z: 60 },
			{ x: 79.9, y: 70, z: 60 },
		]) {
			const report = evaluateCbctFov(size);
			assert.equal(report.modules.panoramic.available, false, `expected panoramic blocked for width ${size.x}`);
			assert.equal(report.modules.panoramic.isSmallFov, true);
			assert.ok(report.modules.panoramic.warningRu?.includes("80 мм"));
			const banner = formatSmallFovSummaryBanner(report);
			assert.ok(banner?.includes("Панорама"));
		}

		const exact80 = evaluateCbctFov({ x: 80, y: 70, z: 60 });
		assert.equal(exact80.modules.panoramic.available, true);
		assert.equal(exact80.modules.panoramic.warningRu, null);

		const demoFullArch = evaluateCbctFov({
			physicalSizeMm: { x: 150, y: 150, z: 120 },
			spacingMm: { x: 0.25, y: 0.25, z: 0.25 },
		});
		assert.equal(demoFullArch.isSmallFov, false);
		assert.equal(demoFullArch.modules.panoramic.available, true);
		assert.equal(demoFullArch.modules.tmj.available, true);
		assert.equal(demoFullArch.voxel.warningRu, null);
		assert.equal(formatSmallFovSummaryBanner(demoFullArch), null);
	});

	it("shares exact TMJ bilateral FOV thresholds between cbctFovAwareness and cbctTmjCondyleMath", () => {
		assert.equal(TMJ_BILATERAL_FOV_THRESHOLD_MM.widthMm, CBCT_FOV_THRESHOLDS_MM.tmjMinWidthMm);
		assert.equal(TMJ_BILATERAL_FOV_THRESHOLD_MM.heightMm, CBCT_FOV_THRESHOLDS_MM.tmjMinHeightMm);

		const narrowX = analyzeTmjCondyle({
			volume: makeMinimalVolume({ x: 89, y: 60, z: 60 }),
			seedMm: { x: 0.25, y: 0.25, z: 0.25 },
		});
		assert.equal(narrowX.ok, false);
		if (!narrowX.ok) assert.equal(narrowX.code, "TMJ_OUT_OF_FOV");

		const narrowZ = analyzeTmjCondyle({
			volume: makeMinimalVolume({ x: 90, y: 60, z: 54 }),
			seedMm: { x: 0.25, y: 0.25, z: 0.25 },
		});
		assert.equal(narrowZ.ok, false);
		if (!narrowZ.ok) assert.equal(narrowZ.code, "TMJ_OUT_OF_FOV");

		// Boundary 90x55 passes the FOV gate and fails only on air seed inside the volume
		const exactBoundary = analyzeTmjCondyle({
			volume: makeMinimalVolume({ x: 90, y: 60, z: 55 }),
			seedMm: { x: 0.25, y: 0.25, z: 0.25 },
		});
		assert.equal(exactBoundary.ok, false);
		if (!exactBoundary.ok) assert.equal(exactBoundary.code, "SEED_NOT_IN_BONE");
	});
});

describe("CBCT voxel spacing awareness (0px noise on normal scans)", () => {
	it("returns null warnings for 0.25 mm and 0.3 mm voxels, missing spacing, and invalid spacing", () => {
		assert.equal(CBCT_VOXEL_THRESHOLDS_MM.fineDiagnosticMaxMm, 0.3);
		assert.equal(CBCT_VOXEL_THRESHOLDS_MM.generalMaxMm, 0.4);

		for (const spacing of [
			{ x: 0.25, y: 0.25, z: 0.25 },
			{ x: 0.3, y: 0.3, z: 0.3 },
			{ x: 0.15, y: 0.2, z: 0.3 },
		]) {
			const v = evaluateCbctVoxelSpacing(spacing);
			assert.equal(v.level, "normal");
			assert.equal(v.isCoarseVoxel, false);
			assert.equal(v.isGeneralVoxelCoarse, false);
			assert.equal(v.warningRu, null);
		}

		assert.equal(evaluateCbctVoxelSpacing(null).maxVoxelMm, null);
		assert.equal(evaluateCbctVoxelSpacing(undefined).warningRu, null);
		assert.equal(evaluateCbctVoxelSpacing({ x: 0, y: -0.5, z: Number.NaN }).maxVoxelMm, null);

		const rawSizeReport = evaluateCbctFov({ x: 150, y: 150, z: 120 });
		assert.equal(rawSizeReport.voxel.maxVoxelMm, null);
		assert.equal(rawSizeReport.voxel.warningRu, null);
		assert.equal(formatSmallFovSummaryBanner(rawSizeReport), null);
	});

	it("warns on 0.35 mm / 0.4 mm (fine-limited) and 0.5 mm (coarse, including anisotropic Z)", () => {
		const fineLimited = evaluateCbctVoxelSpacing({ x: 0.35, y: 0.35, z: 0.35 });
		assert.equal(fineLimited.level, "fine_limited");
		assert.equal(fineLimited.isCoarseVoxel, true);
		assert.equal(fineLimited.isGeneralVoxelCoarse, false);
		assert.ok(fineLimited.warningRu?.includes("Крупный воксель (0,35 мм)"));
		assert.ok(fineLimited.warningRu?.includes("0,3 мм"));

		const boundary04 = evaluateCbctVoxelSpacing({ x: 0.4, y: 0.4, z: 0.4 });
		assert.equal(boundary04.level, "fine_limited");
		assert.equal(boundary04.isGeneralVoxelCoarse, false);
		assert.ok(boundary04.warningRu?.includes("0,4 мм"));

		const coarseAniso = evaluateCbctFov({
			physicalSizeMm: { x: 150, y: 150, z: 120 },
			spacingMm: { x: 0.25, y: 0.25, z: 0.5 },
		});
		assert.equal(coarseAniso.isSmallFov, false);
		assert.equal(coarseAniso.voxel.level, "coarse");
		assert.equal(coarseAniso.voxel.isCoarseVoxel, true);
		assert.equal(coarseAniso.voxel.isGeneralVoxelCoarse, true);
		assert.equal(coarseAniso.voxel.maxVoxelMm, 0.5);
		assert.ok(coarseAniso.voxel.warningRu?.includes("Крупный воксель (0,5 мм)"));
		assert.ok(coarseAniso.voxel.warningRu?.includes("канала нерва"));
		assert.ok(coarseAniso.voxel.warningRu?.includes("ВНЧС"));
		assert.ok(coarseAniso.voxel.warningRu?.includes("0,3 мм"));
		assert.ok(coarseAniso.voxel.warningRu?.includes("0,4 мм"));
		assert.equal(formatSmallFovSummaryBanner(coarseAniso), coarseAniso.voxel.warningRu);

		const smallAndCoarse = evaluateCbctFov({
			physicalSizeMm: { x: 41.6, y: 50, z: 51.6 },
			spacingMm: { x: 0.5, y: 0.5, z: 0.5 },
		});
		const combinedBanner = formatSmallFovSummaryBanner(smallAndCoarse);
		assert.ok(combinedBanner?.includes("Область КТ 41,6×50×51,6 мм недостаточна для разделов:"));
		assert.ok(combinedBanner?.includes("Крупный воксель (0,5 мм)"));

		const demoTrgOnly = evaluateCbctFov({
			physicalSizeMm: { x: 150, y: 150, z: 78 },
			spacingMm: { x: 0.25, y: 0.25, z: 0.25 },
		});
		assert.equal(
			formatSmallFovSummaryBanner(demoTrgOnly),
			"Поле КТ 150×150×78 мм: высота ниже 110 мм для полного ТРГ. Просмотр доступен.",
		);

		const widthShortTrgOnly = evaluateCbctFov({
			physicalSizeMm: { x: 100, y: 120, z: 120 },
			spacingMm: { x: 0.25, y: 0.25, z: 0.25 },
		});
		assert.equal(
			formatSmallFovSummaryBanner(widthShortTrgOnly),
			"Поле КТ 100×120×120 мм: ширина ниже 110 мм для полного ТРГ. Просмотр доступен.",
		);

		const bothShortTrgOnly = evaluateCbctFov({
			physicalSizeMm: { x: 100, y: 120, z: 90 },
			spacingMm: { x: 0.25, y: 0.25, z: 0.25 },
		});
		assert.equal(
			formatSmallFovSummaryBanner(bothShortTrgOnly),
			"Поле КТ 100×120×90 мм: для полного ТРГ нужно от 110×110 мм. Просмотр доступен.",
		);
	});
});

describe("useCbctDicomLoader human error wiring (oxwords.pyd parity)", () => {
	const FORBIDDEN_DEV_TOKENS = [
		"ENOENT",
		"EACCES",
		"EPERM",
		"ENOSPC",
		"ENODEV",
		"ETIMEDOUT",
		"AbortError",
		"TypeError",
		"DOMException",
		"stack",
		"fetch",
		"errno",
		"CRC",
		"HTTP",
		"UUID",
	];

	function assertCalmClinicalRu(message: string): void {
		assert.ok(message.trim().length >= 15, `message too short: "${message}"`);
		for (const token of FORBIDDEN_DEV_TOKENS) {
			assert.equal(
				message.toLowerCase().includes(token.toLowerCase()),
				false,
				`Forbidden dev token "${token}" leaked in "${message}"`,
			);
		}
	}

	it("sanitizes filesystem, network, archive, HTTP, and wrapped errors without dev jargon", () => {
		const samples: readonly { readonly err: unknown; readonly expectedSubstr: string }[] = [
			{ err: Object.assign(new Error("ENOENT: no such file"), { code: "ENOENT" }), expectedSubstr: "флешку" },
			{ err: Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" }), expectedSubstr: "Антивирус" },
			{ err: Object.assign(new Error("ENOSPC: disk full"), { code: "ENOSPC" }), expectedSubstr: "места" },
			{ err: new Error("Corrupt zip: CRC mismatch"), expectedSubstr: "Архив повреждён" },
			{ err: new TypeError("Failed to fetch"), expectedSubstr: "связь" },
			{ err: new Error("HTTP 500 при загрузке среза 190"), expectedSubstr: "Не удалось открыть" },
			{ err: new Error("boom stack trace errno=99"), expectedSubstr: "Не удалось открыть" },
			{
				err: new Error("wrapper", { cause: Object.assign(new Error("device gone"), { code: "ENODEV" }) }),
				expectedSubstr: "флешку",
			},
			{ err: new Error("В серии найдено меньше двух пригодных срезов (1)."), expectedSubstr: "меньше 2 пригодных срезов" },
		];

		for (const sample of samples) {
			const formatted = formatCbctLoadErrorRu(sample.err);
			assertCalmClinicalRu(formatted);
			assert.ok(
				formatted.includes(sample.expectedSubstr),
				`expected "${sample.expectedSubstr}" in "${formatted}"`,
			);
		}
	});

	it("formats insufficient-slices messages cleanly for 0 and 1 valid slices", () => {
		const zero = formatInsufficientSlicesErrorRu(0, 2);
		assertCalmClinicalRu(zero);
		assert.ok(zero.includes("меньше 2 пригодных срезов"));

		const one = formatInsufficientSlicesErrorRu(1, 2);
		assertCalmClinicalRu(one);
		assert.ok(one.includes("Найдено 1"));
	});
});

describe("CBCT quality checks (inputcheck.pyd parity — anisotropy, MR, 2D OPG)", () => {
	it("warns on strong slice anisotropy (dz > 1.5 * inplane && dz > 0.5) without blocking the doctor", () => {
		assert.equal(CBCT_QUALITY_THRESHOLDS.anisotropyRatio, 1.5);
		assert.equal(CBCT_QUALITY_THRESHOLDS.anisotropyMinDzMm, 0.5);

		const aniso = evaluateCbctFov({
			physicalSizeMm: { x: 150, y: 150, z: 120 },
			spacingMm: { x: 0.25, y: 0.25, z: 0.8 },
		});
		assert.equal(aniso.voxel.isAnisotropic, true);
		assert.ok(aniso.voxel.anisotropyWarningRu?.includes("ступенчатыми"));
		assert.ok(aniso.voxel.warningRu?.includes("ступенчатыми"));
		assert.equal(aniso.modules.diagnostic.available, true);
		assert.ok(formatSmallFovSummaryBanner(aniso)?.includes("ступенчатыми"));
		assert.ok(resolveContextualCbctFovBanner(aniso, "diagnostic")?.includes("ступенчатыми"));

		// Boundary dz = 0.5 must NOT trigger anisotropy warning
		const boundary = evaluateCbctVoxelSpacing({ x: 0.25, y: 0.25, z: 0.5 });
		assert.equal(boundary.isAnisotropic, false);
		assert.equal(boundary.anisotropyWarningRu, null);

		// Isotropic coarse voxel warns about voxel size only, not anisotropy
		const isoCoarse = evaluateCbctVoxelSpacing({ x: 0.6, y: 0.6, z: 0.6 });
		assert.equal(isoCoarse.isAnisotropic, false);
		assert.equal(isoCoarse.level, "coarse");
	});

	it("warns on non-CBCT MR modality without blocking viewing", () => {
		const mr = evaluateCbctFov({
			physicalSizeMm: { x: 150, y: 150, z: 120 },
			spacingMm: { x: 0.25, y: 0.25, z: 0.25 },
			modality: "MR",
		});
		assert.equal(mr.isUnsupportedModality, true);
		assert.ok(mr.modalityWarningRu?.includes("МРТ"));
		assert.equal(mr.modules.diagnostic.available, true);
		assert.ok(formatSmallFovSummaryBanner(mr)?.includes("МРТ"));
		assert.ok(resolveContextualCbctFovBanner(mr, "diagnostic")?.includes("МРТ"));

		const mrLower = evaluateCbctFov({
			physicalSizeMm: { x: 150, y: 150, z: 120 },
			modality: " mr ",
		});
		assert.equal(mrLower.isUnsupportedModality, true);

		const ct = evaluateCbctFov({
			physicalSizeMm: { x: 150, y: 150, z: 120 },
			modality: "CT",
		});
		assert.equal(ct.isUnsupportedModality, false);
		assert.equal(ct.modalityWarningRu, null);
	});

	it("warns on wide 2D panoramic aspect ratio (w/h > 1.7) only for 2D frames (depth <= 1)", () => {
		assert.equal(CBCT_QUALITY_THRESHOLDS.opgAspectRatio, 1.7);

		const opg2d = evaluateCbctFov({
			dimensions: { width: 2100, height: 1000, depth: 1 },
			spacingMm: { x: 0.1, y: 0.1, z: 0.1 },
			physicalSizeMm: { x: 210, y: 100, z: 120 },
		});
		assert.equal(opg2d.isWide2dImage, true);
		assert.ok(opg2d.aspectWarningRu?.includes("ортопантомограмма"));
		assert.ok(opg2d.aspectWarningRu?.includes("2,1:1"));
		assert.ok(formatSmallFovSummaryBanner(opg2d)?.includes("ортопантомограмма"));
		assert.ok(resolveContextualCbctFovBanner(opg2d, "trg")?.includes("ортопантомограмма"));

		// Exact 1.7 ratio is clean
		const boundary = evaluateCbctFov({
			dimensions: { width: 1700, height: 1000, depth: 1 },
			physicalSizeMm: { x: 170, y: 100, z: 120 },
		});
		assert.equal(boundary.isWide2dImage, false);
		assert.equal(boundary.aspectWarningRu, null);

		// 3D stack with wide X/Y is NOT treated as 2D OPG
		const wide3d = evaluateCbctFov({
			dimensions: { width: 2100, height: 1000, depth: 200 },
			physicalSizeMm: { x: 150, y: 150, z: 120 },
		});
		assert.equal(wide3d.isWide2dImage, false);
		assert.equal(wide3d.aspectWarningRu, null);
	});

	it("produces zero noise on clean isotropic 600x600x312 CBCT volume", () => {
		const clean = evaluateCbctFov({
			dimensions: { width: 600, height: 600, depth: 312 },
			spacingMm: { x: 0.25, y: 0.25, z: 0.25 },
			physicalSizeMm: { x: 150, y: 150, z: 120 },
			modality: "CT",
		});
		assert.equal(clean.voxel.isAnisotropic, false);
		assert.equal(clean.voxel.anisotropyWarningRu, null);
		assert.equal(clean.voxel.warningRu, null);
		assert.equal(clean.isUnsupportedModality, false);
		assert.equal(clean.modalityWarningRu, null);
		assert.equal(clean.isWide2dImage, false);
		assert.equal(clean.aspectWarningRu, null);
		assert.equal(formatSmallFovSummaryBanner(clean), null);
		assert.equal(resolveContextualCbctFovBanner(clean, "diagnostic"), null);
	});
});
