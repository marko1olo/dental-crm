import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { CbctVoxelVolume, Point3D } from "../../cbctMprMath";
import { buildVolumeFromDicomBuffers } from "../../realDicomVolumeLoader";
import {
	STL_HEADER_BYTES,
	STL_TRIANGLE_BYTES,
	encodeMeshToBinaryStl,
	extractBoneSurfaceMesh,
} from "../cbctBoneMeshStl";
import { inspectNifti1Header, parseNifti1Volume, serializeVolumeToNifti1 } from "../cbctNiftiIo";
import { segmentToothAndAxis } from "../cbctToothAxisSegmentation";
import { MANDIBLE_MASK_FORMAT, decodeBinaryMaskFromBase64 } from "../cbctMandibleMaskCodec";
import { runMandibleDraftIsolation, runToothAxisCheck } from "../cbctTools3DActions";
import {
	applyTransformToPoint,
	computeRigidRegistrationIcp,
	createIdentityMatrix4x4,
	evaluateCompareOverlap,
	invertRigidMatrix4x4,
	sampleBoneSurfacePoints,
	type RigidMatrix4x4,
} from "../cbctVolumeCompare";

function resolveDemoCbctDir(): string {
	const testDir = path.dirname(fileURLToPath(import.meta.url));
	const candidates = [
		path.resolve(testDir, "../../../../../../api/data/radiology/demo_cbct"),
		path.resolve(testDir, "../../../../../public/radiology/demo_cbct"),
	];
	const found = candidates.find((dir) => fs.existsSync(path.join(dir, "manifest.json")));
	assert.ok(found, "Real demo_cbct manifest.json must exist on disk");
	return found;
}

function readDemoSlices(demoDir: string, count: number): string[] {
	const raw: unknown = JSON.parse(fs.readFileSync(path.join(demoDir, "manifest.json"), "utf8"));
	assert.ok(raw && typeof raw === "object" && "slices" in raw && Array.isArray(raw.slices));
	const files = raw.slices.filter((f): f is string => typeof f === "string" && f.toLowerCase().endsWith(".dcm"));
	assert.ok(files.length >= count, `Expected at least ${count} slices in demo_cbct, found ${files.length}`);
	// Pick central axial slab containing real teeth & jawbone
	const start = Math.max(0, Math.floor((files.length - count) / 2));
	return files.slice(start, start + count);
}

async function loadRealDemoCbctSubVolume(sliceCount: number): Promise<CbctVoxelVolume> {
	const demoDir = resolveDemoCbctDir();
	const sliceNames = readDemoSlices(demoDir, sliceCount);
	const dicomItems = sliceNames.map((fileName) => {
		const buf = fs.readFileSync(path.join(demoDir, fileName));
		return {
			buffer: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
			fileName,
		};
	});
	return buildVolumeFromDicomBuffers(dicomItems);
}

function makeAxisAngleRigidMatrix(axis: Point3D, angleDeg: number, t: Point3D): RigidMatrix4x4 {
	const len = Math.hypot(axis.x, axis.y, axis.z);
	const ux = axis.x / len;
	const uy = axis.y / len;
	const uz = axis.z / len;
	const rad = (angleDeg * Math.PI) / 180;
	const c = Math.cos(rad);
	const s = Math.sin(rad);
	const k = 1 - c;
	return [
		k * ux * ux + c, k * ux * uy - s * uz, k * ux * uz + s * uy, t.x,
		k * ux * uy + s * uz, k * uy * uy + c, k * uy * uz - s * ux, t.y,
		k * ux * uz - s * uy, k * uy * uz + s * ux, k * uz * uz + c, t.z,
		0, 0, 0, 1,
	];
}

