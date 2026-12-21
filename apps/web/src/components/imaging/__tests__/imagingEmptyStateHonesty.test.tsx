import "../../../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ImagingEmptyStateStage } from "../ImagingEmptyStateStage.js";
import { ImagingStageButtons } from "../stage/ImagingStageButtons.js";
import { ImagingHeader } from "../ImagingHeader.js";
import { ImagingStudyListEmptyState } from "../ImagingStudyListEmptyState.js";
import { MobileRvgPlaceholder } from "../../radiology/mobileViewer/MobileRvgPlaceholder.js";
import { ImagingDesktopWorkspace } from "../../../views/imagingViewModules/ImagingDesktopWorkspace.js";
import { defaultImagingViewerState } from "../../../constants/imagingConstants.js";

describe("009 ImagingView empty state, single Primary CTA & copy hygiene", () => {
	it("1. ImagingEmptyStateStage renders honest empty state without patient and with patient", () => {
		const noPatientHtml = renderToStaticMarkup(
			React.createElement(ImagingEmptyStateStage, {
				activePatient: null,
				onPickFiles: () => {},
				onPickFolder: () => {},
				onOpenRvgCapture: () => {},
				onCaptureCamera: () => {},
			}),
		);
		assert.ok(noPatientHtml.includes("Пациент не выбран"));
		assert.ok(noPatientHtml.includes("Загрузить снимок"));
		assert.ok(noPatientHtml.includes("Открыть 3D-снимок КЛКТ"));
		assert.ok(noPatientHtml.includes("Сделать прицельный снимок"));
		assert.ok(noPatientHtml.includes("Фото с камеры"));
		assert.ok(!noPatientHtml.includes("animate-pulse"));
		assert.ok(!noPatientHtml.includes("DICOMweb"));
		assert.ok(!noPatientHtml.includes("PACS"));

		const withPatientHtml = renderToStaticMarkup(
			React.createElement(ImagingEmptyStateStage, {
				activePatient: { id: "p-1", fullName: "Смирнова Екатерина" },
				onPickFiles: () => {},
			}),
		);
		assert.ok(withPatientHtml.includes("У пациента пока нет снимков"));
		assert.ok(withPatientHtml.includes("Смирнова Екатерина"));
		assert.ok(!withPatientHtml.includes("animate-pulse"));
	});

	it("2. ImagingStageButtons renders exactly 1 Primary CTA and remaining Secondary actions", () => {
		const html = renderToStaticMarkup(
			React.createElement(ImagingStageButtons, {
				onPickFiles: () => {},
				onPickFolder: () => {},
				onOpenRvgCapture: () => {},
				onCaptureCamera: () => {},
			}),
		);
		const primaryMatches = html.match(/bg-\[var\(--primary\)\]/g) ?? [];
		assert.equal(primaryMatches.length, 1);
		assert.ok(html.includes('data-testid="btn-empty-state-upload-xray"'));
		assert.equal(/<button[^>]*\sdisabled(?:=""|\s|>)/.test(html), false);
	});

	it("3. ImagingHeader suppresses duplicate actions & filter tabs in empty workspace, and shows them when studies exist", () => {
		const emptyHtml = renderToStaticMarkup(
			React.createElement(ImagingHeader, {
				activePatient: { id: "p-1", fullName: "Орлов Алексей Викторович" },
				activeImagingStudies: [],
				onPickFolder: () => {},
				onPickFiles: () => {},
				onCaptureCamera: () => {},
				onOpenCbctStudio: () => {},
				onOpenPanoramic: () => {},
				onOpenRadiologyModule: () => {},
				onOpenRvgCapture: () => {},
				setImagingKindFilter: () => {},
				showPrimaryUploadCta: false,
				isEmptyWorkspace: true,
			}),
		);
		assert.equal(emptyHtml.includes('data-testid="imaging-pick-dicom-files"'), false);
		assert.equal(emptyHtml.includes('data-testid="imaging-open-3d-mpr"'), false);
		assert.equal(emptyHtml.includes('data-testid="imaging-rvg-capture-btn"'), false);
		assert.equal(emptyHtml.includes('role="tablist"'), false);
		assert.ok(emptyHtml.includes('data-testid="imaging-more-menu-btn"'));

		const populatedHtml = renderToStaticMarkup(
			React.createElement(ImagingHeader, {
				activePatient: { id: "p-1", fullName: "Орлов Алексей Викторович" },
				activeImagingStudies: [
					{ id: "s-1", title: "Прицельный #36", kind: "periapical" },
				],
				onPickFolder: () => {},
				onPickFiles: () => {},
				onCaptureCamera: () => {},
				onOpenCbctStudio: () => {},
				onOpenPanoramic: () => {},
				onOpenRadiologyModule: () => {},
				onOpenRvgCapture: () => {},
				setImagingKindFilter: () => {},
				showPrimaryUploadCta: true,
				isEmptyWorkspace: false,
			}),
		);
		assert.equal(populatedHtml.includes('data-testid="imaging-pick-dicom-files"'), true);
		assert.ok(populatedHtml.includes("3D КТ"));
		assert.ok(populatedHtml.includes("Захват RVG"));
		assert.ok(populatedHtml.includes("Панорама"));
		assert.equal(populatedHtml.includes("ОПТГ"), false);
	});

	it("4. ImagingStudyListEmptyState and MobileRvgPlaceholder render honest copy without DICOM or dev-jargon", () => {
		const listHtml = renderToStaticMarkup(
			React.createElement(ImagingStudyListEmptyState, {
				activePatient: { fullName: "Смирнова Екатерина Васильевна" },
				activeImagingStudies: [],
				effectiveToothFilter: "all",
				imagingKindFilter: "all",
				imagingKindLabels: {},
				onClearToothFilter: () => {},
				onClearKindFilter: () => {},
			}),
		);
		assert.ok(listHtml.includes("У выбранного пациента нет рентгеновских снимков"));
		assert.equal(listHtml.includes("DICOM"), false);
		assert.ok(!listHtml.includes("animate-pulse"));

		const mobileHtml = renderToStaticMarkup(
			React.createElement(MobileRvgPlaceholder, {
				study: null,
				hasFile: false,
				onPickFiles: () => {},
			}),
		);
		assert.ok(mobileHtml.includes("У выбранного пациента нет снимков"));
		assert.ok(mobileHtml.includes("Загрузить снимок"));
		assert.ok(!mobileHtml.includes("DICOM"));
	});

	it("5. ImagingDesktopWorkspace renders single unified empty state without side-by-side duplicate when 0 studies", () => {
		const html = renderToStaticMarkup(
			React.createElement(ImagingDesktopWorkspace, {
				props: {},
				activePatient: { id: "p-1", fullName: "Смирнова Екатерина Васильевна" },
				activeImagingStudies: [],
				selectedImagingStudy: null,
				selectedImagingViewerPlan: null,
				isBrowserImagingFolderPicking: false,
				isCapturingCameraPhoto: false,
				pickBrowserImagingFolder: () => {},
				pickBrowserImagingFiles: () => {},
				cameraCaptureInputRef: { current: null },
				setActiveModal: () => {},
				imagingKindFilter: "all",
				setImagingKindFilter: () => {},
				imagingToothFilter: "all",
				setImagingToothFilter: () => {},
				imagingKindLabels: {},
				imagingSourceLabels: {},
				isCbctActive: false,
				localImageIds: [],
				setLocalImageIds: () => {},
				isDicomwebLoading: false,
				dicomwebLoadProgress: null,
				handleLoadFromDicomweb: () => {},
				visibleImagingStudies: [],
				effectiveMprProps: {
					mprSlices: [],
					mprVolume: null,
					mprIndex: { axial: 0, sagittal: 0, coronal: 0 },
					setMprIndex: () => {},
					onOpenCbctStudio: () => {},
				},
				viewer2dProps: {
					selectedImagingStudy: null,
					localImageIds: [],
					setLocalImageIds: () => {},
					browserPickedImagingFolder: null,
					imagingViewerState: defaultImagingViewerState,
					setImagingViewerState: () => {},
					computedViewerImageStyle: {},
					effectivePreviewUrl: null,
					isPreviewLoading: false,
					previewLoadError: false,
					selectedStudyHasFile: false,
					imagingKindLabels: {},
					isDicomwebLoading: false,
					dicomwebLoadProgress: null,
					onOpenCbctStudio: () => {},
					onLoadFromDicomweb: () => {},
					enhancementOn: false,
					setEnhancementOn: () => {},
					isRulerActive: false,
					setIsRulerActive: () => {},
					currentPixelSpacingMm: 0.04,
					rulerMeasurements: [],
					setRulerMeasurements: () => {},
					isPanActive: false,
					setIsPanActive: () => {},
					onReset: () => {},
					pickBrowserImagingFiles: () => {},
					isAnalyzingAI: false,
					onAnalyzeAI: () => {},
					selectedStudySummary: null,
					selectedStudyToothUpdates: [],
					selectedStudyAttentionZones: [],
					pendingAiProposal: null,
					setPendingAiProposal: () => {},
					activePatient: { id: "p-1", fullName: "Смирнова Екатерина Васильевна" },
				},
			}),
		);
		assert.ok(html.includes('data-testid="imaging-empty-workspace"'));
		assert.ok(html.includes('data-testid="imaging-empty-state-stage"'));
		assert.equal(html.includes('data-testid="imaging-series-gallery"'), false);
		assert.equal(html.includes("У выбранного пациента нет рентгеновских снимков"), false);
		assert.ok(html.includes("Подойдут рентген, КЛКТ-архивы (DICOM, ZIP) и фотографии."));
		assert.equal(html.includes("DICOMweb"), false);
	});
});
