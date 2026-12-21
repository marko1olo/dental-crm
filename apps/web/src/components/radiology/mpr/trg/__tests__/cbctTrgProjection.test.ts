import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CbctVoxelVolume } from "../../../cbctMprMath";
import { buildVolumeFromDicomBuffers } from "../../../realDicomVolumeLoader";
import { DEFAULT_OBLIQUE_ROTATION } from "../../../cbctObliqueMatrixMath";
import { CBCT_WORKSPACE_TABS } from "../../cbctStudioTypes";
import { CbctMprGridWorkspaceRenderer } from "../../viewportsGrid/CbctMprGridWorkspaceRenderer";
import type { CbctMprViewportsGridProps } from "../../viewportsGrid/CbctMprGridProps";
import { CbctMprGridMobileNav } from "../../viewportsGrid/CbctMprGridMobileNav";
import { CbctHotkeysStatusBar } from "../../../CbctHotkeysStatusBar";
import {
	alignTrgHeadMidline,
	applyTrgToneMapping,
	buildCbctTrgProjection,
	buildCbctTrgRawProjection,
	buildTrgScaleBar,
	computeTrgAutoDensity,
	evaluateTrgFov,
	releaseTrgScratchBuffers,
} from "../cbctTrgProjection";
import { buildTrgPrintReportHtml, printTrgReportA4 } from "../cbctTrgPrintReport";
import { CbctTrgFromCtWorkspace } from "../CbctTrgFromCtWorkspace";

function createEmptyVolume(
	width: number,
	height: number,
	depth: number,
	spacingMm = { x: 1, y: 1, z: 1 },
): CbctVoxelVolume {
	const originMm = {
		x: -((width - 1) * spacingMm.x) / 2,
		y: -((height - 1) * spacingMm.y) / 2,
		z: -((depth - 1) * spacingMm.z) / 2,
	};
	return {
		id: "trg-test-vol",
		dimensions: { width, height, depth },
		spacingMm,
		originMm,
		physicalSizeMm: {
			x: width * spacingMm.x,
			y: height * spacingMm.y,
			z: depth * spacingMm.z,
		},
		data: new Int16Array(width * height * depth).fill(-1000),
		minHU: -1000,
		maxHU: 1600,
		isCalibrated: true,
		isDisposed: false,
	};
}

function fillBoxHU(
	volume: CbctVoxelVolume,
	xRange: readonly [number, number],
	yRange: readonly [number, number],
	zRange: readonly [number, number],
	hu: number,
): void {
	const data = volume.data;
	if (!data) return;
	const { width, height, depth } = volume.dimensions;
	const { x: sx, y: sy, z: sz } = volume.spacingMm;
	const { x: ox, y: oy, z: oz } = volume.originMm;
	const sliceSize = width * height;
	for (let z = 0; z < depth; z++) {
		const wz = oz + z * sz;
		if (wz < zRange[0] || wz > zRange[1]) continue;
		for (let y = 0; y < height; y++) {
			const wy = oy + y * sy;
			if (wy < yRange[0] || wy > yRange[1]) continue;
			for (let x = 0; x < width; x++) {
				const wx = ox + x * sx;
				if (wx < xRange[0] || wx > xRange[1]) continue;
				data[z * sliceSize + y * width + x] = hu;
			}
		}
	}
}

function createSymmetricArchVolume(anatomicalAsymmetry = false): CbctVoxelVolume {
	const vol = createEmptyVolume(96, 96, 48, { x: 1, y: 1, z: 1 });
	const data = vol.data;
	if (!data) return vol;
	const { width, height, depth } = vol.dimensions;
	const { x: ox, y: oy, z: oz } = vol.originMm;
	const sliceSize = width * height;
	for (let z = 0; z < depth; z++) {
		const wz = oz + z;
		for (let y = 0; y < height; y++) {
			const wy = oy + y;
			for (let x = 0; x < width; x++) {
				const wx = ox + x;
				const vArch = -22 + (wx * wx) / 18;
				if (Math.abs(wx) <= 28 && wy >= -25 && wy <= 22 && Math.abs(wy - vArch) <= 3.5) {
					if (Math.abs(wz) <= 6) {
						data[z * sliceSize + y * width + x] = 1100;
					}
				}
			}
		}
	}
	// Genuine unilateral anatomical asymmetry (extra ramus/zygoma bone block on right posterior superior corner)
	if (anatomicalAsymmetry) {
		fillBoxHU(vol, [-36, -26], [10, 24], [0, 14], 1300);
	}
	return vol;
}

