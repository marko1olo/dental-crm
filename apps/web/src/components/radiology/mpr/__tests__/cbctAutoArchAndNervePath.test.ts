import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CbctVoxelVolume, Point3D } from "../../cbctMprMath";
import {
	calibrateVolumeFromCbct,
	autoDetectDentalArch,
} from "../../cbctAutoArchEngine";
import { findOcclusalZPlane } from "../../autoArch/occlusalZPlaneDetector";
import { extractAxialMIPSlab } from "../../autoArch/axialMipExtractor";
import {
	computeJawCenter,
	rayTraceRidgeRadiusDetailed,
} from "../../autoArch/polarRayTracer";
import {
	traceSingleArcPointsMm,
	analyzeSingleArcPcaGeometry,
} from "../../autoArch/singleArcPcaTracer";
import {
	smoothCatmullRom3D,
	traceMandibularCanalAutoPath,
} from "../cbctNerveAutoPath";
import { CbctNerveSidebarSection } from "../CbctNerveSidebarSection";
import { buildVolumeFromDicomBuffers } from "../../realDicomVolumeLoader";

function createTestVolume(
	width: number,
	height: number,
	depth: number,
	spacingMm: { x: number; y: number; z: number },
	originMm: Point3D,
	fillHu: number,
	options?: { isCalibrated?: boolean | undefined },
): CbctVoxelVolume {
	const data = new Int16Array(width * height * depth).fill(fillHu);
	return {
		id: "test-cbct-w3b",
		dimensions: { width, height, depth },
		spacingMm,
		originMm,
		physicalSizeMm: {
			x: width * spacingMm.x,
			y: height * spacingMm.y,
			z: depth * spacingMm.z,
		},
		data,
		minHU: fillHu,
		maxHU: fillHu,
		isDisposed: false,
		...(options?.isCalibrated !== undefined ? { isCalibrated: options.isCalibrated } : {}),
	};
}

function setVoxel(vol: CbctVoxelVolume, x: number, y: number, z: number, hu: number): void {
	if (!vol.data) return;
	const { width, height, depth } = vol.dimensions;
	if (x < 0 || x >= width || y < 0 || y >= height || z < 0 || z >= depth) return;
	vol.data[z * width * height + y * width + x] = hu;
}

/**
 * Generates a synthetic bone block (+700 HU) with outer cortical shells (+1100 HU)
 * and a smoothly curved mandibular canal (-100 HU, radius 1.5 mm) between A and B.
 */
function buildCurvedCanalVolume(huShift = 0, isCalibrated = true): {
	volume: CbctVoxelVolume;
	startMm: Point3D;
	endMm: Point3D;
	trueCenterAtX: (xMm: number) => Point3D;
} {
	const width = 48;
	const height = 28;
	const depth = 28;
	const spacing = { x: 1.0, y: 1.0, z: 1.0 };
	const origin = { x: 0, y: 0, z: 0 };
	const vol = createTestVolume(width, height, depth, spacing, origin, 700 + huShift, {
		isCalibrated,
	});

	const trueCenterAtX = (xMm: number): Point3D => {
		const t = (xMm - 6) / 36; // 0..1 across x=[6..42]
		const clamped = Math.max(0, Math.min(1, t));
		const y = 14 + Math.sin(clamped * Math.PI) * 7.0;
		const z = 14 - Math.sin(clamped * Math.PI) * 6.0;
		return { x: xMm, y, z };
	};

	const canalRadiusMm = 1.6;
	for (let z = 0; z < depth; z++) {
		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				// Cortical outer wall shell at block borders
				if (y <= 1 || y >= height - 2 || z <= 1 || z >= depth - 2) {
					setVoxel(vol, x, y, z, 1100 + huShift);
				}
				const c = trueCenterAtX(x);
				const dist = Math.hypot(y - c.y, z - c.z);
				if (x >= 4 && x <= 44) {
					if (dist <= canalRadiusMm) {
						setVoxel(vol, x, y, z, -100 + huShift);
					} else if (dist <= canalRadiusMm + 1.0) {
						setVoxel(vol, x, y, z, 1050 + huShift);
					}
				}
			}
		}
	}

	const startMm = trueCenterAtX(6);
	const endMm = trueCenterAtX(42);
	const minHU = -100 + huShift;
	const maxHU = 1100 + huShift;
	return {
		volume: { ...vol, minHU, maxHU },
		startMm,
		endMm,
		trueCenterAtX,
	};
}

