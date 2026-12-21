import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CbctVoxelVolume } from "../../../cbctMprMath";
import {
	DEFAULT_PANO_CROSS_SECTION_CONFIG,
	PANO_CROSS_COUNT_PRESETS,
	PANO_CROSS_STEP_PRESETS_MM,
	clampCrossSectionOffsetMm,
	computeCrossSectionArcPositionsMm,
	formatArcPositionRu,
	samplePanoArchFrameAtArc,
} from "../cbctCrossSectionSeriesMath";
import { CbctCrossSectionSeriesToolbar } from "../CbctCrossSectionSeriesToolbar";
import {
	buildDicomIjkToWorldMatrix4x4,
	computePercentileWindowLevel,
	createDiagnosticJournalRing,
	isSidecarGeometryCompatible,
	transformIjkToWorldMm,
	type CbctGeometryFingerprint,
} from "../../session/cbctSessionSidecar";
import {
	buildCbctGeometrySnapshot,
	clearCbct3DDiagnosticJournal,
	getCbct3DDiagnosticJournalSnapshot,
	runBoneStlExport,
	verifyCbctVolumeGeometryMatch,
} from "../../cbctTools3DActions";
import { computeToothMovementDelta, formatToothMovementDeltaRu } from "../../cbctVolumeCompare";

function makeTestVolume(id: string, width = 8, height = 8, depth = 8): CbctVoxelVolume {
	const data = new Int16Array(width * height * depth);
	for (let z = 2; z <= 5; z++) {
		for (let y = 2; y <= 5; y++) {
			for (let x = 2; x <= 5; x++) {
				data[z * width * height + y * width + x] = 900;
			}
		}
	}
	return {
		id,
		dimensions: { width, height, depth },
		spacingMm: { x: 0.5, y: 0.5, z: 1.0 },
		originMm: { x: -20, y: -10, z: 0 },
		physicalSizeMm: { x: width * 0.5, y: height * 0.5, z: depth * 1.0 },
		data,
		minHU: 0,
		maxHU: 900,
		isDisposed: false,
	};
}

describe("cbctCrossSectionSeriesMath", () => {
	it("computes cross-section positions centered on arc and clamps edges cleanly", () => {
		const centered = computeCrossSectionArcPositionsMm(30, 80, {
			...DEFAULT_PANO_CROSS_SECTION_CONFIG,
			crossStepMm: 2,
			crossCount: 5,
		});
		assert.deepEqual(centered, [26, 28, 30, 32, 34]);

		const atStart = computeCrossSectionArcPositionsMm(1, 80, {
			...DEFAULT_PANO_CROSS_SECTION_CONFIG,
			crossStepMm: 2,
			crossCount: 5,
		});
		assert.deepEqual(atStart, [0, 0, 1, 3, 5]);

		const atEnd = computeCrossSectionArcPositionsMm(79, 80, {
			...DEFAULT_PANO_CROSS_SECTION_CONFIG,
			crossStepMm: 2,
			crossCount: 5,
		});
		assert.deepEqual(atEnd, [75, 77, 79, 80, 80]);
	});

	it("returns empty array for invalid inputs and guards non-finite config", () => {
		assert.deepEqual(
			computeCrossSectionArcPositionsMm(Number.NaN, 80, DEFAULT_PANO_CROSS_SECTION_CONFIG),
			[],
		);
		assert.deepEqual(
			computeCrossSectionArcPositionsMm(20, 0, DEFAULT_PANO_CROSS_SECTION_CONFIG),
			[],
		);
		assert.deepEqual(
			computeCrossSectionArcPositionsMm(20, -10, DEFAULT_PANO_CROSS_SECTION_CONFIG),
			[],
		);
		assert.deepEqual(
			computeCrossSectionArcPositionsMm(20, Number.POSITIVE_INFINITY, DEFAULT_PANO_CROSS_SECTION_CONFIG),
			[],
		);

		const guarded = computeCrossSectionArcPositionsMm(20, 80, {
			...DEFAULT_PANO_CROSS_SECTION_CONFIG,
			crossCount: Number.NaN,
			crossStepMm: Number.NaN,
		});
		assert.equal(guarded.length, DEFAULT_PANO_CROSS_SECTION_CONFIG.crossCount);
		assert.deepEqual(guarded, [18, 19, 20, 21, 22]);
	});

	it("samples orthogonal unit tangent and buccal normal along 2D arch polyline", () => {
		const arch: readonly (readonly [number, number])[] = [
			[0, 0],
			[30, 0],
			[30, 40],
		];
		const frame = samplePanoArchFrameAtArc(arch, 40);
		assert.ok(frame !== null);
		assert.deepEqual(frame.centerMm, [30, 10]);
		const tLen = Math.hypot(frame.tangentUnit[0], frame.tangentUnit[1]);
		const nLen = Math.hypot(frame.buccalNormalUnit[0], frame.buccalNormalUnit[1]);
		const dot =
			frame.tangentUnit[0] * frame.buccalNormalUnit[0] +
			frame.tangentUnit[1] * frame.buccalNormalUnit[1];
		assert.ok(Math.abs(tLen - 1) < 1e-9);
		assert.ok(Math.abs(nLen - 1) < 1e-9);
		assert.ok(Math.abs(dot) < 1e-9);
		assert.deepEqual(frame.tangentUnit, [0, 1]);
		assert.deepEqual(frame.buccalNormalUnit, [-1, 0]);

		assert.equal(samplePanoArchFrameAtArc([[0, 0]], 10), null);
		assert.equal(samplePanoArchFrameAtArc(arch, Number.NaN), null);
	});

	it("clamps offset safely and formats arc position in Russian decimal notation", () => {
		assert.equal(clampCrossSectionOffsetMm(12), 5);
		assert.equal(clampCrossSectionOffsetMm(-9), -5);
		assert.equal(clampCrossSectionOffsetMm(Number.NaN), 0);
		assert.equal(formatArcPositionRu(28), "28");
		assert.equal(formatArcPositionRu(28.5), "28,5");
	});
});

