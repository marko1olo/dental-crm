import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import {
	STL_HEADER_BYTES,
	STL_TRIANGLE_BYTES,
	applyTaubinSmoothing,
	encodeMeshToBinaryStl,
	extractBoneSurfaceMesh,
} from "../cbctBoneMeshStl";
import { classifyNiftiFileName, isCompressedNiftiFileName, isNiftiFileName } from "../cbctNiftiIo";

function makeVolume(
	width: number,
	height: number,
	depth: number,
	spacingMm: { x: number; y: number; z: number },
	originMm: { x: number; y: number; z: number },
	fillFn: (x: number, y: number, z: number) => number,
): CbctVoxelVolume {
	const data = new Int16Array(width * height * depth);
	let minHU = 32767;
	let maxHU = -32768;
	for (let z = 0; z < depth; z++) {
		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				const v = fillFn(x, y, z);
				data[z * width * height + y * width + x] = v;
				if (v < minHU) minHU = v;
				if (v > maxHU) maxHU = v;
			}
		}
	}
	return {
		id: "stl-test-cbct",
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

describe("CBCT-W6B: Bone Surface Mesh (Surface Nets) & Binary STL", () => {
	it("extracts smooth outward-oriented mesh of anisotropic r=5mm sphere and encodes valid Binary STL", () => {
		// Anisotropic CBCT spacing: 0.5 x 0.5 x 1.0 mm
		const sx = 0.5;
		const sy = 0.5;
		const sz = 1.0;
		const ox = -10;
		const oy = -10;
		const oz = -8;
		const w = 40;
		const h = 40;
		const d = 16;
		const center = { x: 0, y: 0, z: 0 };
		const radius = 5.0;

		const sphere = makeVolume(w, h, d, { x: sx, y: sy, z: sz }, { x: ox, y: oy, z: oz }, (x, y, z) => {
			const wx = ox + x * sx;
			const wy = oy + y * sy;
			const wz = oz + z * sz;
			const dist = Math.hypot(wx - center.x, wy - center.y, wz - center.z);
			// Smooth HU ramp around radius = 5mm crossing threshold = 400 HU
			const hu = Math.round(400 + (radius - dist) * 350);
			return Math.max(-1000, Math.min(2000, hu));
		});

		const res = extractBoneSurfaceMesh(sphere, { thresholdHu: 400, minComponentVoxels: 10 });
		assert.equal(res.ok, true);
		if (!res.ok) return;

		const { mesh, durationMs } = res;
		assert.ok(mesh.triangleCount > 200, `Expected >200 triangles, got ${mesh.triangleCount}`);
		assert.ok(durationMs < 2000, `Expected fast extraction, got ${durationMs}ms`);
		assert.equal(mesh.strideUsed, 1);

		// Bounding box should closely match sphere diameter 10 mm on all 3 axes
		assert.ok(Math.abs(mesh.boundsMm.sizeX - 10) < 1.2, `Expected sizeX≈10, got ${mesh.boundsMm.sizeX}`);
		assert.ok(Math.abs(mesh.boundsMm.sizeY - 10) < 1.2, `Expected sizeY≈10, got ${mesh.boundsMm.sizeY}`);
		assert.ok(Math.abs(mesh.boundsMm.sizeZ - 10) < 1.5, `Expected sizeZ≈10, got ${mesh.boundsMm.sizeZ}`);

		// True sphere volume = 4/3 * pi * 5^3 ≈ 523.6 mm³ (positive confirms outward orientation!)
		const expectedVol = (4 / 3) * Math.PI * radius * radius * radius;
		assert.ok(mesh.volumeMm3 > 0, `Expected positive signed volume, got ${mesh.volumeMm3}`);
		assert.ok(
			Math.abs(mesh.volumeMm3 - expectedVol) / expectedVol < 0.15,
			`Expected volume ≈ ${expectedVol.toFixed(1)} mm³, got ${mesh.volumeMm3.toFixed(1)} mm³`,
		);

		// >= 99% of triangle face normals must point outward from sphere center
		let outwardCount = 0;
		for (let t = 0; t < mesh.triangleCount; t++) {
			const i0 = mesh.indices[t * 3] ?? 0;
			const i1 = mesh.indices[t * 3 + 1] ?? 0;
			const i2 = mesh.indices[t * 3 + 2] ?? 0;
			const cx = ((mesh.vertices[i0 * 3] ?? 0) + (mesh.vertices[i1 * 3] ?? 0) + (mesh.vertices[i2 * 3] ?? 0)) / 3;
			const cy = ((mesh.vertices[i0 * 3 + 1] ?? 0) + (mesh.vertices[i1 * 3 + 1] ?? 0) + (mesh.vertices[i2 * 3 + 1] ?? 0)) / 3;
			const cz = ((mesh.vertices[i0 * 3 + 2] ?? 0) + (mesh.vertices[i1 * 3 + 2] ?? 0) + (mesh.vertices[i2 * 3 + 2] ?? 0)) / 3;
			const nx = mesh.faceNormals[t * 3] ?? 0;
			const ny = mesh.faceNormals[t * 3 + 1] ?? 0;
			const nz = mesh.faceNormals[t * 3 + 2] ?? 0;
			const dot = nx * (cx - center.x) + ny * (cy - center.y) + nz * (cz - center.z);
			if (dot > 0) outwardCount++;
		}
		const outwardRatio = outwardCount / mesh.triangleCount;
		assert.ok(outwardRatio >= 0.99, `Expected >=99% outward normals, got ${(outwardRatio * 100).toFixed(2)}%`);

		// Binary STL validation: exact byte length, 80-byte PII-free header, zero NaN/Infinity
		const stl = encodeMeshToBinaryStl(mesh, "DENTE Mandible Иван Петров");
		assert.equal(stl.ok, true);
		if (!stl.ok) return;

		assert.equal(stl.byteLength, 84 + 50 * mesh.triangleCount);
		assert.equal(stl.buffer.byteLength, 84 + 50 * mesh.triangleCount);
		const view = new DataView(stl.buffer);
		assert.equal(view.getUint32(STL_HEADER_BYTES, true), mesh.triangleCount);

		// Verify Cyrillic patient PII was stripped by ASCII sanitizer
		assert.ok(!/[А-Яа-яЁё]/.test(stl.headerAscii));

		// Check every float32 in every triangle is finite
		for (let t = 0; t < mesh.triangleCount; t++) {
			const base = STL_HEADER_BYTES + 4 + t * STL_TRIANGLE_BYTES;
			for (let f = 0; f < 12; f++) {
				const val = view.getFloat32(base + f * 4, true);
				assert.ok(Number.isFinite(val), `Non-finite float32 at tri=${t} field=${f}`);
			}
			assert.equal(view.getUint16(base + 48, true), 0);
		}
	});

	it("removes floating 2-voxel dust specks while preserving main jaw bone component", () => {
		const vol = makeVolume(20, 20, 20, { x: 1, y: 1, z: 1 }, { x: 0, y: 0, z: 0 }, (x, y, z) => {
			// Main jaw block: 8x8x8 = 512 voxels
			if (x >= 6 && x <= 13 && y >= 6 && y <= 13 && z >= 6 && z <= 13) return 900;
			// 3 isolated 2-voxel dust shards
			if (x === 1 && y === 1 && (z === 1 || z === 2)) return 1000;
			if (x === 18 && y === 1 && (z === 1 || z === 2)) return 1000;
			if (x === 1 && y === 18 && (z === 17 || z === 18)) return 1000;
			return -900;
		});

		const res = extractBoneSurfaceMesh(vol, { thresholdHu: 400, minComponentVoxels: 8, keepLargestK: 1 });
		assert.equal(res.ok, true);
		if (!res.ok) return;

		assert.equal(res.mesh.totalComponents, 4);
		assert.equal(res.mesh.keptComponents, 1);
		assert.equal(res.mesh.keptVoxelCount, 512);
		assert.equal(res.mesh.removedVoxelCount, 6);
		// Bounds must tightly hug the main block [5..14], not the corners at 1 or 18
		assert.ok(res.mesh.boundsMm.minX >= 4.5 && res.mesh.boundsMm.maxX <= 14.5);
	});

	it("returns honest failures on empty air, disposed volume, invalid zRange, and enforces auto-stride triangle budget", () => {
		const air = makeVolume(10, 10, 10, { x: 1, y: 1, z: 1 }, { x: 0, y: 0, z: 0 }, () => -950);
		const emptyRes = extractBoneSurfaceMesh(air, { thresholdHu: 400 });
		assert.equal(emptyRes.ok, false);
		if (!emptyRes.ok) {
			assert.equal(emptyRes.code, "NO_SURFACE_VOXELS");
			assert.ok(emptyRes.messageRu.includes("нет костной ткани"));
		}

		const disposed: CbctVoxelVolume = { ...air, data: null, isDisposed: true };
		const disposedRes = extractBoneSurfaceMesh(disposed);
		assert.equal(disposedRes.ok, false);
		if (!disposedRes.ok) assert.equal(disposedRes.code, "INVALID_VOLUME");

		const badZ = extractBoneSurfaceMesh(air, { zRange: { minZ: 8, maxZ: 2 } });
		assert.equal(badZ.ok, false);
		if (!badZ.ok) assert.equal(badZ.code, "INVALID_Z_RANGE");

		// Auto-stride increases stride to satisfy tight maxTriangles budget
		const bigBlock = makeVolume(28, 28, 28, { x: 0.5, y: 0.5, z: 0.5 }, { x: 0, y: 0, z: 0 }, (x, y, z) =>
			x >= 4 && x <= 23 && y >= 4 && y <= 23 && z >= 4 && z <= 23 ? 850 : -900,
		);
		const budgetRes = extractBoneSurfaceMesh(bigBlock, { maxTriangles: 1500, autoStride: true });
		assert.equal(budgetRes.ok, true);
		if (budgetRes.ok) {
			assert.ok(budgetRes.mesh.strideUsed >= 2, `Expected auto stride >= 2, got ${budgetRes.mesh.strideUsed}`);
			assert.ok(budgetRes.mesh.triangleCount <= 1500);
		}

		// Non-finite coordinate rejected by STL encoder
		const badStl = encodeMeshToBinaryStl({
			vertices: new Float32Array([0, 0, 0, 1, 0, 0, Number.NaN, 1, 0]),
			indices: new Uint32Array([0, 1, 2]),
			faceNormals: new Float32Array([0, 0, 1]),
			vertexCount: 3,
			triangleCount: 1,
			strideUsed: 1,
			thresholdHu: 400,
			keptVoxelCount: 1,
			removedVoxelCount: 0,
			totalComponents: 1,
			keptComponents: 1,
			boundsMm: { minX: 0, maxX: 1, minY: 0, maxY: 1, minZ: 0, maxZ: 0, sizeX: 1, sizeY: 1, sizeZ: 0 },
			volumeMm3: 0,
		});
		assert.equal(badStl.ok, false);
		if (!badStl.ok) assert.equal(badStl.code, "NON_FINITE_COORDINATE");

		// NIfTI file name dispatcher helper
		assert.equal(isNiftiFileName("scan.nii"), true);
		assert.equal(isNiftiFileName("scan.nii.gz"), false);
		assert.equal(isCompressedNiftiFileName("scan.NII.GZ"), true);
		assert.equal(classifyNiftiFileName("study.nii"), "nifti");
		assert.equal(classifyNiftiFileName("study.nii.gz"), "nifti_gzip");
		assert.equal(classifyNiftiFileName("slice.dcm"), "other");
	});

	it("applies Taubin smoothing (a=0.5, b=-0.53) preserving mesh volume without shrinkage", () => {
		const block = makeVolume(20, 20, 20, { x: 0.5, y: 0.5, z: 0.5 }, { x: 0, y: 0, z: 0 }, (x, y, z) =>
			x >= 4 && x <= 15 && y >= 4 && y <= 15 && z >= 4 && z <= 15 ? 900 : -900,
		);
		const rawRes = extractBoneSurfaceMesh(block, { thresholdHu: 400, minComponentVoxels: 8 });
		const smoothRes = extractBoneSurfaceMesh(block, {
			thresholdHu: 400,
			minComponentVoxels: 8,
			smoothIterations: 5,
			smoothLambda: 0.5,
			smoothMu: -0.53,
		});
		assert.equal(rawRes.ok, true);
		assert.equal(smoothRes.ok, true);
		if (!rawRes.ok || !smoothRes.ok) return;

		assert.equal(smoothRes.mesh.triangleCount, rawRes.mesh.triangleCount);
		assert.equal(smoothRes.mesh.vertexCount, rawRes.mesh.vertexCount);
		// Vertices actually moved (staircase corners smoothed)
		let maxMove = 0;
		for (let i = 0; i < rawRes.mesh.vertices.length; i++) {
			const diff = Math.abs((smoothRes.mesh.vertices[i] ?? 0) - (rawRes.mesh.vertices[i] ?? 0));
			if (diff > maxMove) maxMove = diff;
		}
		assert.ok(maxMove > 0.01, `Expected Taubin smoothing to move corner vertices, got maxMove=${maxMove}`);
		// Volume drift stays < 3% (zero Laplacian collapse!)
		const relDrift = Math.abs(smoothRes.mesh.volumeMm3 - rawRes.mesh.volumeMm3) / rawRes.mesh.volumeMm3;
		assert.ok(relDrift < 0.03, `Expected Taubin volume drift < 3%, got ${(relDrift * 100).toFixed(2)}%`);

		// Direct helper with iterations=0 returns untouched geometry copy
		const noop = applyTaubinSmoothing(rawRes.mesh.vertices, rawRes.mesh.indices, rawRes.mesh.triangleCount, {
			iterations: 0,
		});
		assert.deepEqual(Array.from(noop.vertices), Array.from(rawRes.mesh.vertices));
	});
});
