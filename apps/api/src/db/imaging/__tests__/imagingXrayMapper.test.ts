import assert from "node:assert";
import { describe, test } from "node:test";
import { mapXrayScanToImagingStudy, mapImagingStudyToXrayScan } from "../imagingXrayMapper.js";
import type * as schema from "../../schema.js";

describe("imagingXrayMapper URL Resolution Integrity (Defect 1 Defense)", () => {
	const baseScan: typeof schema.xrayScans.$inferSelect = {
		id: "0194e3a0-1234-7000-8000-000000000001",
		organizationId: "org-1",
		patientId: "patient-1",
		visitId: null,
		kind: "periapical",
		originalFilename: "tooth_16_rvg.png",
		toothCode: "16",
		capturedAt: new Date("2026-11-11T12:00:00Z"),
		notes: "Прицельный снимок 16",
		storagePath: null,
		fileUrl: "/api/imaging/studies/0194e3a0-1234-7000-8000-000000000001/file",
		fileSizeBytes: 2048576n,
		mimeType: "image/png",
		sha256: null,
		imageDataUri: null,
		aiReport: null,
		aiSummary: null,
		aiToothStates: null,
		aiModelName: null,
		aiAnalyzedAt: null,
		aiError: null,
		status: "done",
		createdAt: new Date("2026-11-11T12:00:00Z"),
		updatedAt: new Date("2026-11-11T12:00:00Z"),
	};

	test("preserves record.fileUrl exactly without appending duplicate id (no 404 URL mangling)", () => {
		const study = mapXrayScanToImagingStudy(baseScan, "Иванов И.И.");

		// Must NOT concatenate duplicate /0194e3a0-1234-7000-8000-000000000001
		assert.strictEqual(
			study.previewUrl,
			"/api/imaging/studies/0194e3a0-1234-7000-8000-000000000001/file",
			"previewUrl must equal fileUrl directly without trailing /${record.id}",
		);
		assert.strictEqual(
			study.viewerUrl,
			"/api/imaging/studies/0194e3a0-1234-7000-8000-000000000001/file",
			"viewerUrl must equal fileUrl directly without trailing /${record.id}",
		);
	});

	test("resolves storagePath with browser renderable image", () => {
		const scanWithStorage: typeof schema.xrayScans.$inferSelect = {
			...baseScan,
			storagePath: "uploads/imaging/studies/scan_16.png",
			fileUrl: null,
		};
		const study = mapXrayScanToImagingStudy(scanWithStorage);

		assert.strictEqual(study.previewUrl, `/api/imaging/studies/${baseScan.id}/file`);
		assert.strictEqual(study.viewerUrl, `/api/imaging/studies/${baseScan.id}/file`);
	});

	test("falls back to preview.svg when both storagePath and fileUrl are absent", () => {
		const scanEmpty: typeof schema.xrayScans.$inferSelect = {
			...baseScan,
			storagePath: null,
			fileUrl: null,
		};
		const study = mapXrayScanToImagingStudy(scanEmpty);

		assert.strictEqual(study.previewUrl, `/api/imaging/studies/${baseScan.id}/preview.svg`);
		assert.strictEqual(study.viewerUrl, `/api/imaging/studies/${baseScan.id}/preview.svg`);
	});

	test("mapImagingStudyToXrayScan correctly maps imagingStudy to xrayScan legacy structure", () => {
		const study: typeof schema.imagingStudies.$inferSelect = {
			id: "0194e3a0-1234-7000-8000-000000000002",
			organizationId: "org-1",
			patientId: "patient-1",
			visitId: "visit-1",
			doctorId: "doc-1",
			kind: "periapical",
			title: "Прицельный снимок зуба 26",
			toothCode: "26",
			region: "Зуб 26",
			capturedAt: new Date("2026-11-12T10:00:00Z"),
			sourceKind: "sensor_bridge",
			sourceName: "RVG",
			storagePath: "/storage/studies/study_26.jpg",
			dicomStudyUid: null,
			studyInstanceUid: null,
			seriesInstanceUid: null,
			sliceCount: null,
			dimensions: null,
			voxelSpacing: null,
			modality: "IO",
			seriesDescription: "Прицельный снимок 26",
			fileSizeBytes: 1048576n,
			bindingStatus: "manual_bound",
			bindingConfidence: 100,
			dicomPatientName: null,
			dicomPatientId: null,
			dicomBirthDate: null,
			studyDate: null,
			status: "available",
			aiSummary: "Зуб 26: глубокий кариес",
			previewThumbPath: null,
			previewViewPath: null,
			previewGeneratedAt: null,
			createdAt: new Date("2026-11-12T10:00:00Z"),
		};

		const scan = mapImagingStudyToXrayScan(study);

		assert.strictEqual(scan.id, study.id);
		assert.strictEqual(scan.organizationId, "org-1");
		assert.strictEqual(scan.patientId, "patient-1");
		assert.strictEqual(scan.visitId, "visit-1");
		assert.strictEqual(scan.status, "done");
		assert.strictEqual(scan.kind, "periapical");
		assert.strictEqual(scan.toothCode, "26");
		assert.strictEqual(scan.fileUrl, `/api/imaging/studies/${study.id}/file`);
		assert.strictEqual(scan.aiSummary, "Зуб 26: глубокий кариес");
		assert.strictEqual(scan.storagePath, "/storage/studies/study_26.jpg");
	});

	test("formats studyDate strictly in clinic timezone rather than shifting via UTC slice", () => {
		const midnightCrossScan: typeof schema.xrayScans.$inferSelect = {
			...baseScan,
			capturedAt: new Date("2026-12-01T14:30:00Z"), // 2026-12-02 00:30 in Asia/Vladivostok (+10)
		};
		const vladStudy = mapXrayScanToImagingStudy(midnightCrossScan, null, "Asia/Vladivostok");
		const mskStudy = mapXrayScanToImagingStudy(midnightCrossScan, null, "Europe/Moscow");

		assert.strictEqual(vladStudy.studyDate, "20261202");
		assert.strictEqual(mskStudy.studyDate, "20261201");
	});
});
