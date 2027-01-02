import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { WheelerToothArch } from "../WheelerToothArch";
import { OdontogramActiveViewSlot } from "../OdontogramActiveViewSlot";
import { OdontogramQuickBar } from "../OdontogramQuickBar";
import { OdontogramStampPalette } from "../OdontogramStampPalette";
import { useOdontogram3dDisplayStore } from "../gate0/hybrid3d";

describe("V3-F10A: Odontogram Wheeler Geometry, <=2 Toolbars, Single Norm & Neutral Stamps (6Г)", () => {
	it("1. Renders tight proportional Wheeler arch geometry with zero quadrant gaps and SVG pointer-events isolation", () => {
		const html = renderToStaticMarkup(
			React.createElement(WheelerToothArch, {
				selectedTeeth: [11, 41],
				showWisdomTeeth: true,
			}),
		);

		assert.ok(html.includes('data-testid="quadrant-1"'));
		assert.ok(html.includes('class="flex items-start gap-0"'), "Quadrant rows must use gap-0 without 15-25px chasms");
		assert.ok(html.includes("pointer-events-none flex items-center justify-center overflow-visible"));
		assert.ok(html.includes("w-[32px]"), "Lower incisor must use tight 32px anatomical column");
		assert.ok(html.includes("w-[42px]"), "Upper central incisor must use 42px anatomical column");
		assert.ok(html.includes("w-[46px]"), "Premolar must use 46px anatomical column");
		assert.ok(html.includes("w-[56px]"), "Molar must use 56px anatomical column");
		assert.ok(html.includes('data-testid="btn-arch-view-options"'), "Occlusal midline must use single compact Вид popover trigger");
		assert.equal(html.includes('data-testid="mobile-arch-controls-bar"'), false, "Mobile arch controls bar must stay collapsed out of vertical stack");
		assert.equal(html.includes('data-testid="btn-render-mode-raster3d"'), false, "3D/Vector segmented must stay tucked inside Вид popover");
		assert.equal(html.includes('data-testid="btn-perspective-doctor"'), false, "Perspective segmented must stay tucked inside Вид popover");
	});

	it("2. Enforces strictly ONE physiological norm button across OdontogramQuickBar & QuickActions dropdown", () => {
		const html = renderToStaticMarkup(
			React.createElement(OdontogramQuickBar, {
				activeMode: "anatomical_svg",
				handleModeSwitch: () => {},
				onQuickStateChange: () => {},
				handleMarkIntactDentition: () => {},
				handleMarkWisdomTeethMissing: () => {},
				handleBatchSelectGroup: () => {},
				setActiveJawModalTarget: () => {},
				setIsLiveInvoiceOpen: () => {},
				isLiveInvoiceOpen: false,
				isPediatricEffective: false,
				ADULT_Q1: [18, 17, 16, 15, 14, 13, 12, 11],
				ADULT_Q2: [21, 22, 23, 24, 25, 26, 27, 28],
				ADULT_Q3: [31, 32, 33, 34, 35, 36, 37, 38],
				ADULT_Q4: [48, 47, 46, 45, 44, 43, 42, 41],
				ADULT_FRONT: [13, 12, 11, 21, 22, 23, 43, 42, 41, 31, 32, 33],
				PEDIATRIC_Q5: [55, 54, 53, 52, 51],
				PEDIATRIC_Q6: [61, 62, 63, 64, 65],
				PEDIATRIC_Q7: [71, 72, 73, 74, 75],
				PEDIATRIC_Q8: [85, 84, 83, 82, 81],
				PEDIATRIC_FRONT: [53, 52, 51, 61, 62, 63, 83, 82, 81, 71, 72, 73],
				pediatricMode: false,
				onDentitionModeChange: () => {},
				onOpenAssistant: () => {},
				onSyncAllToDiary: () => {},
				onToggleVoiceDictation: () => {},
				isVoiceListening: false,
				activeStampTool: null,
				selectedTeeth: [],
			}),
		);

		const normMatches = html.match(/data-testid="mark-intact-dentition-btn"/g) ?? [];
		assert.equal(normMatches.length, 1, "Must have strictly 1 physiological norm button");
		assert.equal(html.includes("mark-intact-dentition-dropdown-btn"), false, "No duplicate norm button in dropdown");
		assert.ok(html.includes('data-testid="mobile-odontogram-mode-select"'), "Mobile Strip 1 must render compact mode select");
		assert.ok(html.includes('data-testid="mobile-odontogram-dentition-select"'), "Mobile Strip 1 must render compact dentition select");
		assert.ok(html.includes('data-testid="mobile-btn-arch-view-options"'), "Mobile Strip 1 must expose Вид options trigger with distinct testId");
		assert.equal(html.includes('data-testid="btn-arch-view-options"'), false, "QuickBar mobile trigger must not duplicate WheelerToothArch desktop trigger testId");
	});

	it("3. Renders neutral Secondary stamp pills with 8px semantic dots, zero rainbow CSS modifiers, and FAB clearance", () => {
		const paletteHtml = renderToStaticMarkup(
			React.createElement(OdontogramStampPalette, {
				activeStampTool: null,
				setActiveStampTool: () => {},
				handleQuickTriggerState: () => {},
			}),
		);

		assert.ok(paletteHtml.includes("w-2 h-2 rounded-full"), "Stamp buttons must use 8px semantic dots");
		assert.ok(paletteHtml.includes("md:pr-44"), "Bottom stamp palette must preserve right clearance for AI FAB");
		assert.equal(paletteHtml.includes("odontogram-stamp-tool-btn--caries"), false, "Rainbow style classes must be purged");
		assert.equal(paletteHtml.includes("odontogram-stamp-tool-btn--pulpitis"), false, "Rainbow style classes must be purged");

		const slotHtml = renderToStaticMarkup(
			React.createElement(OdontogramActiveViewSlot, {
				activeMode: "anatomical_svg",
				sharedViewProps: { teethData: [] },
				showPulpAndCanals: true,
				onQuickStateChange: () => {},
				activeStampTool: null,
				setActiveStampTool: () => {},
				handleQuickTriggerState: () => {},
				selectedTeeth: [],
				isLiveInvoiceOpen: false,
				setIsLiveInvoiceOpen: () => {},
				teethData: [],
			}),
		);

		assert.ok(slotHtml.includes("Ещё (+11)"), "Compact palette should show 4 core stamps + Ещё (+11)");
		assert.equal(slotHtml.includes('data-testid="quick-trigger-implant-btn"'), false, "Compact palette keeps secondary stamps behind Ещё");
		assert.ok(slotHtml.includes("16 кариес, 25 пломба или 16к 25п 36о"));
		assert.equal(slotHtml.includes("Быстрые статусы:"), false, "Quick statuses label must not have trailing colon");
		assert.ok(slotHtml.includes("Быстрые статусы"), "Quick statuses label must remain visible");
		assert.equal(slotHtml.includes("Например: 16 кариес"), false, "Desktop placeholder must omit verbose prefix/parens");
		const quickInputIdx = slotHtml.indexOf('data-testid="odontogram-quick-text-input"');
		const stampPaletteIdx = slotHtml.indexOf('data-testid="odontogram-stamp-palette"');
		assert.ok(quickInputIdx > 0 && stampPaletteIdx > 0, "Both console sections must render");
		assert.ok(quickInputIdx < stampPaletteIdx, "QuickTextInput must sit above StampPalette so AI FAB never overlaps Применить к формуле");
		assert.equal(slotHtml.includes("max-md:flex-nowrap max-md:overflow-x-auto"), false, "Mobile quick statuses must wrap instead of clipping Ещё");
		assert.ok(slotHtml.includes("flex flex-wrap items-center gap-1.5"), "Quick statuses row must use flex-wrap");
		assert.ok(slotHtml.includes("max-md:pl-3"), "Mobile quick input must reclaim left icon padding when icon is hidden");
		assert.ok(slotHtml.includes("max-md:hidden"), "Quick input keyboard icon must hide on mobile to prevent placeholder clipping");
	});

	it("4. Syncs odontogram perspective through useOdontogram3dDisplayStore", () => {
		const store = useOdontogram3dDisplayStore.getState();
		const prev = store.perspective;
		try {
			store.setPerspective("patient");
			const updated = useOdontogram3dDisplayStore.getState().perspective;
			assert.equal(updated, "patient");
			const html = renderToStaticMarkup(
				React.createElement(WheelerToothArch, {
					selectedTeeth: [],
					showWisdomTeeth: true,
					perspective: updated,
				}),
			);
			assert.ok(html.includes('data-perspective="patient"'));
			useOdontogram3dDisplayStore.getState().togglePerspective();
			assert.equal(useOdontogram3dDisplayStore.getState().perspective, "doctor");
		} finally {
			useOdontogram3dDisplayStore.getState().setPerspective(prev);
		}
	});
});
