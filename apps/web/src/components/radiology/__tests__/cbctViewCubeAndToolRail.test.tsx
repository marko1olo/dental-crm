import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	CBCT_VIEW_CUBE_PITCH_MAX,
	CBCT_VIEW_CUBE_PITCH_MIN,
	CbctVolume3DOrientationBadges,
	CbctVolume3DViewCube,
	VIEW_CUBE_CORNERS_45,
	VIEW_CUBE_FACES,
	clampViewCubePitch,
	computeViewportEdgeOrientationBadges,
	resolveViewCubeLabel,
} from "../mpr/cbctVolume3D/CbctVolume3DViewCube";
import {
	CBCT_MEASUREMENT_ITEMS,
	CbctMeasurementFlyout,
	getAvailableMeasurementItems,
	handleMeasurementFlyoutHotkey,
	type CbctMeasurementActionId,
} from "../mpr/toolRail/CbctMeasurementFlyout";
import { CbctHotkeysStatusBar, formatStatusBarSavedTime } from "../CbctHotkeysStatusBar";
import { CbctHeaderFileMenu } from "../mpr/header/CbctHeaderFileMenu";
import { CbctLeftDockNavGroup } from "../leftDock/CbctLeftDockNavGroup";
import type { CbctVoxelVolume } from "../cbctMprMath";

function makeReadyVolume(): CbctVoxelVolume {
	return {
		id: "vol-w5",
		dimensions: { width: 120, height: 120, depth: 100 },
		spacingMm: { x: 0.25, y: 0.25, z: 0.25 },
		originMm: { x: -15, y: -15, z: -12.5 },
		physicalSizeMm: { x: 30, y: 30, z: 25 },
		data: new Int16Array(120 * 120 * 100),
		minHU: -1000,
		maxHU: 3000,
		bitsStored: 16,
		bitsAllocated: 16,
		isDisposed: false,
	};
}

