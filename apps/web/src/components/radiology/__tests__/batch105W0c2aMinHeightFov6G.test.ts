import "../../../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createEmptyCbctVolume } from "../cbctVolumeLifecycleMath";
import {
	DEFAULT_MANDIBULAR_ARCH_ANCHORS,
	buildDentalArchCurve,
	calculateArchTangentsAndNormals,
} from "../cbctArchSplineMath";
import {
	reconstructPanoramicView,
	releasePanoramicScratchBuffers,
} from "../cbctPanoramicCpuEngine";
import { resolvePanoramicVerticalCoverage } from "../cbctPanoramicGeometry";
import { PanoramicWorkspace } from "../mpr/workspaces/PanoramicWorkspace";
import type { ViewportRenderers } from "../mpr/workspaces/workspaceTypes";

function makeTissueVolume(physZMm: number, spacingZMm = 0.25, fillHu = 520) {
	const w = 120;
	const h = 104;
	const depth = Math.max(2, Math.round(physZMm / spacingZMm));
	const spZ = physZMm / depth;
	const vol = createEmptyCbctVolume(w, h, depth, 1.0, fillHu);
	vol.originMm = { x: -60, y: -68, z: -physZMm * 0.5 };
	vol.spacingMm = { x: 1.0, y: 1.0, z: spZ };
	vol.physicalSizeMm = { x: w, y: h, z: physZMm };
	const data = vol.data;
	assert.ok(data);
	const arch = buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible", 6.5, 0);
	const vecs = calculateArchTangentsAndNormals(arch.splinePointsMm);
	for (let i = 0; i < vecs.length; i++) {
		const n = vecs[i];
		if (!n) continue;
		const vx = Math.round(n.point.x - vol.originMm.x);
		const vy = Math.round(n.point.y - vol.originMm.y);
		if (vx < 1 || vx >= w - 1 || vy < 1 || vy >= h - 1) continue;
		for (let z = 0; z < depth; z++) {
			const idx = z * w * h + vy * w + vx;
			data[idx] = z % 5 === 0 ? 1950 : 1250;
		}
	}
	return { vol, arch };
}

function rowMeanLuma(rgba: Uint8ClampedArray, width: number, row: number): number {
	let sum = 0;
	for (let c = 0; c < width; c++) {
		sum += rgba[(row * width + c) * 4] ?? 0;
	}
	return sum / Math.max(1, width);
}

function maxAbsDiff(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
	assert.equal(a.length, b.length, "RGBA buffer lengths must match");
	let maxD = 0;
	for (let i = 0; i < a.length; i++) {
		const d = Math.abs((a[i] ?? 0) - (b[i] ?? 0));
		if (d > maxD) maxD = d;
	}
	return maxD;
}

const STUB_RENDERERS: ViewportRenderers = {
	renderAxial: () => null,
	renderCoronal: () => null,
	renderSagittal: () => null,
	renderPanoramic: () => null,
	renderCrossSection: () => null,
	renderVolume3D: () => null,
};

function makePanoWsProps(
	overrides: Partial<React.ComponentProps<typeof PanoramicWorkspace>> = {},
): React.ComponentProps<typeof PanoramicWorkspace> {
	return {
		volume: null,
		renderers: STUB_RENDERERS,
		activeViewport: "panoramic",
		setActiveViewport: () => {},
		maximizedViewport: null,
		handleToggleMaximize: () => {},
		mobileActiveTab: "panoramic",
		...overrides,
	};
}

