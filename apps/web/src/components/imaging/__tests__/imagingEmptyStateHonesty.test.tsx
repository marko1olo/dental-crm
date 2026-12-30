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
		assert.ok(noPatientHtml.includes("Папка КТ"));
		assert.ok(noPatientHtml.includes("Захват RVG"));
		assert.ok(noPatientHtml.includes("Камера"));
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

	it("2. ImagingStageButtons renders Secondary actions so ImagingHeader owns the single Primary CTA", () => {
		const html = renderToStaticMarkup(
			React.createElement(ImagingStageButtons, {
				onPickFiles: () => {},
				onPickFolder: () => {},
				onOpenRvgCapture: () => {},
				onCaptureCamera: () => {},
			}),
		);
		const primaryMatches = html.match(/bg-\[var\(--primary\)\]/g) ?? [];
		assert.equal(primaryMatches.length, 0);
		assert.ok(html.includes('data-testid="btn-empty-state-upload-xray"'));
		assert.equal(/<button[^>]*\sdisabled(?:=""|\s|>)/.test(html), false);
	});

	it("3. ImagingHeader renders unified single Primary CTA, filter tabs and overflow menu", () => {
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
			}),
		);
		const emptyPrimaryMatches = emptyHtml.match(/bg-\[var\(--primary\)\]/g) ?? [];
		assert.equal(emptyPrimaryMatches.length, 1);
		assert.ok(emptyHtml.includes('data-testid="imaging-pick-dicom-files"'));
		assert.ok(emptyHtml.includes('data-testid="imaging-open-3d-mpr"'));
		assert.ok(emptyHtml.includes('data-testid="imaging-rvg-capture-btn"'));
		assert.ok(emptyHtml.includes('role="tablist"'));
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
			}),
		);
		assert.equal(populatedHtml.includes('data-testid="imaging-pick-dicom-files"'), true);
		assert.ok(populatedHtml.includes("3D КТ"));
		assert.ok(populatedHtml.includes("Захват RVG"));
		assert.ok(populatedHtml.includes("Панорама"));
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

	it("5. ImagingDesktopWorkspace renders unified empty stage inside imaging layout with single Primary CTA when 0 studies", () => {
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
		assert.ok(html.includes('data-testid="imaging-unified-toolbar"'));
		assert.ok(html.includes('data-testid="imaging-empty-state-stage"'));
		const primaryCtaMatches = html.match(/data-testid="imaging-pick-dicom-files"/g) ?? [];
		assert.equal(primaryCtaMatches.length, 1);
		const stagePrimaryMatches = html.match(/bg-\[var\(--primary\)\][^"]*data-testid="btn-empty-state-upload-xray"/g) ?? [];
		assert.equal(stagePrimaryMatches.length, 0);
		assert.ok(html.includes("Подойдут рентген, КЛКТ-архивы (DICOM, ZIP) и фотографии."));
		assert.equal(html.includes("DICOMweb"), false);
	});
});
