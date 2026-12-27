import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	autoDetectDentalArch,
	DEFAULT_MANDIBULAR_ARCH_ANCHORS,
	DEFAULT_MAXILLARY_ARCH_ANCHORS,
	extractSingleCrossSectionSlice,
	reconstructPanoramicView,
} from "../dentalCurveEngine";
import { createEmptyCbctVolume, worldMmToVoxel, type CbctVoxelVolume } from "../cbctMprMath";
import { buildCbctV3DiagnosticPack } from "../scout/cbctV3DiagnosticPackBuilder";

function paintSphereHU(
	volume: CbctVoxelVolume,
	xMm: number,
	yMm: number,
	zMm: number,
	radiusMm: number,
	hu: number,
): void {
	const sp = volume.spacingMm.x || 0.5;
	const { width, height, depth } = volume.dimensions;
	const data = volume.data;
	if (!data) return;
	const sliceVox = width * height;
	const vox = worldMmToVoxel({ x: xMm, y: yMm, z: zMm }, volume);
	const rVox = Math.max(1, Math.round(radiusMm / sp));
	const rzVox = Math.max(1, Math.round(radiusMm / (Math.abs(volume.spacingMm.z) || sp)));

	for (let dz = -rzVox; dz <= rzVox; dz++) {
		for (let dy = -rVox; dy <= rVox; dy++) {
			for (let dx = -rVox; dx <= rVox; dx++) {
				if (Math.hypot(dx * sp, dy * sp) <= radiusMm) {
					const x = vox.x + dx;
					const y = vox.y + dy;
					const z = vox.z + dz;
					if (x >= 0 && x < width && y >= 0 && y < height && z >= 0 && z < depth) {
						const idx = z * sliceVox + y * width + x;
						if (hu > (data[idx] ?? -1000)) data[idx] = hu;
					}
				}
			}
		}
	}
}

function buildDualArchPhantom(): CbctVoxelVolume {
	const vol = createEmptyCbctVolume(160, 160, 112, 0.5, -800);
	vol.originMm = { x: -40, y: -70, z: -28 };
	for (const a of DEFAULT_MANDIBULAR_ARCH_ANCHORS) {
		paintSphereHU(vol, a.positionMm.x, a.positionMm.y, -11.0, 3.6, 920);
		paintSphereHU(vol, a.positionMm.x, a.positionMm.y, -3.5, 2.3, 2100);
	}
	for (const a of DEFAULT_MAXILLARY_ARCH_ANCHORS) {
		paintSphereHU(vol, a.positionMm.x, a.positionMm.y, 11.0, 3.6, 860);
		paintSphereHU(vol, a.positionMm.x, a.positionMm.y, 3.5, 2.3, 2050);
	}
	return vol;
}