describe("08AA-W5: 3D ViewCube & Anatomical Orientation Badges", () => {
	it("maps all 6 faces (F/B/L/R/Сверху/Снизу) and 4 corners (45°) to exact labels and falls back to Свободный вид", () => {
		assert.equal(resolveViewCubeLabel(VIEW_CUBE_FACES.F.yaw, VIEW_CUBE_FACES.F.pitch), "Спереди");
		assert.equal(resolveViewCubeLabel(VIEW_CUBE_FACES.B.yaw, VIEW_CUBE_FACES.B.pitch), "Сзади");
		assert.equal(resolveViewCubeLabel(VIEW_CUBE_FACES.L.yaw, VIEW_CUBE_FACES.L.pitch), "Слева");
		assert.equal(resolveViewCubeLabel(VIEW_CUBE_FACES.R.yaw, VIEW_CUBE_FACES.R.pitch), "Справа");
		assert.equal(resolveViewCubeLabel(VIEW_CUBE_FACES.S.yaw, VIEW_CUBE_FACES.S.pitch), "Сверху");
		assert.equal(resolveViewCubeLabel(VIEW_CUBE_FACES.I.yaw, VIEW_CUBE_FACES.I.pitch), "Снизу");

		assert.equal(resolveViewCubeLabel(VIEW_CUBE_CORNERS_45.fl.yaw, VIEW_CUBE_CORNERS_45.fl.pitch), "Спереди слева 45°");
		assert.equal(resolveViewCubeLabel(VIEW_CUBE_CORNERS_45.fr.yaw, VIEW_CUBE_CORNERS_45.fr.pitch), "Спереди справа 45°");
		assert.equal(resolveViewCubeLabel(VIEW_CUBE_CORNERS_45.bl.yaw, VIEW_CUBE_CORNERS_45.bl.pitch), "Сзади слева 45°");
		assert.equal(resolveViewCubeLabel(VIEW_CUBE_CORNERS_45.br.yaw, VIEW_CUBE_CORNERS_45.br.pitch), "Сзади справа 45°");

		assert.equal(resolveViewCubeLabel(27, -23), "Свободный вид");
		assert.equal(resolveViewCubeLabel(Number.NaN, 0), "Свободный вид");
	});

	it("clamps pitch strictly to [-89.5, +89.5] to avoid gimbal lock at ±90°", () => {
		assert.equal(clampViewCubePitch(90), CBCT_VIEW_CUBE_PITCH_MAX);
		assert.equal(clampViewCubePitch(120), CBCT_VIEW_CUBE_PITCH_MAX);
		assert.equal(clampViewCubePitch(-90), CBCT_VIEW_CUBE_PITCH_MIN);
		assert.equal(clampViewCubePitch(-120), CBCT_VIEW_CUBE_PITCH_MIN);
		assert.equal(clampViewCubePitch(15), 15);
		assert.equal(clampViewCubePitch(Number.NaN), 0);
	});

	it("computes consistent anatomical edge badges directly from rotation matrix (F vs B mirror, R/L profiles)", () => {
		const front = computeViewportEdgeOrientationBadges(0, 0);
		assert.equal(front.left.labelRu, "Справа");
		assert.equal(front.right.labelRu, "Слева");
		assert.equal(front.top.labelRu, "Сверху");
		assert.equal(front.bottom.labelRu, "Снизу");

		const back = computeViewportEdgeOrientationBadges(180, 0);
		assert.equal(back.left.labelRu, "Слева");
		assert.equal(back.right.labelRu, "Справа");

		const rightProfile = computeViewportEdgeOrientationBadges(90, 0);
		assert.equal(rightProfile.left.labelRu, "Спереди");
		assert.equal(rightProfile.right.labelRu, "Сзади");

		const badgesHtml = renderToStaticMarkup(
			React.createElement(CbctVolume3DOrientationBadges, { yaw: 0, pitch: 0 }),
		);
		assert.ok(badgesHtml.includes("Справа"));
		assert.ok(badgesHtml.includes("Слева"));
		assert.ok(badgesHtml.includes("Сверху"));
		assert.ok(badgesHtml.includes("Снизу"));
	});

	it("renders all ViewCube faces/corners with >=44px mobile touch targets and zero disabled buttons", () => {
		const html = renderToStaticMarkup(
			React.createElement(CbctVolume3DViewCube, {
				yaw: 27,
				pitch: -23,
				initialExpanded: true,
				onSelectOrientation: () => {},
				onResetView: () => {},
			}),
		);
		assert.ok(html.includes("Свободный вид"));
		for (const id of [
			"cbct-viewcube-face-F",
			"cbct-viewcube-face-B",
			"cbct-viewcube-face-L",
			"cbct-viewcube-face-R",
			"cbct-viewcube-angle-fl",
			"cbct-viewcube-angle-fr",
			"cbct-viewcube-angle-bl",
			"cbct-viewcube-angle-br",
			"cbct-viewcube-top-btn",
			"cbct-viewcube-bottom-btn",
			"cbct-viewcube-center-reset",
		]) {
			assert.ok(html.includes(`data-testid="${id}"`), `Missing ViewCube control: ${id}`);
		}
		assert.ok(html.includes("max-md:min-h-[44px]"));
		assert.equal(html.includes("[&amp;.dente-ui-btn]:min-h-"), false);
		assert.equal(/\bdisabled(?:=""|="disabled")?(?=[\s>])/.test(html), false);
	});
});

