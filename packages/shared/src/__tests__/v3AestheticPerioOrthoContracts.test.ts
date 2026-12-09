import assert from "node:assert/strict";
import test from "node:test";
import {
	applyFillEmptyPerioNorm,
	buildSepaProbingRoute,
	canAccessGnathologyModule,
	computeCalibrationMmPerPx,
	computePerioHealingDelta,
	computeSnSuperpositionTransform,
	evaluateIprSafety,
	generateAnteriorDsdFrames,
	hammingDistanceHex64,
	parsePerioVoiceChunk,
	type PerioToothRecord,
} from "../index.js";

function makeBlankPerioTooth(toothNumber: number, isMissing = false, isImplant = false): PerioToothRecord {
	const blankSite = {
		probingDepthMm: 0,
		gingivalMarginMm: 0,
		bleedingOnProbing: false,
		plaque: false,
		suppuration: false,
		calculus: false,
	};
	return {
		toothNumber,
		isMissing,
		isImplant,
		mobility: 0,
		furcation: 0,
		distoBuccal: { ...blankSite },
		midBuccal: { ...blankSite },
		mesioBuccal: { ...blankSite },
		distoLingual: { ...blankSite },
		midLingual: { ...blankSite },
		mesioLingual: { ...blankSite },
	};
}

test("SEPA probing route skips missing/pontics but NEVER skips implants", () => {
	const route = buildSepaProbingRoute([
		{ toothNumber: 18, isMissing: true },
		{ toothNumber: 17, isMissing: false, isImplant: true },
		{ toothNumber: 16, isPontic: true },
		{ toothNumber: 11, isMissing: false },
	]);
	const teeth18 = route.filter((s) => s.toothNumber === 18);
	const teeth16 = route.filter((s) => s.toothNumber === 16);
	const teeth17 = route.filter((s) => s.toothNumber === 17);

	assert.equal(teeth18.length, 0, "Missing tooth 18 must be skipped");
	assert.equal(teeth16.length, 0, "Pontic tooth 16 must be skipped");
	assert.equal(teeth17.length, 2, "Implant 17 must be visited on both buccal and lingual");
	assert.equal(teeth17[0]?.targetKind, "implant_sulcus");
	assert.equal(route[0]?.toothNumber, 17);
	assert.equal(route[0]?.aspect, "buccal");
});

test("Zero-token Russian voice parser handles triplets, glued STT, pathology flags, and fill_empty_only", () => {
	const cmds = parsePerioVoiceChunk("зуб 36 три-два-четыре кровит налет рецессия 2 дальше 324 имплант");
	assert.equal(cmds[0]?.type, "jump_tooth");
	if (cmds[0]?.type === "jump_tooth") assert.equal(cmds[0].toothNumber, 36);
	assert.deepEqual(cmds[1], { type: "set_triplet_depths", depths: [3, 2, 4] });
	assert.deepEqual(cmds[2], { type: "set_bop", value: true });
	assert.deepEqual(cmds[3], { type: "set_plaque", value: true });
	assert.deepEqual(cmds[4], { type: "set_recession", recessionMm: 2 });
	assert.deepEqual(cmds[5], { type: "next_tooth" });
	assert.deepEqual(cmds[6], { type: "set_triplet_depths", depths: [3, 2, 4] });
	assert.deepEqual(cmds[7], { type: "mark_implant" });

	const diseased = makeBlankPerioTooth(16);
	diseased.midBuccal.probingDepthMm = 6;
	diseased.midBuccal.bleedingOnProbing = true;
	const untouched = makeBlankPerioTooth(15);
	const normalized = applyFillEmptyPerioNorm([diseased, untouched]);
	assert.equal(normalized[0]?.midBuccal.probingDepthMm, 6, "Already charted pocket must stay 6mm");
	assert.equal(normalized[1]?.midBuccal.probingDepthMm, 2, "Empty tooth must fill to 2mm norm");
});