describe("CBCT V3.1 Production Diagnostic Pack, Manual Linear OPG & 5-Sample Cross-Section Slab", () => {
	it("1. Manual linear OPG honors WL/WW without forcing -500 HU sinus blackout or film shoulder crush", () => {
		const vol = createEmptyCbctVolume(120, 120, 64, 0.5, -750);
		vol.originMm = { x: -30, y: -60, z: -16 };
		const arch = autoDetectDentalArch(buildDualArchPhantom(), "mandible");

		// Uniform -750 HU sinus air volume with WL=500, WW=2900 (low=-950, high=+1950):
		// linear expected brightness = (-750 - (-950)) / 2900 * 255 ≈ 18 (must NOT be zeroed!)
		const highBone = reconstructPanoramicView(vol, arch, {
			centerZMm: 0,
			heightMm: 30,
			widthPx: 120,
			heightPx: 60,
			focalTroughThicknessMm: 10,
			projectionMode: "average",
			autoExposure: false,
			windowWidth: 2900,
			windowLevel: 500,
			opgExtendRetromolarMm: 0,
		});
		const centerBone = highBone.pixelData[(30 * 120 + 60) * 4] ?? 0;
		assert.ok(centerBone >= 14 && centerBone <= 24, `Expected manual linear -750 HU sinus pixel ~18, got ${centerBone}`);

		// Soft-sinus window WL=260, WW=2400 (low=-940): (-750 - (-940)) / 2400 * 255 ≈ 20
		const softSinus = reconstructPanoramicView(vol, arch, {
			centerZMm: 0,
			heightMm: 30,
			widthPx: 120,
			heightPx: 60,
			focalTroughThicknessMm: 10,
			projectionMode: "average",
			autoExposure: false,
			windowWidth: 2400,
			windowLevel: 260,
			opgExtendRetromolarMm: 0,
		});
		const centerSinus = softSinus.pixelData[(30 * 120 + 60) * 4] ?? 0;
		assert.ok(centerSinus >= 15 && centerSinus <= 26, `Expected soft-sinus -750 HU pixel ~20, got ${centerSinus}`);

		// Explicit airCutoffHU=-500 MUST still zero -750 HU when caller requests it
		const cut = reconstructPanoramicView(vol, arch, {
			centerZMm: 0,
			heightMm: 30,
			widthPx: 120,
			heightPx: 60,
			focalTroughThicknessMm: 10,
			projectionMode: "average",
			autoExposure: false,
			windowWidth: 2900,
			windowLevel: 500,
			airCutoffHU: -500,
			opgExtendRetromolarMm: 0,
		});
		assert.equal(cut.pixelData[(30 * 120 + 60) * 4] ?? -1, 0);
	});

	it("2. Cross-section rasterFallback performs 5-sample tangent slab integration when slabThicknessMm > 0.5", () => {
		const vol = createEmptyCbctVolume(80, 80, 80, 0.5, -1000);
		vol.originMm = { x: -20, y: -20, z: -20 };
		// Place a dense bone sphere strictly +1.0 mm off the center plane along the tangent (+X)
		paintSphereHU(vol, 1.0, 0, 0, 0.7, 1600);
		const anchor = DEFAULT_MANDIBULAR_ARCH_ANCHORS[0];
		assert.ok(anchor, "Expected default mandibular anchor");
		const single = extractSingleCrossSectionSlice(
			vol,
			{ x: 0, y: 0, z: 0 },
			{ x: 0, y: 1 },
			1,
			0,
			anchor,
			{ widthMm: 16, heightMm: 16, pixelSpacingMm: 0.5, slabMode: "single", slabThicknessMm: 2.5, useGpu: false },
		);
		const avgSlab = extractSingleCrossSectionSlice(
			vol,
			{ x: 0, y: 0, z: 0 },
			{ x: 0, y: 1 },
			1,
			0,
			anchor,
			{ widthMm: 16, heightMm: 16, pixelSpacingMm: 0.5, slabMode: "average", slabThicknessMm: 2.5, useGpu: false },
		);
		const mipSlab = extractSingleCrossSectionSlice(
			vol,
			{ x: 0, y: 0, z: 0 },
			{ x: 0, y: 1 },
			1,
			0,
			anchor,
			{ widthMm: 16, heightMm: 16, pixelSpacingMm: 0.5, slabMode: "mip", slabThicknessMm: 2.5, useGpu: false },
		);
		const centerIdx = 16 * 32 + 16;
		const singleHu = single.rawHuData?.[centerIdx] ?? -1000;
		const avgHu = avgSlab.rawHuData?.[centerIdx] ?? -1000;
		const mipHu = mipSlab.rawHuData?.[centerIdx] ?? -1000;
		assert.ok(singleHu < -800, `Single slice should miss off-plane sphere at +1.0mm, got ${singleHu}`);
		assert.ok(avgHu > singleHu + 250, `5-sample average slab must integrate off-plane bone, got avg=${avgHu}, single=${singleHu}`);
		assert.ok(mipHu > 1000, `5-sample MIP slab must capture off-plane bone peak, got mip=${mipHu}`);
	});

	it("3. Builds browser-safe V3.1 fast_4 and deep_6 packs with clean stats, aligned sheets & AbortSignal support", async () => {
		const vol = buildDualArchPhantom();
		const fastPack = await buildCbctV3DiagnosticPack(vol, { preset: "fast_4" });
		assert.equal(fastPack.version, "v3.1");
		assert.equal(fastPack.preset, "fast_4");
		assert.equal(fastPack.sheets.length, 4);
		assert.deepEqual(
			fastPack.sheets.map((s) => s.id),
			["OPG_MULTIWINDOW_02MM", "OPG_BUCCAL_LINGUAL_SINUS", "AXIAL_ZSTACK_4X2", "CORONAL_STACK_2X2"],
		);
		assert.equal(fastPack.sheets[0]?.widthPx, fastPack.sheets[1]?.widthPx);
		assert.equal(fastPack.sheets[0]?.heightPx, fastPack.sheets[1]?.heightPx);

		const s1Stats = new Map(fastPack.sheets[0]?.panelStats.map((st) => [st.id, st]));
		const invStats = s1Stats.get("INVERT_NEG");
		const boneStats = s1Stats.get("HIGH_BONE");
		assert.ok(invStats && invStats.pctZero === 0 && invStats.pctClip255 === 0, `INVERT_NEG must stay smooth without #000/#255 tears: ${JSON.stringify(invStats)}`);
		assert.ok(boneStats && boneStats.pctZero < 5, `HIGH_BONE must keep air/sinuses readable: ${JSON.stringify(boneStats)}`);

		const s2Stats = new Map(fastPack.sheets[1]?.panelStats.map((st) => [st.id, st]));
		const sinusStats = s2Stats.get("SOFT_SINUS_14MM");
		assert.ok(sinusStats && sinusStats.pctZero < 5, `SOFT_SINUS_14MM must keep sinuses readable: ${JSON.stringify(sinusStats)}`);

		const deepPack = await buildCbctV3DiagnosticPack(vol, { preset: "deep_6" });
		assert.equal(deepPack.sheets.length, 6);
		assert.equal(deepPack.crossSectionStations.length, 16);
		assert.equal(deepPack.sheets[4]?.id, "ARCH_CROSS_SECTIONS_4X4");
		assert.equal(deepPack.sheets[5]?.id, "SCOUT_ARCH_MAP_CS_TICKS");
		for (const sheet of deepPack.sheets) {
			const bytes = Buffer.from(sheet.base64, "base64");
			assert.equal(bytes[0], 0x89, `Expected PNG signature in headless Node fallback for ${sheet.id}`);
			assert.equal(bytes[1], 0x50);
			assert.ok(sheet.approxBytes > 1024);
		}

		const abortCtrl = new AbortController();
		abortCtrl.abort();
		await assert.rejects(() => buildCbctV3DiagnosticPack(vol, { preset: "fast_4", signal: abortCtrl.signal }), /abort|отменено/i);
	});
});
