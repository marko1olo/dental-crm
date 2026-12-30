/**
 * batch242RadiologyArrayBufferGuardsAndStreamingZip6G.test.tsx
 *
 * Strict 6G behavioral tests for Batch 242 (4 GB RAM / HDD OOM guards + streaming ZIP):
 * 1. CbctV33dStlSubpanel: rejects oversized (>100 MB), empty (0 B), and wrong-format files
 *    STRICTLY BEFORE file.arrayBuffer(), configures DenteFileDropzone maxBytes/onReject,
 *    avoids "..." ellipsis & dev jargon, and cancels running registration cleanly.
 * 2. sourceLoadPipelines.executeLocalFilesCbctLoad: streams ZIP Blob directly into
 *    buildVolumeFromDicomZip (zero upfront zipFile.arrayBuffer()), rejects empty ZIP,
 *    exits cleanly on AbortSignal, and preserves DicomFileLimitError Russian copy.
 * 3. directRvgFileValidation.readRadiologyFileForCapture + persistRvgScanToServer +
 *    DirectRvgDeviceSelector + useDirectRvgSensorAcquisition: rejects oversized (>64 MB)
 *    and empty files BEFORE file.arrayBuffer() and FileReader.readAsDataURL(), while
 *    accepting valid small files and surfacing the Russian limit message in toast.
 * 4. realDicomZipLoader.buildVolumeFromDicomFiles & streamUnzipDicomZip/buildVolumeFromDicomZip:
 *    enforces 256 MB per-file (preserves 186 MB multi-frame CBCT!) and 1024 MB total caps
 *    synchronously BEFORE any fileItem.arrayBuffer(), honors pre-aborted & mid-flight AbortSignal,
 *    and cuts off streaming ZIP decompression mid-chunk when unpacked caps are exceeded.
 *
 * 100% synthetic fixtures (152-FZ clean, zero real patient data, zero source-grep, <= 10s).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import * as fflate from "fflate";
import type { CbctVoxelVolume } from "../components/radiology/cbctMprMath";
import {
	buildDentalArchCurve,
	DEFAULT_MANDIBULAR_ARCH_ANCHORS,
} from "../components/radiology/dentalCurveEngine";
import { MAX_SCAN_MESH_BYTES } from "../components/radiology/mpr/cbctScanMeshLoader";
import { CbctV33dStlSubpanel } from "../components/radiology/mpr/modules/v33d/CbctV33dStlSubpanel";
import { executeLocalFilesCbctLoad } from "../components/radiology/mpr/dicomLoader/sourceLoadPipelines";
import type { CbctLoaderVolumeCallbacks } from "../components/radiology/mpr/dicomLoader/dicomLoaderPrimitives";
import {
	DicomFileLimitError,
	MAX_SINGLE_DICOM_FILE_BYTES,
	MAX_TOTAL_DICOM_FILES_BYTES,
	buildVolumeFromDicomFiles,
	buildVolumeFromDicomZip,
	streamUnzipDicomZip,
} from "../components/radiology/dicomLoader/realDicomZipLoader";
import {
	MAX_SINGLE_RVG_FILE_BYTES,
	persistRvgScanToServer,
	readRadiologyFileForCapture,
} from "../components/radiology/directRvgFileValidation";
import { DirectRvgDeviceSelector } from "../components/radiology/directRvgCapture/DirectRvgDeviceSelector";
import { useDirectRvgSensorAcquisition } from "../components/radiology/directRvgCapture/useDirectRvgSensorAcquisition";
import { DenteFileDropzone } from "../components/ui/DenteFileDropzone";
import { onClinicEvent, type ToastPayload } from "../lib/clinicEventBus";
import { createHookRunner } from "./helpers/reactHookTestRunner";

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
			return `:b242-${idIdx++}:`;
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
		const childFound = findElement(node.props.children as React.ReactNode, predicate);
		if (childFound) return childFound;
		const uploadSlot = node.props.uploadAction;
		if (uploadSlot) {
			return findElement(uploadSlot as React.ReactNode, predicate);
		}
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

function makeTinyVolume(id: string): CbctVoxelVolume {
	const data = new Int16Array(8 * 8 * 4).fill(-900);
	data[0] = 800;
	return {
		id,
		dimensions: { width: 8, height: 8, depth: 4 },
		spacingMm: { x: 0.5, y: 0.5, z: 0.5 },
		originMm: { x: -2, y: -2, z: -1 },
		physicalSizeMm: { x: 4, y: 4, z: 2 },
		data,
		minHU: -900,
		maxHU: 800,
		isCalibrated: true,
		isDisposed: false,
	};
}

function makeTrappedFile(name: string, size: number, type = "application/octet-stream"): {
	readonly file: File;
	readonly wasArrayBufferCalled: () => boolean;
} {
	let called = false;
	const file = new File([], name, { type, lastModified: 0 });
	Object.defineProperty(file, "size", { value: size, configurable: true });
	Object.defineProperty(file, "arrayBuffer", {
		value: async (): Promise<ArrayBuffer> => {
			called = true;
			throw new Error("arrayBuffer must not be called before pre-read validation");
		},
		configurable: true,
	});
	return { file, wasArrayBufferCalled: () => called };
}

function createSyntheticDicomSlice(sliceIndex: number): Uint8Array {
	const buf = new Uint8Array(512);
	buf[128] = 0x44;
	buf[129] = 0x49;
	buf[130] = 0x43;
	buf[131] = 0x4d;
	// Rows (0028,0010) US = 2
	buf[132] = 0x28; buf[133] = 0x00; buf[134] = 0x10; buf[135] = 0x00;
	buf[136] = 0x55; buf[137] = 0x53; buf[138] = 0x02; buf[139] = 0x00;
	buf[140] = 0x02; buf[141] = 0x00;
	// Cols (0028,0011) US = 2
	buf[142] = 0x28; buf[143] = 0x00; buf[144] = 0x11; buf[145] = 0x00;
	buf[146] = 0x55; buf[147] = 0x53; buf[148] = 0x02; buf[149] = 0x00;
	buf[150] = 0x02; buf[151] = 0x00;
	// SliceLocation (0020,1041) DS
	const zStr = sliceIndex % 2 === 0 ? "0.0 " : "1.0 ";
	buf[152] = 0x20; buf[153] = 0x00; buf[154] = 0x41; buf[155] = 0x10;
	buf[156] = 0x44; buf[157] = 0x53; buf[158] = 0x04; buf[159] = 0x00;
	for (let i = 0; i < 4; i++) buf[160 + i] = zStr.charCodeAt(i);
	// PixelData (7FE0,0010) OW length 8
	buf[164] = 0xe0; buf[165] = 0x7f; buf[166] = 0x10; buf[167] = 0x00;
	buf[168] = 0x4f; buf[169] = 0x57; buf[170] = 0x00; buf[171] = 0x00;
	buf[172] = 0x08; buf[173] = 0x00; buf[174] = 0x00; buf[175] = 0x00;
	buf[176] = sliceIndex;
	return buf;
}

function createLoaderCallbacksSpy() {
	let volume: CbctVoxelVolume | null = null;
	let loadedSliceCount = 0;
	let dicomLoadingStatus: string | null = null;
	let dicomProgress = 0;
	let dicomLoadError: string | null = null;

	const callbacks: CbctLoaderVolumeCallbacks = {
		setVolume: (u) => {
			volume = typeof u === "function" ? u(volume) : u;
		},
		setLoadedSliceCount: (u) => {
			loadedSliceCount = typeof u === "function" ? u(loadedSliceCount) : u;
		},
		setPatientDisplayName: () => {},
		setWindowWidth: () => {},
		setWindowLevel: () => {},
		setDicomLoadingStatus: (u) => {
			dicomLoadingStatus = typeof u === "function" ? u(dicomLoadingStatus) : u;
		},
		setDicomProgress: (u) => {
			dicomProgress = typeof u === "function" ? u(dicomProgress) : u;
		},
		setDicomLoadError: (u) => {
			dicomLoadError = typeof u === "function" ? u(dicomLoadError) : u;
		},
		alignArchAndCrosshair: () =>
			buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible"),
		handleProgressiveVolumeReady: () => {},
		clearRetry: () => {},
	};

	return {
		callbacks,
		read: () => ({ volume, loadedSliceCount, dicomLoadingStatus, dicomProgress, dicomLoadError }),
	};
}

describe("Batch242 (1): CbctV33dStlSubpanel pre-read guards & clean copy", () => {
	const forbiddenCopy = [/\.\.\./, /…/, /\bbytes\b/i, /arrayBuffer/i, /\bMB\b/];

	it("wires maxBytes & onReject on DenteFileDropzone and rejects oversized, empty, and wrong-format files BEFORE arrayBuffer()", async () => {
		const harness = createComponentRenderHarness();
		const props = {
			volume: makeTinyVolume("b242-stl"),
			defaultJaw: "mandible" as const,
			showContoursOnMpr: true,
			onToggleContoursOnMpr: () => {},
			onRegistered: () => {},
		};
		let tree = harness.render(CbctV33dStlSubpanel, props);
		const dropzone = findElement(
			tree,
			(el) => el.type === DenteFileDropzone && el.props.testId === "cbct-v33d-upload-stl-btn",
		);
		assert.ok(dropzone, "DenteFileDropzone must exist in CbctV33dStlSubpanel");
		assert.equal(dropzone.props.accept, ".stl,.ply");
		assert.equal(dropzone.props.maxBytes, MAX_SCAN_MESH_BYTES);
		assert.equal(typeof dropzone.props.onReject, "function");
		assert.equal(String(dropzone.props.selectLabel).includes("..."), false);

		const onFilesSelected = dropzone.props.onFilesSelected as (files: File[]) => void;
		const onReject = dropzone.props.onReject as (reason: string) => void;

		// Oversized .stl (> MAX_SCAN_MESH_BYTES)
		const hugeStl = makeTrappedFile("jaw_scan.stl", MAX_SCAN_MESH_BYTES + 1);
		onFilesSelected([hugeStl.file]);
		await Promise.resolve();
		assert.equal(hugeStl.wasArrayBufferCalled(), false, "Oversized .stl must not call arrayBuffer()");
		tree = harness.render(CbctV33dStlSubpanel, props);
		let text = collectText(tree);
		assert.ok(text.includes("100 МБ"), `Expected '100 МБ' in: ${text}`);
		for (const rx of forbiddenCopy) {
			assert.equal(rx.test(text), false, `Forbidden pattern ${rx} in: ${text}`);
		}

		// Oversized .ply (150 MB)
		const hugePly = makeTrappedFile("jaw_scan.ply", 150 * 1024 * 1024);
		onFilesSelected([hugePly.file]);
		await Promise.resolve();
		assert.equal(hugePly.wasArrayBufferCalled(), false, "Oversized .ply must not call arrayBuffer()");
		tree = harness.render(CbctV33dStlSubpanel, props);
		text = collectText(tree);
		assert.ok(text.includes("150 МБ"));

		// Empty (0 B) and invalid extension (.txt, .stl.txt)
		for (const bad of [
			makeTrappedFile("empty.stl", 0),
			makeTrappedFile("notes.txt", 1024),
			makeTrappedFile("fake.stl.txt", 1024),
		]) {
			onFilesSelected([bad.file]);
			await Promise.resolve();
			assert.equal(bad.wasArrayBufferCalled(), false, `${bad.file.name} must not call arrayBuffer()`);
		}
		tree = harness.render(CbctV33dStlSubpanel, props);
		text = collectText(tree);
		assert.ok(text.includes("не поддерживается"));
		assert.ok(text.includes(".stl или .ply"));

		// Valid tiny file when volume === null gives calm message before reading
		const nullVolHarness = createComponentRenderHarness();
		const nullVolProps = { ...props, volume: null };
		let nullTree = nullVolHarness.render(CbctV33dStlSubpanel, nullVolProps);
		const nullDrop = findElement(
			nullTree,
			(el) => el.type === DenteFileDropzone && el.props.testId === "cbct-v33d-upload-stl-btn",
		);
		assert.ok(nullDrop);
		const validSmall = makeTrappedFile("valid_small.stl", 1024);
		(nullDrop.props.onFilesSelected as (files: File[]) => void)([validSmall.file]);
		await Promise.resolve();
		assert.equal(validSmall.wasArrayBufferCalled(), false, "Must not read file when volume is missing");
		nullTree = nullVolHarness.render(CbctV33dStlSubpanel, nullVolProps);
		assert.ok(collectText(nullTree).includes("Сначала загрузите КЛКТ-объём"));

		// onReject callback shows RU error and limit in МБ
		onReject("Файл «oversized.stl» превышает лимит 100,0 МБ.");
		tree = harness.render(CbctV33dStlSubpanel, props);
		text = collectText(tree);
		assert.ok(text.includes("превышает лимит"));
		assert.ok(text.includes("100 МБ"));
		for (const rx of forbiddenCopy) {
			assert.equal(rx.test(text), false, `Forbidden pattern ${rx} in: ${text}`);
		}
	});
});

describe("Batch242 (2): sourceLoadPipelines streams ZIP Blob without upfront arrayBuffer()", () => {
	it("streams valid ZIP via Blob stream() into buildVolumeFromDicomZip and never calls zipFile.arrayBuffer()", async () => {
		const zipped = fflate.zipSync(
			{
				"study/s1.dcm": createSyntheticDicomSlice(1),
				"study/s2.dcm": createSyntheticDicomSlice(2),
			},
			{ level: 6 },
		);
		const zipFile = new File([zipped], "cbct_study.zip", { type: "application/zip" });
		let arrayBufferCalled = false;
		Object.defineProperty(zipFile, "arrayBuffer", {
			value: async (): Promise<ArrayBuffer> => {
				arrayBufferCalled = true;
				throw new Error("sourceLoadPipelines must stream Blob, never call zipFile.arrayBuffer()");
			},
			configurable: true,
		});

		const spy = createLoaderCallbacksSpy();
		const ctrl = new AbortController();
		await executeLocalFilesCbctLoad([zipFile], {
			loadId: 1,
			signal: ctrl.signal,
			resolvedPatientName: "Тест",
			isCurrentLoad: () => true,
			...spy.callbacks,
		});

		assert.equal(arrayBufferCalled, false, "zipFile.arrayBuffer() must NEVER be called");
		const state = spy.read();
		assert.equal(state.dicomLoadError, null);
		assert.ok(state.volume !== null, "Streaming ZIP must produce a valid CbctVoxelVolume");
		assert.equal(state.volume.dimensions.depth, 2);
		assert.equal(state.dicomProgress, 100);
	});

	it("rejects empty (0 B) ZIP, exits cleanly on pre-aborted signal, and preserves DicomFileLimitError copy", async () => {
		// 1. Empty ZIP
		const emptyZip = makeTrappedFile("empty.zip", 0, "application/zip");
		const emptySpy = createLoaderCallbacksSpy();
		await executeLocalFilesCbctLoad([emptyZip.file], {
			loadId: 2,
			signal: new AbortController().signal,
			resolvedPatientName: "Тест",
			isCurrentLoad: () => true,
			...emptySpy.callbacks,
		});
		assert.equal(emptyZip.wasArrayBufferCalled(), false);
		assert.ok(emptySpy.read().dicomLoadError?.includes("Архив исследования пуст"));

		// 2. Pre-aborted signal
		const abortedCtrl = new AbortController();
		abortedCtrl.abort();
		const abortedZip = makeTrappedFile("study.zip", 2048, "application/zip");
		const abortedSpy = createLoaderCallbacksSpy();
		await executeLocalFilesCbctLoad([abortedZip.file], {
			loadId: 3,
			signal: abortedCtrl.signal,
			resolvedPatientName: "Тест",
			isCurrentLoad: () => true,
			...abortedSpy.callbacks,
		});
		assert.equal(abortedZip.wasArrayBufferCalled(), false);
		assert.equal(abortedSpy.read().dicomLoadError, null);

		// 3. Oversized DICOM file surfaces exact DicomFileLimitError Russian copy
		const hugeDcm = makeTrappedFile("giant_study.dcm", MAX_SINGLE_DICOM_FILE_BYTES + 1);
		const limitSpy = createLoaderCallbacksSpy();
		await executeLocalFilesCbctLoad([hugeDcm.file], {
			loadId: 4,
			signal: new AbortController().signal,
			resolvedPatientName: "Тест",
			isCurrentLoad: () => true,
			...limitSpy.callbacks,
		});
		assert.equal(hugeDcm.wasArrayBufferCalled(), false);
		const limitErr = limitSpy.read().dicomLoadError ?? "";
		assert.ok(limitErr.includes("превышает лимит 256 МБ"), `Expected 'превышает лимит 256 МБ' in: ${limitErr}`);
		assert.equal(limitErr.includes("(256 МБ)"), false, `Boundary overflow must not repeat '(256 МБ)': ${limitErr}`);
		assert.ok(limitErr.includes("giant_study.dcm"));
	});
});

describe("Batch242 (3): directRvgFileValidation & DirectRvgDeviceSelector 64 MB guards", () => {
	it("rejects oversized (>64 MB) and empty files BEFORE file.arrayBuffer() and FileReader.readAsDataURL()", async () => {
		let fileReaderCalled = false;
		const origFileReader = globalThis.FileReader;
		class SpyFileReader {
			onload: (() => void) | null = null;
			onloadend: (() => void) | null = null;
			onerror: (() => void) | null = null;
			result: string | ArrayBuffer | null = null;
			error: Error | null = null;
			readAsDataURL(): void {
				fileReaderCalled = true;
				this.result = "data:image/png;base64,AA==";
				this.onload?.();
				this.onloadend?.();
			}
		}
		Object.defineProperty(globalThis, "FileReader", {
			value: SpyFileReader,
			configurable: true,
			writable: true,
		});

		try {
			// Oversized .dcm
			const hugeDcm = makeTrappedFile("huge_rvg_16.dcm", MAX_SINGLE_RVG_FILE_BYTES + 1);
			await assert.rejects(
				() => readRadiologyFileForCapture(hugeDcm.file),
				/64 МБ/,
			);
			assert.equal(hugeDcm.wasArrayBufferCalled(), false);
			assert.equal(fileReaderCalled, false);

			// Oversized .png
			const hugePng = makeTrappedFile("huge_opg.png", MAX_SINGLE_RVG_FILE_BYTES + 1024, "image/png");
			await assert.rejects(
				() => readRadiologyFileForCapture(hugePng.file),
				/64 МБ/,
			);
			assert.equal(hugePng.wasArrayBufferCalled(), false);
			assert.equal(fileReaderCalled, false);

			// Empty file
			const emptyDcm = makeTrappedFile("empty_16.dcm", 0);
			await assert.rejects(
				() => readRadiologyFileForCapture(emptyDcm.file),
				/пуст/,
			);
			assert.equal(emptyDcm.wasArrayBufferCalled(), false);
			assert.equal(fileReaderCalled, false);

			// Valid tiny PNG succeeds through FileReader
			const smallPng = new File([new Uint8Array([137, 80, 78, 71])], "tooth_36.png", { type: "image/png" });
			const okRes = await readRadiologyFileForCapture(smallPng);
			assert.equal(fileReaderCalled, true);
			assert.equal(okRes.imageUrl, "data:image/png;base64,AA==");
			assert.deepEqual(okRes.detectedTeeth, ["36"]);

			// persistRvgScanToServer rejects oversized blob URL before FileReader.readAsDataURL
			fileReaderCalled = false;
			const origFetch = globalThis.fetch;
			Object.defineProperty(globalThis, "fetch", {
				value: async () => ({
					ok: true,
					blob: async () => {
						const b = new Blob([new Uint8Array([1])], { type: "image/png" });
						Object.defineProperty(b, "size", { value: MAX_SINGLE_RVG_FILE_BYTES + 1 });
						return b;
					},
				}),
				configurable: true,
				writable: true,
			});
			try {
				const persistRes = await persistRvgScanToServer({
					patientId: "01950000-0000-7000-8000-000000000242",
					capturedImage: "blob:http://127.0.0.1:5173/huge",
					selectedTeeth: ["16"],
					clinicalNotes: "",
				});
				assert.equal(persistRes.success, false);
				assert.ok(persistRes.error?.includes("64 МБ"));
				assert.equal(fileReaderCalled, false, "Oversized blob must not enter FileReader.readAsDataURL");

				// Non-OK blob fetch returns clean RU error without calling FileReader
				Object.defineProperty(globalThis, "fetch", {
					value: async () => ({ ok: false, status: 404 }),
					configurable: true,
					writable: true,
				});
				const missingRes = await persistRvgScanToServer({
					patientId: "01950000-0000-7000-8000-000000000242",
					capturedImage: "blob:http://127.0.0.1:5173/missing",
					selectedTeeth: ["16"],
					clinicalNotes: "",
				});
				assert.equal(missingRes.success, false);
				assert.equal(fileReaderCalled, false);
				assert.ok(missingRes.error?.includes("Не удалось прочитать"));
			} finally {
				Object.defineProperty(globalThis, "fetch", {
					value: origFetch,
					configurable: true,
					writable: true,
				});
			}
		} finally {
			Object.defineProperty(globalThis, "FileReader", {
				value: origFileReader,
				configurable: true,
				writable: true,
			});
		}
	});

	it("wires maxBytes & onReject on DirectRvgDeviceSelector and surfaces RU limit toast from useDirectRvgSensorAcquisition", async () => {
		const harness = createComponentRenderHarness();
		const selectorTree = harness.render(DirectRvgDeviceSelector, {
			modalId: "rvg-b242",
			patientName: "",
			patientCardNumber: "",
			doctorName: "",
			onClose: () => {},
			sensorStatus: "ready",
			acquisitionProgress: 0,
			selectedSensorModel: "none",
			onSelectSensorModel: () => {},
			availableSensors: [],
			onTriggerCapture: () => {},
			onAutoDetectSensor: () => {},
			onTestSensorConnection: () => {},
			isDetectingSensor: false,
			sensorStatusMessage: "",
			hasImage: true,
			fileInputRef: { current: null },
			onFileInputChange: () => {},
			onOpenCatalog: () => {},
		});
		const dropzone = findElement(
			selectorTree,
			(el) => el.type === DenteFileDropzone && el.props.testId === "rvg-file-input",
		);
		assert.ok(dropzone, "DirectRvgDeviceSelector must render DenteFileDropzone");
		assert.equal(dropzone.props.maxBytes, MAX_SINGLE_RVG_FILE_BYTES);
		assert.equal(typeof dropzone.props.onReject, "function");

		const toasts: ToastPayload[] = [];
		const unsub = onClinicEvent("toast:show", (payload) => {
			toasts.push(payload);
		});
		try {
			const runner = createHookRunner(() =>
				useDirectRvgSensorAcquisition({ isDemo: false }),
			);
			try {
				const state = runner.render(undefined);
				const hugeDcm = makeTrappedFile("oversized_rvg.dcm", MAX_SINGLE_RVG_FILE_BYTES + 1024);
				const ok = await state.handleProcessFile(hugeDcm.file);
				assert.equal(ok, false);
				assert.equal(hugeDcm.wasArrayBufferCalled(), false);
				assert.equal(toasts.length, 1);
				assert.ok(toasts[0]?.text.includes("превышает лимит 64 МБ"), `Expected 'превышает лимит 64 МБ' in toast: ${toasts[0]?.text}`);
				assert.equal(toasts[0]?.text.includes("(64 МБ)"), false, `Boundary overflow must not repeat '(64 МБ)': ${toasts[0]?.text}`);
			} finally {
				runner.unmount();
			}
		} finally {
			unsub();
		}
	});
});

describe("Batch242 (4): realDicomZipLoader per-file/total caps, multi-frame headroom & AbortSignal", () => {
	it("sets 256 MB per-file cap (fits ~186 MB multi-frame CBCT) and 1024 MB total cap", () => {
		assert.equal(MAX_SINGLE_DICOM_FILE_BYTES, 256 * 1024 * 1024);
		assert.equal(MAX_TOTAL_DICOM_FILES_BYTES, 1024 * 1024 * 1024);
		assert.ok(560 * 560 * 311 * 2 < MAX_SINGLE_DICOM_FILE_BYTES);
	});

	it("rejects single oversized file and oversized batch strictly BEFORE ANY fileItem.arrayBuffer() call", async () => {
		// 1. Small file followed by oversized file (> 256 MB): pre-flight stops before reading EITHER file
		const smallFirst = makeTrappedFile("slice_001.dcm", 512);
		const hugeSecond = makeTrappedFile("giant_002.dcm", MAX_SINGLE_DICOM_FILE_BYTES + 1);
		await assert.rejects(
			() => buildVolumeFromDicomFiles([smallFirst.file, hugeSecond.file]),
			(err: unknown) => err instanceof DicomFileLimitError && err.message.includes("256 МБ"),
		);
		assert.equal(smallFirst.wasArrayBufferCalled(), false, "Pre-flight must stop before reading file[0]");
		assert.equal(hugeSecond.wasArrayBufferCalled(), false, "Pre-flight must stop before reading oversized file[1]");

		// 2. Batch of 5 x 220 MB = 1100 MB (> 1024 MB), each file <= 256 MB
		const batch = Array.from({ length: 5 }, (_, i) =>
			makeTrappedFile(`slice_${i}.dcm`, 220 * 1024 * 1024),
		);
		await assert.rejects(
			() => buildVolumeFromDicomFiles(batch.map((b) => b.file)),
			(err: unknown) => err instanceof DicomFileLimitError && err.message.includes("1024 МБ"),
		);
		for (const item of batch) {
			assert.equal(item.wasArrayBufferCalled(), false, `Must not call arrayBuffer() on ${item.file.name}`);
		}
	});

	it("honors pre-aborted and mid-flight AbortSignal cleanly and succeeds on valid 2-slice series", async () => {
		// Pre-aborted
		const preAbort = new AbortController();
		preAbort.abort();
		const f0 = makeTrappedFile("s0.dcm", 512);
		await assert.rejects(
			() => buildVolumeFromDicomFiles([f0.file], { signal: preAbort.signal }),
			(err: unknown) => err instanceof Error && err.name === "AbortError",
		);
		assert.equal(f0.wasArrayBufferCalled(), false);

		// Mid-flight abort with concurrency=1 stops file[1] from ever calling arrayBuffer()
		const midAbort = new AbortController();
		const first = new File([createSyntheticDicomSlice(1)], "s1.dcm");
		Object.defineProperty(first, "arrayBuffer", {
			value: async (): Promise<ArrayBuffer> => {
				midAbort.abort();
				return createSyntheticDicomSlice(1).buffer;
			},
			configurable: true,
		});
		const second = makeTrappedFile("s2.dcm", 512);
		await assert.rejects(
			() => buildVolumeFromDicomFiles([first, second.file], { signal: midAbort.signal, concurrency: 1 }),
			(err: unknown) => err instanceof Error && err.name === "AbortError",
		);
		assert.equal(second.wasArrayBufferCalled(), false, "Second file must not be read after abort");

		// Valid tiny 2-slice series succeeds
		const vol = await buildVolumeFromDicomFiles([
			new File([createSyntheticDicomSlice(1)], "s1.dcm"),
			new File([createSyntheticDicomSlice(2)], "s2.dcm"),
		]);
		assert.equal(vol.dimensions.depth, 2);
		assert.equal(vol.dimensions.width, 2);
	});

	it("enforces streaming ZIP byte caps mid-chunk and rejects >1024 MB Blob BEFORE reading", async () => {
		// 1. Oversized ZIP Blob rejected before stream() or arrayBuffer()
		const hugeZip = makeTrappedFile("bomb.zip", MAX_TOTAL_DICOM_FILES_BYTES + 1, "application/zip");
		await assert.rejects(
			() => buildVolumeFromDicomZip(hugeZip.file),
			(err: unknown) => err instanceof DicomFileLimitError && err.message.includes("1024 МБ"),
		);
		assert.equal(hugeZip.wasArrayBufferCalled(), false);

		// 2. streamUnzipDicomZip stops mid-stream when maxEntryBytes or maxTotalBytes is exceeded
		const slice1 = createSyntheticDicomSlice(1);
		const slice2 = createSyntheticDicomSlice(2);
		const zipped = fflate.zipSync({ "s1.dcm": slice1, "s2.dcm": slice2 }, { level: 6 });

		await assert.rejects(
			() =>
				streamUnzipDicomZip(new Blob([zipped]), {
					maxEntryBytes: 256,
					onEntry: () => {},
				}),
			(err: unknown) => err instanceof DicomFileLimitError,
		);

		let processedBeforeLimit = 0;
		await assert.rejects(
			() =>
				streamUnzipDicomZip(new Blob([zipped]), {
					maxTotalBytes: 700,
					onEntry: () => {
						processedBeforeLimit += 1;
					},
				}),
			(err: unknown) => err instanceof DicomFileLimitError,
		);
		assert.ok(processedBeforeLimit <= 1, "Second entry must be rejected before onEntry runs");
	});
});