test("Healing delta, DSD golden ratios, S-N superposition, IPR safety, dHash, and 8n gnatho isolation", () => {
	const delta = computePerioHealingDelta([
		{
			snapshotId: "01950000-0000-7000-8000-000000000001",
			recordedAt: "2026-01-10T10:00:00Z",
			status: "closed",
			captureMode: "voice_stream",
			bopPercent: 48.5,
			plaqueIndexPercent: 60.0,
			piScore: 60.0,
			meanPocketDepthMm: 4.1,
			maxPocketDepthMm: 7,
			pocketGte5Count: 14,
			recessionGte3Count: 2,
			mobilityCount: 1,
			recallRecommendedAt: null,
			showcasePublished: false,
		},
		{
			snapshotId: "01950000-0000-7000-8000-000000000002",
			recordedAt: "2026-04-10T10:00:00Z",
			status: "closed",
			captureMode: "voice_stream",
			bopPercent: 14.0,
			plaqueIndexPercent: 22.0,
			piScore: 22.0,
			meanPocketDepthMm: 2.6,
			maxPocketDepthMm: 4,
			pocketGte5Count: 2,
			recessionGte3Count: 2,
			mobilityCount: 0,
			recallRecommendedAt: "2026-07-10T10:00:00Z",
			showcasePublished: true,
		},
	]);
	assert.equal(delta.bopDeltaPct, -34.5);
	assert.equal(delta.pocketGte5DeltaCount, -12);

	const dsdFrames = generateAnteriorDsdFrames(
		{
			midlineXRatio: 0.5,
			cervicalLineYRatio: 0.42,
			smileArcSagRatio: 0.03,
			anteriorArchWidthRatio: 0.4,
			widthToHeightRatio: 0.8,
			calibrationKnownMm: 11,
		},
		"natural",
	);
	assert.equal(dsdFrames.length, 6);
	const central = dsdFrames.find((f) => f.fdiTooth === 11);
	const lateral = dsdFrames.find((f) => f.fdiTooth === 12);
	assert.ok(central && lateral);
	const goldenRatio = central.widthRatio / lateral.widthRatio;
	assert.ok(Math.abs(goldenRatio - 1.618) < 0.002);

	const mmPerPx = computeCalibrationMmPerPx(
		{ xRatio: 0.4, yRatio: 0.5 },
		{ xRatio: 0.5, yRatio: 0.5 },
		1000,
		1000,
		10,
	);
	assert.equal(mmPerPx, 0.1);

	const sup = computeSnSuperpositionTransform(
		{ S: { xRatio: 0.3, yRatio: 0.3 }, N: { xRatio: 0.6, yRatio: 0.25 } },
		{ S: { xRatio: 0.35, yRatio: 0.35 }, N: { xRatio: 0.65, yRatio: 0.3 } },
	);
	assert.equal(sup.rotateDeg, 0);
	assert.ok(Math.abs(sup.translateXRatio - -0.05) < 0.0001);

	const iprWarn = evaluateIprSafety([
		{ pair: "31-41", mm: 0.6 },
		{ pair: "32-31", mm: 0.25 },
	]);
	assert.equal(iprWarn.totalMm, 0.85);
	assert.equal(iprWarn.hasExcessSiteWarning, true);

	assert.equal(hammingDistanceHex64("ffffffffffffffff", "fffffffffffffff0"), 4);

	assert.equal(
		canAccessGnathologyModule({ clinicMode: "solo_doctor", staffRole: "head_doctor" }),
		false,
	);
	assert.equal(
		canAccessGnathologyModule({ clinicMode: "small_clinic", staffRole: "therapist", gnathologyEnabled: true }),
		false,
	);
	assert.equal(
		canAccessGnathologyModule({ clinicMode: "small_clinic", staffRole: "doctor", specialty: "orthodontics" }),
		true,
	);
});
