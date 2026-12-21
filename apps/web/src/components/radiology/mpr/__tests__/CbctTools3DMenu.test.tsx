import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import { parseNifti1Volume } from "../cbctNiftiIo";
import { SCAN_MESH_DAMAGED_MESSAGE_RU } from "../cbctScanMeshLoader";
import {
	formatBytesRu,
	getEffectiveCrosshairMm,
	publishCbctCrosshairSnapshot,
	runAutoContrastPreset,
	runBoneStlExport,
	runCompareVolumeBuffer,
	runCompareVolumesCheck,
	runHeadMidlineCheck,
	runNiftiVolumeExport,
	runScanMeshImport,
	runTmjCondyleCheck,
	runToothAxisCheck,
} from "../cbctTools3DActions";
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

	it("renders all 7 clinical actions when open with no disabled controls and zero dev jargon", () => {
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
		assert.ok(html.includes("подписано электронной подписью"));
	});
});
