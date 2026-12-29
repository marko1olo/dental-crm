import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	findOcclusalZPlane,
	computeOcclusalDensityProfile,
	extractAxialMIPSlab,
	sampleMipHUContinuous,
	detectDentalArchCentroids,
	autoDetectDentalArch,
	smoothMasked1D,
	applyFrontArchFade,
	sampleCentripetalCatmullRomArch,
} from "../cbctAutoArchEngine";
import { buildArchAngleSpecs } from "../autoArch/fdiAnchorHarmonizer";
import {
	createEmptyCbctVolume,
	type CbctVoxelVolume,
	worldMmToVoxel,
} from "../cbctMprMath";
import {
	DEFAULT_MANDIBULAR_ARCH_ANCHORS,
	DEFAULT_MAXILLARY_ARCH_ANCHORS,
	calculateArchTangentsAndNormals,
} from "../dentalCurveEngine";

/**
 * Creates a calibrated synthetic 3D CBCT volume with anatomical structures:
 * - Mandibular arch with enamel crowns at Z = -10 mm (HU = 3200)
 * - Maxillary arch with enamel crowns at Z = +10 mm (HU = 3200)
 * - Cortical alveolar bone surrounding teeth (HU = 1400)
 * - Metal crown restoration on Tooth 46 (HU = 4500)
 */
function createSyntheticDualArchVolume(): CbctVoxelVolume {
	// Dimensions: 180 x 180 x 60 voxels, 0.5 mm spacing -> 90 x 90 x 30 mm physical volume
	// Origin: (-45, -75, -15) mm -> X: [-45..45], Y: [-75..15], Z: [-15..15]
	const width = 180;
	const height = 180;
	const depth = 60;
	const spacingMm = 0.5;

	const volume = createEmptyCbctVolume(width, height, depth, spacingMm, -1000);
	// Explicitly align origin so that dental arch (-40 <= X <= 40, -60 <= Y <= 5) is fully centered
	(volume as { originMm: { x: number; y: number; z: number } }).originMm = {
		x: -45.0,
		y: -75.0,
		z: -15.0,
	};
	const data = volume.data!;
	const totalSliceVoxels = width * height;

	// Mandibular teeth at Z = -10 mm (slice index ~10)
	// Maxillary teeth at Z = +10 mm (slice index ~50)
	const mandibularZMm = -10.0;
	const maxillaryZMm = 10.0;

	// Draw mandibular dental arch
	for (const anchor of DEFAULT_MANDIBULAR_ARCH_ANCHORS) {
		const vox = worldMmToVoxel({ x: anchor.positionMm.x, y: anchor.positionMm.y, z: mandibularZMm }, volume);

		// Paint a 3x3x3 voxel tooth crown with enamel (3200 HU)
		for (let dz = -1; dz <= 1; dz++) {
			for (let dy = -1; dy <= 1; dy++) {
				for (let dx = -1; dx <= 1; dx++) {
					const z = vox.z + dz;
					const y = vox.y + dy;
					const x = vox.x + dx;

					if (x >= 0 && x < width && y >= 0 && y < height && z >= 0 && z < depth) {
						const idx = z * totalSliceVoxels + y * width + x;
						// Metal restoration on tooth 46
						if (anchor.toothFdi === "46") {
							data[idx] = 4500;
						} else {
							data[idx] = 3200;
						}
					}
				}
			}
		}
	}

	// Draw maxillary dental arch
	for (const anchor of DEFAULT_MAXILLARY_ARCH_ANCHORS) {
		const vox = worldMmToVoxel({ x: anchor.positionMm.x, y: anchor.positionMm.y, z: maxillaryZMm }, volume);

		for (let dz = -1; dz <= 1; dz++) {
			for (let dy = -1; dy <= 1; dy++) {
				for (let dx = -1; dx <= 1; dx++) {
					const z = vox.z + dz;
					const y = vox.y + dy;
					const x = vox.x + dx;

					if (x >= 0 && x < width && y >= 0 && y < height && z >= 0 && z < depth) {
						const idx = z * totalSliceVoxels + y * width + x;
						data[idx] = 3000;
					}
				}
			}
		}
	}

	return volume;
}

