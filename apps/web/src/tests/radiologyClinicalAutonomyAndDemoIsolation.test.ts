import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { isDemoPatientId, isDemoShowcaseMode, setRuntimeDemoMode } from "../lib/demoMode";
import { DicomViewerModal } from "../components/imaging/DicomViewerModal";
import { VisitDiagnosticsTab } from "../components/visit/VisitDiagnosticsTab";
import { PatientRadiologyTab } from "../components/patients/tabs/PatientRadiologyTab";
import { ImagingStudyThumbnail } from "../ImagingView";

const getWebRoot = () =>
	fs.existsSync(path.resolve(process.cwd(), "apps/web"))
		? path.resolve(process.cwd(), "apps/web")
		: process.cwd();

const getRadiologyDataDir = () => {
	const apiDataPath = path.resolve(getWebRoot(), "../api/data/radiology");
	if (fs.existsSync(apiDataPath)) return apiDataPath;
	return path.resolve(getWebRoot(), "public/radiology");
};

describe("Radiology Clinical Autonomy & Demo Isolation Mandate (8c, 8e, 8n)", () => {
	it("verifies physical DICOM and RVG assets exist on disk without demo patient confusion", () => {
		assert.equal(isDemoPatientId("real-patient-uuid"), false);
		const radiologyDir = getRadiologyDataDir();
		assert.equal(fs.existsSync(radiologyDir), true, "radiology directory exists");

		const requiredFiles = [
			"sample_rvg_tooth36_periapical.jpg",
			"sample_rvg_tooth16.jpg",
			"sample_rvg_pathology.jpg",
			"kavo_op300_cbct_slice.dcm",
			"xspect_visiograph_sensor.dcm",
		];

		for (const filename of requiredFiles) {
			const filePath = path.join(radiologyDir, filename);
			assert.equal(fs.existsSync(filePath), true, `Asset ${filename} must exist on disk`);
			const stats = fs.statSync(filePath);
			assert.equal(stats.size > 1000, true, `Asset ${filename} must have valid non-empty size (>1KB), got ${stats.size} B`);
		}
	});

	it("verifies demoMode helper correctly distinguishes real patients from demo accounts", () => {
		// Real clinical patient identifiers:
		assert.equal(isDemoPatientId("uuid-1234-real-patient"), false);
		assert.equal(isDemoPatientId("ivanov_sergey_1985"), false);
		assert.equal(isDemoPatientId("pat_987654321"), false);
		assert.equal(isDemoPatientId(null), false);
		assert.equal(isDemoPatientId(undefined), false);

		// Demo patient identifiers:
		assert.equal(isDemoPatientId("sample_patient_1"), true);
		assert.equal(isDemoPatientId("demo_patient_smith"), true);
		assert.equal(isDemoPatientId("test_patient_42"), true);
		assert.equal(isDemoPatientId("active_patient"), true);

		// Demo showcase mode runtime toggles:
		setRuntimeDemoMode(null);
		assert.equal(isDemoShowcaseMode(), false);

		setRuntimeDemoMode(true);
		assert.equal(isDemoShowcaseMode(), true);

		setRuntimeDemoMode(false);
		assert.equal(isDemoShowcaseMode(), false);
		setRuntimeDemoMode(null);
	});

	it("verifies DicomViewerModal isolates demo scans from real patients unless explicit imageSrc is provided", () => {
		setRuntimeDemoMode(false);
		const realHtml = renderToStaticMarkup(
			React.createElement(DicomViewerModal, {
				isOpen: true,
				onClose: () => {},
				patientName: "Кузнецов Дмитрий Павлович",
				toothFdiCode: "36",
			}),
		);
		assert.equal(realHtml.includes('data-testid="dicom-viewer-dropzone"'), true);
		assert.equal(realHtml.includes('data-testid="btn-dicom-load-demo"'), true);

		const closedHtml = renderToStaticMarkup(
			React.createElement(DicomViewerModal, {
				isOpen: false,
				onClose: () => {},
				patientName: "Кузнецов Дмитрий Павлович",
			}),
		);
		assert.equal(closedHtml, "");
		setRuntimeDemoMode(null);
	});

	it("verifies DicomViewerModal renders honest dropzone for real patients when imageSrc is undefined", () => {
		setRuntimeDemoMode(false);

		const html = renderToStaticMarkup(
			React.createElement(DicomViewerModal, {
				isOpen: true,
				onClose: () => {},
				patientName: "Кузнецов Дмитрий Павлович",
				toothFdiCode: "36",
			}),
		);

		assert.equal(html.includes('data-testid="dicom-viewer-dropzone"'), true, "Renders honest dropzone when no imageSrc for real patient");
		assert.equal(html.includes("Область загрузки снимка: перетащите файл"), true, "Contains dropzone invitation");
		assert.equal(html.includes('data-testid="btn-dicom-load-demo"'), true, "Dropzone contains demo scan preview button");
		assert.equal(html.includes("Показать демо-снимок"), true, "Contains demo scan button label");
	});

	it("verifies DicomViewerModal renders sample scan for demo patients or in showcase mode", () => {
		// Case A: Demo patient
		setRuntimeDemoMode(false);
		const htmlDemo = renderToStaticMarkup(
			React.createElement(DicomViewerModal, {
				isOpen: true,
				onClose: () => {},
				patientName: "demo_patient_smirnova",
				toothFdiCode: "16",
			}),
		);
		assert.equal(htmlDemo.includes('data-testid="dicom-viewer-dropzone"'), false, "Demo patient does not see empty dropzone");

		// Case B: Demo showcase mode
		setRuntimeDemoMode(true);
		const htmlShowcase = renderToStaticMarkup(
			React.createElement(DicomViewerModal, {
				isOpen: true,
				onClose: () => {},
				patientName: "Кузнецов Дмитрий Павлович",
				toothFdiCode: "36",
			}),
		);
		assert.equal(htmlShowcase.includes('data-testid="dicom-viewer-dropzone"'), false, "Showcase mode does not see empty dropzone");
		setRuntimeDemoMode(null);
	});

	it("verifies VisitDiagnosticsTab isolates real patient mode without auto-opening demo scans", () => {
		setRuntimeDemoMode(false);
		const html = renderToStaticMarkup(
			React.createElement(VisitDiagnosticsTab, {
				activePatient: { id: "real-pat-1", fullName: "Воронова Елена" },
			}),
		);
		assert.equal(html.includes('data-testid="dicom-viewer-dropzone"'), false);
		assert.equal(html.includes('data-testid="btn-open-dicom-viewer-modal"'), true);
		setRuntimeDemoMode(null);
	});

	it("verifies VisitDiagnosticsTab attached scans gallery renders compact grid placeholder without horizontal scroll", () => {
		setRuntimeDemoMode(false);
		const html = renderToStaticMarkup(
			React.createElement(VisitDiagnosticsTab, {
				activePatient: { id: "real-pat-2", fullName: "Соколов Алексей" },
			}),
		);

		assert.equal(html.includes('data-testid="visit-diagnostics-attached-scans-gallery"'), true);
		assert.equal(html.includes('data-testid="attached-scans-empty-placeholder"'), true);
		setRuntimeDemoMode(null);
	});

	it("verifies PatientRadiologyTab renders radiology container and empty state for real patient", () => {
		setRuntimeDemoMode(false);
		const html = renderToStaticMarkup(
			React.createElement(PatientRadiologyTab, {
				patientId: "real-pat-3",
				patientName: "Иванов Сергей",
			}),
		);

		assert.equal(html.includes('data-testid="patient-radiology-tab"'), true);
		assert.equal(html.includes("Рентген"), true);
		setRuntimeDemoMode(null);
	});

	it("verifies ImagingStudyThumbnail reserves fixed 48x48 square dimensions (CLS = 0)", () => {
		const fallbackHtml = renderToStaticMarkup(
			React.createElement(ImagingStudyThumbnail, { study: null }),
		);
		assert.equal(fallbackHtml.includes("width:48px"), true);
		assert.equal(fallbackHtml.includes("height:48px"), true);
		assert.equal(fallbackHtml.includes("aspect-ratio:1 / 1"), true);

		const imageHtml = renderToStaticMarkup(
			React.createElement(ImagingStudyThumbnail, {
				previewSrc: "data:image/png;base64,iVBORw0KGgo=",
			}),
		);
		assert.equal(imageHtml.includes("<img"), true);
		assert.equal(imageHtml.includes("width:48px"), true);
		assert.equal(imageHtml.includes("aspect-ratio:1 / 1"), true);
	});
});
