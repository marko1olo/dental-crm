import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	autoDetectDentalArch,
	extractAxialMIPSlab,
	findOcclusalZPlane,
} from "../cbctAutoArchEngine";
import { detectAnteriorSignY } from "../autoArch/archOrientationDetector";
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

	it("Panoramic Z-clamp: auto mode clamps shifted arch inside volume Z while explicit centerZMm respects clinician override (8e)", () => {
		// Depth=90 @ 1.0mm -> Z in [-45..+45], heightMm=78 -> auto allowed centerZ in [-6..+6]
		const volume = createEmptyCbctVolume(120, 120, 90, 1.0, -1000);
		(volume as { originMm: { x: number; y: number; z: number } }).originMm = { x: -60, y: -80, z: -45 };
		for (const a of DEFAULT_MANDIBULAR_ARCH_ANCHORS) {
			paintSphereHU(volume, a.positionMm.x, a.positionMm.y, -24.0, 4.0, 1500);
		}
		// Fill soft tissue across the whole physical Z range so bottom row is non-zero once auto-clamped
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
		// 1. Auto mode (centerZMm omitted): clamps shifted arch (-24 mm) inside [-6..+6] (parity with WebGL2)
		const autoPano = reconstructPanoramicView(volume, arch, {
			heightMm: 78.0,
			widthPx: 180,
			heightPx: 78,
			projectionMode: "film_opg",
			airCutoffHU: -1000,
			opgExtendRetromolarMm: 0,
		});
		assert.ok(
			autoPano.centerZMm >= -6.5 && autoPano.centerZMm <= 6.5,
			`Expected auto-clamped centerZMm in [-6..6], got ${autoPano.centerZMm}`,
		);
		let autoBottomNonZero = 0;
		const autoLastRow = (autoPano.heightPx - 1) * autoPano.widthPx * 4;
		for (let x = 0; x < autoPano.widthPx; x++) {
			if ((autoPano.pixelData[autoLastRow + x * 4] ?? 0) > 0) autoBottomNonZero++;
		}
		assert.ok(
			autoBottomNonZero > autoPano.widthPx * 0.4,
			`Auto-clamped bottom row vacuum leak: only ${autoBottomNonZero}/${autoPano.widthPx} non-zero`,
		);

		// 2. Explicit clinician override (centerZMm: -24.0): honored without silent override (parity with cbctPanoramicWebGlEngine.ts:252 & Mandate 8e)
		const explicitPano = reconstructPanoramicView(volume, arch, {
			centerZMm: -24.0, // deliberately pushes -24 - 39 = -63mm (18mm below -45mm)
			heightMm: 78.0,
			widthPx: 180,
			heightPx: 78,
			projectionMode: "film_opg",
			airCutoffHU: -1000,
			opgExtendRetromolarMm: 0,
		});
		assert.equal(
			explicitPano.centerZMm,
			-24.0,
			`Explicit clinician centerZMm must be respected, got ${explicitPano.centerZMm}`,
		);
		let explicitBottomNonZero = 0;
		const explicitLastRow = (explicitPano.heightPx - 1) * explicitPano.widthPx * 4;
		for (let x = 0; x < explicitPano.widthPx; x++) {
			if ((explicitPano.pixelData[explicitLastRow + x * 4] ?? 0) > 0) explicitBottomNonZero++;
		}
		assert.equal(
			explicitBottomNonZero,
			0,
			`Out-of-bounds bottom row below -45mm must stay pure black vacuum, got ${explicitBottomNonZero} lit px`,
		);
	});

	it("Rejects thick inferior chin cortical plate in favor of opposing crowns around intraoral air gap (affine-scaled CBCT)", () => {
		// Depth=120 @ 0.75mm -> Z in [-45..+45], mimics wide-gain scanner (raw = (hu + 700) / 0.30)
		const W = 96;
		const H = 96;
		const D = 120;
		const volume = createEmptyCbctVolume(W, H, D, 0.75, -1000);
		(volume as { originMm: { x: number; y: number; z: number } }).originMm = { x: -36, y: -60, z: -45 };
		const data = volume.data!;
		const sliceVox = W * H;

		// Fill solid soft-tissue head cylinder (+40 HU) across Z = [-40..+36]
		for (let z = 0; z < D; z++) {
			const zMm = -45 + z * 0.75;
			if (zMm < -40 || zMm > 36) continue;
			for (let y = 8; y < H - 8; y++) {
				for (let x = 10; x < W - 10; x++) {
					if (Math.hypot(x - W * 0.5, y - H * 0.5) <= 36) {
						data[z * sliceVox + y * W + x] = 40;
					}
				}
			}
		}

		// Paint thick dense inferior mandibular chin cortex plate (+2200 HU) at Z = [-34..-28] embedded in SOLID tissue (0% oral air!)
		for (const a of DEFAULT_MANDIBULAR_ARCH_ANCHORS) {
			paintSphereHU(volume, a.positionMm.x * 0.85, a.positionMm.y * 0.75 - 4, -31.0, 4.2, 2250);
		}

		// Carve realistic intraoral air cavity (-900 HU) between Z = [-10..+10] inside the arch
		for (let z = 0; z < D; z++) {
			const zMm = -45 + z * 0.75;
			if (zMm < -10 || zMm > 10) continue;
			for (let y = 20; y < H - 30; y++) {
				for (let x = 22; x < W - 22; x++) {
					data[z * sliceVox + y * W + x] = -900;
				}
			}
		}

		// Paint opposing mandibular crowns (-4.5 mm) & maxillary crowns (+2.0 mm) separated by an occlusal gap (-1.25 mm)
		for (const a of DEFAULT_MANDIBULAR_ARCH_ANCHORS) {
			paintSphereHU(volume, a.positionMm.x * 0.85, a.positionMm.y * 0.75 - 4, -4.5, 2.4, 2400);
		}
		for (const a of DEFAULT_MAXILLARY_ARCH_ANCHORS) {
			paintSphereHU(volume, a.positionMm.x * 0.85, a.positionMm.y * 0.75 - 4, 2.5, 2.4, 2500);
		}

		// Encode through stretched affine scale (gain ~0.30, offset ~-700 -> raw = (hu + 700) / 0.30)
		for (let i = 0; i < data.length; i++) {
			const hu = data[i] ?? -1000;
			const raw = hu <= -950 ? -1024 : Math.min(20000, Math.round((hu + 700) / 0.30));
			data[i] = raw;
		}
		volume.minHU = -1024;
		volume.maxHU = 15000;

		const mandZ = findOcclusalZPlane(volume, "mandible");
		const maxZ = findOcclusalZPlane(volume, "maxilla");
		assert.ok(mandZ > -14 && mandZ < 0, `Mandible Z must NOT lock onto chin cortex (-31 mm), got ${mandZ}`);
		assert.ok(maxZ > mandZ && maxZ < 10, `Maxilla Z must sit above mandible crowns, got mand=${mandZ}, max=${maxZ}`);
	});

	it("Single-jaw Z classification detects maxilla_only (bone+sinus above crowns) vs mandible_only (body below crowns)", () => {
		const buildSingleJaw = (kind: "maxilla" | "mandible") => {
			const v = createEmptyCbctVolume(96, 96, 40, 1.0, -1000);
			(v as { originMm: { x: number; y: number; z: number } }).originMm = { x: -48, y: -68, z: -20 };
			const data = v.data!;
			const sliceVox = 96 * 96;
			// Soft tissue head
			for (let z = 0; z < 40; z++) {
				for (let y = 10; y < 86; y++) {
					for (let x = 12; x < 84; x++) {
						if (Math.hypot(x - 48, y - 48) <= 34) data[z * sliceVox + y * 96 + x] = 40;
					}
				}
			}
			if (kind === "maxilla") {
				// Crowns at z = -12 mm, sinus/nasal air cavities above (z = +5..+17 mm),
				// alveolar walls + sinus floor/roof bone preserved around the cavities!
				for (let z = 25; z < 38; z++) {
					for (let y = 20; y < 70; y++) {
						for (let x = 22; x < 74; x++) {
							data[z * sliceVox + y * 96 + x] = -900;
						}
					}
				}
				for (const a of DEFAULT_MAXILLARY_ARCH_ANCHORS) {
					paintSphereHU(v, a.positionMm.x * 0.85, a.positionMm.y * 0.85, -12, 2.8, 2200);
					paintSphereHU(v, a.positionMm.x * 0.85, a.positionMm.y * 0.85, -1, 3.2, 1050);
					paintSphereHU(v, a.positionMm.x * 0.85, a.positionMm.y * 0.85, 11, 3.6, 1100);
				}
			} else {
				// Crowns at z = +10 mm, mandibular body & chin below at z = -10..-14 mm, zero sinus air above
				for (const a of DEFAULT_MANDIBULAR_ARCH_ANCHORS) {
					paintSphereHU(v, a.positionMm.x * 0.85, a.positionMm.y * 0.85, 10, 2.8, 2200);
					paintSphereHU(v, a.positionMm.x * 0.85, a.positionMm.y * 0.85, -2, 3.2, 950);
					paintSphereHU(v, a.positionMm.x * 0.85, a.positionMm.y * 0.85, -12, 3.5, 1100);
				}
			}
			return v;
		};
		const maxArch = autoDetectDentalArch(buildSingleJaw("maxilla"), "maxilla");
		const mandArch = autoDetectDentalArch(buildSingleJaw("mandible"), "mandible");
		assert.equal(maxArch.jawPresence, "maxilla_only", `Expected maxilla_only, got ${maxArch.jawPresence}`);
		assert.equal(maxArch.jawGeometryClass, "maxilla_only");
		assert.equal(mandArch.jawPresence, "mandible_only", `Expected mandible_only, got ${mandArch.jawPresence}`);
		assert.equal(mandArch.jawGeometryClass, "mandible_only");
	});

	it("Single-quadrant 44x44 mm crops preserve LPS L/R side (Q2 -> hemi_jaw_left, Q4 -> hemi_jaw_right) and local_pca_chord", () => {
		const buildQuad = (side: "Q2_left" | "Q4_right") => {
			const isLeft = side === "Q2_left";
			const v = createEmptyCbctVolume(88, 88, 72, 0.5, -1000);
			const xOrig = isLeft ? 2 : -46;
			(v as { originMm: { x: number; y: number; z: number } }).originMm = { x: xOrig, y: -50, z: -18 };
			const data = v.data!;
			const sliceVox = 88 * 88;
			for (let z = 0; z < 72; z++) {
				for (let y = 0; y < 88; y++) {
					for (let x = 0; x < 88; x++) {
						data[z * sliceVox + y * 88 + x] = 40;
					}
				}
			}
			const teeth = DEFAULT_MANDIBULAR_ARCH_ANCHORS.filter((a) =>
				isLeft ? !a.isQuadrantRight && a.positionMm.y <= -10 : a.isQuadrantRight && a.positionMm.y <= -10,
			);
			for (const a of teeth) {
				paintSphereHU(v, a.positionMm.x, a.positionMm.y + 8, 0, 2.8, 2200);
				paintSphereHU(v, a.positionMm.x, a.positionMm.y + 8, -8, 3.0, 950);
			}
			return v;
		};
		const q2 = autoDetectDentalArch(buildQuad("Q2_left"), "maxilla");
		const q4 = autoDetectDentalArch(buildQuad("Q4_right"), "mandible");
		assert.equal(q2.recommendedStrategy, "local_pca_chord");
		assert.equal(q2.jawGeometryClass, "hemi_jaw_left", `Q2 must stay hemi_jaw_left, got ${q2.jawGeometryClass}`);
		assert.equal(q4.recommendedStrategy, "local_pca_chord");
		assert.equal(q4.jawGeometryClass, "hemi_jaw_right", `Q4 must stay hemi_jaw_right, got ${q4.jawGeometryClass}`);
	});

	it("Tall 44x56 mm single-quadrant Q2 crop with posterior molar #27 stays hemi_jaw_left (no parabola AP flip)", () => {
		const v = createEmptyCbctVolume(88, 114, 72, 0.5, -1000);
		(v as { originMm: { x: number; y: number; z: number } }).originMm = { x: 2, y: -52, z: -3 };
		const data = v.data;
		if (!data) throw new Error("Expected voxel buffer");
		const sliceVox = 88 * 114;
		// Uniform cheek/palate soft tissue across full 44x57 mm crop (|deltaSoft| < 10 mm -> must stay canonical LPS -Y anterior)
		for (let z = 0; z < 72; z++) {
			for (let y = 0; y < 114; y++) {
				for (let x = 0; x < 88; x++) {
					data[z * sliceVox + y * 88 + x] = 45;
				}
			}
		}
		// Paint Q2 arch spanning anterior incisors (-49) through posterior molar #27 (+2.5) so bone spanV >= 54 mm (> 52 mm!)
		// and concave/posterior-wider bone mass tricks bilateral parabola voting if the tight-crop guard regresses to < 52.
		const q2Pts = [
			{ x: 6, y: -49 },
			{ x: 13, y: -45 },
			{ x: 19, y: -38 },
			{ x: 22, y: -27 },
			{ x: 25, y: -12 },
			{ x: 27, y: 2.5 },
		];
		for (const pt of q2Pts) {
			paintSphereHU(v, pt.x, pt.y, 1.5, 2.8, 2250);
			paintSphereHU(v, pt.x, pt.y, 9.5, 3.0, 950);
		}
		// Extra cortical palatal/tuberosity mass near +Y so bilateral parabola/widest-slice votes favor +1 on a < 52 guard
		paintSphereHU(v, 36, -48, 1.5, 4.0, 900);
		paintSphereHU(v, 36, -48, 9.5, 4.0, 900);
		paintSphereHU(v, 42, -48, 1.5, 3.5, 900);
		paintSphereHU(v, 14, 2.5, 1.5, 3.2, 1200);
		const arch = autoDetectDentalArch(v, "maxilla");
		assert.equal(arch.recommendedStrategy, "local_pca_chord");
		assert.equal(arch.anatomicalSpan, "hemi_left", `Expected hemi_left on 44x57 Q2, got ${arch.anatomicalSpan}`);
		assert.equal(arch.jawGeometryClass, "hemi_jaw_left", `Expected hemi_jaw_left on 44x57 Q2, got ${arch.jawGeometryClass}`);
	});

	it("detectAnteriorSignY keeps canonical LPS (-1) on 44x56 mm unilateral slab even when parabola/widest-slice votes favor +1", () => {
		const w = 88;
		const h = 114;
		const data = new Float32Array(w * h).fill(45);
		// Build a concave-down (wide near -Y, narrow near +Y) bone pattern spanning spanU = 43.5 mm (<48), spanV = 54.0 mm (>52, <64)
		// yielding votePos = 7.4 vs voteNeg = 0 if the tight-crop guard regresses to spanV < 52.
		for (let y = 0; y < h; y++) {
			const wy = -52 + y * 0.5;
			for (let x = 0; x < w; x++) {
				const wx = 2 + x * 0.5;
				const isWidePost = wy >= -51.5 && wy <= -40 && (wx <= 12 || wx >= 37);
				const isArm = wy > -40 && wy <= -6 && Math.abs(Math.abs(wx - 24.5) - (16 - (wy + 40) * 0.42)) <= 3.0;
				const isAntTip = wy > -6 && wy <= 2.5 && Math.abs(wx - 24.5) <= 6.0;
				if (isWidePost || isArm || isAntTip) {
					data[y * w + x] = 950;
				}
			}
		}
		const sign = detectAnteriorSignY({
			data,
			width: w,
			height: h,
			originMm: { x: 2, y: -52 },
			spacingMm: { x: 0.5, y: 0.5 },
		});
		assert.equal(sign, -1, `Expected canonical LPS anteriorSignY=-1 on 44x56 mm tight slab, got ${sign}`);
	});
});
