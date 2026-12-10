import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	createEmptyCbctVolume,
	worldMmToVoxel,
	type CbctVoxelVolume,
} from "../cbctMprMath";
import {
	calibrateIntraVolumeHu,
	clampMetalStreakHu,
} from "../cbctIntraVolumeHuCalibrator";
import {
	classifyArchFormGeometry4,
	detectAutoArchSplineV2,
	sampleCubicBSplineArch,
} from "../autoArchSplineV2";
import { auditSurgicalSleeveCollisions } from "../implantCorticalAndSleeveEngine";
import {
	CBCT_LOW_SPEC_CACHE_LIMIT_BYTES,
	buildSkipSliceZPreviewData,
	detectIntelUhdOrLowSpecProfile,
	disposeCbctViewportSession,
	getTrackedCbctResourceCounts,
	registerCbctAbortController,
	trackCbctObjectUrl,
} from "../cbctMemoryPurge";
import {
	enforceWorkerCacheLimit,
	getWorkerCacheBytes,
	handleInitVolume,
	purgeWorkerVolumeCache,
	workerVolumeCache,
} from "../mpr/sliceWorker/cbctWorkerVolumeLifecycle";
import { GlContextLifecycleManager } from "../mpr/webgl/volumeGlContext/glContextLifecycleManager";
import { CbctLeftToolDock } from "../CbctLeftToolDock";
import { DEFAULT_MANDIBULAR_ARCH_ANCHORS, projectPointOntoArchSpline } from "../dentalCurveEngine";

function paintEllipsoid(
	volume: CbctVoxelVolume,
	cx: number,
	cy: number,
	cz: number,
	rx: number,
	ry: number,
	rz: number,
	hu: number,
): void {
	const data = volume.data;
	if (!data) return;
	const { width, height, depth } = volume.dimensions;
	const spX = volume.spacingMm.x || 0.5;
	const spY = volume.spacingMm.y || 0.5;
	const spZ = Math.abs(volume.spacingMm.z || 0.5);
	const c = worldMmToVoxel({ x: cx, y: cy, z: cz }, volume);
	const rvx = Math.max(1, Math.ceil(rx / spX));
	const rvy = Math.max(1, Math.ceil(ry / spY));
	const rvz = Math.max(1, Math.ceil(rz / spZ));
	const sliceVox = width * height;

	for (let dz = -rvz; dz <= rvz; dz++) {
		const z = c.z + dz;
		if (z < 0 || z >= depth) continue;
		for (let dy = -rvy; dy <= rvy; dy++) {
			const y = c.y + dy;
			if (y < 0 || y >= height) continue;
			for (let dx = -rvx; dx <= rvx; dx++) {
				const x = c.x + dx;
				if (x < 0 || x >= width) continue;
				const nx = (dx * spX) / rx;
				const ny = (dy * spY) / ry;
				const nz = (dz * spZ) / rz;
				if (nx * nx + ny * ny + nz * nz <= 1) {
					const idx = z * sliceVox + y * width + x;
					if (hu > (data[idx] ?? -1000)) data[idx] = hu;
				}
			}
		}
	}
}

