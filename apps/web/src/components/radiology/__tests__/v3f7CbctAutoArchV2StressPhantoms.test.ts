import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	autoDetectDentalArch,
	extractAxialMIPSlab,
	findOcclusalZPlane,
} from "../cbctAutoArchEngine";
import {
	createEmptyCbctVolume,
	worldMmToVoxel,
	type CbctVoxelVolume,
} from "../cbctMprMath";
import {
	DEFAULT_MANDIBULAR_ARCH_ANCHORS,
	DEFAULT_MAXILLARY_ARCH_ANCHORS,
	projectPointOntoArchSpline,
	reconstructPanoramicView,
} from "../dentalCurveEngine";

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
	const data = volume.data!;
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

describe("V3-F7 CBCT Auto-Arch v2 — 5 Real-World Voxel Stress Phantoms", () => {
	it("Phantom 1: Edentulous Osteoporotic Dual-Arch — fixes Z-inversion (mandible < maxilla) & fits cortical ridge", () => {
		// Depth=60, 0.5mm spacing -> Z in [-15..+15]
		const volume = createEmptyCbctVolume(180, 180, 60, 0.5, -1000);
		(volume as { originMm: { x: number; y: number; z: number } }).originMm = { x: -45, y: -75, z: -15 };

		// Mandible osteoporotic ridge (max 480 HU, ZERO enamel) at Z = -9 mm
		for (const a of DEFAULT_MANDIBULAR_ARCH_ANCHORS) {
			paintSphereHU(volume, a.positionMm.x, a.positionMm.y, -9.0, 3.0, 480);
		}
		// Maxilla osteoporotic ridge at Z = +9 mm
		for (const a of DEFAULT_MAXILLARY_ARCH_ANCHORS) {
			paintSphereHU(volume, a.positionMm.x, a.positionMm.y, 9.0, 3.0, 460);
		}

		const mandZ = findOcclusalZPlane(volume, "mandible");
		const maxZ = findOcclusalZPlane(volume, "maxilla");
		assert.ok(mandZ < maxZ, `Mandible Z (${mandZ}) MUST be below Maxilla Z (${maxZ}) without Z inversion!`);
		assert.ok(Math.abs(mandZ - -9.0) <= 2.0, `Expected mandible Z ~ -9.0, got ${mandZ}`);
		assert.ok(Math.abs(maxZ - 9.0) <= 2.0, `Expected maxilla Z ~ +9.0, got ${maxZ}`);

		const arch = autoDetectDentalArch(volume, "mandible");
		assert.equal(arch.magneticControlPoints?.length, 5);
		// Verify anchors sit close to the real painted ridge
		let totalErrMm = 0;
		for (const a of DEFAULT_MANDIBULAR_ARCH_ANCHORS) {
			totalErrMm += projectPointOntoArchSpline(a.positionMm, arch.splinePointsMm).lateralOffsetMm;
		}
		const meanErrMm = totalErrMm / DEFAULT_MANDIBULAR_ARCH_ANCHORS.length;
		assert.ok(meanErrMm <= 3.5, `Edentulous arch mean deviation too high: ${meanErrMm.toFixed(2)} mm`);
	});

	it("Phantom 2: Extreme Metal Artifacts (>2800 HU + 8000 HU streak rays) — Pre-MIP suppression preserves arch", () => {
		const volume = createEmptyCbctVolume(180, 180, 60, 0.5, -1000);
		(volume as { originMm: { x: number; y: number; z: number } }).originMm = { x: -45, y: -75, z: -15 };

		for (const a of DEFAULT_MANDIBULAR_ARCH_ANCHORS) {
			const hu = a.toothFdi === "46" || a.toothFdi === "36" ? 7500 : 2200;
			paintSphereHU(volume, a.positionMm.x, a.positionMm.y, -8.0, 2.8, hu);
		}
		// Horizontal + diagonal severe star-burst metal streaks across soft tissue
		const data = volume.data!;
		const sliceVox = 180 * 180;
		const zIdx = worldMmToVoxel({ x: 0, y: 0, z: -8.0 }, volume).z;
		for (let x = 15; x < 165; x++) {
			data[zIdx * sliceVox + 92 * 180 + x] = 6500;
		}

		const suppressedMip = extractAxialMIPSlab(volume, -8.0, 8.0, "mip", { suppressMetalArtifacts: true });
		let maxAfterSuppress = -1000;
		for (let i = 0; i < suppressedMip.data.length; i++) {
			if ((suppressedMip.data[i] ?? -1000) > maxAfterSuppress) maxAfterSuppress = suppressedMip.data[i]!;
		}
		assert.ok(maxAfterSuppress <= 2800, `Metal-suppressed MIP must cap spikes <= 2800 HU, got ${maxAfterSuppress}`);

		const arch = autoDetectDentalArch(volume, "mandible");
		const incisor = arch.anchors.find((a) => a.toothFdi === "41")!;
		assert.ok(Math.abs(incisor.positionMm.y - -54.8) <= 5.0, `Metal flare must not pull incisors backward (got y=${incisor.positionMm.y})`);
	});

	it("Phantom 3: Severely Tilted Head (Pitch +13°, Roll -8°) — RANSAC plane alignment keeps arch on bone", () => {
		const volume = createEmptyCbctVolume(180, 180, 80, 0.5, -1000);
		(volume as { originMm: { x: number; y: number; z: number } }).originMm = { x: -45, y: -75, z: -20 };
		const pitchSlope = Math.tan((13 * Math.PI) / 180);
		const rollSlope = Math.tan((-8 * Math.PI) / 180);

		for (const a of DEFAULT_MANDIBULAR_ARCH_ANCHORS) {
			const tiltedZ = -2.0 + rollSlope * a.positionMm.x + pitchSlope * (a.positionMm.y + 25);
			paintSphereHU(volume, a.positionMm.x, a.positionMm.y, tiltedZ, 2.8, 1800);
		}

		const arch = autoDetectDentalArch(volume, "mandible");
		assert.ok(arch.occlusalPlaneTilt !== undefined);
		assert.ok(arch.occlusalPlaneTilt.isCorrected, "Tilted scan must flag occlusalPlaneTilt.isCorrected=true");
		assert.ok(Math.abs(arch.occlusalPlaneTilt.pitchDeg - 13) <= 4.0, `Expected pitch ~13°, got ${arch.occlusalPlaneTilt.pitchDeg}`);
		assert.ok(Math.abs(arch.occlusalPlaneTilt.rollDeg - -8) <= 4.0, `Expected roll ~-8°, got ${arch.occlusalPlaneTilt.rollDeg}`);
	});

	it("Phantom 4: Small Segmental FOV (5x5 cm, depth=80, Hemi-Jaw Left Only) — works with depth <= 100 & zero phantom symmetry", () => {
		// 100x100x80 voxels @ 0.5mm = 50x50x40 mm FOV focused strictly on Left quadrant (X: [0..50], Y: [-60..-10])
		const volume = createEmptyCbctVolume(100, 100, 80, 0.5, -1000);
		(volume as { originMm: { x: number; y: number; z: number } }).originMm = { x: 0, y: -60, z: -20 };

		const leftTeeth = DEFAULT_MANDIBULAR_ARCH_ANCHORS.filter((a) => !a.isQuadrantRight);
		for (const a of leftTeeth) {
			paintSphereHU(volume, a.positionMm.x, a.positionMm.y, -2.0, 2.8, 2400);
		}

		const arch = autoDetectDentalArch(volume, "mandible");
		assert.equal(arch.isSmallFov, true);
		assert.equal(arch.jawGeometryClass, "hemi_jaw_left");
		// Verify left side anchors (31..36) sit near actual painted left arch without being pulled toward empty right side
		let leftErr = 0;
		const checkLeft = leftTeeth.slice(0, 6);
		for (const a of checkLeft) {
			leftErr += projectPointOntoArchSpline(a.positionMm, arch.splinePointsMm).lateralOffsetMm;
		}
		assert.ok(leftErr / checkLeft.length <= 4.5, `Small FOV left hemi-jaw deviation too large: ${(leftErr / checkLeft.length).toFixed(2)} mm`);
	});

	it("Phantom 5: Pediatric Mixed Dentition (narrow 36mm arch + deciduous/unerupted buds)", () => {
		const volume = createEmptyCbctVolume(180, 180, 70, 0.5, -1000);
		(volume as { originMm: { x: number; y: number; z: number } }).originMm = { x: -45, y: -75, z: -17.5 };

		const scale = 0.65; // ~36mm inter-molar arch width
		const pediatricAnchors = DEFAULT_MANDIBULAR_ARCH_ANCHORS.map((a) => ({
			x: a.positionMm.x * scale,
			y: a.positionMm.y * scale - 10,
		}));
		for (const pt of pediatricAnchors) {
			paintSphereHU(volume, pt.x, pt.y, -4.0, 2.3, 2100);
			// Permanent tooth bud deeper below primary root
			paintSphereHU(volume, pt.x, pt.y, -10.5, 2.0, 2400);
		}

		const arch = autoDetectDentalArch(volume, "mandible");
		assert.equal(arch.isPediatricSuspected, true);
		assert.ok(arch.totalArcLengthMm >= 45 && arch.totalArcLengthMm <= 105, `Pediatric arch length unexpected: ${arch.totalArcLengthMm}`);

		let pedErr = 0;
		for (const pt of pediatricAnchors) {
			pedErr += projectPointOntoArchSpline(pt, arch.splinePointsMm).lateralOffsetMm;
		}
		assert.ok(pedErr / pediatricAnchors.length <= 4.0, `Pediatric arch error too high: ${(pedErr / pediatricAnchors.length).toFixed(2)} mm`);
	});

	it("Hemi-Jaw L/R PCA Invariant: classifies right (Q1/Q4) and left (Q2/Q3) despite inverted lateral cheek soft tissue", () => {
		const buildAsymmetricHemi = (side: "right" | "left") => {
			// FOV width = 56 mm, height = 74 mm -> soft tissue cheek mass sits on the LATERAL exterior side,
			// deliberately pulling softCentroidX laterally so (boneCentroidX - softCentroidX) points WRONG way!
			const volume = createEmptyCbctVolume(112, 148, 70, 0.5, -1000);
			(volume as { originMm: { x: number; y: number; z: number } }).originMm = { x: -28, y: -64, z: -17.5 };
			const teeth = DEFAULT_MANDIBULAR_ARCH_ANCHORS.filter((a) =>
				side === "right" ? a.isQuadrantRight : !a.isQuadrantRight,
			);
			const shiftX = side === "right" ? 18 : -18;
			for (const a of teeth) {
				paintSphereHU(volume, a.positionMm.x + shiftX, a.positionMm.y, -2.0, 2.8, 2200);
			}
			// Heavy cheek soft tissue on the lateral exterior border (X < 0 for right, X > 0 for left)
			const data = volume.data!;
			const sliceVox = 112 * 148;
			for (let z = 18; z <= 50; z++) {
				for (let y = 10; y < 138; y++) {
					const xStart = side === "right" ? 2 : 66;
					const xEnd = side === "right" ? 46 : 110;
					for (let x = xStart; x < xEnd; x++) {
						const idx = z * sliceVox + y * 112 + x;
						if ((data[idx] ?? -1000) < 0) data[idx] = 60;
					}
				}
			}
			return autoDetectDentalArch(volume, "mandible");
		};

		const rightArch = buildAsymmetricHemi("right");
		assert.equal(rightArch.jawGeometryClass, "hemi_jaw_right", `Expected hemi_jaw_right, got ${rightArch.jawGeometryClass}`);
		assert.equal(rightArch.anatomicalSpan, "hemi_right");

		const leftArch = buildAsymmetricHemi("left");
		assert.equal(leftArch.jawGeometryClass, "hemi_jaw_left", `Expected hemi_jaw_left, got ${leftArch.jawGeometryClass}`);
		assert.equal(leftArch.anatomicalSpan, "hemi_left");
	});

	it("Inter-jaw Hough Z-order guard: dual-arch gap 8.4 mm & 14.0 mm preserve mandible < maxilla without jumping", () => {
		for (const gapMm of [8.4, 14.0]) {
			const volume = createEmptyCbctVolume(160, 160, 110, 0.5, -1000);
			(volume as { originMm: { x: number; y: number; z: number } }).originMm = { x: -40, y: -70, z: -27.5 };
			const mandZ = -8.4;
			const maxZ = mandZ + gapMm;
			for (const a of DEFAULT_MANDIBULAR_ARCH_ANCHORS) {
				paintSphereHU(volume, a.positionMm.x, a.positionMm.y, mandZ, 2.5, 2200);
			}
			for (const a of DEFAULT_MAXILLARY_ARCH_ANCHORS) {
				paintSphereHU(volume, a.positionMm.x, a.positionMm.y, maxZ, 2.5, 2200);
			}
			const mandArch = autoDetectDentalArch(volume, "mandible");
			const maxArch = autoDetectDentalArch(volume, "maxilla");
			assert.ok(
				(mandArch.planeZMm ?? 0) + 2.0 < (maxArch.planeZMm ?? 0),
				`gap=${gapMm}: mandible plane (${mandArch.planeZMm}) must stay well below maxilla (${maxArch.planeZMm})`,
			);
			assert.ok(Math.abs((mandArch.planeZMm ?? 0) - mandZ) <= 3.5, `gap=${gapMm}: mand plane jumped to ${mandArch.planeZMm}`);
			assert.ok(Math.abs((maxArch.planeZMm ?? 0) - maxZ) <= 3.5, `gap=${gapMm}: max plane jumped to ${maxArch.planeZMm}`);
		}
	});

	it("Panoramic Z-clamp: explicit out-of-bounds centerZMm clamps inside volume Z to prevent bottom black vacuum band", () => {
		// Depth=90 @ 1.0mm -> Z in [-45..+45], heightMm=78 -> allowed centerZ in [-6..+6]
		const volume = createEmptyCbctVolume(120, 120, 90, 1.0, -1000);
		(volume as { originMm: { x: number; y: number; z: number } }).originMm = { x: -60, y: -80, z: -45 };
		for (const a of DEFAULT_MANDIBULAR_ARCH_ANCHORS) {
			paintSphereHU(volume, a.positionMm.x, a.positionMm.y, -24.0, 4.0, 1500);
		}
		// Fill soft tissue across the whole physical Z range so bottom row is non-zero once clamped!
		const data = volume.data!;
		const sliceVox = 120 * 120;
		for (let z = 0; z < 90; z++) {
			for (let y = 10; y < 110; y++) {
				for (let x = 20; x < 100; x++) {
					const idx = z * sliceVox + y * 120 + x;
					if ((data[idx] ?? -1000) < 0) data[idx] = 120;
				}
			}
		}
		const arch = autoDetectDentalArch(volume, "mandible");
		const pano = reconstructPanoramicView(volume, arch, {
			centerZMm: -24.0, // deliberately pushes -24 - 39 = -63mm (18mm below -45mm!)
			heightMm: 78.0,
			widthPx: 180,
			heightPx: 78,
			projectionMode: "film_opg",
			airCutoffHU: -1000,
			opgExtendRetromolarMm: 0,
		});
		assert.ok(pano.centerZMm >= -6.5 && pano.centerZMm <= 6.5, `Expected clamped centerZMm in [-6..6], got ${pano.centerZMm}`);
		// Verify bottom rows contain real soft tissue (NOT 23% black vacuum!)
		let bottomRowNonZero = 0;
		const lastRow = (pano.heightPx - 1) * pano.widthPx * 4;
		for (let x = 0; x < pano.widthPx; x++) {
			if ((pano.pixelData[lastRow + x * 4] ?? 0) > 0) bottomRowNonZero++;
		}
		assert.ok(bottomRowNonZero > pano.widthPx * 0.4, `Bottom row vacuum leak: only ${bottomRowNonZero}/${pano.widthPx} non-zero`);
	});
});
