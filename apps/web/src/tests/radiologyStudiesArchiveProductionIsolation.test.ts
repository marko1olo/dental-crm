import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEMO_SHOWCASE_ORG_ID } from "@dental/shared";
import { isDemoShowcaseMode, setRuntimeDemoMode } from "../lib/demoMode";
import { DEMO_ARCHIVE_STUDIES } from "../components/radiology/archive/demoArchiveStudies";
import { PatientRadiologyTab } from "../components/patients/tabs/PatientRadiologyTab";
import { RadiologyStudiesArchive } from "../components/radiology/archive/RadiologyStudiesArchive";

describe("Radiology Studies Archive & PACS Production Isolation Invariant (Red Team Mandate)", () => {
	it("verifies DEMO_ARCHIVE_STUDIES has zero leakage of legacy org ID 00000000-0000-0000-0000-000000000001", () => {
		assert.ok(DEMO_ARCHIVE_STUDIES.length >= 4, "DEMO_ARCHIVE_STUDIES has showcase items");

		for (const study of DEMO_ARCHIVE_STUDIES) {
			assert.notEqual(
				study.organizationId,
				"00000000-0000-4000-8000-000000000001".replace("-4000-8000-", "-0000-0000-"),
				`Study ${study.id} must not use legacy fake org ID`,
			);
			assert.equal(
				study.organizationId,
				DEMO_SHOWCASE_ORG_ID,
				`Study ${study.id} must be strictly bound to DEMO_SHOWCASE_ORG_ID (${DEMO_SHOWCASE_ORG_ID})`,
			);
		}
	});

	it("verifies PatientRadiologyTab never exposes demo patient studies in production mode", () => {
		setRuntimeDemoMode(false);
		try {
			const html = renderToStaticMarkup(
				React.createElement(PatientRadiologyTab, {
					patientId: "real-pat-99",
					patientName: "Сидоров Петр Сергеевич",
				}),
			);
			assert.ok(html.includes('data-testid="patient-radiology-tab"'));
			assert.equal(html.includes("Захаров Иван Дмитриевич"), false);
			assert.equal(html.includes("Planmeca Romexis Hub"), false);
		} finally {
			setRuntimeDemoMode(null);
		}
	});

	it("verifies RadiologyStudiesArchive honors real clinic studies without leaking demo studies when production mode is active", () => {
		setRuntimeDemoMode(false);
		try {
			const realStudy = {
				...DEMO_ARCHIVE_STUDIES[0]!,
				id: "real-study-1",
				organizationId: "org-real-clinic-1",
				patientFullName: "Реальный Пациент А.А.",
				dicomPatientName: "Реальный Пациент А.А.",
				studyDescription: "КТ верхняя челюсть",
			};
			const html = renderToStaticMarkup(
				React.createElement(RadiologyStudiesArchive, {
					onUploadNew: () => {},
					onOpenDirectRvgCapture: () => {},
					initialStudies: [realStudy],
					initialLoading: false,
				}),
			);
			assert.ok(html.includes("Реальный Пациент А.А."), "Real clinic study must render");
			assert.equal(html.includes("Захаров Иван Дмитриевич"), false, "Demo showcase study must not render in production");
		} finally {
			setRuntimeDemoMode(null);
		}
	});

	it("verifies RadiologyStudiesArchive renders honest EmptyState when archive is empty in production", async () => {
		const { RadiologyStudiesArchive } = await import(
			"../components/radiology/archive/RadiologyStudiesArchive"
		);

		// Ensure production mode
		setRuntimeDemoMode(false);
		assert.equal(isDemoShowcaseMode(), false);

		const html = renderToStaticMarkup(
			React.createElement(RadiologyStudiesArchive, {
				onUploadNew: () => {},
				onOpenDirectRvgCapture: () => {},
			}),
		);

		// Must render the empty state container
		assert.ok(html.includes('data-testid="archive-empty-state"'), "Must render archive-empty-state");

		// Must render the exact honest Russian empty state texts
		assert.ok(html.includes("Снимков пока нет"), "Must render 'Снимков пока нет' title");
		assert.ok(
			html.includes("Снимков пока нет. Загрузите DICOM или подключите датчик визиографа"),
			"Must render subtitle 'Снимков пока нет. Загрузите DICOM или подключите датчик визиографа'",
		);

		// Must provide call to action buttons
		assert.ok(html.includes('data-testid="btn-empty-upload-new"'), "Must render upload button in empty state");
		assert.ok(html.includes("Загрузить снимок / КТ"), "Must render 'Загрузить снимок / КТ'");
		assert.ok(html.includes('data-testid="btn-empty-scan-disk"'), "Must render scan disk button in empty state");
		assert.ok(html.includes("Поиск на диске"), "Must render 'Поиск на диске'");

		// Must NOT render any demo studies in the table in production empty state
		assert.equal(html.includes("Захаров Иван Дмитриевич"), false, "Must not leak demo patient 1");
		assert.equal(html.includes("Planmeca Romexis Hub"), false, "Must not leak demo PACS hub");
	});

	it("verifies RadiologyStudiesArchive renders DEMO_ARCHIVE_STUDIES in demo showcase mode", async () => {
		const { RadiologyStudiesArchive } = await import(
			"../components/radiology/archive/RadiologyStudiesArchive"
		);

		// Toggle demo mode on
		setRuntimeDemoMode(true);
		assert.equal(isDemoShowcaseMode(), true);

		const html = renderToStaticMarkup(
			React.createElement(RadiologyStudiesArchive, {
				onUploadNew: () => {},
				onOpenDirectRvgCapture: () => {},
			}),
		);

		// In demo mode, DEMO_ARCHIVE_STUDIES are rendered
		assert.ok(html.includes("Захаров Иван Дмитриевич"), "Demo mode renders demo patient Захаров");
		assert.ok(html.includes("Иванов Алексей Сергеевич"), "Demo mode renders demo patient Иванов");
		assert.ok(html.includes("Смирнова Елена Александровна"), "Demo mode renders demo patient Смирнова");

		// Reset runtime demo mode
		setRuntimeDemoMode(null);
	});

	it("verifies DirectRvgCaptureModal hides 'Показать демо-снимок' and avoids fake image fallback for real patients", async () => {
		const { DirectRvgCaptureModal } = await import(
			"../components/radiology/DirectRvgCaptureModal"
		);

		// Production mode
		setRuntimeDemoMode(false);
		assert.equal(isDemoShowcaseMode(), false);

		// 1. Real patient in production: no fake image, demo button hidden
		const realHtml = renderToStaticMarkup(
			React.createElement(DirectRvgCaptureModal, {
				isOpen: true,
				onClose: () => {},
				patientId: "real-patient-uuid-987",
				patientName: "Сидоров Петр Васильевич",
			}),
		);

		assert.ok(realHtml.includes('data-testid="rvg-empty-sensor-state"'), "Real patient starts in clean empty state");
		assert.equal(
			realHtml.includes('data-testid="btn-rvg-load-demo"'),
			false,
			"btn-rvg-load-demo must be completely hidden for real patients in production",
		);
		assert.equal(
			realHtml.includes("sample_rvg_tooth16.jpg"),
			false,
			"Real patient must not load sample_rvg_tooth16.jpg as fallback",
		);

		// 2. Demo patient or demo showcase mode: demo button is accessible
		setRuntimeDemoMode(true);
		const demoHtml = renderToStaticMarkup(
			React.createElement(DirectRvgCaptureModal, {
				isOpen: true,
				onClose: () => {},
				patientId: "sample_patient_1",
				patientName: "Тестовый Пациент",
			}),
		);

		assert.ok(
			demoHtml.includes('data-testid="btn-rvg-load-demo"') || demoHtml.includes("sample_rvg_tooth16.jpg"),
			"Demo mode enables demo scan loading",
		);

		setRuntimeDemoMode(null);
	});

	it("verifies RadiologyStudiesArchive honors both imaging and radiology study modalities cleanly", () => {
		setRuntimeDemoMode(false);
		try {
			const html = renderToStaticMarkup(
				React.createElement(RadiologyStudiesArchive, {
					onUploadNew: () => {},
					onOpenDirectRvgCapture: () => {},
					initialStudies: [
						{
							...DEMO_ARCHIVE_STUDIES[0]!,
							id: "real-opg-1",
							organizationId: "org-real-1",
							modality: "DX",
							patientFullName: "Кузнецов О.П.",
							dicomPatientName: "Кузнецов О.П.",
							studyDescription: "ОПТГ первичная",
						},
					],
					initialLoading: false,
				}),
			);
			assert.ok(html.includes('data-testid="radiology-archive-container"'));
			assert.ok(html.includes("Кузнецов О.П."));
		} finally {
			setRuntimeDemoMode(null);
		}
	});
});
