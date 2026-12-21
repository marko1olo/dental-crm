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
import {
	TRG_LUT_LENGTH,
	getDefaultTrgTransferLut,
	getOrBuildTrgTransferLut,
	lookupTrgAttenuationHu,
	postProcessTrgRawIntensity,
	releaseTrgPostProcessScratchBuffers,
} from "../trgPostProcess";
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
			'data-testid="cbct-trg-preset-segmented"',
			"Баланс",
			"Кость",
			"Профиль",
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
			assert.ok(alignment.pitchSource === "occlusal_plane" || alignment.pitchSource === "none");
			assert.ok(Number.isFinite(alignment.pitchDeg));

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

	it("11. Enforces Beer-Lambert physical monotonicity (air < water < bone) and guards NaN/Infinity options without poisoning LUT cache", () => {
		const airVol = createEmptyVolume(32, 32, 24, { x: 1, y: 1, z: 1 });
		const waterVol = createEmptyVolume(32, 32, 24, { x: 1, y: 1, z: 1 });
		fillBoxHU(waterVol, [-8, 8], [-8, 8], [-6, 6], 0);
		const boneVol = createEmptyVolume(32, 32, 24, { x: 1, y: 1, z: 1 });
		fillBoxHU(boneVol, [-8, 8], [-8, 8], [-6, 6], 1200);

		const airRaw = buildCbctTrgRawProjection(airVol, { view: "right", midlineXMm: 0, maxOutputDim: 48 });
		const waterRaw = buildCbctTrgRawProjection(waterVol, { view: "right", midlineXMm: 0, maxOutputDim: 48 });
		const boneRaw = buildCbctTrgRawProjection(boneVol, { view: "right", midlineXMm: 0, maxOutputDim: 48 });
		assert.ok(airRaw && waterRaw && boneRaw);
		assert.equal(airRaw.maxRaw, 0);
		assert.ok(waterRaw.maxRaw > airRaw.maxRaw);
		assert.ok(boneRaw.maxRaw > waterRaw.maxRaw);

		const airFrame = applyTrgToneMapping(airRaw, { density: 1.0, gamma: 1.0 });
		const waterFrame = applyTrgToneMapping(waterRaw, { density: 1.0, gamma: 1.0 });
		const boneFrame = applyTrgToneMapping(boneRaw, { density: 1.0, gamma: 1.0 });
		assert.ok(airFrame.meanBrightness < waterFrame.meanBrightness);
		assert.ok(waterFrame.meanBrightness < boneFrame.meanBrightness);

		// NaN / Infinity inputs fall back to defaults instead of blanking frame or poisoning LUT cache
		const nanTone = applyTrgToneMapping(boneRaw, { density: Number.NaN, gamma: Number.NaN });
		const infTone = applyTrgToneMapping(boneRaw, {
			density: Number.POSITIVE_INFINITY,
			gamma: Number.NEGATIVE_INFINITY,
		});
		assert.deepEqual(nanTone.rgba, boneFrame.rgba);
		assert.deepEqual(infTone.rgba, boneFrame.rgba);
		assert.ok(Number.isFinite(nanTone.meanBrightness) && nanTone.meanBrightness > 0);

		const nanTilt = buildCbctTrgProjection(boneVol, {
			view: "right",
			midlineXMm: 0,
			maxOutputDim: 48,
			tiltDeg: Number.NaN,
			yawDeg: Number.POSITIVE_INFINITY,
			rollDeg: Number.NEGATIVE_INFINITY,
			density: Number.NaN,
			gamma: Number.NaN,
		});
		assert.ok(nanTilt);
		assert.deepEqual(nanTilt.rgba, boneFrame.rgba);

		// Repeated call with identical density/gamma returns deterministic bit-identical output
		const boneRepeat = applyTrgToneMapping(boneRaw, { density: 1.0, gamma: 1.0 });
		assert.deepEqual(boneRepeat.rgba, boneFrame.rgba);
	});

	it("12. Nonlinear polychromatic HU LUT is monotone, zeros air noise, suppresses soft tissue vs bone, and caps metal", () => {
		const def = getDefaultTrgTransferLut();
		assert.equal(def.lut.length, TRG_LUT_LENGTH);
		assert.equal(lookupTrgAttenuationHu(def.lut, -1000), 0);
		assert.equal(lookupTrgAttenuationHu(def.lut, -750), 0);
		assert.equal(lookupTrgAttenuationHu(def.lut, -5000), 0);

		for (let i = 1; i < def.lut.length; i++) {
			const prev = def.lut[i - 1] ?? 0;
			const cur = def.lut[i] ?? 0;
			assert.ok(Number.isFinite(cur) && cur >= prev - 1e-6, `LUT must be non-decreasing at index ${i}: ${prev} > ${cur}`);
		}

		const wWater = lookupTrgAttenuationHu(def.lut, 0);
		const wBone = lookupTrgAttenuationHu(def.lut, 1200);
		const wEnamel = lookupTrgAttenuationHu(def.lut, 2200);
		const wMetal = lookupTrgAttenuationHu(def.lut, 3800);
		const wExtreme = lookupTrgAttenuationHu(def.lut, 9000);

		assert.ok(wWater > 0.05 && wWater < 0.3, `Expected gentle soft-tissue weight at 0 HU, got ${wWater}`);
		assert.ok(wBone / wWater >= 6, `Bone must outweigh soft tissue by >=6x, got ${(wBone / wWater).toFixed(2)}x`);
		assert.ok(wEnamel >= wBone);
		assert.ok(wMetal >= wEnamel && wMetal <= 2.9, `Expected soft metal ceiling <= 2.9, got ${wMetal}`);
		assert.equal(wExtreme, wMetal);

		// Adaptive LUT on bimodal skull-like distribution keeps air cutoff strictly below soft tissue
		const sampleVol = new Int16Array(64 * 64 * 8);
		for (let i = 0; i < sampleVol.length; i++) {
			const mod = i % 20;
			sampleVol[i] = mod < 9 ? -980 + mod * 12 : mod < 16 ? -40 + (mod - 9) * 18 : mod < 19 ? 900 + (mod - 16) * 200 : 2850;
		}
		const adapted = getOrBuildTrgTransferLut(sampleVol, { width: 64, height: 64, depth: 8 }, 0);
		assert.ok(adapted.airCutoffHu <= -560 && adapted.airCutoffHu >= -700);
		assert.equal(lookupTrgAttenuationHu(adapted.lut, adapted.airCutoffHu), 0);
		assert.ok(lookupTrgAttenuationHu(adapted.lut, 1200) > lookupTrgAttenuationHu(adapted.lut, 0) * 5);

		// Releasing post-process scratch buffers preserves deterministic lookup results
		releaseTrgPostProcessScratchBuffers();
		const adaptedAgain = getOrBuildTrgTransferLut(sampleVol, { width: 64, height: 64, depth: 8 }, 0);
		assert.deepEqual(adaptedAgain.lut, adapted.lut);
	});

	it("13. 2D post-processing reduces flat quantum noise without mutating input, preserves zero background, and resists metal spikes", () => {
		const w = 32;
		const h = 32;
		const src = new Float32Array(w * h);
		for (let y = 0; y < h; y++) {
			for (let x = 0; x < w; x++) {
				// Pure black border air (x < 6)
				if (x < 6) {
					src[y * w + x] = 0;
				} else if (x < 20) {
					// Noisy soft-tissue slab around 0.40
					const noise = ((x * 37 + y * 17) % 11 - 5) * 0.008;
					src[y * w + x] = 0.4 + noise;
				} else {
					// High-contrast cortical bone edge at x = 20
					src[y * w + x] = 1.85;
				}
			}
		}
		const snapshot = new Float32Array(src);
		const res = postProcessTrgRawIntensity(src, w, h, 1.85, { view: "right" });
		assert.deepEqual(src, snapshot, "postProcessTrgRawIntensity must never mutate input rawIntensity");
		assert.ok(res.tissuePixelCount > 100);

		// Pure black outer air must stay strictly zero (zero bleed/halo)
		for (let y = 2; y < h - 2; y++) {
			for (let x = 0; x < 5; x++) {
				assert.equal(res.data[y * w + x], 0, `Air pixel (${x},${y}) must remain strictly 0`);
			}
		}

		// Measure flat-patch noise std inside soft tissue (x in 8..16, y in 6..25)
		const patchStd = (buf: Float32Array): number => {
			let sum = 0;
			let sumSq = 0;
			let n = 0;
			for (let y = 6; y <= 25; y++) {
				for (let x = 8; x <= 16; x++) {
					const v = buf[y * w + x] ?? 0;
					sum += v;
					sumSq += v * v;
					n++;
				}
			}
			const mean = sum / n;
			return Math.sqrt(Math.max(0, sumSq / n - mean * mean));
		};
		const stdBefore = patchStd(src);
		const stdAfter = patchStd(res.data);
		assert.ok(stdAfter < stdBefore, `Expected edge-preserving denoise to reduce flat std (${stdAfter.toFixed(5)} vs ${stdBefore.toFixed(5)})`);

		// Bone edge jump between x=19 and x=20 must remain sharp (no blur collapse)
		const edgeDiffBefore = (src[16 * w + 20] ?? 0) - (src[16 * w + 19] ?? 0);
		const edgeDiffAfter = (res.data[16 * w + 20] ?? 0) - (res.data[16 * w + 19] ?? 0);
		assert.ok(edgeDiffAfter >= edgeDiffBefore * 0.95, `Expected cortical edge sharpness preserved (${edgeDiffAfter.toFixed(3)} vs ${edgeDiffBefore.toFixed(3)})`);

		// Tiny / empty input safety (zero NaN/Infinity)
		const zeroRes = postProcessTrgRawIntensity(new Float32Array(16), 4, 4, 0, { view: "right" });
		assert.equal(zeroRes.maxVal, 0);
		assert.equal(zeroRes.tissuePixelCount, 0);

		// Percentile auto-exposure resists a single extreme metal crown spike
		const cleanVol = createEmptyVolume(48, 48, 32, { x: 1, y: 1, z: 1 });
		fillBoxHU(cleanVol, [-14, 14], [-14, 14], [-10, 10], 1100);
		const metalVol = createEmptyVolume(48, 48, 32, { x: 1, y: 1, z: 1 });
		fillBoxHU(metalVol, [-14, 14], [-14, 14], [-10, 10], 1100);
		fillBoxHU(metalVol, [-2, 2], [-2, 2], [-1, 1], 3095);

		const cleanFrame = buildCbctTrgProjection(cleanVol, { view: "right", midlineXMm: 0, maxOutputDim: 64 });
		const metalFrame = buildCbctTrgProjection(metalVol, { view: "right", midlineXMm: 0, maxOutputDim: 64 });
		assert.ok(cleanFrame && metalFrame);
		assert.ok(
			Math.abs(cleanFrame.meanBrightness - metalFrame.meanBrightness) < 12,
			`Single metal spike must not collapse frame exposure (${cleanFrame.meanBrightness} vs ${metalFrame.meanBrightness})`,
		);
		assert.ok(Number.isFinite(metalFrame.meanBrightness));

		releaseTrgScratchBuffers();
		const repeatFrame = buildCbctTrgProjection(cleanVol, { view: "right", midlineXMm: 0, maxOutputDim: 64 });
		assert.ok(repeatFrame);
		assert.deepEqual(repeatFrame.rgba, cleanFrame.rgba);
	});

	it("14. Soft-tissue wedge (Oraxis skin boundary) & presets preserve pitch-black air, lift thin facial skin, and roll off highlights without clipping", () => {
		// Head-like lateral phantom: pure air (-1000), thin anterior nose/lip skin (-40), thick bone core (1300..2600)
		const phantom = createEmptyVolume(64, 64, 40, { x: 1, y: 1, z: 1 });
		fillBoxHU(phantom, [-20, 20], [-20, 8], [-12, 12], 1300);
		fillBoxHU(phantom, [-10, 10], [-8, 4], [-5, 5], 2600);
		// Thin anterior soft-tissue "nose/lip" slab extending forward into air
		fillBoxHU(phantom, [-6, 6], [10, 18], [-8, 8], -40);

		const raw = buildCbctTrgRawProjection(phantom, { view: "right", midlineXMm: 0, maxOutputDim: 96 });
		assert.ok(raw);

		const fSoft = applyTrgToneMapping(raw, { density: 1.0, gamma: 1.0, preset: "soft_profile" });
		const fBal = applyTrgToneMapping(raw, { density: 1.0, gamma: 1.0, preset: "balanced" });
		const fBone = applyTrgToneMapping(raw, { density: 1.0, gamma: 1.0, preset: "bone" });

		// Sample anterior thin skin slab and far outer air pixel
		const sampleMean = (frame: typeof fBal, x0: number, x1: number, y0: number, y1: number): number => {
			let sum = 0;
			let n = 0;
			for (let y = y0; y <= y1; y++) {
				for (let x = x0; x <= x1; x++) {
					sum += frame.rgba[(y * frame.widthPx + x) * 4] ?? 0;
					n++;
				}
			}
			return n > 0 ? sum / n : 0;
		};
		// Note: lateral right maps anterior (+Y? or -Y?) — find pixels where raw is thin soft tissue (3%..12% of maxRaw)
		const thinMean = (frame: typeof fBal): number => {
			let sum = 0;
			let n = 0;
			for (let i = 0; i < raw.rawIntensity.length; i++) {
				const r = raw.rawIntensity[i] ?? 0;
				if (r > raw.maxRaw * 0.03 && r < raw.maxRaw * 0.12) {
					sum += frame.rgba[i * 4] ?? 0;
					n++;
				}
			}
			return n > 0 ? sum / n : 0;
		};
		const airLeak = (frame: typeof fBal): number => {
			let leak = 0;
			for (let i = 0; i < raw.rawIntensity.length; i++) {
				if ((raw.rawIntensity[i] ?? 0) === 0 && (frame.rgba[i * 4] ?? 0) > 0) leak++;
			}
			return leak;
		};

		const skinSoft = thinMean(fSoft);
		const skinBal = thinMean(fBal);
		const skinBone = thinMean(fBone);
		assert.ok(skinBal >= 22, `Balanced preset must keep thin facial skin clearly visible (>=22), got ${skinBal.toFixed(1)}`);
		assert.ok(skinSoft > skinBal && skinBal > skinBone, `Expected preset skin ordering soft_profile (${skinSoft.toFixed(1)}) > balanced (${skinBal.toFixed(1)}) > bone (${skinBone.toFixed(1)})`);

		// Pure air stays strictly 0 across all presets and outer corners are pitch black
		assert.equal(airLeak(fSoft), 0);
		assert.equal(airLeak(fBal), 0);
		assert.equal(airLeak(fBone), 0);
		assert.equal(sampleMean(fBal, 0, 3, 0, 3), 0);

		// Smooth Reinhard shoulder keeps extreme bone/enamel strictly below 250 (0% flat white clip)
		for (const frame of [fSoft, fBal, fBone]) {
			assert.ok(frame.maxBrightness < 252, `Expected soft highlight roll-off (<252), got ${frame.maxBrightness} for preset`);
			let clipped = 0;
			for (let i = 0; i < frame.rgba.length; i += 4) {
				if ((frame.rgba[i] ?? 0) >= 250) clipped++;
			}
			assert.equal(clipped, 0, `Expected 0 flat-white (>=250) clipped pixels, got ${clipped}`);
		}
		assert.ok(fBone.maxBrightness >= fBal.maxBrightness && fBal.maxBrightness >= fSoft.maxBrightness);
	});

	it(
		"15. AP R3 tames ANS glare, suppresses vertical banding, keeps outerAirLeak=0 & clip=0, and differentiates presets cleanly",
		{ timeout: 35000 },
		async () => {
			// Synthetic vertical-stripe test: destriping must attenuate a realistic persistent narrow
			// vertical stripe sharply without mutating input or leaking into pure outer air.
			const sw = 64;
			const sh = 64;
			const striped = new Float32Array(sw * sh);
			for (let y = 0; y < sh; y++) {
				for (let x = 0; x < sw; x++) {
					if (x < 6) {
						striped[y * sw + x] = 0;
					} else {
						// Broad soft-to-bone gradient gives a realistic anatomical span (~0.60)
						const base = x < 18 ? 0.25 : x >= 52 ? 0.85 : 0.55;
						const stripe = x >= 28 && x <= 30 ? 0.045 : 0;
						striped[y * sw + x] = base + stripe;
					}
				}
			}
			const stripeSnapshot = new Float32Array(striped);
			const destriped = postProcessTrgRawIntensity(striped, sw, sh, 0.90, { view: "ap", preset: "balanced" });
			assert.deepEqual(striped, stripeSnapshot, "AP post-process must not mutate input rawIntensity");
			for (let y = 2; y < sh - 2; y++) {
				assert.equal(destriped.data[y * sw + 2], 0, "Outer air must remain strictly zero after AP destriping");
			}
			const stripePeakBefore = (striped[32 * sw + 29] ?? 0) - (striped[32 * sw + 20] ?? 0);
			const stripePeakAfter = (destriped.data[32 * sw + 29] ?? 0) - (destriped.data[32 * sw + 20] ?? 0);
			assert.ok(
				stripePeakAfter < stripePeakBefore * 0.50,
				`Expected AP destriping to attenuate narrow vertical stripe >50% (${stripePeakBefore.toFixed(4)} -> ${stripePeakAfter.toFixed(4)})`,
			);

			// Real demo_cbct AP R3 validation across all 3 presets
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
			const apRaw = buildCbctTrgRawProjection(volume, {
				view: "ap",
				midlineXMm: alignment.midlineXMm,
				yawDeg: alignment.yawDeg,
				rollDeg: alignment.rollDeg,
				maxOutputDim: 320,
			});
			assert.ok(apRaw);

			const fBal = applyTrgToneMapping(apRaw, { density: 1.0, gamma: 1.0, preset: "balanced" });
			const fBone = applyTrgToneMapping(apRaw, { density: 1.0, gamma: 1.0, preset: "bone" });
			const fSoft = applyTrgToneMapping(apRaw, { density: 1.0, gamma: 1.0, preset: "soft_profile" });

			const zeroGuard = apRaw.maxRaw * 0.002;
			for (const [label, frame] of [
				["balanced", fBal],
				["bone", fBone],
				["soft_profile", fSoft],
			] as const) {
				let airLeak = 0;
				let clipped = 0;
				for (let i = 0; i < apRaw.rawIntensity.length; i++) {
					const g = frame.rgba[i * 4] ?? 0;
					if ((apRaw.rawIntensity[i] ?? 0) <= zeroGuard && g > 2) airLeak++;
					if (g >= 250) clipped++;
				}
				assert.equal(airLeak, 0, `Expected 0 outer air leak for AP preset ${label}, got ${airLeak}`);
				assert.equal(clipped, 0, `Expected 0 clipped (>=250) pixels for AP preset ${label}, got ${clipped}`);
			}

			// ANS ROI hotspot must stay well below R2's 225 and R3's 203 glare
			let ansMax = 0;
			for (let y = 10; y < 55; y++) {
				for (let x = 140; x < 195; x++) {
					const g = fBal.rgba[(y * fBal.widthPx + x) * 4] ?? 0;
					if (g > ansMax) ansMax = g;
				}
			}
			assert.ok(ansMax <= 202, `Expected AP R4 ANS hotspot <= 202 (down from R2 225 / R3 203), got ${ansMax}`);

			// Molar overlap zones must roll off cleanly below 200 without black halo collapse
			const molarVals: number[] = [];
			for (let y = 68; y <= 122; y++) {
				for (let x = 92; x <= 136; x++) molarVals.push(fBal.rgba[(y * fBal.widthPx + x) * 4] ?? 0);
				for (let x = 192; x <= 236; x++) molarVals.push(fBal.rgba[(y * fBal.widthPx + x) * 4] ?? 0);
			}
			molarVals.sort((a, b) => a - b);
			const molarP99 = molarVals[Math.floor((molarVals.length - 1) * 0.99)] ?? 0;
			assert.ok(molarP99 <= 198, `Expected AP R4 molar overlap p99 <= 198 (down from R3 203), got ${molarP99}`);
			assert.ok((molarVals[0] ?? 0) >= 65, `Expected no black halo dots inside molar ROI, got min=${molarVals[0]}`);

			// Incisor/root edge sharpness must remain crisp (>= 10.5)
			let rootGradSum = 0;
			let rootGradN = 0;
			for (let y = 75; y < 125; y++) {
				for (let x = 100; x <= 220; x++) {
					const idx = y * fBal.widthPx + x;
					rootGradSum += Math.hypot(
						(fBal.rgba[(idx + 1) * 4] ?? 0) - (fBal.rgba[(idx - 1) * 4] ?? 0),
						(fBal.rgba[(idx + fBal.widthPx) * 4] ?? 0) - (fBal.rgba[(idx - fBal.widthPx) * 4] ?? 0),
					);
					rootGradN++;
				}
			}
			const rootGrad = rootGradSum / Math.max(1, rootGradN);
			assert.ok(rootGrad >= 10.5, `Expected AP R4 root sharpness >= 10.5, got ${rootGrad.toFixed(2)}`);

			// Isotropic 2D FOV feather must eliminate abrupt step jump at cropped top/bottom edges
			let edgeStepMax = 0;
			for (let x = 35; x < fBal.widthPx - 35; x++) {
				for (let y = 1; y < 14; y++) {
					if ((apRaw.rawIntensity[(y - 1) * fBal.widthPx + x] ?? 0) <= zeroGuard && (apRaw.rawIntensity[y * fBal.widthPx + x] ?? 0) > zeroGuard) {
						edgeStepMax = Math.max(edgeStepMax, fBal.rgba[(y * fBal.widthPx + x) * 4] ?? 0);
						break;
					}
				}
				for (let y = fBal.heightPx - 2; y >= fBal.heightPx - 14; y--) {
					if ((apRaw.rawIntensity[(y + 1) * fBal.widthPx + x] ?? 0) <= zeroGuard && (apRaw.rawIntensity[y * fBal.widthPx + x] ?? 0) > zeroGuard) {
						edgeStepMax = Math.max(edgeStepMax, fBal.rgba[(y * fBal.widthPx + x) * 4] ?? 0);
						break;
					}
				}
			}
			assert.equal(edgeStepMax, 0, `Expected AP R4 feathered FOV boundary step === 0, got ${edgeStepMax}`);

			assert.ok(fBone.maxBrightness >= fBal.maxBrightness && fBal.maxBrightness >= fSoft.maxBrightness);
			assert.notDeepEqual(fBone.rgba, fSoft.rgba, "AP presets must produce distinct tone-mapped frames");

			// Scratch buffer cleanup preserves exact determinism
			releaseTrgScratchBuffers();
			const fBalRepeat = applyTrgToneMapping(apRaw, { density: 1.0, gamma: 1.0, preset: "balanced" });
			assert.deepEqual(fBalRepeat.rgba, fBal.rgba);
		},
	);
});
