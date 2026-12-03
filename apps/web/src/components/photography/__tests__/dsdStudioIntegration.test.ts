import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { calculateWheelerToothMetrics } from "@dental/shared";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { VisitDiaryPhotoActionsToolbar } from "../../visit/photoUpload/VisitDiaryPhotoActionsToolbar";
import { VisitDiaryPhotoThumbnailGrid } from "../../visit/photoUpload/VisitDiaryPhotoThumbnailGrid";
import {
	ClinicalPhotoProtocolModal,
	DEFAULT_CLINICAL_SMILE_PHOTO,
	DEFAULT_DSD_CALIBRATION,
	DEFAULT_DSD_LANDMARKS,
	DsdAestheticStudioModal,
	DsdCanvasOverlay,
	DsdMetricsSidebar,
} from "../index";

describe("Digital Smile Design (DSD) Studio Integration Suite [PHO-02..05]", () => {
	test("1. Wheeler 2.5D Proportions & Calibration Math", () => {
		const mmPerPx = 0.089;
		const metrics = calculateWheelerToothMetrics(380, 110, mmPerPx);

		assert.equal(Array.isArray(metrics), true, "Metrics must be computed as an array");
		assert.equal(metrics.length, 6, "Must compute metrics for 6 anterior teeth (13..23)");

		const central11 = metrics.find((m) => m.toothFdi === 11);
		const lateral12 = metrics.find((m) => m.toothFdi === 12);
		const canine13 = metrics.find((m) => m.toothFdi === 13);

		assert.ok(central11, "Tooth 11 must be present");
		assert.ok(lateral12, "Tooth 12 must be present");
		assert.ok(canine13, "Tooth 13 must be present");

		const goldenRatio = central11.widthMm / lateral12.widthMm;
		assert.equal(
			Math.abs(goldenRatio - 1.618) < 0.1,
			true,
			`Golden ratio must approximate 1.618, got: ${goldenRatio}`,
		);

		const lateralToCanineRatio = lateral12.widthMm / canine13.widthMm;
		assert.equal(
			Math.abs(lateralToCanineRatio - 1.618) < 0.1,
			true,
			`Lateral to canine ratio must approximate 1.618, got: ${lateralToCanineRatio}`,
		);
	});

	test("2. Anti-Orphan Verification (Mandate 8aq): photography index exports and renders DSD overlay & sidebar", () => {
		assert.equal(typeof DsdAestheticStudioModal, "function");
		assert.equal(typeof ClinicalPhotoProtocolModal, "function");

		const overlayHtml = renderToStaticMarkup(
			React.createElement(DsdCanvasOverlay, {
				imageUrl: "data:image/png;base64,iVBORw0KGgo=",
				guides: {
					bipupillary: true,
					midline: true,
					smileArc: true,
					goldenRatio: true,
					calibration: true,
				},
				landmarks: DEFAULT_DSD_LANDMARKS,
				calibration: DEFAULT_DSD_CALIBRATION,
				rotationDegrees: 0,
				onLandmarksChange: () => {},
				onCalibrationChange: () => {},
			}),
		);
		assert.equal(overlayHtml.includes("<svg"), true, "DsdCanvasOverlay must render interactive SVG landmarks");

		const protocolHtml = renderToStaticMarkup(
			React.createElement(ClinicalPhotoProtocolModal, {
				isOpen: true,
				onClose: () => {},
			}),
		);
		assert.equal(protocolHtml.includes('data-testid="clinical-photo-protocol-modal"'), true);
	});

	test("3. Visit Diary Photo Upload Integration (Mandate 8aq & Chairside Workflow)", () => {
		const toolbarHtml = renderToStaticMarkup(
			React.createElement(VisitDiaryPhotoActionsToolbar, {
				isLocked: false,
				diaryId: "diary-1",
				attachmentsCount: 1,
				isUploading: false,
				onCameraOpen: () => {},
				onBeforeAfterOpen: () => {},
				onFileInputChange: () => {},
				onDsdOpen: () => {},
			}),
		);
		assert.equal(toolbarHtml.includes("DSD Эстетика"), true, "VisitDiaryPhotoActionsToolbar must render DSD Эстетика trigger");

		const gridHtml = renderToStaticMarkup(
			React.createElement(VisitDiaryPhotoThumbnailGrid, {
				attachments: [{ id: "att-1", url: "https://example.com/smile.jpg", name: "smile.jpg" }],
				photoObjectUrls: { "att-1": "https://example.com/smile.jpg" },
				unreadablePhotoIds: [],
				loadState: { phase: "ready" },
				selectedPrintIds: new Set<string>(),
				isLocked: false,
				diaryId: "diary-1",
				zoomPhoto: null,
				onZoomChange: () => {},
				onTogglePrint: () => {},
				onDeletePhoto: () => {},
				onReload: () => {},
				onDsdPhotoOpen: () => {},
			}),
		);
		assert.equal(gridHtml.includes("btn-dsd-photo-att-1"), true, "Thumbnail grid must render DSD button per photo");
	});

	test("4. Honest Empty State & Closed SSR Handling in DsdAestheticStudioModal", () => {
		assert.equal(DEFAULT_CLINICAL_SMILE_PHOTO, "", "Default clinical smile photo must remain honest empty string");
		const ssrStudioHtml = renderToStaticMarkup(
			React.createElement(DsdAestheticStudioModal, {
				isOpen: true,
				onClose: () => {},
			}),
		);
		assert.equal(ssrStudioHtml, "", "Portal studio returns empty markup outside browser document");
	});

	test("5. Touch Target & Apple HIG Standards (>= 44x44px and Single Primary CTA in DsdMetricsSidebar)", () => {
		const sidebarHtml = renderToStaticMarkup(
			React.createElement(DsdMetricsSidebar, {
				landmarks: DEFAULT_DSD_LANDMARKS,
				calibration: DEFAULT_DSD_CALIBRATION,
				guides: {
					bipupillary: true,
					midline: true,
					smileArc: true,
					goldenRatio: true,
					calibration: true,
				},
				rotationDegrees: 0,
				onToggleGuide: () => {},
				onRotatePhoto: () => {},
				onAutoLevel: () => {},
				onApplyToTreatmentPlanAndLab: () => {},
				onResetToNorm: () => {},
			}),
		);

		assert.equal(sidebarHtml.includes('data-testid="btn-apply-dsd-to-plan-and-lab"'), true);
		assert.equal(sidebarHtml.includes("min-h-[44px]"), true, "Sidebar Primary CTA button must have min-h-[44px]");
		assert.equal(sidebarHtml.includes("bg-[var(--primary)]") || sidebarHtml.includes("bg-[var(--primary,#0d9488)]"), true, "Primary CTA must use brand primary token");
		assert.equal(sidebarHtml.includes("Применить к плану лечения и ЗТЛ"), true);
	});
});