function readManifestSlices(manifestPath: string): string[] | null {
	const raw: unknown = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
	if (typeof raw !== "object" || raw === null || !("slices" in raw)) return null;
	const slicesVal = raw.slices;
	if (!Array.isArray(slicesVal)) return null;
	const out: string[] = [];
	for (const entry of slicesVal) {
		if (typeof entry === "string") out.push(entry);
	}
	return out.length > 0 ? out : null;
}

describe("CBCT-W3B: autoArch calibration, small FOV, and 3D mandibular canal auto-path", () => {
	it("traces curved 3D mandibular canal inside calibrated bone block without cutting straight across bone", () => {
		const { volume, startMm, endMm, trueCenterAtX } = buildCurvedCanalVolume(0, true);
		const straightChordMm = Math.hypot(
			endMm.x - startMm.x,
			endMm.y - startMm.y,
			endMm.z - startMm.z,
		);

		const res = traceMandibularCanalAutoPath({
			volume,
			startMm,
			endMm,
			paddingMm: 10,
			maxControlPoints: 10,
		});

		assert.equal(res.ok, true);
		if (res.ok) {
			assert.ok(res.pointsMm.length >= 6 && res.pointsMm.length <= 10);
			assert.ok(
				res.rawPathLengthMm > straightChordMm + 1.5,
				`Path (${res.rawPathLengthMm} mm) must follow curve (> chord ${straightChordMm.toFixed(1)} mm)`,
			);
			assert.ok(
				res.meanHu < 150,
				`Mean HU along canal (${res.meanHu}) must stay in dark lumen (< 150 HU), not +700 HU bone`,
			);
			assert.ok(res.confidence >= 0.7, `Expected high confidence, got ${res.confidence}`);

			// Endpoints strictly preserved
			const first = res.pointsMm[0];
			const last = res.pointsMm[res.pointsMm.length - 1];
			assert.ok(first && last);
			assert.equal(first.x, startMm.x);
			assert.equal(last.x, endMm.x);

			// Mean deviation from ground-truth curved axis must be < 1.5 mm
			const dense = smoothCatmullRom3D(res.pointsMm, 4);
			let errSum = 0;
			for (const pt of dense) {
				const expected = trueCenterAtX(pt.x);
				errSum += Math.hypot(pt.y - expected.y, pt.z - expected.z);
			}
			const meanErrMm = errSum / dense.length;
			assert.ok(
				meanErrMm < 1.5,
				`Mean centerline deviation (${meanErrMm.toFixed(2)} mm) must be < 1.5 mm`,
			);
		}
	});

	it("traces curved 3D canal on uncalibrated [0..4095] Carestream-like shifted scale", () => {
		// Shift +1000 so air/lumen ~ 900, bone ~ 1700, cortex ~ 2100, background air = 0
		const { volume, startMm, endMm, trueCenterAtX } = buildCurvedCanalVolume(1000, false);
		// Add realistic exterior air shell (0 raw) so calibration detects shifted scale cleanly
		for (let z = 0; z < 2; z++) {
			for (let y = 0; y < volume.dimensions.height; y++) {
				for (let x = 0; x < volume.dimensions.width; x++) {
					setVoxel(volume, x, y, z, 0);
				}
			}
		}
		const uncalVol: CbctVoxelVolume = { ...volume, minHU: 0, maxHU: 2100, isCalibrated: false };
		const cal = calibrateVolumeFromCbct(uncalVol);
		assert.equal(cal.isShiftedRawScale, true);

		const res = traceMandibularCanalAutoPath({
			volume: uncalVol,
			startMm,
			endMm,
			calibration: cal,
			paddingMm: 10,
		});

		assert.equal(res.ok, true);
		if (res.ok) {
			assert.ok(
				res.meanHu < 150,
				`Expected calibrated canal lumen meanHu < 150 on shifted scan, got ${res.meanHu}`,
			);
			let errSum = 0;
			for (const pt of res.pointsMm) {
				const expected = trueCenterAtX(pt.x);
				errSum += Math.hypot(pt.y - expected.y, pt.z - expected.z);
			}
			assert.ok(errSum / res.pointsMm.length < 1.6);
		}
	});

	it("returns honest failures without throwing for missing volume, out-of-bounds, close seeds, abort, and budget cap", () => {
		const missing = traceMandibularCanalAutoPath({
			volume: null,
			startMm: { x: 0, y: 0, z: 0 },
			endMm: { x: 10, y: 0, z: 0 },
		});
		assert.equal(missing.ok, false);
		if (!missing.ok) assert.ok(missing.reasonRu.length > 5);

		const { volume, startMm, endMm } = buildCurvedCanalVolume(0, true);
		const oob = traceMandibularCanalAutoPath({
			volume,
			startMm: { x: -50, y: 0, z: 0 },
			endMm,
		});
		assert.equal(oob.ok, false);

		const tooClose = traceMandibularCanalAutoPath({
			volume,
			startMm,
			endMm: { x: startMm.x + 0.5, y: startMm.y, z: startMm.z },
		});
		assert.equal(tooClose.ok, false);

		const controller = new AbortController();
		controller.abort();
		const aborted = traceMandibularCanalAutoPath({
			volume,
			startMm,
			endMm,
			signal: controller.signal,
		});
		assert.equal(aborted.ok, false);
		if (!aborted.ok) assert.equal(aborted.aborted, true);

		// Uniform solid bone block (no canal) forces A* to explore widely and hit the 500-node budget cap
		const solidBone = createTestVolume(
			48,
			28,
			28,
			{ x: 1.0, y: 1.0, z: 1.0 },
			{ x: 0, y: 0, z: 0 },
			700,
			{ isCalibrated: true },
		);
		const budgetHit = traceMandibularCanalAutoPath({
			volume: solidBone,
			startMm: { x: 6, y: 14, z: 14 },
			endMm: { x: 42, y: 14, z: 14 },
			maxNodesExpanded: 500,
		});
		assert.equal(budgetHit.ok, false);
		if (!budgetHit.ok) assert.match(budgetHit.reasonRu, /бюджет/i);
	});

	it("suppresses superior tooth roots and dark periapical lesion shortcut so DP stays inside true canal", () => {
		const width = 48;
		const height = 28;
		const depth = 30;
		const vol = createTestVolume(width, height, depth, { x: 1.0, y: 1.0, z: 1.0 }, { x: 0, y: 0, z: 0 }, 700, {
			isCalibrated: true,
		});

		// True canal curves inferiorly (-5 mm below chord at midpoint), surrounded by +1050 HU cortical ring
		const trueCanalZ = (x: number): number => {
			const t = Math.max(0, Math.min(1, (x - 6) / 36));
			return 12 - Math.sin(t * Math.PI) * 5.0;
		};
		for (let z = 0; z < depth; z++) {
			for (let y = 0; y < height; y++) {
				for (let x = 0; x < width; x++) {
					if (y <= 1 || y >= height - 2 || z <= 1 || z >= depth - 2) {
						setVoxel(vol, x, y, z, 1100);
					}
					const cz = trueCanalZ(x);
					const dCanal = Math.hypot(y - 14, z - cz);
					if (x >= 4 && x <= 44) {
						if (dCanal <= 1.6) {
							setVoxel(vol, x, y, z, -100);
						} else if (dCanal <= 2.6) {
							setVoxel(vol, x, y, z, 1050);
						}
					}
				}
			}
		}

		// Plant a deceptive STRAIGHT shortcut along the chord (z=12) — a darker apical radiolucency (-180 HU)
		// with sclerotic cortical-like rim (+1000 HU) directly UNDER dense molar roots (+1650 HU at z=15.5)
		for (let z = 0; z < depth; z++) {
			for (let y = 0; y < height; y++) {
				for (let x = 10; x <= 38; x++) {
					const dRoot = Math.hypot(y - 14, z - 15.5);
					if (dRoot <= 1.9) {
						setVoxel(vol, x, y, z, 1650);
					}
					const dLesion = Math.hypot(y - 14, z - 12.2);
					if (dLesion <= 1.8) {
						setVoxel(vol, x, y, z, -180);
					} else if (dLesion <= 2.7 && z < 13.6) {
						setVoxel(vol, x, y, z, 1000);
					}
				}
			}
		}

		const t0 = performance.now();
		const res = traceMandibularCanalAutoPath({
			volume: { ...vol, minHU: -180, maxHU: 1650 },
			startMm: { x: 6, y: 14, z: 12 },
			endMm: { x: 42, y: 14, z: 12 },
			paddingMm: 9,
			maxControlPoints: 11,
		});
		const elapsedMs = performance.now() - t0;

		assert.equal(res.ok, true);
		if (res.ok) {
			assert.equal(res.method, "corridor_dp_8ray");
			assert.equal(res.lowConfidence, false);
			assert.ok(res.confidence >= 0.72, `Expected high confidence, got ${res.confidence}`);
			assert.ok((res.suppressedRootHits ?? 0) > 0, "Expected tooth-root/lesion suppression hits > 0");
			assert.ok(elapsedMs <= 80, `Expected <= 80 ms runtime, got ${elapsedMs.toFixed(1)} ms`);

			// Midpoint MUST curve inferiorly into the true mandibular canal (z ~ 7), NOT stay at the decoy lesion (z ~ 12.2)
			const midPts = res.pointsMm.filter((p) => p.x >= 20 && p.x <= 28);
			assert.ok(midPts.length >= 2);
			for (const pt of midPts) {
				const expectedZ = trueCanalZ(pt.x);
				assert.ok(
					Math.abs(pt.z - expectedZ) <= 1.6,
					`Tracer jumped away from canal at x=${pt.x}: got z=${pt.z}, expected z=${expectedZ.toFixed(2)} (decoy lesion at z=12.2)`,
				);
			}
		}
	});

	it("returns honest lowConfidence and un-bent chord on missing canal, empty air, NaN, and disposed volume", () => {
		// 1. Solid bone block without any canal (sufficient budget so DP completes)
		const solidBone = createTestVolume(
			40,
			24,
			24,
			{ x: 1.0, y: 1.0, z: 1.0 },
			{ x: 0, y: 0, z: 0 },
			700,
			{ isCalibrated: true },
		);
		const noCanal = traceMandibularCanalAutoPath({
			volume: solidBone,
			startMm: { x: 6, y: 12, z: 12 },
			endMm: { x: 34, y: 12, z: 12 },
			paddingMm: 6,
		});
		assert.equal(noCanal.ok, true);
		if (noCanal.ok) {
			assert.equal(noCanal.lowConfidence, true);
			assert.ok(noCanal.confidence <= 0.3, `Expected low confidence <= 0.3, got ${noCanal.confidence}`);
			assert.ok(noCanal.warningRu && noCanal.warningRu.length > 10);
			assert.equal(noCanal.pointsMm.length, 2, "Must not invent a curved arc when no canal exists");
		}

		// 2. Empty air volume (no bone walls)
		const airVol = createTestVolume(
			40,
			24,
			24,
			{ x: 1.0, y: 1.0, z: 1.0 },
			{ x: 0, y: 0, z: 0 },
			-1000,
			{ isCalibrated: true },
		);
		const airRes = traceMandibularCanalAutoPath({
			volume: airVol,
			startMm: { x: 6, y: 12, z: 12 },
			endMm: { x: 34, y: 12, z: 12 },
			paddingMm: 6,
		});
		assert.equal(airRes.ok, true);
		if (airRes.ok) {
			assert.equal(airRes.lowConfidence, true);
			assert.ok(airRes.confidence <= 0.3);
			assert.equal(airRes.pointsMm.length, 2);
		}

		// 3. Soft tissue without cortical rings (must not hallucinate canal)
		const softVol = createTestVolume(
			40,
			24,
			24,
			{ x: 1.0, y: 1.0, z: 1.0 },
			{ x: 0, y: 0, z: 0 },
			20,
			{ isCalibrated: true },
		);
		const softRes = traceMandibularCanalAutoPath({
			volume: softVol,
			startMm: { x: 6, y: 12, z: 12 },
			endMm: { x: 34, y: 12, z: 12 },
			paddingMm: 6,
		});
		assert.equal(softRes.ok, true);
		if (softRes.ok) {
			assert.equal(softRes.lowConfidence, true);
			assert.ok(softRes.confidence <= 0.3);
			assert.equal(softRes.pointsMm.length, 2);
		}

		// 4. NaN coordinates and NaN padding
		const nanStart = traceMandibularCanalAutoPath({
			volume: solidBone,
			startMm: { x: Number.NaN, y: 12, z: 12 },
			endMm: { x: 34, y: 12, z: 12 },
		});
		assert.equal(nanStart.ok, false);

		const nanPad = traceMandibularCanalAutoPath({
			volume: solidBone,
			startMm: { x: 6, y: 12, z: 12 },
			endMm: { x: 34, y: 12, z: 12 },
			paddingMm: Number.NaN,
		});
		assert.equal(nanPad.ok, true);
		if (nanPad.ok) {
			assert.equal(Number.isFinite(nanPad.rawPathLengthMm), true);
			assert.equal(nanPad.lowConfidence, true);
		}

		// 5. Disposed volume and truncated buffer
		const disposed = traceMandibularCanalAutoPath({
			volume: { ...solidBone, isDisposed: true },
			startMm: { x: 6, y: 12, z: 12 },
			endMm: { x: 34, y: 12, z: 12 },
		});
		assert.equal(disposed.ok, false);

		const truncated = traceMandibularCanalAutoPath({
			volume: { ...solidBone, data: new Int16Array(10) },
			startMm: { x: 6, y: 12, z: 12 },
			endMm: { x: 34, y: 12, z: 12 },
		});
		assert.equal(truncated.ok, false);
	});

	it("detects occlusal Z plane on uncalibrated [0..4095] dual-arch scan", () => {
		// Create uncalibrated volume: air = 0, soft tissue = 1040, cortical bone = 1750, enamel = 3000
		const vol = createTestVolume(40, 40, 50, { x: 1.0, y: 1.0, z: 1.0 }, { x: -20, y: -20, z: -25 }, 0, {
			isCalibrated: false,
		});
		// Mandible enamel arch around z=15 (-10 mm) and Maxilla enamel arch around z=35 (+10 mm)
		for (let y = 12; y <= 28; y++) {
			for (let x = 10; x <= 30; x++) {
				// Horseshoe band
				const r = Math.hypot(x - 20, y - 24);
				if (r >= 6 && r <= 10) {
					setVoxel(vol, x, y, 14, 2900);
					setVoxel(vol, x, y, 15, 3100);
					setVoxel(vol, x, y, 16, 2900);
					setVoxel(vol, x, y, 11, 1750);
					setVoxel(vol, x, y, 34, 2900);
					setVoxel(vol, x, y, 35, 3100);
					setVoxel(vol, x, y, 36, 2900);
					setVoxel(vol, x, y, 39, 1750);
				} else if (r < 6) {
					setVoxel(vol, x, y, 20, 1040);
					setVoxel(vol, x, y, 25, 1040);
				}
			}
		}
		const uncal: CbctVoxelVolume = { ...vol, minHU: 0, maxHU: 3100, isCalibrated: false };
		const cal = calibrateVolumeFromCbct(uncal);
		const mandZ = findOcclusalZPlane(uncal, "mandible", cal);
		const maxZ = findOcclusalZPlane(uncal, "maxilla", cal);
		assert.ok(mandZ < maxZ, `Mandible Z (${mandZ}) must be inferior to Maxilla Z (${maxZ})`);
		assert.ok(Math.abs(mandZ - -10) <= 3.0, `Expected mandible near -10 mm, got ${mandZ}`);
		assert.ok(Math.abs(maxZ - 10) <= 3.0, `Expected maxilla near +10 mm, got ${maxZ}`);
	});

	it("suppresses metal spikes by default in extractAxialMIPSlab and preserves them when opted out", () => {
		const vol = createTestVolume(20, 20, 5, { x: 1, y: 1, z: 1 }, { x: 0, y: 0, z: 0 }, 700, {
			isCalibrated: true,
		});
		// Thin 1-voxel titanium pin spike (4500 HU) surrounded by normal bone (700 HU)
		setVoxel(vol, 10, 10, 2, 4500);

		const defaultMip = extractAxialMIPSlab(vol, 2, 2.0, "mip");
		const optOutMip = extractAxialMIPSlab(vol, 2, 2.0, "mip", {
			suppressMetalArtifacts: false,
		});

		const idx = 10 * 20 + 10;
		const defaultVal = defaultMip.data[idx] ?? 0;
		const optOutVal = optOutMip.data[idx] ?? 0;
		assert.ok(
			defaultVal < 1200,
			`Default MIP must suppress isolated 4500 HU metal spike via median, got ${defaultVal}`,
		);
		assert.ok(
			optOutVal >= 2800,
			`Opt-out suppressMetalArtifacts:false must retain high value, got ${optOutVal}`,
		);
	});

	it("reports honest isLowConfidence, confidenceScore=0, and reasonRu on empty slice and small FOV hemi-jaw", () => {
		// Empty air slice
		const airVol = createTestVolume(42, 50, 10, { x: 1, y: 1, z: 1 }, { x: 0, y: 0, z: 0 }, -1000, {
			isCalibrated: true,
		});
		const airMip = extractAxialMIPSlab(airVol, 5, 2.0, "mip");
		const airCenter = computeJawCenter(airMip);
		assert.equal(airCenter.hasSignal, false);

		const emptyRay = rayTraceRidgeRadiusDetailed(airMip, Math.PI / 2, 22, airCenter);
		assert.equal(emptyRay.hasBoneSignal, false);
		assert.equal(emptyRay.isLowConfidence, true);
		assert.equal(emptyRay.confidenceScore, 0);
		assert.ok(emptyRay.reasonRu && emptyRay.reasonRu.length > 5);

		// Out-of-FOV ray
		const oobRay = rayTraceRidgeRadiusDetailed(airMip, Math.PI, 22, {
			...airCenter,
			centerX: -30,
			centerY: -30,
		});
		assert.equal(oobRay.inFov, false);
		assert.equal(oobRay.isLowConfidence, true);
		assert.equal(oobRay.confidenceScore, 0);
		assert.match(oobRay.reasonRu ?? "", /предел/i);

		// Small FOV 41.6x50.0mm Carestream-like unilateral hemi-jaw arc
		const smallVol = createTestVolume(83, 100, 10, { x: 0.5, y: 0.5, z: 1.0 }, { x: 0, y: 0, z: 0 }, -1000, {
			isCalibrated: true,
		});
		for (let z = 2; z <= 8; z++) {
			for (let y = 12; y <= 84; y++) {
				for (let x = 24; x <= 40; x++) {
					setVoxel(smallVol, x, y, z, 900);
				}
			}
		}
		const smallMip = extractAxialMIPSlab(smallVol, 5, 6.0, "mip");
		const smallCenter = computeJawCenter(smallMip);
		assert.equal(smallCenter.hasSignal, true);
		assert.equal(smallCenter.isHemiJaw, true);
		if (smallCenter.pcaAxis) {
			const arcPts = traceSingleArcPointsMm(smallMip, smallCenter, 8);
			assert.ok(arcPts && arcPts.length === 8);
			for (const pt of arcPts) {
				assert.ok(pt.x >= 0.4 && pt.x <= 40.6, `x=${pt.x} outside small FOV`);
				assert.ok(pt.y >= 0.4 && pt.y <= 49.1, `y=${pt.y} outside small FOV`);
			}
		} else {
			// Verify PCA analysis doesn't crash on sparse small FOV
			const pca = analyzeSingleArcPcaGeometry([], 41.5, 100, 0, 15, 25);
			assert.equal(pca.isSingleArc, false);
		}
	});

	it("renders CbctNerveSidebarSection without disabled buttons (Mandate 8e) and toggles auto-trace button cleanly", () => {
		const noop = () => {};
		const withoutAuto = renderToStaticMarkup(
			React.createElement(CbctNerveSidebarSection, {
				activeSide: "right",
				onSwitchSide: noop,
				nervePoints: [],
				setNervePoints: noop,
				nerveTotalLengthMm: 0,
				selectedNerveNodeIdx: null,
				setSelectedNerveNodeIdx: noop,
			}),
		);
		assert.equal(/disabled(=|\s|>)/i.test(withoutAuto), false, "No buttons may be disabled (Mandate 8e)");
		assert.equal(withoutAuto.includes("cbct-auto-trace-nerve-btn"), false);

		const withAuto = renderToStaticMarkup(
			React.createElement(CbctNerveSidebarSection, {
				activeSide: "left",
				onSwitchSide: noop,
				nervePoints: [
					{ x: -20, y: -35, z: -12 },
					{ x: -30, y: -8, z: 0 },
				],
				setNervePoints: noop,
				nerveTotalLengthMm: 30.2,
				selectedNerveNodeIdx: null,
				setSelectedNerveNodeIdx: noop,
				onAutoTraceCanal: noop,
				autoTraceNoticeRu: "Канал построен (30.2 мм).",
			}),
		);
		assert.equal(/disabled(=|\s|>)/i.test(withAuto), false, "No buttons may be disabled (Mandate 8e)");
		assert.equal(withAuto.includes("cbct-auto-trace-nerve-btn"), true);
		assert.equal(withAuto.includes("Построить канал"), true);
		assert.equal(withAuto.includes("Канал построен (30.2 мм)."), true);
	});

	it("returns honest low-confidence uncalibrated result on +1024 shifted airless CBCT volume and honors explicit rescaleSlope/Intercept", () => {
		const { volume } = buildCurvedCanalVolume(1024, false);
		const airlessShifted: CbctVoxelVolume = { ...volume, minHU: 924, maxHU: 2124, isCalibrated: false };
		const cal = calibrateVolumeFromCbct(airlessShifted);
		assert.equal(cal.affineGain, undefined);
		assert.equal(cal.isShiftedRawScale, false);
		assert.equal(cal.shiftOffsetHu, 0);
		assert.ok(cal.confidence <= 0.25);

		// Also verify airless canonical crop (40/700/1800) keeps canonical scale in calibrateVolumeFromCbct
		const cropData = new Int16Array(2000);
		for (let i = 0; i < 1200; i++) cropData[i] = 40 + (i % 30);
		for (let i = 1200; i < 1800; i++) cropData[i] = 700 + (i % 80);
		for (let i = 1800; i < 2000; i++) cropData[i] = 1800 + (i % 150);
		const cropCal = calibrateVolumeFromCbct({
			...volume,
			dimensions: { width: 20, height: 10, depth: 10 },
			data: cropData,
			minHU: 40,
			maxHU: 1949,
			isCalibrated: true,
		});
		assert.equal(cropCal.isShiftedRawScale, false);
		assert.equal(cropCal.shiftOffsetHu, 0);

		// (a) Standard CT HU (-1000..+3000) stays unshifted with confidence >= 0.8
		const stdData = new Int16Array(2000);
		for (let i = 0; i < 800; i++) stdData[i] = -1000 + (i % 15);
		for (let i = 800; i < 1650; i++) stdData[i] = 40 + (i % 25);
		for (let i = 1650; i < 2000; i++) stdData[i] = 850 + (i % 100);
		const stdVol: CbctVoxelVolume = {
			...volume,
			dimensions: { width: 20, height: 10, depth: 10 },
			data: stdData,
			minHU: -1000,
			maxHU: 949,
			isCalibrated: true,
		};
		const calStd = calibrateVolumeFromCbct(stdVol);
		assert.equal(calStd.isShiftedRawScale, false);
		assert.equal(calStd.shiftOffsetHu, 0);
		assert.equal(calStd.affineGain, undefined);
		assert.ok(calStd.confidence >= 0.8);

		// (b) Unsigned shifted CBCT (0..4095) with explicit rescaleIntercept=-1024, rescaleSlope=1
		const rawShiftData = new Int16Array(2000);
		for (let i = 0; i < 800; i++) rawShiftData[i] = 24 + (i % 15);
		for (let i = 800; i < 1650; i++) rawShiftData[i] = 1064 + (i % 25);
		for (let i = 1650; i < 2000; i++) rawShiftData[i] = 1874 + (i % 100);
		const calIntercept = calibrateVolumeFromCbct({
			...stdVol,
			data: rawShiftData,
			minHU: 24,
			maxHU: 1973,
			isCalibrated: false,
			rescaleSlope: 1,
			rescaleIntercept: -1024,
		});
		assert.equal(calIntercept.isShiftedRawScale, false);
		assert.equal(calIntercept.shiftOffsetHu, 0);
		assert.equal(calIntercept.affineGain, undefined);
		assert.ok(calIntercept.confidence >= 0.8);

		// (c) Non-standard slope=0.5, intercept=-1000 (raw=0->-1000, raw=2080->+40, raw=3700->+850)
		const nonStdData = new Int16Array(2000);
		for (let i = 0; i < 800; i++) nonStdData[i] = i % 30;
		for (let i = 800; i < 1650; i++) nonStdData[i] = 2080 + (i % 40);
		for (let i = 1650; i < 2000; i++) nonStdData[i] = 3700 + (i % 200);
		const calNonStd = calibrateVolumeFromCbct({
			...stdVol,
			data: nonStdData,
			minHU: 0,
			maxHU: 3899,
			isCalibrated: false,
			rescaleSlope: 0.5,
			rescaleIntercept: -1000,
		});
		assert.equal(calNonStd.isShiftedRawScale, false);
		assert.equal(calNonStd.shiftOffsetHu, 0);
		assert.equal(calNonStd.affineGain, undefined);
		assert.ok(calNonStd.confidence >= 0.8);

		// (d) Degenerate slope=0 / NaN must safely ignore invalid rescale metadata without NaN or blow-up
		const calZeroSlope = calibrateVolumeFromCbct({
			...airlessShifted,
			rescaleSlope: 0,
			rescaleIntercept: -1024,
		});
		assert.equal(Number.isFinite(calZeroSlope.shiftOffsetHu), true);
		assert.equal(calZeroSlope.affineGain, undefined);
		assert.ok(calZeroSlope.confidence <= 0.25);

		const calNanSlope = calibrateVolumeFromCbct({
			...airlessShifted,
			rescaleSlope: Number.NaN,
			rescaleIntercept: -1024,
		});
		assert.equal(Number.isFinite(calNanSlope.shiftOffsetHu), true);
		assert.equal(calNanSlope.affineGain, undefined);
		assert.ok(calNanSlope.confidence <= 0.25);
	});

	it(
		"smoke-runs autoDetectDentalArch and bounded nerve path on real demo_cbct if present",
		{ timeout: 35000 },
		async () => {
			const testDir = path.dirname(fileURLToPath(import.meta.url));
			const candidates = [
				path.resolve(testDir, "../../../../../../api/data/radiology/demo_cbct"),
				path.resolve(testDir, "../../../../../public/radiology/demo_cbct"),
			];
			const demoDir = candidates.find((d) => fs.existsSync(path.join(d, "manifest.json")));
			assert.ok(demoDir, "Real demo_cbct manifest must exist in apps/api/data or apps/web/public");

			const slices = readManifestSlices(path.join(demoDir, "manifest.json"));
			assert.ok(slices && slices.length >= 20, "demo_cbct manifest must contain slices");
			const items = slices.map((name) => {
				const buf = fs.readFileSync(path.join(demoDir, name));
				return {
					buffer: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
					fileName: name,
				};
			});

			const volume = await buildVolumeFromDicomBuffers(items);
			const arch = autoDetectDentalArch(volume, "mandible");
			assert.ok(arch.anchors.length >= 5, "Real CBCT arch must contain >= 5 anchors");
			assert.ok(Number.isFinite(arch.planeZMm ?? 0));

			// Bounded probe inside the real volume between two anchors offset inferiorly
			const a0 = arch.anchors[0];
			const a4 = arch.anchors[4];
			if (a0 && a4) {
				const zBase = (arch.planeZMm ?? 0) - 8.0;
				const zClamped = Math.max(
					volume.originMm.z + 1,
					Math.min(
						volume.originMm.z + (volume.dimensions.depth - 2) * volume.spacingMm.z,
						zBase,
					),
				);
				const probe = traceMandibularCanalAutoPath({
					volume,
					startMm: { x: a0.positionMm.x, y: a0.positionMm.y, z: zClamped },
					endMm: { x: a4.positionMm.x, y: a4.positionMm.y, z: zClamped },
					paddingMm: 6,
					maxBboxVoxels: 60_000,
					maxNodesExpanded: 40_000,
				});
				if (probe.ok) {
					assert.ok(probe.pointsMm.length >= 2);
					assert.ok(probe.strideVoxels >= 1 && probe.strideVoxels <= 8);
					assert.ok(Number.isFinite(probe.meanHu));
				} else {
					assert.ok(probe.reasonRu.length > 5);
				}
			}
		},
	);
});
