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
		assert.ok(explicitRoleHtml.includes('class="radiology-signature-doc-role">Врач-рентгенолог</div>'));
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