describe("cbctSessionSidecar and cbctTools3DActions integration", () => {
	it("builds DICOM IJK->World matrix, transforms coordinates, and rejects mismatched series/shape/matrix", () => {
		const m = buildDicomIjkToWorldMatrix4x4({
			originLpsMm: [-40, -50, -30],
			rowCosines: [1, 0, 0],
			colCosines: [0, 1, 0],
			spacingMm: [0.25, 0.25, 0.5],
		});
		assert.ok(m !== null);
		assert.deepEqual(transformIjkToWorldMm(m, [40, 80, 10]), [-30, -30, -25]);

		const base: CbctGeometryFingerprint = {
			seriesUid: "1.2.840.10008.1",
			shapeIjk: [400, 400, 300],
			matrixIjkToWorld4x4: m,
		};
		assert.equal(isSidecarGeometryCompatible(base, base).compatible, true);

		const wrongSeries: CbctGeometryFingerprint = { ...base, seriesUid: "1.2.840.10008.2" };
		assert.equal(isSidecarGeometryCompatible(base, wrongSeries).compatible, false);

		const wrongShape: CbctGeometryFingerprint = { ...base, shapeIjk: [400, 400, 301] };
		assert.equal(isSidecarGeometryCompatible(base, wrongShape).compatible, false);

		const shiftedMatrix = [...m] as [
			number, number, number, number,
			number, number, number, number,
			number, number, number, number,
			number, number, number, number,
		];
		shiftedMatrix[3] = shiftedMatrix[3] + 0.05;
		const shifted: CbctGeometryFingerprint = { ...base, matrixIjkToWorld4x4: shiftedMatrix };
		assert.equal(isSidecarGeometryCompatible(base, shifted, 1e-3).compatible, false);
		assert.equal(isSidecarGeometryCompatible(base, shifted, 0.1).compatible, true);

		assert.equal(
			buildDicomIjkToWorldMatrix4x4({
				originLpsMm: [0, 0, 0],
				rowCosines: [0, 0, 0],
				colCosines: [0, 1, 0],
				spacingMm: [0.2, 0.2, 0.2],
			}),
			null,
		);
	});

	it("connects geometry snapshot and diagnostic journal ring in cbctTools3DActions", () => {
		clearCbct3DDiagnosticJournal();
		const vol = makeTestVolume("vol-a");
		const snap = buildCbctGeometrySnapshot(vol, "1.2.840.999");
		assert.ok(snap !== null);
		assert.deepEqual(snap.centerWorldMm, [-18, -8, 4]);
		assert.equal(verifyCbctVolumeGeometryMatch(snap.fingerprint, vol, "1.2.840.999").compatible, true);
		assert.equal(verifyCbctVolumeGeometryMatch(snap.fingerprint, vol, "1.2.840.1000").compatible, false);

		const stl = runBoneStlExport(vol, "test_study");
		assert.equal(stl.ok, true);
		const journal = getCbct3DDiagnosticJournalSnapshot();
		assert.ok(journal.some((entry) => entry.message.startsWith("stl_export ok")));

		const ring = createDiagnosticJournalRing(10);
		for (let i = 0; i < 14; i++) ring.push("action", `evt-${i}`);
		assert.equal(ring.snapshot().length, 10);
		assert.equal(ring.snapshot()[0]?.message, "evt-4");

		const sorted = Array.from({ length: 100 }, (_, i) => -500 + i * 25);
		const wl = computePercentileWindowLevel(sorted);
		assert.ok(wl !== null && wl.windowWidth > 0);
		assert.equal(computePercentileWindowLevel([10, 20]), null);
	});
});

