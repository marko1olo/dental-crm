/**
 * batch206DicomLeafReuseAndArchTs70226G.test.ts
 *
 * Verifies Batch206 fixes:
 * 1. Acyclic DICOM leaf DAG (`dicomHeaderParser/*` & `dicomSliceHeaderParser.ts` -> `dicomMultiFrame/*`)
 *    with zero reverse imports into `dicomMultiFrameParser.ts` and zero duplicated leaf helpers.
 * 2. Exact runtime SSOT identity (`readDicomTagFrame`, `isOverlayDicomGroup`, `isLongExplicitVr`).
 * 3. `readMultiFrameTagFrame` reserved-field extraction and explicit long-VR bounds guard (`offset + 12 <= byteLength`).
 * 4. Trailing-NUL stripping via shared `decodeAsciiTagView` + zero `ArrayBuffer.slice()` copies in `parseDicomSliceHeader`.
 * 5. `cbctArchFocalTrough.ts` runtime smoke + continuous normal orientation guard (no TS7022 / no NaN).
 *
 * Strictly synthetic buffers only (152-FZ: zero real .dcm files, FIO, or host paths).
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import ts from "typescript";
import * as headerTagReaders from "../components/radiology/dicomHeaderParser/tagValueReaders";
import * as headerTransferMeta from "../components/radiology/dicomHeaderParser/transferSyntaxMeta";
import * as multiFrameTagReader from "../components/radiology/dicomMultiFrame/tagFrameReader";
import { decodeSliceVoxels, parseDicomSliceHeader } from "../components/radiology/dicomSliceHeaderParser";
import {
	calculateVariableTroughThicknessMm,
	getFocalTroughBoundaryCurves,
	interpolateAdaptiveTroughThicknessMm,
	remeasureArchCurveAdaptiveTrough,
} from "../components/radiology/archSpline/cbctArchFocalTrough";
import {
	DEFAULT_MANDIBULAR_ARCH_ANCHORS,
	buildDentalArchCurve,
} from "../components/radiology/cbctArchSplineMath";
import { createEmptyCbctVolume } from "../components/radiology/cbctMprMath";

const RADIOLOGY_DIR = path.resolve(process.cwd(), "apps/web/src/components/radiology");

const DAG_FILES = [
	"dicomSliceHeaderParser.ts",
	"dicomHeaderParser/types.ts",
	"dicomHeaderParser/transferSyntaxMeta.ts",
	"dicomHeaderParser/tagValueReaders.ts",
	"dicomHeaderParser/voxelSliceDecoder.ts",
	"dicomMultiFrameParser.ts",
	"dicomMultiFrame/types.ts",
	"dicomMultiFrame/tagFrameReader.ts",
	"dicomMultiFrame/voxelCalibration.ts",
	"dicomMultiFrame/overlayAndHeaderReaders.ts",
] as const;

function resolveLocalImport(fromRel: string, specifier: string): string | null {
	if (!specifier.startsWith(".")) return null;
	const base = path.resolve(path.dirname(path.join(RADIOLOGY_DIR, fromRel)), specifier);
	const candidates = [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")];
	for (const candidate of candidates) {
		if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
			return path.relative(RADIOLOGY_DIR, candidate).split(path.sep).join("/");
		}
	}
	return null;
}

function collectModuleDependencies(relPath: string): string[] {
	const absPath = path.join(RADIOLOGY_DIR, relPath);
	const source = fs.readFileSync(absPath, "utf8");
	const info = ts.preProcessFile(source, true, true);
	const deps: string[] = [];
	for (const ref of info.importedFiles) {
		const resolved = resolveLocalImport(relPath, ref.fileName);
		if (resolved) deps.push(resolved);
	}
	return deps;
}

function hasCycle(graph: ReadonlyMap<string, readonly string[]>): string[] | null {
	const state = new Map<string, number>(); // 0=unvisited, 1=visiting, 2=done
	const stack: string[] = [];

	const dfs = (node: string): string[] | null => {
		state.set(node, 1);
		stack.push(node);
		for (const next of graph.get(node) ?? []) {
			if (!graph.has(next)) continue;
			const st = state.get(next) ?? 0;
			if (st === 1) {
				const startIdx = stack.indexOf(next);
				return [...stack.slice(startIdx), next];
			}
			if (st === 0) {
				const cycle = dfs(next);
				if (cycle) return cycle;
			}
		}
		stack.pop();
		state.set(node, 2);
		return null;
	};

	for (const node of graph.keys()) {
		if ((state.get(node) ?? 0) === 0) {
			const cycle = dfs(node);
			if (cycle) return cycle;
		}
	}
	return null;
}

function makePart10WithTags(tags: readonly Uint8Array[]): ArrayBuffer {
	const preamble = new Uint8Array(132);
	preamble[128] = 0x44;
	preamble[129] = 0x49;
	preamble[130] = 0x43;
	preamble[131] = 0x4d;
	const chunks = [preamble, ...tags];
	const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
	const out = new Uint8Array(total);
	let off = 0;
	for (const c of chunks) {
		out.set(c, off);
		off += c.byteLength;
	}
	return out.buffer;
}

function writeExplicitAsciiTag(group: number, element: number, vr: string, bytes: Uint8Array): Uint8Array {
	const out = new Uint8Array(8 + bytes.byteLength);
	const v = new DataView(out.buffer);
	v.setUint16(0, group, true);
	v.setUint16(2, element, true);
	out[4] = vr.charCodeAt(0);
	out[5] = vr.charCodeAt(1);
	v.setUint16(6, bytes.byteLength, true);
	out.set(bytes, 8);
	return out;
}

describe("Batch206 DICOM leaf reuse DAG & cbctArchFocalTrough TS7022 verification", () => {
	it("1. Enforces strictly acyclic DICOM DAG with zero reverse facade imports", () => {
		const graph = new Map<string, string[]>();
		for (const file of DAG_FILES) {
			graph.set(file, collectModuleDependencies(file));
		}

		for (const file of [
			"dicomSliceHeaderParser.ts",
			"dicomHeaderParser/types.ts",
			"dicomHeaderParser/transferSyntaxMeta.ts",
			"dicomHeaderParser/tagValueReaders.ts",
			"dicomHeaderParser/voxelSliceDecoder.ts",
		]) {
			const deps = graph.get(file) ?? [];
			assert.equal(
				deps.includes("dicomMultiFrameParser.ts"),
				false,
				`${file} must import leaf modules under dicomMultiFrame/* instead of facade dicomMultiFrameParser.ts`,
			);
		}

		const cycle = hasCycle(graph);
		assert.equal(cycle, null, `Unexpected import cycle detected: ${cycle?.join(" -> ") ?? ""}`);
	});

	it("2. Shares exact leaf helper references with zero duplicated declarations", () => {
		assert.strictEqual(headerTagReaders.readDicomTagFrame, multiFrameTagReader.readDicomTagFrame);
		assert.strictEqual(headerTagReaders.isOverlayDicomGroup, multiFrameTagReader.isOverlayDicomGroup);
		assert.strictEqual(headerTransferMeta.isLongExplicitVr, multiFrameTagReader.isLongExplicitVr);

		assert.equal(headerTagReaders.isOverlayDicomGroup(0x6000), true);
		assert.equal(headerTagReaders.isOverlayDicomGroup(0x6003), false);
		assert.equal(headerTagReaders.isRelevantDicomGroup(0x6002), true);
		assert.equal(headerTagReaders.isRelevantDicomGroup(0x6003), false);

		// Confirm dicomHeaderParser/* holds zero local copies of ASCII_DECODER / readDicomTagFrame / LONG_EXPLICIT_VRS
		for (const rel of [
			"dicomHeaderParser/tagValueReaders.ts",
			"dicomHeaderParser/transferSyntaxMeta.ts",
			"dicomHeaderParser/voxelSliceDecoder.ts",
		]) {
			const text = fs.readFileSync(path.join(RADIOLOGY_DIR, rel), "utf8");
			const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.ES2022, true);
			const declaredNames = new Set<string>();
			ts.forEachChild(sf, (node) => {
				if (ts.isFunctionDeclaration(node) && node.name) declaredNames.add(node.name.text);
				if (ts.isVariableStatement(node)) {
					for (const decl of node.declarationList.declarations) {
						if (ts.isIdentifier(decl.name)) declaredNames.add(decl.name.text);
					}
				}
			});
			assert.equal(declaredNames.has("readDicomTagFrame"), false, `${rel} must reuse shared readDicomTagFrame`);
			assert.equal(declaredNames.has("ASCII_DECODER"), false, `${rel} must reuse shared ASCII_DECODER`);
			assert.equal(declaredNames.has("LONG_EXPLICIT_VRS"), false, `${rel} must reuse shared LONG_EXPLICIT_VRS`);
			assert.equal(declaredNames.has("recordFloatHu"), false, `${rel} must reuse calibrateFloatToInt16WithClip`);
		}
	});

	it("3. Preserves readDicomTagFrame exact shape, readMultiFrameTagFrame reserved field, and long-VR bounds guard", () => {
		const buf = new ArrayBuffer(16);
		const u8 = new Uint8Array(buf);
		const view = new DataView(buf);
		view.setUint16(0, 0x5200, true);
		view.setUint16(2, 0x9229, true);
		u8[4] = 0x53; // S
		u8[5] = 0x51; // Q
		view.setUint16(6, 0x0042, true); // non-zero reserved field to prove exact extraction
		view.setUint32(8, 0xffffffff, true);

		// Truncated at 11 bytes (needs 12 for explicit long VR) -> MUST return null
		assert.equal(multiFrameTagReader.readDicomTagFrame(view, 0, 11, 0x5200, 0x9229), null);
		assert.equal(multiFrameTagReader.readMultiFrameTagFrame(view, 0, 11, 0x5200, 0x9229), null);

		// Exact 12-byte boundary succeeds with clean shape separation
		const baseFrame = multiFrameTagReader.readDicomTagFrame(view, 0, 12, 0x5200, 0x9229);
		assert.deepEqual(baseFrame, {
			group: 0x5200,
			element: 0x9229,
			isExplicit: true,
			vr: "SQ",
			tagLen: 0xffffffff,
			tagValOff: 12,
		});
		assert.equal("reserved" in (baseFrame ?? {}), false);

		const mfFrame = multiFrameTagReader.readMultiFrameTagFrame(view, 0, 12, 0x5200, 0x9229);
		assert.deepEqual(mfFrame, {
			group: 0x5200,
			element: 0x9229,
			isExplicit: true,
			vr: "SQ",
			reserved: 0x0042,
			tagLen: 0xffffffff,
			tagValOff: 12,
		});
	});

	it("4. Strips trailing NUL bytes via shared decodeAsciiTagView with zero ArrayBuffer.slice() copies", () => {
		const tsBytes = new TextEncoder().encode("1.2.840.10008.1.2.1\0");
		const studyDateBytes = new TextEncoder().encode("20261230\0\0");
		const buf = makePart10WithTags([
			writeExplicitAsciiTag(0x0002, 0x0010, "UI", tsBytes),
			writeExplicitAsciiTag(0x0008, 0x0020, "DA", studyDateBytes),
			writeExplicitAsciiTag(0x0018, 0x0050, "DS", new TextEncoder().encode("0.25\0\0")),
			writeExplicitAsciiTag(0x0028, 0x1052, "DS", new TextEncoder().encode("-1024\0")),
			writeExplicitAsciiTag(0x0028, 0x1053, "DS", new TextEncoder().encode("1.5\0")),
		]);

		let sliceCalls = 0;
		const origSlice = buf.slice;
		Object.defineProperty(buf, "slice", {
			configurable: true,
			value(...args: Parameters<ArrayBuffer["slice"]>) {
				sliceCalls++;
				return origSlice.apply(buf, args);
			},
		});

		try {
			const hdr = parseDicomSliceHeader(buf);
			assert.equal(hdr.transferSyntaxUid, "1.2.840.10008.1.2.1");
			assert.equal(hdr.studyDate, "20261230");
			assert.equal(hdr.sliceThickness, 0.25);
			assert.equal(hdr.rescaleIntercept, -1024);
			assert.equal(hdr.rescaleSlope, 1.5);
			assert.equal(sliceCalls, 0, "parseDicomSliceHeader must perform zero ArrayBuffer.slice() copies");
		} finally {
			Reflect.deleteProperty(buf, "slice");
		}

		// Verify voxelSliceDecoder reuses calibrateFloatToInt16WithClip identically on NaN / Infinity / finite rescale
		const out = new Int16Array(4);
		const res = decodeSliceVoxels({
			rawSlice: new Int16Array([10, -20, 1000, -1000]),
			voxelData: out,
			baseIdx: 0,
			sliceVoxelCount: 4,
			width: 4,
			height: 1,
			bitsStored: 16,
			isSigned: true,
			isLinearInteger: false,
			intIntercept: 0,
			slope: 2.0,
			intercept: 100,
			flipX: false,
			flipY: false,
		});
		assert.deepEqual(Array.from(out), [120, 60, 2100, -1900]);
		assert.equal(res.minHU, -1900);
		assert.equal(res.maxHU, 2100);
		assert.equal(res.clippedVoxelCount, 0);
	});

	it("5. Exercises cbctArchFocalTrough helpers and continuous normal sign path without NaN", () => {
		assert.equal(calculateVariableTroughThicknessMm(50, 100), 9);
		assert.equal(calculateVariableTroughThicknessMm(0, 100), 20);
		assert.equal(interpolateAdaptiveTroughThicknessMm([8, 16], 50, 100), 12);

		const arch = buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible", 10, 0);
		const bounds = getFocalTroughBoundaryCurves(arch.splinePointsMm, 12, { enabled: true });
		assert.equal(bounds.innerBoundary.length, arch.splinePointsMm.length);
		assert.equal(bounds.outerBoundary.length, arch.splinePointsMm.length);

		// Sharp fold spline forces consecutive normals to reverse (> 90 deg) exercising enforceContinuousNormalSign
		const vol = createEmptyCbctVolume(80, 80, 20, 1.0, -1000);
		vol.originMm = { x: -40, y: -40, z: -10 };
		const data = vol.data;
		assert.ok(data);
		for (let z = 6; z <= 14; z++) {
			for (let y = 30; y <= 50; y++) {
				for (let x = 30; x <= 50; x++) {
					data[z * 80 * 80 + y * 80 + x] = 900;
				}
			}
		}

		const sharpArch = {
			...arch,
			splinePointsMm: [
				{ x: 0, y: -10 },
				{ x: 0, y: 0 },
				{ x: 2, y: 0 },
				{ x: 2, y: -10 },
			],
			totalArcLengthMm: 22,
			planeZMm: 0,
			centerZMm: 0,
		};
		const measured = remeasureArchCurveAdaptiveTrough(sharpArch, vol, { zCenterMm: 0 });
		assert.ok(measured.adaptiveTroughThicknessesMm && measured.adaptiveTroughThicknessesMm.length >= 9);
		for (const width of measured.adaptiveTroughThicknessesMm) {
			assert.ok(Number.isFinite(width) && width >= 6 && width <= 26);
		}
	});
});
