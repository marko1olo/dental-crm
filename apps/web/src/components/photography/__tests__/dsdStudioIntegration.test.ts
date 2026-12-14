import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { calculateWheelerToothMetrics } from "@dental/shared";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { VisitDiaryPhotoActionsToolbar } from "../../visit/photoUpload/VisitDiaryPhotoActionsToolbar";
import { VisitDiaryPhotoThumbnailGrid } from "../../visit/photoUpload/VisitDiaryPhotoThumbnailGrid";
import { ClinicalPhotoProtocolHeader } from "../ClinicalPhotoProtocolHeader";
import {
	BeforeAfterSplitSlider,
	ClinicalPhotoProtocolModal,
	DEFAULT_CLINICAL_SMILE_PHOTO,
	DEFAULT_DSD_CALIBRATION,
	DEFAULT_DSD_LANDMARKS,
	DsdAestheticStudioModal,
	DsdCanvasOverlay,
	DsdMetricsSidebar,
	INTRAORAL_DSD_CALIBRATION,
	INTRAORAL_DSD_LANDMARKS,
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

	test("6. Intraoral DSD Guard: hides interpupillary line & facial tilt controls when showInterpupillary=false / isIntraoralMode=true", () => {
		const portraitOverlayHtml = renderToStaticMarkup(
			React.createElement(DsdCanvasOverlay, {
				imageUrl: "data:image/png;base64,iVBORw0KGgo=",
				guides: {
					bipupillary: true,
					midline: true,
					smileArc: true,
					goldenRatio: true,
					calibration: true,
				},
				showInterpupillary: true,
				landmarks: DEFAULT_DSD_LANDMARKS,
				calibration: DEFAULT_DSD_CALIBRATION,
				rotationDegrees: 0,
				onLandmarksChange: () => {},
				onCalibrationChange: () => {},
			}),
		);
		assert.equal(portraitOverlayHtml.includes("Зрачки:"), true, "Portrait mode must render interpupillary degree badge");
		assert.equal(portraitOverlayHtml.includes('class="dsd-guide-bipupillary"'), true);

		const intraoralOverlayHtml = renderToStaticMarkup(
			React.createElement(DsdCanvasOverlay, {
				imageUrl: "data:image/png;base64,iVBORw0KGgo=",
				guides: {
					bipupillary: true,
					midline: true,
					smileArc: true,
					goldenRatio: true,
					calibration: true,
				},
				showInterpupillary: false,
				landmarks: INTRAORAL_DSD_LANDMARKS,
				calibration: INTRAORAL_DSD_CALIBRATION,
				rotationDegrees: 0,
				onLandmarksChange: () => {},
				onCalibrationChange: () => {},
			}),
		);
		assert.equal(intraoralOverlayHtml.includes("Зрачки:"), false, "Intraoral DSD must NEVER render Зрачки label");
		assert.equal(intraoralOverlayHtml.includes('class="dsd-guide-bipupillary"'), false, "Intraoral DSD must NEVER render bipupillary line");
		assert.equal(intraoralOverlayHtml.includes('class="dsd-guide-midline"'), true, "Intraoral DSD keeps dental midline");
		assert.equal(intraoralOverlayHtml.includes('class="dsd-guide-golden-ratio"'), true, "Intraoral DSD keeps teeth proportion template");

		const intraoralSidebarHtml = renderToStaticMarkup(
			React.createElement(DsdMetricsSidebar, {
				landmarks: INTRAORAL_DSD_LANDMARKS,
				calibration: INTRAORAL_DSD_CALIBRATION,
				guides: {
					bipupillary: false,
					midline: true,
					smileArc: true,
					goldenRatio: true,
					calibration: true,
				},
				isIntraoralMode: true,
				rotationDegrees: 0,
				onToggleGuide: () => {},
				onRotatePhoto: () => {},
				onAutoLevel: () => {},
				onApplyToTreatmentPlanAndLab: () => {},
				onResetToNorm: () => {},
			}),
		);
		assert.equal(intraoralSidebarHtml.includes("Зрачковая линия"), false, "Intraoral sidebar hides Зрачковая линия toggle");
		assert.equal(intraoralSidebarHtml.includes("Выровнять по зрачкам"), false, "Intraoral sidebar hides Выровнять по зрачкам action");
		assert.equal(intraoralSidebarHtml.includes("Зрачковый крен"), false, "Intraoral sidebar hides Зрачковый крен card");
		assert.equal(intraoralSidebarHtml.includes("Интраоральный кадр"), true, "Intraoral sidebar informs doctor that facial pupil axis is disabled");

		const emptySidebarHtml = renderToStaticMarkup(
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
				hasPhoto: false,
				isIntraoralMode: false,
				rotationDegrees: 0,
				onToggleGuide: () => {},
				onRotatePhoto: () => {},
				onAutoLevel: () => {},
				onApplyToTreatmentPlanAndLab: () => {},
				onResetToNorm: () => {},
			}),
		);
		assert.equal(emptySidebarHtml.includes("Зрачковая линия"), false, "Empty DSD sidebar must not show active pupil guide toggle");
		assert.equal(emptySidebarHtml.includes("Выровнять по зрачкам"), false, "Empty DSD sidebar must not show pupil alignment button");
	});

	test("7. Before/After Split Clip Isolation & Mobile Header Doctor Name Integrity", () => {
		const splitHtml = renderToStaticMarkup(
			React.createElement(BeforeAfterSplitSlider, {
				beforeImageUrl: "https://example.com/before.png",
				afterImageUrl: "https://example.com/after.png",
				beforeLabel: "Окклюзия фронт",
				afterLabel: "Правый боковой",
				sliderPosition: 50,
			}),
		);
		assert.equal(splitHtml.includes("polygon(0% 0%, 50% 0%, 50% 100%, 0% 100%)"), true, "Before layer must be clipped strictly to 0..split%");
		assert.equal(splitHtml.includes("polygon(50% 0%, 100% 0%, 100% 100%, 50% 100%)"), true, "After layer must be clipped strictly to split..100%");
		assert.equal(splitHtml.includes('loading="lazy"'), false, "Active split images must paint immediately without lazy delay");

		const headerHtml = renderToStaticMarkup(
			React.createElement(ClinicalPhotoProtocolHeader, {
				patientName: "Кузнецов Михаил Викторович",
				patientCardNumber: "ЭМК-01",
				doctorName: "Лечащий врач",
				clinicName: "DENTE",
				activeViewMode: "grid",
				setActiveViewMode: () => {},
				slotsData: {},
				activePresetId: "express_6_monitoring",
				onSaveProtocol: () => {},
				onClose: () => {},
			}),
		);
		assert.equal(headerHtml.includes("Лечащий в."), false, "Header must never truncate role label to Лечащий в.");
	});
});
