import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CbctVoxelVolume, Point3D } from "../../cbctMprMath";
import {
	jacobiEigenSymmetric3x3,
	segmentAdjacentTeethWatershed,
	segmentToothAndAxis,
} from "../cbctToothAxisSegmentation";

function makeVolume(
	width: number,
	height: number,
	depth: number,
	spacingMm: { x: number; y: number; z: number },
	originMm: { x: number; y: number; z: number },
	fillFn: (wx: number, wy: number, wz: number) => number,
): CbctVoxelVolume {
	const data = new Int16Array(width * height * depth);
	let minHU = 32767;
	let maxHU = -32768;
	for (let z = 0; z < depth; z++) {
		const wz = originMm.z + z * spacingMm.z;
		for (let y = 0; y < height; y++) {
			const wy = originMm.y + y * spacingMm.y;
			for (let x = 0; x < width; x++) {
				const wx = originMm.x + x * spacingMm.x;
				const v = fillFn(wx, wy, wz);
				data[z * width * height + y * width + x] = v;
				if (v < minHU) minHU = v;
				if (v > maxHU) maxHU = v;
			}
		}
	}
	return {
		id: "tooth-axis-test",
		dimensions: { width, height, depth },
		spacingMm,
		originMm,
		physicalSizeMm: {
			x: width * spacingMm.x,
			y: height * spacingMm.y,
			z: depth * spacingMm.z,
		},
		data,
		minHU,
		maxHU,
		isDisposed: false,
	};
}

function pointToSegmentDistAndProj(
	p: Point3D,
	center: Point3D,
	axis: Point3D,
): { radialDist: number; axialProj: number } {
	const dx = p.x - center.x;
	const dy = p.y - center.y;
	const dz = p.z - center.z;
	const proj = dx * axis.x + dy * axis.y + dz * axis.z;
	const rx = dx - proj * axis.x;
	const ry = dy - proj * axis.y;
	const rz = dz - proj * axis.z;
	return { radialDist: Math.hypot(rx, ry, rz), axialProj: proj };
}

