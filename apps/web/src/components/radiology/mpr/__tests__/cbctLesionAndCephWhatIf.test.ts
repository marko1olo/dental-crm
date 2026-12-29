import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	CLASS_I_NORMAL_LANDMARKS_PRESET,
	CLASS_II_DISTAL_LANDMARKS_PRESET,
	CLASS_III_MESIAL_LANDMARKS_PRESET,
	DEFAULT_CEPH_LANDMARKS_PRESET,
	type LandmarkMap,
} from "../../../orthodontics/cephalometricMath";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import {
	computeCephWhatIfShift,
	computeEastmanAnalysis,
	computeJarabakRatio,
	computeKimIndicators,
	computeSlavicekLowerFaceRatio,
	evaluateCephLandmarkDoubts,
	evaluateCraniovertebralAvailability,
} from "../../cephModal/cephQualityAndWhatIf";
import { CephQualityAndWhatIfPanel } from "../../cephModal/CephQualityAndWhatIfPanel";
import { CephMeasurementTable } from "../../cephModal/CephMeasurementTable";
import { calculateCephalometrics } from "../../../orthodontics/cephalometricMath";
import {
	performClinicShiftToggle,
	resolveAgentTelephonyState,
} from "../../../headerModules/headerStatus/useClinicSystemStatus";
import { extractCreatedPrescription } from "../../../prescriptions/prescriptionApiClient";
import { CbctLesionVolumeCard } from "../CbctLesionVolumeCard";
import {
	segmentLesionAtWorldMm,
	segmentLesionVolume3D,
} from "../cbctLesionVolume3D";

function buildBoneVolumeWithDarkSphere(opts: {
	readonly size: number;
	readonly spacingMm: number;
	readonly radiusMm: number;
	readonly boneHU: number;
	readonly lesionHU: number;
}): { readonly volume: CbctVoxelVolume; readonly centerVoxel: number } {
	const { size, spacingMm, radiusMm, boneHU, lesionHU } = opts;
	const data = new Int16Array(size * size * size);
	data.fill(boneHU);
	const center = Math.floor(size / 2);
	const rSq = radiusMm * radiusMm;
	for (let z = 0; z < size; z++) {
		const dzMm = (z - center) * spacingMm;
		for (let y = 0; y < size; y++) {
			const dyMm = (y - center) * spacingMm;
			for (let x = 0; x < size; x++) {
				const dxMm = (x - center) * spacingMm;
				if (dxMm * dxMm + dyMm * dyMm + dzMm * dzMm <= rSq) {
					data[z * size * size + y * size + x] = lesionHU;
				}
			}
		}
	}
	const volume: CbctVoxelVolume = {
		id: "test-lesion-sphere",
		dimensions: { width: size, height: size, depth: size },
		spacingMm: { x: spacingMm, y: spacingMm, z: spacingMm },
		originMm: { x: 0, y: 0, z: 0 },
		physicalSizeMm: {
			x: size * spacingMm,
			y: size * spacingMm,
			z: size * spacingMm,
		},
		data,
		minHU: lesionHU,
		maxHU: boneHU,
		isDisposed: false,
	};
	return { volume, centerVoxel: center };
}