describe("Batch105 W0c-2a: adaptive minHeightMm on small/single-jaw FOVs and comma thickness label", () => {
	it("caps minHeightMm to rawPhysZ for F1 (39 mm), F2 (39 mm), and F6 (36 mm) with zero black padding rows", () => {
		for (const [label, physZ, shiftedPlaneZ, expectedH] of [
			["F1_maxilla_only", 39.0, -11.5, 156],
			["F2_mandible_only", 39.0, 13.0, 156],
			["F6_small_fov_q2", 36.0, -14.07, 144],
		] as const) {
			const { vol, arch } = makeTissueVolume(physZ, 0.25, 480);
			const shiftedArch = { ...arch, planeZMm: shiftedPlaneZ };
			const cov = resolvePanoramicVerticalCoverage(vol, { minHeightMm: 55.0 });
			assert.equal(cov.heightMm, physZ, `${label}: heightMm must not inflate to 55.0 mm`);
			assert.equal(cov.centerZMm, 0, `${label}: centerZMm must stay at volume midpoint`);
			assert.equal(cov.minZMm, -physZ * 0.5);
			assert.equal(cov.maxZMm, physZ * 0.5);

			// Exact WebGL2 clamped call parity
			const webglCov = resolvePanoramicVerticalCoverage(vol, {
				minHeightMm: 55.0,
				preferredCenterZMm: shiftedPlaneZ,
				clampCenterToVolume: true,
			});
			assert.equal(webglCov.heightMm, physZ, `${label}: WebGL2 clamped coverage must not inflate`);
			assert.equal(webglCov.centerZMm, 0, `${label}: WebGL2 clamped center must remain centered`);

			const pano = reconstructPanoramicView(vol, shiftedArch, {
				projectionMode: "film_opg",
				focalTroughThicknessMm: 6.5,
				pixelSpacingMm: 0.25,
				opgExtendRetromolarMm: 0,
			});
			assert.equal(pano.heightMm, physZ, `${label}: reconstructed heightMm must equal ${physZ}`);
			assert.equal(pano.heightPx, expectedH, `${label}: heightPx must equal ${expectedH} (not 220)`);
			assert.equal(pano.centerZMm, 0, `${label}: shifted planeZ=${shiftedPlaneZ} must clamp to volume centerZ=0`);
			assert.ok(
				rowMeanLuma(pano.pixelData, pano.widthPx, 0) > 10,
				`${label}: top row must carry real signal instead of empty black padding`,
			);
			assert.ok(
				rowMeanLuma(pano.pixelData, pano.widthPx, pano.heightPx - 1) > 10,
				`${label}: bottom row must carry real signal instead of empty black padding`,
			);

			// Explicit caller centerZMm override (e.g. shifted multi-layer stack) must stay respected
			const explicitStack = reconstructPanoramicView(vol, shiftedArch, {
				projectionMode: "film_opg",
				focalTroughThicknessMm: 6.5,
				pixelSpacingMm: 0.25,
				centerZMm: 4.0,
				opgExtendRetromolarMm: 0,
			});
			assert.equal(explicitStack.centerZMm, 4.0, `${label}: explicit centerZMm must not be overridden`);
		}
		releasePanoramicScratchBuffers();
	});

	it("applies adaptive height identically across film_opg, slice, average, and mip on 36 mm FOV", () => {
		const { vol, arch } = makeTissueVolume(36.0, 0.25, 500);
		for (const mode of ["film_opg", "slice", "average", "mip"] as const) {
			const pano = reconstructPanoramicView(vol, arch, {
				projectionMode: mode,
				focalTroughThicknessMm: 6.5,
				pixelSpacingMm: 0.25,
				opgExtendRetromolarMm: 0,
			});
			assert.equal(pano.heightMm, 36.0, `${mode}: heightMm must equal 36.0`);
			assert.equal(pano.heightPx, 144, `${mode}: heightPx must equal 144`);
		}
		releasePanoramicScratchBuffers();
	});

	it("handles degenerate rawPhysZ (<= 0, NaN, Infinity), maxHeightMm < minHeightMm, and explicit heightMm safely", () => {
		const base = createEmptyCbctVolume(16, 16, 0, 0.25, -1000);
		base.originMm = { x: 0, y: 0, z: -12 };
		base.physicalSizeMm = { x: 4, y: 4, z: 0 };
		const zeroCov = resolvePanoramicVerticalCoverage(base, { minHeightMm: 55.0 });
		assert.equal(zeroCov.heightMm, 74.0);
		assert.equal(zeroCov.physicalHeightMm, 0);
		assert.equal(Number.isFinite(zeroCov.centerZMm), true);

		const negCov = resolvePanoramicVerticalCoverage(
			{ ...base, physicalSizeMm: { x: 4, y: 4, z: -20 } },
			{ minHeightMm: 55.0 },
		);
		assert.equal(negCov.heightMm, 74.0);

		const nanCov = resolvePanoramicVerticalCoverage(
			{ ...base, physicalSizeMm: { x: 4, y: 4, z: Number.NaN } },
			{ minHeightMm: 55.0 },
		);
		assert.equal(nanCov.heightMm, 74.0);

		const infDepthCov = resolvePanoramicVerticalCoverage(
			{
				...base,
				dimensions: { width: 16, height: 16, depth: 1e308 },
				spacingMm: { x: 0.25, y: 0.25, z: 10 },
				physicalSizeMm: { x: 4, y: 4, z: Number.NaN },
			},
			{ minHeightMm: 55.0 },
		);
		assert.equal(infDepthCov.heightMm, 74.0);
		assert.equal(infDepthCov.physicalHeightMm, 0);

		// Fallback from depth * spacingMm.z when physicalSizeMm.z is NaN
		const derivedCov = resolvePanoramicVerticalCoverage(
			{
				...base,
				dimensions: { width: 16, height: 16, depth: 160 },
				spacingMm: { x: 0.25, y: 0.25, z: 0.25 },
				physicalSizeMm: { x: 4, y: 4, z: Number.NaN },
			},
			{ minHeightMm: 55.0 },
		);
		assert.equal(derivedCov.heightMm, 40.0);
		assert.equal(derivedCov.physicalHeightMm, 40.0);

		// Explicit maxHeightMm < minHeightMm must respect maxHeightMm ceiling
		const cappedMax = resolvePanoramicVerticalCoverage(
			{
				...base,
				dimensions: { width: 16, height: 16, depth: 320 },
				spacingMm: { x: 0.25, y: 0.25, z: 0.25 },
				physicalSizeMm: { x: 4, y: 4, z: 80 },
			},
			{ minHeightMm: 55.0, maxHeightMm: 40.0 },
		);
		assert.equal(cappedMax.heightMm, 40.0);

		// Exact boundary physZ === 55.0 and explicit heightMm override
		const exact55 = resolvePanoramicVerticalCoverage(
			{
				...base,
				dimensions: { width: 16, height: 16, depth: 220 },
				spacingMm: { x: 0.25, y: 0.25, z: 0.25 },
				physicalSizeMm: { x: 4, y: 4, z: 55 },
			},
			{ minHeightMm: 55.0 },
		);
		assert.equal(exact55.heightMm, 55.0);

		const explicitH = resolvePanoramicVerticalCoverage(
			{
				...base,
				dimensions: { width: 16, height: 16, depth: 144 },
				spacingMm: { x: 0.25, y: 0.25, z: 0.25 },
				physicalSizeMm: { x: 4, y: 4, z: 36 },
			},
			{ minHeightMm: 55.0, heightMm: 50.0 },
		);
		assert.equal(explicitH.heightMm, 50.0);
	});

	it("preserves full-size dual-arch scans bit-identically (maxAbsDiff === 0 on 71..96 mm)", () => {
		for (const [label, physZ, expectedHeightMm] of [
			["C03_71mm", 71.0, 71.0],
			["C08_78mm", 78.0, 78.0],
			["C01_89.9mm", 89.9, 89.9],
			["C11_92.2mm", 92.2, 92.2],
			["LARGE_140mm", 140.0, 96.0],
		] as const) {
			const { vol, arch } = makeTissueVolume(physZ, 1.0, 420);
			const cov = resolvePanoramicVerticalCoverage(vol, { minHeightMm: 55.0 });
			assert.equal(cov.heightMm, expectedHeightMm, `${label}: full-scan coverage changed`);

			if (physZ === 78.0 || physZ === 92.2) {
				const adaptiveRes = reconstructPanoramicView(vol, arch, {
					projectionMode: "film_opg",
					focalTroughThicknessMm: 6.5,
					pixelSpacingMm: 0.5,
					opgExtendRetromolarMm: 0,
				});
				const legacyExplicitRes = reconstructPanoramicView(vol, arch, {
					projectionMode: "film_opg",
					focalTroughThicknessMm: 6.5,
					heightMm: expectedHeightMm,
					pixelSpacingMm: 0.5,
					opgExtendRetromolarMm: 0,
				});
				assert.equal(adaptiveRes.widthPx, legacyExplicitRes.widthPx, `${label}: widthPx mismatch`);
				assert.equal(adaptiveRes.heightPx, legacyExplicitRes.heightPx, `${label}: heightPx mismatch`);
				assert.equal(
					maxAbsDiff(adaptiveRes.pixelData, legacyExplicitRes.pixelData),
					0,
					`${label}: full-scan pixels must stay bit-identical`,
				);
			}
		}
		releasePanoramicScratchBuffers();
	});

	it("formats PanoramicWorkspace quiet chip thickness with Russian decimal comma", () => {
		for (const [value, expected, forbidden] of [
			[undefined, "6,5 мм", "6.5 мм"],
			[6.5, "6,5 мм", "6.5 мм"],
			[8.5, "8,5 мм", "8.5 мм"],
			[12.0, "12,0 мм", "12.0 мм"],
		] as const) {
			const html = renderToStaticMarkup(
				React.createElement(PanoramicWorkspace, makePanoWsProps({ panoThicknessMm: value })),
			);
			assert.ok(html.includes(expected), `Expected Russian decimal "${expected}" in PanoramicWorkspace`);
			assert.equal(html.includes(forbidden), false, `Forbidden dot decimal "${forbidden}" leaked`);
		}

		const withPresetHtml = renderToStaticMarkup(
			React.createElement(
				PanoramicWorkspace,
				makePanoWsProps({
					panoThicknessMm: 6.5,
					panoTroughPreset: "6.5mm",
					onSelectPanoTroughPreset: () => {},
				}),
			),
		);
		const chipStart = withPresetHtml.indexOf('data-testid="cbct-pano-quiet-hud-chip"');
		assert.ok(chipStart >= 0);
		const chipSlice = withPresetHtml.slice(chipStart, chipStart + 350);
		assert.equal(chipSlice.includes("6,5 мм"), false, "Quiet chip must hide duplicate thickness when select is shown");
	});
});