describe("Wave W26 — CBCT Darkroom, Intel UHD 4GB Armor, 0-ML Auto-Arch v2 (4 Geometries), HU +350 Shift & MINE-25", () => {
	it("1. calibrateIntraVolumeHu recovers +350 HU scanner shift, computes Otsu T_opt & clamps metal streaks", () => {
		const SHIFT = 350;
		const vol = createEmptyCbctVolume(96, 96, 48, 0.5, -1000 + SHIFT);
		(vol as { originMm: { x: number; y: number; z: number } }).originMm = { x: -24, y: -24, z: -12 };

		// Soft tissue body (+40 canonical -> +390 raw)
		paintEllipsoid(vol, 0, 0, 0, 18, 18, 8, 40 + SHIFT);
		// Cortical bone jaw (+820 canonical -> +1170 raw)
		paintEllipsoid(vol, 0, -4, 0, 11, 7, 5, 820 + SHIFT);
		// Metal crown streak (+4200 canonical -> +4550 raw)
		paintEllipsoid(vol, 6, -4, 0, 2, 2, 2, 4200 + SHIFT);

		const report = calibrateIntraVolumeHu(vol);
		assert.equal(report.histogramBins, 256);
		assert.ok(report.sampleCount > 1000);
		assert.ok(
			Math.abs(report.scaleShiftHu - SHIFT) <= 60,
			`Expected scaleShiftHu near +${SHIFT}, got ${report.scaleShiftHu}`,
		);
		assert.ok(
			Math.abs(report.shiftOffsetHu - -SHIFT) <= 60,
			`Expected shiftOffsetHu near -${SHIFT}, got ${report.shiftOffsetHu}`,
		);
		assert.ok(
			report.tOptCanonicalHu >= 180 && report.tOptCanonicalHu <= 680,
			`Expected canonical T_opt in 180..680 HU, got ${report.tOptCanonicalHu}`,
		);

		const clampedMetal = clampMetalStreakHu(4550, report);
		assert.ok(clampedMetal <= 2800, `Metal streak must be clamped <= 2800 HU, got ${clampedMetal}`);
	});

	it("2. autoArchSplineV2 classifies all 4 geometries (ovoid, tapered_v, square_u, edentulous_atrophic) & filters cervical spine", () => {
		// Direct geometry classification invariants for ovoid / tapered_v / square_u
		const ovoidPts = [
			{ x: -28, y: 0 }, { x: -24, y: -18 }, { x: -16, y: -34 }, { x: -8, y: -44 },
			{ x: 0, y: -48 }, { x: 8, y: -44 }, { x: 16, y: -34 }, { x: 24, y: -18 }, { x: 28, y: 0 },
		];
		const taperedVPts = [
			{ x: -28, y: 0 }, { x: -22, y: -18 }, { x: -12, y: -34 }, { x: -4, y: -48 },
			{ x: 0, y: -54 }, { x: 4, y: -48 }, { x: 12, y: -34 }, { x: 22, y: -18 }, { x: 28, y: 0 },
		];
		const squareUPts = [
			{ x: -28, y: 0 }, { x: -27, y: -18 }, { x: -24, y: -36 }, { x: -18, y: -44 },
			{ x: 0, y: -45 }, { x: 18, y: -44 }, { x: 24, y: -36 }, { x: 27, y: -18 }, { x: 28, y: 0 },
		];

		assert.equal(classifyArchFormGeometry4({ archPoints: ovoidPts, isEdentulous: false }), "ovoid");
		assert.equal(classifyArchFormGeometry4({ archPoints: taperedVPts, isEdentulous: false }), "tapered_v");
		assert.equal(classifyArchFormGeometry4({ archPoints: squareUPts, isEdentulous: false }), "square_u");
		assert.equal(classifyArchFormGeometry4({ archPoints: ovoidPts, isEdentulous: true }), "edentulous_atrophic");

		// Fully edentulous & atrophic jaw phantom WITH dense cervical spine in posterior y > 0.72 * H
		const vol = createEmptyCbctVolume(160, 160, 56, 0.5, -1000);
		(vol as { originMm: { x: number; y: number; z: number } }).originMm = { x: -40, y: -68, z: -14 };

		// Soft tissue base
		paintEllipsoid(vol, 0, -24, -4, 34, 34, 9, 40);
		// Fully edentulous osteoporotic alveolar ridge (460 HU, ZERO enamel crowns)
		for (const anchor of DEFAULT_MANDIBULAR_ARCH_ANCHORS) {
			paintEllipsoid(vol, anchor.positionMm.x, anchor.positionMm.y, -4.0, 2.8, 2.8, 3.0, 460);
		}
		// Dense cervical spine block at posterior y > 0.72 * H (yIdx ~ 132 -> yMm ~ -2)
		paintEllipsoid(vol, 0, 2.0, -4.0, 7.5, 6.5, 8.0, 950);

		const v2 = detectAutoArchSplineV2(vol, "mandible");
		assert.equal(v2.isEdentulousAtrophic, true);
		assert.equal(v2.geometry4, "edentulous_atrophic");
		assert.ok(v2.spineFilteredRatio > 0, "Posterior cervical spine voxels must be filtered out");
		assert.ok(v2.bSplineControlPoints.length >= 7 && v2.bSplineControlPoints.length <= 9);

		const sampled = sampleCubicBSplineArch(v2.bSplineControlPoints, 6);
		assert.ok(sampled.length >= 30);

		let errSum = 0;
		for (const anchor of DEFAULT_MANDIBULAR_ARCH_ANCHORS) {
			errSum += projectPointOntoArchSpline(anchor.positionMm, v2.archCurve.splinePointsMm).lateralOffsetMm;
		}
		const meanErrMm = errSum / DEFAULT_MANDIBULAR_ARCH_ANCHORS.length;
		assert.ok(meanErrMm <= 4.0, `Edentulous atrophic mean deviation too high: ${meanErrMm.toFixed(2)} mm`);
	});

	it("3. MINE-25 auditSurgicalSleeveCollisions detects direct and tilted guide-sleeve overlaps without AI diagnosis text", () => {
		const safeAudit = auditSurgicalSleeveCollisions(
			[
				{ id: "imp-1", toothFdi: 46, diameterMm: 4.0, platformWorldMm: [-12, -20, -4], axisUnit3D: [0, 0, -1], sleeveOuterDiameterMm: 5.0 },
				{ id: "imp-2", toothFdi: 45, diameterMm: 4.0, platformWorldMm: [-4, -20, -4], axisUnit3D: [0, 0, -1], sleeveOuterDiameterMm: 5.0 },
			],
			"osstem",
		);
		assert.equal(safeAudit.hasCollision, false);
		assert.equal(safeAudit.checkedPairsCount, 1);
		assert.equal(safeAudit.minObservedClearanceMm, 2);

		// Distance 4.8 mm < sleeveOuter(5.0) + 1.0 = 6.0 mm -> 1.2 mm overlap
		const directCollision = auditSurgicalSleeveCollisions(
			[
				{ id: "imp-1", toothFdi: 46, diameterMm: 4.0, platformWorldMm: [-10, -20, -4], axisUnit3D: [0, 0, -1], sleeveOuterDiameterMm: 5.0 },
				{ id: "imp-2", toothFdi: 45, diameterMm: 4.0, platformWorldMm: [-5.2, -20, -4], axisUnit3D: [0, 0, -1], sleeveOuterDiameterMm: 5.0 },
			],
			"osstem",
		);
		assert.equal(directCollision.hasCollision, true);
		assert.equal(directCollision.collisions.length, 1);
		assert.equal(directCollision.collisions[0]?.overlapMm, 1.2);
		assert.match(directCollision.collisions[0]?.measurementNoteRu ?? "", /Контур направляющих втулок #46–#45 пересекается/);

		// Converging coronal tilt: platforms 6.6 mm apart (safe at bone level), but sleeves converge < 6.0 mm
		const tiltedCollision = auditSurgicalSleeveCollisions(
			[
				{ id: "imp-1", toothFdi: 36, diameterMm: 4.0, platformWorldMm: [0, -20, -4], axisUnit3D: [-0.35, 0, -0.9367], sleeveOuterDiameterMm: 5.0, sleeveOffsetMm: 9.0 },
				{ id: "imp-2", toothFdi: 35, diameterMm: 4.0, platformWorldMm: [6.6, -20, -4], axisUnit3D: [0.35, 0, -0.9367], sleeveOuterDiameterMm: 5.0, sleeveOffsetMm: 9.0 },
			],
			"osstem",
		);
		assert.equal(tiltedCollision.hasCollision, true);
		assert.ok((tiltedCollision.collisions[0]?.overlapMm ?? 0) > 1.5);
	});

	it("4. Intel UHD 4 GB RAM low profile, skip-slice Z 3D preview, <= 64 MB cache cap, WebGL recovery & disposeCbctViewportSession", () => {
		const intelProfile = detectIntelUhdOrLowSpecProfile({
			deviceMemoryGb: 4,
			gpuRenderer: "ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11)",
		});
		assert.equal(intelProfile.tier, "low");
		assert.equal(intelProfile.zSkipStep3DPreview, 2);
		assert.equal(intelProfile.keep2dMprNativeResolution, true);
		assert.equal(intelProfile.maxDecoderCacheBytes, CBCT_LOW_SPEC_CACHE_LIMIT_BYTES);

		const proProfile = detectIntelUhdOrLowSpecProfile({
			deviceMemoryGb: 16,
			gpuRenderer: "ANGLE (NVIDIA GeForce RTX 4060)",
			max3DTextureSize: 2048,
			isLowSpecModeClass: false,
		});
		assert.equal(proProfile.tier, "standard");
		assert.equal(proProfile.zSkipStep3DPreview, 1);

		// Skip-slice Z preview preserves native 2D buffer while cutting 3D depth in half
		const srcVol = createEmptyCbctVolume(16, 16, 20, 0.5, -1000);
		if (!srcVol.data) throw new Error("Expected Int16Array volume data");
		srcVol.data[0] = 777;
		const zPreview = buildSkipSliceZPreviewData(srcVol.data, srcVol.dimensions, 2);
		assert.equal(zPreview.depth, 10);
		assert.equal(zPreview.data[0], 777);
		assert.equal(srcVol.dimensions.depth, 20, "Original 2D MPR/OPG volume must remain 100% native");

		// Worker cache enforces <= 64 MiB LRU eviction
		purgeWorkerVolumeCache();
		const bigA = new Int16Array(20 * 1024 * 1024); // 40 MiB
		const bigB = new Int16Array(20 * 1024 * 1024); // 40 MiB -> total 80 MiB > 64 MiB -> evicts bigA
		handleInitVolume(
			{ volumeId: "vol-a", dimensions: { width: 1024, height: 1024, depth: 20 }, spacingMm: { x: 0.25, y: 0.25, z: 0.25 }, originMm: { x: 0, y: 0, z: 0 }, data: bigA, minHU: -1000, maxHU: 2000 },
			() => {},
		);
		handleInitVolume(
			{ volumeId: "vol-b", dimensions: { width: 1024, height: 1024, depth: 20 }, spacingMm: { x: 0.25, y: 0.25, z: 0.25 }, originMm: { x: 0, y: 0, z: 0 }, data: bigB, minHU: -1000, maxHU: 2000 },
			() => {},
		);
		assert.equal(enforceWorkerCacheLimit(CBCT_LOW_SPEC_CACHE_LIMIT_BYTES, workerVolumeCache, "vol-b"), 0);
		assert.ok(getWorkerCacheBytes() <= CBCT_LOW_SPEC_CACHE_LIMIT_BYTES);
		assert.equal(workerVolumeCache.has("vol-a"), false);
		assert.equal(workerVolumeCache.has("vol-b"), true);

		// WebGL context lost / restored lifecycle
		const lifecycle = new GlContextLifecycleManager();
		let lostCalls = 0;
		let restoredCalls = 0;
		lifecycle.addContextLostListener(() => { lostCalls += 1; });
		lifecycle.addContextRestoredListener(() => { restoredCalls += 1; });
		lifecycle.notifyContextLost();
		assert.equal(lifecycle.contextLostState, true);
		assert.equal(lifecycle.getContextLossCount(), 1);
		lifecycle.notifyContextRestored();
		assert.equal(lifecycle.contextLostState, false);
		assert.equal(lostCalls, 1);
		assert.equal(restoredCalls, 1);

		// Full session disposal: AbortController + ObjectURL + WEBGL_lose_context + worker cache + TypedArray
		const ctrl = new AbortController();
		registerCbctAbortController(ctrl);
		trackCbctObjectUrl("blob:http://127.0.0.1:5173/test-cbct-url");
		let loseContextCalled = false;
		const fakeGl = {
			getExtension: (name: string) =>
				name === "WEBGL_lose_context"
					? { loseContext: () => { loseContextCalled = true; } }
					: null,
		} as unknown as WebGL2RenderingContext;

		const report = disposeCbctViewportSession({
			volume: srcVol,
			glContexts: [fakeGl],
		});
		assert.equal(ctrl.signal.aborted, true);
		assert.equal(report.abortedRequests, 1);
		assert.equal(report.revokedObjectUrls, 1);
		assert.equal(report.glContextsLost, 1);
		assert.equal(loseContextCalled, true);
		assert.equal(report.volumeDisposed, true);
		assert.equal(srcVol.isDisposed, true);
		assert.equal(srcVol.data, null);
		assert.deepEqual(getTrackedCbctResourceCounts(), { objectUrls: 0, abortControllers: 0 });
	});

	it("5. Darkroom left sidebar renders all compact tools and legacy CbctBalanceAndColorBar top strip is physically removed", () => {
		const legacyBarPath = path.resolve(
			process.cwd(),
			"apps/web/src/components/radiology/mpr/CbctBalanceAndColorBar.tsx",
		);
		assert.equal(fs.existsSync(legacyBarPath), false, "Legacy top CbctBalanceAndColorBar.tsx must be physically removed");

		const dockHtml = renderToStaticMarkup(
			React.createElement(CbctLeftToolDock, {
				activeTool: "crosshair",
				onSelectTool: () => {},
				activePresetId: "teeth",
				onSelectPreset: () => {},
				invertColors: false,
				onToggleInvertColors: () => {},
				onOpenSettings: () => {},
				onResetView: () => {},
			}),
		);
		assert.ok(dockHtml.includes('data-testid="cbct-left-tool-dock"'));
		assert.ok(dockHtml.includes('data-testid="cbct-tool-wl"'));
		assert.ok(dockHtml.includes('data-testid="cbct-tool-invert"'));
		assert.ok(dockHtml.includes('data-testid="cbct-tool-settings"'));
		assert.ok(dockHtml.includes('data-testid="cbct-tool-reset"'));
		assert.ok(dockHtml.includes("Срез"));
		assert.ok(dockHtml.includes("Рука"));
		assert.ok(dockHtml.includes("Линейка"));
		assert.ok(dockHtml.includes("Угол"));
		assert.ok(dockHtml.includes("Нерв"));
		assert.ok(dockHtml.includes("HU"));
	});
});