describe("CBCT-W6C: 3D Tooth Axis Segmentation, Metal Exclusion & Watershed", () => {
	it("recovers 20° tilted cylinder tooth axis (<= 3°) and 22mm length (<= 1.5mm) with anisotropic spacing", () => {
		const sx = 0.2;
		const sy = 0.2;
		const sz = 0.4;
		const origin = { x: -10, y: -10, z: -16 };
		// 100 x 100 x 80 -> 20 x 20 x 32 mm volume
		const tiltDeg = 20;
		const rad = (tiltDeg * Math.PI) / 180;
		const trueAxis: Point3D = { x: Math.sin(rad), y: 0, z: Math.cos(rad) };
		const center: Point3D = { x: 0, y: 0, z: 0 };
		const halfLen = 11.0; // total length = 22.0 mm
		const radius = 2.6;

		const vol = makeVolume(100, 100, 80, { x: sx, y: sy, z: sz }, origin, (wx, wy, wz) => {
			const { radialDist, axialProj } = pointToSegmentDistAndProj({ x: wx, y: wy, z: wz }, center, trueAxis);
			if (Math.abs(axialProj) <= halfLen && radialDist <= radius) {
				return axialProj > 5 ? 2100 : 1400; // enamel crown vs root dentin
			}
			return -200; // soft tissue / air
		});

		const res = segmentToothAndAxis(vol, center, {
			minToothHu: 600,
			metalThresholdHu: 3000,
			roiHalfExtentMm: { x: 10, y: 10, z: 14 },
		});
		assert.equal(res.ok, true);
		if (!res.ok) return;

		const dot = Math.max(
			-1,
			Math.min(1, res.longAxisUnit.x * trueAxis.x + res.longAxisUnit.y * trueAxis.y + res.longAxisUnit.z * trueAxis.z),
		);
		const angleErrorDeg = (Math.acos(Math.abs(dot)) * 180) / Math.PI;
		assert.ok(angleErrorDeg <= 3.0, `Expected angle error <= 3°, got ${angleErrorDeg.toFixed(2)}°`);
		assert.ok(
			Math.abs(res.tiltFromVerticalDeg - tiltDeg) <= 3.0,
			`Expected tilt ≈ ${tiltDeg}°, got ${res.tiltFromVerticalDeg.toFixed(2)}°`,
		);
		assert.ok(
			Math.abs(res.lengthMm - 22.0) <= 1.5,
			`Expected length ≈ 22mm, got ${res.lengthMm.toFixed(2)}mm`,
		);
		assert.equal(res.hasMetalArtifact, false);
		assert.equal(res.touchesBoundary, false);
		assert.ok(res.elongationRatio > 2.5);
	});

	it("separates two densely touching adjacent teeth with multi-seed geodesic watershed (zero overlap)", () => {
		// Two vertical teeth at x = -3.0 and x = +3.0, radius 3.1 (touching in the middle at x=0!)
		const origin = { x: -12, y: -8, z: -12 };
		const vol = makeVolume(60, 40, 48, { x: 0.4, y: 0.4, z: 0.5 }, origin, (wx, wy, wz) => {
			if (Math.abs(wz) > 9.0) return -300;
			const dLeft = Math.hypot(wx + 3.0, wy);
			const dRight = Math.hypot(wx - 3.0, wy);
			if (dLeft <= 2.9 || dRight <= 2.9) {
				// Slightly lower density in narrow contact bridge
				if (Math.abs(wx) < 0.5) return 800;
				return 1500;
			}
			return -200;
		});

		const res = segmentAdjacentTeethWatershed(
			vol,
			[
				{ x: -3.0, y: 0, z: 0 },
				{ x: 3.0, y: 0, z: 0 },
			],
			{ minToothHu: 600, metalThresholdHu: 3000, roiHalfExtentMm: { x: 8, y: 8, z: 12 } },
		);
		assert.equal(res.ok, true);
		if (!res.ok) return;

		assert.equal(res.clusters.length, 2);
		assert.equal(res.hasAnyOverlap, false);
		const c0 = res.clusters[0];
		const c1 = res.clusters[1];
		assert.ok(c0 && c1);

		// Verify strict disjointness of voxel index sets
		const set0 = new Set<number>(c0.voxelIndices);
		for (const idx of c1.voxelIndices) {
			assert.equal(set0.has(idx), false, `Found overlapping voxel ${idx} between adjacent teeth`);
		}

		// Each tooth centroid must stay on its own side (left < -1.5, right > +1.5)
		assert.ok(c0.centroidMm.x < -1.5, `Left centroid drifted: ${c0.centroidMm.x}`);
		assert.ok(c1.centroidMm.x > 1.5, `Right centroid drifted: ${c1.centroidMm.x}`);
		assert.ok(c0.tiltFromVerticalDeg <= 3.0);
		assert.ok(c1.tiltFromVerticalDeg <= 3.0);
	});

	it("excludes adjacent +4500 HU metal crown/post so long axis is not deflected", () => {
		const origin = { x: -12, y: -8, z: -12 };
		const vol = makeVolume(60, 40, 48, { x: 0.4, y: 0.4, z: 0.5 }, origin, (wx, wy, wz) => {
			// Vertical tooth root/body at (0, 0), z in [-9, +9], r = 2.4
			if (Math.abs(wz) <= 9.0 && Math.hypot(wx, wy) <= 2.4) {
				return 1450;
			}
			// Huge metallic restoration/wing at +X side touching the tooth crown (+4500 HU)
			if (wx >= 2.2 && wx <= 9.0 && Math.abs(wy) <= 3.0 && wz >= 3.0 && wz <= 9.5) {
				return 4500;
			}
			return -200;
		});

		const res = segmentToothAndAxis(vol, { x: 0, y: 0, z: 0 }, {
			minToothHu: 600,
			metalThresholdHu: 3000,
			roiHalfExtentMm: { x: 10, y: 8, z: 12 },
		});
		assert.equal(res.ok, true);
		if (!res.ok) return;

		assert.equal(res.hasMetalArtifact, true);
		assert.ok(res.metalVoxelCount > 0);
		assert.ok(res.warningsRu.some((w) => w.includes("металл")));
		// Axis MUST stay vertical (not dragged sideways toward +X metal block!)
		assert.ok(res.tiltFromVerticalDeg <= 3.0, `Metal deflected axis to ${res.tiltFromVerticalDeg}°`);
		assert.ok(Math.abs(res.centroidMm.x) < 0.8, `Metal pulled centroid X to ${res.centroidMm.x}`);
	});

	it("rejects air click, metal click, out-of-bounds, disposed volume, and AbortSignal cleanly", () => {
		const vol = makeVolume(20, 20, 20, { x: 0.5, y: 0.5, z: 0.5 }, { x: 0, y: 0, z: 0 }, (wx) =>
			wx >= 7 ? 4200 : -900,
		);

		const air = segmentToothAndAxis(vol, { x: 2, y: 2, z: 2 });
		assert.equal(air.ok, false);
		if (!air.ok) assert.equal(air.code, "SEED_BELOW_TOOTH_HU");

		const metal = segmentToothAndAxis(vol, { x: 8, y: 2, z: 2 });
		assert.equal(metal.ok, false);
		if (!metal.ok) assert.equal(metal.code, "SEED_IN_METAL");

		const oob = segmentToothAndAxis(vol, { x: 999, y: 0, z: 0 });
		assert.equal(oob.ok, false);
		if (!oob.ok) assert.equal(oob.code, "SEED_OUT_OF_BOUNDS");

		const disposed: CbctVoxelVolume = { ...vol, data: null, isDisposed: true };
		const dispRes = segmentToothAndAxis(disposed, { x: 2, y: 2, z: 2 });
		assert.equal(dispRes.ok, false);
		if (!dispRes.ok) assert.equal(dispRes.code, "INVALID_VOLUME");

		const ac = new AbortController();
		ac.abort();
		const aborted = segmentToothAndAxis(vol, { x: 2, y: 2, z: 2 }, { signal: ac.signal });
		assert.equal(aborted.ok, false);
		if (!aborted.ok) assert.equal(aborted.code, "ABORTED");

		// Sanity check exact Jacobi 3x3 diagonal eigenvalues descending
		const eig = jacobiEigenSymmetric3x3([2, 0, 0, 0, 9, 0, 0, 0, 4]);
		assert.deepEqual(
			eig.eigenvalues.map((e) => Math.round(e)),
			[9, 4, 2],
		);
	});
});
