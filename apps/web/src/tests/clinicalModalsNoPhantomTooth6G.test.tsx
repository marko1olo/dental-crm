/**
 * clinicalModalsNoPhantomTooth6G.test.tsx — 6Г мутационный тест-сьют (Mandates 8e, 8bi, 8bm, 8wx).
 *
 * Проверяет реальные SUT (EndodonticStudioModal, ChairsideEndoQuickBar, VisionOverlayLayer,
 * MedicalRecordStudioModal, RecordDiariesTab, orchestratorShared, renderClinicalSurface,
 * renderImagingAndLabSurface, ClinicalExamButtons, DEMO_REBOOKING_FALLBACK, transformHelpers,
 * generateEndoCardPrintHtml, generateOrthodonticDiaryNote, DicomStudyCard, DicomQuickAccessActions):
 * 1. При toothNumber = undefined / null НЕТ фантомных зубов 16 / 11 / 36 / 55 и фантомных ID ("doc-1").
 * 2. При явной передаче зуба 24 (или молочного 64) используется строго 24 / 64.
 * 3. Primary CTA НИКОГДА не disabled (8e); попытка сохранения без зуба показывает понятную русскую подсказку.
 * 4. Нет фантомных актёров ("Лечащий врач", "Пациент", "Врач клиники") и тихих обнулений чисел.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	EndodonticStudioModal,
	requireEndoToothOrToast,
	resolveValidEndoTooth,
} from "../components/endo/EndodonticStudioModal";
import { generateEndoCardPrintHtml } from "../components/endo/studioModules/generateEndoCardPrintHtml";
import { ChairsideEndoQuickBar } from "../components/endo/ChairsideEndoQuickBar";
import {
	VisionOverlayLayer,
	resolveVisionReassignTooth,
} from "../components/imaging/VisionOverlayLayer";
import { extractTransformParams } from "../components/imaging/clinicalImageViewer/transformHelpers";
import { DicomStudyCard } from "../components/imaging/dicomImportModal/DicomStudyCard";
import { DicomQuickAccessActions } from "../components/imaging/dicomToolboxRibbonModules/DicomQuickAccessActions";
import {
	ORTHODONTIC_CLINICAL_PRESETS,
	generateOrthodonticDiaryNote,
} from "../components/diagnostics/orthodonticPresets";
import {
	MedicalRecordStudioModal,
	parseOptionalFdiTooth,
} from "../components/emr/MedicalRecordStudioModal";
import { DEFAULT_MEDICAL_CARD_DATA } from "../components/emr/medicalCardCatalogData";
import { buildModalOrchestratorContext } from "../app/orchestratorModules/orchestratorShared";
import { renderClinicalSurface } from "../app/orchestratorModules/renderClinicalSurface";
import { renderImagingAndLabSurface } from "../app/orchestratorModules/renderImagingAndLabSurface";
import { ClinicalExamButtons } from "../components/odontogram/ClinicalExamButtons";
import { DEMO_REBOOKING_FALLBACK } from "../components/analytics/rebookingTypesAndUtils";

const DISABLED_BUTTON_RE = /<button[^>]*\sdisabled(?:\s*=|[\s>])/i;

function renderWithQueryClient(element: React.ReactElement): string {
	const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	return renderToStaticMarkup(
		React.createElement(QueryClientProvider, { client: qc }, element),
	);
}

function findReactElementByTestId(
	node: React.ReactNode,
	testId: string,
): React.ReactElement<Record<string, unknown>> | null {
	if (!node) return null;
	if (Array.isArray(node)) {
		for (const item of node) {
			const found = findReactElementByTestId(item, testId);
			if (found) return found;
		}
		return null;
	}
	if (React.isValidElement<Record<string, unknown>>(node)) {
		if (node.props["data-testid"] === testId) return node;
		const children = node.props.children;
		if (children !== undefined && children !== null) {
			return findReactElementByTestId(children as React.ReactNode, testId);
		}
	}
	return null;
}

describe("Clinical Modals & Orchestrator — Zero Phantom Teeth, Actors & Silent Zeros (6G)", () => {
	describe("1. EndodonticStudioModal & ChairsideEndoQuickBar", () => {
		it("renders honest tooth picker without phantom tooth 16 when toothNumber is undefined or null", () => {
			for (const missingTooth of [undefined, null] as const) {
				const html = renderToStaticMarkup(
					React.createElement(EndodonticStudioModal, {
						isOpen: true,
						onClose: () => {},
						toothNumber: missingTooth,
					}),
				);
				assert.ok(html.includes('data-testid="endo-tooth-picker-empty"'));
				assert.ok(html.includes('data-testid="endo-select-tooth"'));
				assert.ok(html.includes("Выберите зуб для протокола каналов"));
				assert.equal(html.includes("зуб 16"), false, "Must NOT inject phantom tooth 16 in title");
				assert.equal(html.includes("#16"), false, "Must NOT inject phantom tooth #16 in body");
				assert.equal(html.includes("MB1"), false, "Must NOT prefill phantom molar 16 canals");
				assert.ok(html.includes('data-testid="insert-endo-protocol-btn"'));
				assert.equal(DISABLED_BUTTON_RE.test(html), false, "Mandate 8e: Primary CTA is NEVER disabled");
			}

			assert.equal(resolveValidEndoTooth(undefined), null);
			assert.equal(resolveValidEndoTooth(null), null);
			assert.equal(resolveValidEndoTooth(0), null);
			assert.equal(resolveValidEndoTooth(24), 24);
			assert.equal(resolveValidEndoTooth(64), 64);
			assert.equal(requireEndoToothOrToast(null), false);
			assert.equal(requireEndoToothOrToast(24), true);
		});

		it("uses exact passed tooth 24 and primary tooth 64 in EndodonticStudioModal without leaking 16", () => {
			const html24 = renderToStaticMarkup(
				React.createElement(EndodonticStudioModal, {
					isOpen: true,
					onClose: () => {},
					toothNumber: 24,
				}),
			);
			assert.ok(html24.includes("зуб 24"));
			assert.ok(html24.includes("#24"));
			assert.equal(html24.includes("зуб 16"), false);
			assert.equal(html24.includes('data-testid="endo-tooth-picker-empty"'), false);

			const html64 = renderToStaticMarkup(
				React.createElement(EndodonticStudioModal, {
					isOpen: true,
					onClose: () => {},
					toothNumber: 64,
				}),
			);
			assert.ok(html64.includes("зуб 64"));
			assert.ok(html64.includes("#64"));
			assert.equal(html64.includes("зуб 16"), false);
		});

		it("ChairsideEndoQuickBar shows unselected tooth prompt instead of #16, keeps Primary CTA unlocked, and respects 24/64", () => {
			const htmlMissing = renderToStaticMarkup(
				React.createElement(ChairsideEndoQuickBar, { activeTooth: undefined }),
			);
			assert.ok(htmlMissing.includes('data-testid="chairside-endo-no-tooth"'));
			assert.ok(htmlMissing.includes('data-testid="chairside-endo-tooth-select"'));
			assert.equal(htmlMissing.includes("Зуб #16"), false, "Must NOT fallback to phantom tooth #16");
			assert.equal(htmlMissing.includes("Канал MB1"), false, "Must NOT render molar 16 canals");
			assert.ok(htmlMissing.includes("btn-endo-transfer-to-diary"));
			assert.equal(DISABLED_BUTTON_RE.test(htmlMissing), false, "Mandate 8e: Primary CTA is NEVER disabled");

			const html24 = renderToStaticMarkup(
				React.createElement(ChairsideEndoQuickBar, { activeTooth: 24 }),
			);
			assert.ok(html24.includes("Зуб #24"));
			assert.equal(html24.includes("Зуб #16"), false);

			const html64 = renderToStaticMarkup(
				React.createElement(ChairsideEndoQuickBar, { activeTooth: 64 }),
			);
			assert.ok(html64.includes("Зуб #64"));
			assert.equal(html64.includes("Зуб #16"), false);
		});

		it("generateEndoCardPrintHtml omits phantom actor fallbacks when patientName/doctorName are empty", () => {
			const html = generateEndoCardPrintHtml({
				clinicName: "Клиника СтомПлюс",
				clinicPhone: "",
				patientName: "",
				doctorName: "",
				toothNumber: 24,
				toothAnatomicalName: "Первый премоляр верхней челюсти",
				stageStamp: "COMPLETED",
				canals: [],
				irrigation: "NaOCl 3%",
				rotarySystem: "NiTi",
				radiologyControl: "RVG",
				protocolText: "Протокол зуба 24",
				totalRubles: 4500,
			});
			assert.equal(html.includes("<span class=\"meta-val\">Пациент</span>"), false);
			assert.equal(html.includes("<span class=\"meta-val\">Лечащий врач</span>"), false);
			assert.equal(html.includes("Врач-стоматолог: Лечащий врач"), false);
			assert.ok(html.includes("Зуб FDI: #24"));
		});
	});

	describe("2. VisionOverlayLayer & Imaging Transforms / Actor Fallbacks", () => {
		it("VisionOverlayLayer never injects phantom tooth 36 when zone toothCode is empty and preserves explicit 24", () => {
			const htmlNoTooth = renderToStaticMarkup(
				React.createElement(VisionOverlayLayer, {
					studyId: "study-1",
					zones: [
						{
							id: "z-1",
							toothCode: "",
							state: "caries",
							label: "Зона просветления",
							confidence: 0.85,
							box: { x: 0.1, y: 0.2, width: 0.15, height: 0.15 },
						},
					],
				}),
			);
			assert.equal(htmlNoTooth.includes("Зуб 36"), false, "Must NOT show phantom tooth 36");
			assert.ok(htmlNoTooth.includes("Зона просветления"));

			const html24 = renderToStaticMarkup(
				React.createElement(VisionOverlayLayer, {
					studyId: "study-1",
					zones: [
						{
							id: "z-24",
							toothCode: "24",
							state: "caries",
							label: "Кариес апроксимальный",
							confidence: 0.9,
							box: { x: 0.2, y: 0.2, width: 0.1, height: 0.1 },
						},
					],
				}),
			);
			assert.ok(html24.includes("Зуб 24"));
			assert.equal(html24.includes("Зуб 36"), false);

			assert.equal(resolveVisionReassignTooth(""), null);
			assert.equal(resolveVisionReassignTooth("   "), null);
			assert.equal(resolveVisionReassignTooth("24"), "24");
		});

		it("extractTransformParams parses valid CSS numbers strictly and keeps identity defaults on malformed inputs", () => {
			assert.deepEqual(extractTransformParams("translate(12.5px, -3.5px) scale(2.25) rotate(90deg)"), {
				zoom: 2.25,
				panX: 12.5,
				panY: -3.5,
				rotationDeg: 90,
				flipHorizontal: false,
			});
			assert.deepEqual(extractTransformParams("translate(0px, 0px) scale(0.05) rotate(-45deg) scaleX(-1)"), {
				zoom: 0.1,
				panX: 0,
				panY: 0,
				rotationDeg: -45,
				flipHorizontal: true,
			});
			assert.deepEqual(extractTransformParams("none"), {
				zoom: 1,
				panX: 0,
				panY: 0,
				rotationDeg: 0,
				flipHorizontal: false,
			});
		});

		it("DicomStudyCard and DicomQuickAccessActions render honest empty placeholders without phantom actors", () => {
			const cardHtml = renderToStaticMarkup(
				React.createElement(DicomStudyCard, {
					study: {
						id: "st-1",
						title: "КЛКТ верхней челюсти",
						bindingConfidence: 74,
						dicomPatientName: null,
						dicomBirthDate: null,
					},
					actionPendingId: null,
					onBind: () => {},
					onDismiss: () => {},
				}),
			);
			assert.equal(cardHtml.includes("Не указан"), false);
			assert.ok(cardHtml.includes("Тег DICOM: —"));

			const actionsHtml = renderToStaticMarkup(
				React.createElement(DicomQuickAccessActions, {
					patientName: undefined,
					onToggleFullscreen: () => {},
				}),
			);
			assert.equal(actionsHtml.includes(">Пациент<"), false);
		});
	});

	describe("3. MedicalRecordStudioModal, RecordDiariesTab & Orthodontic Presets", () => {
		it("parseOptionalFdiTooth rejects invalid strings without falling back to tooth 11", () => {
			assert.equal(parseOptionalFdiTooth(undefined), null);
			assert.equal(parseOptionalFdiTooth(null), null);
			assert.equal(parseOptionalFdiTooth(""), null);
			assert.equal(parseOptionalFdiTooth("abc"), null);
			assert.equal(parseOptionalFdiTooth(99), null);
			assert.equal(parseOptionalFdiTooth("24"), 24);
			assert.equal(parseOptionalFdiTooth(64), 64);
		});

		it("MedicalRecordStudioModal & RecordDiariesTab do not inject phantom tooth 11 or phantom actors", () => {
			const htmlEmpty = renderWithQueryClient(
				React.createElement(MedicalRecordStudioModal, {
					isOpen: true,
					onClose: () => {},
					initialTab: "diaries",
					initialData: {
						...DEFAULT_MEDICAL_CARD_DATA,
						passport: {
							...DEFAULT_MEDICAL_CARD_DATA.passport,
							patientFullName: "",
							attendingDoctorFullName: "",
						},
						visitDiaries: [],
					},
				}),
			);
			assert.equal(htmlEmpty.includes("<strong>Пациент</strong>"), false);
			assert.equal(htmlEmpty.includes("<strong>Врач клиники</strong>"), false);
			assert.ok(htmlEmpty.includes('data-testid="input-inline-diary-tooth"'));
			const toothInputMatch = htmlEmpty.match(/<input[^>]*data-testid="input-inline-diary-tooth"[^>]*>/);
			assert.ok(toothInputMatch, "Diary tooth input must render");
			assert.equal(toothInputMatch[0].includes('value="11"'), false, "Diary tooth must NOT default to phantom 11");
			assert.ok(toothInputMatch[0].includes('value=""'), "Diary tooth must stay empty until selected");

			const html24 = renderWithQueryClient(
				React.createElement(MedicalRecordStudioModal, {
					isOpen: true,
					onClose: () => {},
					initialTab: "diaries",
					activeTooth: 24,
					initialData: {
						...DEFAULT_MEDICAL_CARD_DATA,
						visitDiaries: [],
					},
				}),
			);
			const toothInput24 = html24.match(/<input[^>]*data-testid="input-inline-diary-tooth"[^>]*>/);
			assert.ok(toothInput24?.[0].includes('value="24"'), "Must preserve explicit activeTooth 24");
		});

		it("generateOrthodonticDiaryNote omits phantom actors when names are blank", () => {
			const preset = ORTHODONTIC_CLINICAL_PRESETS[0];
			assert.ok(preset);
			const note = generateOrthodonticDiaryNote(
				preset,
				{
					id: "s1",
					patientId: "p1",
					patientName: "",
					doctorName: "",
					stage: "pre_treatment",
					sessionDate: "2026-12-24",
					photos: [],
					findings: {
						angleClassMolarRight: "class_1",
						angleClassMolarLeft: "class_1",
						overjetMm: 2,
						overbiteMm: 2,
						smileArc: "consonant",
					},
				},
				"24.12.2026",
			);
			assert.ok(note.includes("Пациент: —"));
			assert.ok(note.includes("Врач: —"));
			assert.equal(note.includes("Пациент: Пациент"), false);
			assert.equal(note.includes("Врач: Врач-ортодонт"), false);
		});
	});

	describe("4. ModalOrchestrator Context & Clinical Surface Routing", () => {
		it("buildModalOrchestratorContext returns null tooth when none selected and exact tooth when passed", () => {
			const ctxNone = buildModalOrchestratorContext({
				effectiveSurface: { kind: "endo" },
				resolvedPatientId: "pat-1",
				resolvedPatient: undefined,
				resolvedPatientName: "Иванов Иван",
				doctorName: "Петров П.П.",
				clinicName: "Клиника Стом",
				activeToothNumber: null,
				visitToothRecord: undefined,
				exportStudy: undefined,
				dashboard: null,
				backStackCount: 0,
				loyaltyPayload: null,
				bridgedSession: null,
				draftResetNonce: 1,
				handleClose: () => {},
				openSurface: () => {},
			});
			assert.equal(ctxNone.resolvedToothNum, null, "Must NOT fallback resolvedToothNum to 11");
			assert.equal(ctxNone.reactiveToothData, null, "Must NOT fabricate ToothData for phantom tooth 11");

			const endoEl = renderClinicalSurface(ctxNone);
			assert.ok(React.isValidElement<Record<string, unknown>>(endoEl));
			assert.equal(endoEl.props.toothNumber, undefined, "EndodonticStudioModal must receive undefined, not 16");

			const ctxToothContextNone = buildModalOrchestratorContext({
				effectiveSurface: { kind: "tooth_context" },
				resolvedPatientId: "pat-1",
				resolvedPatient: undefined,
				resolvedPatientName: "Иванов Иван",
				doctorName: "Петров П.П.",
				clinicName: "Клиника Стом",
				activeToothNumber: null,
				visitToothRecord: undefined,
				exportStudy: undefined,
				dashboard: null,
				backStackCount: 0,
				loyaltyPayload: null,
				bridgedSession: null,
				draftResetNonce: 1,
				handleClose: () => {},
				openSurface: () => {},
			});
			const toothContextHtml = renderToStaticMarkup(
				React.createElement(React.Fragment, null, renderClinicalSurface(ctxToothContextNone)),
			);
			assert.ok(toothContextHtml.includes('data-testid="tooth-context-unselected-modal"'));
			assert.equal(toothContextHtml.includes("Зуб #11"), false);

			const ctx24 = buildModalOrchestratorContext({
				effectiveSurface: { kind: "endo", toothFdi: 24 },
				resolvedPatientId: "pat-1",
				resolvedPatient: undefined,
				resolvedPatientName: "Иванов Иван",
				doctorName: "Петров П.П.",
				clinicName: "Клиника Стом",
				activeToothNumber: null,
				visitToothRecord: undefined,
				exportStudy: undefined,
				dashboard: null,
				backStackCount: 0,
				loyaltyPayload: null,
				bridgedSession: null,
				draftResetNonce: 1,
				handleClose: () => {},
				openSurface: () => {},
			});
			const endoEl24 = renderClinicalSurface(ctx24);
			assert.ok(React.isValidElement<Record<string, unknown>>(endoEl24));
			assert.equal(endoEl24.props.toothNumber, 24);

			const ctxCtNoPatient = buildModalOrchestratorContext({
				effectiveSurface: { kind: "ct_selector" },
				resolvedPatientId: undefined,
				resolvedPatient: undefined,
				resolvedPatientName: undefined,
				doctorName: "",
				clinicName: "",
				activeToothNumber: null,
				visitToothRecord: undefined,
				exportStudy: undefined,
				dashboard: null,
				backStackCount: 0,
				loyaltyPayload: null,
				bridgedSession: null,
				draftResetNonce: 1,
				handleClose: () => {},
				openSurface: () => {},
			});
			const ctEl = renderImagingAndLabSurface(ctxCtNoPatient);
			assert.ok(React.isValidElement<Record<string, unknown>>(ctEl));
			assert.equal(ctEl.props.patientName, null, "CtSelectorModal must NOT receive phantom 'Пациент'");
		});
	});

	describe("5. ClinicalExamButtons & Rebooking Demo IDs", () => {
		it("ClinicalExamButtons does NOT open phantom tooth 16/55 when selectedTeeth is empty, and opens exact 24/64 when selected", () => {
			for (const isPediatricEffective of [false, true]) {
				const openedTeeth: number[] = [];
				let menuClosed = 0;
				const tree = ClinicalExamButtons({
					selectedTeeth: [],
					isPediatricEffective,
					setContextDrawerTooth: (t) => openedTeeth.push(t),
					onCloseMenu: () => {
						menuClosed += 1;
					},
				});
				const btn = findReactElementByTestId(tree, "more-menu-tooth-card");
				assert.ok(btn, "Must render more-menu-tooth-card button");
				assert.notEqual(btn.props.disabled, true, "Mandate 8e: button must NEVER be disabled");
				const onClick = btn.props.onClick;
				assert.equal(typeof onClick, "function");
				if (typeof onClick === "function") onClick();
				assert.deepEqual(openedTeeth, [], "Must NOT open phantom tooth 16 or 55");
				assert.equal(menuClosed, 1);
			}

			for (const [tooth, ped] of [
				[24, false],
				[64, true],
			] as const) {
				const openedTeeth: number[] = [];
				const tree = ClinicalExamButtons({
					selectedTeeth: [tooth],
					isPediatricEffective: ped,
					setContextDrawerTooth: (t) => openedTeeth.push(t),
					onCloseMenu: () => {},
				});
				const btn = findReactElementByTestId(tree, "more-menu-tooth-card");
				assert.ok(btn);
				const onClick = btn.props.onClick;
				assert.equal(typeof onClick, "function");
				if (typeof onClick === "function") onClick();
				assert.deepEqual(openedTeeth, [tooth], `Must open exact selected tooth ${tooth}`);
			}
		});

		it("DEMO_REBOOKING_FALLBACK does not use phantom production staffId 'doc-1'", () => {
			const ids = DEMO_REBOOKING_FALLBACK.staff.map((s) => s.staffId);
			assert.equal(ids.includes("doc-1"), false);
			assert.equal(ids.includes("doc-2"), false);
			assert.equal(ids.includes("doc-3"), false);
			assert.ok(ids.every((id) => typeof id === "string" && id.startsWith("demo-rebooking-")));
		});
	});
});