describe("08AA-W5: CbctMeasurementFlyout & Tool Rail Hotkeys", () => {
	it("defines all 7 canonical hotkeys D/A/R/P/T/G/V and filters out items with missing handlers", () => {
		assert.deepEqual(
			CBCT_MEASUREMENT_ITEMS.map((item) => item.hotkey),
			["D", "A", "R", "P", "T", "G", "V"],
		);

		const partialHandlers = {
			distance: () => {},
			density_point: () => {},
			lesion_volume: () => {},
		};
		const filtered = getAvailableMeasurementItems(partialHandlers);
		assert.deepEqual(
			filtered.map((item) => item.id),
			["distance", "density_point", "lesion_volume"],
		);

		const emptyHtml = renderToStaticMarkup(
			React.createElement(CbctMeasurementFlyout, { handlers: {} }),
		);
		assert.equal(emptyHtml, "", "Flyout must render nothing when zero handlers are wired");

		const openHtml = renderToStaticMarkup(
			React.createElement(CbctMeasurementFlyout, {
				handlers: partialHandlers,
				initialOpen: true,
			}),
		);
		assert.ok(openHtml.includes('data-testid="cbct-measure-item-distance"'));
		assert.ok(openHtml.includes('data-testid="cbct-measure-item-density-point"'));
		assert.ok(openHtml.includes('data-testid="cbct-measure-item-lesion-volume"'));
		assert.equal(openHtml.includes('data-testid="cbct-measure-item-area"'), false, "Unwired area item must not render");
		assert.equal(openHtml.includes('data-testid="cbct-measure-item-arrow-label"'), false, "Unwired arrow item must not render");
		assert.equal(openHtml.includes('data-testid="cbct-measure-item-ridge-width"'), false, "Unwired ridge width item must not render");
	});

	it("dispatches D/A/R/P/T/G/V hotkeys (EN + RU keycaps) and ignores editable targets, modifiers, and missing handlers", () => {
		const invoked: CbctMeasurementActionId[] = [];
		const allHandlers = {
			distance: () => invoked.push("distance"),
			angle: () => invoked.push("angle"),
			area: () => invoked.push("area"),
			density_point: () => invoked.push("density_point"),
			arrow_label: () => invoked.push("arrow_label"),
			ridge_width: () => invoked.push("ridge_width"),
			lesion_volume: () => invoked.push("lesion_volume"),
		};

		let closedCount = 0;
		const close = () => {
			closedCount += 1;
		};

		assert.equal(handleMeasurementFlyoutHotkey({ key: "d" }, allHandlers, close), "distance");
		assert.equal(handleMeasurementFlyoutHotkey({ key: "A" }, allHandlers, close), "angle");
		assert.equal(handleMeasurementFlyoutHotkey({ key: "r" }, allHandlers, close), "area");
		assert.equal(handleMeasurementFlyoutHotkey({ key: "p" }, allHandlers, close), "density_point");
		assert.equal(handleMeasurementFlyoutHotkey({ key: "t" }, allHandlers, close), "arrow_label");
		assert.equal(handleMeasurementFlyoutHotkey({ key: "g" }, allHandlers, close), "ridge_width");
		assert.equal(handleMeasurementFlyoutHotkey({ key: "v" }, allHandlers, close), "lesion_volume");
		assert.equal(handleMeasurementFlyoutHotkey({ key: "м" }, allHandlers, close), "lesion_volume");
		assert.equal(closedCount, 8);
		assert.deepEqual(invoked, [
			"distance",
			"angle",
			"area",
			"density_point",
			"arrow_label",
			"ridge_width",
			"lesion_volume",
			"lesion_volume",
		]);

		// Editable fields and modifier keys must be ignored
		assert.equal(
			handleMeasurementFlyoutHotkey({ key: "d", target: { tagName: "INPUT" } }, allHandlers, close),
			null,
		);
		assert.equal(
			handleMeasurementFlyoutHotkey({ key: "g", target: { tagName: "TEXTAREA" } }, allHandlers, close),
			null,
		);
		assert.equal(
			handleMeasurementFlyoutHotkey({ key: "v", target: { isContentEditable: true } }, allHandlers, close),
			null,
		);
		assert.equal(
			handleMeasurementFlyoutHotkey({ key: "p", ctrlKey: true }, allHandlers, close),
			null,
		);
		assert.equal(
			handleMeasurementFlyoutHotkey({ key: "a", metaKey: true }, allHandlers, close),
			null,
		);
		assert.equal(
			handleMeasurementFlyoutHotkey({ key: "r", altKey: true }, allHandlers, close),
			null,
		);
		// Missing handler must not trigger callback or close
		assert.equal(
			handleMeasurementFlyoutHotkey({ key: "r" }, { distance: () => {} }, close),
			null,
		);
		assert.equal(closedCount, 8);
	});

	it("shows С and П keycap badges directly on tool rail nav buttons", () => {
		const html = renderToStaticMarkup(
			React.createElement(CbctLeftDockNavGroup, {
				activeTool: "crosshair",
				onSelectTool: () => {},
			}),
		);
		assert.ok(html.includes(">С</kbd>"));
		assert.ok(html.includes(">П</kbd>"));
		assert.ok(html.includes("Окно и контраст (С)"));
		assert.ok(html.includes("Перемещение среза (П)"));
	});
});

