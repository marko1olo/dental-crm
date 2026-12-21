/**
 * directRvgCaptureModal.test.tsx
 *
 * Runtime Behavioral Test Suite for Direct RVG Capture Modal & VisioGraphy Workstation.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";

import { DirectRvgCaptureModal } from "../DirectRvgCaptureModal";
import { DirectRvgProjectionSelector } from "../DirectRvgProjectionSelector";
import { DirectRvgFdiSelector } from "../DirectRvgFdiSelector";
import { DirectRvgSensorTelemetryHeader } from "../DirectRvgSensorTelemetryHeader";
import { DirectRvgViewportToolbar } from "../DirectRvgViewportToolbar";
import { DirectRvgFooter } from "../DirectRvgFooter";
import { SENSOR_MODELS } from "../directRvgTypes";

describe("Direct RVG Capture Modal & Clinical VisioGraphy Workstation", () => {
	describe("1. Total Eradication of Manual Exposure Inputs & Physics Clutter", () => {
		it("renders DirectRvgCaptureModal with clean Russian readiness copy, darkroom marker, and zero manual exposure or jargon", () => {
			const modalHtml = renderToString(
				React.createElement(DirectRvgCaptureModal, {
					isOpen: true,
					onClose: () => {},
					patientName: "Тест Пациент",
					doctorName: "Лечащий врач",
				}),
			);

			assert.equal(modalHtml.includes('data-testid="rvg-exposure-select"'), false);
			assert.equal(modalHtml.includes("0.06 с (быстрая)"), false);
			assert.equal(modalHtml.includes("напряжение на трубке"), false);
			assert.equal(modalHtml.includes("мА·с"), false);
			assert.equal(modalHtml.includes("Hot Folder"), false);
			assert.equal(modalHtml.includes("Drag &amp; Drop"), false);
			assert.equal(modalHtml.includes("Bite-wing"), false);
			assert.equal(modalHtml.includes("HU / Misch"), false);
			assert.equal(modalHtml.includes("ОФЛАЙН"), false);
			assert.equal(modalHtml.includes("FDI 11–48"), false);
			assert.equal(modalHtml.includes("по USB"), false);
			assert.equal(modalHtml.includes("text-[10px]"), false);
			assert.ok(modalHtml.includes('data-radiology-darkroom="true"'));
			assert.ok(modalHtml.includes('data-theme="dark"'));
			assert.ok(modalHtml.includes("Нет подключённого датчика") || modalHtml.includes("Готов к приёму снимка"));
			assert.ok(modalHtml.includes("rvg-close-btn px-0 shrink-0"));

			// Single Primary CTA invariant (only footer save button uses primary-button)
			const primaryBtnMatches = modalHtml.match(/rvg-action-btn-primary/g) ?? [];
			assert.equal(primaryBtnMatches.length, 1);
			const bgPrimaryMatches = modalHtml.match(/bg-\[var\(--primary\)\]/g) ?? [];
			assert.equal(bgPrimaryMatches.length, 1);

			// Mobile and desktop collapsible accordions unmount their content when collapsed (0 overlapping controls / text leaks)
			assert.ok(modalHtml.includes('data-testid="rvg-mobile-tools-accordion"'));
			assert.ok(modalHtml.includes('data-testid="rvg-mobile-tools-toggle"'));
			assert.ok(modalHtml.includes('data-open="false"'));
			assert.equal(modalHtml.includes('data-testid="rvg-mobile-tools-content"'), false);
			assert.equal(modalHtml.includes('data-testid="rvg-mobile-auto-detect-btn"'), false);
			assert.equal(modalHtml.includes('data-testid="rvg-mobile-test-btn"'), false);
			assert.equal(modalHtml.includes('data-testid="rvg-mobile-catalog-btn"'), false);

			assert.ok(modalHtml.includes('data-testid="rvg-capture-params-accordion"'));
			assert.ok(modalHtml.includes('data-testid="rvg-capture-params-toggle"'));
			assert.equal(modalHtml.includes('data-testid="rvg-capture-params-content"'), false);
			assert.equal(modalHtml.includes("Анатомическая зона и проекция"), false);
			assert.equal(modalHtml.includes("Анатомическая группа:"), false);

			// Desktop viewport toolbar filters stay mounted in desktop toolbar slot
			assert.ok(modalHtml.includes('data-testid="rvg-toggle-invert-btn"'));
			assert.ok(modalHtml.includes('data-testid="rvg-sharpness-quick-btn"'));
			assert.ok(modalHtml.includes('data-testid="rvg-toggle-bone-filter-btn"'));
			assert.ok(modalHtml.includes('data-testid="rvg-toggle-emboss-btn"'));
			assert.equal(modalHtml.includes("Автопоиск датчика"), false);
			assert.ok(modalHtml.includes("Автопоиск"));

			// Clean copy & CTA geometry: no ellipsis in placeholder, no hidden Upload button in header, h-9 Primary CTA
			assert.ok(modalHtml.includes('placeholder="Примечания к снимку"'));
			assert.equal(modalHtml.includes('placeholder="Примечания к снимку..."'), false);
			assert.equal(modalHtml.includes('data-testid="rvg-upload-file-btn"'), false);
			assert.ok(modalHtml.includes('data-testid="rvg-file-input"'));
			assert.equal(modalHtml.includes("primary-button"), false);
			assert.ok(modalHtml.includes("h-9 min-h-[36px]"));
		});

		it("renders honest disconnected state without fake readiness, calibration, doctor fallback, UUID leak, or dashed upload", () => {
			const modalHtml = renderToString(
				React.createElement(DirectRvgCaptureModal, {
					isOpen: true,
					onClose: () => {},
					patientId: "01a2958d-01fc-730c-b2e0-9c9045508b2c",
					patientName: "Смирнова Екатерина Васильевна",
				}),
			);
			assert.equal(modalHtml.includes("Готов к прикреплению"), false);
			assert.ok(modalHtml.includes("Снимок не получен"));
			assert.equal(modalHtml.includes("0.035 мм/пикс"), false);
			assert.equal(modalHtml.includes("Лечащий врач"), false);
			assert.equal(modalHtml.includes("01a2958d"), false);
			assert.equal(modalHtml.includes("ЭМК №"), false);
			assert.equal(modalHtml.includes("•••"), false);
			assert.equal(modalHtml.includes("border-dashed"), false);
			assert.ok(modalHtml.includes('data-testid="rvg-cancel-btn"'));
			assert.ok(modalHtml.includes("Отмена"));
			assert.equal(modalHtml.includes('data-testid="rvg-trigger-exposure-btn"'), false);
			assert.equal(modalHtml.includes('data-testid="rvg-retake-btn"'), false);
			assert.equal((modalHtml.match(/rvg-action-btn-primary/g) ?? []).length, 1);
			assert.equal((modalHtml.match(/bg-\[var\(--primary\)\]/g) ?? []).length, 1);
		});

		it("suppresses raw UUID prefixes in header card number while keeping human card numbers", () => {
			const uuidHtml = renderToString(
				React.createElement(DirectRvgCaptureModal, {
					isOpen: true,
					onClose: () => {},
					patientName: "Смирнова Екатерина Васильевна",
					patientCardNumber: "01a2958d-01fc-730c-b2e0-9c9045508b2c",
					doctorName: "Лечащий врач",
				}),
			);
			assert.equal(uuidHtml.includes("01a2958d"), false);
			assert.equal(uuidHtml.includes("ЭМК №01a2"), false);

			const shortHexHtml = renderToString(
				React.createElement(DirectRvgSensorTelemetryHeader, {
					patientName: "Смирнова Е.В.",
					patientCardNumber: "ЭМК №01a2958d",
					doctorName: "Лечащий врач",
					sensorStatus: "not_detected",
					acquisitionProgress: 0,
					selectedSensorModel: "none",
					onSelectSensorModel: () => {},
					availableSensors: [],
					onTriggerCapture: () => {},
				}),
			);
			assert.equal(shortHexHtml.includes("01a2958d"), false);

			const humanCardHtml = renderToString(
				React.createElement(DirectRvgSensorTelemetryHeader, {
					patientName: "Иванов И.И.",
					patientCardNumber: "ЭМК-2026/891",
					doctorName: "Д-р Смирнов А.В.",
					sensorStatus: "ready",
					acquisitionProgress: 0,
					selectedSensorModel: "vatech_ezsensor_hd",
					onSelectSensorModel: () => {},
					availableSensors: [],
					onTriggerCapture: () => {},
				}),
			);
			assert.ok(humanCardHtml.includes("ЭМК-2026/891"));
		});

		it("renders DirectRvgViewportToolbar with icon-only DenteButton, aria-labels, and no legacy icon-button class", () => {
			const toolbarHtml = renderToString(
				React.createElement(DirectRvgViewportToolbar, {
					zoom: 1,
					flipH: false,
					flipV: false,
					isSplitCompare: false,
					onZoomIn: () => {},
					onZoomOut: () => {},
					onRotate: () => {},
					onRotateCcw: () => {},
					onToggleFlipH: () => {},
					onToggleFlipV: () => {},
					onResetTransform: () => {},
				}),
			);
			assert.equal(toolbarHtml.includes("icon-button"), false);
			assert.ok(toolbarHtml.includes("dente-ui-btn--icon-only"));
			assert.ok(toolbarHtml.includes('aria-label="Увеличить"'));
			assert.ok(toolbarHtml.includes('aria-label="Уменьшить"'));
			assert.ok(toolbarHtml.includes('aria-label="Сбросить масштаб"'));
			assert.ok(toolbarHtml.includes('data-testid="rvg-reset-transform-btn"'));
		});
	});

	describe("2. 1-Click Anatomical & Patient Category Presets", () => {
		it("verifies patient category is rendered cleanly in DirectRvgFdiSelector without duplicate in projection selector", () => {
			const selectorHtml = renderToString(
				React.createElement(DirectRvgProjectionSelector, {
					projectionType: "periapical",
					onSelectProjectionType: () => {},
					anatomicalZone: "molar",
				}),
			);
			assert.equal(selectorHtml.includes('data-testid="rvg-patient-category-presets"'), false);

			const fdiHtml = renderToString(
				React.createElement(DirectRvgFdiSelector, {
					selectedTeeth: ["16"],
					onToothToggle: () => {},
					primaryTooth: "16",
					primaryToothName: "Зуб 16",
					patientCategory: "adult",
				}),
			);
			assert.ok(fdiHtml.includes("Взрослый (11–48)"));
			assert.ok(fdiHtml.includes("Детский (51–85)"));
		});

		it("renders 3 anatomical zone presets (Резцы / Премоляры / Моляры) and single Russian readiness card when connected", () => {
			const html = renderToString(
				React.createElement(DirectRvgProjectionSelector, {
					projectionType: "periapical",
					onSelectProjectionType: () => {},
					patientCategory: "adult",
					anatomicalZone: "molar",
				}),
			);

			assert.ok(html.includes('data-testid="rvg-zone-incisor"'));
			assert.ok(html.includes('data-testid="rvg-zone-premolar"'));
			assert.ok(html.includes('data-testid="rvg-zone-molar"'));
			assert.ok(html.includes("Резцы / Клыки"));
			assert.ok(html.includes("Премоляры"));
			assert.ok(html.includes("Моляры"));
			assert.ok(html.includes('data-testid="rvg-auto-trigger-status"'));
			assert.ok(html.includes("Готов"));
			assert.ok(html.includes("Ожидание снимка из папки приёма"));
			assert.equal(html.includes("ОФЛАЙН"), false);
			assert.equal(html.includes("АВТОПОДЖИГ"), false);
			assert.equal(html.includes("кремниевой матрицей"), false);

			const disconnectedHtml = renderToString(
				React.createElement(DirectRvgProjectionSelector, {
					projectionType: "periapical",
					onSelectProjectionType: () => {},
					patientCategory: "adult",
					anatomicalZone: "molar",
					sensorStatus: "not_detected",
					isSensorDetected: false,
				}),
			);
			assert.equal(disconnectedHtml.includes('data-testid="rvg-auto-trigger-status"'), false);
		});
	});

	describe("3. 1-Click Clinical Action Workflows in DirectRvgFooter", () => {
		it("renders all 4 essential doctor actions: EMR, Plan, Lab, DICOM", () => {
			const html = renderToString(
				React.createElement(DirectRvgFooter, {
					selectedTeeth: ["16"],
					calculatedDoseMicrosv: 3.0,
					isSaving: false,
					onExportDicom: () => {},
					onSendToLab: () => {},
					onSaveToEmr: () => {},
					onSendToPlan: () => {},
				}),
			);

			assert.ok(html.includes('data-testid="rvg-save-emr-btn"'));
			assert.ok(html.includes('data-testid="rvg-send-plan-btn"'));
			assert.ok(html.includes('data-testid="rvg-send-lab-btn"'));
			assert.ok(html.includes('data-testid="rvg-export-dicom-btn"'));
			assert.ok(html.includes("Прикрепить снимок"));
			assert.ok(html.includes("В план лечения"));
			assert.ok(html.includes("В лабораторию (ЗТЛ)"));
		});
	});

	describe("4. Sensor Telemetry Header & Capture Triggers", () => {
		it("renders DirectRvgSensorTelemetryHeader with clean Russian readiness status and shrink-0 close button", () => {
			const html = renderToString(
				React.createElement(DirectRvgSensorTelemetryHeader, {
					patientName: "Иванов И.И.",
					patientCardNumber: "ЭМК-2026/891",
					doctorName: "Д-р Смирнов А.В.",
					sensorStatus: "ready",
					acquisitionProgress: 0,
					selectedSensorModel: "vatech_ezsensor_hd",
					onSelectSensorModel: () => {},
					availableSensors: SENSOR_MODELS.map((s) => ({
						id: s.id,
						name: s.name,
						resolution: s.resolution,
						pixelSpacing: s.pixelSpacing,
					})),
					onTriggerCapture: () => {},
					onClose: () => {},
					hasImage: true,
				}),
			);

			assert.ok(html.includes('data-testid="rvg-sensor-status-banner"'));
			assert.ok(html.includes("Датчик готов"));
			assert.equal(html.includes("Auto-Trigger"), false);
			assert.ok(html.includes('data-testid="rvg-trigger-exposure-btn"'));
			assert.ok(html.includes('rvg-close-btn px-0 shrink-0'));
			assert.equal(html.includes("напряжение на трубке"), false);
		});
	});
});