describe("computeToothMovementDelta in cbctVolumeCompare", () => {
	it("computes translation, 90-degree tilt, zero shift, and Russian summary", () => {
		const tilted = computeToothMovementDelta(
			{ toothFdi: 11, crownCenterMm: [0, 0, 10], apexMm: [0, 0, 0], longAxisUnit: [0, 0, 1] },
			{ toothFdi: 11, crownCenterMm: [3, 4, 10], apexMm: [0, 0, 0], longAxisUnit: [0, 1, 0] },
		);
		assert.equal(tilted.toothFdi, 11);
		assert.equal(tilted.crownShiftMm, 5);
		assert.equal(tilted.apexShiftMm, 0);
		assert.deepEqual(tilted.crownDeltaMm, [3, 4, 0]);
		assert.equal(tilted.tipTorqueAngleDeg, 90);
		const tiltedText = formatToothMovementDeltaRu(tilted);
		assert.ok(tiltedText.includes("Зуб 11"));
		assert.ok(tiltedText.includes("5,0 мм"));
		assert.ok(tiltedText.includes("90,0°"));

		const zero = computeToothMovementDelta(
			{ toothFdi: 21, crownCenterMm: [1, 2, 3], apexMm: [1, 2, 0], longAxisUnit: [0, 0, 1] },
			{ toothFdi: 21, crownCenterMm: [1, 2, 3], apexMm: [1, 2, 0], longAxisUnit: [0, 0, 1] },
		);
		assert.equal(zero.crownShiftMm, 0);
		assert.equal(zero.apexShiftMm, 0);
		assert.equal(zero.tipTorqueAngleDeg, 0);
		assert.ok(formatToothMovementDeltaRu(zero).includes("без заметного смещения"));
	});
});

describe("CbctCrossSectionSeriesToolbar SSR", () => {
	it("renders presets, calculated arc positions, and zero dev jargon or bureau codes", () => {
		const html = renderToStaticMarkup(
			React.createElement(CbctCrossSectionSeriesToolbar, {
				config: {
					...DEFAULT_PANO_CROSS_SECTION_CONFIG,
					crossStepMm: 2,
					crossCount: 5,
					crossThickMm: 1,
					crossWidthMm: 35,
					offsetMm: 0.5,
				},
				onChangeConfig: () => undefined,
				centerArcMm: 40,
				totalArcLengthMm: 80,
			}),
		);

		assert.ok(html.includes('data-testid="cbct-cross-section-series-toolbar"'));
		for (const step of PANO_CROSS_STEP_PRESETS_MM) {
			assert.ok(html.includes(`${step} мм`), `Expected step preset ${step} мм`);
		}
		assert.ok(html.includes("5 срезов"));
		assert.ok(html.includes("Толщина 1 мм"));
		assert.ok(html.includes("Ширина 35 мм"));
		assert.ok(html.includes("+0,5 мм"));
		assert.ok(html.includes("36") && html.includes("40") && html.includes("44"));
		assert.equal(PANO_CROSS_COUNT_PRESETS.length, 4);

		const forbidden = [/043\/у/i, /804н/i, /54-ФЗ/i, /\bAPI\b/, /\bUUID\b/i, /\bMPR\b/, /1 клик/i, /crossStep/i, /crossCount/i, /Выберите значение/i];
		for (const rx of forbidden) {
			assert.equal(rx.test(html), false, `Forbidden token ${rx} found in toolbar markup`);
		}

		const defaultHtml = renderToStaticMarkup(
			React.createElement(CbctCrossSectionSeriesToolbar, {
				config: DEFAULT_PANO_CROSS_SECTION_CONFIG,
				onChangeConfig: () => undefined,
				centerArcMm: 40,
				totalArcLengthMm: 80,
			}),
		);
		assert.equal(defaultHtml.includes("Выберите значение"), false);
		assert.ok(defaultHtml.includes(`Ширина ${DEFAULT_PANO_CROSS_SECTION_CONFIG.crossWidthMm} мм`));
		assert.equal(
			renderToStaticMarkup(
				React.createElement(CbctCrossSectionSeriesToolbar, {
					config: { ...DEFAULT_PANO_CROSS_SECTION_CONFIG, crossWidthMm: 40 },
					onChangeConfig: () => undefined,
					centerArcMm: 40,
					totalArcLengthMm: 80,
				}),
			).includes("Ширина 40 мм"),
			true,
		);
	});
});