describe("08AA-W5: CbctHotkeysStatusBar & CbctHeaderFileMenu", () => {
	it("formats saved time strictly in clinicTimezone across Moscow/Samara/Vladivostok and rejects invalid values", () => {
		const utcIso = "2026-12-29T06:04:00.000Z";
		assert.equal(formatStatusBarSavedTime(utcIso, "Europe/Moscow"), "09:04");
		assert.equal(formatStatusBarSavedTime(utcIso, "Europe/Samara"), "10:04");
		assert.equal(formatStatusBarSavedTime(utcIso, "Asia/Vladivostok"), "16:04");
		assert.equal(formatStatusBarSavedTime(null, "Europe/Moscow"), null);
		assert.equal(formatStatusBarSavedTime("not-a-date", "Europe/Moscow"), null);
	});

	it("renders honest missing HU dash (never 0 HU), local window scope override, and zero fake saved time", () => {
		const vol = makeReadyVolume();
		const noHuHtml = renderToStaticMarkup(
			React.createElement(CbctHotkeysStatusBar, {
				activeViewport: "axial",
				onToggleHelp: () => {},
				volume: vol,
				windowScope: "active",
				hasViewportWindowOverride: true,
				cursorReadout: { xMm: 1.5, yMm: -2.0, zMm: 0.0, hu: null },
			}),
		);
		assert.ok(noHuHtml.includes("x 1,5 · y -2,0 · z 0,0 мм · —"));
		assert.equal(noHuHtml.includes("0 HU"), false, "Missing HU must render dash, never 0 HU");
		assert.ok(noHuHtml.includes("только «Аксиальный срез»"));
		assert.equal(noHuHtml.includes("cbct-status-bar-saved-time"), false, "Must never fabricate saved time");

		const savedHtml = renderToStaticMarkup(
			React.createElement(CbctHotkeysStatusBar, {
				activeViewport: "coronal",
				onToggleHelp: () => {},
				volume: vol,
				lastSavedAtIso: "2026-12-29T06:04:00.000Z",
				clinicTimezone: "Asia/Vladivostok",
			}),
		);
		assert.ok(savedHtml.includes("сохранено 16:04"));
		assert.ok(savedHtml.includes("Окно, масштаб: все окна · с Alt одно окно"));
	});

	it("renders structured Файл portal menu with zero ellipses, zero dead buttons, and clean Russian groups", () => {
		const emptyHtml = renderToStaticMarkup(
			React.createElement(CbctHeaderFileMenu, {}),
		);
		assert.equal(emptyHtml, "", "File menu must not render when zero actions are passed");

		const openHtml = renderToStaticMarkup(
			React.createElement(CbctHeaderFileMenu, {
				hasVolume: true,
				initialOpen: true,
				onOpenDicomFolder: () => {},
				onOpenComparisonSplit: () => {},
				onCopySnapshotToClipboard: () => {},
				onCaptureReportShot: () => {},
				onExportBoneStl: () => {},
				onExportNiftiVolume: () => {},
				onExportPdfReport: () => {},
				onExportAnonymizedCopy: () => {},
			}),
		);
		assert.ok(openHtml.includes("Файл"));
		assert.ok(openHtml.includes("Вместе с этой КТ"));
		assert.ok(openHtml.includes("Экспорт"));
		assert.ok(openHtml.includes("Вторая КТ для сравнения"));
		assert.ok(openHtml.includes("Снимок окна в PNG"));
		assert.ok(openHtml.includes("Снимки для заключения"));
		assert.ok(openHtml.includes("Модель кости в STL"));
		assert.ok(openHtml.includes("Объём в NIfTI (.nii)"));
		assert.ok(openHtml.includes("Копия КТ без имени"));
		assert.equal(openHtml.includes("..."), false, "Menu labels must not contain ASCII ellipsis");
		assert.equal(openHtml.includes("…"), false, "Menu labels must not contain Unicode ellipsis");
		assert.equal(openHtml.includes("cbct-file-open-zip-btn"), false, "Unwired ZIP action must not render");
		assert.equal(/\bdisabled(?:=""|="disabled")?(?=[\s>])/.test(openHtml), false);
	});
});
