/**
 * DENTE CRM — Radiology Report Studio Modal Decomposition Unit Tests
 * Verifies Behavioral Conservation, Render Contracts, Export Parity, and Anchor Integrity.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
	DEFAULT_PRINT_SETTINGS,
	ReportStudioToolbar,
	ReportA4PrintableSheet,
	ReportClinicalConclusion,
	ReportDoctorSignatureStamp,
	ReportFilmstripTray,
	ReportPrintSettingsModal,
	ReportStudioContainer,
	useReportStudioState,
} from "../components/radiology/reportStudio";
import { RadiologyReportStudioModal } from "../components/radiology/RadiologyReportStudioModal";

describe("Radiology Report Studio Decomposition Invariants", () => {
	it("verifies public export parity and default print settings contracts", () => {
		assert.equal(typeof ReportStudioToolbar, "function");
		assert.equal(typeof ReportA4PrintableSheet, "function");
		assert.equal(typeof ReportClinicalConclusion, "function");
		assert.equal(typeof ReportDoctorSignatureStamp, "function");
		assert.equal(typeof ReportFilmstripTray, "function");
		assert.equal(typeof ReportPrintSettingsModal, "function");
		assert.equal(typeof ReportStudioContainer, "function");
		assert.equal(typeof RadiologyReportStudioModal, "function");
		assert.equal(typeof useReportStudioState, "function");

		assert.equal(DEFAULT_PRINT_SETTINGS.pageSize, "A4");
		assert.equal(DEFAULT_PRINT_SETTINGS.orientation, "portrait");
		assert.equal(DEFAULT_PRINT_SETTINGS.legendPlacement, "below");
		assert.equal(DEFAULT_PRINT_SETTINGS.header.showDate, true);
		assert.equal(DEFAULT_PRINT_SETTINGS.header.showPatientInfo, true);
		assert.equal(DEFAULT_PRINT_SETTINGS.header.showClinicLogo, true);
		assert.equal(DEFAULT_PRINT_SETTINGS.footer.showClinicName, true);
		assert.equal(DEFAULT_PRINT_SETTINGS.footer.showPhone, true);
		assert.equal(DEFAULT_PRINT_SETTINGS.footer.showWebsite, true);
		assert.equal(DEFAULT_PRINT_SETTINGS.footer.showAddress, true);
	});

	it("renders closed RadiologyReportStudioModal cleanly and open modal with toolbar & virtual sheet anchors", () => {
		const closedHtml = renderToStaticMarkup(
			React.createElement(RadiologyReportStudioModal, {
				isOpen: false,
				onClose: () => {},
			}),
		);
		assert.equal(closedHtml, "");

		const openHtml = renderToStaticMarkup(
			React.createElement(RadiologyReportStudioModal, {
				isOpen: true,
				onClose: () => {},
				patientName: "Петров Сергей Иванович",
				patientCardNumber: "МК-104",
				doctorName: "Д-р Соколова А. В.",
			}),
		);

		for (const anchor of [
			"radiology-report-studio-modal",
			"btn-layout-two-vert",
			"btn-add-image-frame",
			"btn-add-text-frame",
			"btn-delete-frame",
			"btn-open-print-settings",
			"btn-execute-print",
			"btn-close-report-studio",
			"radiology-virtual-sheet",
		]) {
			assert.ok(
				openHtml.includes(`data-testid="${anchor}"`),
				`Rendered studio modal must include data-testid="${anchor}"`,
			);
		}
		assert.ok(openHtml.includes('aria-label="Раскладка отчета"'));
		assert.ok(openHtml.includes("Петров Сергей Иванович"));
		assert.equal(openHtml.includes("Стоматологическая клиника"), false);
		assert.equal(openHtml.includes("Врач-стоматолог терапевт"), false);
		assert.equal(openHtml.includes("radiology-signature-doc-role"), false);

		const withExplicitClinic = renderToStaticMarkup(
			React.createElement(RadiologyReportStudioModal, {
				isOpen: true,
				onClose: () => {},
				clinicName: "ООО «Дент»",
			}),
		);
		assert.ok(withExplicitClinic.includes("ООО «Дент»"));
	});

	it("omits empty/whitespace doctorRole and renders provided doctorRole in ReportDoctorSignatureStamp", () => {
		const emptyRoleHtml = renderToStaticMarkup(
			React.createElement(ReportDoctorSignatureStamp, {
				doctorName: "Иванов И. И.",
			}),
		);
		assert.equal(emptyRoleHtml.includes("Врач-стоматолог терапевт"), false);
		assert.equal(emptyRoleHtml.includes("radiology-signature-doc-role"), false);

		const blankRoleHtml = renderToStaticMarkup(
			React.createElement(ReportDoctorSignatureStamp, {
				doctorName: "Иванов И. И.",
				doctorRole: "   ",
			}),
		);
		assert.equal(blankRoleHtml.includes("radiology-signature-doc-role"), false);

		const explicitRoleHtml = renderToStaticMarkup(
			React.createElement(ReportDoctorSignatureStamp, {
				doctorName: "Иванов И. И.",
				doctorRole: "Врач-рентгенолог",
			}),
		);
		assert.equal(explicitRoleHtml.includes('class="radiology-signature-doc-role">Врач-рентгенолог</div>'), true);
	});

	it("never fabricates 0.024 DAP dose or dangling separators when telemetry/requisites are missing", () => {
		for (const legendPlacement of ["below", "above"] as const) {
			const html = renderToStaticMarkup(
				React.createElement(ReportA4PrintableSheet, {
					sheetRef: { current: null },
					settings: { ...DEFAULT_PRINT_SETTINGS, legendPlacement },
					viewZoom: 100,
					patientName: "Пациент Без Телеметрии",
					patientCardNumber: "",
					patientGender: "",
					patientAge: "",
					doctorName: "Д-р Орлова",
					clinicName: "Клиника Тест",
					clinicPhone: "",
					clinicAddress: "",
					clinicWebsite: "",
					frames: [
						{
							id: "f-missing",
							type: "image",
							x: 5,
							y: 5,
							width: 90,
							height: 44,
							imageUrl: "/radiology/test.jpg",
							toothFdi: "16",
							modalityLabel: "RVG",
							capturedAt: "2026-12-29",
						},
						{
							id: "f-zero",
							type: "image",
							x: 5,
							y: 50,
							width: 90,
							height: 44,
							imageUrl: "/radiology/test2.jpg",
							toothFdi: "26",
							modalityLabel: "RVG",
							dapDoseDgyCm2: 0,
							capturedAt: "2026-12-29",
						},
						{
							id: "f-real",
							type: "image",
							x: 5,
							y: 50,
							width: 90,
							height: 44,
							imageUrl: "/radiology/test3.jpg",
							toothFdi: "36",
							modalityLabel: "RVG",
							dapDoseDgyCm2: 0.037,
							capturedAt: "2026-12-29",
						},
					],
					selectedFrameId: null,
					conclusionText: "",
					onChangeConclusionText: () => {},
					onStartMove: () => {},
					onStartResize: () => {},
				}),
			);
			assert.equal(html.includes("0.024"), false, `legend=${legendPlacement} must never fabricate 0.024`);
			assert.ok(html.includes("— dGy*cm² [DAP]"), `legend=${legendPlacement} must show — for missing/zero DAP`);
			assert.ok(html.includes("0.037 dGy*cm² [DAP]"), `legend=${legendPlacement} must render measured DAP`);
			assert.equal(html.includes("radiology-clinic-requisites"), false, "empty clinic requisites must be omitted");
			assert.equal(html.includes("Тел:"), false, "empty clinic phone must not print 'Тел:'");
			assert.equal(html.includes("Карта:"), false, "empty card number must not print 'Карта:'");
		}

		const modalNoDoseHtml = renderToStaticMarkup(
			React.createElement(RadiologyReportStudioModal, {
				isOpen: true,
				onClose: () => {},
				patientName: "Пациент Реальный",
				initialImages: [
					{
						imageUrl: "/radiology/real.jpg",
						toothFdi: "16",
						modalityLabel: "RVG",
						capturedAt: "2026-12-29",
					},
				],
			}),
		);
		assert.equal(modalNoDoseHtml.includes("0.024"), false, "real image without dapDoseDgyCm2 must never receive phantom 0.024");
		assert.ok(modalNoDoseHtml.includes("— dGy*cm² [DAP]"));

		const partialMetaHtml = renderToStaticMarkup(
			React.createElement(ReportA4PrintableSheet, {
				sheetRef: { current: null },
				settings: DEFAULT_PRINT_SETTINGS,
				viewZoom: 100,
				patientName: "Пациент Частичный",
				patientCardNumber: "",
				patientGender: "Ж",
				patientAge: 34,
				doctorName: "Д-р Орлова",
				clinicName: "Клиника Тест",
				clinicPhone: "+7 000 000-00-00",
				clinicAddress: "",
				clinicWebsite: "",
				frames: [],
				selectedFrameId: null,
				conclusionText: "",
				onChangeConclusionText: () => {},
				onStartMove: () => {},
				onStartResize: () => {},
			}),
		);
		assert.ok(partialMetaHtml.includes("Тел: +7 000 000-00-00"));
		assert.equal(partialMetaHtml.includes("· Тел:"), false);
		assert.equal(partialMetaHtml.includes("00 ·"), false);
		assert.ok(partialMetaHtml.includes("Ж · 34"));
		assert.equal(partialMetaHtml.includes("Карта:"), false);
	});

	it("renders ReportPrintSettingsModal with page size, orientation, and header/footer controls", () => {
		const closedSettings = renderToStaticMarkup(
			React.createElement(ReportPrintSettingsModal, {
				isOpen: false,
				settings: DEFAULT_PRINT_SETTINGS,
				onClose: () => {},
				onUpdateSettings: () => {},
			}),
		);
		assert.equal(closedSettings, "");

		const settingsHtml = renderToStaticMarkup(
			React.createElement(ReportPrintSettingsModal, {
				isOpen: true,
				settings: DEFAULT_PRINT_SETTINGS,
				onClose: () => {},
				onUpdateSettings: () => {},
			}),
		);

		for (const anchor of [
			"print-settings-modal",
			"radio-legend-below",
			"cb-header-date",
			"cb-header-patient",
			"cb-header-logo",
			"cb-footer-name",
			"cb-footer-phone",
			"cb-footer-web",
			"cb-footer-address",
			"btn-cancel-print-settings",
			"btn-apply-print-settings",
		]) {
			assert.ok(
				settingsHtml.includes(`data-testid="${anchor}"`),
				`Rendered print settings modal must include data-testid="${anchor}"`,
			);
		}
	});
});
