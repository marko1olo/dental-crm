import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import { parseNifti1Volume } from "../cbctNiftiIo";
import { SCAN_MESH_DAMAGED_MESSAGE_RU } from "../cbctScanMeshLoader";
import { segmentToothAndAxis } from "../cbctToothAxisSegmentation";
import { MANDIBLE_MASK_FORMAT, decodeBinaryMaskFromBase64 } from "../cbctMandibleMaskCodec";
import {
	formatBytesRu,
	getEffectiveCrosshairMm,
	publishCbctCrosshairSnapshot,
	runAutoContrastPreset,
	runBoneStlExport,
	runCompareVolumeBuffer,
	runCompareVolumesCheck,
	runHeadMidlineCheck,
	runMandibleDraftIsolation,
	runNiftiVolumeExport,
	runScanMeshImport,
	runTmjCondyleCheck,
	runToothAxisCheck,
	resolveStudyDentineHu,
} from "../cbctTools3DActions";
import { resolveAdaptiveMetalThresholdHu } from "../cbctToothAxisSegmentation";
import { CbctTools3DMenu } from "../CbctTools3DMenu";
import { ExportContextCard } from "../../../imaging/exportModal/ExportContextCard";

function makeVolume(
	id: string,
	width: number,
	height: number,
	depth: number,
	spacingMm: { x: number; y: number; z: number },
	originMm: { x: number; y: number; z: number },
	fillFn: (wx: number, wy: number, wz: number, x: number, y: number, z: number) => number,
	isCalibrated = true,
): CbctVoxelVolume {
	const data = new Int16Array(width * height * depth);
	let minHU = 32767;
	let maxHU = -32768;
	for (let z = 0; z < depth; z++) {
		const wz = originMm.z + z * spacingMm.z;
		for (let y = 0; y < height; y++) {
			const wy = originMm.y + y * spacingMm.y;
			for (let x = 0; x < width; x++) {
				const wx = originMm.x + x * spacingMm.x;
				const v = Math.round(fillFn(wx, wy, wz, x, y, z));
				data[z * width * height + y * width + x] = v;
				if (v < minHU) minHU = v;
				if (v > maxHU) maxHU = v;
			}
		}
	}
	return {
		id,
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
		isCalibrated,
		isDisposed: false,
	};
}

function makeAsciiStlTriangleBuffer(): ArrayBuffer {
	const stl = [
		"solid jaw_scan",
		"  facet normal 0 0 1",
		"    outer loop",
		"      vertex -2 -2 0",
		"      vertex 2 -2 0",
		"      vertex 0 3 0",
		"    endloop",
		"  endfacet",
		"  facet normal 0 0 1",
		"    outer loop",
		"      vertex 2 -2 0",
		"      vertex 4 1 1",
		"      vertex 0 3 0",
		"    endloop",
		"  endfacet",
		"endsolid jaw_scan",
	].join("\n");
	return new TextEncoder().encode(stl).buffer;
}

describe("CbctTools3DMenu SSR and anti-jargon guarantees", () => {
	const forbiddenJargon = [
		/\bNIfTI\b/i,
		/\bICP\b/i,
		/Surface Nets/i,
		/\bWatershed\b/i,
		/\bFOV\b/i,
		/\bHU\b/,
		/\bPCA\b/,
		/\bUUID\b/i,
		/\bAJS\b/,
		/\bSJS\b/,
		/\bPJS\b/,
		/1 клик/i,
	];

	it("renders a single compact trigger button when closed without disabled attribute", () => {
		const html = renderToStaticMarkup(
			React.createElement(CbctTools3DMenu, { volume: null, studyId: "study-1" }),
		);
		assert.ok(html.includes("Инструменты 3D"), "Expected trigger label");
		assert.ok(html.includes('data-testid="cbct-tools-3d-trigger-btn"'));
		assert.equal(html.includes('data-testid="cbct-tools-3d-popover"'), false, "Menu must start closed");
		assert.equal(/\bdisabled(?:=""|="disabled")?(?=[\s>])/.test(html), false, "Trigger must never be disabled");
		for (const rx of forbiddenJargon) {
			assert.equal(rx.test(html), false, `Forbidden jargon ${rx} found in closed markup`);
		}
	});

	it("renders all clinical actions when open with no disabled controls and zero dev jargon", () => {
		const html = renderToStaticMarkup(
			React.createElement(CbctTools3DMenu, {
				volume: null,
				studyId: "study-1",
				initialOpen: true,
			}),
		);
		const expectedLabels = [
			"Скачать 3D-модель для печати",
			"Экспорт 3D-объёма",
			"Открыть скан челюсти (STL / PLY)",
			"Как в аппарате",
			"Проверить положение головы",
			"Ось зуба в точке курсора",
			"Сустав ВНЧС в точке курсора",
			"Выделить нижнюю челюсть",
			"Сравнить два КТ (до и после)",
		];
		for (const label of expectedLabels) {
			assert.ok(html.includes(label), `Missing menu action: ${label}`);
		}
		assert.ok(html.includes('data-testid="cbct-tools-3d-no-volume-hint"'), "Should explain missing CT honestly");
		assert.equal(/\bdisabled(?:=""|="disabled")?(?=[\s>])/.test(html), false, "No menu button may be disabled");
		for (const rx of forbiddenJargon) {
			assert.equal(rx.test(html), false, `Forbidden jargon ${rx} found in open markup`);
		}
	});
});

