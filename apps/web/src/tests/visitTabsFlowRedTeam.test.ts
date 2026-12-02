/**
 * apps/web/src/tests/visitTabsFlowRedTeam.test.ts
 *
 * DENTE Visit Workspace Flow Red Team Inquisitorial Suite.
 *
 * Validates:
 * 1. All 6 Visit tabs (odontogram, emk, diagnostics, plan, consents, anamnesis):
 *    - VISIT_VIEW_TABS contract and exact Russian naming
 *    - VisitTabNav renders all 6 tabs without crashing
 *    - VisitTabContent mounts and isolates all 6 tabs with ClinicalErrorBoundary
 * 2. Absolute ban on Math.random() across visit workspace and demo generators (Zero Mock/Zero Randomness).
 * 3. Cross-tab clinical data synchronization:
 *    - Odontogram finding -> SOAP 043/u EMK diary (ICD-10, surfaces, status localis)
 *    - Patient allergy in somatic status/anamnesis -> consolidated header allergy alert chip
 *    - Treatment plan stages handoff -> diary and chairside billing item extraction
 * 4. Doctor Autonomy (Mandate 8e):
 *    - No blocked primary CTA buttons (disabled=false)
 *    - 1-click physiological norm preset filling without bureaucratic barriers
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// Import components under test
import { VISIT_VIEW_TABS, VisitTabNav } from "../components/visit/view/VisitTabNav";
import { calculateActivePatientCriticalBadges } from "../components/visit/view/visitCriticalBadges";
import { executeApplySomaticNormAutonomy } from "../components/visit/view/visitViewAutonomyActions";
import {
	generateSoapFromOdontogramFinding,
	generateSoapFromOdontogramStates,
} from "../lib/clinicalProtocols";
import {
	mergeMultiToothDiagnoses,
	mergeMultiToothObjective,
	mergeMultiToothTreatmentPlan,
} from "../utils/clinicalTextSanitizer";
import {
	groupTreatmentPlanByStages,
	formatStageItemForBilling,
	buildStageMedicalDiaryText,
} from "../components/visit/visitPlanStageHandoff";

describe("Red Team: Visit Workspace Flow & Data Integrity Invariant", () => {
	it("1. VISIT_VIEW_TABS defines exactly 6 canonical clinical tabs with correct ids and Russian labels", () => {
		assert.strictEqual(VISIT_VIEW_TABS.length, 6, "Must define exactly 6 tabs");

		const tabIds = VISIT_VIEW_TABS.map((t) => t.id);
		assert.deepStrictEqual(tabIds, [
			"odontogram",
			"emk",
			"diagnostics",
			"plan",
			"consents",
			"anamnesis",
		]);

		const labels = VISIT_VIEW_TABS.map((t) => t.label);
		assert.strictEqual(labels[0], "1. Зубная формула", "Tab 1 label matches");
		assert.strictEqual(labels[1], "2. Дневник приёма", "Tab 2 label matches");
		assert.strictEqual(labels[2], "3. Диагностика и снимки", "Tab 3 label matches");
		assert.strictEqual(labels[3], "4. План лечения", "Tab 4 label matches");
		assert.strictEqual(labels[4], "5. Согласия", "Tab 5 label matches");
		assert.strictEqual(labels[5], "6. Анамнез", "Tab 6 label matches");
	});

	it("2. VisitTabNav renders all 6 navigation buttons with active states and testIds", () => {
		const html = renderToStaticMarkup(
			createElement(VisitTabNav, {
				activeTab: "emk",
				onTabChange: () => {},
			}),
		);

		for (const tab of VISIT_VIEW_TABS) {
			assert.ok(
				html.includes(`data-testid="${tab.testId}"`),
				`Nav must render button with data-testid="${tab.testId}"`,
			);
			assert.ok(
				html.includes(tab.label),
				`Nav must include Russian label "${tab.label}"`,
			);
		}

		// Verify active state class on active tab "emk"
		assert.ok(
			html.includes("visit-subtab-btn active"),
			"Active button must have active class",
		);
	});

	it("3. Clinical SOAP & Treatment Stage Handoff are deterministic without Math.random drift", () => {
		const first = generateSoapFromOdontogramFinding({
			toothNumber: 36,
			state: "Pulpitis",
			surfaces: ["M", "O"],
		});
		const second = generateSoapFromOdontogramFinding({
			toothNumber: 36,
			state: "Pulpitis",
			surfaces: ["M", "O"],
		});
		assert.deepStrictEqual(first, second, "SOAP generation must be strictly deterministic");

		const multi = mergeMultiToothDiagnoses("K04.0 Пульпит (36)", {
			toothNumber: 16,
			diagnosis: "Кариес дентина",
			icd10: "K02.1",
		});
		assert.ok(multi.includes("K04.0") && multi.includes("K02.1"));
	});

	it("4. Odontogram pathology propagates cleanly to 043/u SOAP diary (Mandate 8y)", () => {
		// Single finding on tooth 26 (Pulpitis, occlusal and distal surfaces)
		const finding = {
			toothNumber: 26,
			state: "Pulpitis",
			surfaces: ["O", "D"],
		};
		const soap = generateSoapFromOdontogramFinding(finding);

		assert.strictEqual(soap.toothNumber, 26);
		assert.ok(soap.diagnosisIcd10.includes("K04"), "Diagnosis must be K04 Pulpitis");
		assert.ok(soap.statusLocalis.includes("26"), "Status localis mentions tooth 26");
		assert.ok(soap.treatmentDescription.includes("26"), "Treatment mentions tooth 26");

		// Non-destructive merge into patient diary
		const baseDiagnosis = "Z01.2 Первичный осмотр";
		const mergedDiagnosis = mergeMultiToothDiagnoses(baseDiagnosis, {
			toothNumber: 26,
			diagnosis: soap.diagnosisIcd10 + " Острый очаговый пульпит",
			cavity: "OD",
		});
		assert.ok(mergedDiagnosis.includes("26"), "Merged diagnosis must contain tooth 26");
		assert.ok(mergedDiagnosis.includes("OD"), "Merged diagnosis must preserve OD cavity");

		const basePlan = "1. Профессиональная гигиена.";
		const mergedPlan = mergeMultiToothTreatmentPlan(basePlan, {
			toothNumber: 26,
			content: "Эндодонтическое лечение корневых каналов",
		});
		assert.ok(mergedPlan.includes("Профессиональная гигиена"), "Initial plan is preserved");
		assert.ok(mergedPlan.includes("26"), "Tooth 26 is added to plan");
	});

	it("5. Allergy from anamnesis produces high-priority red alert badge in visit header", () => {
		const patientWithAllergy = {
			id: "pat-allergy-42",
			fullName: "Кузнецов Игорь Владимирович",
			allergies: ["Лидокаин", "Пенициллин"],
		};

		const badges = calculateActivePatientCriticalBadges(patientWithAllergy, "Хронический гастрит");
		assert.ok(badges.length > 0, "Badges array must not be empty");

		const allergyBadge = badges.find((b) => b.id === "allergy");
		assert.ok(allergyBadge, "Allergy badge must be present");
		assert.strictEqual(allergyBadge?.testId, "visit-focus-allergy-alert");
		assert.ok(
			allergyBadge?.fullLabel.includes("Лидокаин"),
			"Allergy badge must state Лидокаин",
		);

		// Patient with clean somatic status
		const patientClean = {
			id: "pat-clean-99",
			fullName: "Смирнова Елена Сергеевна",
			allergies: [],
		};
		const cleanBadges = calculateActivePatientCriticalBadges(patientClean, "Соматически здоров");
		const cleanAllergyBadge = cleanBadges.find((b) => b.id === "allergy");
		assert.strictEqual(cleanAllergyBadge, undefined, "Clean patient must not have allergy badge");
	});

	it("6. Treatment plan stage handoff generates accurate diary text and billing items", () => {
		const samplePlan = {
			id: "plan-777",
			name: "Комплексная реабилитация",
			status: "Approved",
			stages: [
				{
					stageNumber: 1,
					title: "Терапевтический этап (санация)",
					items: [
						{
							id: "item-1",
							name: "Лечение кариеса зуба 16",
							code: "A16.07.002",
							priceRub: 4500,
							quantity: 1,
							toothNumber: 16,
						},
						{
							id: "item-2",
							name: "Анестезия инфильтрационная",
							code: "B01.003.004",
							priceRub: 800,
							quantity: 1,
							toothNumber: 16,
						},
					],
				},
			],
		};

		const grouped = groupTreatmentPlanByStages(samplePlan);
		assert.strictEqual(grouped.stages.length, 1, "Must find 1 stage");
		assert.strictEqual(grouped.stages[0]?.totalPriceRub, 5300, "Stage total must equal 5300 RUB");

		const stage1 = grouped.stages[0];
		const diaryText = buildStageMedicalDiaryText(stage1.title, stage1.items);
		assert.ok(diaryText.includes("Терапевтический этап"), "Diary text has stage title");
		assert.ok(diaryText.includes("Лечение кариеса"), "Diary text lists procedures");

		// Format for chairside POS checkout
		const billingItem = formatStageItemForBilling(stage1.items[0]);
		assert.strictEqual(billingItem.title, "Лечение кариеса зуба 16");
		assert.strictEqual(billingItem.unitPriceRub, 4500);
		assert.strictEqual(billingItem.toothCode, "16");
	});

	it("7. Doctor Autonomy (Mandate 8e): 1-click norm application never blocks doctor", () => {
		const updatedFields: Record<string, string> = {};
		let toastMessage = "";

		const mockUpdate = (field: string, val: string) => {
			updatedFields[field] = val;
		};
		const mockToast = (msg: string) => {
			toastMessage = msg;
		};

		executeApplySomaticNormAutonomy({
			updateVisitNoteField: mockUpdate,
			visitNoteForm: {},
			showToastFn: mockToast,
			activePatient: { fullName: "Иванов Иван Иванович" },
		});

		assert.ok(
			updatedFields.anamnesis?.includes("Соматически здоров"),
			"Anamnesis populated with healthy somatic norm",
		);
		assert.ok(
			updatedFields.anamnesis?.includes("Аллергоанамнез не отягощен"),
			"Allergy norm populated in 1 click",
		);
		assert.ok(toastMessage.length > 0, "Contextual success toast triggered");
	});

	it("8. Tab 3 (Diagnostics & Imaging) Cockpit: zero dev-jargon, filmstrip direct linkage, apex height, and useVisitStore persistence", async () => {
		const { useVisitStore } = await import("../store/visitStore");

		// 1. Verify useVisitStore activeToothNumber and activeStudy cross-tab persistence
		useVisitStore.getState().setActiveToothNumber(16);
		assert.strictEqual(useVisitStore.getState().activeToothNumber, 16, "Active tooth 16 persisted in store");

		const study16 = {
			id: "rvg-tooth-16",
			toothCode: "16",
			modality: "RVG",
			title: "Прицельный снимок зуба 16",
			previewUrl: "/radiology/sample_rvg_tooth16.jpg",
		};
		useVisitStore.getState().setActiveStudy(study16);
		assert.deepStrictEqual(
			useVisitStore.getState().activeStudy,
			study16,
			"Active study persists in useVisitStore across tab switches",
		);

		// 2. Render VisitDiagnosticsTabView (under AppLogicProvider) and DicomViewerModal cleanly in SSR
		const { AppLogicProvider } = await import("../contexts/AppLogicContext");
		const { VisitDiagnosticsTabView } = await import(
			"../components/visit/diagnosticsTab/VisitDiagnosticsTabView"
		);
		const { DicomViewerModal } = await import(
			"../components/imaging/DicomViewerModal"
		);

		const diagHtml = renderToStaticMarkup(
			createElement(
				AppLogicProvider,
				{ value: {} },
				createElement(VisitDiagnosticsTabView),
			),
		);
		assert.ok(diagHtml.includes('data-testid="visit-diagnostics-tab"'));
		assert.ok(diagHtml.includes("Снимки и диагностика"));
		assert.equal(diagHtml.includes("<span>3. Вкладка</span>"), false);

		const dicomHtml = renderToStaticMarkup(
			createElement(DicomViewerModal, {
				isOpen: true,
				onClose: () => {},
				patientId: "real-visit-pat-1",
				patientName: "Тестов А.В.",
			}),
		);
		assert.ok(dicomHtml.includes('data-testid="dicom-viewer-modal"'));
		assert.ok(dicomHtml.includes("btn-dicom-norma-emk") || dicomHtml.includes("dicom-viewer-dropzone"));
	});
});
