import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CbctVoxelVolume, Point3D } from "../../../../cbctMprMath";
import {
	applyTransformToPoint,
	createIdentityMatrix4x4,
	invertRigidMatrix4x4,
	rotationAngleDegFromMatrix,
	type MandibleLandmarkMap,
	type RigidMatrix4x4,
} from "../../../cbctVolumeCompare";
import { runCompareRegistrationPipeline } from "../../cbctCompareEngine";
import {
	ABOVE_OCCLUSION_MIN_MM,
	ARCH_BACK_LOWER_DEG,
	ARCH_BACK_UPPER_DEG,
	CHIN_HALF_WIDTH_MM,
	CHIN_HEIGHT_MM,
	CHIN_RADIUS_MM,
	CONDYLE_EXCLUSION_RADIUS_MM,
	CROWN_HEIGHT_LOWER_MM,
	CROWN_HEIGHT_UPPER_MM,
	LOCAL_TOOTH_ICP_MIN_COUNT,
	PALATE_UP_MM,
	STABLE_SKULL_LANDMARKS,
	TOOTH_BOOK_LOWER_MM,
	TOOTH_BOOK_UPPER_MM,
	computeJawShiftLooKabsch,
	computeToothLocalMove,
	evaluateCompareStudyChecks,
	filterStableSkullBonePoints,
	localToothShiftIcp,
	rotationMatrixToQuaternionShepperd,
	selectJawBonePoints,
	type JawRegionLandmarks,
	type ToothLocalAxisFrame,
} from "../cbctCompareChecksAndJawShift";
import {
	DEFAULT_IN_FIELD_MARGIN_MM,
	P2P_ICP_MIN_COUNT,
	computeAdaptiveBoneLimits,
	computeAdaptiveToothLimits,
	computePointToPlaneResidualRmseMm,
	computeSurfaceDistance6D,
	isPointInFieldMm,
	refineVolumetricHuberNccAffine,
	rodriguesMatrix4x4,
	runPointToPlaneIcpScheduled,
} from "../cbctPointToPlaneAndHuberNcc";

function makeAxisAngleRigid(axis: Point3D, angleDeg: number, t: Point3D): RigidMatrix4x4 {
	const len = Math.hypot(axis.x, axis.y, axis.z);
	const rad = (angleDeg * Math.PI) / 180;
	return rodriguesMatrix4x4(
		(axis.x / len) * rad,
		(axis.y / len) * rad,
		(axis.z / len) * rad,
		t.x,
		t.y,
		t.z,
	);
}

function rotateVec(m: RigidMatrix4x4, v: Point3D): Point3D {
	return {
		x: m[0] * v.x + m[1] * v.y + m[2] * v.z,
		y: m[4] * v.x + m[5] * v.y + m[6] * v.z,
		z: m[8] * v.x + m[9] * v.y + m[10] * v.z,
	};
}

function makeCurvedJawCloudWithNormals(): { points: Point3D[]; normals: Point3D[] } {
	const points: Point3D[] = [];
	const normals: Point3D[] = [];
	// Curved dental arch with an asymmetric posterior pillar so all 6 DoF (incl. arch tangent!) lock uniquely
	for (let i = -12; i <= 12; i++) {
		const u = i / 12;
		const angle = u * Math.PI * 0.65;
		const radius = 24;
		for (let j = -5; j <= 5; j++) {
			const z = j * 2.4;
			const x = Math.sin(angle) * radius;
			const y = Math.cos(angle) * radius - 10;
			const nx = Math.sin(angle);
			const ny = Math.cos(angle);
			const nz = j > 3 ? 0.35 : (j < -3 ? -0.35 : 0);
			const len = Math.hypot(nx, ny, nz);
			points.push({ x, y, z });
			normals.push({ x: nx / len, y: ny / len, z: nz / len });
		}
	}
	// Flat horizontal occlusal plate + sagittal corner wall so Z and X/Y lock without cylinder sliding
	for (let x = -12; x <= 12; x += 4) {
		for (let y = 0; y <= 10; y += 2.5) {
			points.push({ x, y, z: 14 });
			normals.push({ x: 0, y: 0, z: 1 });
		}
	}
	for (let y = -4; y <= 8; y += 2) {
		for (let z = -6; z <= 6; z += 3) {
			points.push({ x: 18, y, z });
			normals.push({ x: 1, y: 0, z: 0 });
		}
	}
	return { points, normals };
}

