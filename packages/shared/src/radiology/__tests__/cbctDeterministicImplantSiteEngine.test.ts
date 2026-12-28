import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	DETERMINISTIC_APICAL_RESERVE_MM,
	DETERMINISTIC_CORTICAL_WALL_RESERVE_MM,
	DETERMINISTIC_INTER_IMPLANT_CLEARANCE_MM,
	DETERMINISTIC_ROOT_CLEARANCE_MM,
	evaluateDeterministicImplantSite,
	type ImplantSiteLocalBasis,
	type VoxelGridVolume3D,
} from "../cbctDeterministicImplantSiteEngine.js";

const STD_BASIS: ImplantSiteLocalBasis = {
	tangent: { x: 1, y: 0, z: 0 },
	buccalNormal: { x: 0, y: 1, z: 0 },
	upVector: { x: 0, y: 0, z: 1 },
};

/** Builds a synthetic 3D HU ridge block centered at (0, 0) along Z with cortical outer walls. */
function makeRidgeSampler(params: {
	readonly halfWidthMm: number;
	readonly corticalMm: number;
	readonly zMinMm: number;
	readonly zMaxMm: number;
	readonly cancellousHu?: number;
	readonly corticalHu?: number;
	readonly boundBoxHalfXY?: number;
	readonly boundBoxHalfZ?: number;
}): (x: number, y: number, z: number) => number | null {
	const cancHu = params.cancellousHu ?? 520;
	const cortHu = params.corticalHu ?? 980;
	const boxXY = params.boundBoxHalfXY ?? 20;
	const boxZ = params.boundBoxHalfZ ?? 25;

	return (x: number, y: number, z: number): number | null => {
		if (Math.abs(x) > boxXY || Math.abs(y) > boxXY || Math.abs(z) > boxZ) {
			return null;
		}
		if (z < params.zMinMm || z > params.zMaxMm) {
			return -1000;
		}
		const absY = Math.abs(y);
		if (absY > params.halfWidthMm) {
			return -1000;
		}
		if (absY >= params.halfWidthMm - params.corticalMm) {
			return cortHu;
		}
		return cancHu;
	};
}