describe("CBCT-W5: 3D Periapical Lesion Volume (lesion.pyd parity)", () => {
	it("measures a dark 3 mm radius sphere inside +700 HU bone within <= 20% of 4/3*pi*r^3", () => {
		const radiusMm = 3.0;
		const expectedVolumeMm3 = (4 / 3) * Math.PI * radiusMm ** 3; // ~113.1 mm^3
		const { volume, centerVoxel } = buildBoneVolumeWithDarkSphere({
			size: 40,
			spacingMm: 0.3,
			radiusMm,
			boneHU: 700,
			lesionHU: 20,
		});

		const result = segmentLesionVolume3D(volume, {
			x: centerVoxel,
			y: centerVoxel,
			z: centerVoxel,
		});

		assert.equal(result.ok, true);
		const relativeError = Math.abs(result.volumeMm3 - expectedVolumeMm3) / expectedVolumeMm3;
		assert.ok(
			relativeError <= 0.2,
			`Expected volume close to ${expectedVolumeMm3.toFixed(1)} mm3, got ${result.volumeMm3} mm3 (relErr=${(relativeError * 100).toFixed(1)}%)`,
		);
		assert.equal(result.touchesBoundary, false);
		assert.equal(result.truncated, false);
		assert.equal(result.meanHU, 20);
		assert.ok(result.equivalentDiameterMm >= 5.0 && result.equivalentDiameterMm <= 7.0);
		assert.equal(result.classification, "cyst");
		assert.ok(result.summaryRu.includes("мм³"));
	});

	it("rejects clicking dense bone/enamel with calm Russian guidance", () => {
		const { volume } = buildBoneVolumeWithDarkSphere({
			size: 20,
			spacingMm: 0.5,
			radiusMm: 2.0,
			boneHU: 700,
			lesionHU: 0,
		});

		const boneClick = segmentLesionVolume3D(volume, { x: 1, y: 1, z: 1 });
		assert.equal(boneClick.ok, false);
		assert.equal(boneClick.code, "SEED_IN_BONE");
		assert.equal(boneClick.seedHU, 700);
		assert.equal(boneClick.seedMeanHU, 700);
		assert.ok(boneClick.reasonRu.includes("кость, а не очаг"));
	});

	it("rejects out-of-bounds voxel and world-mm clicks without silently clamping", () => {
		const { volume } = buildBoneVolumeWithDarkSphere({
			size: 16,
			spacingMm: 0.5,
			radiusMm: 2.0,
			boneHU: 700,
			lesionHU: 0,
		});

		const outVoxel = segmentLesionVolume3D(volume, { x: 50, y: 8, z: 8 });
		assert.equal(outVoxel.ok, false);
		assert.equal(outVoxel.code, "SEED_OUT_OF_BOUNDS");

		const outWorld = segmentLesionAtWorldMm(volume, { x: -5, y: 4, z: 4 });
		assert.equal(outWorld.ok, false);
		assert.equal(outWorld.code, "SEED_OUT_OF_BOUNDS");
	});

	it("enforces maxVoxels guard on a huge uniform radiolucent volume without runaway RAM", () => {
		const size = 20;
		const data = new Int16Array(size * size * size);
		data.fill(0);
		const volume: CbctVoxelVolume = {
			id: "huge-void",
			dimensions: { width: size, height: size, depth: size },
			spacingMm: { x: 0.4, y: 0.4, z: 0.4 },
			originMm: { x: 0, y: 0, z: 0 },
			physicalSizeMm: { x: 8, y: 8, z: 8 },
			data,
			minHU: 0,
			maxHU: 0,
			isDisposed: false,
		};

		const capped = segmentLesionVolume3D(
			volume,
			{ x: 10, y: 10, z: 10 },
			{ maxVoxels: 150 },
		);
		assert.equal(capped.ok, true);
		assert.equal(capped.truncated, true);
		assert.equal(capped.voxelCount <= 150, true);
		assert.equal(capped.maxVoxelsApplied, 150);
		assert.ok(capped.warningRu?.includes("150"));
	});

	it("blocks leakage into adjacent maxillary sinus air (-950 HU) and rejects air clicks", () => {
		const size = 16;
		const data = new Int16Array(size * size * size);
		data.fill(700);
		// Cyst cluster (20 HU) in x=[4..7], y=[6..9], z=[6..9]
		for (let z = 6; z <= 9; z++) {
			for (let y = 6; y <= 9; y++) {
				for (let x = 4; x <= 7; x++) {
					data[z * size * size + y * size + x] = 20;
				}
			}
		}
		// Adjacent sinus air (-950 HU) in x=[8..14]
		for (let z = 2; z <= 14; z++) {
			for (let y = 2; y <= 14; y++) {
				for (let x = 8; x <= 14; x++) {
					data[z * size * size + y * size + x] = -950;
				}
			}
		}
		const volume: CbctVoxelVolume = {
			id: "sinus-adjacent-cyst",
			dimensions: { width: size, height: size, depth: size },
			spacingMm: { x: 0.2, y: 0.4, z: 0.5 }, // anisotropic spacing
			originMm: { x: 0, y: 0, z: 0 },
			physicalSizeMm: { x: size * 0.2, y: size * 0.4, z: size * 0.5 },
			data,
			minHU: -950,
			maxHU: 700,
			isDisposed: false,
		};

		const cyst = segmentLesionVolume3D(volume, { x: 5, y: 7, z: 7 });
		assert.equal(cyst.ok, true);
		assert.equal(cyst.voxelCount, 4 * 4 * 4);
		assert.equal(cyst.voxelVolumeMm3, 0.04);
		assert.equal(cyst.volumeMm3, 2.56);

		const airClick = segmentLesionVolume3D(volume, { x: 10, y: 7, z: 7 });
		assert.equal(airClick.ok, false);
		assert.equal(airClick.code, "SEED_BELOW_MIN_HU");
		assert.ok(airClick.reasonRu.includes("воздушная полость"));
	});

	it("rejects disposed volumes cleanly", () => {
		const volume: CbctVoxelVolume = {
			id: "disposed",
			dimensions: { width: 8, height: 8, depth: 8 },
			spacingMm: { x: 0.3, y: 0.3, z: 0.3 },
			originMm: { x: 0, y: 0, z: 0 },
			physicalSizeMm: { x: 2.4, y: 2.4, z: 2.4 },
			data: null,
			minHU: -1000,
			maxHU: 3000,
			isDisposed: true,
		};
		const res = segmentLesionVolume3D(volume, { x: 4, y: 4, z: 4 });
		assert.equal(res.ok, false);
		assert.equal(res.code, "INVALID_VOLUME");
	});

	it("survives a single noisy bright voxel (+900 HU) at the seed click via 3x3x3 averaging", () => {
		const { volume, centerVoxel } = buildBoneVolumeWithDarkSphere({
			size: 40,
			spacingMm: 0.3,
			radiusMm: 3.0,
			boneHU: 700,
			lesionHU: 20,
		});
		const data = volume.data;
		assert.ok(data instanceof Int16Array);
		const seedIdx = centerVoxel * 40 * 40 + centerVoxel * 40 + centerVoxel;
		data[seedIdx] = 900; // single bright metal/noise spike inside dark lesion

		const result = segmentLesionVolume3D(volume, {
			x: centerVoxel,
			y: centerVoxel,
			z: centerVoxel,
		});
		assert.equal(result.ok, true);
		assert.equal(result.seedHU, 900);
		assert.ok(
			result.seedMeanHU !== undefined && result.seedMeanHU < 100,
			`Expected 3x3x3 seedMeanHU < 100, got ${String(result.seedMeanHU)}`,
		);
		assert.equal(result.isUnenclosedLesion, false);
		assert.equal(result.warningRu, undefined);
		const expectedVolumeMm3 = (4 / 3) * Math.PI * 3.0 ** 3;
		assert.ok(Math.abs(result.volumeMm3 - expectedVolumeMm3) / expectedVolumeMm3 <= 0.2);

		// Real dense bone region still fails with exact calm Russian guidance
		const boneClick = segmentLesionVolume3D(volume, { x: 2, y: 2, z: 2 });
		assert.equal(boneClick.ok, false);
		assert.equal(boneClick.code, "SEED_IN_BONE");
		assert.equal(boneClick.seedMeanHU, 700);
		assert.equal(boneClick.reasonRu, "Под точкой кость, а не очаг: щёлкните в тёмную область.");
	});

	it("recovers true oriented sizes (<= 1.0 mm error) on a 45° rotated 12×6×4 mm ellipsoid via 3x3 Jacobi PCA", () => {
		const size = 60;
		const spacingMm = 0.3; // 18×18×18 mm volume
		const data = new Int16Array(size * size * size).fill(700);
		const center = 30;
		const a = 6.0; // major diameter = 12 mm
		const b = 3.0; // middle diameter = 6 mm
		const c = 2.0; // minor diameter = 4 mm
		const invSqrt2 = Math.SQRT1_2;

		for (let z = 0; z < size; z++) {
			const dz = (z - center) * spacingMm;
			for (let y = 0; y < size; y++) {
				const dy = (y - center) * spacingMm;
				for (let x = 0; x < size; x++) {
					const dx = (x - center) * spacingMm;
					const u = (dx + dy) * invSqrt2;
					const v = (-dx + dy) * invSqrt2;
					if ((u * u) / (a * a) + (v * v) / (b * b) + (dz * dz) / (c * c) <= 1.0) {
						data[z * size * size + y * size + x] = 15;
					}
				}
			}
		}

		const volume: CbctVoxelVolume = {
			id: "ellipsoid-45deg",
			dimensions: { width: size, height: size, depth: size },
			spacingMm: { x: spacingMm, y: spacingMm, z: spacingMm },
			originMm: { x: 0, y: 0, z: 0 },
			physicalSizeMm: { x: size * spacingMm, y: size * spacingMm, z: size * spacingMm },
			data,
			minHU: 15,
			maxHU: 700,
			isDisposed: false,
		};

		const res = segmentLesionVolume3D(volume, { x: center, y: center, z: center });
		assert.equal(res.ok, true);
		assert.ok(res.orientedSizesMm, "expected orientedSizesMm from PCA");
		assert.ok(res.principalAxes, "expected principalAxes from PCA");

		const [major, middle, minor] = res.orientedSizesMm;
		assert.ok(Math.abs(major - 12.0) <= 1.0, `major=${major} expected ~12.0`);
		assert.ok(Math.abs(middle - 6.0) <= 1.0, `middle=${middle} expected ~6.0`);
		assert.ok(Math.abs(minor - 4.0) <= 1.0, `minor=${minor} expected ~4.0`);
		assert.equal(res.isUnenclosedLesion, false);
		assert.equal(res.warningRu, undefined);

		// Axes must be orthonormal unit vectors with right-handed determinant
		const [e0, e1, e2] = res.principalAxes;
		const len0 = Math.hypot(e0[0], e0[1], e0[2]);
		const len1 = Math.hypot(e1[0], e1[1], e1[2]);
		const len2 = Math.hypot(e2[0], e2[1], e2[2]);
		assert.ok(Math.abs(len0 - 1) <= 1e-6, `|e0|=${len0}`);
		assert.ok(Math.abs(len1 - 1) <= 1e-6, `|e1|=${len1}`);
		assert.ok(Math.abs(len2 - 1) <= 1e-6, `|e2|=${len2}`);
		const dot01 = Math.abs(e0[0] * e1[0] + e0[1] * e1[1] + e0[2] * e1[2]);
		assert.ok(dot01 <= 1e-6, `e0·e1=${dot01}`);
		assert.ok(major >= middle && middle >= minor, `expected sorted [major>=middle>=minor], got ${JSON.stringify(res.orientedSizesMm)}`);
		// Major axis aligns with 45° diagonal (|x| ≈ |y| ≈ 0.707)
		assert.ok(Math.abs(Math.abs(e0[0]) - Math.SQRT1_2) <= 0.05, `e0=${JSON.stringify(e0)}`);
		assert.ok(Math.abs(Math.abs(e0[1]) - Math.SQRT1_2) <= 0.05, `e0=${JSON.stringify(e0)}`);

		// UI card displays oriented sizes without dev jargon or warning banner
		const cardHtml = renderToStaticMarkup(
			React.createElement(CbctLesionVolumeCard, {
				volume,
				result: res,
				onChangeResult: () => {},
				patientId: "p-ellipsoid",
			}),
		);
		assert.ok(cardHtml.includes('data-testid="cbct-lesion-oriented-sizes"'));
		assert.ok(cardHtml.includes("Размеры по осям"));
		assert.equal(cardHtml.includes('data-testid="cbct-lesion-warning"'), false);
		assert.equal(/PCA|AABB|Jacobi/i.test(cardHtml), false);
	});

	it("detects unenclosed lesion leaking > 3% onto ±15 mm window faces and stays silent on enclosed lesion", () => {
		const size = 60;
		const spacingMm = 0.6; // 36×36×36 mm volume; ±15 mm window covers [5..55] around center 30
		const data = new Int16Array(size * size * size).fill(700);
		// Open canal/soft-tissue channel from center (30,30,30) straight out past x=55 (8×8 cross-section)
		for (let x = 25; x < size; x++) {
			for (let y = 26; y <= 33; y++) {
				for (let z = 26; z <= 33; z++) {
					data[z * size * size + y * size + x] = 30;
				}
			}
		}

		const volume: CbctVoxelVolume = {
			id: "unenclosed-leak",
			dimensions: { width: size, height: size, depth: size },
			spacingMm: { x: spacingMm, y: spacingMm, z: spacingMm },
			originMm: { x: 0, y: 0, z: 0 },
			physicalSizeMm: { x: size * spacingMm, y: size * spacingMm, z: size * spacingMm },
			data,
			minHU: 30,
			maxHU: 700,
			isDisposed: false,
		};

		const leaked = segmentLesionVolume3D(volume, { x: 30, y: 30, z: 30 });
		assert.equal(leaked.ok, true);
		assert.equal(leaked.isUnenclosedLesion, true);
		assert.ok(
			leaked.boundaryLeakRatio !== undefined && leaked.boundaryLeakRatio > 0.03,
			`Expected leak ratio > 0.03, got ${String(leaked.boundaryLeakRatio)}`,
		);
		assert.equal(
			leaked.warningRu,
			"Очаг не замкнут: вышел за край кости (в канал, пазуху или мягкие ткани). Проверьте на срезах.",
		);

		const leakedCardHtml = renderToStaticMarkup(
			React.createElement(CbctLesionVolumeCard, {
				volume,
				result: leaked,
				onChangeResult: () => {},
				patientId: "p-leaked",
			}),
		);
		assert.ok(leakedCardHtml.includes('data-testid="cbct-lesion-warning"'));
		assert.ok(leakedCardHtml.includes("Очаг не замкнут"));

		// Verify enclosed sphere inside the exact same large volume reports 0% leak and no warning
		const enclosed = buildBoneVolumeWithDarkSphere({
			size: 60,
			spacingMm: 0.6,
			radiusMm: 4.0,
			boneHU: 700,
			lesionHU: 20,
		});
		const enclosedRes = segmentLesionVolume3D(enclosed.volume, {
			x: enclosed.centerVoxel,
			y: enclosed.centerVoxel,
			z: enclosed.centerVoxel,
		});
		assert.equal(enclosedRes.ok, true);
		assert.equal(enclosedRes.isUnenclosedLesion, false);
		assert.equal(enclosedRes.boundaryLeakRatio, 0);
		assert.equal(enclosedRes.warningRu, undefined);
	});

	it("segments a dense 15×15×15 mm synthetic lesion under 25 ms with zero full-volume mask copies", () => {
		const size = 40;
		const spacingMm = 0.5; // 20×20×20 mm volume
		const data = new Int16Array(size * size * size).fill(700);
		// Solid 15×15×15 mm cube (30×30×30 = 27 000 voxels) inside bone
		for (let z = 5; z < 35; z++) {
			for (let y = 5; y < 35; y++) {
				for (let x = 5; x < 35; x++) {
					data[z * size * size + y * size + x] = 10;
				}
			}
		}
		const volume: CbctVoxelVolume = {
			id: "dense-15mm-bench",
			dimensions: { width: size, height: size, depth: size },
			spacingMm: { x: spacingMm, y: spacingMm, z: spacingMm },
			originMm: { x: 0, y: 0, z: 0 },
			physicalSizeMm: { x: size * spacingMm, y: size * spacingMm, z: size * spacingMm },
			data,
			minHU: 10,
			maxHU: 700,
			isDisposed: false,
		};

		// Warm up JIT once, then measure
		segmentLesionVolume3D(volume, { x: 20, y: 20, z: 20 });
		const t0 = performance.now();
		const res = segmentLesionVolume3D(volume, { x: 20, y: 20, z: 20 });
		const elapsedMs = performance.now() - t0;

		assert.equal(res.ok, true);
		assert.equal(res.voxelCount, 27_000);
		assert.ok(elapsedMs < 25, `Expected < 25 ms for 27k voxels, got ${elapsedMs.toFixed(2)} ms`);
	});
});

