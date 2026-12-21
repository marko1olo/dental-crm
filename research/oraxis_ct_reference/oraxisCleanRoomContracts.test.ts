import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	buildDicomIjkToWorldMatrix4x4,
	CANONICAL_3D_CEPH_LANDMARKS,
	computeBeerLambertAttenuation01,
	computeCrossSectionArcPositionsMm,
	computePercentileWindowLevel,
	computeToothMovementDelta,
	createDiagnosticJournalRing,
	DEFAULT_AIRWAY_ROI_OFFSETS,
	DEFAULT_PANO_CROSS_SECTION_CONFIG,
	isPointInsideOrientedAirwayBox,
	isSidecarGeometryCompatible,
	normalizeSagittalContourToSellaNasion,
	projectToSellaNasionBasis,
	samplePanoArchFrameAtArc,
	transformIjkToWorldMm,
	type CbctGeometryFingerprint,
	type OrientedAirwayRoiBox,
} from "./oraxisCleanRoomContracts";

describe("oraxisCleanRoomContracts — clean-room CBCT/Ceph contracts & formulas", () => {
	it("builds DICOM PS3.3 IJK->World matrix, transforms coordinates, and rejects mismatched series/geometry", () => {
		const m = buildDicomIjkToWorldMatrix4x4({
			originLpsMm: [-40, -50, -30],
			rowCosines: [1, 0, 0],
			colCosines: [0, 1, 0],
			spacingMm: [0.25, 0.25, 0.5],
		});
		assert.ok(m !== null);
		assert.deepEqual(transformIjkToWorldMm(m, [40, 80, 10]), [-30, -30, -25]);

		const base: CbctGeometryFingerprint = {
			seriesUid: "1.2.840.10008.1",
			shapeIjk: [400, 400, 300],
			matrixIjkToWorld4x4: m,
		};
		assert.equal(isSidecarGeometryCompatible(base, base).compatible, true);

		const wrongSeries: CbctGeometryFingerprint = { ...base, seriesUid: "1.2.840.10008.2" };
		assert.equal(isSidecarGeometryCompatible(base, wrongSeries).compatible, false);

		const wrongShape: CbctGeometryFingerprint = { ...base, shapeIjk: [400, 400, 301] };
		assert.equal(isSidecarGeometryCompatible(base, wrongShape).compatible, false);

		assert.equal(
			buildDicomIjkToWorldMatrix4x4({
				originLpsMm: [0, 0, 0],
				rowCosines: [0, 0, 0],
				colCosines: [0, 1, 0],
				spacingMm: [0.2, 0.2, 0.2],
			}),
			null,
		);
	});

	it("computes panoramic cross-section positions and local 2D arch tangent/normal frame", () => {
		const positions = computeCrossSectionArcPositionsMm(30, 80, {
			...DEFAULT_PANO_CROSS_SECTION_CONFIG,
			crossStepMm: 2,
			crossCount: 5,
		});
		assert.deepEqual(positions, [26, 28, 30, 32, 34]);

		const frame = samplePanoArchFrameAtArc(
			[
				[0, 0],
				[30, 0],
				[30, 40],
			],
			40,
		);
		assert.ok(frame !== null);
		assert.deepEqual(frame.centerMm, [30, 10]);
		assert.deepEqual(frame.tangentUnit, [0, 1]);
		assert.deepEqual(frame.buccalNormalUnit, [-1, 0]);
	});

	it("evaluates oriented 3D airway ROI box inclusion and Beer-Lambert DRR attenuation", () => {
		const roi: OrientedAirwayRoiBox = {
			frame: {
				originMm: [10, 20, 30],
				leftUnit: [1, 0, 0],
				anteriorUnit: [0, -1, 0],
				superiorUnit: [0, 0, 1],
			},
			...DEFAULT_AIRWAY_ROI_OFFSETS,
			referenceMode: "crosshair",
		};
		assert.equal(isPointInsideOrientedAirwayBox([10, 20, 30], roi), true);
		assert.equal(isPointInsideOrientedAirwayBox([31, 20, 30], roi), true);
		assert.equal(isPointInsideOrientedAirwayBox([35, 20, 30], roi), false);

		const airAtt = computeBeerLambertAttenuation01([-1000, -1000, -1000], 0.5);
		const waterAtt = computeBeerLambertAttenuation01([0, 0, 0, 0], 1.0);
		const boneAtt = computeBeerLambertAttenuation01([1200, 1200, 1200, 1200], 1.0);
		assert.equal(airAtt, 0);
		assert.ok(waterAtt > 0 && waterAtt < boneAtt && boneAtt <= 1);
	});

	it("projects landmarks and sagittal contour into Sella-Nasion basis and computes tooth delta", () => {
		assert.equal(CANONICAL_3D_CEPH_LANDMARKS.length, 21);
		const s: readonly [number, number] = [100, 100];
		const n: readonly [number, number] = [200, 100];
		assert.deepEqual(projectToSellaNasionBasis(s, s, n), [0, 0]);
		assert.deepEqual(projectToSellaNasionBasis(n, s, n), [1, 0]);
		assert.deepEqual(projectToSellaNasionBasis([100, 200], s, n), [0, 1]);

		// Facing-left regression: when N is left of S (ux < 0), +t MUST still point inferiorly (Y-down).
		const sLeft: readonly [number, number] = [200, 100];
		const nLeft: readonly [number, number] = [100, 100];
		assert.deepEqual(projectToSellaNasionBasis(sLeft, sLeft, nLeft), [0, 0]);
		assert.deepEqual(projectToSellaNasionBasis(nLeft, sLeft, nLeft), [1, 0]);
		assert.deepEqual(projectToSellaNasionBasis([150, 200], sLeft, nLeft), [0.5, 1]);

		const normalized = normalizeSagittalContourToSellaNasion([s, n, [150, 150]], s, n);
		assert.deepEqual(normalized, [
			[0, 0],
			[1, 0],
			[0.5, 0.5],
		]);

		const delta = computeToothMovementDelta(
			{ toothFdi: 11, crownCenterMm: [0, 0, 10], apexMm: [0, 0, 0], longAxisUnit: [0, 0, 1] },
			{ toothFdi: 11, crownCenterMm: [3, 4, 10], apexMm: [0, 0, 0], longAxisUnit: [0, 1, 0] },
		);
		assert.equal(delta.crownShiftMm, 5);
		assert.equal(delta.apexShiftMm, 0);
		assert.equal(delta.tipTorqueAngleDeg, 90);
	});

	it("computes percentile window/level and bounds diagnostic journal ring without crashing", () => {
		const sorted = Array.from({ length: 100 }, (_, i) => -500 + i * 25);
		const wl = computePercentileWindowLevel(sorted);
		assert.ok(wl !== null && wl.windowWidth > 0);
		assert.equal(computePercentileWindowLevel([10, 20]), null);

		const ring = createDiagnosticJournalRing(10);
		for (let i = 0; i < 15; i++) {
			ring.push("action", `step ${i}`);
		}
		const snap = ring.snapshot();
		assert.equal(snap.length, 10);
		assert.equal(snap[0]?.message, "step 5");
		ring.clear();
		assert.equal(ring.snapshot().length, 0);
	});
});
