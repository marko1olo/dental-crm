import "../../../../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CbctContrastPopover, formatSlabModeLabel } from "../CbctContrastPopover.js";

describe("CbctContrastPopover & formatSlabModeLabel", () => {
	it("maps every SlabProjectionMode to a clean Russian clinical label", () => {
		assert.equal(formatSlabModeLabel("single"), "Тонкий");
		assert.equal(formatSlabModeLabel("average"), "Мягкий");
		assert.equal(formatSlabModeLabel("sum"), "Сумма");
		assert.equal(formatSlabModeLabel("minip"), "Воздушный");
		assert.equal(formatSlabModeLabel("mip"), "MIP");
	});

	it("renders presets, slab modes, and sliders when open and returns empty markup when closed", () => {
		const closedHtml = renderToStaticMarkup(
			React.createElement(CbctContrastPopover, {
				isOpen: false,
				windowWidth: 4025,
				windowLevel: 525,
				slabThicknessMm: 1.0,
				slabMode: "single",
			}),
		);
		assert.equal(closedHtml, "");

		const openHtml = renderToStaticMarkup(
			React.createElement(CbctContrastPopover, {
				isOpen: true,
				windowWidth: 4025,
				windowLevel: 525,
				slabThicknessMm: 2.0,
				slabMode: "sum",
				onChangeSlabMode: () => {},
				onChangeSlabThicknessMm: () => {},
				onChangeWindowWidth: () => {},
				onChangeWindowLevel: () => {},
			}),
		);
		assert.ok(openHtml.includes('data-testid="cbct-contrast-controls-popover"'));
		assert.ok(openHtml.includes('data-testid="cbct-header-slab-mode-single"'));
		assert.ok(openHtml.includes('data-testid="cbct-header-slab-mode-average"'));
		assert.ok(openHtml.includes('data-testid="cbct-header-slab-mode-mip"'));
		assert.ok(openHtml.includes('data-testid="cbct-header-slab-mode-sum"'));
		assert.ok(openHtml.includes("Настройка яркости и контраста"));
	});
});