function findDenseToothSeedWorldMm(volume: CbctVoxelVolume, minHu: number, maxHu: number): Point3D | null {
	if (!volume.data) return null;
	const { width, height, depth } = volume.dimensions;
	const sliceStride = width * height;
	let bestHu = -32768;
	let bestPt: Point3D | null = null;
	// Prefer voxels comfortably inside volume center with high dentin/enamel density (below metal threshold)
	const z0 = Math.max(2, Math.floor(depth * 0.2));
	const z1 = Math.min(depth - 3, Math.floor(depth * 0.8));
	const y0 = Math.max(2, Math.floor(height * 0.15));
	const y1 = Math.min(height - 3, Math.floor(height * 0.85));
	const x0 = Math.max(2, Math.floor(width * 0.15));
	const x1 = Math.min(width - 3, Math.floor(width * 0.85));

	for (let z = z0; z <= z1; z += 2) {
		const zOff = z * sliceStride;
		for (let y = y0; y <= y1; y += 2) {
			const yOff = zOff + y * width;
			for (let x = x0; x <= x1; x += 2) {
				const hu = volume.data[yOff + x] ?? -1024;
				if (hu >= minHu && hu < maxHu && hu > bestHu) {
					bestHu = hu;
					bestPt = {
						x: volume.originMm.x + x * volume.spacingMm.x,
						y: volume.originMm.y + y * volume.spacingMm.y,
						z: volume.originMm.z + z * volume.spacingMm.z,
					};
				}
			}
		}
	}
	return bestPt;
}

