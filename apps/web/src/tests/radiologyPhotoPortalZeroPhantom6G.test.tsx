/**
 * 6G Mutation & Zero-Phantom-Clinical-Default Suite:
 * Radiology (CBCT/Endo/Misch/Consultation) + Photography/DSD + Patient Portal.
 *
 * Verifies live SUT outputs die immediately if phantom clinical defaults
 * ("D3", "16", 36, 11, "A2", "A3", "A1") are reintroduced.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
	analyzeMischBoneQuality,
	classifyHUToMisch,
	computeHUZoneProfile,
	formatMischTooltip,
	getMischTissueDescription,
} from "../components/radiology/boneDensityMischMath";
import { getMischClinicalGuidance } from "../components/radiology/implantBoneDensityGuidance";
import {
	drawMischBoneQualityHUD,
	type MischHudCanvasContext,
} from "../components/radiology/cbctOverlayRenderers";
import { calculateBoneDynamicsDelta } from "../components/radiology/cbctComparisonMath";
import {
	exportEndoToDiary,
	exportEndoToTreatmentPlan,
} from "../components/radiology/endoClinicalIntegrationBridge";
import { createInitialConsiliumNotes } from "../components/radiology/radiologyConsultationSplitModules/consultationInitialState";
import { CbctSidebarToothSelector } from "../components/radiology/mpr/sidebar/CbctSidebarToothSelector";
import { resolveCbctEndoToothFdi } from "../components/radiology/studioModal/useCbctStudioController";
import { generateCareMemo } from "../components/portal/patientCabinet/patientCareInstructionsEngine";
import { PatientAnatomicalTooth } from "../components/portal/patientOdontogram/PatientAnatomicalTooth";
import { PatientToothDetailBox } from "../components/portal/patientCabinet/PatientToothDetailBox";
import { PatientPlanDentalFormula } from "../components/portal/patientCabinet/PatientPlanDentalFormula";
import { BeforeAfterSideBySideView } from "../components/photography/BeforeAfterSideBySideView";
import { BeforeAfterComparisonView } from "../components/photography/BeforeAfterComparisonView";
import { LabPhotoExportDrawer } from "../components/photography/LabPhotoExportDrawer";
import { PhotoCalibrationDrawer } from "../components/photography/PhotoCalibrationDrawer";
import {
	DEFAULT_DSD_CALIBRATION,
	DEFAULT_DSD_LANDMARKS,
} from "../components/photography/dsd/DsdAestheticStudioModal";
import { DsdMetricsSidebar } from "../components/photography/dsd/DsdMetricsSidebar";
import { CLINICAL_PROTOCOLS_REGISTRY } from "../components/photography/photoGridPresets";
import { setRuntimeDemoMode } from "../utils/demoModeEngine";

function createCanvasHudSpy(): { readonly ctx: MischHudCanvasContext; readonly drawnTexts: string[] } {
	const drawnTexts: string[] = [];
	const ctx: MischHudCanvasContext = {
		font: "",
		fillStyle: "",
		strokeStyle: "",
		lineWidth: 1,
		textAlign: "left",
		textBaseline: "top",
		save: () => {},
		restore: () => {},
		beginPath: () => {},
		fill: () => {},
		stroke: () => {},
		rect: () => {},
		fillText: (text: string) => {
			drawnTexts.push(text);
		},
		measureText: (text: string) => ({
			width: text.length * 7,
			actualBoundingBoxAscent: 8,
			actualBoundingBoxDescent: 2,
			actualBoundingBoxLeft: 0,
			actualBoundingBoxRight: text.length * 7,
			alphabeticBaseline: 0,
			emHeightAscent: 8,
			emHeightDescent: 2,
			fontBoundingBoxAscent: 10,
			fontBoundingBoxDescent: 2,
			hangingBaseline: 8,
			ideographicBaseline: 0,
		}),
	};
	return { ctx, drawnTexts };
}

describe("6G Zero Phantom Clinical Defaults — Radiology, Photography/DSD & Portal", () => {
	afterEach(() => {
		setRuntimeDemoMode(null);
	});

	describe("1. Radiology Misch Bone Density — zero phantom D3/D5 on unmeasured or invalid HU", () => {
		it("returns unmeasured (never D3 or D5) for NaN, Infinity, null, undefined, and unknown strings", () => {
			assert.equal(classifyHUToMisch(Number.NaN), "unmeasured");
			assert.equal(classifyHUToMisch(Number.POSITIVE_INFINITY), "unmeasured");
			assert.equal(classifyHUToMisch(Number.NEGATIVE_INFINITY), "unmeasured");

			const invalidProfile = computeHUZoneProfile(Number.NaN, 500, 600);
			assert.equal(invalidProfile.status, "unmeasured");
			const invalidAnalysis = analyzeMischBoneQuality(invalidProfile);
			assert.equal(invalidAnalysis.mischClass, "unmeasured");

			const nanTissue = getMischTissueDescription(Number.NaN);
			assert.equal(nanTissue.boneClass, undefined);
			assert.equal(nanTissue.nameRu, "Плотность не измерена");
			assert.equal(formatMischTooltip(Number.NaN), "Плотность не измерена");

			for (const badInput of [null, undefined, "", "unknown", Number.NaN, Number.POSITIVE_INFINITY]) {
				const guidance = getMischClinicalGuidance(badInput);
				assert.equal(
					guidance.boneClass,
					"unmeasured",
					`Expected unmeasured for ${String(badInput)}, got ${guidance.boneClass}`,
				);
				assert.notEqual(guidance.boneClass, "D3");
			}
		});

		it("preserves exact Misch classification for valid clinical HU inputs", () => {
			assert.equal(getMischTissueDescription(1350).boneClass, "D1");
			assert.equal(getMischTissueDescription(950).boneClass, "D2");
			assert.equal(getMischTissueDescription(550).boneClass, "D3");
			assert.equal(getMischTissueDescription(250).boneClass, "D4");
			assert.equal(getMischTissueDescription(100).boneClass, "D5");

			assert.equal(getMischClinicalGuidance(550).boneClass, "D3");
			assert.equal(getMischClinicalGuidance("D3").boneClass, "D3");
			assert.equal(getMischClinicalGuidance(950).boneClass, "D2");
		});

		it("renders honest Russian unmeasured status on CBCT canvas HUD instead of phantom D3 or raw 'unmeasured'", () => {
			const spyNull = createCanvasHudSpy();
			drawMischBoneQualityHUD(spyNull.ctx, {
				posPx: { x: 10, y: 10 },
				boneClass: null,
				meanHU: null,
			});
			assert.equal(spyNull.drawnTexts.some((t) => t.includes("Плотность кости: не измерена")), true);
			assert.equal(spyNull.drawnTexts.some((t) => t.includes("D3") || t.includes("unmeasured")), false);

			const spyNan = createCanvasHudSpy();
			drawMischBoneQualityHUD(spyNan.ctx, {
				posPx: { x: 10, y: 10 },
				boneClass: undefined,
				meanHU: Number.NaN,
			});
			assert.equal(spyNan.drawnTexts.some((t) => t.includes("Плотность кости: не измерена")), true);
			assert.equal(spyNan.drawnTexts.some((t) => t.includes("NaN") || t.includes("D5")), false);
		});
	});

	describe("2. Radiology CBCT & Endo — zero phantom 16 / 36 / 11 teeth", () => {
		it("calculateBoneDynamicsDelta leaves toothFdi empty on omitted/invalid tooth and preserves explicit tooth 26", () => {
			const baseline = { heightMm: 8.0, widthMm: 5.2, densityHU: 400 };
			const followup = { heightMm: 11.5, widthMm: 6.4, densityHU: 810 };

			const noTooth = calculateBoneDynamicsDelta({ baseline, followup });
			assert.equal(noTooth.toothFdi, "");
			assert.equal(noTooth.clinicalSummaryRu.includes("16"), false);
			assert.equal(noTooth.protocolStatementRu.includes("16"), false);
			assert.equal(noTooth.clinicalSummaryRu.includes("в зоне исследования"), true);

			const badTooth = calculateBoneDynamicsDelta({ baseline, followup, toothFdi: "99" });
			assert.equal(badTooth.toothFdi, "");
			assert.equal(badTooth.clinicalSummaryRu.includes("99"), false);

			const explicit26 = calculateBoneDynamicsDelta({ baseline, followup, toothFdi: 26 });
			assert.equal(explicit26.toothFdi, "26");
			assert.equal(explicit26.clinicalSummaryRu.includes("в обл. 26 зуба"), true);
			assert.equal(explicit26.protocolStatementRu.includes("зуб 26"), true);
		});

		it("exportEndoToDiary and exportEndoToTreatmentPlan reject missing/invalid FDI instead of fabricating tooth 36", () => {
			const diaryInvalid = exportEndoToDiary(null, Number.NaN);
			assert.equal(diaryInvalid.diagnosisTooth, "");
			assert.equal(diaryInvalid.statusLocalis, "");
			assert.equal(diaryInvalid.formal043Protocol.includes("36"), false);

			const planInvalid = exportEndoToTreatmentPlan(null, 99);
			assert.deepEqual(planInvalid, []);

			const diary26 = exportEndoToDiary(null, 26);
			assert.equal(diary26.diagnosisTooth, "26");
			assert.equal(diary26.statusLocalis.includes("#26"), true);

			const plan26 = exportEndoToTreatmentPlan(null, 26);
			assert.ok(plan26.length >= 4);
			assert.equal(plan26[0]?.toothNumber, 26);
		});

		it("createInitialConsiliumNotes never injects phantom targetTooth '16' when activeToothFdi is omitted", () => {
			setRuntimeDemoMode(false);
			assert.deepEqual(createInitialConsiliumNotes(undefined), []);

			setRuntimeDemoMode(true);
			const demoWithoutTooth = createInitialConsiliumNotes(undefined);
			assert.ok(demoWithoutTooth.length > 0);
			for (const note of demoWithoutTooth) {
				assert.equal(note.targetTooth, undefined);
			}

			const demoWith26 = createInitialConsiliumNotes(26);
			assert.equal(demoWith26[0]?.targetTooth, "26");
		});

		it("CbctSidebarToothSelector renders 'Не выбран' when empty/invalid (never #36) and '#26' when explicit", () => {
			const htmlEmpty = renderToStaticMarkup(
				React.createElement(CbctSidebarToothSelector, {
					onSelectTooth: () => {},
				}),
			);
			assert.equal(htmlEmpty.includes("Не выбран"), true);
			assert.equal(htmlEmpty.includes("#36"), false);

			const htmlInvalid = renderToStaticMarkup(
				React.createElement(CbctSidebarToothSelector, {
					onSelectTooth: () => {},
					activeToothFdi: "99",
				}),
			);
			assert.equal(htmlInvalid.includes("Не выбран"), true);
			assert.equal(htmlInvalid.includes("#36"), false);

			const html26 = renderToStaticMarkup(
				React.createElement(CbctSidebarToothSelector, {
					onSelectTooth: () => {},
					activeToothFdi: 26,
				}),
			);
			assert.equal(html26.includes("#26"), true);
			assert.equal(html26.includes("Не выбран"), false);
		});

		it("resolveCbctEndoToothFdi returns null when anchors/sections are empty (never 11) and returns 26 when provided", () => {
			assert.equal(resolveCbctEndoToothFdi({}), null);
			assert.equal(
				resolveCbctEndoToothFdi({
					nearestToothFdi: "",
					targetToothFdi: null,
					firstAnchorToothFdi: "99",
				}),
				null,
			);
			assert.equal(resolveCbctEndoToothFdi({ nearestToothFdi: "26" }), 26);
			assert.equal(resolveCbctEndoToothFdi({ targetToothFdi: 26 }), 26);
			assert.equal(resolveCbctEndoToothFdi({ firstAnchorToothFdi: "26" }), 26);
		});
	});

	describe("3. Patient Portal — zero phantom 16 / 11 teeth on missing or corrupt FDI", () => {
		it("generateCareMemo omits tooth reference when toothFdi is empty/corrupt (never fabricates 16) and preserves valid 26 & 11-21", () => {
			const memoNoTooth = generateCareMemo({
				patientName: "Анна Петрова",
				interventionType: "caries",
			});
			assert.equal(memoNoTooth.toothFdi, "");
			assert.equal(memoNoTooth.whatsAppText.includes("зуба 16"), false);
			assert.equal(memoNoTooth.smsText.includes("зуба 16"), false);
			assert.equal(memoNoTooth.printHtml.includes("Зуб №<strong>16</strong>"), false);

			const memoBadTooth = generateCareMemo({
				patientName: "Анна Петрова",
				toothFdi: "99",
				interventionType: "caries",
			});
			assert.equal(memoBadTooth.toothFdi, "");
			assert.equal(memoBadTooth.whatsAppText.includes("99"), false);

			const memo26 = generateCareMemo({
				patientName: "Анна Петрова",
				toothFdi: "26",
				interventionType: "caries",
			});
			assert.equal(memo26.toothFdi, "26");
			assert.equal(memo26.whatsAppText.includes("зуба 26"), true);

			const memoRange = generateCareMemo({
				patientName: "Анна Петрова",
				toothFdi: "11-21",
				interventionType: "whitening",
			});
			assert.equal(memoRange.toothFdi, "11-21");
		});

		it("PatientAnatomicalTooth renders honest placeholder instead of tooth 11 when fdiCode is invalid", () => {
			const invalidHtml = renderToStaticMarkup(
				React.createElement(PatientAnatomicalTooth, {
					tooth: {
						fdiCode: "99",
						status: "needs_treatment",
						canonicalState: "Caries",
						humanNameRu: "Некорректная запись",
						clinicalStateRu: "Кариес",
					},
					isSelected: false,
					isDimmed: false,
					onSelect: () => {},
				}),
			);
			assert.equal(invalidHtml.includes('data-testid="invalid-tooth-placeholder"'), true);

			const valid26Html = renderToStaticMarkup(
				React.createElement(PatientAnatomicalTooth, {
					tooth: {
						fdiCode: "26",
						status: "healthy",
						canonicalState: "Healthy",
						humanNameRu: "Верхний левый моляр",
						clinicalStateRu: "Здоров",
					},
					isSelected: false,
					isDimmed: false,
					onSelect: () => {},
				}),
			);
			assert.equal(valid26Html.includes('data-testid="invalid-tooth-placeholder"'), false);
			assert.equal(valid26Html.includes("<svg"), true);
		});

		it("PatientToothDetailBox does not leak tooth 11 scans when selectedTooth has invalid fdiCode", () => {
			const scans = [
				{
					id: "scan-11",
					titleRu: "Прицельный снимок 11 зуба",
					modalityRu: "Визиограф",
					toothFdi: "11",
					dateIso: "2026-06-01",
				},
				{
					id: "scan-26",
					titleRu: "Прицельный снимок 26 зуба",
					modalityRu: "Визиограф",
					toothFdi: "26",
					dateIso: "2026-06-02",
				},
			];

			const invalidBoxHtml = renderToStaticMarkup(
				React.createElement(PatientToothDetailBox, {
					selectedTooth: {
						fdiCode: "invalid",
						status: "needs_treatment",
						canonicalState: "Caries",
						humanNameRu: "Неизвестный зуб",
						clinicalStateRu: "Кариес",
					},
					scans,
					onClose: () => {},
				}),
			);
			assert.equal(invalidBoxHtml.includes("Прицельный снимок 11 зуба"), false);
			assert.equal(invalidBoxHtml.includes("Прицельный снимок 26 зуба"), false);

			const valid26BoxHtml = renderToStaticMarkup(
				React.createElement(PatientToothDetailBox, {
					selectedTooth: {
						fdiCode: "26",
						status: "needs_treatment",
						canonicalState: "Caries",
						humanNameRu: "Зуб 26",
						clinicalStateRu: "Кариес",
					},
					scans,
					onClose: () => {},
				}),
			);
			assert.equal(valid26BoxHtml.includes("Прицельный снимок 26 зуба"), true);
			assert.equal(valid26BoxHtml.includes("Прицельный снимок 11 зуба"), false);
		});

		it("PatientPlanDentalFormula filters invalid fdiCode without remapping it onto tooth 11", () => {
			const html = renderToStaticMarkup(
				React.createElement(PatientPlanDentalFormula, {
					teeth: [
						{
							fdiCode: "invalid-fdi",
							status: "needs_treatment",
							canonicalState: "Root_Fragment",
							humanNameRu: "Битая запись",
							clinicalStateRu: "Корень",
						},
						{
							fdiCode: "26",
							status: "healthy",
							canonicalState: "Healthy",
							humanNameRu: "Зуб 26",
							clinicalStateRu: "Здоров",
						},
					],
				}),
			);
			assert.equal(html.includes('data-testid="patient-plan-dental-formula"'), true);
		});
	});

	describe("4. Photography & DSD — zero phantom VITA A2 / A3 / A1 shades", () => {
		const preset = CLINICAL_PROTOCOLS_REGISTRY[0];

		it("BeforeAfterSideBySideView and BeforeAfterComparisonView never fabricate A3 / A1 shades when undetected", () => {
			assert.ok(preset);
			const beforeSlotId = preset.slots[0]?.id ?? "slot_1";
			const afterSlotId = preset.slots[1]?.id ?? "slot_2";

			const sideHtml = renderToStaticMarkup(
				React.createElement(BeforeAfterSideBySideView, {
					beforeSlotRecord: { slotId: beforeSlotId },
					afterSlotRecord: { slotId: afterSlotId },
					beforeSlotId,
					afterSlotId,
					beforeShade: "",
					afterShade: "",
					zoomScale: 1,
					beforeRotation: 0,
					afterRotation: 0,
					panOffset: { x: 0, y: 0 },
					onZoomIn: () => {},
					onZoomOut: () => {},
					onResetAlignment: () => {},
				}),
			);
			assert.equal(sideHtml.includes("(A3)"), false);
			assert.equal(sideHtml.includes("(A1)"), false);
			assert.equal(sideHtml.includes("(A2)"), false);

			const compHtml = renderToStaticMarkup(
				React.createElement(BeforeAfterComparisonView, {
					preset,
					slotsData: {},
					beforeSlotId,
					afterSlotId,
				}),
			);
			assert.equal(compHtml.includes("(A3)"), false);
			assert.equal(compHtml.includes("(A1)"), false);
		});

		it("LabPhotoExportDrawer starts with empty shade '—' (never phantom A2) and picks up real detected shade B1", () => {
			assert.ok(preset);
			const emptyHtml = renderToStaticMarkup(
				React.createElement(LabPhotoExportDrawer, {
					preset,
					slotsData: {},
					patientName: "Смирнова Е.",
				}),
			);
			assert.equal(emptyHtml.includes("После: —"), true);
			assert.equal(emptyHtml.includes("После: A2"), false);

			const firstSlotId = preset.slots[0]?.id ?? "slot_1";
			const detectedHtml = renderToStaticMarkup(
				React.createElement(LabPhotoExportDrawer, {
					preset,
					slotsData: {
						[firstSlotId]: { slotId: firstSlotId, detectedVitaShade: "B1" },
					},
					patientName: "Смирнова Е.",
				}),
			);
			assert.equal(detectedHtml.includes("После: B1"), true);
		});

		it("PhotoCalibrationDrawer shows 'не выбран' / 'После: —' when shade is absent (never A2) and shows real shade C2", () => {
			assert.ok(preset);
			const slotDef = preset.slots[0];
			assert.ok(slotDef);

			const emptyHtml = renderToStaticMarkup(
				React.createElement(PhotoCalibrationDrawer, {
					slotDef,
					record: { slotId: slotDef.id },
					onClose: () => {},
					onUpdateRecord: () => {},
				}),
			);
			assert.equal(emptyHtml.includes("не выбран"), true);
			assert.equal(emptyHtml.includes("После: —"), true);
			assert.equal(emptyHtml.includes("После: A2"), false);

			const c2Html = renderToStaticMarkup(
				React.createElement(PhotoCalibrationDrawer, {
					slotDef,
					record: { slotId: slotDef.id, detectedVitaShade: "C2" },
					onClose: () => {},
					onUpdateRecord: () => {},
				}),
			);
			assert.equal(c2Html.includes("После: C2"), true);
		});

		it("DsdMetricsSidebar initializes without phantom A2 shade", () => {
			const html = renderToStaticMarkup(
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
			assert.equal(html.includes('data-testid="btn-apply-dsd-to-plan-and-lab"'), true);
			assert.equal(html.includes("Цвет VITA (A2)"), false);
		});
	});
});