function computeCenterOfMass(rgba: Uint8ClampedArray, w: number, h: number): { cx: number; cy: number; sum: number } {
	let sum = 0;
	let sx = 0;
	let sy = 0;
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const v = rgba[(y * w + x) * 4] ?? 0;
			if (v > 10) {
				sum += v;
				sx += x * v;
				sy += y * v;
			}
		}
	}
	return sum > 0 ? { cx: sx / sum, cy: sy / sum, sum } : { cx: 0, cy: 0, sum: 0 };
}

function readManifestSlices(manifestPath: string): string[] | null {
	const raw: unknown = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
	if (typeof raw !== "object" || raw === null || !("slices" in raw)) return null;
	const slicesVal = raw.slices;
	if (!Array.isArray(slicesVal)) return null;
	const out: string[] = [];
	for (const entry of slicesVal) {
		if (typeof entry === "string") out.push(entry);
	}
	return out.length > 0 ? out : null;
}

describe("CBCT TRG from CT — real orthographic projections & midline alignment", () => {
	it("1. Asymmetric phantom produces distinct RIGHT vs LEFT lateral projections and bilateral AP projection", () => {
		const vol = createEmptyVolume(64, 64, 48, { x: 1, y: 1, z: 1 });
		// Right half (x < 0): dense anterior block (y in [-22..-8])
		fillBoxHU(vol, [-24, -6], [-22, -8], [-6, 10], 1400);
		// Left half (x > 0): dense posterior block (y in [8..22])
		fillBoxHU(vol, [8, 24], [8, 22], [-10, 6], 1100);

		const rightFrame = buildCbctTrgProjection(vol, { view: "right", midlineXMm: 0, maxOutputDim: 96 });
		const leftFrame = buildCbctTrgProjection(vol, { view: "left", midlineXMm: 0, maxOutputDim: 96 });
		const apFrame = buildCbctTrgProjection(vol, { view: "ap", midlineXMm: 0, maxOutputDim: 96 });

		assert.ok(rightFrame && leftFrame && apFrame);
		assert.ok(rightFrame.nonZeroPixels > 50);
		assert.ok(leftFrame.nonZeroPixels > 50);
		assert.ok(apFrame.nonZeroPixels > 50);

		const rightCom = computeCenterOfMass(rightFrame.rgba, rightFrame.widthPx, rightFrame.heightPx);
		const leftCom = computeCenterOfMass(leftFrame.rgba, leftFrame.widthPx, leftFrame.heightPx);
		assert.ok(rightCom.cx < rightFrame.widthPx * 0.45, `Right anterior block must project left (A), got cx=${rightCom.cx.toFixed(1)}/${rightFrame.widthPx}`);
		assert.ok(leftCom.cx > leftFrame.widthPx * 0.55, `Left posterior block must project right (P), got cx=${leftCom.cx.toFixed(1)}/${leftFrame.widthPx}`);
		assert.ok(Math.abs(rightCom.cx - leftCom.cx) > 20, "Right and left halves must differ sharply on asymmetric phantom");
		assert.equal(rightFrame.orientation.sideBadgeRu, "П (R)");
		assert.equal(leftFrame.orientation.sideBadgeRu, "Л (L)");
		assert.equal(apFrame.orientation.left, "П");
		assert.equal(apFrame.orientation.right, "Л");

		// AP must show density on both halves (patient right on left of AP image, patient left on right)
		let apLeftHalfMass = 0;
		let apRightHalfMass = 0;
		const midCol = Math.floor(apFrame.widthPx / 2);
		for (let y = 0; y < apFrame.heightPx; y++) {
			for (let x = 0; x < apFrame.widthPx; x++) {
				const v = apFrame.rgba[(y * apFrame.widthPx + x) * 4] ?? 0;
				if (x < midCol) apLeftHalfMass += v;
				else apRightHalfMass += v;
			}
		}
		assert.ok(apLeftHalfMass > 1000 && apRightHalfMass > 1000, "AP projection must integrate both right and left halves");
	});

	it("2. Anisotropic voxel spacing produces isotropic physical scale (zero stretched skull)", () => {
		const aniso = createEmptyVolume(81, 81, 21, { x: 0.5, y: 0.5, z: 2.0 }); // 40x40x40 mm
		fillBoxHU(aniso, [-10, 10], [-10, 10], [-10, 10], 1000);

		const frame = buildCbctTrgProjection(aniso, { view: "right", maxOutputDim: 120 });
		assert.ok(frame);
		assert.equal(frame.isAnisotropicCorrected, true);
		assert.ok(Math.abs(frame.widthPx - frame.heightPx) <= 1, `Expected square output for 40×40 mm cube, got ${frame.widthPx}×${frame.heightPx}`);
		assert.ok(Math.abs(frame.scaleMmPerPixelX - frame.scaleMmPerPixelY) < 0.05);
	});

	it("3. tiltDeg rotates the 3D volume genuinely and density scales brightness monotonically", () => {
		const vol = createEmptyVolume(64, 64, 48, { x: 1, y: 1, z: 1 });
		fillBoxHU(vol, [-20, -4], [-22, -8], [-4, 4], 1200);

		const flat = buildCbctTrgProjection(vol, { view: "right", midlineXMm: 0, tiltDeg: 0, density: 1.0, maxOutputDim: 96 });
		const tilted = buildCbctTrgProjection(vol, { view: "right", midlineXMm: 0, tiltDeg: 15, density: 1.0, maxOutputDim: 96 });
		const dark = buildCbctTrgProjection(vol, { view: "right", midlineXMm: 0, tiltDeg: 0, density: 0.4, maxOutputDim: 96 });
		const bright = buildCbctTrgProjection(vol, { view: "right", midlineXMm: 0, tiltDeg: 0, density: 2.0, maxOutputDim: 96 });

		assert.ok(flat && tilted && dark && bright);
		const flatCom = computeCenterOfMass(flat.rgba, flat.widthPx, flat.heightPx);
		const tiltedCom = computeCenterOfMass(tilted.rgba, tilted.widthPx, tilted.heightPx);
		assert.ok(Math.abs(tiltedCom.cy - flatCom.cy) > 3, `tiltDeg=15 must shift vertical centroid, got ${flatCom.cy.toFixed(1)} -> ${tiltedCom.cy.toFixed(1)}`);
		assert.ok(bright.meanBrightness > flat.meanBrightness && flat.meanBrightness > dark.meanBrightness);

		// Pure air stays strictly black
		const airVol = createEmptyVolume(40, 40, 30, { x: 1, y: 1, z: 1 });
		const airFrame = buildCbctTrgProjection(airVol, { view: "right", maxOutputDim: 64 });
		assert.ok(airFrame);
		assert.equal(airFrame.meanBrightness, 0);
		assert.equal(airFrame.nonZeroPixels, 0);
	});

	it("4. Midline alignment computes real half discrepancy (mm) — higher on asymmetric arch, honest on disposed volume", () => {
		const symAlign = alignTrgHeadMidline(createSymmetricArchVolume(false));
		const asymAlign = alignTrgHeadMidline(createSymmetricArchVolume(true));
		assert.equal(symAlign.ok, true);
		assert.equal(asymAlign.ok, true);
		assert.ok(symAlign.halfDiscrepancyMm <= 1.5, `Expected low discrepancy on symmetric arch, got ${symAlign.halfDiscrepancyMm} mm`);
		assert.ok(asymAlign.halfDiscrepancyMm > symAlign.halfDiscrepancyMm + 2.0, `Expected higher discrepancy on asymmetric arch (${asymAlign.halfDiscrepancyMm} vs ${symAlign.halfDiscrepancyMm})`);

		const disposed = alignTrgHeadMidline({ ...createEmptyVolume(10, 10, 10), isDisposed: true, data: null });
		assert.equal(disposed.ok, false);
		assert.match(disposed.summaryRu, /Загрузите/i);
	});

	it("5. Scale bar targets 10 mm and adapts cleanly on extreme FOV; FOV banner stays honest and non-blocking", () => {
		const bar = buildTrgScaleBar(100, 300, 10);
		assert.equal(bar.lengthMm, 10);
		assert.equal(bar.isExact10mm, true);
		assert.equal(bar.lengthPx, 30);
		assert.equal(bar.labelRu, "10 мм");

		const badBar = buildTrgScaleBar(0, 300, 10);
		assert.equal(badBar.lengthMm, 0);
		assert.equal(badBar.lengthPx, 0);

		const smallFov = evaluateTrgFov(createEmptyVolume(84, 100, 100, { x: 0.5, y: 0.5, z: 0.5 }));
		assert.ok(smallFov?.isLimited && smallFov.bannerRu);
		assert.match(smallFov.bannerRu, /меньше полного черепа/);
		assert.match(smallFov.bannerRu, /Просмотр доступен/);

		const fullFov = evaluateTrgFov(createEmptyVolume(160, 160, 130, { x: 1, y: 1, z: 1 }));
		assert.ok(fullFov && !fullFov.isLimited && fullFov.bannerRu === null);
	});

	it("6. Auto-density adapts exposure based on actual volume bone brightness", () => {
		const dimVol = createEmptyVolume(60, 60, 40, { x: 1, y: 1, z: 1 });
		fillBoxHU(dimVol, [-20, 20], [-20, 20], [-12, 12], -400);
		const denseVol = createEmptyVolume(60, 60, 40, { x: 1, y: 1, z: 1 });
		fillBoxHU(denseVol, [-20, 20], [-20, 20], [-12, 12], 1800);

		const dimAuto = computeTrgAutoDensity(dimVol, { view: "right", midlineXMm: 0 });
		const denseAuto = computeTrgAutoDensity(denseVol, { view: "right", midlineXMm: 0 });
		assert.ok(dimAuto.density > denseAuto.density, `Dim volume should get higher density boost (${dimAuto.density} vs ${denseAuto.density})`);
		assert.ok(dimAuto.density >= 0.45 && dimAuto.density <= 2.2);
	});

	it("7. Print report HTML uses clinicTimezone, escapes XSS, blocks unsafe image URLs, and has zero dev-jargon", () => {
		const html = buildTrgPrintReportHtml({
			patientName: '<script>alert("xss")</script>Иванов',
			studyDateIso: "2026-01-01T22:30:00Z",
			clinicTimezone: "Europe/Moscow",
			halfDiscrepancyMm: 1.6,
			yawDeg: 0.5,
			rollDeg: -0.3,
			tiltDeg: 2.0,
			density: 1.15,
			fovNoteRu: "Поле КТ 41,6×50,0×51,6 мм меньше полного черепа.",
			frames: [
				{
					titleRu: "Боковая ТРГ справа",
					dataUrl: "data:image/png;base64,iVBORw0KGgo=",
					scaleLabelRu: "10 мм",
					scaleBarWidthPercent: 12,
					slabRangeLabelRu: "Правая половина · до x = 0,0 мм",
					sideBadgeRu: "П (R)",
				},
				{
					titleRu: "Битый кадр",
					dataUrl: "javascript:alert(1)",
					scaleLabelRu: "10 мм",
					scaleBarWidthPercent: 12,
					slabRangeLabelRu: "—",
					sideBadgeRu: "Л (L)",
				},
			],
		});
		assert.equal(html.includes("<script>"), false);
		assert.ok(html.includes("&lt;script&gt;"));
		assert.equal(html.includes("javascript:alert"), false);
		assert.ok(html.includes("02.01.2026"), "Moscow UTC+3 must roll 2026-01-01T22:30Z into 02.01.2026");
		assert.ok(html.includes("1,6 мм"));
		assert.ok(html.includes("10 мм"));
		assert.equal(/\bUUID\b|\bAPI\b|\bMIP\b|043\/у|804н/.test(html), false);

		const utcHtml = buildTrgPrintReportHtml({
			patientName: "Тест",
			studyDateIso: "2026-01-01T22:30:00Z",
			clinicTimezone: "UTC",
			halfDiscrepancyMm: 0.2,
			yawDeg: 0,
			rollDeg: 0,
			tiltDeg: 0,
			density: 1,
			frames: [],
		});
		assert.ok(utcHtml.includes("01.01.2026"));

		const emptyPrint = printTrgReportA4({
			patientName: "Тест",
			halfDiscrepancyMm: 0,
			yawDeg: 0,
			rollDeg: 0,
			tiltDeg: 0,
			density: 1,
			frames: [],
		});
		assert.equal(emptyPrint.ok, false);
	});

	it("8. Workspace SSR, CBCT tab registration, mobile nav, status bar, and non-blocking small FOV render cleanly", () => {
		assert.ok(CBCT_WORKSPACE_TABS.some((t) => t.id === "trg" && t.label === "ТРГ" && t.modeTestId === "cbct-mode-trg-btn"));

		const emptyHtml = renderToStaticMarkup(React.createElement(CbctTrgFromCtWorkspace, { volume: null }));
		assert.ok(emptyHtml.includes('data-testid="cbct-workspace-trg-empty"'));

		const smallVol = createEmptyVolume(80, 80, 48, { x: 0.6, y: 0.6, z: 0.6 });
		fillBoxHU(smallVol, [-18, 18], [-16, 16], [-10, 10], 1000);
		const wsHtml = renderToStaticMarkup(
			React.createElement(CbctTrgFromCtWorkspace, {
				volume: smallVol,
				patientDisplayName: "Петров",
				onOpenCephalometry: () => {},
			}),
		);
		for (const marker of [
			'data-testid="cbct-workspace-trg-root"',
			'data-testid="cbct-trg-fov-warning"',
			'data-testid="cbct-trg-viewport-right"',
			'data-testid="cbct-trg-viewport-left"',
			'data-testid="cbct-trg-scale-bar-right"',
			'data-testid="cbct-trg-scale-bar-left"',
			"Две стороны",
			"Правая",
			"Левая",
			"Прямая",
			"Выровнять заново",
			"Автоплотность",
			"Вписать",
			"Открыть расчёт ТРГ",
			"Печать отчёта ТРГ",
		]) {
			assert.ok(wsHtml.includes(marker), `Missing expected TRG UI marker: ${marker}`);
		}
		assert.equal(/\bUUID\b|\bAPI\b|\bMIP\b|043\/у|804н/.test(wsHtml), false);

		const mobileHtml = renderToStaticMarkup(
			React.createElement(CbctMprGridMobileNav, { mobileActiveTab: "trg", onSelectMobileTab: () => {} }),
		);
		assert.ok(mobileHtml.includes('data-testid="cbct-mobile-tab-trg"'));

		const statusHtml = renderToStaticMarkup(
			React.createElement(CbctHotkeysStatusBar, {
				activeViewport: "sagittal",
				studioMode: "trg",
				onToggleHelp: () => {},
			}),
		);
		assert.ok(statusHtml.includes("ТРГ из КТ"));

		const dummyRef = { current: null };
		const gridProps: CbctMprViewportsGridProps = {
			isSidebarOpen: false,
			mobileActiveTab: "trg",
			volume: smallVol,
			dicomLoadingStatus: null,
			dicomProgress: 0,
			maximizedViewport: null,
			viewLayout: "quad_view",
			studioMode: "trg",
			folderInputRef: dummyRef,
			zipInputRef: dummyRef,
			handleDicomFilesChange: () => {},
			activeViewport: "sagittal",
			setActiveViewport: () => {},
			handleToggleMaximize: () => {},
			axialBaseCanvasRef: dummyRef,
			axialOverlayCanvasRef: dummyRef,
			coronalBaseCanvasRef: dummyRef,
			coronalOverlayCanvasRef: dummyRef,
			sagittalBaseCanvasRef: dummyRef,
			sagittalOverlayCanvasRef: dummyRef,
			panoBaseCanvasRef: dummyRef,
			panoOverlayCanvasRef: dummyRef,
			crossSectionBaseCanvasRef: dummyRef,
			crossSectionOverlayCanvasRef: dummyRef,
			handleCanvasDoubleClick: () => {},
			handleCanvasMouseDown: () => {},
			handleCanvasMouseMove: () => {},
			handleCanvasMouseUp: () => {},
			handleCanvasWheel: () => {},
			getCanvasCursor: () => "crosshair",
			crosshairMm: { x: 0, y: 0, z: 0 },
			currentVoxel: { x: 0, y: 0, z: 0 },
			slabMode: "single",
			slabThicknessMm: 1,
			obliqueAngles: DEFAULT_OBLIQUE_ROTATION,
			setObliqueAngles: () => {},
			handleFullResetViewport: () => {},
			activeRotationHandle: null,
			isShiftRotating: null,
			hoveredHandle: null,
			transforms: {
				axial: { zoom: 1, panX: 0, panY: 0 },
				coronal: { zoom: 1, panX: 0, panY: 0 },
				sagittal: { zoom: 1, panX: 0, panY: 0 },
				panoramic: { zoom: 1, panX: 0, panY: 0 },
				cross_section: { zoom: 1, panX: 0, panY: 0 },
			},
			windowWidth: 2600,
			windowLevel: 720,
			renderViewportOverlays: () => null,
			handlePanoMouseDown: () => {},
			handlePanoMouseMove: () => {},
			handlePanoMouseUp: () => {},
			handleCrossSectionMouseDown: () => {},
			handleCrossSectionMouseMove: () => {},
			handleCrossSectionMouseUp: () => {},
			dragImplantPart: null,
			hoveredImplantPart: null,
			activeCrossSection: null,
			activeCrossSectionIdx: 0,
			crossSections: [],
		};
		const routedHtml = renderToStaticMarkup(React.createElement(CbctMprGridWorkspaceRenderer, gridProps));
		assert.ok(routedHtml.includes('data-testid="cbct-workspace-trg-root"'));
	});

	it(
		"9. Real demo_cbct DICOM slices produce right, left, and AP TRG projections with calibrated scale bar",
		{ timeout: 35000 },
		async () => {
			const testDir = path.dirname(fileURLToPath(import.meta.url));
			const candidates = [
				path.resolve(testDir, "../../../../../../../api/data/radiology/demo_cbct"),
				path.resolve(testDir, "../../../../../../public/radiology/demo_cbct"),
			];
			const demoDir = candidates.find((d) => fs.existsSync(path.join(d, "manifest.json")));
			assert.ok(demoDir, "Real demo_cbct manifest must exist");

			const slices = readManifestSlices(path.join(demoDir, "manifest.json"));
			assert.ok(slices && slices.length >= 20);
			const items = slices.map((name) => {
				const buf = fs.readFileSync(path.join(demoDir, name));
				return {
					buffer: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
					fileName: name,
				};
			});

			const volume = await buildVolumeFromDicomBuffers(items);
			const alignment = alignTrgHeadMidline(volume);
			assert.ok(Number.isFinite(alignment.midlineXMm));
			assert.ok(Number.isFinite(alignment.halfDiscrepancyMm) && alignment.halfDiscrepancyMm >= 0);

			const right = buildCbctTrgProjection(volume, {
				view: "right",
				midlineXMm: alignment.midlineXMm,
				yawDeg: alignment.yawDeg,
				rollDeg: alignment.rollDeg,
				maxOutputDim: 128,
			});
			const left = buildCbctTrgProjection(volume, {
				view: "left",
				midlineXMm: alignment.midlineXMm,
				yawDeg: alignment.yawDeg,
				rollDeg: alignment.rollDeg,
				maxOutputDim: 128,
			});
			const ap = buildCbctTrgProjection(volume, {
				view: "ap",
				midlineXMm: alignment.midlineXMm,
				yawDeg: alignment.yawDeg,
				rollDeg: alignment.rollDeg,
				maxOutputDim: 128,
			});

			assert.ok(right && left && ap);
			assert.ok(right.nonZeroPixels > 100 && left.nonZeroPixels > 100 && ap.nonZeroPixels > 100);
			assert.ok(Number.isFinite(right.meanBrightness) && right.meanBrightness > 0);
			assert.ok(right.scaleBar.lengthMm > 0 && right.scaleBar.lengthPx > 0);

			const auto = computeTrgAutoDensity(volume, {
				view: "right",
				midlineXMm: alignment.midlineXMm,
			});
			assert.ok(auto.density >= 0.45 && auto.density <= 2.2);

			// AP exposure must preserve dynamic range in dental arch without blown-out saturation
			const apFull = buildCbctTrgProjection(volume, {
				view: "ap",
				midlineXMm: alignment.midlineXMm,
				yawDeg: alignment.yawDeg,
				rollDeg: alignment.rollDeg,
				density: 1.0,
				gamma: 1.0,
			});
			assert.ok(apFull);
			const tissueVals: number[] = [];
			let saturated = 0;
			for (let i = 0; i < apFull.rgba.length; i += 4) {
				const v = apFull.rgba[i] ?? 0;
				if (v > 8) {
					tissueVals.push(v);
					if (v >= 250) saturated++;
				}
			}
			tissueVals.sort((a, b) => a - b);
			const p50 = tissueVals[Math.floor(tissueVals.length * 0.5)] ?? 0;
			const p90 = tissueVals[Math.floor(tissueVals.length * 0.9)] ?? 0;
			const satPct = (100 * saturated) / Math.max(1, tissueVals.length);
			assert.ok(satPct < 0.5, `Expected AP saturated (>=250) < 0.5%, got ${satPct.toFixed(2)}%`);
			assert.ok(p90 - p50 >= 25, `Expected AP bone/teeth contrast p90-p50 >= 25, got ${p90 - p50} (p50=${p50}, p90=${p90})`);
		},
	);

	it("10. Two-phase raw projection + LUT tone mapping matches buildCbctTrgProjection 1:1 and supports ESS", () => {
		const vol = createEmptyVolume(64, 64, 48, { x: 0.8, y: 0.8, z: 0.8 });
		fillBoxHU(vol, [-14, 14], [-14, 14], [-8, 8], 1250);

		for (const view of ["right", "left", "ap"] as const) {
			for (const angles of [
				{ tiltDeg: 0, yawDeg: 0, rollDeg: 0 },
				{ tiltDeg: 9.5, yawDeg: -5, rollDeg: 4 },
			]) {
				const raw = buildCbctTrgRawProjection(vol, {
					view,
					midlineXMm: 0,
					maxOutputDim: 96,
					...angles,
				});
				assert.ok(raw);
				assert.ok(raw.maxRaw > 0);
				assert.ok(raw.skippedEmptyRays > 0, `Expected ESS to skip empty air rays for ${view}`);

				const rawSnapshot = new Float32Array(raw.rawIntensity);
				const mapped = applyTrgToneMapping(raw, { density: 1.35, gamma: 1.2 });
				const full = buildCbctTrgProjection(vol, {
					view,
					midlineXMm: 0,
					maxOutputDim: 96,
					density: 1.35,
					gamma: 1.2,
					...angles,
				});
				assert.ok(full);
				assert.deepEqual(mapped.rgba, full.rgba, `1:1 parity mismatch for ${view} ${JSON.stringify(angles)}`);
				assert.equal(mapped.meanBrightness, full.meanBrightness);
				assert.equal(mapped.maxBrightness, full.maxBrightness);
				assert.equal(mapped.nonZeroPixels, full.nonZeroPixels);

				// Changing density/gamma must not mutate cached rawIntensity
				const darker = applyTrgToneMapping(raw, { density: 0.55, gamma: 0.8 });
				assert.deepEqual(raw.rawIntensity, rawSnapshot);
				assert.ok(mapped.meanBrightness > darker.meanBrightness);
			}
		}

		// Two simultaneous raw projections own independent buffers (safe for React useMemo caching)
		const rRaw = buildCbctTrgRawProjection(vol, { view: "right", maxOutputDim: 64 });
		const lRaw = buildCbctTrgRawProjection(vol, { view: "left", maxOutputDim: 64 });
		assert.ok(rRaw && lRaw);
		assert.notEqual(rRaw.rawIntensity.buffer, lRaw.rawIntensity.buffer);

		// Pure-air volume skips every ray cleanly via occupancy cache
		const airVol = createEmptyVolume(32, 32, 24, { x: 1, y: 1, z: 1 });
		const airRaw = buildCbctTrgRawProjection(airVol, { view: "right", maxOutputDim: 48 });
		assert.ok(airRaw);
		assert.equal(airRaw.maxRaw, 0);
		assert.equal(airRaw.skippedEmptyRays, airRaw.widthPx * airRaw.heightPx);
		const airFrame = applyTrgToneMapping(airRaw, { density: 2.0, gamma: 0.6 });
		assert.equal(airFrame.nonZeroPixels, 0);
		assert.equal(airFrame.meanBrightness, 0);

		releaseTrgScratchBuffers();
		const rRawAfter = buildCbctTrgRawProjection(vol, { view: "right", maxOutputDim: 64 });
		assert.ok(rRawAfter);
		assert.deepEqual(rRawAfter.rawIntensity, rRaw.rawIntensity);
	});
});
