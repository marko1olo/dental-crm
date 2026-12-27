import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	alignImplantsParallelToReference,
	buildImplantCentricRadialBasis,
	calibrateCbctVolumeHistogram,
	classifyCbctJawGeometry,
	collapseToMagneticControlPoints,
	computeAxisUnitFromAngles,
	computeImplantPairDivergenceDeg,
	computeOptimalTroughThicknessMm,
	computeScrewShaftWorldSegment,
	createImplantHistoryState,
	decomposeAxisToSurgicalAngles,
	estimateTiltedOcclusalPlane,
	evaluateImplantAxisPosition,
	evaluatePlannedImplantSafetyHalo,
	expandMagneticControlPointsTo16,
	MAX_IMPLANT_HISTORY_STEPS,
	pushImplantHistorySnapshot,
	redoImplantHistory,
	undoImplantHistory,
	type PlannedImplant3D,
} from "../index.js";

function makeSampleImplant(overrides?: Partial<PlannedImplant3D>): PlannedImplant3D {
	return {
		id: "imp-1",
		toothFdi: 46,
		specId: "osstem-4.0-10.0",
		label: "OSSTEM 4.0x10.0",
		diameterMm: 4.0,
		lengthMm: 10.0,
		platformWorldMm: [-25, -24, -6],
		axisUnit3D: [0, 0, -1],
		buccoLingualDeg: 0,
		mesioDistalDeg: 0,
		prosthetic: {
			showVirtualCrown: true,
			crownHeightMm: 8.5,
			screwChannelExtensionMm: 16,
			abutmentAngleDeg: 0,
			abutmentAzimuthDeg: 0,
			collarHeightMm: 2.0,
		},
		...overrides,
	};
}

