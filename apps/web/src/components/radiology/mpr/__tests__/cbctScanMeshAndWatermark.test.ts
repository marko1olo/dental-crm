import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CbctVoxelVolume, Point3D } from "../../cbctMprMath";
import {
	computeDoctorSignatureDigest,
	isVerifiedDigitalSignature,
	renderDoctorStampBadge,
} from "../../radiologyLegalWatermark";
import { encodeMeshToBinaryStl, extractBoneSurfaceMesh } from "../cbctBoneMeshStl";
import {
	SCAN_MESH_DAMAGED_MESSAGE_RU,
	SCAN_METERS_SCALE_WARNING_RU,
	alignScanMeshToCt,
	parseAsciiStlMesh,
	parseBinaryStlMesh,
	parsePlyMesh,
	parseScanMeshBuffer,
	type ParsedScanMesh,
} from "../cbctScanMeshLoader";
import { applyTransformToPoint, invertRigidMatrix4x4, type RigidMatrix4x4 } from "../cbctVolumeCompare";

function makeJawVolume(): CbctVoxelVolume {
	const w = 28;
	const h = 24;
	const d = 18;
	const spacing = { x: 0.5, y: 0.5, z: 0.5 };
	const origin = { x: -7, y: -6, z: -4.5 };
	const data = new Int16Array(w * h * d);
	data.fill(-900);
	for (let z = 0; z < d; z++) {
		const wz = origin.z + z * spacing.z;
		for (let y = 0; y < h; y++) {
			const wy = origin.y + y * spacing.y;
			for (let x = 0; x < w; x++) {
				const wx = origin.x + x * spacing.x;
				// Asymmetric L-shaped dental ridge block so ICP rotation is uniquely determined
				const inMain = Math.abs(wx) <= 4.5 && wy >= -2.5 && wy <= 2.5 && Math.abs(wz) <= 2.5;
				const inHook = wx >= 1.5 && wx <= 4.5 && wy >= -4.5 && wy <= 2.5 && Math.abs(wz) <= 2.5;
				if (inMain || inHook) {
					data[z * w * h + y * w + x] = 950;
				}
			}
		}
	}
	return {
		id: "scan-to-ct-test",
		dimensions: { width: w, height: h, depth: d },
		spacingMm: spacing,
		originMm: origin,
		physicalSizeMm: { x: w * spacing.x, y: h * spacing.y, z: d * spacing.z },
		data,
		minHU: -900,
		maxHU: 950,
		isDisposed: false,
	};
}

function makeBinaryPlyQuad(): ArrayBuffer {
	const header = [
		"ply",
		"format binary_little_endian 1.0",
		"element vertex 4",
		"property float x",
		"property float y",
		"property float z",
		"element face 1",
		"property list uchar int vertex_indices",
		"end_header\n",
	].join("\n");
	const headerBytes = new TextEncoder().encode(header);
	const bodySize = 4 * 12 + (1 + 4 * 4);
	const buf = new ArrayBuffer(headerBytes.length + bodySize);
	new Uint8Array(buf).set(headerBytes, 0);
	const view = new DataView(buf);
	let off = headerBytes.length;
	const verts: readonly [number, number, number][] = [
		[0, 0, 0],
		[2, 0, 0],
		[2, 3, 0],
		[0, 3, 0],
	];
	for (const [x, y, z] of verts) {
		view.setFloat32(off, x, true);
		view.setFloat32(off + 4, y, true);
		view.setFloat32(off + 8, z, true);
		off += 12;
	}
	view.setUint8(off, 4);
	off += 1;
	for (let i = 0; i < 4; i++) {
		view.setInt32(off, i, true);
		off += 4;
	}
	return buf;
}

