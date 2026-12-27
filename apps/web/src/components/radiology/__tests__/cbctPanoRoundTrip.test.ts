/**
 * cbctPanoRoundTrip.test.ts — Real demo_cbct round-trip proof (<= 1.0 mm) for:
 *   world3DToPanoNorm  <->  panoNormToWorld3D
 * Verifies flat arch, ±3.5 mm buccal/lingual normal offsets, nonzero pitch/roll tilt,
 * HU ridge-peak snap (±8 mm), ray_only fallback, paired BUCC/LING triangulation,
 * and backward-compatible + 3D 4-arg panoramicSlicePxToWorldMm.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	buildPanoArchSampleField,
	panoNormToWorld3D,
	sampleArchFrameAtArcLength,
	triangulateNormalOffsetFromPairedViews,
	world3DToPanoNorm,
	type PanoArchGeometry,
	type WorldPoint3DMm,
} from "@dental/shared/radiology";
import { autoDetectDentalArch } from "../cbctAutoArchEngine";
import {
	panoramicSlicePxToWorldMm,
	panoramicWorldMmToSlicePx,
	sampleVoxelHU,
	worldMmToVoxel,
} from "../cbctCoordinateMath";
import { buildVolumeFromDicomBuffers } from "../realDicomVolumeLoader";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const demoDirCandidates = [
	path.resolve(testDir, "../../../../../api/data/radiology/demo_cbct"),
	path.resolve(testDir, "../../../../public/radiology/demo_cbct"),
];
const demoDir =
	demoDirCandidates.find((dir) => fs.existsSync(path.join(dir, "manifest.json"))) ??
	demoDirCandidates[0] ??
	"";

function dist3(a: WorldPoint3DMm, b: WorldPoint3DMm): number {
	return Math.hypot(a.xMm - b.xMm, a.yMm - b.yMm, a.zMm - b.zMm);
}

describe("CBCT OPG <-> 3D World Closed-Form Projection Round-Trip (real demo_cbct)", () => {
	it(
		"1. Round-trips >= 10 anatomical 3D points (0 & ±3.5 mm normal offset + pitch/roll tilt) with maxErrorMm <= 1.0",
		{ timeout: 45000 },
		async () => {
			assert.ok(
				fs.existsSync(path.join(demoDir, "manifest.json")),
				`demo_cbct manifest missing at ${demoDir}`,
			);
			const manifest = JSON.parse(fs.readFileSync(path.join(demoDir, "manifest.json"), "utf-8")) as {
				slices: string[];
			};
			assert.ok(manifest.slices.length >= 156, `Expected >= 156 DICOM slices, got ${manifest.slices.length}`);

			const items = manifest.slices.map((sliceName) => {
				const buf = fs.readFileSync(path.join(demoDir, sliceName));
				return {
					buffer: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
					fileName: sliceName,
				};
			});
			const volume = await buildVolumeFromDicomBuffers(items);
			assert.ok(volume.dimensions.depth >= 156);

			const mandArch = autoDetectDentalArch(volume, "mandible");
			const baseZ = mandArch.planeZMm ?? volume.originMm.z + volume.physicalSizeMm.z * 0.4;
			const heightMm = Math.min(74, Math.max(48, volume.physicalSizeMm.z * 0.92));

			const field = buildPanoArchSampleField(mandArch.splinePointsMm);
			assert.ok(field.totalArcLengthMm > 40, "Real mandible arch must span > 40 mm");

			// Outward buccal direction sanity: anterior midpoint at +3.5 mm must be strictly further from centroid than -3.5 mm
			const midFrame = sampleArchFrameAtArcLength(field, field.totalArcLengthMm * 0.5);
			const midRefDist = Math.hypot(midFrame.x - field.orientation.refX, midFrame.y - field.orientation.refY);
			const buccDist = Math.hypot(
				midFrame.x + midFrame.buccalNx * 3.5 - field.orientation.refX,
				midFrame.y + midFrame.buccalNy * 3.5 - field.orientation.refY,
			);
			const lingDist = Math.hypot(
				midFrame.x - midFrame.buccalNx * 3.5 - field.orientation.refX,
				midFrame.y - midFrame.buccalNy * 3.5 - field.orientation.refY,
			);
			assert.ok(buccDist > midRefDist && lingDist < midRefDist, "Normal sign must point outward buccally");

			const findAnchorPoint = (fdi: string, zDeltaMm: number, normalOffsetMm: number): WorldPoint3DMm => {
				const anchor = mandArch.anchors.find((a) => a.toothFdi === fdi) ?? mandArch.anchors[0];
				assert.ok(anchor, `Anchor ${fdi} missing`);
				const rawProj = world3DToPanoNorm(
					{ xMm: anchor.positionMm.x, yMm: anchor.positionMm.y, zMm: baseZ + zDeltaMm },
					{
						splinePointsMm: mandArch.splinePointsMm,
						totalArcLengthMm: field.totalArcLengthMm,
						centerZMm: baseZ,
						heightMm,
					},
				);
				return {
					xMm: anchor.positionMm.x + rawProj.buccalNormal.x * normalOffsetMm,
					yMm: anchor.positionMm.y + rawProj.buccalNormal.y * normalOffsetMm,
					zMm: baseZ + zDeltaMm,
				};
			};

			// >= 10 real 3D landmarks: incisors, canines, molars, apex 22, 38, bilateral mental foramina
			const landmarks: Array<{ name: string; pt: WorldPoint3DMm; expectedOffset: number }> = [
				{ name: "incisor_41", pt: findAnchorPoint("41", 0, 0), expectedOffset: 0 },
				{ name: "incisor_31_bucc", pt: findAnchorPoint("31", 1.5, 3.5), expectedOffset: 3.5 },
				{ name: "incisor_42_ling", pt: findAnchorPoint("42", -1.5, -3.5), expectedOffset: -3.5 },
				{ name: "canine_43", pt: findAnchorPoint("43", -2.0, 0), expectedOffset: 0 },
				{ name: "canine_33_bucc", pt: findAnchorPoint("33", -2.0, 3.5), expectedOffset: 3.5 },
				{ name: "apex_22", pt: findAnchorPoint("32", 14.0, -1.5), expectedOffset: -1.5 },
				{ name: "molar_46", pt: findAnchorPoint("46", -4.0, 0), expectedOffset: 0 },
				{ name: "molar_36_ling", pt: findAnchorPoint("36", -3.0, -3.5), expectedOffset: -3.5 },
				{ name: "molar_38", pt: findAnchorPoint("38", 2.0, 0), expectedOffset: 0 },
				{ name: "mental_foramen_right_45", pt: findAnchorPoint("45", -12.0, 2.5), expectedOffset: 2.5 },
				{ name: "mental_foramen_left_35", pt: findAnchorPoint("35", -12.0, 2.5), expectedOffset: 2.5 },
			];

			const flatArch: PanoArchGeometry = {
				splinePointsMm: mandArch.splinePointsMm,
				totalArcLengthMm: field.totalArcLengthMm,
				centerZMm: baseZ,
				heightMm,
				widthPx: 640,
				heightPx: 320,
			};

			const tiltedArch: PanoArchGeometry = {
				...flatArch,
				occlusalPlaneTilt: {
					centerZMm: baseZ,
					slopeXMmPerMm: Math.tan((-6.5 * Math.PI) / 180),
					slopeYMmPerMm: Math.tan((9.5 * Math.PI) / 180),
					isCorrected: true,
				},
			};

			let maxErrFlatMm = 0;
			let maxErrTiltMm = 0;
			let maxZDriftIfTiltIgnoredMm = 0;

			for (const lm of landmarks) {
				// Flat arch round-trip
				const fwdFlat = world3DToPanoNorm(lm.pt, flatArch);
				const invFlat = panoNormToWorld3D({
					uNorm: fwdFlat.uNorm,
					vNorm: fwdFlat.vNorm,
					normalOffsetMm: fwdFlat.normalOffsetMm,
					arch: flatArch,
				});
				const errFlat = dist3(lm.pt, invFlat.worldPointMm);
				if (errFlat > maxErrFlatMm) maxErrFlatMm = errFlat;
				assert.ok(errFlat <= 1.0, `Flat round-trip ${lm.name}: err=${errFlat.toFixed(4)}mm`);

				// Tilted arch round-trip (pitch +9.5°, roll -6.5°)
				const fwdTilt = world3DToPanoNorm(lm.pt, tiltedArch);
				const invTilt = panoNormToWorld3D({
					uNorm: fwdTilt.uNorm,
					vNorm: fwdTilt.vNorm,
					normalOffsetMm: fwdTilt.normalOffsetMm,
					arch: tiltedArch,
				});
				const errTilt = dist3(lm.pt, invTilt.worldPointMm);
				if (errTilt > maxErrTiltMm) maxErrTiltMm = errTilt;
				assert.ok(errTilt <= 1.0, `Tilted round-trip ${lm.name}: err=${errTilt.toFixed(4)}mm`);

				// Verify ignoring tilt breaks Z accuracy (> 2.0 mm on distal/anterior landmarks)
				const invNoTilt = panoNormToWorld3D({
					uNorm: fwdTilt.uNorm,
					vNorm: fwdTilt.vNorm,
					normalOffsetMm: fwdTilt.normalOffsetMm,
					arch: flatArch,
				});
				const zDrift = Math.abs(lm.pt.zMm - invNoTilt.worldPointMm.zMm);
				if (zDrift > maxZDriftIfTiltIgnoredMm) maxZDriftIfTiltIgnoredMm = zDrift;

				// 4-arg cbctCoordinateMath wrapper returns real 3D {x, y, z}
				const px = panoramicWorldMmToSlicePx(
					{ x: lm.pt.xMm, y: lm.pt.yMm, z: lm.pt.zMm },
					{ widthPx: 640, heightPx: 320, heightMm, centerZMm: baseZ },
					field.totalArcLengthMm,
					{ archGeometry: tiltedArch },
				);
				const recovered = panoramicSlicePxToWorldMm(
					px,
					{ widthPx: 640, heightPx: 320, heightMm, centerZMm: baseZ },
					field.totalArcLengthMm,
					{ archGeometry: tiltedArch, normalOffsetMm: fwdTilt.normalOffsetMm },
				);
				const errPx = Math.hypot(lm.pt.xMm - recovered.x, lm.pt.yMm - recovered.y, lm.pt.zMm - recovered.z);
				assert.ok(errPx <= 1.0, `Slice px 4-arg round-trip ${lm.name}: err=${errPx.toFixed(4)}mm`);
			}

			assert.ok(maxErrFlatMm <= 1.0, `maxErrFlatMm=${maxErrFlatMm.toFixed(4)}`);
			assert.ok(maxErrTiltMm <= 1.0, `maxErrTiltMm=${maxErrTiltMm.toFixed(4)}`);
			assert.ok(maxZDriftIfTiltIgnoredMm >= 2.0, `Expected tilt to matter (>=2mm Z drift), got ${maxZDriftIfTiltIgnoredMm.toFixed(2)}mm`);

			// HU ridge-peak snap on real demo_cbct voxels (±8 mm along outward normal)
			const sampleHuReal = (p: WorldPoint3DMm): number => {
				const v = worldMmToVoxel({ x: p.xMm, y: p.yMm, z: p.zMm }, volume);
				return sampleVoxelHU(v.x, v.y, v.z, volume);
			};
			const realIncisor = findAnchorPoint("41", 0, 0);
			const fwdSnap = world3DToPanoNorm(realIncisor, flatArch);
			const snapped = panoNormToWorld3D({
				uNorm: fwdSnap.uNorm,
				vNorm: fwdSnap.vNorm,
				normalOffsetMm: -4.5, // intentionally perturbed lingually off tooth crest
				arch: flatArch,
				sampleHuAtWorldMm: sampleHuReal,
				boneFloorHu: 320,
				huSearchRadiusMm: 8.0,
			});
			assert.equal(snapped.snapConfidence, "hu_snapped");
			assert.ok(snapped.peakHu !== null && snapped.peakHu >= 320, `Expected bone/enamel HU >= 320, got ${snapped.peakHu}`);
			assert.ok(Math.abs(snapped.normalOffsetMm - (-4.5)) <= 8.01);

			// Empty air sampler -> ray_only fallback preserving base offset
			const airOnly = panoNormToWorld3D({
				uNorm: fwdSnap.uNorm,
				vNorm: fwdSnap.vNorm,
				normalOffsetMm: 2.25,
				arch: flatArch,
				sampleHuAtWorldMm: () => -980,
				boneFloorHu: 320,
			});
			assert.equal(airOnly.snapConfidence, "ray_only");
			assert.equal(airOnly.normalOffsetMm, 2.25);

			// Paired BUCC + LING triangulation -> exact_3d
			const paired = triangulateNormalOffsetFromPairedViews([
				{ offsetMm: 3.5, confidence: 0.9 },
				{ offsetMm: -3.5, confidence: 0.3 }, // low confidence ignored
			]);
			assert.equal(paired, null, "Single strong view must not claim paired triangulation");

			const pairedStrong = triangulateNormalOffsetFromPairedViews([
				{ offsetMm: 3.5, confidence: 0.9 },
				{ offsetMm: -3.5, confidence: 0.6 },
			]);
			assert.ok(pairedStrong !== null);
			assert.equal(pairedStrong.snapConfidence, "exact_3d");
			assert.ok(Math.abs(pairedStrong.normalOffsetMm - 0.7) < 0.01);

			// 3-arg legacy cbctCoordinateMath behavior stays untouched
			const legacyPt = panoramicSlicePxToWorldMm(
				{ x: 500, y: 250 },
				{ widthPx: 1000, heightPx: 500, heightMm: 74, centerZMm: -10 },
				110,
			);
			assert.deepEqual(legacyPt, { x: 55, y: 0, z: -10 });
		},
	);
});