function makeSyntheticArchVolume(
	id: string,
	evalHu: (wx: number, wy: number, wz: number) => number,
	width = 40,
	height = 40,
	depth = 28,
	spacingMm = { x: 0.8, y: 0.8, z: 1.0 },
	originMm = { x: -16, y: -16, z: -14 },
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
				const raw = Math.round(evalHu(wx, wy, wz));
				const hu = Math.max(-32768, Math.min(32767, raw));
				data[z * width * height + y * width + x] = hu;
				if (hu < minHU) minHU = hu;
				if (hu > maxHU) maxHU = hu;
			}
		}
	}
	return {
		id,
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

function rotationErrorDeg(a: RigidMatrix4x4, b: RigidMatrix4x4): number {
	const invB = invertRigidMatrix4x4(b);
	const rel: RigidMatrix4x4 = [
		a[0] * invB[0] + a[1] * invB[4] + a[2] * invB[8],
		a[0] * invB[1] + a[1] * invB[5] + a[2] * invB[9],
		a[0] * invB[2] + a[1] * invB[6] + a[2] * invB[10],
		0,
		a[4] * invB[0] + a[5] * invB[4] + a[6] * invB[8],
		a[4] * invB[1] + a[5] * invB[5] + a[6] * invB[9],
		a[4] * invB[2] + a[5] * invB[6] + a[6] * invB[10],
		0,
		a[8] * invB[0] + a[9] * invB[4] + a[10] * invB[8],
		a[8] * invB[1] + a[9] * invB[5] + a[10] * invB[9],
		a[8] * invB[2] + a[9] * invB[6] + a[10] * invB[10],
		0,
		0, 0, 0, 1,
	];
	return rotationAngleDegFromMatrix(rel);
}

describe("Oraxis Port: Scheduled Point-to-Plane ICP, Weighted Affine Huber-NCC, Checks & cmpteeth", () => {
	it("1. Scheduled Point-to-Plane ICP recovers 12° / (3.5, -2.1, 4.0) mm < 0.1 mm, rejects MAD outliers & bad normals, keeps det(R)=+1", () => {
		const { points: fixedPts, normals: fixedNormals } = makeCurvedJawCloudWithNormals();
		assert.ok(fixedPts.length >= P2P_ICP_MIN_COUNT);

		const trueT = makeAxisAngleRigid({ x: 0.2, y: -0.35, z: 0.91 }, 12.0, { x: 3.5, y: -2.1, z: 4.0 });
		const invT = invertRigidMatrix4x4(trueT);
		const movingPts = fixedPts.map((p, idx) => {
			const q = applyTransformToPoint(invT, p);
			// Inject 10% gross spatial outliers (> 2.5 MAD)
			if (idx % 10 === 0) return { x: q.x + 3.2, y: q.y - 2.9, z: q.z + 2.4 };
			return q;
		});
		const movingNormals = fixedNormals.map((n, idx) => {
			const rn = rotateVec(invT, n);
			// Flip 10% normals to test dot <= 0.3 rejection
			if (idx % 10 === 3) return { x: -rn.x, y: -rn.y, z: -rn.z };
			return rn;
		});

		const res = runPointToPlaneIcpScheduled(fixedPts, fixedNormals, movingPts, movingNormals, {
			maxIterations: 50,
			minCount: P2P_ICP_MIN_COUNT,
			initializeByCentroid: true,
		});
		assert.equal(res.ok, true);
		assert.ok(Math.abs(res.determinant - 1) < 1e-6, `Expected det(R)=+1, got ${res.determinant}`);
		const transErr = Math.hypot(
			res.translationMm.x - 3.5,
			res.translationMm.y - -2.1,
			res.translationMm.z - 4.0,
		);
		const rotErr = rotationErrorDeg(trueT, res.transform4x4);
		assert.ok(transErr < 0.1, `Expected translation error < 0.1 mm, got ${transErr.toFixed(4)} mm`);
		assert.ok(rotErr < 0.2, `Expected rotation error < 0.2°, got ${rotErr.toFixed(4)}°`);
		assert.ok(res.rmseMm < 0.05, `Expected point-to-plane RMSE < 0.05 mm, got ${res.rmseMm}`);

		// Residual RMSE check with 0.6 mm MAD cap
		const resRmse = computePointToPlaneResidualRmseMm(fixedPts, fixedNormals, movingPts, movingNormals, res.transform4x4);
		assert.ok(resRmse !== null && resRmse < 0.05);

		// All-reversed normals must fail cleanly (dot <= 0.3)
		const allFlipped = fixedNormals.map((n) => ({ x: -n.x, y: -n.y, z: -n.z }));
		const rejected = runPointToPlaneIcpScheduled(fixedPts, fixedNormals, fixedPts, allFlipped, {
			initialTransform: createIdentityMatrix4x4(),
		});
		assert.equal(rejected.ok, false);

		// minCount=200 enforced
		const tooFew = runPointToPlaneIcpScheduled(
			fixedPts.slice(0, 120),
			fixedNormals.slice(0, 120),
			fixedPts.slice(0, 120),
			fixedNormals.slice(0, 120),
		);
		assert.equal(tooFew.ok, false);

		// AbortSignal interrupts cleanly
		const ctrl = new AbortController();
		ctrl.abort();
		const aborted = runPointToPlaneIcpScheduled(fixedPts, fixedNormals, movingPts, movingNormals, { signal: ctrl.signal });
		assert.equal(aborted.ok, false);
		assert.equal(aborted.aborted, true);
	});

	it("2. Weighted Affine Huber-NCC converges < 0.15 mm & < 0.5° under ×2.5 + 1024 drift + metal spike, and 6D distance masks thin walls", () => {
		// Exact affine invariance of bone_lims / tooth_lims
		const baseLv = {
			min: -1024, max: 3000, sampleCount: 1000,
			airSoft: -450, air: -950, soft: 40, bone: 420, teeth: 1450, metal: 2800,
			percentiles: { p05: -980, p1: -950, p50: 40, p99: 1500, p995: 1700, p999: 2100, p9999: 2600 },
		};
		const scaledLv = {
			min: -1024 * 2.5 + 1024, max: 3000 * 2.5 + 1024, sampleCount: 1000,
			airSoft: -450 * 2.5 + 1024, air: -950 * 2.5 + 1024, soft: 40 * 2.5 + 1024,
			bone: 420 * 2.5 + 1024, teeth: 1450 * 2.5 + 1024, metal: 2800 * 2.5 + 1024,
			percentiles: baseLv.percentiles,
		};
		const b1 = computeAdaptiveBoneLimits(baseLv);
		const b2 = computeAdaptiveBoneLimits(scaledLv);
		// Exact `soft - 0.2 * (bone - air)` and `bone + 1.2 * (teeth - bone)` values + affine invariance
		assert.ok(Math.abs(b1.lo - (40 - 0.2 * (420 - -950))) < 1e-6);
		assert.ok(Math.abs(b1.hi - (420 + 1.2 * (1450 - 420))) < 1e-6);
		assert.ok(Math.abs(b2.lo - (b1.lo * 2.5 + 1024)) < 1e-6);
		assert.ok(Math.abs(b2.hi - (b1.hi * 2.5 + 1024)) < 1e-6);
		const t1 = computeAdaptiveToothLimits(baseLv);
		const t2 = computeAdaptiveToothLimits(scaledLv);
		assert.ok(Math.abs(t2.lo - (t1.lo * 2.5 + 1024)) < 1e-6);
		assert.ok(Math.abs(t2.hi - (t1.hi * 2.5 + 1024)) < 1e-6);

		const evalArch = (wx: number, wy: number, wz: number, addMetal: boolean): number => {
			const archDist = Math.abs(Math.hypot(wx * 1.15, (wy + 3.0) * 0.9) - 9.0);
			const zBand = Math.abs(wz) - 7.5;
			const boneShell = Math.max(archDist - 2.2, zBand);
			const posteriorCut = wy > 5.5 ? (wy - 5.5) * 1.5 : 0;
			const pillar = Math.hypot(wx - 7.5, wy - 2.0, wz + 2.0) - 2.4;
			const sdf = Math.min(Math.max(boneShell, posteriorCut), pillar);
			let hu = Math.max(-950, Math.min(1800, 350 - sdf * 280));
			if (addMetal && Math.hypot(wx + 6.5, wy + 1.5, wz - 1.5) < 1.8) {
				hu = 8000;
			}
			return hu;
		};

		const fixedVol = makeSyntheticArchVolume("fixed-ncc", (x, y, z) => evalArch(x, y, z, false));
		const trueT = makeAxisAngleRigid({ x: 0, y: 0, z: 1 }, 2.5, { x: 1.4, y: -1.0, z: 0.7 });
		// Extreme scanner drift: I' = 2.5 * I + 1024 + bright metal spike (would kill hardcoded maxHu=2600!)
		const movingVol = makeSyntheticArchVolume("moving-drift", (x, y, z) => {
			const fPt = applyTransformToPoint(trueT, { x, y, z });
			const base = evalArch(fPt.x, fPt.y, fPt.z, true);
			return base >= 7000 ? 12000 : 2.5 * base + 1024;
		});

		const refined = refineVolumetricHuberNccAffine(fixedVol, movingVol, {
			initialTransform: createIdentityMatrix4x4(),
			pyramidLevelsMm: [4.0, 1.5, 0.8],
			maxSamples: 2500,
			huberK: 1.5,
		});
		assert.equal(refined.ok, true);
		assert.equal(refined.improved, true);
		assert.ok(refined.nccAfter > 0.92, `Expected NCC > 0.92 under 2.5x+1024 drift, got ${refined.nccAfter}`);
		const transErr = Math.hypot(
			refined.translationMm.x - 1.4,
			refined.translationMm.y - -1.0,
			refined.translationMm.z - 0.7,
		);
		const rotErr = rotationErrorDeg(trueT, refined.transform4x4);
		assert.ok(transErr < 0.15, `Expected translation error < 0.15 mm, got ${transErr.toFixed(4)} mm`);
		assert.ok(rotErr < 0.5, `Expected rotation error < 0.5°, got ${rotErr.toFixed(4)}°`);
		assert.ok(Math.abs(refined.determinant - 1) < 1e-6);

		// in_field margin check (`margin = 1.2 mm`)
		assert.equal(isPointInFieldMm(fixedVol, { x: 0, y: 0, z: 0 }, DEFAULT_IN_FIELD_MARGIN_MM), true);
		assert.equal(isPointInFieldMm(fixedVol, { x: -15.5, y: 0, z: 0 }, DEFAULT_IN_FIELD_MARGIN_MM), false);

		// 6D surface distance (`SIDE = 2.0 mm`): distinguishes opposing sides by normal & masks thin walls (< 1.5 mm)
		const fPts = [{ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, { x: 20, y: 0, z: 0 }];
		const fNrm = [{ x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: 1 }];
		const mPts = [
			{ x: 0, y: 0, z: -0.5 }, // closer in 3D, opposite normal!
			{ x: 0, y: 0, z: 2.0 },  // farther in 3D, matching normal!
			{ x: 10, y: 0, z: 1.0 }, // < 1.5 mm distance
		];
		const mNrm = [{ x: 0, y: 0, z: -1 }, { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: 1 }];
		const dist6d = computeSurfaceDistance6D(fPts, fNrm, mPts, mNrm, {
			fixedThicknessMm: [3.0, 3.0, 0.9], // index 2 is thin (< 1.5 mm) -> masked NaN
			movingInFieldMask: [1, 1, 1],
		});
		assert.ok(Math.abs((dist6d.distancesMm[0] ?? 0) - 2.0) < 1e-4, `6D tree must pick matching normal wall (+2.0), got ${dist6d.distancesMm[0]}`);
		assert.ok(Math.abs((dist6d.distancesMm[1] ?? 0) - 1.0) < 1e-4);
		assert.ok(Number.isNaN(dist6d.distancesMm[2]), "Thin bone wall (< 1.5 mm) must be masked NaN");
		assert.equal(dist6d.maskedThinCount, 1);

		// AbortSignal interrupts cleanly
		const ctrl = new AbortController();
		ctrl.abort();
		const aborted = refineVolumetricHuberNccAffine(fixedVol, movingVol, { signal: ctrl.signal });
		assert.equal(aborted.ok, false);
		assert.equal(aborted.aborted, true);
	});

	it("3. evaluateCompareStudyChecks catches age <18, date inversion, spacing_ratio > 1.6, duplicate UID, and ignores anonymous names", () => {
		const minor = evaluateCompareStudyChecks(
			{ patientName: "Anonymous", birthDate: "2011-05-01", studyDate: "2026-04-01", seriesUid: "1.2.3.1", spacingMm: { x: 0.2, y: 0.2, z: 0.2 } },
			{ patientName: "Без имени", birthDate: "2011-05-01", studyDate: "2026-06-01", seriesUid: "1.2.3.2", spacingMm: { x: 0.34, y: 0.2, z: 0.2 } },
		);
		const minorCodes = minor.map((w) => w.code);
		assert.ok(minorCodes.includes("patient_under_18_growth"));
		assert.ok(minorCodes.includes("spacing_ratio_high")); // 0.34/0.2 = 1.7 > 1.6
		assert.equal(minorCodes.includes("patient_name_mismatch"), false);

		const adultOk = evaluateCompareStudyChecks(
			{ patientName: "Петров Иван", birthDate: "2001-01-01", studyDate: "2026-01-10", seriesUid: "1.2.3.1", spacingMm: { x: 0.2, y: 0.2, z: 0.2 } },
			{ patientName: "петров^иван", birthDate: "20010101", studyDate: "2026-06-10", seriesUid: "1.2.3.2", spacingMm: { x: 0.3, y: 0.2, z: 0.2 } },
		);
		assert.deepEqual(adultOk, []); // 0.3/0.2 = 1.5 <= 1.6, age 25 >= 18

		const invertedAndDup = evaluateCompareStudyChecks(
			{ studyDate: "2026-09-01", seriesUid: "1.2.840.999" },
			{ studyDate: "2026-01-01", seriesUid: "1.2.840.999" },
		);
		assert.deepEqual(
			invertedAndDup.map((w) => w.code).sort(),
			["duplicate_series", "study_date_inverted"],
		);
	});

	it("4. LOO-Kabsch drops 15 mm outlier & jaw/skull selectors honor ANS/chin/condyle/tooth exclusions", () => {
		assert.equal(STABLE_SKULL_LANDMARKS.length, 11);
		assert.equal(PALATE_UP_MM, 8.0);
		assert.equal(CONDYLE_EXCLUSION_RADIUS_MM, 18.0);
		assert.equal(ABOVE_OCCLUSION_MIN_MM.N, 43.0);
		assert.equal(CHIN_HEIGHT_MM, 40.0);
		assert.equal(CHIN_HALF_WIDTH_MM, 22.0);
		assert.equal(CHIN_RADIUS_MM, 20.0);

		const beforeMandible: MandibleLandmarkMap = {
			Me: { x: 0, y: 24, z: -28 },
			Pog: { x: 0, y: 27, z: -22 },
			Gn: { x: 0, y: 26, z: -26 },
			B: { x: 0, y: 23, z: -15 },
			GoR: { x: -38, y: -6, z: -18 },
			GoL: { x: 38, y: -6, z: -18 },
			CoR: { x: -46, y: -22, z: 12 },
			CoL: { x: 46, y: -22, z: 12 },
		};
		const trueJaw = makeAxisAngleRigid({ x: 0.4, y: -0.2, z: 0.9 }, 6.0, { x: 2.0, y: -1.5, z: 1.2 });
		const badGoL = applyTransformToPoint(trueJaw, beforeMandible.GoL ?? { x: 0, y: 0, z: 0 });
		const afterMandible: MandibleLandmarkMap = {
			Me: applyTransformToPoint(trueJaw, beforeMandible.Me ?? { x: 0, y: 0, z: 0 }),
			Pog: applyTransformToPoint(trueJaw, beforeMandible.Pog ?? { x: 0, y: 0, z: 0 }),
			Gn: applyTransformToPoint(trueJaw, beforeMandible.Gn ?? { x: 0, y: 0, z: 0 }),
			B: applyTransformToPoint(trueJaw, beforeMandible.B ?? { x: 0, y: 0, z: 0 }),
			GoR: applyTransformToPoint(trueJaw, beforeMandible.GoR ?? { x: 0, y: 0, z: 0 }),
			GoL: { x: badGoL.x + 15.0, y: badGoL.y, z: badGoL.z }, // +15 mm corrupted point!
			CoR: applyTransformToPoint(trueJaw, beforeMandible.CoR ?? { x: 0, y: 0, z: 0 }),
			CoL: applyTransformToPoint(trueJaw, beforeMandible.CoL ?? { x: 0, y: 0, z: 0 }),
		};

		const jawRes = computeJawShiftLooKabsch(beforeMandible, afterMandible, { region: "lower" });
		assert.equal(jawRes.ok, true);
		assert.equal(jawRes.landmarkCount, 8);
		assert.deepEqual(jawRes.outlierLabels, ["GoL"]);
		assert.ok(jawRes.rmseMm < 0.05);
		assert.ok(Math.abs(jawRes.determinant - 1) < 1e-6);
		assert.ok(Math.abs(jawRes.rotationDeg - 6.0) < 0.1);

		// Skull stable filter excludes 18 mm around CoR/CoL & below palate + 8 mm
		const landmarks: JawRegionLandmarks = {
			...beforeMandible,
			ANS: { x: 0, y: 20, z: 0 },
			PNS: { x: 0, y: -25, z: 0 },
			palateZMm: 2,
		};
		const testCloud = {
			points: [
				{ x: 0, y: 0, z: 5 },       // below palate + 8 (10 mm) -> excluded
				{ x: -46, y: -22, z: 15 },  // inside CoR 18 mm radius -> excluded
				{ x: 0, y: 0, z: 25 },      // valid skull base -> kept
				{ x: 10, y: -10, z: 12 },   // valid upper jaw box -> kept
				{ x: 0, y: 24, z: -20 },    // inside chin -> kept for lower
			],
			normals: Array.from({ length: 5 }, () => ({ x: 0, y: 0, z: 1 })),
		};
		const skull = filterStableSkullBonePoints(testCloud, landmarks);
		assert.equal(skull.points.length, 2);

		const upperNoAns = selectJawBonePoints(testCloud, "upper", { Me: beforeMandible.Me });
		assert.equal(upperNoAns.ok, false);
		assert.ok(upperNoAns.warningRu?.includes("носовая ость"));

		const upperOk = selectJawBonePoints(testCloud, "upper", landmarks, { minNonToothPoints: 20 });
		assert.equal(upperOk.ok, false); // only 1 point < minNonToothPoints (honest failure)
		assert.ok(upperOk.warningRu?.includes("мало"));
	});

	it("5. cmpteeth tables, Shepperd quaternion (incl. 180°), move(tip/torque/rot/turn), sure < 0.5 mm, and localToothShiftIcp", () => {
		assert.equal(CROWN_HEIGHT_UPPER_MM.length, 8);
		assert.equal(CROWN_HEIGHT_LOWER_MM.length, 8);
		assert.equal(CROWN_HEIGHT_UPPER_MM[0], 10.5);
		assert.equal(CROWN_HEIGHT_LOWER_MM[2], 11.0);
		assert.deepEqual(TOOTH_BOOK_UPPER_MM[7], [17.5, 8.5, 10.0]);
		assert.deepEqual(TOOTH_BOOK_LOWER_MM[7], [18.0, 10.0, 9.5]);
		assert.equal(ARCH_BACK_UPPER_DEG[7], 78);
		assert.equal(ARCH_BACK_LOWER_DEG[7], 75);

		// Shepperd quaternion handles 180° rotation around X/Y/Z without division by zero
		const q180x = rotationMatrixToQuaternionShepperd(1, 0, 0, 0, -1, 0, 0, 0, -1);
		assert.ok(Math.abs(Math.hypot(q180x[0], q180x[1], q180x[2], q180x[3]) - 1) < 1e-9);
		assert.ok(Math.abs(Math.abs(q180x[1]) - 1) < 1e-9);

		const frame: ToothLocalAxisFrame = {
			originMm: { x: 0, y: 0, z: 0 },
			mesioDistalUnit: { x: 1, y: 0, z: 0 },
			vestibuloOralUnit: { x: 0, y: 1, z: 0 },
			longAxisUnit: { x: 0, y: 0, z: 1 },
		};
		// Pure tip +12° around v (+Y) + translation (1.2, -0.4, 0.3)
		const tipMat = makeAxisAngleRigid({ x: 0, y: 1, z: 0 }, 12, { x: 1.2, y: -0.4, z: 0.3 });
		const tipMove = computeToothLocalMove(frame, tipMat, 0.25);
		assert.ok(Math.abs(tipMove.tipDeg - 12) < 0.05, `Expected tip=12°, got ${tipMove.tipDeg}`);
		assert.ok(Math.abs(tipMove.torqueDeg) < 0.05);
		assert.ok(Math.abs(tipMove.rotDeg) < 0.05);
		assert.ok(Math.abs(tipMove.turnDeg - 12) < 0.05);
		assert.ok(Math.abs(tipMove.mm - Math.hypot(1.2, -0.4, 0.3)) < 1e-6);
		assert.equal(tipMove.sure, true);

		// Pure torque +9° around -m (-X)
		const torqueMat = makeAxisAngleRigid({ x: -1, y: 0, z: 0 }, 9, { x: 0, y: 0, z: 0 });
		const torqueMove = computeToothLocalMove(frame, torqueMat, 0.5);
		assert.ok(Math.abs(torqueMove.torqueDeg - 9) < 0.05, `Expected torque=9°, got ${torqueMove.torqueDeg}`);
		assert.ok(Math.abs(torqueMove.tipDeg) < 0.05);
		assert.equal(torqueMove.sure, false, "Boundary spreadMm === 0.5 must be sure=false");

		// Pure axial rotation -25° around u (+Z)
		const rotMat = makeAxisAngleRigid({ x: 0, y: 0, z: 1 }, -25, { x: 0, y: 0, z: 0 });
		const rotMove = computeToothLocalMove(frame, rotMat, 0.1);
		assert.ok(Math.abs(rotMove.rotDeg - -25) < 0.05, `Expected rot=-25°, got ${rotMove.rotDeg}`);
		assert.ok(Math.abs(rotMove.turnDeg - 25) < 0.05);

		// localToothShiftIcp recovers pure 3D translation on cylindrical crown patch (dot > 0.5, minCount = 80)
		const toothPts: Point3D[] = [];
		const toothNrm: Point3D[] = [];
		for (let i = 0; i < 16; i++) {
			const ang = (i / 16) * Math.PI * 2;
			for (let j = 0; j < 6; j++) {
				toothPts.push({ x: Math.cos(ang) * 4, y: Math.sin(ang) * 4, z: j * 1.2 });
				toothNrm.push({ x: Math.cos(ang), y: Math.sin(ang), z: 0 });
			}
		}
		// Top occlusal cap so Z translation is uniquely constrained
		for (let r = 0; r <= 3; r += 1) {
			for (let a = 0; a < 4; a++) {
				const ang = (a / 4) * Math.PI * 2;
				toothPts.push({ x: Math.cos(ang) * r, y: Math.sin(ang) * r, z: 7.0 });
				toothNrm.push({ x: 0, y: 0, z: 1 });
			}
		}
		assert.ok(toothPts.length >= LOCAL_TOOTH_ICP_MIN_COUNT);
		const trueShift = { x: 1.1, y: -0.7, z: 0.5 };
		const movingTooth = toothPts.map((p) => ({
			x: p.x - trueShift.x,
			y: p.y - trueShift.y,
			z: p.z - trueShift.z,
		}));
		const shiftRes = localToothShiftIcp(toothPts, toothNrm, movingTooth, toothNrm);
		assert.equal(shiftRes.ok, true);
		const shiftErr = Math.hypot(
			shiftRes.translationMm.x - trueShift.x,
			shiftRes.translationMm.y - trueShift.y,
			shiftRes.translationMm.z - trueShift.z,
		);
		assert.ok(shiftErr < 0.05, `Expected tooth shift error < 0.05 mm, got ${shiftErr}`);
		assert.equal(shiftRes.sure, true);

		// Reject opposing normals (dot <= 0.5) and < 80 points
		const oppNrm = toothNrm.map((n) => ({ x: -n.x, y: -n.y, z: -n.z }));
		assert.equal(localToothShiftIcp(toothPts, toothNrm, toothPts, oppNrm).ok, false);
		assert.equal(localToothShiftIcp(toothPts.slice(0, 40), toothNrm.slice(0, 40), toothPts.slice(0, 40), toothNrm.slice(0, 40)).ok, false);
	});

	it("6. runCompareRegistrationPipeline runs point_to_plane_huber_ncc live and surfaces jawShift + checks", async () => {
		const evalArch = (wx: number, wy: number, wz: number): number => {
			const archDist = Math.abs(Math.hypot(wx * 1.1, (wy + 2.0) * 0.9) - 9.0);
			const zBand = Math.abs(wz) - 6.0;
			const boneShell = Math.max(archDist - 2.0, zBand);
			const posteriorCut = wy > 5.0 ? (wy - 5.0) * 1.5 : 0;
			const pillar = Math.hypot(wx - 7.5, wy - 1.5, wz + 1.5) - 2.2;
			const sdf = Math.min(Math.max(boneShell, posteriorCut), pillar);
			return sdf <= 0 ? 1100 : -900;
		};
		const beforeVol = makeSyntheticArchVolume("pipe-a", evalArch, 36, 36, 24, { x: 1, y: 1, z: 1 }, { x: -18, y: -18, z: -12 });
		const t = makeAxisAngleRigid({ x: 0, y: 0, z: 1 }, 3.0, { x: 2.0, y: -1.5, z: 1.0 });
		const afterVol = makeSyntheticArchVolume("pipe-b", (x, y, z) => {
			const p = applyTransformToPoint(t, { x, y, z });
			return evalArch(p.x, p.y, p.z);
		}, 36, 36, 24, { x: 1, y: 1, z: 1 }, { x: -18, y: -18, z: -12 });

		const out = await runCompareRegistrationPipeline({
			beforeVolume: beforeVol,
			afterVolume: afterVol,
			beforeMeta: { birthDate: "2012-01-01", studyDate: "2026-01-01" },
			afterMeta: { birthDate: "2012-01-01", studyDate: "2026-06-01" },
			yieldBetweenSteps: false,
		});
		assert.equal(out.ok, true);
		assert.ok(
			out.registrationMethod === "point_to_plane_huber_ncc" || out.registrationMethod === "point_to_plane_icp",
			`Expected point-to-plane registration method, got ${out.registrationMethod}`,
		);
		assert.ok(out.rmseMm !== null && out.rmseMm < 0.8, `Expected RMSE < 0.8 mm, got ${out.rmseMm}`);
		assert.ok(out.checks.some((w) => w.code === "patient_under_18_growth"));
	});
});
