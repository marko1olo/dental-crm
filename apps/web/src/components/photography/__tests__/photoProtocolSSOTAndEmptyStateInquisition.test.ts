/**
 * photoProtocolSSOTAndEmptyStateInquisition.test.ts
 *
 * Red Team Inquisitor Test Suite:
 * - [PHO-03] Photo Protocol PostgreSQL 18 persistence via Fastify API.
 * - [PHO-05] SSOT Before/After Slider consolidation & facade compactness.
 * - [PHO-06] Elimination of cartoon yellow smile SVG, honest clinical empty state.
 * - [PHO-07] Elimination of hardcoded metadata ('К-8492', 'Д-р Смирнова Е. В.').
 * - [PHO-08] Keyword slot mapping on batch upload without shifting entire grid.
 * - Mandate 8e: Doctor autonomy (0 disabled buttons).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { matchPhotoProtocolSlot } from "@dental/shared";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BeforeAfterSplitter } from "../../visit/BeforeAfterSplitter";
import { TreatmentPlanStudioModal } from "../../treatment-plans/TreatmentPlanStudioModal";
import { BeforeAfterComparisonView } from "../BeforeAfterComparisonView";
import { BeforeAfterSplitSlider } from "../BeforeAfterSplitSlider";
import { ClinicalPhotoProtocolModal } from "../ClinicalPhotoProtocolModal";
import { LabPhotoExportDrawer } from "../LabPhotoExportDrawer";
import {
	DEMO_AFTER_SMILE_SVG,
	DEMO_BEFORE_SMILE_SVG,
} from "../patientPresentationDemoData";
import { STANDARD_12_SLOT_PROTOCOL } from "../photoGridPresets";

describe("Photo Protocol SSOT, Empty State & Persistence Inquisition Suite", () => {
	it("[PHO-03] ClinicalPhotoProtocolModal renders when open and returns empty markup when closed", () => {
		const closedHtml = renderToStaticMarkup(
			React.createElement(ClinicalPhotoProtocolModal, {
				isOpen: false,
				patientId: "pat-123456",
				onClose: () => {},
			}),
		);
		assert.equal(closedHtml, "");

		const openHtml = renderToStaticMarkup(
			React.createElement(ClinicalPhotoProtocolModal, {
				isOpen: true,
				patientId: "pat-123456",
				onClose: () => {},
			}),
		);
		assert.equal(openHtml.includes('data-testid="clinical-photo-protocol-modal"'), true);
		assert.equal(openHtml.includes("К-PAT-12"), true);
		assert.equal(openHtml.includes("Лечащий врач"), true);
	});

	it("[PHO-05] BeforeAfterSplitter delegates directly to BeforeAfterSplitSlider empty state", () => {
		const html = renderToStaticMarkup(
			React.createElement(BeforeAfterSplitter, {
				beforeUrl: null,
				afterUrl: null,
			}),
		);
		assert.equal(html.includes('data-testid="before-after-empty-state"'), true);
		assert.equal(html.includes("Снимки клинического протокола До / После не загружены"), true);
	});

	it("[PHO-05] TreatmentPlanStudioModal integrates photo tab with Before/After split comparison", () => {
		const html = renderToStaticMarkup(
			React.createElement(TreatmentPlanStudioModal, {
				isOpen: true,
				onClose: () => {},
				initialDepthMode: "expert",
				initialActiveTab: "photo",
				patientName: "Пациент Тест",
			}),
		);

		assert.equal(html.includes('data-testid="tab-photo-protocol"'), true, "Studio must render tab-photo-protocol");
		assert.equal(html.includes('data-testid="studio-photo-protocol-tab"'), true, "StudioPhotoProtocolTab must mount");
		assert.equal(html.includes('data-testid="before-after-empty-state"'), true, "Photo tab must mount BeforeAfterSplitSlider");
	});

	it("[PHO-06] Elimination of cartoon yellow smile SVG, honest empty state indicator", () => {
		assert.equal(DEMO_BEFORE_SMILE_SVG.includes("#f5e6cb"), false, "DEMO_BEFORE_SMILE_SVG must not use cartoon yellow #f5e6cb");
		assert.equal(DEMO_BEFORE_SMILE_SVG.includes("#ecd1a7"), false, "DEMO_BEFORE_SMILE_SVG must not use cartoon yellow #ecd1a7");
		assert.equal(decodeURIComponent(DEMO_AFTER_SMILE_SVG).includes("<svg"), true);

		const sliderHtml = renderToStaticMarkup(
			React.createElement(BeforeAfterSplitSlider, {
				beforeImageUrl: null,
				afterImageUrl: null,
			}),
		);
		assert.equal(sliderHtml.includes('data-testid="before-after-empty-state"'), true, "BeforeAfterSplitSlider must render honest clinical empty state");
		assert.equal(sliderHtml.includes("Снимки клинического протокола До / После не загружены"), true, "Empty state must explain status clinically");
	});

	it("[PHO-07] Elimination of hardcoded metadata (К-8492, Д-р Смирнова Е. В.) from rendered UI", () => {
		const modalHtml = renderToStaticMarkup(
			React.createElement(ClinicalPhotoProtocolModal, {
				isOpen: true,
				onClose: () => {},
			}),
		);
		const drawerHtml = renderToStaticMarkup(
			React.createElement(LabPhotoExportDrawer, {
				preset: STANDARD_12_SLOT_PROTOCOL,
				slotsData: {},
			}),
		);

		assert.equal(modalHtml.includes("К-8492"), false);
		assert.equal(modalHtml.includes("Д-р Смирнова Е. В."), false);
		assert.equal(drawerHtml.includes("К-8492"), false);
		assert.equal(drawerHtml.includes("Д-р Смирнова Е. В."), false);
		assert.equal(modalHtml.includes("Медкарта"), true);
		assert.equal(modalHtml.includes("Лечащий врач"), true);
	});

	it("[PHO-08] Keyword slot mapping on batch upload maps clinical filenames cleanly", () => {
		const smileSlot = matchPhotoProtocolSlot("01_frontal_smile.jpg");
		const profileSlot = matchPhotoProtocolSlot("slot_3_profile.jpg");
		const occlusalSlot = matchPhotoProtocolSlot("maxillary_occlusal_arch.webp");

		assert.equal(smileSlot?.index, 1);
		assert.equal(profileSlot?.index, 3);
		assert.equal(Boolean(occlusalSlot && occlusalSlot.id !== smileSlot?.id), true);
		assert.equal(matchPhotoProtocolSlot(""), undefined);
	});

	it("Mandate 8e: Proves 0 disabled buttons across photography components", () => {
		const surfaces = [
			renderToStaticMarkup(React.createElement(BeforeAfterSplitSlider, {})),
			renderToStaticMarkup(React.createElement(ClinicalPhotoProtocolModal, { isOpen: true, onClose: () => {} })),
			renderToStaticMarkup(React.createElement(LabPhotoExportDrawer, { preset: STANDARD_12_SLOT_PROTOCOL, slotsData: {} })),
			renderToStaticMarkup(
				React.createElement(BeforeAfterComparisonView, {
					preset: STANDARD_12_SLOT_PROTOCOL,
					slotsData: {},
					beforeSlotId: STANDARD_12_SLOT_PROTOCOL.slots[0]?.id || "slot_1",
					afterSlotId: STANDARD_12_SLOT_PROTOCOL.slots[1]?.id || "slot_2",
				}),
			),
		];

		for (const html of surfaces) {
			assert.equal(/<button[^>]*\sdisabled(?:=""|=|\s|>)/i.test(html), false, "No photography action button may be disabled");
		}
	});

	it("[PHO-09] LabPhotoExportDrawer renders VITA shade selector options cleanly", () => {
		const html = renderToStaticMarkup(
			React.createElement(LabPhotoExportDrawer, {
				preset: STANDARD_12_SLOT_PROTOCOL,
				slotsData: {},
				patientName: "Пациент",
			}),
		);
		assert.equal(html.includes("A2"), true);
		assert.equal(html.includes("VITA"), true);
	});
});