describe("CBCT-W5: Cephalometric QA (cephdoubt), What-If, Jarabak & Slavicek", () => {
	it("returns zero doubts on all four canonical orthodontic presets", () => {
		const presets = [
			DEFAULT_CEPH_LANDMARKS_PRESET,
			CLASS_I_NORMAL_LANDMARKS_PRESET,
			CLASS_II_DISTAL_LANDMARKS_PRESET,
			CLASS_III_MESIAL_LANDMARKS_PRESET,
		];
		for (const preset of presets) {
			const doubts = evaluateCephLandmarkDoubts(preset, 800, 700, { scaleMmPerPixel: 0.15 });
			assert.deepEqual(doubts, []);
		}
	});

	it("flags out-of-frame point, anatomical outlier, and bilateral GoL/GoR asymmetry", () => {
		const flawed: LandmarkMap = {
			...CLASS_I_NORMAL_LANDMARKS_PRESET,
			Prn: { x: 920, y: 295 }, // out of 800px width
			Me: { x: 120, y: 120 }, // wildly above cranial base / behind S
		};

		const doubts = evaluateCephLandmarkDoubts(flawed, 800, 700, {
			scaleMmPerPixel: 0.2,
			bilateralPairs: {
				Go: { left: { x: 250, y: 430 }, right: { x: 250, y: 455 } }, // 25 px * 0.2 = 5.0 mm
			},
			asymmetryThresholdMm: 2.0,
		});

		const outOfFrame = doubts.find((d) => d.key === "Prn" && d.code === "out_of_frame");
		assert.ok(outOfFrame);
		assert.equal(outOfFrame.severity, "error");
		assert.ok(outOfFrame.messageRu.includes("Вне поля снимка"));

		const outlier = doubts.find((d) => d.key === "Me" && d.code === "anatomical_outlier");
		assert.ok(outlier);
		assert.ok(outlier.messageRu.includes("Далеко от типичного места"));

		const asymmetry = doubts.find((d) => d.key === "Go" && d.code === "bilateral_asymmetry");
		assert.ok(asymmetry);
		assert.equal(asymmetry.distanceMm, 5);
		assert.ok(asymmetry.messageRu.includes("разошлись на 5,0 мм"));
	});

	it("predicts SNA, SNB, ANB shifts accurately in What-If simulation without mutating source", () => {
		const source = CLASS_I_NORMAL_LANDMARKS_PRESET;
		const originalAX = source.A?.x;
		const originalPogX = source.Pog?.x;

		// Move A forward (+5 mm) -> SNA increases, ANB increases
		const advanceA = computeCephWhatIfShift(source, { A: { dxMm: 5 } }, 0.15);
		assert.equal(source.A?.x, originalAX, "input landmarks must stay immutable");
		assert.ok(advanceA.sna.delta !== null && advanceA.sna.delta > 0);
		assert.ok(advanceA.anb.delta !== null && advanceA.anb.delta > 0);
		assert.equal(advanceA.snb.delta, 0);

		// Move B and Pog forward (+6 mm) -> SNB increases, ANB decreases
		const advanceMandible = computeCephWhatIfShift(
			source,
			{ B: { dxMm: 6 }, Pog: { dxMm: 6 } },
			0.15,
		);
		assert.equal(source.Pog?.x, originalPogX, "input Pog must stay immutable");
		assert.ok(advanceMandible.snb.delta !== null && advanceMandible.snb.delta > 0);
		assert.ok(advanceMandible.anb.delta !== null && advanceMandible.anb.delta < 0);

		// Procline upper incisor tip forward (+4 mm) -> U1-SN changes cleanly, no NaN
		const proclineU1 = computeCephWhatIfShift(source, { U1t: { dxMm: 4 } }, 0.15);
		assert.ok(proclineU1.upperIncisorSn.delta !== null && Number.isFinite(proclineU1.upperIncisorSn.delta));
		assert.ok(proclineU1.interincisalAngle.delta !== null && Number.isFinite(proclineU1.interincisalAngle.delta));
	});

	it("computes exact Jarabak (S-Go / N-Me) and Slavicek (ANS-Me / N-Me) percentages without NaN", () => {
		const synthetic: LandmarkMap = {
			S: { x: 0, y: 0 },
			Go: { x: 0, y: 64 }, // PFH = 64
			N: { x: 100, y: 0 },
			ANS: { x: 100, y: 45 }, // LAFH = 55
			Me: { x: 100, y: 100 }, // AFH = 100
		};
		const jarabak = computeJarabakRatio(synthetic);
		assert.ok(jarabak);
		assert.equal(jarabak.ratioPercent, 64);
		assert.equal(jarabak.growthType, "neutral");

		const slavicek = computeSlavicekLowerFaceRatio(synthetic);
		assert.ok(slavicek);
		assert.equal(slavicek.ratioPercent, 55);
		assert.equal(slavicek.verticalBalance, "normal");

		// Degenerate N === Me returns null instead of NaN / Infinity
		const degenerate: LandmarkMap = {
			S: { x: 0, y: 0 },
			Go: { x: 0, y: 60 },
			N: { x: 10, y: 10 },
			ANS: { x: 10, y: 10 },
			Me: { x: 10, y: 10 },
		};
		assert.equal(computeJarabakRatio(degenerate), null);
		assert.equal(computeSlavicekLowerFaceRatio(degenerate), null);

		// Mirrored left-facing profile remains valid with zero false doubts
		const mirrored: LandmarkMap = {};
		for (const [k, pt] of Object.entries(CLASS_I_NORMAL_LANDMARKS_PRESET)) {
			if (pt) {
				Reflect.set(mirrored, k, { x: 800 - pt.x, y: pt.y });
			}
		}
		assert.deepEqual(evaluateCephLandmarkDoubts(mirrored, 800, 700, { scaleMmPerPixel: 0.15 }), []);

		// Explicit invalid scale triggers honest warning
		const badScaleDoubts = evaluateCephLandmarkDoubts(CLASS_I_NORMAL_LANDMARKS_PRESET, 800, 700, {
			scaleMmPerPixel: -0.5,
		});
		assert.equal(badScaleDoubts.some((d) => d.code === "invalid_scale"), true);
	});
});

