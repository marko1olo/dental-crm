import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { calculateWheelerToothMetrics } from "@dental/shared";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { hasDisabledButtonAttr } from "../../../tests/helpers/htmlButtonAssertions.js";
import {
	extractDentalLabModalProps,
	extractLabOrderPayload,
} from "../../../app/modalOrchestratorHelpers.js";
import { DentalLabCreateOrderSection } from "../../lab/DentalLabCreateOrderSection.js";
import { resolveOrderMaterialId } from "../../lab/orderHelpers/dentalLabOrderMappers.js";
import { DentalLabStudioPrintTab } from "../../lab/printBlankModules/DentalLabStudioPrintTab.js";
import {
	DEFAULT_DSD_CALIBRATION,
	DEFAULT_DSD_LANDMARKS,
} from "../dsd/DsdAestheticStudioModal.js";
import { DsdMetricsSidebar } from "../dsd/DsdMetricsSidebar.js";

describe("W10 End-to-End DSD → Lab Order Contract & Wheeler SSOT", () => {
	it("preserves teeth, toothFdi, material, colorVita, notes, doctorName, and dsdAnalysis across extractLabOrderPayload → extractDentalLabModalProps", () => {
		const rawPayload = {
			patientId: "pat-123",
			patientName: "Тестовый Пациент",
			doctorId: "doc-456",
			doctorName: "Врач Тестовый",
			teeth: [11, 21],
			toothFdi: 11,
			material: "emax_lithium_disilicate",
			colorVita: "BL2",
			notes: "[DSD Эстетический дизайн]: Резцы 11/21 ширина 8.5 мм",
			dsdAnalysis: {
				id: "dsd_1",
				photoUrl: "https://example.com/smile.webp",
				calibratedMmPerPx: 0.05,
				calibrationDistancePx: 200,
				calibrationKnownMm: 10,
				bipupillaryTiltDegrees: 0,
				facialMidlineOffsetMm: 0.5,
				smileArcCurvature: "consonant" as const,
				recommendedMaterial: "emax_lithium_disilicate" as const,
				recommendedVitaShade: "BL2",
				teethMetrics: [],
			},
		};

		const normalized = extractLabOrderPayload(rawPayload);
		assert.ok(normalized);
		const modalProps = extractDentalLabModalProps(normalized);

		assert.deepEqual(modalProps.initialTeeth, [11, 21]);
		assert.equal(modalProps.initialToothFdi, "11");
		assert.equal(modalProps.initialMaterial, "emax_lithium_disilicate");
		assert.equal(modalProps.initialShade, "BL2");
		assert.equal(modalProps.initialNotes, rawPayload.notes);
		assert.equal(modalProps.doctorId, "doc-456");
		assert.equal(modalProps.doctorName, "Врач Тестовый");
		assert.equal(modalProps.patientId, "pat-123");
		assert.equal(modalProps.patientName, "Тестовый Пациент");
		assert.equal(modalProps.dsdAnalysis?.bipupillaryTiltDegrees, 0);
		assert.equal(modalProps.dsdAnalysis?.recommendedMaterial, "emax_lithium_disilicate");
		assert.equal(resolveOrderMaterialId({ material: modalProps.initialMaterial }), "emax_press");
	});

	it("never fabricates teeth [13..23], toothFdi 11, or zirconia_multilayer when DSD payload is empty", () => {
		const emptyPayload = extractLabOrderPayload({
			patientId: "pat-empty",
			patientName: "Пациент Без Разметки",
			teeth: [],
			material: undefined,
			colorVita: undefined,
			notes: "   ",
		});
		assert.ok(emptyPayload);
		const modalProps = extractDentalLabModalProps(emptyPayload);

		assert.equal(modalProps.initialTeeth, undefined);
		assert.equal(modalProps.initialToothFdi, undefined);
		assert.equal(modalProps.initialMaterial, undefined);
		assert.equal(modalProps.initialShade, undefined);
		assert.equal(modalProps.initialNotes, undefined);
		assert.equal(modalProps.dsdAnalysis, undefined);
		assert.equal(resolveOrderMaterialId({ material: "" }), null);
	});

	it("renders empty unselected material & shade honestly with unlocked Primary CTA (Mandate 8e)", () => {
		const html = renderToStaticMarkup(
			React.createElement(DentalLabCreateOrderSection, {
				activeMainTab: "new_order",
				patientInput: "",
				setPatientInput: () => {},
				availablePatients: [],
				selectedTeeth: [],
				setSelectedTeeth: () => {},
				toggleTooth: () => {},
				selectedMaterialId: "",
				setSelectedMaterialId: () => {},
				selectedShade: "",
				setSelectedShade: () => {},
				selectedLab: "",
				setSelectedLab: () => {},
				allLaboratories: ["Собственная лаборатория клиники"],
				customLabs: [],
				setCustomLabs: () => {},
				effectiveDueDate: "2026-12-30",
				setCustomDueDate: () => {},
				isUrgent: false,
				setIsUrgent: () => {},
				notes: "",
				setNotes: () => {},
				teethCount: 1,
				totalLabCostKopecks: 0,
				totalPatientPriceKopecks: 0,
				netClinicRevenueKopecks: 0,
				handleCreateOrder: () => {},
				handlePrintA5Blank: () => {},
				handleCourierBlank: () => {},
			}),
		);
		assert.equal(html.includes("Выберите материал"), true);
		assert.equal(html.includes("не выбран"), true);
		assert.equal(hasDisabledButtonAttr(html), false);

		const printHtml = renderToStaticMarkup(
			React.createElement(DentalLabStudioPrintTab, {
				currentPrintOrder: {
					id: "draft-1",
					orderNumber: "НЗ-ЧЕРНОВИК",
					patientName: "Пациент",
					doctorName: "Врач",
					teeth: [],
					materialId: "",
					shadeCode: "",
					stage: "scan_sent",
					labCostKopecks: 0,
					patientPriceKopecks: 0,
					laboratoryName: "Собственная лаборатория",
					createdAt: "2026-12-27",
					dueDate: "2027-01-02",
				},
				printMaterial: null,
				onBackToRegistry: () => {},
			}),
		);
		assert.equal(printHtml.includes("Материал не выбран"), true);
	});

	it("returns [] from calculateWheelerToothMetrics when arch height/width/scale are zero or non-finite", () => {
		assert.deepEqual(calculateWheelerToothMetrics(360, 0, 0.09), []);
		assert.deepEqual(calculateWheelerToothMetrics(0, 100, 0.09), []);
		assert.deepEqual(calculateWheelerToothMetrics(360, 100, 0), []);
		assert.deepEqual(calculateWheelerToothMetrics(360, 100, Number.NaN), []);
		assert.deepEqual(calculateWheelerToothMetrics(360, -20, 0.09), []);

		const zeroHeightSidebarHtml = renderToStaticMarkup(
			React.createElement(DsdMetricsSidebar, {
				landmarks: {
					...DEFAULT_DSD_LANDMARKS,
					teethArchHeight: 0,
				},
				calibration: DEFAULT_DSD_CALIBRATION,
				guides: {
					bipupillary: true,
					midline: true,
					smileArc: true,
					goldenRatio: true,
					calibration: true,
				},
				hasPhoto: true,
				rotationDegrees: 0,
				onToggleGuide: () => {},
				onRotatePhoto: () => {},
				onAutoLevel: () => {},
				onApplyToTreatmentPlanAndLab: () => {},
				onResetToNorm: () => {},
			}),
		);
		assert.equal(zeroHeightSidebarHtml.includes("Ширина/высота: —"), true);
		assert.equal(zeroHeightSidebarHtml.includes("Ширина/высота: 80%"), false);
		assert.equal(
			zeroHeightSidebarHtml.includes("Откалибруйте линейку и границы дуги, чтобы рассчитать пропорции зубов."),
			true,
		);
	});

	it("renders real Wheeler SSOT proportions (no hardcoded 61.8%/38.2% or 80%) in DsdMetricsSidebar", () => {
		const metricsSidebarHtml = renderToStaticMarkup(
			React.createElement(DsdMetricsSidebar, {
				landmarks: DEFAULT_DSD_LANDMARKS,
				calibration: DEFAULT_DSD_CALIBRATION,
				guides: {
					bipupillary: true,
					midline: true,
					smileArc: true,
					goldenRatio: true,
					calibration: true,
				},
				rotationDegrees: 0,
				onToggleGuide: () => {},
				onRotatePhoto: () => {},
				onAutoLevel: () => {},
				onApplyToTreatmentPlanAndLab: () => {},
				onResetToNorm: () => {},
			}),
		);
		assert.equal(metricsSidebarHtml.includes("tab-dsd-lab-order"), true);
		assert.equal(metricsSidebarHtml.includes("11 / 21"), true);
		assert.equal(metricsSidebarHtml.includes("Ширина/высота: 86%"), true);
		assert.equal(metricsSidebarHtml.includes("62%"), true);
		assert.equal(metricsSidebarHtml.includes("38%"), true);
		assert.equal(metricsSidebarHtml.includes("61.8%"), false);
		assert.equal(metricsSidebarHtml.includes("38.2%"), false);
		assert.equal(metricsSidebarHtml.includes("Ширина/высота: 80%"), false);
	});
});
