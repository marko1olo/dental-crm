/**
 * batch226CompareFloat32EpsAndMaxBytes6G.test.tsx — Strict 6G verification suite for Batch 226:
 * 1. NIfTI-1 float32 round-trip (`.nii` AND `.nii.gz`) overlap === 100% (`overlapRatioMin === 1`),
 *    fixing the strict `>= ox && <= maxX` boundary drop (~47% -> 100%).
 * 2. Dimensionless scale invariance across spacings `0.05`, `0.2`, `1.0`, `5.0 mm` with float32 jitter
 *    `1e-6 * span`, plus large origins (`-1000.3 mm` and `1_000_000 mm` cap `<= 0.25 * spacing`)
 *    and face-jittered `isNearBoundary` classification.
 * 3. Negative bounds checks: real shifts (`0.05 mm`, `0.5 mm`, `1.0 mm`, NaN) must NOT produce 100% overlap.
 * 4. 4 GB RAM guard in `CbctTools3DMenu` + `DenteFileDropzone`: oversized files (`> MAX_COMPARE_VOLUME_BYTES`),
 *    empty files, and unsupported formats are rejected BEFORE `file.arrayBuffer()` is invoked,
 *    with clear clinical Russian feedback and zero dev jargon.
 *
 * 100% synthetic buffers (152-ФЗ clean, <= 1 MB RAM, <= 10s).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { gzipSync } from "node:zlib";
import React from "react";
import type { CbctVoxelVolume, Point3D } from "../components/radiology/cbctMprMath";
import { parseNifti1Volume, serializeVolumeToNifti1 } from "../components/radiology/mpr/cbctNiftiIo";
import {
	createIdentityMatrix4x4,
	evaluateCompareOverlap,
	type RigidMatrix4x4,
} from "../components/radiology/mpr/cbctVolumeCompare";
import {
	MAX_COMPARE_VOLUME_BYTES,
	runCompareVolumeBuffer,
	runCompareVolumeBufferAsync,
	runNiftiVolumeExport,
} from "../components/radiology/mpr/cbctTools3DActions";
import { CbctTools3DMenu } from "../components/radiology/mpr/CbctTools3DMenu";
import { DenteFileDropzone } from "../components/ui/DenteFileDropzone";

function makeSphereVolume(
	id: string,
	width: number,
	height: number,
	depth: number,
	spacingMm: { readonly x: number; readonly y: number; readonly z: number },
	originMm: { readonly x: number; readonly y: number; readonly z: number },
): CbctVoxelVolume {
	const data = new Int16Array(width * height * depth);
	const cx = originMm.x + ((width - 1) * spacingMm.x) * 0.5;
	const cy = originMm.y + ((height - 1) * spacingMm.y) * 0.5;
	const cz = originMm.z + ((depth - 1) * spacingMm.z) * 0.5;
	const radius = Math.min(
		(width - 1) * spacingMm.x,
		(height - 1) * spacingMm.y,
		(depth - 1) * spacingMm.z,
	) * 0.35;
	let minHU = 32767;
	let maxHU = -32768;

	for (let z = 0; z < depth; z++) {
		const wz = originMm.z + z * spacingMm.z;
		for (let y = 0; y < height; y++) {
			const wy = originMm.y + y * spacingMm.y;
			for (let x = 0; x < width; x++) {
				const wx = originMm.x + x * spacingMm.x;
				const v = Math.hypot(wx - cx, wy - cy, wz - cz) <= radius ? 950 : -900;
				data[z * width * height + y * width + x] = v;
				if (v < minHU) minHU = v;
				if (v > maxHU) maxHU = v;
			}
		}
	}

	return {
		id,
		dimensions: { width, height, depth },
		spacingMm: { ...spacingMm },
		originMm: { ...originMm },
		physicalSizeMm: {
			x: width * spacingMm.x,
			y: height * spacingMm.y,
			z: depth * spacingMm.z,
		},
		data,
		minHU,
		maxHU,
		isCalibrated: true,
		isDisposed: false,
	};
}

function makeTranslationMatrix(tx: number, ty: number, tz: number): RigidMatrix4x4 {
	return [
		1, 0, 0, tx,
		0, 1, 0, ty,
		0, 0, 1, tz,
		0, 0, 0, 1,
	];
}

function toOwnedArrayBuffer(bytes: Uint8Array): ArrayBuffer {
	const out = new Uint8Array(bytes.byteLength);
	out.set(bytes);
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
			// Skip passive effects in unit harness (no DOM mount)
		},
		useLayoutEffect(): void {
			// Skip layout effects in unit harness (no DOM mount)
		},
		useId(): string {
			return `:test-${idIdx++}:`;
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
		return findElement(node.props.children as React.ReactNode, predicate);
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

function makeFakeOversizedFile(name: string, size: number): {
	readonly file: File;
	readonly wasArrayBufferCalled: () => boolean;
} {
	let arrayBufferCalled = false;
	const file = new File([], name, { type: "application/octet-stream", lastModified: 0 });
	Object.defineProperty(file, "size", { value: size, configurable: true });
	Object.defineProperty(file, "arrayBuffer", {
		value: async (): Promise<ArrayBuffer> => {
			arrayBufferCalled = true;
			throw new Error("arrayBuffer must not be called before file.size/format validation");
		},
		configurable: true,
	});
	return {
		file,
		wasArrayBufferCalled: () => arrayBufferCalled,
	};
}

describe("Batch226: NIfTI-1 float32 bounds tolerance & scale invariance", () => {
	it("returns 100% overlap on real .nii and .nii.gz round-trips through pipeline", async () => {
		const baseVol = makeSphereVolume(
			"b226-roundtrip",
			24,
			24,
			16,
			{ x: 0.6, y: 0.6, z: 0.6 },
			{ x: -7.2, y: -7.2, z: -4.8 },
		);

		const niiBytes = serializeVolumeToNifti1(baseVol);
		const parsed = parseNifti1Volume(niiBytes, { id: "b226-parsed" });

		// Verify actual float32 drift happened (proves this test exercises the real bug!)
		assert.notEqual(parsed.originMm.x, baseVol.originMm.x);
		assert.notEqual(parsed.spacingMm.x, baseVol.spacingMm.x);

		const directOverlap = evaluateCompareOverlap(baseVol, parsed, createIdentityMatrix4x4());
		assert.equal(directOverlap.ok, true);
		assert.equal(directOverlap.inField, true);
		assert.equal(directOverlap.overlapRatioFixed, 1);
		assert.equal(directOverlap.overlapRatioMoving, 1);
		assert.equal(directOverlap.overlapRatioMin, 1);
		assert.equal(directOverlap.isNearBoundary, false);
		assert.equal(directOverlap.warningRu, null);

		const exported = runNiftiVolumeExport(baseVol, "b226-nii");
		assert.equal(exported.ok, true);
		if (!exported.ok) return;

		const syncRes = runCompareVolumeBuffer(baseVol, exported.buffer, "followup.nii");
		assert.equal(syncRes.ok, true, syncRes.ok ? "" : syncRes.messageRu);
		if (syncRes.ok) {
			assert.equal(syncRes.inField, true);
			assert.equal(syncRes.overlapPercent, 100);
			assert.ok(syncRes.rmseMm < 0.05, `Expected tiny RMSE, got ${syncRes.rmseMm}`);
		}

		const gzBuf = toOwnedArrayBuffer(gzipSync(new Uint8Array(exported.buffer)));
		const asyncRes = await runCompareVolumeBufferAsync(baseVol, gzBuf, "followup.nii.gz");
		assert.equal(asyncRes.ok, true, asyncRes.ok ? "" : asyncRes.messageRu);
		if (asyncRes.ok) {
			assert.equal(asyncRes.inField, true);
			assert.equal(asyncRes.overlapPercent, 100);
			assert.ok(asyncRes.rmseMm < 0.05, `Expected tiny RMSE, got ${asyncRes.rmseMm}`);
		}
	});

	it("preserves 100% overlap across dimensionless scales (0.05, 0.2, 1.0, 5.0 mm) with float32 jitter and large origins", () => {
		const scales = [0.05, 0.2, 1.0, 5.0] as const;
		for (const s of scales) {
			const origin = { x: -s * 12, y: -s * 12, z: -s * 8 };
			const base = makeSphereVolume(`b226-scale-${s}`, 24, 24, 16, { x: s, y: s, z: s }, origin);
			const spanX = 23 * s;
			const spanY = 23 * s;
			const spanZ = 15 * s;

			const jittered: CbctVoxelVolume = {
				...base,
				id: `b226-scale-jitter-${s}`,
				originMm: {
					x: base.originMm.x + spanX * 1e-6,
					y: base.originMm.y - spanY * 1e-6,
					z: base.originMm.z + spanZ * 1e-6,
				},
				spacingMm: {
					x: base.spacingMm.x * (1 + 1e-7),
					y: base.spacingMm.y * (1 - 1e-7),
					z: base.spacingMm.z * (1 + 1e-7),
				},
			};

			const overlap = evaluateCompareOverlap(base, jittered, createIdentityMatrix4x4());
			assert.equal(overlap.ok, true, `Scale ${s} mm failed`);
			assert.equal(overlap.overlapRatioFixed, 1, `Scale ${s} mm fixed ratio=${overlap.overlapRatioFixed}`);
			assert.equal(overlap.overlapRatioMoving, 1, `Scale ${s} mm moving ratio=${overlap.overlapRatioMoving}`);
			assert.equal(overlap.overlapRatioMin, 1, `Scale ${s} mm min ratio=${overlap.overlapRatioMin}`);
		}

		// Large scanner coordinate origins through real NIfTI-1 float32 serialization
		// (-10000.3 rounds by ~2.4e-4 mm > 0.05 * 1e-3 = 5e-5 mm, proving coordScale term matters)
		const largeOriginBase = makeSphereVolume(
			"b226-large-origin",
			16,
			16,
			12,
			{ x: 0.05, y: 0.05, z: 0.05 },
			{ x: -10000.3, y: -250.7, z: 512.9 },
		);
		const largeOriginParsed = parseNifti1Volume(serializeVolumeToNifti1(largeOriginBase));
		assert.ok(
			Math.abs(largeOriginParsed.originMm.x - largeOriginBase.originMm.x) > 0.05 * 1e-3,
			"Expected float32 rounding at -10000.3 to exceed spacing * 1e-3",
		);
		const largeOriginOverlap = evaluateCompareOverlap(
			largeOriginBase,
			largeOriginParsed,
			createIdentityMatrix4x4(),
		);
		assert.equal(largeOriginOverlap.ok, true);
		assert.equal(largeOriginOverlap.overlapRatioMin, 1);

		// Extreme origin (1_000_000 mm, spacing 0.2 mm) must cap epsilon <= 0.25 voxel
		// so points considered inside still resolve a real voxel in sampleVolumeHuNearest.
		const extremeBase = makeSphereVolume(
			"b226-extreme-origin",
			12,
			12,
			12,
			{ x: 0.2, y: 0.2, z: 0.2 },
			{ x: 1_000_000, y: 0, z: 0 },
		);
		const fullBoneExtreme: CbctVoxelVolume = {
			...extremeBase,
			data: new Int16Array(12 * 12 * 12).fill(900),
		};
		const insideCap = evaluateCompareOverlap(
			fullBoneExtreme,
			fullBoneExtreme,
			makeTranslationMatrix(0.04, 0, 0),
			{ gridResolution: 3 },
		);
		assert.equal(insideCap.ok, true);
		assert.equal(insideCap.overlapRatioMin, 1);
		assert.equal(insideCap.sharedBoneSamples, 27);

		const beyondCap = evaluateCompareOverlap(
			fullBoneExtreme,
			fullBoneExtreme,
			makeTranslationMatrix(0.08, 0, 0),
			{ gridResolution: 3 },
		);
		assert.ok(beyondCap.overlapRatioMin < 1, `Expected 0.08 mm > 0.05 mm cap to drop face, got ${beyondCap.overlapRatioMin}`);
	});

	it("classifies float32-jittered boundary points as near-edge instead of outside", () => {
		const vol = makeSphereVolume(
			"b226-edge",
			16,
			16,
			16,
			{ x: 0.5, y: 0.5, z: 0.5 },
			{ x: 0, y: 0, z: 0 },
		);
		const nearFacePt: Point3D = { x: -1e-6, y: 3.75, z: 3.75 };
		const nearRes = evaluateCompareOverlap(vol, vol, createIdentityMatrix4x4(), {
			targetCenterMm: nearFacePt,
			edgeMarginMm: 3.0,
		});
		assert.equal(nearRes.ok, true);
		assert.equal(nearRes.isNearBoundary, true);
		assert.ok(nearRes.warningRu?.includes("у края поля"));

		const farOutPt: Point3D = { x: -1.0, y: 3.75, z: 3.75 };
		const farRes = evaluateCompareOverlap(vol, vol, createIdentityMatrix4x4(), {
			targetCenterMm: farOutPt,
			edgeMarginMm: 3.0,
		});
		assert.equal(farRes.ok, true);
		assert.equal(farRes.isNearBoundary, false);
	});

	it("rejects real physical shifts and NaN transforms (epsilon does not swallow real offsets)", () => {
		for (const s of [0.2, 1.0, 5.0] as const) {
			const vol = makeSphereVolume(
				`b226-neg-${s}`,
				24,
				24,
				16,
				{ x: s, y: s, z: s },
				{ x: 0, y: 0, z: 0 },
			);
			const shifted = evaluateCompareOverlap(vol, vol, makeTranslationMatrix(0.5, 0, 0));
			assert.ok(
				shifted.overlapRatioFixed <= 648 / 729 + 1e-9,
				`Scale ${s} mm: 0.5 mm shift must drop boundary face, got ${shifted.overlapRatioFixed}`,
			);
			assert.ok(shifted.overlapRatioMin < 0.9);
		}

		// Sub-voxel real shift (0.05 mm on 0.2 mm grid, 250x above eps = 2e-4 mm)
		const fineVol = makeSphereVolume(
			"b226-neg-fine",
			16,
			16,
			16,
			{ x: 0.2, y: 0.2, z: 0.2 },
			{ x: 0, y: 0, z: 0 },
		);
		const subVoxelShift = evaluateCompareOverlap(fineVol, fineVol, makeTranslationMatrix(0.05, 0, 0));
		assert.ok(subVoxelShift.overlapRatioMin < 0.9, `Expected 0.05 mm shift < 0.9, got ${subVoxelShift.overlapRatioMin}`);

		// 1 mm shift on tiny 0.05 mm volume (spanX = 1.15 mm) leaves only 2/9 X-grid planes inside
		const tinyVol = makeSphereVolume(
			"b226-neg-tiny",
			24,
			24,
			16,
			{ x: 0.05, y: 0.05, z: 0.05 },
			{ x: 0, y: 0, z: 0 },
		);
		const tinyShifted = evaluateCompareOverlap(tinyVol, tinyVol, makeTranslationMatrix(1.0, 0, 0));
		assert.ok(
			Math.abs(tinyShifted.overlapRatioMin - 2 / 9) < 1e-12,
			`Expected exact 2/9 overlap for 1.0 mm shift across 1.15 mm span, got ${tinyShifted.overlapRatioMin}`,
		);
		assert.equal(tinyShifted.sharedBoneSamples, 0);
		assert.equal(tinyShifted.inField, false);
		assert.equal(tinyShifted.ok, false);

		// 1.2 mm shift exceeds entire 1.15 mm span -> exact 0 overlap
		const tinyDisjoint = evaluateCompareOverlap(tinyVol, tinyVol, makeTranslationMatrix(1.2, 0, 0));
		assert.equal(tinyDisjoint.overlapRatioMin, 0);
		assert.equal(tinyDisjoint.ok, false);
		assert.equal(tinyDisjoint.inField, false);

		// NaN translation must fail closed
		const nanOverlap = evaluateCompareOverlap(fineVol, fineVol, makeTranslationMatrix(Number.NaN, 0, 0));
		assert.equal(nanOverlap.ok, false);
		assert.equal(nanOverlap.inField, false);
		assert.equal(nanOverlap.overlapRatioMin, 0);
	});
});

describe("Batch226: 4 GB RAM pre-check before file.arrayBuffer() in CbctTools3DMenu", () => {
	const forbiddenJargon = [/\bNIfTI\b/i, /\bICP\b/i, /\bgzip\b/i, /\bUUID\b/i, /1 клик/i];

	it("keeps MAX_COMPARE_VOLUME_BYTES <= 160 MB and wires maxBytes + onReject into DenteFileDropzone", async () => {
		assert.ok(MAX_COMPARE_VOLUME_BYTES > 0);
		assert.ok(MAX_COMPARE_VOLUME_BYTES <= 160 * 1024 * 1024);

		const harness = createComponentRenderHarness();
		const vol = makeSphereVolume(
			"b226-ui",
			16,
			16,
			12,
			{ x: 0.6, y: 0.6, z: 0.6 },
			{ x: -4.8, y: -4.8, z: -3.6 },
		);

		let tree = harness.render(CbctTools3DMenu, { volume: vol, studyId: "b226-ui", initialOpen: true });
		const compareDropzone = findElement(
			tree,
			(el) => el.type === DenteFileDropzone && el.props.testId === "cbct-tools-3d-compare-input",
		);
		assert.ok(compareDropzone, "Compare DenteFileDropzone must be rendered");
		assert.equal(compareDropzone.props.accept, ".nii,.nii.gz");
		assert.equal(compareDropzone.props.maxBytes, MAX_COMPARE_VOLUME_BYTES);
		assert.equal(typeof compareDropzone.props.onReject, "function");
		assert.equal(typeof compareDropzone.props.onFilesSelected, "function");

		const onFilesSelected = compareDropzone.props.onFilesSelected as (files: File[]) => void;
		const onReject = compareDropzone.props.onReject as (reason: string) => void;

		// 1. Oversized .nii rejected BEFORE arrayBuffer()
		const hugeNii = makeFakeOversizedFile("huge_study.nii", MAX_COMPARE_VOLUME_BYTES + 1);
		onFilesSelected([hugeNii.file]);
		await Promise.resolve();
		assert.equal(hugeNii.wasArrayBufferCalled(), false, "Oversized .nii must never invoke arrayBuffer()");

		tree = harness.render(CbctTools3DMenu, { volume: vol, studyId: "b226-ui", initialOpen: true });
		let feedbackEl = findElement(tree, (el) => el.props["data-testid"] === "cbct-tools-3d-feedback");
		assert.ok(feedbackEl, "Feedback banner must appear for oversized .nii");
		let feedbackText = collectText(feedbackEl);
		assert.ok(feedbackText.includes("Файл слишком большой"));
		assert.ok(feedbackText.includes("160 МБ"));
		assert.ok(feedbackText.includes(".nii.gz"));
		for (const rx of forbiddenJargon) {
			assert.equal(rx.test(feedbackText), false, `Forbidden jargon ${rx} in feedback: ${feedbackText}`);
		}

		// 2. Oversized .nii.gz rejected BEFORE arrayBuffer() without silly "compress to .nii.gz" tip
		const hugeGz = makeFakeOversizedFile("huge_study.nii.gz", 500 * 1024 * 1024);
		onFilesSelected([hugeGz.file]);
		await Promise.resolve();
		assert.equal(hugeGz.wasArrayBufferCalled(), false, "Oversized .nii.gz must never invoke arrayBuffer()");

		tree = harness.render(CbctTools3DMenu, { volume: vol, studyId: "b226-ui", initialOpen: true });
		feedbackEl = findElement(tree, (el) => el.props["data-testid"] === "cbct-tools-3d-feedback");
		feedbackText = collectText(feedbackEl);
		assert.ok(feedbackText.includes("Файл слишком большой"));
		assert.ok(feedbackText.includes("500 МБ"));
		assert.equal(
			feedbackText.includes("или сжатый файл .nii.gz"),
			false,
			"Should not suggest compressing an already-.nii.gz file",
		);
		for (const rx of forbiddenJargon) {
			assert.equal(rx.test(feedbackText), false, `Forbidden jargon ${rx} in feedback: ${feedbackText}`);
		}

		// 3. Empty file rejected BEFORE arrayBuffer()
		const emptyFile = makeFakeOversizedFile("empty.nii", 0);
		onFilesSelected([emptyFile.file]);
		await Promise.resolve();
		assert.equal(emptyFile.wasArrayBufferCalled(), false);
		tree = harness.render(CbctTools3DMenu, { volume: vol, studyId: "b226-ui", initialOpen: true });
		feedbackText = collectText(findElement(tree, (el) => el.props["data-testid"] === "cbct-tools-3d-feedback"));
		assert.ok(feedbackText.includes("Файл пуст"));

		// 4. Unsupported format rejected BEFORE arrayBuffer()
		const wrongFmt = makeFakeOversizedFile("archive.zip", 50 * 1024 * 1024);
		onFilesSelected([wrongFmt.file]);
		await Promise.resolve();
		assert.equal(wrongFmt.wasArrayBufferCalled(), false);
		tree = harness.render(CbctTools3DMenu, { volume: vol, studyId: "b226-ui", initialOpen: true });
		feedbackText = collectText(findElement(tree, (el) => el.props["data-testid"] === "cbct-tools-3d-feedback"));
		assert.ok(feedbackText.includes("Неподдерживаемый формат файла"));

		// 5. DenteFileDropzone onReject callback surfaces clear Russian feedback
		onReject("Файл «huge_study.nii» превышает лимит 160,0 МБ.");
		tree = harness.render(CbctTools3DMenu, { volume: vol, studyId: "b226-ui", initialOpen: true });
		feedbackText = collectText(findElement(tree, (el) => el.props["data-testid"] === "cbct-tools-3d-feedback"));
		assert.ok(feedbackText.includes("Не удалось выбрать второй снимок"));
		assert.ok(feedbackText.includes("160 МБ"));
		assert.ok(feedbackText.includes(".nii или .nii.gz"));
	});

	it("blocks oversized file inside real DenteFileDropzone onChange without calling onFilesSelected or arrayBuffer", () => {
		const harness = createComponentRenderHarness();
		let selectedCalled = false;
		let rejectedReason: string | null = null;
		const huge = makeFakeOversizedFile("huge_drop.nii", MAX_COMPARE_VOLUME_BYTES + 1024);

		const tree = harness.render(DenteFileDropzone, {
			compact: true,
			accept: ".nii,.nii.gz",
			maxBytes: MAX_COMPARE_VOLUME_BYTES,
			testId: "b226-dropzone",
			onFilesSelected: () => {
				selectedCalled = true;
			},
			onReject: (reason) => {
				rejectedReason = reason;
			},
		});

		const fileInput = findElement(tree, (el) => el.type === "input" && el.props.type === "file");
		assert.ok(fileInput, "File input must exist in DenteFileDropzone");
		const onChange = fileInput.props.onChange as (e: {
			target: { files: FileList; value: string };
		}) => void;

		const fakeFileList = {
			0: huge.file,
			length: 1,
			item: (idx: number) => (idx === 0 ? huge.file : null),
			[Symbol.iterator]: function* () {
				yield huge.file;
			},
		} as FileList;

		const target = { files: fakeFileList, value: "C:\\fakepath\\huge_drop.nii" };
		onChange({ target });

		assert.equal(selectedCalled, false, "DenteFileDropzone must not call onFilesSelected for oversized file");
		assert.equal(huge.wasArrayBufferCalled(), false, "arrayBuffer must never be called");
		assert.equal(target.value, "", "Input value must be cleared after rejection");
		assert.ok(rejectedReason !== null && (rejectedReason as string).includes("превышает лимит"));
	});
});