describe("Wave 16: honest shift toggle & prescription response narrowing", () => {
	it("never flips shift state, writes localStorage, or shows success toast when API returns false or throws", async () => {
		const writes: string[] = [];
		const toasts: { text: string; type: string }[] = [];
		const warnings: string[] = [];

		const openFailed = await performClinicShiftToggle(
			{ isShiftOpen: false, shiftNumber: 3, shiftOpenedAtMs: null },
			{
				openShift: async () => false,
				closeShift: async () => true,
				writeStorage: (raw) => writes.push(raw),
				notify: (text, type) => toasts.push({ text, type }),
				logWarn: (msg) => warnings.push(msg),
				nowMs: () => 123456,
			},
		);
		assert.equal(openFailed.changed, false);
		assert.equal(openFailed.isShiftOpen, false);
		assert.equal(openFailed.shiftNumber, 3);
		assert.equal(writes.length, 0);
		assert.equal(toasts[0]?.type, "error");

		const closeFailed = await performClinicShiftToggle(
			{ isShiftOpen: true, shiftNumber: 4, shiftOpenedAtMs: 1000 },
			{
				openShift: async () => true,
				closeShift: async () => false,
				writeStorage: (raw) => writes.push(raw),
				notify: (text, type) => toasts.push({ text, type }),
				logWarn: (msg) => warnings.push(msg),
				nowMs: () => 123456,
			},
		);
		assert.equal(closeFailed.changed, false);
		assert.equal(closeFailed.isShiftOpen, true);
		assert.equal(writes.length, 0);
		assert.equal(toasts[1]?.type, "error");

		const closeThrew = await performClinicShiftToggle(
			{ isShiftOpen: true, shiftNumber: 4, shiftOpenedAtMs: 1000 },
			{
				openShift: async () => true,
				closeShift: async () => {
					throw new Error("ККТ не отвечает");
				},
				writeStorage: (raw) => writes.push(raw),
				notify: (text, type) => toasts.push({ text, type }),
				logWarn: (msg) => warnings.push(msg),
				nowMs: () => 123456,
			},
		);
		assert.equal(closeThrew.changed, false);
		assert.equal(closeThrew.isShiftOpen, true);
		assert.equal(toasts[2]?.text, "ККТ не отвечает");
		assert.equal(warnings.length, 1);

		const openOk = await performClinicShiftToggle(
			{ isShiftOpen: false, shiftNumber: 4, shiftOpenedAtMs: null },
			{
				openShift: async () => true,
				closeShift: async () => true,
				writeStorage: (raw) => writes.push(raw),
				notify: (text, type) => toasts.push({ text, type }),
				logWarn: (msg) => warnings.push(msg),
				nowMs: () => 999999,
			},
		);
		assert.equal(openOk.changed, true);
		assert.equal(openOk.isShiftOpen, true);
		assert.equal(openOk.shiftNumber, 5);
		assert.equal(writes.length, 1);
		assert.equal(toasts[3]?.type, "success");
	});

	it("extractCreatedPrescription validates server payload and rejects null/primitives", () => {
		assert.deepEqual(extractCreatedPrescription({ prescription: { id: "rx-1" } }), { id: "rx-1" });
		assert.deepEqual(extractCreatedPrescription({ id: "rx-direct" }), { id: "rx-direct" });
		assert.throws(() => extractCreatedPrescription(null), /некорректный ответ при сохранении рецепта/i);
		assert.throws(() => extractCreatedPrescription("oops"), /некорректный ответ при сохранении рецепта/i);
		assert.throws(() => extractCreatedPrescription({ prescription: null }), /не вернул карточку/i);
	});

	it("resolveAgentTelephonyState safely guards unknown telephony presence strings", () => {
		assert.equal(resolveAgentTelephonyState("online"), "online");
		assert.equal(resolveAgentTelephonyState("dnd"), "dnd");
		assert.equal(resolveAgentTelephonyState("pause"), "pause");
		assert.equal(resolveAgentTelephonyState("offline"), "offline");
		assert.equal(resolveAgentTelephonyState("bogus_state"), "offline");
		assert.equal(resolveAgentTelephonyState(null), "offline");
	});
});