describe("CBCT-W6E: Honest SHA-256 Watermark + STL/PLY Scan Loader + scan_to_ct Alignment", () => {
	it("never fabricates GOST/QES signatures in radiologyLegalWatermark without real CryptoPro hash", () => {
		const digest1 = computeDoctorSignatureDigest("Иванов И.И.", "pat-42", "2026-12-20T12:00:00Z");
		const digest2 = computeDoctorSignatureDigest("Иванов И.И.", "pat-42", "2026-12-20T12:00:00Z");
		const digestOther = computeDoctorSignatureDigest("Петров П.П.", "pat-42", "2026-12-20T12:00:00Z");

		assert.equal(digest1, digest2);
		assert.notEqual(digest1, digestOther);
		assert.ok(digest1.includes("SHA-256"), `Expected honest SHA-256 label, got: ${digest1}`);
		assert.equal(/ГОСТ/i.test(digest1), false, `Must never fake GOST label: ${digest1}`);
		assert.equal(/ЭЦП/i.test(digest1), false, `Must never fake QES/ЭЦП label: ${digest1}`);

		assert.equal(isVerifiedDigitalSignature({ doctorFullName: "Иванов И.И." }), false);
		assert.equal(
			isVerifiedDigitalSignature({ doctorFullName: "Иванов И.И.", digitalSignatureHash: "PKCS7_BASE64_SIG" }),
			true,
		);

		// Capture canvas draw text calls for renderDoctorStampBadge (unsigned vs signed)
		const drawnUnsigned: string[] = [];
		const drawnSigned: string[] = [];
		const makeMockCtx = (sink: string[]): CanvasRenderingContext2D => {
			const stub: Record<string, unknown> = {
				save: () => undefined,
				restore: () => undefined,
				beginPath: () => undefined,
				arc: () => undefined,
				fill: () => undefined,
				stroke: () => undefined,
				setLineDash: () => undefined,
				fillText: (text: string) => {
					sink.push(text);
				},
				strokeStyle: "",
				fillStyle: "",
				lineWidth: 1,
				font: "",
				textAlign: "center",
				textBaseline: "middle",
			};
			return stub as CanvasRenderingContext2D;
		};

		renderDoctorStampBadge(makeMockCtx(drawnUnsigned), 50, 50, { doctorFullName: "Иванов И.И." });
		assert.equal(drawnUnsigned.some((t) => /ГОСТ/i.test(t)), false);
		assert.ok(drawnUnsigned.some((t) => t.includes("БЕЗ ЭЦП")));
		assert.ok(drawnUnsigned.some((t) => t.includes("SHA-256")));

		renderDoctorStampBadge(makeMockCtx(drawnSigned), 50, 50, {
			doctorFullName: "Иванов И.И.",
			digitalSignatureHash: "REAL_CRYPTOPRO_P7S",
		});
		assert.ok(drawnSigned.some((t) => t.includes("ПОДПИСАНО ВРАЧОМ")));
		assert.equal(drawnSigned.some((t) => /ГОСТ/i.test(t)), false);
	});

	it("roundtrips Binary STL from encodeMeshToBinaryStl and parses ASCII STL + ASCII/Binary PLY", () => {
		const vol = makeJawVolume();
		const meshRes = extractBoneSurfaceMesh(vol, { thresholdHu: 400, minComponentVoxels: 8 });
		assert.equal(meshRes.ok, true);
		if (!meshRes.ok) return;

		const stlEnc = encodeMeshToBinaryStl(meshRes.mesh, "DENTE Test Scan");
		assert.equal(stlEnc.ok, true);
		if (!stlEnc.ok) return;

		const parsedBin = parseScanMeshBuffer(stlEnc.buffer);
		assert.equal(parsedBin.ok, true);
		if (parsedBin.ok) {
			assert.equal(parsedBin.mesh.format, "stl_binary");
			assert.equal(parsedBin.mesh.triangleCount, meshRes.mesh.triangleCount);
			assert.ok(Math.abs(parsedBin.mesh.boundsMm.sizeX - meshRes.mesh.boundsMm.sizeX) < 1e-3);
		}

		// ASCII STL (single triangle)
		const asciiStl = [
			"solid tooth",
			"  facet normal 0 0 1",
			"    outer loop",
			"      vertex 0 0 0",
			"      vertex 4 0 0",
			"      vertex 0 3 0",
			"    endloop",
			"  endfacet",
			"endsolid tooth",
		].join("\n");
		const parsedAscii = parseAsciiStlMesh(asciiStl);
		assert.equal(parsedAscii.ok, true);
		if (parsedAscii.ok) {
			assert.equal(parsedAscii.mesh.format, "stl_ascii");
			assert.equal(parsedAscii.mesh.triangleCount, 1);
			assert.equal(parsedAscii.mesh.boundsMm.sizeX, 4);
			assert.equal(parsedAscii.mesh.boundsMm.sizeY, 3);
		}

		// ASCII PLY (quad fan-triangulated into 2 triangles)
		const asciiPly = [
			"ply",
			"format ascii 1.0",
			"element vertex 4",
			"property float x",
			"property float y",
			"property float z",
			"element face 1",
			"property list uchar int vertex_indices",
			"end_header",
			"0 0 0",
			"5 0 0",
			"5 2 0",
			"0 2 0",
			"4 0 1 2 3",
		].join("\n");
		const parsedPlyAscii = parsePlyMesh(new TextEncoder().encode(asciiPly).buffer);
		assert.equal(parsedPlyAscii.ok, true);
		if (parsedPlyAscii.ok) {
			assert.equal(parsedPlyAscii.mesh.format, "ply_ascii");
			assert.equal(parsedPlyAscii.mesh.triangleCount, 2);
			assert.equal(parsedPlyAscii.mesh.vertexCount, 4);
		}

		// Binary little-endian PLY (quad → 2 triangles)
		const parsedPlyBin = parseScanMeshBuffer(makeBinaryPlyQuad());
		assert.equal(parsedPlyBin.ok, true);
		if (parsedPlyBin.ok) {
			assert.equal(parsedPlyBin.mesh.format, "ply_binary_le");
			assert.equal(parsedPlyBin.mesh.triangleCount, 2);
			assert.equal(parsedPlyBin.mesh.boundsMm.sizeY, 3);
		}
	});

	it("rejects empty, truncated, corrupted, and oversized scan files with honest Russian message", () => {
		const emptyRes = parseScanMeshBuffer(new ArrayBuffer(0));
		assert.equal(emptyRes.ok, false);
		if (!emptyRes.ok) {
			assert.equal(emptyRes.code, "EMPTY_BUFFER");
			assert.equal(emptyRes.messageRu, SCAN_MESH_DAMAGED_MESSAGE_RU);
		}

		const truncRes = parseBinaryStlMesh(new ArrayBuffer(40));
		assert.equal(truncRes.ok, false);
		if (!truncRes.ok) {
			assert.equal(truncRes.code, "TRUNCATED_DATA");
			assert.ok(truncRes.messageRu.includes("Файл скана повреждён"));
		}

		// Binary STL claiming 1000 triangles inside an 84-byte buffer
		const lying = new ArrayBuffer(84);
		new DataView(lying).setUint32(80, 1000, true);
		const lyingRes = parseBinaryStlMesh(lying);
		assert.equal(lyingRes.ok, false);
		if (!lyingRes.ok) assert.equal(lyingRes.code, "TRUNCATED_DATA");

		// Exceeds maxTriangles budget
		const bigClaim = new ArrayBuffer(84);
		new DataView(bigClaim).setUint32(80, 500, true);
		const capRes = parseBinaryStlMesh(bigClaim, { maxTriangles: 100 });
		assert.equal(capRes.ok, false);
		if (!capRes.ok) assert.equal(capRes.code, "LIMIT_EXCEEDED");

		// Broken ASCII STL with incomplete facet
		const badAscii = parseAsciiStlMesh("solid x\nvertex 0 0 0\nvertex 1 0 0\nendsolid x");
		assert.equal(badAscii.ok, false);
		if (!badAscii.ok) assert.equal(badAscii.code, "INVALID_GEOMETRY");
	});

	it("aligns a rotated/shifted intraoral scan mesh back onto its CBCT jaw (`scan_to_ct`)", () => {
		const ctVol = makeJawVolume();
		const meshRes = extractBoneSurfaceMesh(ctVol, { thresholdHu: 400, minComponentVoxels: 8 });
		assert.equal(meshRes.ok, true);
		if (!meshRes.ok) return;

		// Build a shifted & 8° rotated copy of the extracted jaw surface mesh
		const angleRad = (8 * Math.PI) / 180;
		const c = Math.cos(angleRad);
		const s = Math.sin(angleRad);
		const trueTransform: RigidMatrix4x4 = [
			c, -s, 0, 2.5,
			s, c, 0, -1.5,
			0, 0, 1, 1.0,
			0, 0, 0, 1,
		];
		const invTrue = invertRigidMatrix4x4(trueTransform);

		const movedVerts = new Float32Array(meshRes.mesh.vertices.length);
		for (let i = 0; i < meshRes.mesh.vertexCount; i++) {
			const pt: Point3D = {
				x: meshRes.mesh.vertices[i * 3] ?? 0,
				y: meshRes.mesh.vertices[i * 3 + 1] ?? 0,
				z: meshRes.mesh.vertices[i * 3 + 2] ?? 0,
			};
			const moved = applyTransformToPoint(invTrue, pt);
			movedVerts[i * 3] = moved.x;
			movedVerts[i * 3 + 1] = moved.y;
			movedVerts[i * 3 + 2] = moved.z;
		}
		const scanMesh: ParsedScanMesh = {
			format: "stl_binary",
			vertices: movedVerts,
			indices: meshRes.mesh.indices,
			vertexCount: meshRes.mesh.vertexCount,
			triangleCount: meshRes.mesh.triangleCount,
			boundsMm: meshRes.mesh.boundsMm,
		};

		const aligned = alignScanMeshToCt(ctVol, scanMesh, {
			boneThresholdHu: 400,
			maxIterations: 50,
			toleranceMm: 1e-3,
			trimFraction: 0.9,
		});
		assert.equal(aligned.ok, true);
		assert.ok(aligned.ctSampleCount > 50);
		assert.ok(aligned.scanSampleCount > 50);
		assert.ok(aligned.rmseMm < 0.8, `Expected scan_to_ct rmseMm < 0.8, got ${aligned.rmseMm}`);
		assert.ok(Math.abs(aligned.determinant - 1) < 1e-3);
	});

	it("deduplicates STL vertices at 1e-4 mm quantization and warns when bbox < 1.0 (suspected meters scale)", () => {
		// Unit cube: 12 triangles = 36 raw vertices -> deduplicated to 8 unique vertices (4.5x savings!)
		const corners: readonly [number, number, number][] = [
			[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0],
			[0, 0, 10], [10, 0, 10], [10, 10, 10], [0, 10, 10],
		];
		const faces: readonly [number, number, number][] = [
			[0, 2, 1], [0, 3, 2],
			[4, 5, 6], [4, 6, 7],
			[0, 1, 5], [0, 5, 4],
			[2, 3, 7], [2, 7, 6],
			[0, 4, 7], [0, 7, 3],
			[1, 2, 6], [1, 6, 5],
		];
		const buf = new ArrayBuffer(84 + faces.length * 50);
		const view = new DataView(buf);
		view.setUint32(80, faces.length, true);
		let off = 84;
		for (const [a, b, c] of faces) {
			view.setFloat32(off, 0, true);
			view.setFloat32(off + 4, 0, true);
			view.setFloat32(off + 8, 1, true);
			for (let k = 0; k < 3; k++) {
				const idx = k === 0 ? a : k === 1 ? b : c;
				const pt = corners[idx] ?? [0, 0, 0];
				const jitter = k === 0 && a === 0 ? 0.00002 : 0; // within 1e-4 mm tolerance
				view.setFloat32(off + 12 + k * 12, pt[0] + jitter, true);
				view.setFloat32(off + 16 + k * 12, pt[1], true);
				view.setFloat32(off + 20 + k * 12, pt[2], true);
			}
			off += 50;
		}
		const binCube = parseBinaryStlMesh(buf);
		assert.equal(binCube.ok, true);
		if (binCube.ok) {
			assert.equal(binCube.mesh.triangleCount, 12);
			assert.equal(binCube.mesh.vertexCount, 8);
			assert.equal(binCube.mesh.suspectedMetersScale, undefined);
			assert.equal(binCube.mesh.warningsRu, undefined);
		}

		// ASCII STL in meters (0.05 m = 50 mm, bbox max 0.05 < 1.0) -> honest scale warning!
		const meterStl = [
			"solid arch_meters",
			"  facet normal 0 0 1",
			"    outer loop",
			"      vertex 0 0 0",
			"      vertex 0.05 0 0",
			"      vertex 0 0.04 0",
			"    endloop",
			"  endfacet",
			"  facet normal 0 0 1",
			"    outer loop",
			"      vertex 0.05 0 0",
			"      vertex 0.05 0.04 0",
			"      vertex 0 0.04 0",
			"    endloop",
			"  endfacet",
			"endsolid arch_meters",
		].join("\n");
		const meterRes = parseAsciiStlMesh(meterStl);
		assert.equal(meterRes.ok, true);
		if (meterRes.ok) {
			assert.equal(meterRes.mesh.triangleCount, 2);
			assert.equal(meterRes.mesh.vertexCount, 4);
			assert.equal(meterRes.mesh.suspectedMetersScale, true);
			assert.ok(meterRes.mesh.warningsRu?.includes(SCAN_METERS_SCALE_WARNING_RU));
		}
	});
});