describe("cbctDeterministicImplantSiteEngine — 3D HU phantom geometry & reserves", () => {
	it("computes sufficient mandibular 12x8 mm ridge with exact 2.0 mm apical & 1.0 mm cortical reserves", () => {
		const res = evaluateDeterministicImplantSite({
			jaw: "mandible",
			siteCenterMm: { x: 0, y: 0, z: 0 },
			basis: STD_BASIS,
			getHuAtMm: makeRidgeSampler({
				halfWidthMm: 5.0, // 10.0 mm raw buccolingual width -> 8.0 mm after 2 x 1.0 mm cortical reserve
				corticalMm: 1.5,
				zMinMm: -15,
				zMaxMm: 2,
			}),
			iacOrSinusBoundaryMm: { x: 0, y: 0, z: -14 }, // 14.0 mm raw -> 12.0 mm after 2.0 mm apical reserve
			adjacentRootPointsMm: [
				{ x: -7.0, y: 0, z: 0 }, // dist 7.0 - rImplant 2.0 - rRoot 1.5 = 3.5 mm >= 1.5 mm
				{ x: 7.5, y: 0, z: 0 },
			],
			plannedImplantDiameterMm: 4.0,
		});

		assert.equal(DETERMINISTIC_APICAL_RESERVE_MM, 2.0);
		assert.equal(DETERMINISTIC_CORTICAL_WALL_RESERVE_MM, 1.0);
		assert.equal(DETERMINISTIC_ROOT_CLEARANCE_MM, 1.5);
		assert.equal(DETERMINISTIC_INTER_IMPLANT_CLEARANCE_MM, 3.0);

		assert.equal(res.rawHeightToBoundaryMm, 14.0);
		assert.equal(res.availableHeightMm, 12.0);
		assert.equal(res.rawBuccolingualWidthMm, 10.0);
		assert.equal(res.availableBuccolingualWidthMm, 8.0);
		assert.equal(res.minRootClearanceMm, 3.5);
		assert.equal(res.mesiodistalClearanceMm, 3.5);
		assert.equal(res.siteQuality, "sufficient");
		assert.equal(res.augmentationConsideration, "none");
		assert.ok(res.measuredMeanHu !== null && res.measuredMeanHu >= 500 && res.measuredMeanHu <= 980);
		// Discrete sampling at 0.25 mm steps inside [3.5..5.0] hits 7 points (3.50..5.00 inclusive = 1.75 mm).
		assert.equal(res.corticalThicknessMm, 1.75);
		assert.equal(res.advisoryOnly, true);
		assert.equal(res.requiresDoctorConfirmation, true);
		assert.deepEqual(res.proposedAxis?.entryPointMm, { x: 0, y: 0, z: 0 });
		assert.deepEqual(res.proposedAxis?.apexPointMm, { x: 0, y: 0, z: -12 });
		assert.equal(res.proposedAxis?.tiltDegFromOcclusalNormal, 0);
	});

	it("detects thin maxillary sinus floor (raw 6 mm -> avail 4.0 mm => closed_sinus; raw 4.5 mm -> avail 2.5 mm => open_sinus)", () => {
		const closedRes = evaluateDeterministicImplantSite({
			jaw: "maxilla",
			siteCenterMm: { x: 0, y: 0, z: 0 },
			basis: STD_BASIS,
			getHuAtMm: makeRidgeSampler({
				halfWidthMm: 4.5,
				corticalMm: 1.0,
				zMinMm: -2,
				zMaxMm: 8,
			}),
			iacOrSinusBoundaryMm: { x: 0, y: 0, z: 6.0 }, // 6.0 - 2.0 = 4.0 mm available
		});
		assert.equal(closedRes.availableHeightMm, 4.0);
		assert.equal(closedRes.siteQuality, "deficient");
		assert.equal(closedRes.augmentationConsideration, "closed_sinus");

		const openRes = evaluateDeterministicImplantSite({
			jaw: "maxilla",
			siteCenterMm: { x: 0, y: 0, z: 0 },
			basis: STD_BASIS,
			getHuAtMm: makeRidgeSampler({
				halfWidthMm: 4.5,
				corticalMm: 1.0,
				zMinMm: -2,
				zMaxMm: 8,
			}),
			iacOrSinusBoundaryMm: { x: 0, y: 0, z: 4.5 }, // 4.5 - 2.0 = 2.5 mm available (< 3.0 -> open_sinus)
		});
		assert.equal(openRes.availableHeightMm, 2.5);
		assert.equal(openRes.siteQuality, "deficient");
		assert.equal(openRes.augmentationConsideration, "open_sinus");
	});

	it("detects narrow ridge (raw 6.0 mm -> 4.0 mm available after 2x1 mm reserve => deficient + gbr) and very narrow ridge => ridge_split", () => {
		const narrowRes = evaluateDeterministicImplantSite({
			jaw: "mandible",
			siteCenterMm: { x: 0, y: 0, z: 0 },
			basis: STD_BASIS,
			getHuAtMm: makeRidgeSampler({
				halfWidthMm: 3.0, // raw 6.0 mm - 2.0 = 4.0 mm available
				corticalMm: 1.0,
				zMinMm: -15,
				zMaxMm: 2,
			}),
			iacOrSinusBoundaryMm: { x: 0, y: 0, z: -12 },
		});
		assert.equal(narrowRes.rawBuccolingualWidthMm, 6.0);
		assert.equal(narrowRes.availableBuccolingualWidthMm, 4.0);
		assert.equal(narrowRes.siteQuality, "deficient");
		assert.equal(narrowRes.augmentationConsideration, "gbr");

		const knifeEdge = evaluateDeterministicImplantSite({
			jaw: "mandible",
			siteCenterMm: { x: 0, y: 0, z: 0 },
			basis: STD_BASIS,
			getHuAtMm: makeRidgeSampler({
				halfWidthMm: 2.0, // raw 4.0 mm - 2.0 = 2.0 mm available (< 2.5 -> ridge_split)
				corticalMm: 0.75,
				zMinMm: -15,
				zMaxMm: 2,
			}),
			iacOrSinusBoundaryMm: { x: 0, y: 0, z: -12 },
		});
		assert.equal(knifeEdge.availableBuccolingualWidthMm, 2.0);
		assert.equal(knifeEdge.augmentationConsideration, "ridge_split");
	});

	it("enforces exact boundary of 2.0 mm IAC reserve (raw 10.0 -> avail 8.0 sufficient vs raw 9.9 -> avail 7.9 borderline)", () => {
		const sampler = makeRidgeSampler({
			halfWidthMm: 4.5,
			corticalMm: 1.0,
			zMinMm: -15,
			zMaxMm: 2,
		});
		const exactOk = evaluateDeterministicImplantSite({
			jaw: "mandible",
			siteCenterMm: { x: 0, y: 0, z: 0 },
			basis: STD_BASIS,
			getHuAtMm: sampler,
			iacOrSinusBoundaryMm: { x: 0, y: 0, z: -10.0 },
		});
		assert.equal(exactOk.availableHeightMm, 8.0);
		assert.equal(exactOk.siteQuality, "sufficient");

		const justBelow = evaluateDeterministicImplantSite({
			jaw: "mandible",
			siteCenterMm: { x: 0, y: 0, z: 0 },
			basis: STD_BASIS,
			getHuAtMm: sampler,
			iacOrSinusBoundaryMm: { x: 0, y: 0, z: -9.9 },
		});
		assert.equal(justBelow.availableHeightMm, 7.9);
		assert.equal(justBelow.siteQuality, "borderline");

		const hardNearCanal = evaluateDeterministicImplantSite({
			jaw: "mandible",
			siteCenterMm: { x: 0, y: 0, z: 0 },
			basis: STD_BASIS,
			getHuAtMm: sampler,
			iacOrSinusBoundaryMm: { x: 0, y: 0, z: -1.9 },
		});
		assert.equal(hardNearCanal.availableHeightMm, 0);
		assert.equal(hardNearCanal.siteQuality, "deficient");
		assert.equal(hardNearCanal.proposedAxis, null);
	});

	it("checks mesiodistal root clearance (1.5 mm) and inter-implant clearance (3.0 mm) plus antagonist tilt", () => {
		const res = evaluateDeterministicImplantSite({
			jaw: "mandible",
			siteCenterMm: { x: 0, y: 0, z: 0 },
			basis: STD_BASIS,
			getHuAtMm: makeRidgeSampler({
				halfWidthMm: 4.5,
				corticalMm: 1.0,
				zMinMm: -15,
				zMaxMm: 2,
			}),
			iacOrSinusBoundaryMm: { x: 0, y: 0, z: -12 },
			adjacentRootPointsMm: [{ x: 4.9, y: 0, z: 0 }], // 4.9 - 2.0 - 1.5 = 1.4 mm < 1.5 mm
			adjacentImplantsMm: [{ centerMm: { x: -6.8, y: 0, z: 0 }, diameterMm: 4.0 }], // 6.8 - 2.0 - 2.0 = 2.8 mm < 3.0 mm
			antagonistTargetMm: { x: 0, y: Math.tan((10 * Math.PI) / 180) * 10, z: 10 },
		});

		assert.equal(res.minRootClearanceMm, 1.4);
		assert.equal(res.minInterImplantClearanceMm, 2.8);
		assert.equal(res.mesiodistalClearanceMm, 1.4);
		assert.equal(res.siteQuality, "borderline");
		assert.ok(res.warningsRu.length >= 2);
		assert.ok(res.proposedAxis !== null);
		assert.ok(Math.abs((res.proposedAxis?.tiltDegFromOcclusalNormal ?? 0) - 10) < 0.25);
	});

	it("returns honest null / unmeasurable on missing boundary, missing HU volume, or degenerate basis (never fabricates D2)", () => {
		const missingAll = evaluateDeterministicImplantSite({
			jaw: "mandible",
			siteCenterMm: { x: 0, y: 0, z: 0 },
			basis: STD_BASIS,
		});
		assert.equal(missingAll.siteQuality, "unmeasurable");
		assert.equal(missingAll.availableHeightMm, null);
		assert.equal(missingAll.availableBuccolingualWidthMm, null);
		assert.equal(missingAll.measuredMeanHu, null);
		assert.equal(missingAll.corticalThicknessMm, null);
		assert.equal(missingAll.proposedAxis, null);
		assert.equal(JSON.stringify(missingAll).includes("D2"), false);

		const degenerateBasis = evaluateDeterministicImplantSite({
			jaw: "mandible",
			siteCenterMm: { x: 0, y: 0, z: 0 },
			basis: {
				tangent: { x: 1, y: 0, z: 0 },
				buccalNormal: { x: 1, y: 0, z: 0 },
				upVector: { x: 0, y: 0, z: 1 },
			},
			getHuAtMm: makeRidgeSampler({ halfWidthMm: 4, corticalMm: 1, zMinMm: -12, zMaxMm: 2 }),
			iacOrSinusBoundaryMm: { x: 0, y: 0, z: -10 },
		});
		assert.equal(degenerateBasis.siteQuality, "unmeasurable");
		assert.ok(degenerateBasis.unmeasurableReasons.includes("degenerate_local_basis"));
	});

	it("supports typed 3D voxel grid volumes via VoxelGridVolume3D (trilinear sampling)", () => {
		const dims: [number, number, number] = [21, 21, 21];
		const spacingMm: [number, number, number] = [1, 1, 1];
		const originMm: [number, number, number] = [-10, -10, -15];
		const data = new Int16Array(dims[0] * dims[1] * dims[2]).fill(-1000);
		for (let k = 0; k < dims[2]; k += 1) {
			const z = originMm[2] + k * spacingMm[2];
			if (z < -13 || z > 2) continue;
			for (let j = 0; j < dims[1]; j += 1) {
				const y = originMm[1] + j * spacingMm[1];
				if (Math.abs(y) > 4.0) continue;
				const hu = Math.abs(y) >= 3.0 ? 950 : 480;
				for (let i = 0; i < dims[0]; i += 1) {
					data[k * dims[0] * dims[1] + j * dims[0] + i] = hu;
				}
			}
		}
		const volume: VoxelGridVolume3D = { data, dimensions: dims, spacingMm, originMm };
		const res = evaluateDeterministicImplantSite({
			jaw: "mandible",
			siteCenterMm: { x: 0, y: 0, z: 0 },
			basis: STD_BASIS,
			volume,
			iacOrSinusBoundaryMm: { x: 0, y: 0, z: -12 },
			probeStepMm: 0.5,
		});
		assert.equal(res.availableHeightMm, 10.0);
		assert.ok(res.availableBuccolingualWidthMm !== null && res.availableBuccolingualWidthMm >= 5.5);
		assert.equal(res.siteQuality, "sufficient");
		assert.ok(res.measuredMeanHu !== null && res.measuredMeanHu > 400);
	});
});