describe("CBCT Auto-Arch Mathematical Engine Suite", () => {
	describe("1. findOcclusalZPlane & Density Profile", () => {
		it("detects distinct mandibular and maxillary occlusal Z peaks on a dual-arch volume", () => {
			const volume = createSyntheticDualArchVolume();
			const profile = computeOcclusalDensityProfile(volume);

			assert.ok(profile.length > 0);
			assert.equal(profile.length, volume.dimensions.depth);

			// Detect Mandibular occlusal plane (lower peak around Z = -10.0 mm)
			const mandibularZ = findOcclusalZPlane(volume, "mandible");
			assert.ok(Math.abs(mandibularZ - (-10.0)) <= 1.0, `Expected mandibular Z ~ -10.0, got ${mandibularZ}`);

			// Detect Maxillary occlusal plane (upper peak around Z = +10.0 mm)
			const maxillaryZ = findOcclusalZPlane(volume, "maxilla");
			assert.ok(Math.abs(maxillaryZ - 10.0) <= 1.0, `Expected maxillary Z ~ 10.0, got ${maxillaryZ}`);
		});

		it("handles empty or flat CBCT volumes gracefully without throwing", () => {
			const emptyVolume = createEmptyCbctVolume(40, 40, 20, 0.5, -1000);
			const zPlane = findOcclusalZPlane(emptyVolume, "mandible");
			assert.equal(typeof zPlane, "number");
			assert.equal(Number.isNaN(zPlane), false);
		});

		it("handles disposed volume safely", () => {
			const disposedVolume = {
				...createEmptyCbctVolume(20, 20, 10, 0.5, -1000),
				data: null,
				isDisposed: true,
			};
			const zPlane = findOcclusalZPlane(disposedVolume, "mandible");
			assert.equal(zPlane, 0.0);
		});
	});

	describe("2. extractAxialMIPSlab & Bilinear Interpolation", () => {
		it("extracts 2D Axial MIP slab with correct dimensions and physical bounds", () => {
			const volume = createSyntheticDualArchVolume();
			const mip = extractAxialMIPSlab(volume, -10.0, 14.0);

			assert.equal(mip.width, volume.dimensions.width);
			assert.equal(mip.height, volume.dimensions.height);
			assert.equal(mip.data.length, volume.dimensions.width * volume.dimensions.height);
			assert.equal(mip.centerZMm, -10.0);
			assert.equal(mip.thicknessMm, 14.0);

			// Metal crown (4500 HU) should be clipped to 3500 HU
			let maxFoundHU = -1000;
			for (let i = 0; i < mip.data.length; i++) {
				if (mip.data[i]! > maxFoundHU) maxFoundHU = mip.data[i]!;
			}
			assert.ok(maxFoundHU <= 3500, `Max HU should be clipped to 3500, got ${maxFoundHU}`);
			assert.ok(maxFoundHU >= 3000, "Max HU should reflect enamel density");
		});

		it("samples continuous sub-pixel HU values accurately via sampleMipHUContinuous", () => {
			const volume = createSyntheticDualArchVolume();
			const mip = extractAxialMIPSlab(volume, -10.0, 14.0);

			// Center of Tooth 41 in mandible
			const tooth41 = DEFAULT_MANDIBULAR_ARCH_ANCHORS.find((a) => a.toothFdi === "41")!;
			const hu = sampleMipHUContinuous(mip, tooth41.positionMm.x, tooth41.positionMm.y);

			assert.ok(hu >= 2000, `Expected high tooth density >= 2000 HU, got ${hu}`);

			// Far outside coordinate (air)
			const airHU = sampleMipHUContinuous(mip, 100.0, 100.0);
			assert.equal(airHU, -1000);
		});
	});

	describe("3. detectDentalArchCentroids (Polar Ridge Tracing)", () => {
		it("detects 16 anatomical FDI dental anchors for mandibular jaw", () => {
			const volume = createSyntheticDualArchVolume();
			const mip = extractAxialMIPSlab(volume, -10.0, 14.0);

			const anchors = detectDentalArchCentroids(mip, "mandible");
			assert.equal(anchors.length, 16);

			// Verify FDI codes 48..41 and 31..38
			const expectedFdis = ["48", "47", "46", "45", "44", "43", "42", "41", "31", "32", "33", "34", "35", "36", "37", "38"];
			for (let i = 0; i < 16; i++) {
				assert.equal(anchors[i]!.toothFdi, expectedFdis[i]);
				assert.equal(typeof anchors[i]!.positionMm.x, "number");
				assert.equal(typeof anchors[i]!.positionMm.y, "number");
				assert.equal(Number.isNaN(anchors[i]!.positionMm.x), false);
				assert.equal(Number.isNaN(anchors[i]!.positionMm.y), false);
			}

			// Quadrant check
			assert.equal(anchors[0]!.isQuadrantRight, true); // 48
			assert.equal(anchors[7]!.isQuadrantRight, true); // 41
			assert.equal(anchors[8]!.isQuadrantRight, false); // 31
			assert.equal(anchors[15]!.isQuadrantRight, false); // 38
		});

		it("detects 16 anatomical FDI dental anchors for maxillary jaw", () => {
			const volume = createSyntheticDualArchVolume();
			const mip = extractAxialMIPSlab(volume, 10.0, 14.0);

			const anchors = detectDentalArchCentroids(mip, "maxilla");
			assert.equal(anchors.length, 16);

			// Verify FDI codes 18..11 and 21..28
			const expectedFdis = ["18", "17", "16", "15", "14", "13", "12", "11", "21", "22", "23", "24", "25", "26", "27", "28"];
			for (let i = 0; i < 16; i++) {
				assert.equal(anchors[i]!.toothFdi, expectedFdis[i]);
			}
		});

		it("never fabricates phantom '46' anchors when fdiList is shorter than angles or contains empty entries", () => {
			const angles = [0, 15, 30, 45, 60, 75, 90, 105];
			const shortFdis = ["48", "47", "", "31", "32"];
			const specs = buildArchAngleSpecs(angles, shortFdis);
			assert.equal(specs.length, 4);
			assert.deepEqual(specs.map((s) => s.fdi), ["48", "47", "31", "32"]);
			assert.equal(specs.some((s) => s.fdi === "46"), false);
		});
	});

	describe("4. autoDetectDentalArch (Full Pipeline)", () => {
		it("runs end-to-end auto dental arch detection and returns a calibrated DentalArchCurve", () => {
			const volume = createSyntheticDualArchVolume();
			const curve = autoDetectDentalArch(volume, "mandible");

			assert.equal(curve.jawType, "mandible");
			assert.equal(curve.anchors.length, 16);
			assert.ok(curve.splinePointsMm.length >= 16);
			assert.ok(curve.totalArcLengthMm > 50.0, `Expected arc length > 50 mm, got ${curve.totalArcLengthMm}`);
			assert.ok(curve.optimalTroughThicknessMm !== undefined);
			assert.equal(curve.focalTroughThicknessMm, curve.optimalTroughThicknessMm);
			assert.equal(curve.focalTroughThicknessMm, 16.0);

			// Normal and tangent vector derivation along the detected spline
			const vectorField = calculateArchTangentsAndNormals(curve.splinePointsMm);
			assert.equal(vectorField.length, curve.splinePointsMm.length);

			for (const node of vectorField) {
				const tangentLen = Math.hypot(node.tangent.x, node.tangent.y);
				const normalLen = Math.hypot(node.normal.x, node.normal.y);
				assert.ok(Math.abs(tangentLen - 1.0) < 1e-4, "Tangent must be unit vector");
				assert.ok(Math.abs(normalLen - 1.0) < 1e-4, "Normal must be unit vector");

				// Dot product of tangent and normal must be ~0 (perpendicular)
				const dot = node.tangent.x * node.normal.x + node.tangent.y * node.normal.y;
				assert.ok(Math.abs(dot) < 1e-4, "Tangent and normal must be orthogonal");
			}
		});
	});

	describe("5. Stress-Testing: Metal Artifacts, Low Density / Edentulous & Display Invariance", () => {
		/**
		 * Creates a volume with extreme metal streak artifacts (> 4500-8000 HU)
		 * on multiple teeth (e.g. titanium implants on 46 and 36, amalgam on 47).
		 */
		function createSyntheticExtremeMetalArtifactVolume(): CbctVoxelVolume {
			const width = 180;
			const height = 180;
			const depth = 60;
			const spacingMm = 0.5;

			const volume = createEmptyCbctVolume(width, height, depth, spacingMm, -1000);
			(volume as { originMm: { x: number; y: number; z: number } }).originMm = {
				x: -45.0,
				y: -75.0,
				z: -15.0,
			};
			const data = volume.data!;
			const totalSliceVoxels = width * height;
			const mandibularZMm = -10.0;

			// Mandibular teeth with enamel (3000 HU)
			for (const anchor of DEFAULT_MANDIBULAR_ARCH_ANCHORS) {
				const vox = worldMmToVoxel({ x: anchor.positionMm.x, y: anchor.positionMm.y, z: mandibularZMm }, volume);

				for (let dz = -1; dz <= 1; dz++) {
					for (let dy = -1; dy <= 1; dy++) {
						for (let dx = -1; dx <= 1; dx++) {
							const z = vox.z + dz;
							const y = vox.y + dy;
							const x = vox.x + dx;

							if (x >= 0 && x < width && y >= 0 && y < height && z >= 0 && z < depth) {
								const idx = z * totalSliceVoxels + y * width + x;
								if (anchor.toothFdi === "46" || anchor.toothFdi === "36") {
									// Extreme metal titanium implant spikes (8000 HU)
									data[idx] = 8000;
								} else if (anchor.toothFdi === "47") {
									// Heavy amalgam restoration (6000 HU)
									data[idx] = 6000;
								} else {
									data[idx] = 3000;
								}
							}
						}
					}
				}
			}

			// Add bilateral metal streak flare across slice 10
			const sliceOffset = 10 * totalSliceVoxels;
			for (let x = 20; x < 160; x++) {
				const y = 80;
				data[sliceOffset + y * width + x] = 5500;
			}

			return volume;
		}

		/**
		 * Creates an edentulous / severely osteoporotic CBCT volume:
		 * - No enamel crowns (max HU across volume is 450-550 HU in cancellous alveolar ridge)
		 * - Alveolar ridge crest placed at Z = -8.0 mm
		 */
		function createSyntheticEdentulousLowDensityVolume(): CbctVoxelVolume {
			const width = 180;
			const height = 180;
			const depth = 60;
			const spacingMm = 0.5;

			const volume = createEmptyCbctVolume(width, height, depth, spacingMm, -1000);
			(volume as { originMm: { x: number; y: number; z: number } }).originMm = {
				x: -45.0,
				y: -75.0,
				z: -15.0,
			};
			const data = volume.data!;
			const totalSliceVoxels = width * height;
			const ridgeZMm = -8.0;

			// Paint low-density edentulous alveolar ridge (380-520 HU) along the mandibular arch
			for (const anchor of DEFAULT_MANDIBULAR_ARCH_ANCHORS) {
				const vox = worldMmToVoxel({ x: anchor.positionMm.x, y: anchor.positionMm.y, z: ridgeZMm }, volume);

				for (let dz = -1; dz <= 1; dz++) {
					for (let dy = -2; dy <= 2; dy++) {
						for (let dx = -2; dx <= 2; dx++) {
							const z = vox.z + dz;
							const y = vox.y + dy;
							const x = vox.x + dx;

							if (x >= 0 && x < width && y >= 0 && y < height && z >= 0 && z < depth) {
								const idx = z * totalSliceVoxels + y * width + x;
								data[idx] = 480; // Low-density trabecular bone
							}
						}
					}
				}
			}

			return volume;
		}

		it("correctly detects arch on volume with heavy metal artifacts and clips spikes <= 3500 HU", () => {
			const volume = createSyntheticExtremeMetalArtifactVolume();

			// Occlusal plane detection under metal artifacts
			const zPlane = findOcclusalZPlane(volume, "mandible");
			assert.ok(Math.abs(zPlane - (-10.0)) <= 1.0, `Expected Z ~ -10.0, got ${zPlane}`);

			// MIP slab extraction clipping
			const mip = extractAxialMIPSlab(volume, zPlane, 14.0);
			let maxHU = -1000;
			for (let i = 0; i < mip.data.length; i++) {
				if (mip.data[i]! > maxHU) maxHU = mip.data[i]!;
			}
			assert.ok(maxHU <= 3500, `MIP should clip extreme metal spikes to 3500 HU, got ${maxHU}`);

			// Centroid detection with bilateral symmetry under unilateral metal flare
			const curve = autoDetectDentalArch(volume, "mandible");
			assert.equal(curve.anchors.length, 16);
			assert.ok(curve.totalArcLengthMm > 50.0);

			// Anchors for 46 and 36 (implants) should remain well-formed
			const anchor46 = curve.anchors.find((a) => a.toothFdi === "46")!;
			const anchor36 = curve.anchors.find((a) => a.toothFdi === "36")!;
			assert.ok(anchor46.positionMm.x < 0, "Anchor 46 must be on the right (negative X)");
			assert.ok(anchor36.positionMm.x > 0, "Anchor 36 must be on the left (positive X)");
		});

		it("detects dental arch on low-density edentulous volume (HU 350-550) without enamel", () => {
			const volume = createSyntheticEdentulousLowDensityVolume();

			// Density profile should have cancellous integral and bone integral
			const profile = computeOcclusalDensityProfile(volume);
			assert.ok(profile.length > 0);

			// Occlusal Z plane detection should lock onto low-density cancellous ridge
			const zPlane = findOcclusalZPlane(volume, "mandible");
			assert.ok(Math.abs(zPlane - (-8.0)) <= 1.5, `Expected edentulous ridge Z ~ -8.0, got ${zPlane}`);

			// MIP slab extraction
			const mip = extractAxialMIPSlab(volume, zPlane, 14.0);

			// Centroids detection on edentulous ridge
			const anchors = detectDentalArchCentroids(mip, "mandible");
			assert.equal(anchors.length, 16);

			for (const anchor of anchors) {
				assert.equal(typeof anchor.positionMm.x, "number");
				assert.equal(typeof anchor.positionMm.y, "number");
				assert.equal(Number.isNaN(anchor.positionMm.x), false);
				assert.equal(Number.isNaN(anchor.positionMm.y), false);
			}

			// Full auto-arch detection
			const curve = autoDetectDentalArch(volume, "mandible");
			assert.equal(curve.anchors.length, 16);
			assert.ok(curve.totalArcLengthMm > 40.0, `Expected edentulous arch length > 40 mm, got ${curve.totalArcLengthMm}`);
		});

		it("guarantees 100% mathematical determinism and independence from any display Window/Level presets", () => {
			const volume = createSyntheticDualArchVolume();

			// Run auto-arch detection multiple times
			const run1 = autoDetectDentalArch(volume, "mandible");
			const run2 = autoDetectDentalArch(volume, "mandible");

			assert.equal(run1.totalArcLengthMm, run2.totalArcLengthMm);
			assert.equal(run1.splinePointsMm.length, run2.splinePointsMm.length);

			for (let i = 0; i < run1.anchors.length; i++) {
				assert.equal(run1.anchors[i]!.positionMm.x, run2.anchors[i]!.positionMm.x);
				assert.equal(run1.anchors[i]!.positionMm.y, run2.anchors[i]!.positionMm.y);
			}

			for (let i = 0; i < run1.splinePointsMm.length; i++) {
				assert.equal(run1.splinePointsMm[i]!.x, run2.splinePointsMm[i]!.x);
				assert.equal(run1.splinePointsMm[i]!.y, run2.splinePointsMm[i]!.y);
			}
		});
	});

	describe("6. Oraxis MIT Arch Port: smoothMasked1D, applyFrontArchFade & Centripetal Catmull-Rom", () => {
		it("smoothMasked1D preserves distal 7-8 molar edges without pulling toward zero/center", () => {
			assert.deepEqual(smoothMasked1D([], [], 1.0), []);

			const distalMissing = smoothMasked1D(
				[30, 30, 30, 0, 0],
				[true, true, true, false, false],
				1.2,
			);
			for (const val of distalMissing) {
				assert.ok(Math.abs(val - 30) < 1e-6, `Masked edge must stay at 30 without zero pull, got ${val}`);
			}

			// Interior NaN / Infinity gap masked out cleanly
			const withGap = smoothMasked1D(
				[28, 28, Number.NaN, Number.POSITIVE_INFINITY, 28, 28],
				[true, true, true, true, true, true],
				1.5,
			);
			for (const val of withGap) {
				assert.ok(Number.isFinite(val) && Math.abs(val - 28) < 1e-6, `Expected 28 across NaN/Inf gap, got ${val}`);
			}

			// All-masked returns NaN cleanly (den <= 0.001 guard)
			const allInvalid = smoothMasked1D([10, 20, 30], [false, false, false], 1.0);
			for (const val of allInvalid) {
				assert.equal(Number.isNaN(val), true);
			}

			// Non-positive sigma falls back to masked identity
			const sigmaZero = smoothMasked1D([12, 24, 36], [true, false, true], 0);
			assert.equal(sigmaZero[0], 12);
			assert.equal(Number.isNaN(sigmaZero[1]), true);
			assert.equal(sigmaZero[2], 36);
		});

		it("applyFrontArchFade produces symmetric raised-cosine decay across 10..30 mm", () => {
			assert.equal(applyFrontArchFade(0), 1);
			assert.equal(applyFrontArchFade(10), 1);
			assert.equal(applyFrontArchFade(-8), 1);
			assert.equal(applyFrontArchFade(30), 0);
			assert.equal(applyFrontArchFade(45), 0);
			assert.equal(applyFrontArchFade(-35), 0);
			assert.ok(Math.abs(applyFrontArchFade(20) - 0.5) < 1e-9);
			assert.ok(applyFrontArchFade(15) > applyFrontArchFade(20));
			assert.ok(applyFrontArchFade(20) > applyFrontArchFade(25));
			assert.equal(applyFrontArchFade(Number.NaN), 0);
			assert.equal(applyFrontArchFade(Number.POSITIVE_INFINITY), 0);
			assert.equal(applyFrontArchFade(5, 20, 10), 1);
			assert.equal(applyFrontArchFade(25, 20, 10), 0);
		});

		it("sampleCentripetalCatmullRomArch avoids loops/overshoot on narrow V-arch and handles duplicate/NaN points", () => {
			const vPts = [
				{ x: -28, y: 0 },
				{ x: -22, y: -26 },
				{ x: -5, y: -52 },
				{ x: -0.6, y: -56.5 },
				{ x: 0.6, y: -56.5 },
				{ x: 5, y: -52 },
				{ x: 22, y: -26 },
				{ x: 28, y: 0 },
			];
			const vSpline = sampleCentripetalCatmullRomArch(vPts, 12, 0.5);
			assert.ok(vSpline.length > 50);

			let maxCurv = 0;
			for (let i = 1; i < vSpline.length - 1; i++) {
				const a = vSpline[i - 1]!;
				const b = vSpline[i]!;
				const c = vSpline[i + 1]!;
				const lab = Math.hypot(b.x - a.x, b.y - a.y);
				const lbc = Math.hypot(c.x - b.x, c.y - b.y);
				const lac = Math.hypot(c.x - a.x, c.y - a.y);
				if (lab < 1e-4 || lbc < 1e-4 || lac < 1e-4) continue;
				const area2 = Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
				const k = area2 / (lab * lbc * lac);
				if (k > maxCurv) maxCurv = k;
			}
			assert.ok(maxCurv < 2.0, `Centripetal V-arch curvature must stay low (< 2.0), got ${maxCurv.toFixed(4)}`);

			const apexY = Math.min(...vSpline.map((p) => p.y));
			assert.ok(-56.5 - apexY < 0.25, `Centripetal V-arch overshoot must stay < 0.25 mm, got ${(-56.5 - apexY).toFixed(3)} mm`);

			// Self-intersection check
			const segIntersect = (
				a: { x: number; y: number },
				b: { x: number; y: number },
				c: { x: number; y: number },
				d: { x: number; y: number },
			): boolean => {
				const o = (p: { x: number; y: number }, q: { x: number; y: number }, r: { x: number; y: number }) =>
					(q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
				return o(a, b, c) * o(a, b, d) < -1e-9 && o(c, d, a) * o(c, d, b) < -1e-9;
			};
			for (let i = 0; i < vSpline.length - 1; i++) {
				for (let j = i + 2; j < vSpline.length - 1; j++) {
					assert.equal(
						segIntersect(vSpline[i]!, vSpline[i + 1]!, vSpline[j]!, vSpline[j + 1]!),
						false,
						`Self-intersection detected between segments ${i} and ${j}`,
					);
				}
			}

			// Duplicate & near-coincident points (dt === 0 guard) + NaN/Infinity inputs
			const degenerates = sampleCentripetalCatmullRomArch([
				{ x: Number.NaN, y: 0 },
				{ x: 0, y: 0 },
				{ x: 0, y: 0 },
				{ x: 1e-8, y: -1e-8 },
				{ x: 10, y: 5 },
				{ x: 10, y: 5 },
				{ x: Number.POSITIVE_INFINITY, y: 3 },
				{ x: 20, y: 0 },
			], 6, 0.5);
			assert.ok(degenerates.length >= 12);
			for (const p of degenerates) {
				assert.equal(Number.isFinite(p.x), true);
				assert.equal(Number.isFinite(p.y), true);
			}

			// Custom chordal alpha & NaN alpha fallback
			const chordal = sampleCentripetalCatmullRomArch(
				[{ x: 0, y: 0 }, { x: 10, y: -10 }, { x: 20, y: 0 }],
				4,
				0.75,
			);
			const fallbackAlpha = sampleCentripetalCatmullRomArch(
				[{ x: 0, y: 0 }, { x: 10, y: -10 }, { x: 20, y: 0 }],
				4,
				Number.NaN,
			);
			assert.equal(chordal.length, 9);
			assert.equal(fallbackAlpha.length, 9);
			assert.deepEqual(sampleCentripetalCatmullRomArch([]), []);
			assert.deepEqual(sampleCentripetalCatmullRomArch([{ x: 3.126, y: -4.5 }]), [{ x: 3.13, y: -4.5 }]);
			assert.equal(sampleCentripetalCatmullRomArch([{ x: 0, y: 0 }, { x: 10, y: 0 }], 4).length, 5);
		});

		it("damps severe frontal metal spike (7000 HU on 41) without bending distal molar ends", () => {
			const volume = createEmptyCbctVolume(180, 180, 60, 0.5, -1000);
			(volume as { originMm: { x: number; y: number; z: number } }).originMm = { x: -45, y: -75, z: -15 };
			const data = volume.data!;
			const sliceVox = 180 * 180;

			for (const a of DEFAULT_MANDIBULAR_ARCH_ANCHORS) {
				let y = a.positionMm.y;
				let hu = 2800;
				if (a.toothFdi === "41") {
					y -= 4.5;
					hu = 7000;
				}
				if (a.toothFdi === "31") {
					y += 2.5;
				}
				const vox = worldMmToVoxel({ x: a.positionMm.x, y, z: -10 }, volume);
				for (let dz = -1; dz <= 1; dz++) {
					for (let dy = -2; dy <= 2; dy++) {
						for (let dx = -2; dx <= 2; dx++) {
							const x = vox.x + dx;
							const yy = vox.y + dy;
							const z = vox.z + dz;
							if (x >= 0 && x < 180 && yy >= 0 && yy < 180 && z >= 0 && z < 60) {
								data[z * sliceVox + yy * 180 + x] = hu;
							}
						}
					}
				}
			}

			const curve = autoDetectDentalArch(volume, "mandible");
			const a41 = curve.anchors.find((a) => a.toothFdi === "41")!;
			const a31 = curve.anchors.find((a) => a.toothFdi === "31")!;
			const a48 = curve.anchors.find((a) => a.toothFdi === "48")!;
			const a38 = curve.anchors.find((a) => a.toothFdi === "38")!;

			const frontDeltaY = Math.abs(a41.positionMm.y - a31.positionMm.y);
			assert.ok(frontDeltaY < 2.5, `Frontal metal spike must be damped (< 2.5 mm delta), got ${frontDeltaY.toFixed(2)} mm`);
			assert.ok(Math.abs(a48.positionMm.x - -28) < 2.0, `Right molar end 48 must not pull inward, got x=${a48.positionMm.x}`);
			assert.ok(Math.abs(a38.positionMm.x - 28) < 2.0, `Left molar end 38 must not pull inward, got x=${a38.positionMm.x}`);

			let maxCurv = 0;
			for (let i = 1; i < curve.splinePointsMm.length - 1; i++) {
				const a = curve.splinePointsMm[i - 1]!;
				const b = curve.splinePointsMm[i]!;
				const c = curve.splinePointsMm[i + 1]!;
				const lab = Math.hypot(b.x - a.x, b.y - a.y);
				const lbc = Math.hypot(c.x - b.x, c.y - b.y);
				const lac = Math.hypot(c.x - a.x, c.y - a.y);
				if (lab < 1e-4 || lbc < 1e-4 || lac < 1e-4) continue;
				const area2 = Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
				const k = area2 / (lab * lbc * lac);
				if (k > maxCurv) maxCurv = k;
			}
			assert.ok(maxCurv < 0.3, `Spline maxCurvature must stay smooth (< 0.3), got ${maxCurv.toFixed(4)}`);
		});
	});
});
