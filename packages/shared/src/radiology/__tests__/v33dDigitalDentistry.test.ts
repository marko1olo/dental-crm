import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyMat4, rigidMatrix } from "../scanRegistration/matrixMath4.js";
import type { Vec3 } from "../scanRegistration/types.js";
import { computeEndoRootPcaFrame } from "../cbctEndoCriticMath.js";
import { assessSinusAndGbrVolume } from "../cbctSinusGbrMath.js";
import { solveDicomAffineGeometry } from "../dicomAffineGeometry.js";
import {
	autoRecommendMultiUnitAbutment,
	buildTiltedBypassImplantPreset,
	evaluateMultiImplantBiomechanics,
} from "../multiImplantBiomechanicsEngine.js";
import {
	buildBinaryStlFromTriangles,
	parseSurfaceMeshBytes,
	scrubStlOrPlyHeaderBytes,
} from "../stlHeaderScrubber.js";
import {
	extractCbctEnamelSurfaceCloud,
	invertRigidMatrix4x4,
	prepareStlCloudForIcp,
	probeStlMucosaAndInterocclusal,
	runTrimmedPointToPlaneIcp,
} from "../stlRegistrationEngine.js";
import { buildSurgicalGuideLabBundle } from "../surgicalGuideBuilder.js";

describe("Wave V3-3D Shared Clinical 3D Engines", () => {
	it("152-FZ stlHeaderScrubber wipes patient PII from binary & ASCII STL and PLY comments", () => {
		const binStl = buildBinaryStlFromTriangles(
			[
				{
					normal: [0, 0, 1],
					v0: [0, 0, 0],
					v1: [10, 0, 0],
					v2: [0, 10, 0],
				},
			],
			"PATIENT IVANOV IVAN 1985-04-12 +79991112233",
		);
		const res = scrubStlOrPlyHeaderBytes(binStl, "scan.stl");
		assert.equal(res.wasScrubbed, true);
		assert.equal(res.format, "stl_binary");
		const headerText = new TextDecoder().decode(res.bytes.slice(0, 80));
		assert.equal(headerText.includes("IVANOV"), false);
		assert.equal(headerText.includes("DENTE-GUIDE-V1-ANONYMIZED"), true);

		const parsed = parseSurfaceMeshBytes(res.bytes, "scan.stl");
		assert.equal(parsed.triangleCount, 1);

		const ascii = new TextEncoder().encode(
			"solid PETROV_PETR_PII\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 5 0 0\nvertex 0 5 0\nendloop\nendfacet\nendsolid PETROV_PETR_PII\n",
		);
		const scrubbedAscii = scrubStlOrPlyHeaderBytes(ascii, "arch.stl");
		const asciiOut = new TextDecoder().decode(scrubbedAscii.bytes);
		assert.equal(asciiOut.includes("PETROV"), false);
		const parsedAscii = parseSurfaceMeshBytes(scrubbedAscii.bytes, "arch.stl");
		assert.equal(parsedAscii.triangleCount, 1);
	});

	it("DICOM+STL ICP recovers known rigid transform with RMS < 0.8 mm while excluding metal streaks", () => {
		// Create synthetic CBCT jaw volume (64x64x48 @ 0.5mm) with enamel arch shell (2400 HU) + metal crown (4200 HU)
		const width = 64;
		const height = 64;
		const depth = 48;
		const spacing = { x: 0.5, y: 0.5, z: 0.5 };
		const data = new Int16Array(width * height * depth).fill(-1000);

		for (let z = 14; z <= 32; z++) {
			for (let y = 10; y < 54; y++) {
				for (let x = 10; x < 54; x++) {
					const wx = x * spacing.x;
					const wy = y * spacing.y;
					const distToArch = Math.hypot((wx - 16) / 1.1, wy - 12);
					if (Math.abs(distToArch - 7.5) <= 1.2 && wy >= 12) {
						data[z * width * height + y * width + x] = 2400;
					}
					// Metal crown artifact spike on one side (>3200 HU)
					if (Math.hypot(wx - 22, wy - 18) < 1.5 && z >= 18 && z <= 24) {
						data[z * width * height + y * width + x] = 4200;
					}
				}
			}
		}

		const cbctCloud = extractCbctEnamelSurfaceCloud({
			data,
			dims: { width, height, depth },
			spacing,
			metalDilateRadiusMm: 2.0,
		});
		assert.ok(cbctCloud.points.length >= 100);
		assert.ok(cbctCloud.metalVoxelsMasked > 0);

		// Ground-truth rigid transform T_true: small rotation (6 deg around Z, 4 deg around X) + translation (2.1, -1.4, 0.9)
		const deg6 = (6 * Math.PI) / 180;
		const R = [
			[Math.cos(deg6), -Math.sin(deg6), 0],
			[Math.sin(deg6), Math.cos(deg6), 0],
			[0, 0, 1],
		];
		const tTrue: Vec3 = [2.1, -1.4, 0.9];
		const tStlToCbct = rigidMatrix(R, tTrue);
		const tInv = invertRigidMatrix4x4(tStlToCbct);

		// Sample STL surface by taking CBCT points and transforming into STL coordinate frame via tInv
		const stlFlat = new Float32Array(cbctCloud.points.length * 3);
		const stlNorm = new Float32Array(cbctCloud.points.length * 3);
		for (let i = 0; i < cbctCloud.points.length; i++) {
			const pStl = applyMat4(tInv, cbctCloud.points[i]!);
			stlFlat[i * 3] = pStl[0];
			stlFlat[i * 3 + 1] = pStl[1];
			stlFlat[i * 3 + 2] = pStl[2];
			const n = cbctCloud.normals[i]!;
			stlNorm[i * 3] = n[0];
			stlNorm[i * 3 + 1] = n[1];
			stlNorm[i * 3 + 2] = n[2];
		}

		const prep = prepareStlCloudForIcp(stlFlat, stlNorm, 0.35, 4000);
		// Perturb initial landmarks slightly (0.4 mm noise) to test Kabsch + Trimmed ICP refinement
		const landmarksSrc = prep.points.slice(0, 3);
		const landmarksTgt: Vec3[] = landmarksSrc.map((p, idx) => {
			const exact = applyMat4(tStlToCbct, p);
			return [
				exact[0] + (idx === 0 ? 0.45 : -0.25),
				exact[1] - 0.3,
				exact[2] + 0.25,
			];
		});

		const icp = runTrimmedPointToPlaneIcp({
			sourcePoints: prep.points,
			targetPoints: cbctCloud.points,
			targetNormals: cbctCloud.normals,
			landmarksSrc,
			landmarksTgt,
			maxIterations: 25,
		});

		assert.ok(
			icp.rmsErrorMm < 0.8,
			`Expected RMS < 0.8mm, got ${icp.rmsErrorMm}`,
		);
		assert.ok(icp.durationMs < 300, `Expected ICP < 300ms, got ${icp.durationMs}ms`);
		assert.ok(icp.correspondenceRatio > 0.7);
	});

	it("Soft-tissue mucosa ray-triangle probe measures distance to jaw STL", () => {
		const jawTris = new Float32Array([
			0, 0, 12.4, 20, 0, 12.4, 0, 20, 12.4,
		]);
		const antTris = new Float32Array([
			0, 0, 19.5, 20, 0, 19.5, 0, 20, 19.5,
		]);
		const probe = probeStlMucosaAndInterocclusal({
			implantPlatformWorldMm: [4, 4, 10],
			axisCoronalUnit: [0, 0, 1],
			registeredJawStlTriangles: jawTris,
			antagonistStlTriangles: antTris,
		});
		assert.ok(probe.mucosaThicknessMm !== null);
		assert.ok(Math.abs((probe.mucosaThicknessMm ?? 0) - 2.4) < 0.05);
		assert.ok(Math.abs((probe.interocclusalClearanceMm ?? 0) - 9.5) < 0.05);
	});

	it("All-on-4/6 biomechanics computes AP-Spread, MUA 0/17/30, mental bypass & sleeve collision (MINE-25)", () => {
		const tilted45 = buildTiltedBypassImplantPreset({
			id: "imp-35",
			toothFdi: 35,
			platformMm: [18, 22, 10],
			tiltAngleDeg: 30,
			jaw: "mandible",
			side: "left",
		});
		const bio = evaluateMultiImplantBiomechanics({
			protocolType: "all_on_4",
			jaw: "mandible",
			implants: [
				{
					id: "imp-45",
					toothFdi: 45,
					brand: "Osstem",
					diameterMm: 4.0,
					lengthMm: 15,
					platformMm: [-20, 22, 10],
					apexMm: [-13, 16, -2],
					sleeveOffsetMm: 9,
					sleeveOuterDiameterMm: 5,
					sleeveHeightMm: 4.5,
					mucosaThicknessMm: 2.3,
					prostheticConnection: "conical_hex",
				},
				{
					id: "imp-42",
					toothFdi: 42,
					brand: "Osstem",
					diameterMm: 3.5,
					lengthMm: 11.5,
					platformMm: [-7, 8, 10],
					apexMm: [-7, 8, -1.5],
					sleeveOffsetMm: 9,
					sleeveOuterDiameterMm: 5,
					sleeveHeightMm: 4.5,
					prostheticConnection: "internal_hex",
				},
				{
					id: "imp-32",
					toothFdi: 32,
					brand: "Osstem",
					diameterMm: 3.5,
					lengthMm: 11.5,
					platformMm: [7, 8, 10],
					apexMm: [7, 8, -1.5],
					sleeveOffsetMm: 9,
					sleeveOuterDiameterMm: 5,
					sleeveHeightMm: 4.5,
					prostheticConnection: "conical_hex",
				},
				tilted45,
			],
		});

		assert.ok(Math.abs(bio.apSpreadMm - 14.0) < 0.2);
		assert.ok(bio.supportPolygonAreaMm2 > 150);
		assert.equal(bio.collisions.length, 0);
		assert.equal(bio.implants[0]?.recommendedMuaCollarMm, 3.0);

		const unregMua = autoRecommendMultiUnitAbutment(29, null, "internal_hex");
		assert.equal(unregMua.angleDeg, 30);
		assert.equal(unregMua.collarMm, null);
		assert.equal(unregMua.azimuthStepDeg, 30);

		// Force coronal sleeve collision (MINE-25): 2 converged implants whose sleeves overlap
		const collided = evaluateMultiImplantBiomechanics({
			protocolType: "custom_bridge",
			jaw: "mandible",
			implants: [
				{
					id: "c1",
					toothFdi: 44,
					brand: "Osstem",
					diameterMm: 3.5,
					lengthMm: 10,
					platformMm: [0, 0, 10],
					apexMm: [-4, 0, 0],
					sleeveOffsetMm: 9,
					sleeveOuterDiameterMm: 5,
					sleeveHeightMm: 4.5,
					prostheticConnection: "conical_hex",
				},
				{
					id: "c2",
					toothFdi: 43,
					brand: "Osstem",
					diameterMm: 3.5,
					lengthMm: 10,
					platformMm: [4.2, 0, 10],
					apexMm: [8.2, 0, 0],
					sleeveOffsetMm: 9,
					sleeveOuterDiameterMm: 5,
					sleeveHeightMm: 4.5,
					prostheticConnection: "conical_hex",
				},
			],
		});
		assert.equal(collided.passiveFitStatus, "collision_risk");
		assert.ok(collided.minSleeveClearanceMm < 0.5);

		// DENTE-GUIDE-v1 bundle export check
		const guide = buildSurgicalGuideLabBundle({
			studyId: "00000000-0000-7000-8000-000000000001",
			sleeveSystem: "DENTE-SLEEVE-5.0",
			implants: [tilted45],
		});
		assert.equal(guide.manifest.format, "DENTE-GUIDE-v1");
		assert.equal(guide.manifest.piiScrubbed, true);
		assert.ok(guide.stlBytes.byteLength > 84);
	});

	it("Sinus & GBR bounded flood-fill computes cm³, membrane, Underwood septa & PSA canal", () => {
		const width = 48;
		const height = 48;
		const depth = 48;
		const spacing = { x: 0.5, y: 0.5, z: 0.5 };
		const data = new Int16Array(width * height * depth).fill(-1000);

		// Create bounded maxillary cortical box around left sinus (x: 24..40, y: 16..32, z: 10..42)
		for (let z = 10; z <= 42; z++) {
			for (let y = 16; y <= 32; y++) {
				for (let x = 24; x <= 40; x++) {
					const idx = z * width * height + y * width + x;
					const isWall =
						x === 24 || x === 40 || y === 16 || y === 32 || z <= 16 || z === 42;
					if (isWall) {
						data[idx] = 650; // cortical bone
					} else if (z >= 17 && z <= 19) {
						data[idx] = 45; // 1.5mm normal Schneiderian membrane
					} else {
						data[idx] = -900; // sinus air
					}
				}
			}
		}
		// Add lateral-wall PSA artery notch at x=40, y=24, z=28
		data[28 * width * height + 24 * width + 40] = 40;
		data[27 * width * height + 24 * width + 40] = 650;
		data[29 * width * height + 24 * width + 40] = 650;

		const report = assessSinusAndGbrVolume({
			data,
			dims: { width, height, depth },
			spacing,
			side: "left",
			procedureType: "lateral_sinus_lift",
			seedWorldMm: [16, 12, 10],
			plannedLiftHeightMm: 10,
		});

		assert.ok(report.estimatedGraftVolumeCm3 > 0.1);
		assert.ok(
			Math.abs(
				report.recommendedMaterialVolumeCm3 -
					Number((report.estimatedGraftVolumeCm3 * 1.15).toFixed(3)),
			) < 0.01,
		);
		assert.equal(report.psaArteryDetected, true);
		assert.ok(report.schneiderianMembraneMm !== null);
		assert.equal(report.membraneStatus, "normal");
	});

	it("Endo PCA computes Gram-Schmidt root frame & detects GP beam hardening", () => {
		const width = 32;
		const height = 32;
		const depth = 40;
		const spacing = { x: 0.5, y: 0.5, z: 0.5 };
		const data = new Int16Array(width * height * depth).fill(200);
		for (let z = 6; z <= 34; z++) {
			for (let y = 14; y <= 18; y++) {
				for (let x = 14; x <= 18; x++) {
					data[z * width * height + y * width + x] =
						x === 16 && y === 16 ? 3500 : 1500;
				}
			}
		}

		const endo = computeEndoRootPcaFrame({
			data,
			dims: { width, height, depth },
			spacing,
			rootCenterMm: [8, 8, 10],
		});
		assert.equal(endo.axialSlices.length, 6);
		assert.equal(endo.beamHardeningFlag, true);
		assert.ok(Math.abs(endo.longAxisUnit[2]) > 0.9);
	});

	it("DICOM affine geometry handles non-orthogonal IOP, GantryTilt, scout filtering & missing slice warning", () => {
		const res = solveDicomAffineGeometry([
			{
				sliceIndex: 0,
				seriesInstanceUid: "scout-1",
				isScout: true,
				imageOrientationPatient: [1, 0, 0, 0, 1, 0],
				imagePositionPatient: [0, 0, 0],
				pixelSpacingMm: [1, 1],
				rows: 512,
				columns: 512,
			},
			{
				sliceIndex: 1,
				seriesInstanceUid: "cbct-main",
				imageOrientationPatient: [1, 0, 0, 0, 0.9659, 0.2588],
				imagePositionPatient: [0, 0, 0],
				pixelSpacingMm: [0.3, 0.3],
				gantryTiltDeg: 15,
				rows: 400,
				columns: 400,
			},
			{
				sliceIndex: 2,
				seriesInstanceUid: "cbct-main",
				imageOrientationPatient: [1, 0, 0, 0, 0.9659, 0.2588],
				imagePositionPatient: [0, -0.07764, 0.28977],
				pixelSpacingMm: [0.3, 0.3],
				gantryTiltDeg: 15,
				rows: 400,
				columns: 400,
			},
			{
				sliceIndex: 3,
				seriesInstanceUid: "cbct-main",
				imageOrientationPatient: [1, 0, 0, 0, 0.9659, 0.2588],
				imagePositionPatient: [0, -0.31056, 1.15908], // 3x gap -> missing slice!
				pixelSpacingMm: [0.3, 0.3],
				gantryTiltDeg: 15,
				rows: 400,
				columns: 400,
			},
		]);

		assert.equal(res.scoutExcludedCount, 1);
		assert.equal(res.selectedSeriesUid, "cbct-main");
		assert.equal(res.isNonOrthogonalIop, true);
		assert.equal(res.hasMissingSlices, true);
		assert.equal(res.gantryTiltDeg, 15);
	});
});
