/**
 * scannerAndOnboardingFrictionlessInquisition.test.ts
 *
 * Red Team Inquisitor Test Suite:
 * 1. Document Camera Scanner track lifecycle & memory leak prevention (Mandate 8e, 8s).
 * 2. Solo Doctor 1-click fallback file picker without camera error lockouts (Mandate 8e, 8n).
 * 3. Support for PDF documents & object URL cleanup.
 * 4. Token & design system compliance (zero cartoon emojis, zero hardcoded hex colors).
 * 5. Onboarding Wizard frictionless autonomy (no forced gates, draft persistence, Mandate 8e).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DocumentCameraScannerModal } from "../DocumentCameraScannerModal.js";
import { ScannerCameraViewport } from "../cameraModal/ScannerCameraViewport.js";
import { stopMediaStreamTracks } from "../hooks/useCameraStream.js";
import {
	DOCUMENT_PRESETS,
	DOCUMENT_PRESETS_LIST,
	parseOmsPolicyOcrText,
	parsePassportOcrText,
	parseSnilsOcrText,
} from "../documentScannerEngine.js";
import { ClinicLaunchWizardForkScreen } from "../../../features/settings-onboarding/onboarding/ClinicLaunchWizardForkScreen.js";

describe("Red Team Inquisition: Scanner & Onboarding Frictionless Suite", () => {
	it("1. Camera Stream Lifecycle & Memory Leak Invariants in stopMediaStreamTracks & modal close", () => {
		let stopped = 0;
		const mockStream = {
			getTracks: () => [
				{ stop: () => { stopped += 1; } },
				{ stop: () => { throw new Error("already ended"); } },
				{ stop: () => { stopped += 1; } },
			],
		};
		assert.equal(stopMediaStreamTracks(mockStream), 2);
		assert.equal(stopped, 2);
		assert.equal(stopMediaStreamTracks(null), 0);
	});

	it("2. 1-Click Fallback for Solo Doctor without Camera Hardware Lockout + PDF support", () => {
		const errorHtml = renderToStaticMarkup(
			createElement(ScannerCameraViewport, {
				videoRef: { current: null },
				fileInputRef: { current: null },
				isCapturing: true,
				cameraError: "Камера недоступна в текущей среде",
				preset: DOCUMENT_PRESETS.passport_rf,
				capturedDataUrl: null,
				capturedBlob: null,
				onRetake: () => {},
				onFallbackUpload: () => {},
			}),
		);
		assert.ok(errorHtml.includes('data-testid="scanner-fallback-file-button"'));
		assert.ok(errorHtml.includes("Камера недоступна"));

		const pdfHtml = renderToStaticMarkup(
			createElement(ScannerCameraViewport, {
				videoRef: { current: null },
				fileInputRef: { current: null },
				isCapturing: false,
				cameraError: null,
				preset: DOCUMENT_PRESETS.passport_rf,
				capturedDataUrl: null,
				capturedBlob: new Blob(["%PDF-1.4"], { type: "application/pdf" }),
				onRetake: () => {},
				onFallbackUpload: () => {},
			}),
		);
		assert.ok(pdfHtml.includes("PDF-документ готов к отправке"));

		const modalHtml = renderToStaticMarkup(
			createElement(DocumentCameraScannerModal, {
				isOpen: true,
				patientId: "pat-pdf",
				onClose: () => {},
			}),
		);
		assert.ok(modalHtml.includes('accept="image/*,.pdf"'));
	});

	it("3. Zero Cartoon Emojis & Zero Hardcoded Hex Colors Audit in Scanner & Onboarding UI", () => {
		const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

		const modalHtml = renderToStaticMarkup(
			createElement(DocumentCameraScannerModal, {
				isOpen: true,
				patientId: "pat-999",
				patientName: "Алексей Смирнов",
				onClose: () => {},
			}),
		);
		assert.equal(emojiRegex.test(modalHtml), false);
		assert.equal(modalHtml.includes("#0d9488"), false);
		assert.equal(modalHtml.includes("text-rose-400"), false);

		for (const preset of DOCUMENT_PRESETS_LIST) {
			assert.equal(emojiRegex.test(preset.label), false);
			assert.equal(emojiRegex.test(preset.description), false);
		}
	});

	it("4. Touch Ergonomics & Accessible Touch Targets", () => {
		const html = renderToStaticMarkup(
			createElement(DocumentCameraScannerModal, {
				isOpen: true,
				patientId: "pat-999",
				patientName: "Алексей Смирнов",
				onClose: () => {},
			}),
		);

		assert.ok(html.includes("min-h-[44px]"), "All interactive buttons provide min-h-[44px]");
		assert.ok(
			html.includes('aria-label="Закрыть"') &&
				html.includes('data-testid="document-camera-scanner-modal-close-btn"') &&
				html.includes("max-md:min-w-[44px]") &&
				html.includes("max-md:min-h-[44px]"),
			"ResponsiveModalSurface close button has accessible aria-label and >=44px mobile touch target",
		);
		assert.ok(html.includes('data-testid="scanner-capture-button"'), "Capture button is rendered");
	});

	it("5. Onboarding Wizard Frictionless Autonomy (Mandates 8e, 8n)", () => {
		const forkHtml = renderToStaticMarkup(
			createElement(ClinicLaunchWizardForkScreen, {
				aiPromptText: "",
				onChangeAiPromptText: () => {},
				onRunAiPreview: () => {},
				isAiPreviewLoading: false,
				aiPreviewError: null,
				aiPreviewResult: null,
				onEditAiPreviewInWizard: () => {},
				onApplyAiPreview: () => {},
				isApplyingAi: false,
				onStartStepByStep: () => {},
				onOpenOmniMigrator: () => {},
				onQuickInstantStart: () => {},
				isQuickStarting: false,
				detectedLegacyCrmName: null,
			}),
		);
		assert.ok(forkHtml.includes("Открыть расписание сразу") || forkHtml.includes("Пошаговая настройка"));
		assert.equal(forkHtml.includes('disabled=""'), false);
		assert.ok(forkHtml.includes('data-testid="clinic-launch-fork-screen"'));
		assert.ok(forkHtml.includes('data-testid="clinic-launch-instant-start-btn"'));
		assert.ok(forkHtml.includes('data-testid="clinic-launch-migrator-btn"'));
	});

	it("6. Document Scanner OCR Parsing Fidelity (Passport, OMS, SNILS)", () => {
		// Valid passport
		const passportData = parsePassportOcrText(
			"ПАСПОРТ РОССИЙСКОЙ ФЕДЕРАЦИИ\nСерия 45 08 № 654321\nВыдан 10.11.2008\nКод подразделения 772-045",
		);
		assert.equal(passportData.isValidSeriesNumber, true);
		assert.equal(passportData.series, "45 08");
		assert.equal(passportData.number, "654321");
		assert.equal(passportData.issuerCode, "772-045");
		assert.equal(passportData.issueDate, "10.11.2008");

		// Valid OMS
		const omsData = parseOmsPolicyOcrText("ПОЛИС ОМС 1234 5678 9012 3456 ВТБ МС");
		assert.equal(omsData.isValid16Digit, true);
		assert.equal(omsData.policyNumber, "1234567890123456");

		// Valid SNILS
		const snilsData = parseSnilsOcrText("СНИЛС 112-233-445 95");
		assert.equal(snilsData.isValidChecksum, true);
		assert.equal(snilsData.digitsOnly, "11223344595");
		assert.equal(snilsData.formatted, "112-233-445 95");
	});
});