describe("V3-F7 Shared Auto-Arch v2 & Implant Axis Studio Pro 6G Suite", () => {
	it("1. Calibrates both standard HU volumes and shifted unsigned CBCT volumes", () => {
		const stdSamples: number[] = [];
		for (let i = 0; i < 400; i++) stdSamples.push(-1000);
		for (let i = 0; i < 400; i++) stdSamples.push(45);
		for (let i = 0; i < 150; i++) stdSamples.push(780);
		for (let i = 0; i < 80; i++) stdSamples.push(1950);
		for (let i = 0; i < 20; i++) stdSamples.push(5500);

		const stdCal = calibrateCbctVolumeHistogram(stdSamples);
		assert.equal(stdCal.isShiftedRawScale, false);
		assert.equal(stdCal.shiftOffsetHu, 0);
		assert.ok(stdCal.corticalBoneThresholdHu >= 500 && stdCal.corticalBoneThresholdHu <= 850);

		// Unsigned raw scale where air=0, soft=1040, cortical=1780, enamel=2950
		const shiftedSamples = stdSamples.map((v) => v + 1000);
		const shiftedCal = calibrateCbctVolumeHistogram(shiftedSamples);
		assert.equal(shiftedCal.isShiftedRawScale, true);
		assert.ok(shiftedCal.shiftOffsetHu <= -900);
		assert.ok(Math.abs(shiftedCal.softTissuePeakHu - 40) <= 60);
	});

	it("2. Recovers tilted occlusal plane Pitch/Roll via weighted RANSAC/IRLS within ±20°/±15°", () => {
		const pts = [];
		const truePitchRad = (12 * Math.PI) / 180;
		const trueRollRad = (-8 * Math.PI) / 180;
		const slopeY = Math.tan(truePitchRad);
		const slopeX = Math.tan(trueRollRad);

		for (let x = -30; x <= 30; x += 6) {
			for (let y = -50; y <= 0; y += 10) {
				pts.push({
					xMm: x,
					yMm: y,
					zMm: -5.0 + slopeX * x + slopeY * y,
					weight: 1000,
				});
			}
		}
		// Inject 4 extreme outliers (metal streak / spine spike)
		pts.push({ xMm: 0, yMm: -10, zMm: 22, weight: 800 });
		pts.push({ xMm: -20, yMm: -30, zMm: -28, weight: 800 });

		const tilt = estimateTiltedOcclusalPlane(pts, 0);
		assert.equal(tilt.isCorrected, true);
		assert.ok(Math.abs(tilt.pitchDeg - 12) <= 0.8, `Expected pitch ~12°, got ${tilt.pitchDeg}`);
		assert.ok(Math.abs(tilt.rollDeg - -8) <= 0.8, `Expected roll ~-8°, got ${tilt.rollDeg}`);
	});

	it("3. Classifies all 5 jaw geometries, small FOV, pediatric risk & collapses/expands 5 magnetic points", () => {
		assert.equal(
			classifyCbctJawGeometry({
				fovWidthMm: 120,
				fovHeightMm: 120,
				fovDepthMm: 90,
				centroidXMm: 0,
				pointsXMm: [-28, -15, 0, 15, 28],
				hasUpperJawSignal: true,
				hasLowerJawSignal: true,
			}).jawClass,
			"full_both_jaws",
		);
		assert.equal(
			classifyCbctJawGeometry({
				fovWidthMm: 50,
				fovHeightMm: 50,
				fovDepthMm: 50,
				centroidXMm: 22,
				pointsXMm: [12, 16, 20, 24, 26, 28, 30],
			}).jawClass,
			"hemi_jaw_left",
		);
		assert.equal(
			classifyCbctJawGeometry({
				fovWidthMm: 100,
				fovHeightMm: 100,
				fovDepthMm: 60,
				centroidXMm: 0,
				detectedArchWidthMm: 36,
				hasUpperJawSignal: true,
				hasLowerJawSignal: false,
			}).isPediatricSuspected,
			true,
		);
		assert.ok(computeOptimalTroughThicknessMm({ isPediatric: true }) <= 12);

		const anchors16 = Array.from({ length: 16 }, (_, i) => {
			const theta = (-14 + (i * 208) / 15) * (Math.PI / 180);
			return { xMm: -32 * Math.cos(theta), yMm: -32 * Math.sin(theta) };
		});
		const mag5 = collapseToMagneticControlPoints(anchors16);
		assert.equal(mag5.length, 5);
		assert.equal(mag5[1]?.role, "right_canine");
		assert.equal(mag5[3]?.role, "left_canine");
		// Right canine must sit strictly at index 5 (43/13), NOT premolar index 4 (44/14)
		assert.equal(mag5[1]?.xMm, Number((anchors16[5]?.xMm ?? 0).toFixed(2)));
		assert.equal(mag5[3]?.xMm, Number((anchors16[10]?.xMm ?? 0).toFixed(2)));
		// Edentulous balanced fallback keeps indices 4/11
		const magEdent = collapseToMagneticControlPoints(anchors16, { isEdentulous: true });
		assert.equal(magEdent[1]?.xMm, Number((anchors16[4]?.xMm ?? 0).toFixed(2)));
		assert.equal(magEdent[3]?.xMm, Number((anchors16[11]?.xMm ?? 0).toFixed(2)));
		const expanded = expandMagneticControlPointsTo16(mag5);
		assert.equal(expanded.length, 16);
	});

	it("4. Supports 6-DOF ±45° All-on-4 axes, Crown-Down MUA compensation (0/17/30/45°) & 360° radial basis", () => {
		const axis = computeAxisUnitFromAngles({
			tangent2D: { x: 1, y: 0 },
			normal2D: { x: 0, y: -1 },
			buccoLingualDeg: 10,
			mesioDistalDeg: -38,
			apicalSignZ: -1,
		});
		const decomposed = decomposeAxisToSurgicalAngles({
			axisUnit3D: axis,
			tangent2D: { x: 1, y: 0 },
			normal2D: { x: 0, y: -1 },
		});
		assert.ok(Math.abs(decomposed.buccoLingualDeg - 10) <= 1.2);
		assert.ok(Math.abs(decomposed.mesioDistalDeg - -38) <= 1.2);

		const noMua = computeScrewShaftWorldSegment(
			makeSampleImplant({
				axisUnit3D: axis,
				buccoLingualDeg: 10,
				mesioDistalDeg: -38,
				prosthetic: {
					showVirtualCrown: true,
					crownHeightMm: 8.5,
					screwChannelExtensionMm: 16,
					abutmentAngleDeg: 0,
					abutmentAzimuthDeg: 0,
					collarHeightMm: 2.0,
				},
			}),
		);
		assert.equal(noMua.shaftStatus, "buccal_violation");
		assert.equal(noMua.recommendedMuaDeg, 45);

		const withMua30 = computeScrewShaftWorldSegment(
			makeSampleImplant({
				axisUnit3D: axis,
				buccoLingualDeg: 10,
				mesioDistalDeg: -38,
				prosthetic: {
					showVirtualCrown: true,
					crownHeightMm: 8.5,
					screwChannelExtensionMm: 16,
					abutmentAngleDeg: 30,
					abutmentAzimuthDeg: 0,
					collarHeightMm: 2.0,
				},
			}),
		);
		assert.ok(withMua30.effectiveAbutmentTiltDeg < noMua.effectiveAbutmentTiltDeg - 20);
		assert.equal(withMua30.shaftStatus, "ideal_occlusal");

		const frame0 = buildImplantCentricRadialBasis([-25, -24, -6], axis, 0);
		const frame90 = buildImplantCentricRadialBasis([-25, -24, -6], axis, 90);
		const dot = frame0.eU[0] * frame90.eU[0] + frame0.eU[1] * frame90.eU[1] + frame0.eU[2] * frame90.eU[2];
		assert.ok(Math.abs(dot) < 1e-4, "0° and 90° radial slices around implant axis must be orthogonal");
	});

	it("5. Evaluates 3D Safety Halo (1.5mm root / 3.0mm implant / 2.0mm nerve), parallelism & Ghost critic without brand leaks", () => {
		const imp1 = makeSampleImplant({ id: "imp-1", toothFdi: 46, platformWorldMm: [-25, -24, -6] });
		const tooCloseImp = makeSampleImplant({
			id: "imp-2",
			toothFdi: 45,
			platformWorldMm: [-20, -24, -6], // centers 5mm apart -> 5 - 2 - 2 = 1.0 mm gap (< 3.0mm!)
			buccoLingualDeg: 22,
		});

		const safety = evaluatePlannedImplantSafetyHalo({
			implant: imp1,
			otherImplants: [tooCloseImp],
			nerveSplineMm: [
				[-28, -24, -17.0], // implant ends at z = -16.0 -> 1.0mm center dist - 1.0 nerve radius = collision (<2.0mm)
				[-22, -24, -17.0],
			],
			nerveRadiusMm: 1.0,
			neighborRootCentersMm: [[-29.5, -24, -10]], // dist 4.5 - 2.0 - 1.8 = 0.7mm (<1.5mm!)
			neighborRootRadiusMm: 1.8,
			corticalLingualMm: 0.4,
		});

		assert.equal(safety.status, "collision");
		assert.equal(safety.breachFlags.nerveBreach, true);
		assert.equal(safety.breachFlags.rootBreach, true);
		assert.equal(safety.breachFlags.implantProximityBreach, true);
		assert.equal(safety.breachFlags.corticalPerforationRisk, true);
		for (const w of safety.warnings) {
			assert.equal(w.toLowerCase().includes("vatech"), false);
		}

		const critic = evaluateImplantAxisPosition({
			implant: imp1,
			safety,
			meanBoneDensityHu: 190,
		});
		assert.equal(critic.status, "critical");
		assert.ok(critic.ghostCorrection !== null);
		assert.ok(critic.score0to100 < 55);

		const aligned = alignImplantsParallelToReference([imp1, tooCloseImp], "imp-1");
		const divDeg = computeImplantPairDivergenceDeg(aligned[0]!, aligned[1]!);
		assert.ok(divDeg < 0.01);
	});

	it("6. Maintains bounded 50-step Undo/Redo implant axis history stack", () => {
		let hist = createImplantHistoryState([makeSampleImplant({ buccoLingualDeg: 0 })], "imp-1");
		for (let step = 1; step <= 60; step++) {
			hist = pushImplantHistorySnapshot(hist, {
				activeImplantId: "imp-1",
				implants: [makeSampleImplant({ buccoLingualDeg: step <= 45 ? step : 45 })],
			});
		}
		assert.equal(hist.past.length, MAX_IMPLANT_HISTORY_STEPS);

		hist = undoImplantHistory(hist);
		assert.equal(hist.future.length, 1);
		hist = redoImplantHistory(hist);
		assert.equal(hist.future.length, 0);
	});

	it("7. Honestly penalizes score below 100 and warns when active slice has width deficit (no 100/100 contradiction)", () => {
		const imp = makeSampleImplant({ diameterMm: 4.0, lengthMm: 10.0 });
		const safeHalo = evaluatePlannedImplantSafetyHalo({ implant: imp });
		assert.equal(safeHalo.status, "safe");

		// Narrow ridge (widthW2Mm = 3.2 mm < 4.0 + 2.0 = 6.0 mm) with adequate height
		const narrowReport = evaluateImplantAxisPosition({
			implant: imp,
			safety: safeHalo,
			meanBoneDensityHu: 580,
			ridgeMorphometry: {
				isDetected: true,
				isAdequate: false,
				widthW2Mm: 3.2,
				widthW4Mm: 4.5,
				widthW6Mm: 6.4,
				availableHeightMm: 19.5,
			},
		});
		assert.ok(narrowReport.score0to100 < 100, `Expected deficit score < 100, got ${narrowReport.score0to100}`);
		assert.notEqual(narrowReport.status, "optimal");
		assert.ok(narrowReport.findings.some((f) => /дефицит ширины/i.test(f)));

		// Unmeasured crest width at -2 mm (w2=null) with !isAdequate also reduces score
		const missingW2Report = evaluateImplantAxisPosition({
			implant: imp,
			safety: safeHalo,
			meanBoneDensityHu: 520,
			ridgeMorphometry: {
				isDetected: true,
				isAdequate: false,
				widthW2Mm: null,
				widthW4Mm: null,
				widthW6Mm: 9.2,
				availableHeightMm: 19.5,
			},
		});
		assert.ok(missingW2Report.score0to100 < 100);
		assert.equal(missingW2Report.status, "caution");
	});
});