describe("CBCT-W5B: Eastman, Kim ODI/APDI/CF, C2 notice, and UI panels", () => {
	it("computes Eastman analysis and Kim ODI/APDI/CF/EI honestly without inventing C2 angles", () => {
		const eastman = computeEastmanAnalysis(CLASS_I_NORMAL_LANDMARKS_PRESET);
		assert.ok(eastman.mmpaDeg !== null && Number.isFinite(eastman.mmpaDeg));
		assert.ok(
			eastman.upperIncisorToMaxPlaneDeg !== null &&
				eastman.upperIncisorToMaxPlaneDeg > 90 &&
				eastman.upperIncisorToMaxPlaneDeg < 135,
		);
		assert.ok(
			eastman.lowerIncisorToMandPlaneDeg !== null &&
				eastman.lowerIncisorToMandPlaneDeg > 75 &&
				eastman.lowerIncisorToMandPlaneDeg < 115,
		);
		assert.ok(eastman.lowerFaceHeightPercent !== null && Number.isFinite(eastman.lowerFaceHeightPercent));

		const kimI = computeKimIndicators(CLASS_I_NORMAL_LANDMARKS_PRESET);
		assert.ok(kimI.odiDeg !== null && Number.isFinite(kimI.odiDeg));
		assert.ok(kimI.apdiDeg !== null && Number.isFinite(kimI.apdiDeg));
		assert.equal(kimI.combinationFactorDeg, Number((kimI.odiDeg + kimI.apdiDeg).toFixed(1)));
		assert.equal(kimI.extractionIndexAvailable, true);
		assert.ok(kimI.extractionIndexDeg !== null && Number.isFinite(kimI.extractionIndexDeg));
		assert.ok(kimI.interincisalDeg !== null && Number.isFinite(kimI.interincisalDeg));
		assert.ok(kimI.upperLipELineMm !== null && Number.isFinite(kimI.upperLipELineMm));
		assert.ok(kimI.lowerLipELineMm !== null && Number.isFinite(kimI.lowerLipELineMm));

		// Missing landmarks produce null rather than NaN and mark EI unavailable
		const emptyKim = computeKimIndicators({});
		assert.equal(emptyKim.odiDeg, null);
		assert.equal(emptyKim.apdiDeg, null);
		assert.equal(emptyKim.combinationFactorDeg, null);
		assert.equal(emptyKim.extractionIndexAvailable, false);
		assert.equal(emptyKim.extractionIndexDeg, null);

		const c2 = evaluateCraniovertebralAvailability();
		assert.equal(c2.available, false);
		assert.ok(c2.missingLandmarks.includes("C2-dens"));
		assert.ok(c2.messageRu.includes("C2"));
	});

	it("renders CephQualityAndWhatIfPanel with 0px doubts on normal preset, warnings on outlier, and zero dev-jargon", () => {
		const normalHtml = renderToStaticMarkup(
			React.createElement(CephQualityAndWhatIfPanel, {
				landmarks: CLASS_I_NORMAL_LANDMARKS_PRESET,
				scaleMmPerPixel: 0.15,
			}),
		);
		assert.equal(normalHtml.includes("ceph-landmark-doubts-banner"), false);
		assert.ok(normalHtml.includes("Моделирование сдвига"));
		assert.equal(/cephdoubt|what_if|region-growing|Seed HU/i.test(normalHtml), false);
		assert.equal(/disabled(?=[>\s=])/.test(normalHtml), false);

		const flawedHtml = renderToStaticMarkup(
			React.createElement(CephQualityAndWhatIfPanel, {
				landmarks: { ...CLASS_I_NORMAL_LANDMARKS_PRESET, Me: { x: 120, y: 120 } },
				scaleMmPerPixel: 0.15,
			}),
		);
		assert.ok(flawedHtml.includes("ceph-landmark-doubts-banner"));
		assert.ok(flawedHtml.includes("Сомнительная точка"));
	});

	it("renders Kim Extraction Index (EI) from real calibrated scale and hides it cleanly when scale is missing or invalid", () => {
		const ei015 = computeKimIndicators(CLASS_I_NORMAL_LANDMARKS_PRESET, 0.15);
		const ei025 = computeKimIndicators(CLASS_I_NORMAL_LANDMARKS_PRESET, 0.25);
		assert.equal(ei015.extractionIndexAvailable, true);
		assert.equal(ei025.extractionIndexAvailable, true);
		assert.ok(ei015.extractionIndexDeg !== null && ei025.extractionIndexDeg !== null);
		assert.notEqual(ei015.extractionIndexDeg, ei025.extractionIndexDeg);

		const html015 = renderToStaticMarkup(
			React.createElement(CephQualityAndWhatIfPanel, {
				landmarks: CLASS_I_NORMAL_LANDMARKS_PRESET,
				scaleMmPerPixel: 0.15,
			}),
		);
		assert.ok(html015.includes('data-testid="ceph-kim-extraction-index"'));
		assert.ok(html015.includes(`${ei015.extractionIndexDeg}° (155,9 ± 6,9°)`));
		assert.equal(html015.includes("ceph-landmark-doubts-banner"), false);

		const html025 = renderToStaticMarkup(
			React.createElement(CephQualityAndWhatIfPanel, {
				landmarks: CLASS_I_NORMAL_LANDMARKS_PRESET,
				scaleMmPerPixel: 0.25,
			}),
		);
		assert.ok(html025.includes(`${ei025.extractionIndexDeg}° (155,9 ± 6,9°)`));
		assert.equal(html025.includes(`${ei015.extractionIndexDeg}°`), false);

		// Invalid or missing scales must show "—" with zero fake 0.15 default and zero NaN
		const invalidScales: ReadonlyArray<number | undefined> = [
			undefined,
			0,
			Number.NaN,
			-0.1,
			Number.POSITIVE_INFINITY,
		];
		for (const badScale of invalidScales) {
			const badHtml = renderToStaticMarkup(
				React.createElement(CephQualityAndWhatIfPanel, {
					landmarks: CLASS_I_NORMAL_LANDMARKS_PRESET,
					scaleMmPerPixel: badScale,
				}),
			);
			assert.ok(
				badHtml.includes('data-testid="ceph-kim-ei-value">—</div>'),
				`Expected EI "—" for scale=${String(badScale)}`,
			);
			assert.ok(badHtml.includes("Укажите масштаб снимка в мм/пикс."));
			assert.equal(badHtml.includes(`${ei015.extractionIndexDeg}°`), false);
			assert.equal(badHtml.includes("NaN"), false);
			assert.equal(badHtml.includes("Infinity"), false);
		}

		// Missing soft-tissue landmark with valid scale renders honest "—" and guidance
		const withoutPogPrime: LandmarkMap = { ...CLASS_I_NORMAL_LANDMARKS_PRESET };
		delete withoutPogPrime.Pog_prime;
		const missingSoftHtml = renderToStaticMarkup(
			React.createElement(CephQualityAndWhatIfPanel, {
				landmarks: withoutPogPrime,
				scaleMmPerPixel: 0.25,
			}),
		);
		assert.ok(missingSoftHtml.includes('data-testid="ceph-kim-ei-value">—</div>'));
		assert.ok(missingSoftHtml.includes("Отметьте точки Prn, Pog&#x27;, Ls и Li."));

		// CephMeasurementTable forwards scaleMmPerPixel end-to-end into CephQualityAndWhatIfPanel
		const tableHtml025 = renderToStaticMarkup(
			React.createElement(CephMeasurementTable, {
				analysis: calculateCephalometrics(CLASS_I_NORMAL_LANDMARKS_PRESET, 0.25),
				landmarks: CLASS_I_NORMAL_LANDMARKS_PRESET,
				scaleMmPerPixel: 0.25,
				onApplyPreset: () => {},
				onResetLandmarks: () => {},
				onNavigateToReport: () => {},
			}),
		);
		assert.ok(tableHtml025.includes(`${ei025.extractionIndexDeg}° (155,9 ± 6,9°)`));

		const tableHtmlZero = renderToStaticMarkup(
			React.createElement(CephMeasurementTable, {
				analysis: calculateCephalometrics(CLASS_I_NORMAL_LANDMARKS_PRESET, 0),
				landmarks: CLASS_I_NORMAL_LANDMARKS_PRESET,
				scaleMmPerPixel: 0,
				onApplyPreset: () => {},
				onResetLandmarks: () => {},
				onNavigateToReport: () => {},
			}),
		);
		assert.ok(tableHtmlZero.includes('data-testid="ceph-kim-ei-value">—</div>'));
		assert.equal(tableHtmlZero.includes(`${ei015.extractionIndexDeg}°`), false);
	});

	it("renders collapsed CbctLesionVolumeCard with calm Russian labels and zero disabled buttons", () => {
		const html = renderToStaticMarkup(
			React.createElement(CbctLesionVolumeCard, {
				volume: null,
				crosshairMm: { x: 0, y: 0, z: 0 },
				patientId: "patient-1",
			}),
		);
		assert.ok(html.includes("cbct-lesion-volume-card"));
		assert.ok(html.includes("Объём очага"));
		assert.ok(html.includes("Измерить объём очага"));
		assert.equal(/open(?=[>\s=])/.test(html), false, "card starts collapsed by default");
		assert.equal(/disabled(?=[>\s=])/.test(html), false, "zero disabled buttons per Mandate 8e");
		assert.equal(/region-growing|Seed HU|cephdoubt|what_if/i.test(html), false);
	});
});