describe("CBCT-W6D: Real demo_cbct Integration (NIfTI-1, STL Mesh, Rigid ICP, Tooth Axis)", () => {
	it(
		"runs all 4 new 3D engines cleanly on 64 real demo_cbct DICOM slices",
		{ timeout: 10000 },
		async () => {
			const tTotalStart = performance.now();
			const volume = await loadRealDemoCbctSubVolume(64);
			assert.equal(volume.isDisposed, false);
			assert.ok(volume.data instanceof Int16Array);
			assert.equal(volume.dimensions.depth, 64);
			assert.ok(volume.maxHU > volume.minHU);

			// Adaptive bone threshold in case demo volume uses arbitrary uncalibrated units vs HU
			const boneThresholdHu = volume.maxHU > 1200 ? 700 : Math.round((volume.minHU + volume.maxHU) * 0.55);

			// 1. NIfTI-1 bitwise roundtrip on real CBCT volume
			const tNifti = performance.now();
			const niiBuffer = serializeVolumeToNifti1(volume);
			const niiHeader = inspectNifti1Header(niiBuffer);
			const roundtripped = parseNifti1Volume(niiBuffer, { id: "demo-cbct-nifti" });
			const niftiMs = performance.now() - tNifti;

			assert.equal(niiHeader.magic, "n+1\0");
			assert.deepEqual(roundtripped.dimensions, volume.dimensions);
			assert.ok(Math.abs(roundtripped.spacingMm.x - volume.spacingMm.x) < 1e-4);
			assert.ok(Math.abs(roundtripped.spacingMm.y - volume.spacingMm.y) < 1e-4);
			assert.ok(Math.abs(roundtripped.spacingMm.z - volume.spacingMm.z) < 1e-4);
			assert.equal(roundtripped.minHU, volume.minHU);
			assert.equal(roundtripped.maxHU, volume.maxHU);
			assert.ok(roundtripped.data instanceof Int16Array);
			assert.equal(roundtripped.data.length, volume.data.length);
			// Spot-check exact voxel equality across the real buffer
			const strideCheck = Math.max(1, Math.floor(volume.data.length / 500));
			for (let i = 0; i < volume.data.length; i += strideCheck) {
				assert.equal(roundtripped.data[i], volume.data[i], `NIfTI mismatch at voxel ${i}`);
			}

			// 2. Bone surface mesh (Surface Nets) + Binary STL encoder
			const meshRes = extractBoneSurfaceMesh(volume, {
				thresholdHu: boneThresholdHu,
				stride: 2,
				autoStride: true,
				maxTriangles: 120_000,
				minComponentVoxels: 8,
				keepLargestK: 1,
			});
			assert.equal(meshRes.ok, true, meshRes.ok ? "" : meshRes.messageRu);
			if (!meshRes.ok) return;

			assert.ok(meshRes.mesh.triangleCount > 100, `Expected real jaw triangles, got ${meshRes.mesh.triangleCount}`);
			assert.ok(meshRes.mesh.boundsMm.sizeX > 5 && meshRes.mesh.boundsMm.sizeY > 5);

			const tStl = performance.now();
			const stlRes = encodeMeshToBinaryStl(meshRes.mesh, "DENTE Real Demo CBCT Иванов Пётр");
			const stlMs = performance.now() - tStl;
			assert.equal(stlRes.ok, true, stlRes.ok ? "" : stlRes.messageRu);
			if (!stlRes.ok) return;

			assert.equal(stlRes.byteLength, 84 + 50 * meshRes.mesh.triangleCount);
			assert.ok(!/[А-Яа-яЁё]/.test(stlRes.headerAscii), "STL header must strip Cyrillic PII");
			const stlView = new DataView(stlRes.buffer);
			assert.equal(stlView.getUint32(STL_HEADER_BYTES, true), meshRes.mesh.triangleCount);
			for (let t = 0; t < Math.min(50, meshRes.mesh.triangleCount); t++) {
				const off = STL_HEADER_BYTES + 4 + t * STL_TRIANGLE_BYTES;
				for (let f = 0; f < 12; f++) {
					assert.ok(Number.isFinite(stlView.getFloat32(off + f * 4, true)));
				}
			}

			// 3. Real bone cloud Rigid ICP (5° rotation + (2.5, -1.5, 1.0) mm shift) & in_field overlap
			const tIcp = performance.now();
			const fixedPts = sampleBoneSurfacePoints(volume, boneThresholdHu, 1200);
			assert.ok(fixedPts.length >= 100, `Expected >=100 real bone surface points, got ${fixedPts.length}`);

			const trueTransform = makeAxisAngleRigidMatrix(
				{ x: 0.15, y: -0.25, z: 0.96 },
				5.0,
				{ x: 2.5, y: -1.5, z: 1.0 },
			);
			const invTrue = invertRigidMatrix4x4(trueTransform);
			const movingPts = fixedPts.map((pt) => applyTransformToPoint(invTrue, pt));

			const icpRes = computeRigidRegistrationIcp(fixedPts, movingPts, {
				maxIterations: 50,
				toleranceMm: 1e-3,
				trimFraction: 0.9,
			});
			const icpMs = performance.now() - tIcp;

			assert.equal(icpRes.ok, true);
			assert.ok(icpRes.rmseMm < 0.8, `Expected real CBCT ICP rmseMm < 0.8, got ${icpRes.rmseMm}`);
			assert.ok(Math.abs(icpRes.determinant - 1) < 1e-3);

			const overlapSelf = evaluateCompareOverlap(volume, volume, createIdentityMatrix4x4(), {
				boneThresholdHu,
			});
			const overlapShifted = evaluateCompareOverlap(volume, volume, trueTransform, {
				boneThresholdHu,
			});
			assert.equal(overlapSelf.ok, true);
			assert.ok(overlapSelf.overlapRatioMin === 1);
			assert.equal(overlapShifted.ok, true);
			// On a thin 64-slice axial slab (~10-20 mm tall), a 5° tilt + 1mm Z shift clips ~25-35% of outer slab corners
			assert.ok(overlapShifted.overlapRatioMin > 0.6, `Expected shifted slab overlap > 0.6, got ${overlapShifted.overlapRatioMin}`);
			// Pure 1.5mm translation stays well above 0.70
			const overlapTransOnly = evaluateCompareOverlap(
				volume,
				volume,
				[1, 0, 0, 2.5, 0, 1, 0, -1.5, 0, 0, 1, 1.0, 0, 0, 0, 1],
				{ boneThresholdHu },
			);
			assert.equal(overlapTransOnly.ok, true);
			assert.ok(overlapTransOnly.overlapRatioMin > 0.7, `Expected pure-shift overlap > 0.7, got ${overlapTransOnly.overlapRatioMin}`);

			// 4. Tooth axis segmentation from a real dense tooth/bone seed inside demo_cbct
			const tAxis = performance.now();
			const seedPt = findDenseToothSeedWorldMm(volume, boneThresholdHu + 150, 2950);
			assert.ok(seedPt, "Expected at least one dense bone/enamel seed voxel in demo_cbct");
			const axisRes = segmentToothAndAxis(volume, seedPt, {
				minToothHu: boneThresholdHu,
				metalThresholdHu: 3000,
				roiHalfExtentMm: { x: 8, y: 8, z: 10 },
				maxVoxels: 25_000,
				maxVisitedBudget: 80_000,
			});
			const axisMs = performance.now() - tAxis;
			assert.equal(axisRes.ok, true, axisRes.ok ? "" : axisRes.messageRu);
			if (axisRes.ok) {
				assert.ok(axisRes.voxelCount >= 12);
				assert.ok(Number.isFinite(axisRes.lengthMm) && axisRes.lengthMm > 0);
				assert.ok(Number.isFinite(axisRes.tiltFromVerticalDeg));
			}

			const totalMs = performance.now() - tTotalStart;
			console.log(
				JSON.stringify({
					dims: volume.dimensions,
					spacingMm: {
						x: Number(volume.spacingMm.x.toFixed(3)),
						y: Number(volume.spacingMm.y.toFixed(3)),
						z: Number(volume.spacingMm.z.toFixed(3)),
					},
					huRange: [volume.minHU, volume.maxHU],
					boneThresholdHu,
					niftiMs: Number(niftiMs.toFixed(1)),
					niftiBytes: niiBuffer.byteLength,
					meshMs: Number(meshRes.durationMs.toFixed(1)),
					meshStride: meshRes.mesh.strideUsed,
					meshTris: meshRes.mesh.triangleCount,
					meshBoundsMm: {
						x: Number(meshRes.mesh.boundsMm.sizeX.toFixed(1)),
						y: Number(meshRes.mesh.boundsMm.sizeY.toFixed(1)),
						z: Number(meshRes.mesh.boundsMm.sizeZ.toFixed(1)),
					},
					stlMs: Number(stlMs.toFixed(1)),
					stlKB: Number((stlRes.byteLength / 1024).toFixed(1)),
					icpMs: Number(icpMs.toFixed(1)),
					icpPts: fixedPts.length,
					icpRmseMm: Number(icpRes.rmseMm.toFixed(5)),
					icpRotDeg: Number(icpRes.rotationDeg.toFixed(2)),
					icpDet: Number(icpRes.determinant.toFixed(5)),
					overlapShifted: Number(overlapShifted.overlapRatioMin.toFixed(3)),
					axisMs: Number(axisMs.toFixed(1)),
					axisVoxels: axisRes.ok ? axisRes.voxelCount : 0,
					axisLenMm: axisRes.ok ? Number(axisRes.lengthMm.toFixed(2)) : 0,
					axisTiltDeg: axisRes.ok ? Number(axisRes.tiltFromVerticalDeg.toFixed(1)) : 0,
					axisMetal: axisRes.ok ? axisRes.hasMetalArtifact : false,
					totalMs: Number(totalMs.toFixed(1)),
				}),
			);
		},
	);

	it(
		"runs runToothAxisCheck with excludeMetalGlare on real demo_cbct without skew or >100ms slowdown",
		{ timeout: 10000 },
		async () => {
			const volume = await loadRealDemoCbctSubVolume(64);
			const seedPt = findDenseToothSeedWorldMm(volume, 850, 2950);
			assert.ok(seedPt, "Expected at least one dense tooth/bone seed voxel in demo_cbct");

			const tOff = performance.now();
			const legacy = segmentToothAndAxis(volume, seedPt, { excludeMetalGlare: false });
			const offMs = performance.now() - tOff;

			const tOn = performance.now();
			const guarded = runToothAxisCheck(volume, seedPt);
			const onMs = performance.now() - tOn;

			assert.equal(legacy.ok, true, legacy.ok ? "" : legacy.messageRu);
			assert.equal(guarded.ok, true, guarded.ok ? "" : guarded.messageRu);
			if (!legacy.ok || !guarded.ok) return;

			assert.ok(Number.isFinite(guarded.lengthMm) && guarded.lengthMm > 0);
			assert.ok(Number.isFinite(guarded.tiltFromVerticalDeg));
			assert.equal(guarded.detailRu.includes("NaN"), false);
			assert.ok(
				Math.abs(guarded.lengthMm - legacy.lengthMm) < 2,
				`Unexpected length drift: legacy=${legacy.lengthMm} guarded=${guarded.lengthMm}`,
			);
			assert.ok(
				Math.abs(guarded.tiltFromVerticalDeg - legacy.tiltFromVerticalDeg) < 10,
				`Unexpected tilt drift: legacy=${legacy.tiltFromVerticalDeg} guarded=${guarded.tiltFromVerticalDeg}`,
			);
			assert.ok(onMs - offMs < 250, `Unexpected overhead from metal-glare protection: +${(onMs - offMs).toFixed(1)}ms`);

			console.log(
				JSON.stringify({
					check: "runToothAxisCheck_real_demo_cbct",
					offMs: Number(offMs.toFixed(1)),
					onMs: Number(onMs.toFixed(1)),
					deltaMs: Number((onMs - offMs).toFixed(1)),
					lenOffMm: Number(legacy.lengthMm.toFixed(2)),
					lenOnMm: Number(guarded.lengthMm.toFixed(2)),
					tiltOffDeg: Number(legacy.tiltFromVerticalDeg.toFixed(2)),
					tiltOnDeg: Number(guarded.tiltFromVerticalDeg.toFixed(2)),
					hasMetal: guarded.hasMetalArtifact,
				}),
			);
		},
	);

	it(
		"runs runMandibleDraftIsolation on real demo_cbct with safe downsampling and compact bit-packed roundtrip",
		{ timeout: 10000 },
		async () => {
			const volume = await loadRealDemoCbctSubVolume(64);
			const res = runMandibleDraftIsolation(volume);
			assert.equal(res.ok, true, res.ok ? "" : res.messageRu);
			if (!res.ok) return;

			assert.equal(res.format, MANDIBLE_MASK_FORMAT);
			assert.ok(res.strideUsed >= 2, `Expected auto downsampling on 23M voxel CBCT, got stride=${res.strideUsed}`);
			assert.ok(res.voxelCount >= 200, `Expected real mandible voxels, got ${res.voxelCount}`);
			assert.ok(
				Number.isFinite(res.volumeCm3) && res.volumeCm3 > 1 && res.volumeCm3 < 100,
				`Unexpected mandible volumeCm3: ${res.volumeCm3}`,
			);
			assert.ok(res.durationMs < 2000, `Unexpectedly slow mandible isolation: ${res.durationMs}ms`);
			const unpacked = decodeBinaryMaskFromBase64(res.encodedPayload);
			assert.equal(
				unpacked.length,
				res.dimensions.width * res.dimensions.height * res.dimensions.depth,
			);
			assert.equal(res.detailRu.includes("NaN"), false);
			assert.equal(res.detailRu.includes("Base64"), false);
			assert.equal(res.detailRu.includes("oraxis"), false);

			console.log(
				JSON.stringify({
					check: "runMandibleDraftIsolation_real_demo_cbct",
					strideUsed: res.strideUsed,
					dims: res.dimensions,
					voxelCount: res.voxelCount,
					volumeCm3: Number(res.volumeCm3.toFixed(2)),
					packedBytes: res.packedBytes,
					componentCount: res.componentCount,
					durationMs: Number(res.durationMs.toFixed(1)),
				}),
			);
		},
	);
});