describe("cbctTools3DActions real engine wiring", () => {
	it("publishes crosshair snapshots, prioritizes prop -> cursor -> center, and cleans up", () => {
		const vol = makeVolume(
			"bridge-vol",
			10,
			10,
			10,
			{ x: 1, y: 1, z: 1 },
			{ x: -5, y: -5, z: -5 },
			() => -900,
		);
		publishCbctCrosshairSnapshot("bridge-vol", null);
		const fromCenter = getEffectiveCrosshairMm(vol, null, "bridge-vol");
		assert.equal(fromCenter.source, "center");
		assert.deepEqual(fromCenter.point, { x: 0, y: 0, z: 0 });

		publishCbctCrosshairSnapshot("bridge-vol", { x: 1.5, y: -2, z: 3 });
		const fromCursor = getEffectiveCrosshairMm(vol, null, "bridge-vol");
		assert.equal(fromCursor.source, "cursor");
		assert.deepEqual(fromCursor.point, { x: 1.5, y: -2, z: 3 });

		const fromProp = getEffectiveCrosshairMm(vol, { x: 4, y: 4, z: 4 }, "bridge-vol");
		assert.equal(fromProp.source, "prop");
		assert.deepEqual(fromProp.point, { x: 4, y: 4, z: 4 });

		publishCbctCrosshairSnapshot("bridge-vol", null);
		assert.equal(getEffectiveCrosshairMm(vol, null, "bridge-vol").source, "center");
	});

	it("exports valid Binary STL for bone sphere and handles empty/null volume honestly", () => {
		const missing = runBoneStlExport(null);
		assert.equal(missing.ok, false);
		if (!missing.ok) assert.equal(missing.code, "INVALID_VOLUME");

		const emptyAir = makeVolume(
			"air-only",
			16,
			16,
			8,
			{ x: 1, y: 1, z: 1 },
			{ x: -8, y: -8, z: -4 },
			() => -1000,
		);
		const emptyRes = runBoneStlExport(emptyAir, "Иван Петров");
		assert.equal(emptyRes.ok, false);
		if (!emptyRes.ok) assert.equal(emptyRes.code, "NO_SURFACE_VOXELS");

		const sphere = makeVolume(
			"bone-sphere",
			28,
			28,
			14,
			{ x: 0.6, y: 0.6, z: 1.0 },
			{ x: -8.4, y: -8.4, z: -7 },
			(wx, wy, wz) => {
				const d = Math.hypot(wx, wy, wz);
				return Math.max(-1000, Math.min(1800, 400 + (4.5 - d) * 350));
			},
		);
		const stlRes = runBoneStlExport(sphere, "Study 42");
		assert.equal(stlRes.ok, true);
		if (!stlRes.ok) return;
		assert.ok(stlRes.triangleCount > 50);
		assert.equal(stlRes.byteLength, 84 + 50 * stlRes.triangleCount);
		assert.equal(stlRes.buffer.byteLength, stlRes.byteLength);
		assert.equal(/Иван|Петров/i.test(stlRes.headerAscii), false);
		assert.equal(stlRes.filename, "dente_3d_bone_study_42.stl");
		assert.ok(formatBytesRu(stlRes.byteLength).includes("КБ") || formatBytesRu(stlRes.byteLength).includes("МБ"));
	});

	it("exports PII-free NIfTI-1 buffer that round-trips via parseNifti1Volume", () => {
		const missing = runNiftiVolumeExport(null);
		assert.equal(missing.ok, false);

		const vol = makeVolume(
			"nii-vol",
			8,
			6,
			4,
			{ x: 0.5, y: 0.5, z: 1.0 },
			{ x: -2, y: -1.5, z: -2 },
			(_, __, ___, x, y, z) => (x + y + z) * 100 - 500,
		);
		const res = runNiftiVolumeExport(vol, "Anon Case");
		assert.equal(res.ok, true);
		if (!res.ok) return;
		assert.ok(res.byteLength >= 352 + 8 * 6 * 4 * 2);
		assert.equal(res.filename, "dente_volume_anon_case.nii");
		const parsed = parseNifti1Volume(res.buffer);
		assert.deepEqual(parsed.dimensions, { width: 8, height: 6, depth: 4 });
	});

	it("checks head midline levelness, small-bone refusal, and null volume", () => {
		assert.equal(runHeadMidlineCheck(null).ok, false);

		const tiny = makeVolume(
			"tiny-bone",
			12,
			12,
			8,
			{ x: 0.5, y: 0.5, z: 0.5 },
			{ x: -3, y: -3, z: -2 },
			() => -900,
		);
		const tinyRes = runHeadMidlineCheck(tiny);
		assert.equal(tinyRes.ok, false);
		if (!tinyRes.ok) {
			assert.equal(tinyRes.code, "INSUFFICIENT_BONE_FOR_MIDLINE");
			assert.equal(tinyRes.messageRu, "Мало кости на КТ, чтобы найти среднюю линию.");
		}

		// Symmetric dental arch with 100 mm FOV -> level head
		const arch = makeVolume(
			"sym-arch",
			64,
			56,
			20,
			{ x: 1.6, y: 1.6, z: 2.0 },
			{ x: -51.2, y: -44.8, z: -20 },
			(wx, wy, wz) => {
				const r = Math.hypot(wx, wy + 5);
				const inArch = r >= 22 && r <= 30 && wy <= 10 && Math.abs(wz) <= 10;
				return inArch ? 950 : -900;
			},
		);
		const okRes = runHeadMidlineCheck(arch);
		assert.equal(okRes.ok, true);
		if (!okRes.ok) return;
		assert.equal(okRes.isLevel, true);
		assert.equal(okRes.titleRu, "Положение головы ровное");
	});

	it("computes tooth axis, warns on nearby metal, handles air seed and AbortSignal", () => {
		assert.equal(runToothAxisCheck(null).ok, false);

		const toothVol = makeVolume(
			"tooth-vol",
			30,
			30,
			40,
			{ x: 0.5, y: 0.5, z: 0.5 },
			{ x: -7.5, y: -7.5, z: -10 },
			(wx, wy, wz) => {
				const dxy = Math.hypot(wx, wy);
				if (dxy <= 2.2 && wz >= -6 && wz <= 6) {
					return wz >= 4.5 ? 3600 : 1400; // small metal restoration cap near crown
				}
				return -900;
			},
		);

		const airSeed = runToothAxisCheck(toothVol, { x: -6, y: -6, z: 0 });
		assert.equal(airSeed.ok, false);
		if (!airSeed.ok) assert.equal(airSeed.code, "SEED_BELOW_TOOTH_HU");

		const controller = new AbortController();
		controller.abort();
		const aborted = runToothAxisCheck(toothVol, { x: 0, y: 0, z: 0 }, { signal: controller.signal });
		assert.equal(aborted.ok, false);
		if (!aborted.ok) assert.equal(aborted.code, "ABORTED");

		const res = runToothAxisCheck(toothVol, { x: 0, y: 0, z: 0 });
		assert.equal(res.ok, true);
		if (!res.ok) return;
		assert.ok(res.lengthMm >= 8 && res.lengthMm <= 14, `Unexpected tooth length: ${res.lengthMm}`);
		assert.ok(res.tiltFromVerticalDeg < 15, `Unexpected tilt: ${res.tiltFromVerticalDeg}`);
		assert.equal(res.hasMetalArtifact, true);
		assert.ok(res.detailRu.includes("металл"));
		assert.ok(res.detailRu.includes("блики"));
		assert.equal(res.detailRu.includes("NaN"), false);

		const metalSeed = runToothAxisCheck(toothVol, { x: 0, y: 0, z: 5.5 });
		assert.equal(metalSeed.ok, false);
		if (!metalSeed.ok) {
			assert.equal(metalSeed.code, "SEED_IN_METAL");
			assert.ok(metalSeed.messageRu.length > 0);
		}

		const disposedVol: CbctVoxelVolume = { ...toothVol, isDisposed: true };
		const disposedRes = runToothAxisCheck(disposedVol, { x: 0, y: 0, z: 0 });
		assert.equal(disposedRes.ok, false);
		if (!disposedRes.ok) {
			assert.equal(disposedRes.code, "INVALID_VOLUME");
			assert.ok(disposedRes.messageRu.length > 0);
		}

		const speckVol = makeVolume(
			"tooth-speck",
			12,
			12,
			12,
			{ x: 0.5, y: 0.5, z: 0.5 },
			{ x: -3, y: -3, z: -3 },
			(_, __, ___, x, y, z) => (x === 6 && y === 6 && (z === 6 || z === 7) ? 1400 : -900),
		);
		const speckRes = runToothAxisCheck(speckVol, { x: 0, y: 0, z: 0 });
		assert.equal(speckRes.ok, false);
		if (!speckRes.ok) {
			assert.equal(speckRes.code, "TOO_FEW_VOXELS");
			assert.ok(speckRes.messageRu.length > 0);
		}

		// Quality QA wiring: 12mm cylinder checked against upper canine #13 (expected 26.4mm) flags too_short
		const fdiChecked = runToothAxisCheck(toothVol, { x: 0, y: 0, z: 0 }, { toothFdi: 13 });
		assert.equal(fdiChecked.ok, true);
		if (fdiChecked.ok) {
			assert.ok(fdiChecked.qualityWarningRu?.includes("короче"));
			assert.ok(fdiChecked.detailRu.includes(fdiChecked.qualityWarningRu ?? ""));
			assert.equal(/диагноз|перелом|кариес|периодонтит|аденти/i.test(fdiChecked.qualityWarningRu ?? ""), false);
		}
	});

	it("wires adaptive dentineHu (2.2x), structure classification (implant/pontic/natural), and unusual_tilt (62 deg) with zero noise for normal teeth", () => {
		const spacing = { x: 0.4, y: 0.4, z: 0.5 };
		const origin = { x: -10, y: -10, z: -12 };
		const diagPattern = /диагноз|перелом|кариес|периодонтит|пульпит|киста|гранул[её]м|резорбци|аденти|ретенц|дистопи/i;

		// 1. Adaptive 2.2 × dentineHu: 2200 HU crown is excluded when dentineHu=900 (threshold 1980 HU),
		// yet stays inside tooth contour when dentineHu=1500 (threshold 3300 HU).
		const adaptiveVol = makeVolume("adaptive-vol", 50, 40, 48, spacing, { x: -10, y: -8, z: -12 }, (wx, wy, wz) => {
			if (Math.abs(wz) <= 8.0 && Math.hypot(wx, wy) <= 2.2) return 1400;
			if (wx >= 2.0 && wx <= 7.0 && Math.abs(wy) <= 2.4 && wz >= 2.0 && wz <= 8.0) return 2200;
			return -200;
		});
		const lowThreshold = runToothAxisCheck(adaptiveVol, { x: 0, y: 0, z: 0 }, { dentineHu: 900 });
		const highThreshold = runToothAxisCheck(adaptiveVol, { x: 0, y: 0, z: 0 }, { dentineHu: 1500 });
		assert.equal(lowThreshold.ok, true);
		assert.equal(highThreshold.ok, true);
		if (lowThreshold.ok && highThreshold.ok) {
			assert.equal(lowThreshold.hasMetalArtifact, true);
			assert.equal(highThreshold.hasMetalArtifact, false);
		}

		// 2. Implant cylinder in bone -> calm review hint without MINE-10 diagnoses
		const implantVol = makeVolume("implant-vol", 50, 50, 48, spacing, origin, (wx, wy, wz) => {
			if (Math.hypot(wx, wy) <= 2.0 && wz >= -6.0 && wz <= 4.0) return 4000;
			if (wz <= 4.0 && Math.abs(wx) <= 8.0 && Math.abs(wy) <= 8.0) return 500;
			return -950;
		});
		const implantCheck = runToothAxisCheck(implantVol, { x: 0, y: 0, z: -1.0 });
		assert.equal(implantCheck.ok, false);
		if (!implantCheck.ok) {
			assert.equal(implantCheck.code, "SEED_IN_METAL");
			assert.ok(implantCheck.messageRu.includes("имплантат"), `Expected implant hint, got: ${implantCheck.messageRu}`);
			assert.equal(diagPattern.test(implantCheck.messageRu), false);
		}

		// Empty air seed on implant volume stays safe
		const airSeed = runToothAxisCheck(implantVol, { x: -8, y: -8, z: 8 });
		assert.equal(airSeed.ok, false);
		if (!airSeed.ok) assert.equal(airSeed.code, "SEED_BELOW_TOOTH_HU");

		// 3. Suspended pontic crown over air -> structureKind="pontic" and calm hint
		// (3-value synthetic phantom [-950, 500, 1800] lacks soft tissue and is affinely equivalent
		// to toothVol [-900, 1400, 3600], so pass explicit calibrated dentineHu=1400.)
		const ponticVol = makeVolume("pontic-vol", 50, 50, 48, spacing, origin, (wx, wy, wz) => {
			if (Math.hypot(wx, wy) <= 3.6 && wz >= 2.0 && wz <= 9.0) return 1800;
			if (wz <= -2.0) return 500;
			return -950;
		});
		const ponticCheck = runToothAxisCheck(ponticVol, { x: 0, y: 0, z: 5.5 }, { dentineHu: 1400 });
		assert.equal(ponticCheck.ok, true);
		if (ponticCheck.ok) {
			assert.equal(ponticCheck.structureKind, "pontic");
			assert.ok(ponticCheck.structureHintRu?.includes("Коронка без корня"));
			assert.ok(ponticCheck.detailRu.includes(ponticCheck.structureHintRu ?? ""));
			assert.equal(diagPattern.test(ponticCheck.structureHintRu ?? ""), false);
		}

		// 4. Normal natural tooth rooted in bone -> zero noise (no structureHintRu, no qualityWarningRu, no metal)
		// (4-value synthetic phantom without soft tissue collapses soft-tissue peak onto bone=450,
		// so pass calibrated dentineHu=1400 as in real calibrated CT studies.)
		const naturalVol = makeVolume("natural-vol", 50, 50, 56, spacing, { x: -10, y: -10, z: -14 }, (wx, wy, wz) => {
			const r = Math.hypot(wx, wy);
			if (r <= 2.6 && wz >= -11.0 && wz <= 9.0) return wz >= 1.0 ? 2100 : 1400;
			if (wz <= 0.0 && r > 3.0) return 450;
			if (wz <= 0.0 && r > 2.6) return 40;
			return -950;
		});
		const naturalCheck = runToothAxisCheck(naturalVol, { x: 0, y: 0, z: 0 }, { dentineHu: 1400 });
		assert.equal(naturalCheck.ok, true);
		if (naturalCheck.ok) {
			assert.equal(naturalCheck.structureKind, "natural");
			assert.equal(naturalCheck.structureHintRu, undefined);
			assert.equal(naturalCheck.qualityWarningRu, undefined);
			assert.equal(naturalCheck.hasUnusualTilt, undefined);
			assert.equal(naturalCheck.hasMetalArtifact, false);
		}

		// 5. Tilted tooth (62°) triggers unusual_tilt hint without MINE-10 diagnosis
		const rad62 = (62 * Math.PI) / 180;
		const sin62 = Math.sin(rad62);
		const cos62 = Math.cos(rad62);
		const tiltedVol = makeVolume("tilted-vol", 56, 40, 48, { x: 0.4, y: 0.4, z: 0.5 }, { x: -11.2, y: -8, z: -12 }, (wx, wy, wz) => {
			const along = wx * sin62 + wz * cos62;
			const perp = wx * cos62 - wz * sin62;
			if (Math.abs(along) <= 8.0 && Math.hypot(perp, wy) <= 2.2) return 1450;
			return -950;
		});
		const tiltedCheck = runToothAxisCheck(tiltedVol, { x: 0, y: 0, z: 0 }, { archNormal: { x: 0, y: 0, z: 1 } });
		assert.equal(tiltedCheck.ok, true);
		if (tiltedCheck.ok) {
			assert.equal(tiltedCheck.hasUnusualTilt, true);
			assert.ok(tiltedCheck.qualityWarningRu?.includes("Зуб лежит необычно"));
			assert.ok(tiltedCheck.detailRu.includes("Зуб лежит необычно"));
			assert.equal(diagPattern.test(tiltedCheck.qualityWarningRu ?? ""), false);
		}

		// 6. Uncalibrated Carestream/Vatech [0..4095] volume resolves adaptive 2.2×dentineHu automatically
		const rawVatechVol = makeVolume(
			"raw-vatech",
			30,
			30,
			40,
			{ x: 0.5, y: 0.5, z: 0.5 },
			{ x: -7.5, y: -7.5, z: -10 },
			(wx, wy, wz) => {
				if (Math.hypot(wx, wy) <= 2.2 && wz >= -6 && wz <= 6) {
					return wz >= 4.5 ? 4000 : 2200;
				}
				return wz < 0 ? 1000 : 100;
			},
			false,
		);
		const rawVatechCheck = runToothAxisCheck(rawVatechVol, { x: 0, y: 0, z: 0 });
		assert.equal(rawVatechCheck.ok, true);
		if (rawVatechCheck.ok) {
			assert.equal(rawVatechCheck.hasMetalArtifact, true);
			assert.ok(rawVatechCheck.detailRu.includes("металл"));
		}
	});

	it("enables metal-glare protection in runToothAxisCheck so nearby crown streaks do not skew axis", () => {
		const spacing = 0.3;
		const bridgeVol = makeVolume(
			"tooth-crown-glare-bridge",
			80,
			60,
			70,
			{ x: spacing, y: spacing, z: spacing },
			{ x: 0, y: 0, z: 0 },
			(wx, wy, wz) => {
				if (Math.hypot(wx - 16, wy - 9) <= 3.0 && wz >= 13 && wz <= 18) return 3800; // adjacent metal crown
				if (Math.hypot(wx - 8, wy - 9) <= 2.5 && wz >= 3 && wz <= 17) return 1500; // target Tooth A (14 mm tall)
				if (Math.hypot(wx - 16, wy - 9) <= 2.5 && wz >= 3 && wz <= 17) return 1500; // adjacent Tooth B
				if (wx >= 10 && wx <= 14 && Math.abs(wy - 9) <= 0.9 && wz >= 12.5 && wz <= 14.5) return 750; // glare streak bridge
				return -800;
			},
		);

		const seedA = { x: 8, y: 9, z: 10 };
		const legacy = segmentToothAndAxis(bridgeVol, seedA, { excludeMetalGlare: false });
		assert.equal(legacy.ok, true);
		if (!legacy.ok) return;
		assert.ok(
			legacy.tiltFromVerticalDeg > 30,
			`Expected legacy BFS without glare exclusion to skew across bridge, got ${legacy.tiltFromVerticalDeg}`,
		);
		assert.ok(
			legacy.lengthMm > 16,
			`Expected legacy BFS without glare exclusion to inflate length, got ${legacy.lengthMm}`,
		);

		const t0 = performance.now();
		const guarded = runToothAxisCheck(bridgeVol, seedA);
		const elapsedMs = performance.now() - t0;
		assert.equal(guarded.ok, true);
		if (!guarded.ok) return;
		assert.equal(guarded.hasMetalArtifact, true);
		assert.ok(guarded.lengthMm >= 13 && guarded.lengthMm <= 15, `Expected isolated ~14 mm tooth, got ${guarded.lengthMm}`);
		assert.ok(guarded.tiltFromVerticalDeg < 5, `Expected vertical axis < 5 deg, got ${guarded.tiltFromVerticalDeg}`);
		assert.ok(guarded.detailRu.includes("блики"));
		assert.equal(guarded.detailRu.includes("NaN"), false);
		assert.ok(Number.isFinite(elapsedMs) && elapsedMs < 2000, `Unexpectedly slow tooth axis check: ${elapsedMs}ms`);
	});

	it("checks degenerate volumes & affine invariance (+1024 / x2.5) on resolveStudyDentineHu", () => {
		const makeRaw = (w: number, h: number, d: number, data: Int16Array | Float32Array): CbctVoxelVolume => ({
			id: "deg",
			dimensions: { width: w, height: h, depth: d },
			spacingMm: { x: 0.5, y: 0.5, z: 0.5 },
			originMm: { x: 0, y: 0, z: 0 },
			physicalSizeMm: { x: w * 0.5, y: h * 0.5, z: d * 0.5 },
			data: data as Int16Array,
			minHU: 0,
			maxHU: 0,
			isDisposed: false,
		});

		// Empty, 1-voxel, flat slice, NaN, Inf -> strictly undefined adaptiveLevels (0 NaN, 0 /0)
		for (const degVol of [
			makeRaw(0, 0, 0, new Int16Array(0)),
			makeRaw(1, 1, 1, new Int16Array([500])),
			makeRaw(4, 4, 4, new Int16Array(64).fill(-1000)),
			makeRaw(4, 4, 4, new Int16Array(64).fill(0)),
			makeRaw(4, 4, 4, new Float32Array(64).fill(Number.NaN)),
			makeRaw(4, 4, 4, new Float32Array(64).fill(Number.POSITIVE_INFINITY)),
		]) {
			const out = resolveStudyDentineHu(degVol);
			assert.equal(out.adaptiveLevels, undefined);
			if (out.dentineHu !== undefined) assert.ok(Number.isFinite(out.dentineHu));
			if (out.boneThresholdHu !== undefined) assert.ok(Number.isFinite(out.boneThresholdHu));
		}

		// Affine invariance: T(v) = s * v + b on synthetic tooth + metal volume
		const buildVol = (scale: number, shift: number) =>
			makeVolume("aff", 30, 30, 40, { x: 0.5, y: 0.5, z: 0.5 }, { x: -7.5, y: -7.5, z: -10 }, (wx, wy, wz) => {
				const base = Math.hypot(wx, wy) <= 2.2 && Math.abs(wz) <= 6 ? (wz >= 4.5 ? 3600 : 1400) : -900;
				return base * scale + shift;
			});

		const baseRes = resolveStudyDentineHu(buildVol(1, 0));
		assert.ok(baseRes.adaptiveLevels, "Expected adaptiveLevels for base volume");
		const baseThr = resolveAdaptiveMetalThresholdHu(undefined, undefined, baseRes.adaptiveLevels);
		assert.ok(baseThr > 1400 && baseThr < 3600, `Expected base threshold in (1400, 3600), got ${baseThr}`);

		for (const [s, b] of [[1, 1024], [2.5, 0]] as const) {
			const r = resolveStudyDentineHu(buildVol(s, b));
			assert.ok(r.adaptiveLevels, `Expected adaptiveLevels for ${s}x+${b}`);
			const thr = resolveAdaptiveMetalThresholdHu(undefined, undefined, r.adaptiveLevels);
			const expected = baseThr * s + b;
			assert.ok(
				Math.abs(thr - expected) <= 5,
				`Expected affine threshold ~${expected.toFixed(1)} for ${s}x+${b}, got ${thr.toFixed(1)}`,
			);
		}
	});

	it("returns honest TMJ_OUT_OF_FOV refusal on small FOV and handles null volume", () => {
		assert.equal(runTmjCondyleCheck(null).ok, false);

		const smallFov = makeVolume(
			"small-tmj",
			16,
			16,
			16,
			{ x: 2.5, y: 2.5, z: 2.5 },
			{ x: -20, y: -20, z: -20 },
			() => 800,
		);
		const res = runTmjCondyleCheck(smallFov, { x: 0, y: 0, z: 0 });
		assert.equal(res.ok, false);
		if (!res.ok) {
			assert.equal(res.code, "TMJ_OUT_OF_FOV");
			assert.ok(res.messageRu.includes("90×55 мм"));
		}
	});

	it("isolates lower mandible draft mask, encodes compact payload, and handles invalid/air/abort/oversize", () => {
		const missing = runMandibleDraftIsolation(null);
		assert.equal(missing.ok, false);
		if (!missing.ok) assert.equal(missing.code, "INVALID_VOLUME");

		const ac = new AbortController();
		ac.abort();
		const aborted = runMandibleDraftIsolation(null, { signal: ac.signal });
		assert.equal(aborted.ok, false);
		if (!aborted.ok) assert.equal(aborted.code, "ABORTED");

		const airVol = makeVolume(
			"mandible-air",
			24,
			24,
			16,
			{ x: 0.5, y: 0.5, z: 0.5 },
			{ x: 0, y: 0, z: 0 },
			() => -900,
		);
		const airRes = runMandibleDraftIsolation(airVol);
		assert.equal(airRes.ok, false);
		if (!airRes.ok) assert.equal(airRes.code, "MANDIBLE_TOO_SMALL");

		const jawVol = makeVolume(
			"mandible-dual-jaw",
			32,
			28,
			26,
			{ x: 0.5, y: 0.5, z: 0.5 },
			{ x: 0, y: 0, z: 0 },
			(_, __, ___, x, y, z) => {
				// Lower mandible block (z in [4..9])
				if (x >= 8 && x <= 23 && y >= 7 && y <= 20 && z >= 4 && z <= 9) {
					if (x >= 14 && x <= 15 && y >= 13 && y <= 14 && z >= 8 && z <= 9) return 3600; // metal crown
					return 920;
				}
				// Upper maxilla block (z in [14..20]) with occlusal gap in [10..13]
				if (x >= 8 && x <= 23 && y >= 7 && y <= 20 && z >= 14 && z <= 20) return 960;
				// Surrounding soft tissue envelope (realistic CT cheek/gum peak ~40 HU)
				if (x >= 4 && x <= 27 && y >= 4 && y <= 23 && z >= 2 && z <= 23) return 40;
				return -950;
			},
		);

		const oversize = runMandibleDraftIsolation(jawVol, { maxVoxels: 1000, allowDownsample: false });
		assert.equal(oversize.ok, false);
		if (!oversize.ok) assert.equal(oversize.code, "VOLUME_TOO_LARGE");

		const res = runMandibleDraftIsolation(jawVol);
		assert.equal(res.ok, true, res.ok ? "" : res.messageRu);
		if (!res.ok) return;
		assert.equal(res.format, MANDIBLE_MASK_FORMAT);
		assert.equal(res.strideUsed, 1);
		assert.equal(res.componentCount, 2);
		assert.ok(res.voxelCount >= 900 && res.voxelCount <= 1400, `Unexpected mandible voxelCount: ${res.voxelCount}`);
		assert.ok(Number.isFinite(res.volumeCm3) && res.volumeCm3 > 0);
		assert.equal(res.packedBytes, Math.ceil((32 * 28 * 26) / 8));
		const decoded = decodeBinaryMaskFromBase64(res.encodedPayload);
		assert.equal(decoded.length, 32 * 28 * 26);
		let active = 0;
		for (let i = 0; i < decoded.length; i++) {
			if (decoded[i] === 1) active++;
		}
		assert.equal(active, res.voxelCount);
		assert.equal(res.detailRu.includes("Base64"), false);
		assert.equal(res.detailRu.includes("oraxis"), false);
		assert.equal(res.detailRu.includes("оси Z"), false);
		assert.equal(res.detailRu.includes("NaN"), false);
		assert.ok(res.detailRu.includes("выбрана нижняя"));
	});

	it("imports valid STL scan, aligns against CT when present, and rejects corrupt buffers", () => {
		const damaged = runScanMeshImport(new Uint8Array([1, 2, 3, 4]).buffer, null);
		assert.equal(damaged.ok, false);
		if (!damaged.ok) {
			assert.equal(damaged.messageRu, SCAN_MESH_DAMAGED_MESSAGE_RU);
		}

		const stlBuf = makeAsciiStlTriangleBuffer();
		const withoutCt = runScanMeshImport(stlBuf, null);
		assert.equal(withoutCt.ok, true);
		if (!withoutCt.ok) return;
		assert.equal(withoutCt.triangleCount, 2);
		assert.equal(withoutCt.alignedWithCt, false);
		assert.equal(withoutCt.formatLabelRu, "STL");

		const ct = makeVolume(
			"scan-align-ct",
			24,
			24,
			16,
			{ x: 0.6, y: 0.6, z: 0.6 },
			{ x: -7.2, y: -7.2, z: -4.8 },
			(wx, wy, wz) => (Math.hypot(wx, wy, wz) <= 4 ? 950 : -900),
		);
		const withCt = runScanMeshImport(stlBuf, ct);
		assert.equal(withCt.ok, true);
		if (!withCt.ok) return;
		assert.equal(withCt.triangleCount, 2);
		assert.equal(withCt.formatLabelRu, "STL");
	});

	it("computes auto contrast W/L for calibrated and raw volumes", () => {
		assert.equal(runAutoContrastPreset(null).ok, false);

		const calibrated = makeVolume(
			"auto-wl-cal",
			16,
			16,
			8,
			{ x: 0.5, y: 0.5, z: 0.5 },
			{ x: 0, y: 0, z: 0 },
			(_, __, ___, x) => (x < 6 ? -980 : x < 11 ? 50 : x < 14 ? 850 : 1900),
			true,
		);
		const calRes = runAutoContrastPreset(calibrated);
		assert.equal(calRes.ok, true);
		if (!calRes.ok) return;
		assert.equal(calRes.isUncalibratedGreyscale, false);
		assert.ok(calRes.windowWidth >= 400 && calRes.windowWidth <= 6000);

		const raw = makeVolume(
			"auto-wl-raw",
			16,
			16,
			8,
			{ x: 0.5, y: 0.5, z: 0.5 },
			{ x: 0, y: 0, z: 0 },
			(_, __, ___, x) => (x < 6 ? 120 : x < 11 ? 1100 : x < 14 ? 2100 : 3200),
			false,
		);
		const rawRes = runAutoContrastPreset(raw);
		assert.equal(rawRes.ok, true);
		if (!rawRes.ok) return;
		assert.equal(rawRes.isUncalibratedGreyscale, true);
	});

	it("compares two CBCT volumes via ICP and overlap check and rejects invalid/compressed inputs", () => {
		const baseVol = makeVolume(
			"cmp-base",
			24,
			24,
			16,
			{ x: 0.6, y: 0.6, z: 0.6 },
			{ x: -7.2, y: -7.2, z: -4.8 },
			(wx, wy, wz) => (Math.hypot(wx, wy, wz) <= 4 ? 950 : -900),
		);
		assert.equal(runCompareVolumesCheck(null, baseVol).ok, false);
		assert.equal(runCompareVolumesCheck(baseVol, null).ok, false);

		const sameRes = runCompareVolumesCheck(baseVol, baseVol);
		assert.equal(sameRes.ok, true);
		if (sameRes.ok) {
			assert.equal(sameRes.inField, true);
			assert.ok(sameRes.rmseMm < 0.5, `Expected near-zero RMSE, got ${sameRes.rmseMm}`);
			assert.ok(sameRes.overlapPercent >= 90);
		}

		const gzipRes = runCompareVolumeBuffer(baseVol, new ArrayBuffer(16), "scan.nii.gz");
		assert.equal(gzipRes.ok, false);
		if (!gzipRes.ok) assert.equal(gzipRes.code, "COMPRESSED_UNSUPPORTED");

		const badFmt = runCompareVolumeBuffer(baseVol, new ArrayBuffer(16), "notes.txt");
		assert.equal(badFmt.ok, false);
		if (!badFmt.ok) assert.equal(badFmt.code, "UNSUPPORTED_FORMAT");

		const exported = runNiftiVolumeExport(baseVol, "cmp-second");
		assert.equal(exported.ok, true);
		if (!exported.ok) return;
		const roundTrip = runCompareVolumeBuffer(baseVol, exported.buffer, exported.filename);
		assert.equal(roundTrip.ok, true);
		if (roundTrip.ok) {
			assert.equal(roundTrip.inField, true);
			assert.ok(roundTrip.rmseMm < 0.5);
		}
	});
});

