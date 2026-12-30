/**
 * batch235ScanMeshMaxBytesAnd2dSdfEps6G.test.tsx — Strict 6G test suite for Batch 235:
 * 1. 4 GB RAM pre-read guard for intraoral scan meshes (`.stl` / `.ply`) in `CbctTools3DMenu`
 *    + `DenteFileDropzone` (`MAX_SCAN_MESH_BYTES = 100 MB`, `maxBytes`, `onReject`, format & empty
 *    checks strictly BEFORE `file.arrayBuffer()` is called).
 * 2. Header bounds & zero-allocation defenses in `cbctScanMeshLoader.ts` against hostile binary STL
 *    (`triCount = 0xFFFFFFFF`), truncated ASCII/Binary LE PLY (`element vertex 1_000_000` in 120 B),
 *    `element face 99_999_999`, binary PLY face list `cnt = 0xFFFFFFFF`, non-finite caps (`Infinity`),
 *    and `maxBytes` pre-decode caps.
 * 3. Dimensionless 2D SDF boundary epsilon (`pxEps = 1e-4`) + coordinate clamping in
 *    `computeSignedDistanceMapSlice` across scales (`0.05`, `0.5`, `5.0 mm`), preserving edge rows
 *    under float32 jitter (`±1e-6 px`) while rejecting real offsets (`0.01 px`, `1 px`).
 * 4. Streaming `Blob` ZIP handoff in `CbctSecondStudyModal` (no upfront `zipFile.arrayBuffer()`).
 *
 * All fixtures are 100% synthetic (152-ФЗ clean, <= 1 MB RAM, <= 10s).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import type { CbctVoxelVolume } from "../components/radiology/cbctMprMath";
import {
	MAX_SCAN_MESH_BYTES,
	isSupportedScanMeshFileName,
	parseAsciiStlMesh,
	parseBinaryStlMesh,
	parsePlyMesh,
	parseScanMeshBuffer,
} from "../components/radiology/mpr/cbctScanMeshLoader";
import {
	computeSignedDistanceMapSlice,
	createIdentityMatrix4x4,
	type RigidMatrix4x4,
} from "../components/radiology/mpr/cbctVolumeCompare";
import { CbctTools3DMenu } from "../components/radiology/mpr/CbctTools3DMenu";
import { CbctSecondStudyModal } from "../components/radiology/mpr/compare/CbctSecondStudyModal";
import { DenteFileDropzone } from "../components/ui/DenteFileDropzone";

function makeSphereVolume(id: string): CbctVoxelVolume {
	const width = 16;
	const height = 16;
	const depth = 12;
	const spacingMm = { x: 0.6, y: 0.6, z: 0.6 };
	const originMm = { x: -4.8, y: -4.8, z: -3.6 };
	const data = new Int16Array(width * height * depth);
	data.fill(-900);
	for (let z = 3; z < 9; z++) {
		for (let y = 5; y < 11; y++) {
			for (let x = 5; x < 11; x++) {
				data[z * width * height + y * width + x] = 950;
			}
		}
	}
	return {
		id,
		dimensions: { width, height, depth },
		spacingMm,
		originMm,
		physicalSizeMm: { x: width * 0.6, y: height * 0.6, z: depth * 0.6 },
		data,
		minHU: -900,
		maxHU: 950,
		isCalibrated: true,
		isDisposed: false,
	};
}

function makeTranslation2d(tx: number, ty: number): RigidMatrix4x4 {
	return [
		1, 0, 0, tx,
		0, 1, 0, ty,
		0, 0, 1, 0,
		0, 0, 0, 1,
	];
}

function makeBinaryPlyWithHeaderAndBody(headerLines: readonly string[], bodyBytes: Uint8Array): ArrayBuffer {
	const header = `${headerLines.join("\n")}\n`;
	const headerBytes = new TextEncoder().encode(header);
	const out = new Uint8Array(headerBytes.length + bodyBytes.length);
	out.set(headerBytes, 0);
	out.set(bodyBytes, headerBytes.length);
	return out.buffer;
}

interface DispatcherContainer {
	H: unknown;
}

function isDispatcherContainer(value: unknown): value is DispatcherContainer {
	return typeof value === "object" && value !== null && "H" in value;
}

function createComponentRenderHarness() {
	const states: unknown[] = [];
	const refs: Array<{ current: unknown }> = [];
	const memos: Array<{ value: unknown; deps: readonly unknown[] }> = [];
	const callbacks: Array<{ fn: unknown; deps: readonly unknown[] }> = [];
	let stateIdx = 0;
	let refIdx = 0;
	let memoIdx = 0;
	let cbIdx = 0;
	let idIdx = 0;

	const depsEqual = (a: readonly unknown[], b: readonly unknown[]) =>
		a.length === b.length && a.every((item, i) => Object.is(item, b[i]));

	const dispatcher = {
		useState<T>(initial: T | (() => T)): [T, React.Dispatch<React.SetStateAction<T>>] {
			const idx = stateIdx++;
			if (!(idx in states)) {
				states[idx] = typeof initial === "function" ? (initial as () => T)() : initial;
			}
			const setter: React.Dispatch<React.SetStateAction<T>> = (action) => {
				states[idx] =
					typeof action === "function"
						? (action as (prev: T) => T)(states[idx] as T)
						: action;
			};
			return [states[idx] as T, setter];
		},
		useRef<T>(initial: T): React.MutableRefObject<T> {
			const idx = refIdx++;
			if (!(idx in refs)) {
				refs[idx] = { current: initial };
			}
			return refs[idx] as React.MutableRefObject<T>;
		},
		useMemo<T>(factory: () => T, deps: readonly unknown[] | undefined): T {
			const idx = memoIdx++;
			const nextDeps = deps ?? [];
			const prev = memos[idx];
			if (prev && depsEqual(prev.deps, nextDeps)) {
				return prev.value as T;
			}
			const value = factory();
			memos[idx] = { value, deps: nextDeps };
			return value;
		},
		useCallback<T extends (...args: never[]) => unknown>(fn: T, deps: readonly unknown[]): T {
			const idx = cbIdx++;
			const prev = callbacks[idx];
			if (prev && depsEqual(prev.deps, deps)) {
				return prev.fn as T;
			}
			callbacks[idx] = { fn, deps };
			return fn;
		},
		useEffect(): void {
			// Skip passive effects in unit harness
		},
		useLayoutEffect(): void {
			// Skip layout effects in unit harness
		},
		useId(): string {
			return `:b235-${idIdx++}:`;
		},
	};

	const internalsCandidate: unknown = Reflect.get(
		React,
		"__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE",
	);
	assert.ok(isDispatcherContainer(internalsCandidate), "React 19 internal dispatcher slot must exist");

	return {
		render<P>(Component: React.FC<P>, props: P): React.ReactNode {
			const prev = internalsCandidate.H;
			internalsCandidate.H = dispatcher;
			stateIdx = 0;
			refIdx = 0;
			memoIdx = 0;
			cbIdx = 0;
			idIdx = 0;
			try {
				return Component(props);
			} finally {
				internalsCandidate.H = prev;
			}
		},
	};
}

function findElement(
	node: React.ReactNode,
	predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean,
): React.ReactElement<Record<string, unknown>> | null {
	if (!node || typeof node !== "object") return null;
	if (Array.isArray(node)) {
		for (const child of node) {
			const found = findElement(child, predicate);
			if (found) return found;
		}
		return null;
	}
	if (React.isValidElement<Record<string, unknown>>(node)) {
		if (predicate(node)) return node;
		const directPropResult = findElement(node.props.children as React.ReactNode, predicate);
		if (directPropResult) return directPropResult;
		return null;
	}
	return null;
}

function collectText(node: React.ReactNode): string {
	if (node === null || node === undefined || typeof node === "boolean") return "";
	if (typeof node === "string" || typeof node === "number") return String(node);
	if (Array.isArray(node)) return node.map(collectText).join(" ");
	if (React.isValidElement<Record<string, unknown>>(node)) {
		return collectText(node.props.children as React.ReactNode);
	}
	return "";
}

function makeTrappedFile(name: string, size: number): {
	readonly file: File;
	readonly wasArrayBufferCalled: () => boolean;
} {
	let arrayBufferCalled = false;
	const file = new File([], name, { type: "application/octet-stream", lastModified: 0 });
	Object.defineProperty(file, "size", { value: size, configurable: true });
	Object.defineProperty(file, "arrayBuffer", {
		value: async (): Promise<ArrayBuffer> => {
			arrayBufferCalled = true;
			throw new Error("arrayBuffer must not be called before pre-read validation");
		},
		configurable: true,
	});
	return {
		file,
		wasArrayBufferCalled: () => arrayBufferCalled,
	};
}

describe("Batch235: 4 GB RAM pre-read guard for scan meshes (.stl/.ply) in CbctTools3DMenu", () => {
	const forbiddenJargon = [/\bICP\b/i, /\bUUID\b/i, /\bAPI\b/i, /1 клик/i, /\bNIfTI\b/i];

	it("exports MAX_SCAN_MESH_BYTES (100 MB) and validates scan mesh extensions accurately", () => {
		assert.equal(MAX_SCAN_MESH_BYTES, 100 * 1024 * 1024);
		assert.equal(isSupportedScanMeshFileName("upper_arch.stl"), true);
		assert.equal(isSupportedScanMeshFileName("UPPER_ARCH.STL"), true);
		assert.equal(isSupportedScanMeshFileName("  lower_jaw.ply  "), true);
		assert.equal(isSupportedScanMeshFileName("archive.zip"), false);
		assert.equal(isSupportedScanMeshFileName("scan.obj"), false);
		assert.equal(isSupportedScanMeshFileName("mesh.stl.txt"), false);
		assert.equal(isSupportedScanMeshFileName("stl"), false);
		assert.equal(isSupportedScanMeshFileName(""), false);
	});

	it("rejects oversized, empty, and wrong-format scan files BEFORE file.arrayBuffer()", async () => {
		const harness = createComponentRenderHarness();
		const vol = makeSphereVolume("b235-ui");
		let tree = harness.render(CbctTools3DMenu, { volume: vol, studyId: "b235", initialOpen: true });

		const scanDropzone = findElement(
			tree,
			(el) => el.type === DenteFileDropzone && el.props.testId === "cbct-tools-3d-file-input",
		);
		assert.ok(scanDropzone, "Scan DenteFileDropzone must be rendered");
		assert.equal(scanDropzone.props.accept, ".stl,.ply");
		assert.equal(scanDropzone.props.maxBytes, MAX_SCAN_MESH_BYTES);
		assert.equal(typeof scanDropzone.props.onReject, "function");

		const onFilesSelected = scanDropzone.props.onFilesSelected as (files: File[]) => void;
		const onReject = scanDropzone.props.onReject as (reason: string) => void;

		// 1. Oversized STL (100 MB + 1 B)
		const hugeStl = makeTrappedFile("huge_arch.stl", MAX_SCAN_MESH_BYTES + 1);
		onFilesSelected([hugeStl.file]);
		await Promise.resolve();
		assert.equal(hugeStl.wasArrayBufferCalled(), false, "Oversized .stl must never invoke arrayBuffer()");
		tree = harness.render(CbctTools3DMenu, { volume: vol, studyId: "b235", initialOpen: true });
		let feedbackText = collectText(findElement(tree, (el) => el.props["data-testid"] === "cbct-tools-3d-feedback"));
		assert.ok(feedbackText.includes("Файл слишком большой"));
		assert.ok(feedbackText.includes("100 МБ"));
		for (const rx of forbiddenJargon) {
			assert.equal(rx.test(feedbackText), false, `Forbidden jargon ${rx} in: ${feedbackText}`);
		}

		// 2. Oversized PLY (500 MB)
		const hugePly = makeTrappedFile("huge_arch.ply", 500 * 1024 * 1024);
		onFilesSelected([hugePly.file]);
		await Promise.resolve();
		assert.equal(hugePly.wasArrayBufferCalled(), false, "Oversized .ply must never invoke arrayBuffer()");
		tree = harness.render(CbctTools3DMenu, { volume: vol, studyId: "b235", initialOpen: true });
		feedbackText = collectText(findElement(tree, (el) => el.props["data-testid"] === "cbct-tools-3d-feedback"));
		assert.ok(feedbackText.includes("Файл слишком большой"));
		assert.ok(feedbackText.includes("500 МБ"));

		// 3. Empty file (0 bytes)
		const emptyStl = makeTrappedFile("empty.stl", 0);
		onFilesSelected([emptyStl.file]);
		await Promise.resolve();
		assert.equal(emptyStl.wasArrayBufferCalled(), false, "Empty scan file must never invoke arrayBuffer()");
		tree = harness.render(CbctTools3DMenu, { volume: vol, studyId: "b235", initialOpen: true });
		feedbackText = collectText(findElement(tree, (el) => el.props["data-testid"] === "cbct-tools-3d-feedback"));
		assert.ok(feedbackText.includes("Файл пуст"));

		// 4. Unsupported extension (.zip, .obj)
		for (const badName of ["dump.zip", "model.obj", "mesh.stl.txt"]) {
			const wrongFmt = makeTrappedFile(badName, 25 * 1024 * 1024);
			onFilesSelected([wrongFmt.file]);
			await Promise.resolve();
			assert.equal(wrongFmt.wasArrayBufferCalled(), false, `${badName} must never invoke arrayBuffer()`);
			tree = harness.render(CbctTools3DMenu, { volume: vol, studyId: "b235", initialOpen: true });
			feedbackText = collectText(findElement(tree, (el) => el.props["data-testid"] === "cbct-tools-3d-feedback"));
			assert.ok(feedbackText.includes("Неподдерживаемый формат файла"));
			assert.ok(feedbackText.includes(".stl или .ply"));
		}

		// 5. DenteFileDropzone onReject callback surfaces honest clinical Russian copy
		onReject("Файл «huge_arch.stl» превышает лимит 100,0 МБ.");
		tree = harness.render(CbctTools3DMenu, { volume: vol, studyId: "b235", initialOpen: true });
		feedbackText = collectText(findElement(tree, (el) => el.props["data-testid"] === "cbct-tools-3d-feedback"));
		assert.ok(feedbackText.includes("Не удалось выбрать файл скана"));
		assert.ok(feedbackText.includes("100 МБ"));
		assert.ok(feedbackText.includes(".stl или .ply"));
	});

	it("blocks oversized scan mesh directly inside DenteFileDropzone onChange", () => {
		const harness = createComponentRenderHarness();
		let selectedCalled = false;
		let rejectedReason: string | null = null;
		const huge = makeTrappedFile("huge_drop.stl", MAX_SCAN_MESH_BYTES + 4096);

		const tree = harness.render(DenteFileDropzone, {
			compact: true,
			accept: ".stl,.ply",
			maxBytes: MAX_SCAN_MESH_BYTES,
			testId: "b235-dropzone",
			onFilesSelected: () => {
				selectedCalled = true;
			},
			onReject: (reason) => {
				rejectedReason = reason;
			},
		});

		const fileInput = findElement(tree, (el) => el.type === "input" && el.props.type === "file");
		assert.ok(fileInput);
		const onChange = fileInput.props.onChange as (e: { target: { files: FileList; value: string } }) => void;

		const fakeFileList = {
			0: huge.file,
			length: 1,
			item: (idx: number) => (idx === 0 ? huge.file : null),
			[Symbol.iterator]: function* () {
				yield huge.file;
			},
		} as FileList;
		const target = { files: fakeFileList, value: "C:\\fakepath\\huge_drop.stl" };
		onChange({ target });

		assert.equal(selectedCalled, false);
		assert.equal(huge.wasArrayBufferCalled(), false);
		assert.equal(target.value, "");
		assert.ok(rejectedReason !== null && (rejectedReason as string).includes("превышает лимит"));
	});
});

describe("Batch235: cbctScanMeshLoader hostile header bounds & zero-allocation defenses", () => {
	it("rejects hostile binary STL headers without allocating buffers (incl. non-finite cap options)", () => {
		const buf = new ArrayBuffer(84);
		const view = new DataView(buf);
		view.setUint32(80, 0xFFFFFFFF, true);

		const memBefore = process.memoryUsage().arrayBuffers;
		const maxUintRes = parseBinaryStlMesh(buf);
		const memAfter = process.memoryUsage().arrayBuffers;
		assert.equal(maxUintRes.ok, false);
		if (!maxUintRes.ok) assert.equal(maxUintRes.code, "LIMIT_EXCEEDED");
		assert.ok(memAfter - memBefore < 64 * 1024, "Must not allocate on hostile triCount=0xFFFFFFFF");

		// Non-finite maxTriangles falls back safely to default cap
		const infCapRes = parseBinaryStlMesh(buf, { maxTriangles: Number.POSITIVE_INFINITY });
		assert.equal(infCapRes.ok, false);
		if (!infCapRes.ok) assert.equal(infCapRes.code, "LIMIT_EXCEEDED");

		// triCount at exact default cap on 84-byte buffer -> TRUNCATED_DATA without allocation
		view.setUint32(80, 500_000, true);
		const truncRes = parseBinaryStlMesh(buf);
		assert.equal(truncRes.ok, false);
		if (!truncRes.ok) assert.equal(truncRes.code, "TRUNCATED_DATA");

		// Valid tiny binary STL still succeeds
		const validBuf = new ArrayBuffer(84 + 50);
		const vView = new DataView(validBuf);
		vView.setUint32(80, 1, true);
		vView.setFloat32(84 + 8, 1, true);
		vView.setFloat32(84 + 24, 5, true);
		vView.setFloat32(84 + 40, 4, true);
		const okRes = parseScanMeshBuffer(validBuf);
		assert.equal(okRes.ok, true);
		if (okRes.ok) {
			assert.equal(okRes.mesh.format, "stl_binary");
			assert.equal(okRes.mesh.triangleCount, 1);
		}
	});

	it("rejects hostile ASCII and Binary LE PLY headers before allocating Float32Array", () => {
		// 1. ASCII PLY claiming 99,999,999 vertices
		const hugeVertAscii = makeBinaryPlyWithHeaderAndBody(
			[
				"ply",
				"format ascii 1.0",
				"element vertex 99999999",
				"property float x",
				"property float y",
				"property float z",
				"end_header",
			],
			new TextEncoder().encode("0 0 0\n"),
		);
		const r1 = parseScanMeshBuffer(hugeVertAscii);
		assert.equal(r1.ok, false);
		if (!r1.ok) assert.equal(r1.code, "LIMIT_EXCEEDED");

		// 2. ASCII PLY claiming 1,000,000 vertices (exact cap!) in tiny buffer — must NOT allocate 12 MB
		const exactCapAscii = makeBinaryPlyWithHeaderAndBody(
			[
				"ply",
				"format ascii 1.0",
				"element vertex 1000000",
				"property float x",
				"property float y",
				"property float z",
				"end_header",
			],
			new TextEncoder().encode("0 0 0\n"),
		);
		const memBeforeAscii = process.memoryUsage().arrayBuffers;
		const r2 = parsePlyMesh(exactCapAscii);
		const memAfterAscii = process.memoryUsage().arrayBuffers;
		assert.equal(r2.ok, false);
		if (!r2.ok) assert.equal(r2.code, "TRUNCATED_DATA");
		assert.ok(memAfterAscii - memBeforeAscii < 1024 * 1024, "Must not allocate 12 MB Float32Array on truncated ASCII PLY");

		// 2b. ASCII PLY with 1,000 1-byte lines ("0\n") passing lines.length >= vertexCount,
		// yet failing minTotalBytes (< 5 B/vertex) with TRUNCATED_DATA instead of INVALID_GEOMETRY
		const shortLinesAscii = makeBinaryPlyWithHeaderAndBody(
			[
				"ply",
				"format ascii 1.0",
				"element vertex 1000",
				"property float x",
				"property float y",
				"property float z",
				"end_header",
			],
			new TextEncoder().encode("0\n".repeat(1000)),
		);
		const r2b = parsePlyMesh(shortLinesAscii);
		assert.equal(r2b.ok, false);
		if (!r2b.ok) assert.equal(r2b.code, "TRUNCATED_DATA", "Must reject via minTotalBytes before split/Float32Array");

		// 3. ASCII PLY claiming 99,999,999 faces
		const hugeFaceAscii = makeBinaryPlyWithHeaderAndBody(
			[
				"ply",
				"format ascii 1.0",
				"element vertex 3",
				"property float x",
				"property float y",
				"property float z",
				"element face 99999999",
				"property list uchar int vertex_indices",
				"end_header",
			],
			new TextEncoder().encode("0 0 0\n1 0 0\n0 1 0\n3 0 1 2\n"),
		);
		const r3 = parsePlyMesh(hugeFaceAscii);
		assert.equal(r3.ok, false);
		if (!r3.ok) assert.equal(r3.code, "LIMIT_EXCEEDED");

		// 4. Binary LE PLY claiming 1,000,000 vertices in tiny buffer — must NOT allocate 12 MB
		const exactCapBin = makeBinaryPlyWithHeaderAndBody(
			[
				"ply",
				"format binary_little_endian 1.0",
				"element vertex 1000000",
				"property float x",
				"property float y",
				"property float z",
				"end_header",
			],
			new Uint8Array(12),
		);
		const memBeforeBin = process.memoryUsage().arrayBuffers;
		const r4 = parsePlyMesh(exactCapBin);
		const memAfterBin = process.memoryUsage().arrayBuffers;
		assert.equal(r4.ok, false);
		if (!r4.ok) assert.equal(r4.code, "TRUNCATED_DATA");
		assert.ok(memAfterBin - memBeforeBin < 1024 * 1024, "Must not allocate 12 MB Float32Array on truncated Binary PLY");

		// 5. Binary LE PLY with face list uint count = 0xFFFFFFFF
		const body = new Uint8Array(3 * 12 + 4 + 3 * 4);
		const bView = new DataView(body.buffer);
		bView.setFloat32(12, 2, true);
		bView.setFloat32(28, 3, true);
		bView.setUint32(36, 0xFFFFFFFF, true);
		const hugeFaceCountBin = makeBinaryPlyWithHeaderAndBody(
			[
				"ply",
				"format binary_little_endian 1.0",
				"element vertex 3",
				"property float x",
				"property float y",
				"property float z",
				"element face 1",
				"property list uint int vertex_indices",
				"end_header",
			],
			body,
		);
		const r5 = parsePlyMesh(hugeFaceCountBin);
		assert.equal(r5.ok, false);
		if (!r5.ok) assert.equal(r5.code, "LIMIT_EXCEEDED");

		// 6. Buffer maxBytes guard on parseScanMeshBuffer & parseAsciiStlMesh
		const overBuf = new ArrayBuffer(512);
		const r6 = parseScanMeshBuffer(overBuf, { maxBytes: 128 });
		assert.equal(r6.ok, false);
		if (!r6.ok) assert.equal(r6.code, "LIMIT_EXCEEDED");

		const r7 = parseAsciiStlMesh("solid a\n".repeat(30), { maxBytes: 64 });
		assert.equal(r7.ok, false);
		if (!r7.ok) assert.equal(r7.code, "LIMIT_EXCEEDED");

		// 7. Non-finite maxVertices cap safely falls back to default
		const r8 = parsePlyMesh(hugeVertAscii, { maxVertices: Number.NaN });
		assert.equal(r8.ok, false);
		if (!r8.ok) assert.equal(r8.code, "LIMIT_EXCEEDED");
	});
});

describe("Batch235: computeSignedDistanceMapSlice 2D SDF pxEps=1e-4 & clamping", () => {
	function makeBoneBlockSlice(width: number, height: number): Int16Array {
		const data = new Int16Array(width * height);
		data.fill(-900);
		for (let y = 4; y < height - 4; y++) {
			for (let x = 4; x < width - 4; x++) {
				data[y * width + x] = 950;
			}
		}
		return data;
	}

	it("preserves boundary rows/cols under float32 jitter (±1e-6 px) with accurate clamped SDF values", () => {
		const w = 16;
		const h = 16;
		const sliceData = makeBoneBlockSlice(w, h);
		const slice = { width: w, height: h, data: sliceData };

		for (const s of [0.05, 0.5, 5.0] as const) {
			const spacing = { x: s, y: s };
			const baseline = computeSignedDistanceMapSlice(slice, slice, createIdentityMatrix4x4(), spacing);
			assert.equal(baseline.inFieldFraction, 1);

			// tx = +1e-6 * s -> inv gives mx = x - 1e-6 px (jitter outside left edge)
			const negX = computeSignedDistanceMapSlice(slice, slice, makeTranslation2d(1e-6 * s, 0), spacing);
			assert.equal(negX.inFieldFraction, 1, `Scale ${s}: -1e-6 px X jitter must preserve left col`);
			assert.ok(Number.isFinite(negX.signedDistancesMm[0]));
			assert.ok(Math.abs(negX.rmseMm) < 1e-3, `Scale ${s}: expected ~0 RMSE, got ${negX.rmseMm}`);
			assert.equal(
				Math.abs((negX.signedDistancesMm[0] ?? Number.NaN) - (baseline.signedDistancesMm[0] ?? Number.NaN)) < 1e-4,
				true,
				"Clamped edge pixel must match baseline SDF (never read field[-1] === 0)",
			);

			// tx = +9e-5 * s (still inside pxEps = 1e-4): without clamping, sampleBilinear reads
			// field[-1] ?? 0 and cross-row aliases field[(y-1)*w + w-1], shifting SDF > 1e-4 mm at s=5.0.
			const nearEpsNegX = computeSignedDistanceMapSlice(slice, slice, makeTranslation2d(9e-5 * s, 0), spacing);
			assert.equal(nearEpsNegX.inFieldFraction, 1, `Scale ${s}: -9e-5 px X jitter must preserve left col`);
			for (let row = 0; row < h; row++) {
				const idx = row * w;
				assert.ok(
					Math.abs((nearEpsNegX.signedDistancesMm[idx] ?? Number.NaN) - (baseline.signedDistancesMm[idx] ?? Number.NaN)) < 1e-4,
					`Scale ${s} row ${row}: unclamped bilinear sample leaked out-of-bounds/cross-row neighbor`,
				);
			}

			// tx = -1e-6 * s -> mx = w - 1 + 1e-6 px (jitter outside right edge)
			const posX = computeSignedDistanceMapSlice(slice, slice, makeTranslation2d(-1e-6 * s, 0), spacing);
			assert.equal(posX.inFieldFraction, 1, `Scale ${s}: +1e-6 px X jitter must preserve right col`);
			assert.ok(Number.isFinite(posX.signedDistancesMm[w - 1]));

			// ty = +1e-6 * s and -1e-6 * s -> preserve top and bottom rows
			const negY = computeSignedDistanceMapSlice(slice, slice, makeTranslation2d(0, 1e-6 * s), spacing);
			const posY = computeSignedDistanceMapSlice(slice, slice, makeTranslation2d(0, -1e-6 * s), spacing);
			assert.equal(negY.inFieldFraction, 1, `Scale ${s}: -1e-6 px Y jitter must preserve top row`);
			assert.equal(posY.inFieldFraction, 1, `Scale ${s}: +1e-6 px Y jitter must preserve bottom row`);
			assert.ok(Number.isFinite(negY.signedDistancesMm[0]));
			assert.ok(Number.isFinite(posY.signedDistancesMm[(h - 1) * w]));
		}
	});

	it("still clips real shifts (0.01 px and 1 px) cleanly to NaN", () => {
		const w = 16;
		const h = 16;
		const slice = { width: w, height: h, data: makeBoneBlockSlice(w, h) };
		const spacing = { x: 0.5, y: 0.5 };

		const shift1PxLeft = computeSignedDistanceMapSlice(slice, slice, makeTranslation2d(1.0 * spacing.x, 0), spacing);
		assert.equal(shift1PxLeft.inFieldFraction, (w - 1) / w);
		assert.ok(Number.isNaN(shift1PxLeft.signedDistancesMm[0]));
		assert.ok(Number.isFinite(shift1PxLeft.signedDistancesMm[1]));

		const shift1PxRight = computeSignedDistanceMapSlice(slice, slice, makeTranslation2d(-1.0 * spacing.x, 0), spacing);
		assert.equal(shift1PxRight.inFieldFraction, (w - 1) / w);
		assert.ok(Number.isNaN(shift1PxRight.signedDistancesMm[w - 1]));

		const shift1PxTop = computeSignedDistanceMapSlice(slice, slice, makeTranslation2d(0, 1.0 * spacing.y), spacing);
		assert.equal(shift1PxTop.inFieldFraction, (h - 1) / h);
		assert.ok(Number.isNaN(shift1PxTop.signedDistancesMm[0]));

		// Tiny real offset 0.01 px (100x above pxEps = 1e-4) must NOT be swallowed
		const shiftTiny = computeSignedDistanceMapSlice(slice, slice, makeTranslation2d(0.01 * spacing.x, 0), spacing);
		assert.equal(shiftTiny.inFieldFraction, (w - 1) / w);
		assert.ok(Number.isNaN(shiftTiny.signedDistancesMm[0]));
	});

	it("stays scale-invariant on anisotropic spacing (0.15x0.3 vs 0.4x0.4 mm) and safe on empty/flat slices", () => {
		const w = 16;
		const h = 16;
		const bone = { width: w, height: h, data: makeBoneBlockSlice(w, h) };

		// Anisotropic (0.15 x 0.3 mm) vs isotropic (0.4 x 0.4 mm): pxEps = 1e-4 scales per axis
		for (const spacing of [
			{ x: 0.15, y: 0.3 },
			{ x: 0.4, y: 0.4 },
		] as const) {
			const jitX = computeSignedDistanceMapSlice(bone, bone, makeTranslation2d(1e-6 * spacing.x, 0), spacing);
			const jitY = computeSignedDistanceMapSlice(bone, bone, makeTranslation2d(0, -1e-6 * spacing.y), spacing);
			assert.equal(jitX.inFieldFraction, 1, `Spacing ${spacing.x}x${spacing.y}: X jitter must keep full field`);
			assert.equal(jitY.inFieldFraction, 1, `Spacing ${spacing.x}x${spacing.y}: Y jitter must keep full field`);
			assert.ok(Number.isFinite(jitX.rmseMm) && jitX.rmseMm < 1e-3);
			assert.ok(Number.isFinite(jitY.rmseMm) && jitY.rmseMm < 1e-3);

			const realX = computeSignedDistanceMapSlice(bone, bone, makeTranslation2d(0.01 * spacing.x, 0), spacing);
			const realY = computeSignedDistanceMapSlice(bone, bone, makeTranslation2d(0, 0.01 * spacing.y), spacing);
			assert.equal(realX.inFieldFraction, (w - 1) / w);
			assert.equal(realY.inFieldFraction, (h - 1) / h);
			assert.ok(Number.isNaN(realX.signedDistancesMm[0]));
			assert.ok(Number.isNaN(realY.signedDistancesMm[0]));
		}

		// Degenerate empty / zero-spacing / flat all-air / flat all-bone slices: 0 crashes, 0 Infinity in map
		const emptySlice = { width: 0, height: 0, data: new Int16Array(0) };
		const emptyRes = computeSignedDistanceMapSlice(emptySlice, emptySlice, createIdentityMatrix4x4(), { x: 0.4, y: 0.4 });
		assert.equal(emptyRes.validPixelCount, 0);
		assert.equal(emptyRes.inFieldFraction, 0);
		assert.equal(emptyRes.signedDistancesMm.length, 0);

		const zeroSpacingRes = computeSignedDistanceMapSlice(bone, bone, createIdentityMatrix4x4(), { x: 0, y: 0.4 });
		assert.equal(zeroSpacingRes.validPixelCount, 0);
		assert.equal(zeroSpacingRes.inFieldFraction, 0);

		const allAir = { width: w, height: h, data: new Int16Array(w * h).fill(-900) };
		const allBone = { width: w, height: h, data: new Int16Array(w * h).fill(950) };
		for (const flat of [allAir, allBone]) {
			const res = computeSignedDistanceMapSlice(flat, flat, createIdentityMatrix4x4(), { x: 0.4, y: 0.4 });
			assert.equal(res.validPixelCount, 0);
			assert.equal(res.inFieldFraction, 0);
			assert.equal(res.maxGainMm, 0);
			assert.equal(res.maxResorptionMm, 0);
			assert.equal(
				res.signedDistancesMm.some((v) => v === Number.POSITIVE_INFINITY || v === Number.NEGATIVE_INFINITY),
				false,
				"Flat slice SDF difference map must never emit Infinity",
			);
		}
	});
});

describe("Batch235: CbctSecondStudyModal streams ZIP via Blob instead of upfront arrayBuffer()", () => {
	it("passes zipFile Blob directly into buildVolumeFromDicomZip without calling zipFile.arrayBuffer()", async () => {
		const harness = createComponentRenderHarness();
		let volumeLoadedCalled = false;
		const tree = harness.render(CbctSecondStudyModal, {
			open: true,
			onClose: () => {},
			patientStudies: [],
			onVolumeLoaded: () => {
				volumeLoadedCalled = true;
			},
		});

		const dropzone = findElement(
			tree,
			(el) => el.type === DenteFileDropzone && el.props.testId === "cbct-second-study-dropzone",
		);
		assert.ok(dropzone, "CbctSecondStudyModal dropzone must be rendered");

		let fullArrayBufferCalled = false;
		const fakeZip = new File([new Uint8Array([0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])], "second_study.zip", {
			type: "application/zip",
		});
		Object.defineProperty(fakeZip, "arrayBuffer", {
			value: async (): Promise<ArrayBuffer> => {
				fullArrayBufferCalled = true;
				throw new Error("CbctSecondStudyModal must stream Blob, not call zipFile.arrayBuffer()");
			},
			configurable: true,
		});

		const onFilesSelected = dropzone.props.onFilesSelected as (files: File[]) => void;
		onFilesSelected([fakeZip]);
		await new Promise((resolve) => setTimeout(resolve, 40));

		assert.equal(fullArrayBufferCalled, false, "zipFile.arrayBuffer() must never be called");
		assert.equal(volumeLoadedCalled, false, "Empty EOCD ZIP must not load a phantom volume");
	});
});
