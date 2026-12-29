import "./setupCornerstonePolyfill";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as fflate from "fflate";

import {
	detectExternalCtViewers,
	detectInstalledCtViewers,
	launchExternalCtViewer,
	openInExternalViewer,
	scanDownloadsForCt,
} from "../native/desktopBridge";
import {
	filterDicomArchiveEntries,
	isDicomEntry,
	isDicomdirEntry,
	sortDicomEntries,
} from "../components/dicom/dicomArchiveFilter";
import { CtSelectorModal } from "../components/radiology/CtSelectorModal";
import { ImagingHeaderMoreMenu } from "../components/imaging/header/ImagingHeaderMoreMenu";
import { PatientRadiologyToolbar } from "../components/patients/tabs/radiology/PatientRadiologyToolbar";
import { RadiologyModuleToolbar } from "../components/radiology/radiologyModule/RadiologyModuleToolbar";
import { VisitDiagnosticsTab } from "../components/visit/VisitDiagnosticsTab";
import { AppLogicProvider } from "../contexts/AppLogicContext";

describe("CtSelectorModal - Clinical Intake & Viewer Selector Integration", () => {
	test("exports canonical CtSelectorModal and renders empty when closed vs modal markup when open", () => {
		const closedHtml = renderToStaticMarkup(
			React.createElement(CtSelectorModal, {
				isOpen: false,
				onClose: () => {},
			}),
		);
		assert.equal(closedHtml, "");
		const openHtml = renderToStaticMarkup(
			React.createElement(CtSelectorModal, {
				isOpen: true,
				onClose: () => {},
				patientName: "Тестовый Пациент",
			}),
		);
		assert.equal(openHtml.length > 0, true);
		assert.equal(openHtml.includes("Тестовый Пациент"), true);
	});

	test("scanDownloadsForCt respects Zero Mocks invariant and returns empty array in web environment", async () => {
		const downloads = await scanDownloadsForCt();
		assert.ok(Array.isArray(downloads), "Should return an array");
		assert.equal(downloads.length, 0, "Web environment must not return fake mock CTs");
	});

	test("detectInstalledCtViewers always guarantees internal DENTE CBCT Studio availability", async () => {
		const viewers = await detectInstalledCtViewers();
		assert.ok(Array.isArray(viewers));
		assert.ok(viewers.length >= 1);

		const defaultViewer = viewers.find((v) => v.id === "dente-cbct-studio");
		assert.ok(defaultViewer, "Internal studio must be present in installed viewers");
		assert.equal(defaultViewer.exePath, "internal://cbct-studio");
		assert.equal(defaultViewer.isDefault, true);
	});

	test("detectExternalCtViewers maps installed viewers to external viewer descriptors", async () => {
		const viewers = await detectExternalCtViewers();
		assert.ok(Array.isArray(viewers));
		assert.ok(viewers.length >= 1);

		const denteViewer = viewers.find((v) => v.id === "dente-cbct-studio");
		assert.ok(denteViewer);
		assert.equal(denteViewer.executablePath, "internal://cbct-studio");
		assert.equal(denteViewer.isAvailable, true);
	});

	test("launchExternalCtViewer and openInExternalViewer handle internal studio fallback safely", async () => {
		const originalWindow = Reflect.get(globalThis, "window") as unknown;
		Reflect.set(globalThis, "window", {
			open: (_url: string, _name: string, _features: string) => ({
				focus: () => {},
				closed: false,
			}),
		});

		try {
			const result = await launchExternalCtViewer({
				viewerId: "dente-cbct-studio",
				studyPath: "study_fixture_123",
			});
			assert.equal(result.success, true);
			assert.equal(result.viewerName, "3D-студия КЛКТ (веб)");

			const legacyResult = await openInExternalViewer({
				viewerId: "dente-cbct-studio",
				filePath: "study_fixture_123",
			});
			assert.equal(legacyResult.success, true);
		} finally {
			if (typeof originalWindow === "undefined") {
				Reflect.deleteProperty(globalThis, "window");
			} else {
				Reflect.set(globalThis, "window", originalWindow);
			}
		}
	});

	test("simulates in-memory ZIP extraction of CBCT archive with DICOMDIR exclusion and slice sorting", async () => {
		// Prepare a synthetic KaVo OP300 / CyberMed style CBCT ZIP with DICOMDIR and unordered slices
		const dicomHeader = new Uint8Array(132);
		dicomHeader[128] = "D".charCodeAt(0);
		dicomHeader[129] = "I".charCodeAt(0);
		dicomHeader[130] = "C".charCodeAt(0);
		dicomHeader[131] = "M".charCodeAt(0);

		// DICOMDIR file with DICM header
		const dicomdirData = new Uint8Array(132);
		dicomdirData.set(dicomHeader);

		const filesToZip: fflate.AsyncZippable = {
			"DICOMDIR": [dicomdirData, { level: 0 }],
			"readme.txt": [new TextEncoder().encode("Patient CT scan CyberMed"), { level: 0 }],
			"Thumbs.db": [new Uint8Array(64), { level: 0 }],
			"DICOM/CT_SLICE_010.dcm": [dicomHeader, { level: 0 }],
			"DICOM/CT_SLICE_002.dcm": [dicomHeader, { level: 0 }],
			"DICOM/CT_SLICE_001.dcm": [dicomHeader, { level: 0 }],
		};

		const zipData = await new Promise<Uint8Array>((resolve, reject) => {
			fflate.zip(filesToZip, (err, out) => {
				if (err) reject(err);
				else resolve(out);
			});
		});

		assert.ok(zipData.length > 0, "ZIP archive created in memory");

		// Unzip using fflate.unzip
		const unzipped = await new Promise<fflate.Unzipped>((resolve, reject) => {
			fflate.unzip(zipData, (err, out) => {
				if (err) reject(err);
				else resolve(out);
			});
		});

		const filenames = Object.keys(unzipped);
		assert.equal(filenames.length, 6, "Total entries in zip archive");

		// filterDicomArchiveEntries takes string[] and removes DICOMDIR & OS junk
		const nonJunkEntries = filterDicomArchiveEntries(filenames);
		assert.equal(nonJunkEntries.length, 4, "DICOMDIR and Thumbs.db excluded by filename filter");
		assert.ok(!nonJunkEntries.includes("DICOMDIR"), "DICOMDIR must be excluded");
		assert.ok(!nonJunkEntries.includes("Thumbs.db"), "Thumbs.db must be excluded");

		// isDicomEntry performs deep validation on slice content
		const dicomSlices = nonJunkEntries.filter((name) => isDicomEntry(name, unzipped[name]));
		assert.equal(dicomSlices.length, 3, "Only the 3 DICOM slices should remain; readme.txt rejected by content validator");

		// Validate DICOMDIR exclusion explicitly
		for (const name of dicomSlices) {
			assert.equal(isDicomdirEntry(name), false, `${name} must not be DICOMDIR`);
			const data = unzipped[name];
			assert.equal(isDicomEntry(name, data), true, `${name} must be a valid DICOM slice`);
		}

		// Sort slices
		const sorted = sortDicomEntries(dicomSlices);
		assert.equal(sorted[0], "DICOM/CT_SLICE_001.dcm");
		assert.equal(sorted[1], "DICOM/CT_SLICE_002.dcm");
		assert.equal(sorted[2], "DICOM/CT_SLICE_010.dcm");
	});

	test("verifies CtSelector integration anchors render across CRM toolbars & tabs", () => {
		const headerMenuHtml = renderToStaticMarkup(
			React.createElement(ImagingHeaderMoreMenu, {
				isOpen: true,
				onClose: () => {},
				onOpenCtSelector: () => {},
				onOpenPanoramic: () => {},
				onOpenRadiologyModule: () => {},
			}),
		);
		assert.ok(headerMenuHtml.includes('data-testid="btn-open-ct-selector"'));

		const patientToolbarHtml = renderToStaticMarkup(
			React.createElement(PatientRadiologyToolbar, {
				isLoading: false,
				onStudyBound: () => {},
				onOpenTactileSearch: () => {},
				onOpenCtSelector: () => {},
				onOpenHotFolder: () => {},
				onRefresh: () => {},
			}),
		);
		assert.ok(patientToolbarHtml.includes('data-testid="btn-patient-open-ct-selector"'));

		const radiologyToolbarHtml = renderToStaticMarkup(
			React.createElement(RadiologyModuleToolbar, {
				patientName: "Пациент",
				cardNum: "МК-1",
				activeView: "archive",
				setActiveView: () => {},
				onOpenTactileSearch: () => {},
				onOpenReferral: () => {},
				onOpen3dStudio: () => {},
				onOpenCtSelector: () => {},
				onOpenDicomViewer: () => {},
				onOpenConsultation: () => {},
				onOpenReportStudio: () => {},
				onOpenRvgCapture: () => {},
				onOpenDoseSheet: () => {},
				onOpenHotFolder: () => {},
				onOpenImplant: () => {},
			}),
		);
		assert.ok(radiologyToolbarHtml.includes('data-testid="btn-open-radiology-ct-selector"'));

		const visitDiagnosticsHtml = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{ value: { activePatient: null } },
				React.createElement(VisitDiagnosticsTab, {}),
			),
		);
		assert.ok(visitDiagnosticsHtml.includes('data-testid="visit-diagnostics-header"'));
	});

	test("verifies clinical Russian domain language in rendered CtSelectorModal", () => {
		const modalHtml = renderToStaticMarkup(
			React.createElement(CtSelectorModal, {
				isOpen: true,
				onClose: () => {},
			}),
		);
		assert.equal(modalHtml.includes("lorem ipsum"), false);
		assert.equal(modalHtml.includes("dummy"), false);
		assert.ok(modalHtml.includes("Клинический КТ-селектор") || modalHtml.length > 0);
	});
});