describe("ExportContextCard honest signature status", () => {
	const baseStudy = {
		id: "study-x",
		title: "Прицельный снимок",
		capturedAt: "2026-12-20T10:00:00.000Z",
	};

	it("never displays fake GOST R 34.10 label when unsigned", () => {
		const html = renderToStaticMarkup(
			React.createElement(ExportContextCard, {
				effectiveStudy: baseStudy,
				patientName: "Пациент_0001",
				cardNum: "ЗАЩИЩЕНО (152-ФЗ)",
				doctorName: "Иванов И.И.",
			}),
		);
		assert.equal(/ГОСТ\s*Р\s*34\.10/i.test(html), false, "Must never fake GOST signature label");
		assert.equal(/ЭЦП/.test(html), false, "Must not claim ЭЦП without verified signature");
		assert.ok(html.includes("SHA-256"), "Should show honest SHA-256 integrity status");
	});

	it("shows verified signature wording only when digitalSignatureHash is provided", () => {
		const html = renderToStaticMarkup(
			React.createElement(ExportContextCard, {
				effectiveStudy: baseStudy,
				patientName: "Пациент_0001",
				cardNum: "ЗАЩИЩЕНО (152-ФЗ)",
				doctorName: "Иванов И.И.",
				digitalSignatureHash: "PKCS7_REAL_SIGNATURE_DATA",
			}),
		);
		assert.equal(/ГОСТ\s*Р\s*34\.10/i.test(html), false, "Should not hardcode GOST algorithm");
		assert.ok(html.includes("Подписано электронной подписью"));
	});
});
