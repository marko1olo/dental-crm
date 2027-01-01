import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useUiSurfaceStore } from "../store/uiSurfaceStore";
import { useModalOrchestratorStore } from "../store/modalOrchestratorStore";
import { computeCardPosition } from "../components/workspace/trainingTour/tourCardPosition";
import { TrainingTourTooltipFooter } from "../components/workspace/trainingTourModules/tooltip/TrainingTourTooltipFooter";
import { TrainingTourTooltipCompletedView } from "../components/workspace/trainingTourModules/tooltip/TrainingTourTooltipCompletedView";
import { CLINICAL_QUEST_TRACKS } from "../components/workspace/trainingTourModules/questCatalogTracks";
import { SanpinHeaderTitleKpi } from "../components/sanpin/header/SanpinHeaderTitleKpi";
import { RetroactiveBatchKpiGrid } from "../components/sanpin/retroactive/RetroactiveBatchKpiGrid";
import { SterilizerFleetManager, formatSterilizerDeviceClassRu } from "../components/sanpin/SterilizerFleetManager";
import { CLINICAL_SECTION_GUIDES } from "../components/help/clinicalHelpCatalog";
import { ILLUSTRATED_KB_ARTICLES } from "../components/help/knowledgeArticlesData";
// [TEST REMOVAL] Removed dead ScheduleGuide import after 2FP deletion; CLINICAL_SECTION_GUIDES and ILLUSTRATED_KB_ARTICLES stay covered.
import { useAppStore } from "../store/appStore";
import { useAppSessionBridgeStore } from "../store/appSessionBridgeStore";
import { ScheduleUnifiedToolbar } from "../components/schedule/ScheduleUnifiedToolbar";
import { buildSurgeryPassportData } from "../components/surgery/surgeryProtocolHelpers";
import { VisitSurgeryProtocolTab } from "../components/visit/surgery/VisitSurgeryProtocolTab";
import { ChairsideSurgeryHubModal } from "../components/surgery/ChairsideSurgeryHubModal";
import { SterilizationBatchCycleModal } from "../components/sanpin/SterilizationBatchCycleModal";
import { SanPinSterilizationJournal } from "../components/sanpin/SanPinSterilizationJournal";
import { ScannerHeaderBar } from "../components/scanner/ScannerHeaderBar";
import { GlobalToastView } from "../components/GlobalToast";
import { OrthodonticsTabsContent } from "../components/orthodontics/OrthodonticsTabsContent";
import { OrthodonticsStudioModal } from "../components/orthodontics/OrthodonticsStudioModal";
import { createDefaultOrthoProtocolState } from "../components/orthodontics/orthodonticsCatalogData";
import { resolveDocumentCatalogOpenAction, openOrthodonticStudioFromDocument } from "../components/documents/catalog/CatalogCard";
import { buildModalOrchestratorContext } from "../app/orchestratorModules/orchestratorShared";
import { getAllCatalogItems } from "../components/documents/catalog/catalogItems";
import { DocumentsA4PrintPreview } from "../documentsView/DocumentsA4PrintPreview";
import { MobileDocumentsHeader } from "../components/documents/mobile/MobileDocumentsHeader";
import { OrthodonticPatientCardForm } from "../components/documents/forms/OrthodonticPatientCardForm";
import { ImplantPassportCard } from "../components/implants/ImplantPassportCard";
import { createDefaultPassportRecord } from "../components/implants/implantQuickPresets";
import { calculateBoltonIndex, calculatePontIndex, calculateSnaginaIndex, calculateTonnIndex } from "@dental/shared";
import { parseStrictFiniteNumber } from "../utils/strictNumberParsing";
import { AppLogicProvider } from "../contexts/AppLogicContext";

describe("Batch 1 R4 — Behavioral invariants across Blocks 1–4", () => {
	afterEach(() => {
		useUiSurfaceStore.getState().setTrainingTourActive(false);
		useAppStore.setState({ activeDoctorName: "" });
		useAppSessionBridgeStore.getState().setSession(null);
		useModalOrchestratorStore.getState().closeAll();
	});

	it("Block 1: ScheduleUnifiedToolbar demotes + Запись from solid primary while training tour is active and restores primary when closed", () => {
		useUiSurfaceStore.getState().setTrainingTourActive(false);
		const normalHtml = renderToStaticMarkup(
			React.createElement(ScheduleUnifiedToolbar, {
				scheduleViewMode: "grid",
				onQuickBooking: () => {},
			}),
		);
		const normalBtn = normalHtml.match(/<button[^>]*data-testid="schedule-toolbar-primary-quick-booking-btn"[^>]*>/);
		assert.ok(normalBtn, "Missing + Запись button in normal mode");
		assert.ok(normalBtn[0].includes("bg-[var(--primary)]"), "Normal mode must keep + Запись as Primary CTA");

		useUiSurfaceStore.getState().setTrainingTourActive(true);
		const tourHtml = renderToStaticMarkup(
			React.createElement(ScheduleUnifiedToolbar, {
				scheduleViewMode: "grid",
				onQuickBooking: () => {},
			}),
		);
		const tourBtn = tourHtml.match(/<button[^>]*data-testid="schedule-toolbar-primary-quick-booking-btn"[^>]*>/);
		assert.ok(tourBtn, "Missing + Запись button in tour mode");
		assert.equal(tourBtn[0].includes("bg-[var(--primary)]"), false, "Tour mode must demote + Запись so only Далее > is Primary CTA");
		assert.ok(tourBtn[0].includes("ring-2"), "Tour mode must highlight target with clean ring");
	});

	it("Block 2: Surgery passport omits phantom D2, VisitSurgeryProtocolTab starts without preselected FDM chip, and Hub header syncs active doctor", () => {
		const passport = buildSurgeryPassportData({
			apiPassportData: null,
			toothFdi: 46,
			currentSystem: null,
			catalogArticle: "",
			diameterMm: 0,
			lengthMm: 0,
			torqueNcm: 0,
			lotNumber: "",
			serialNumber: "",
			boneDensity: "",
			isqValue: 0,
			capType: "fdm",
			patientName: "Смирнова Екатерина Васильевна",
			patientId: "pat-1",
			doctorName: "Орлов Алексей Викторович",
			doctorId: "doc-1",
			inventoryOverdraftActive: false,
			selectedInventoryItemId: null,
			selectedBrand: "",
			financials: {
				operationPriceRub: 0,
				implantCostRub: 0,
				consumablesCostRub: 0,
				doctorGrossMarginRub: 0,
				netDoctorIncomeRub: 0,
				operationPriceKopecks: 0n,
				implantCostKopecks: 0n,
				consumablesCostKopecks: 0n,
				doctorGrossMarginKopecks: 0n,
				netDoctorIncomeKopecks: 0n,
			},
			selectedGraft: "",
			selectedMembrane: "",
			selectedSuture: "",
		});
		assert.equal(passport.boneDensity, "", "Empty bone density must stay empty string, never D2");

		const tabHtml = renderToStaticMarkup(
			React.createElement(VisitSurgeryProtocolTab, {
				patientId: "pat-1",
				patientName: "Смирнова Екатерина Васильевна",
			}),
		);
		const fdmBtn = tabHtml.match(/<button[^>]*data-testid="btn-implant-cap-fdm"[^>]*>/);
		assert.ok(fdmBtn, "Missing FDM toggle button");
		assert.ok(fdmBtn[0].includes('aria-pressed="false"'), "Empty surgical protocol must not preselect FDM chip");
		const plugBtn = tabHtml.match(/<button[^>]*data-testid="btn-implant-cap-plug"[^>]*>/);
		assert.ok(plugBtn, "Missing plug toggle button");
		assert.ok(plugBtn[0].includes('aria-pressed="false"'), "Empty surgical protocol must not preselect plug chip");
		assert.ok(tabHtml.includes("max-md:pb-[calc(6rem+env(safe-area-inset-bottom,0px))]"), "Mobile scroll area must clear sticky bottom bar");

		const hubHtml = renderToStaticMarkup(
			React.createElement(ChairsideSurgeryHubModal, {
				isOpen: true,
				onClose: () => {},
				patientName: "Смирнова Екатерина Васильевна",
				doctorId: "doc-orlov",
				doctorName: "Орлов Алексей Викторович",
			}),
		);
		assert.ok(hubHtml.includes("Орлов Алексей Викторович"), "Hub header must display synced active doctor name");
		assert.equal(hubHtml.includes("Врач не выбран"), false, "Hub header must not show Врач не выбран when active doctor exists");

		const emptyHubHtml = renderToStaticMarkup(
			React.createElement(ChairsideSurgeryHubModal, {
				isOpen: true,
				onClose: () => {},
				patientName: "Смирнова Екатерина Васильевна",
			}),
		);
		assert.ok(emptyHubHtml.includes("Врач не выбран"), "Empty hub shows honest Врач не выбран");
		assert.equal(emptyHubHtml.includes('aria-pressed="true"'), false, "Empty hub must not highlight a surgeon chip when header says Врач не выбран");
	});

	it("Block 3: SanPin modal never leaks Один кабинет or fake 100% norm, ScannerHeaderBar drops ЦСО, GlobalToast clears sticky CTA", () => {
		const mockAppLogic = {
			auth: {
				activeWorkspaceProfile: { title: "Один кабинет" },
			},
		};
		const modalHtml = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{ value: mockAppLogic as never },
				React.createElement(SterilizationBatchCycleModal, {
					isOpen: true,
					onClose: () => {},
					defaultBatchSize: 8,
					isDemo: false,
				}),
			),
		);
		assert.equal(modalHtml.includes("Один кабинет"), false, "Must never leak clinic workspace profile title as responsible staff");
		assert.equal(modalHtml.includes("Дежурная медсестра"), false, "Must never fabricate Дежурная медсестра");
		assert.equal(modalHtml.includes("100% норма"), false, "Must never show fake 100% norm before check");
		assert.equal(modalHtml.includes("подтвердится при сохранении"), false, "Must not pre-assume chemical indicator norm");
		assert.equal(modalHtml.includes("Melag Vacuklav"), false, "Must not leak foreign autoclave brand");
		assert.equal(modalHtml.includes("не отмечено"), false, "Must not render obsolete не отмечено text");
		assert.equal(modalHtml.includes("Не отмечено"), false, "Must not render obsolete Не отмечено text");
		assert.ok(modalHtml.includes("Химический индикатор"), "Must render neutral Химический индикатор heading");
		assert.equal(modalHtml.includes("border-[var(--primary)] bg-[var(--primary-soft)]"), true);

		const scannerBarHtml = renderToStaticMarkup(
			React.createElement(ScannerHeaderBar, { activeSubTab: "sanpin", onSelectSubTab: () => {} }),
		);
		assert.ok(scannerBarHtml.includes("Журналы стерилизации"));
		assert.equal(scannerBarHtml.includes("Журналы ЦСО"), false);

		const journalHtml = renderToStaticMarkup(
			React.createElement(SanPinSterilizationJournal, {}),
		);
		assert.ok(journalHtml.includes('data-mobile-sticky-cta="true"'), "Mobile sticky CTA bar must expose data-mobile-sticky-cta");
		assert.ok(journalHtml.includes("4.75rem"), "Mobile sticky CTA must sit above MobileTabBar");

		const liftedToastHtml = renderToStaticMarkup(
			React.createElement(GlobalToastView, {
				toast: { id: 99, text: "Ошибка фиксации цикла", type: "error", duration: 5000 },
				isModalOpen: false,
				hasMobileStickyCta: true,
			}),
		);
		assert.ok(
			liftedToastHtml.includes("max-md:bottom-[calc(var(--bottom-nav-height,68px)+90px+env(safe-area-inset-bottom,0px))]"),
			"Mobile toast must lift above sticky CTA using --bottom-nav-height SSOT (158px clearance)",
		);
	});

	it("Block 4: Biometrics starts empty without 8 phantom numbers, Ortho modal drops Лечащий врач and keeps 1-row mobile tabs, #documents exposes Ортодонтическая карта, mobile header shows full name", () => {
		const bioHtml = renderToStaticMarkup(
			React.createElement(OrthodonticsTabsContent, {
				activeTab: "biometrics",
				patientId: "pat-empty",
				patientName: "Смирнова Екатерина Васильевна",
				protocol: createDefaultOrthoProtocolState(),
				setProtocol: () => {},
				selectedElasticSize: "3/16 Medium",
				setSelectedElasticSize: () => {},
				handleToggleAction: () => {},
				handleSyncUpperToLower: () => {},
				handleAdvanceAlignerStep: () => {},
				handleTogglePhotoSlot: () => {},
				handleCopyText: () => {},
				soapSummary: "",
				memoText: "",
				onOpenPhotoModal: () => {},
				onOpenCephModal: () => {},
			}),
		);
		for (const phantomVal of ["31", "47", "50.5", "85", "23.2", "36.3", "36.4", "38.8"]) {
			assert.equal(
				bioHtml.includes(`value="${phantomVal}"`),
				false,
				`Biometrics input must not prefill phantom value="${phantomVal}"`,
			);
		}
		assert.ok(bioHtml.includes("Введите замеры для расчёта"), "Empty biometrics cards must prompt for measurements");
		assert.equal(bioHtml.includes(">Гармонично<"), false, "Must not render fake Гармонично on empty patient");
		assert.equal(bioHtml.includes(">Ширина в норме<"), false, "Must not render fake Ширина в норме on empty patient");
		assert.equal(bioHtml.includes(">Базис гармоничен<"), false, "Must not render fake Базис гармоничен on empty patient");

		const studioHtml = renderToStaticMarkup(
			React.createElement(OrthodonticsStudioModal, {
				isOpen: true,
				onClose: () => {},
				patientName: "Смирнова Екатерина Васильевна",
			}),
		);
		assert.equal(studioHtml.includes("Лечащий врач"), false, "Must not render phantom Лечащий врач in modal header");
		assert.ok(
			studioHtml.includes("ortho-tabs-scroll flex-nowrap overflow-x-auto no-scrollbar whitespace-nowrap"),
			"Mobile ortho tabs must stay on one scrollable row",
		);

		const catalogItems = getAllCatalogItems({
			setSelectedA4Tab: () => {},
			handleOpenKind: () => {},
			handleOpenTax: () => {},
			setIsDiplomaModalOpen: () => {},
			setIsParentMemoModalOpen: () => {},
			setIsConsentModalOpen: () => {},
		});
		const orthoCard = catalogItems.find((item) => item.kind === "orthodontic_medical_card_043_1u");
		assert.ok(orthoCard, "#documents catalog must include orthodontic_medical_card_043_1u");
		assert.equal(orthoCard.titleRu, "Ортодонтическая карта");
		assert.equal(orthoCard.titleRu.includes("043-1/у"), false);

		const previewHtml = renderToStaticMarkup(
			React.createElement(DocumentsA4PrintPreview, {
				isEditingInFocus: true,
				selectedDocumentKind: "orthodontic_medical_card_043_1u",
				sanitizedDocumentFactoryGroups: [],
				documentLabels: { orthodontic_medical_card_043_1u: "Ортодонтическая карта" },
			}),
		);
		assert.ok(previewHtml.includes("Ортодонтическая карта"), "Focus preview must render Ортодонтическая карта");
		assert.equal(previewHtml.includes("Ничего не найдено"), false, "Document selector must never show Ничего не найдено");

		const mobileHeaderHtml = renderToStaticMarkup(
			React.createElement(MobileDocumentsHeader, {
				activePatient: {
					id: "pat-1",
					organizationId: "org-1",
					fullName: "Смирнова Екатерина Васильевна",
					phone: "+79990001122",
					birthDate: "1990-05-10",
					createdAt: "2026-01-01T00:00:00.000Z",
				},
				onOpenA4PrintPreview: () => {},
			}),
		);
		assert.ok(mobileHeaderHtml.includes("Смирнова Екатерина Васильевна"));
		const nameEl = mobileHeaderHtml.match(/<div[^>]*data-testid="mobile-documents-patient-name"[^>]*>/);
		assert.ok(nameEl, "Missing mobile-documents-patient-name element");
		assert.equal(nameEl[0].includes("truncate"), false, "Mobile patient name must not truncate with ellipsis");

		// Edge case: OrthodonticPatientCardForm renders safely with patient=null without NaN or throwing
		const nullPatientCardHtml = renderToStaticMarkup(
			React.createElement(OrthodonticPatientCardForm, { patient: null }),
		);
		assert.ok(nullPatientCardHtml.length > 100);
		assert.equal(nullPatientCardHtml.includes("NaN"), false);

		// Edge case: Russian decimal comma ("31,5") parses strictly to 31.5 without truncation or NaN
		assert.equal(parseStrictFiniteNumber("31,5"), 31.5);
		assert.equal(parseStrictFiniteNumber("23,2"), 23.2);
		assert.equal(parseStrictFiniteNumber("abc"), null);

		// Edge case: partial biometric inputs (only upper arch filled, lower empty) never produce NaN/Infinity or fake normal
		const partialTonn = calculateTonnIndex(31.0, 0, false);
		assert.equal(partialTonn.discrepancyType, "insufficient_data");
		assert.equal(Number.isFinite(partialTonn.ratio), true);
		const partialBolton = calculateBoltonIndex(47.0, 0, 85.0, 0);
		assert.equal(partialBolton.anteriorCalculated, false);
		assert.equal(partialBolton.overallCalculated, false);
		const partialPont = calculatePontIndex(31.0, 0, 0);
		assert.equal(partialPont.premolars.status, "insufficient_data");
		assert.equal(partialPont.molars.status, "insufficient_data");
		const partialSnagina = calculateSnaginaIndex(31.0, 0, "maxilla");
		assert.equal(partialSnagina.discrepancyType, "insufficient_data");

		// Positive case for Block 2: explicit boneDensity D3 renders "D3" cleanly without "(Misch)" jargon
		const d3PassportHtml = renderToStaticMarkup(
			React.createElement(ImplantPassportCard, {
				data: {
					...createDefaultPassportRecord({ toothFdi: 46, brand: "Osstem", patientName: "Тест" }),
					boneDensity: "D3",
				},
			}),
		);
		assert.ok(d3PassportHtml.includes("Плотность кости"), "Explicit D3 boneDensity must render bone density label");
		assert.ok(d3PassportHtml.includes(">D3<"), "Explicit D3 boneDensity must display D3 value");
		assert.equal(d3PassportHtml.includes("(Misch)"), false, "Passport card must omit Misch classification jargon");
	});

	it("Batch 1 R5: tour card clamps within 390px viewport, Surgery hub starts with empty capType, SanPin drops Норма 100% & AUTO-MELAG-01, Biometrics drops numeric placeholders, and Ортодонтическая карта opens OrthodonticsStudioModal", async () => {
		// 1. Tour popover clamping on narrow viewport (390px) & footer labels without overflow
		const origWindow = Reflect.get(globalThis, "window");
		Reflect.set(globalThis, "window", { innerWidth: 390, innerHeight: 844 });
		try {
			const edgeRect: DOMRect = {
				top: 60, left: 320, width: 60, height: 36, right: 380, bottom: 96, x: 320, y: 60, toJSON: () => ({}),
			};
			const pos = computeCardPosition(edgeRect);
			const leftNum = Number(pos.left);
			const widthNum = Number(pos.width);
			assert.ok(leftNum >= 12, `left (${leftNum}) must respect 12px edge padding`);
			assert.ok(leftNum + widthNum <= 390 - 12, `Card right edge (${leftNum + widthNum}) must fit inside 390px viewport`);
		} finally {
			if (origWindow === undefined) Reflect.deleteProperty(globalThis, "window");
			else Reflect.set(globalThis, "window", origWindow);
		}
		const track = CLINICAL_QUEST_TRACKS[0];
		assert.ok(track);
		const footerHtml = renderToStaticMarkup(
			React.createElement(TrainingTourTooltipFooter, {
				activeTrack: track,
				currentStepIndex: 1,
				onNeverShowAgain: () => {},
				onPrev: () => {},
				onSkip: () => {},
				onStepAccomplished: () => {},
			}),
		);
		assert.ok(footerHtml.includes("Далее"));
		assert.ok(footerHtml.includes("flex-wrap"));

		// 2. ChairsideSurgeryHubModal starts without phantom ФДМ preselection and ImplantPassportCard wraps without overflow
		const emptyHubHtml = renderToStaticMarkup(
			React.createElement(ChairsideSurgeryHubModal, {
				isOpen: true,
				onClose: () => {},
				patientName: "Смирнова Екатерина Васильевна",
			}),
		);
		const capFdmBtn = emptyHubHtml.match(/<button[^>]*data-testid="cap-fdm"[^>]*>/);
		assert.ok(capFdmBtn, "Missing cap-fdm button in ChairsideSurgeryHubModal");
		assert.ok(capFdmBtn[0].includes('aria-pressed="false"'), "cap-fdm must NOT be preselected when empty");
		assert.ok(emptyHubHtml.includes("Не выбрано"), "Phase 6 must display Не выбрано before surgeon selects capType");

		const tabHtml = renderToStaticMarkup(
			React.createElement(VisitSurgeryProtocolTab, {
				patientId: "pat-1",
				patientName: "Смирнова Екатерина Васильевна",
				activeTooth: 46,
			}),
		);
		assert.equal(tabHtml.includes("Зуб FDI #46"), false, "Header chip must not leak FDI tech token");
		assert.ok(tabHtml.includes("Зуб #46"), "Header chip must display Зуб #46");

		// 3. SanPin drops Норма 100%
		const kpiHtml = renderToStaticMarkup(
			React.createElement(SanpinHeaderTitleKpi, {
				summary: {
					sterilization: { passedToday: 1, totalCyclesToday: 1, activeDevices: 1 },
				} as never,
				onToggleExpandedKpi: () => {},
			}),
		);
		assert.equal(kpiHtml.includes("Норма 100%"), false, "SanpinHeaderTitleKpi must NEVER show Норма 100%");
		assert.ok(kpiHtml.includes("Циклов сегодня: 1 из 1"), "SanpinHeaderTitleKpi must show factual autoclave cycles count");
		assert.ok(kpiHtml.includes("Автоклавов 1"), "SanpinHeaderTitleKpi must show active autoclave count");

		// 4. Biometrics omits all 8 numeric placeholders & bold Норма: 1.33 when empty
		const bioHtml = renderToStaticMarkup(
			React.createElement(OrthodonticsTabsContent, {
				activeTab: "biometrics",
				patientId: "pat-empty",
				patientName: "Смирнова Екатерина Васильевна",
				protocol: createDefaultOrthoProtocolState(),
				setProtocol: () => {},
				selectedElasticSize: "3/16 Medium",
				setSelectedElasticSize: () => {},
				handleToggleAction: () => {},
				handleSyncUpperToLower: () => {},
				handleAdvanceAlignerStep: () => {},
				handleTogglePhotoSlot: () => {},
				handleCopyText: () => {},
				soapSummary: "",
				memoText: "",
				onOpenPhotoModal: () => {},
				onOpenCephModal: () => {},
			}),
		);
		for (const numPlaceholder of ["31.0", "47.0", "50.5", "85.0", "23.2", "36.3", "36.4", "38.8"]) {
			assert.equal(
				bioHtml.includes(`placeholder="${numPlaceholder}"`),
				false,
				`Biometrics must not use misleading numeric placeholder="${numPlaceholder}"`,
			);
		}
		assert.ok(bioHtml.includes("Эталон 1.33 после ввода"), "Empty Tonn card must show muted reference note");

		// 5. Clicking Оформить on Ортодонтическая карта invokes onQuickAction -> opens OrthodonticsStudioModal (PC + Mobile + patient key isolation)
		let openedKind = "";
		let focusEditorCalled = false;
		const items = getAllCatalogItems({
			setSelectedA4Tab: () => {},
			handleOpenKind: (k) => {
				openedKind = k;
				if (k === "orthodontic_medical_card_043_1u") {
					openOrthodonticStudioFromDocument("pat-ortho-1");
				}
			},
			handleOpenTax: () => {},
			setIsDiplomaModalOpen: () => {},
			setIsParentMemoModalOpen: () => {},
			setIsConsentModalOpen: () => {},
		});
		const orthoItem = items.find((i) => i.kind === "orthodontic_medical_card_043_1u");
		assert.ok(orthoItem);
		resolveDocumentCatalogOpenAction(orthoItem, () => {
			focusEditorCalled = true;
		});
		assert.equal(focusEditorCalled, false, "Ортодонтическая карта must bypass generic focus editor");
		assert.equal(openedKind, "orthodontic_medical_card_043_1u");
		const active = useModalOrchestratorStore.getState().active;
		assert.equal(active?.kind, "orthodontics");
		assert.equal(useModalOrchestratorStore.getState().boundPatientId, "pat-ortho-1");
		assert.equal(active && "initialTab" in active ? active.initialTab : undefined, "biometrics");

		// Patient-switch remountKey isolation: switching pat-A -> pat-B forces fresh mount (zero leak of "31,5")
		assert.ok(active);
		const ctxA = buildModalOrchestratorContext({
			effectiveSurface: active,
			resolvedPatientId: "pat-A",
			resolvedPatient: undefined,
			resolvedPatientName: "Пациент А",
			doctorName: "Врач",
			clinicName: "Клиника",
			activeToothNumber: null,
			visitToothRecord: undefined,
			exportStudy: undefined,
			dashboard: null,
			backStackCount: 0,
			loyaltyPayload: null,
			bridgedSession: null,
			draftResetNonce: 0,
			handleClose: () => {},
			openSurface: () => {},
		});
		const ctxB = buildModalOrchestratorContext({
			effectiveSurface: active,
			resolvedPatientId: "pat-B",
			resolvedPatient: undefined,
			resolvedPatientName: "Пациент Б",
			doctorName: "Врач",
			clinicName: "Клиника",
			activeToothNumber: null,
			visitToothRecord: undefined,
			exportStudy: undefined,
			dashboard: null,
			backStackCount: 0,
			loyaltyPayload: null,
			bridgedSession: null,
			draftResetNonce: 0,
			handleClose: () => {},
			openSurface: () => {},
		});
		assert.notEqual(ctxA.remountKey, ctxB.remountKey, "OrthodonticsStudioModal remountKey must isolate patientId");
		assert.equal(ctxA.remountKey, "orthodontics:pat-A:0");
		assert.equal(ctxB.remountKey, "orthodontics:pat-B:0");

		// GlobalToast desktop modal placement clears modal h-14 header, [X] close button, and h-16 footer CTA
		const desktopModalToastHtml = renderToStaticMarkup(
			React.createElement(GlobalToastView, {
				toast: { id: 100, text: "Сохранено", type: "success", duration: 3000 },
				isModalOpen: true,
				hasMobileStickyCta: true,
			}),
		);
		assert.ok(
			desktopModalToastHtml.includes("md:bottom-4 md:right-4 md:left-auto md:top-auto md:translate-x-0"),
			"Desktop modal toast must sit in bottom-right corner clear of modal h-14 header, headerActions, and [X]",
		);
		assert.equal(desktopModalToastHtml.includes("md:top-2"), false, "Desktop modal toast must not overlap modal header");
		assert.equal(desktopModalToastHtml.includes("md:bottom-5"), false, "Desktop modal toast must not overlap wide studio modal footer CTA");
		assert.equal(desktopModalToastHtml.includes("sm:top-4"), false, "Desktop modal toast must not overlap modal h-14 header");
		assert.equal(desktopModalToastHtml.includes("sm:right-4"), false, "Desktop modal toast must not anchor to top-right over [X]");
		assert.equal(desktopModalToastHtml.includes("md:bottom-3"), false, "Desktop modal toast must not sit over modal footer");
		assert.ok(desktopModalToastHtml.includes("max-md:top-[max(8px,env(safe-area-inset-top,8px))]"), "Mobile modal toast must sit in top strip above sheet");

		// MobileDocumentsHub renders catalog card for Ортодонтическая карта when document list is empty
		const { MobileDocumentsHub } = await import("../components/documents/mobile/MobileDocumentsHub");
		const mobileHubHtml = renderToStaticMarkup(
			React.createElement(MobileDocumentsHub, {
				documents: [],
				activePatient: {
					id: "pat-ortho-mob",
					organizationId: "org-1",
					fullName: "Смирнова Екатерина Васильевна",
					phone: "+79990001122",
					birthDate: "1990-05-10",
					createdAt: "2026-01-01T00:00:00.000Z",
				},
				activeDoctor: null,
				documentLabels: { orthodontic_medical_card_043_1u: "Ортодонтическая карта" },
				documentStatusLabels: {},
				documentKindMetadata: {},
				formatShortDate: (d: string) => d,
				money: (v: number) => `${v} ₽`,
				onDownloadPdf: async () => {},
				onOpenHtml: async () => {},
				onOpenCreateDocumentModal: (k) => {
					if (k === "orthodontic_medical_card_043_1u") {
						openOrthodonticStudioFromDocument("pat-ortho-mob");
					}
				},
			}),
		);
		assert.ok(mobileHubHtml.includes('data-testid="mobile-catalog-item-orthodontic_medical_card"'), "Mobile #documents must expose Ортодонтическая карта");
		useModalOrchestratorStore.getState().closeAll();
		openOrthodonticStudioFromDocument("pat-ortho-mob");
		assert.equal(useModalOrchestratorStore.getState().active?.kind, "orthodontics");
		assert.equal(useModalOrchestratorStore.getState().boundPatientId, "pat-ortho-mob");

		// 6. Long IMP-PASSPORT ID + long full name in ImplantPassportCard wrap without truncation on mobile
		const longPassportHtml = renderToStaticMarkup(
			React.createElement(ImplantPassportCard, {
				data: {
					...createDefaultPassportRecord({
						toothFdi: 46,
						brand: "Straumann Bone Level Tapered",
						patientName: "Константинопольский-Длиннофамильный Александр Владимирович",
						doctorName: "Воскресенская-Петровская Екатерина Николаевна",
					}),
					passportId: "IMP-PASSPORT-46-2026-LONG-VERIFY-TOKEN-99887766",
				},
			}),
		);
		const qrBlock = longPassportHtml.match(/data-testid="passport-qr-verification"[\s\S]*?<\/div>\s*<\/div>/);
		assert.ok(qrBlock, "Missing QR block in ImplantPassportCard");
		assert.equal(qrBlock[0].includes("max-w-[120px]"), false, "QR passportId must not cap at 120px with ellipsis");
		assert.equal(qrBlock[0].includes("truncate"), false, "QR passportId must wrap with break-all instead of truncate");
		assert.ok(qrBlock[0].includes("break-all"), "QR passportId must use break-all to prevent 390px overflow");
		assert.ok(longPassportHtml.includes("Константинопольский-Длиннофамильный Александр Владимирович"));
		assert.ok(longPassportHtml.includes("max-w-full min-w-0"), "QR block must clamp within mobile card width");
		assert.ok(longPassportHtml.includes(">Печать паспорта<"), "Print button must render Печать паспорта inside card");
	});

	it("Batch 1 R7: tour/help drop за 5 секунд & успешно, SanPiN KPI/fleet/cleaning are brand-free & honest, Ortho uses Сохранить карту and --primary-text", () => {
		// 1. Tour tracks & completed view: zero "за 5 секунд" hype, zero AI-slop "успешно"
		const serializedTracks = JSON.stringify(CLINICAL_QUEST_TRACKS);
		assert.equal(serializedTracks.includes("за 5 секунд"), false, "Tour tracks must not promise за 5 секунд");
		const soloTrack = CLINICAL_QUEST_TRACKS[0];
		assert.ok(soloTrack);
		const completedHtml = renderToStaticMarkup(
			React.createElement(TrainingTourTooltipCompletedView, {
				activeTrack: soloTrack,
				progress: {
					activeTrackId: soloTrack.id,
					tracksProgress: {
						[soloTrack.id]: {
							trackId: soloTrack.id,
							completedStepIds: soloTrack.steps.map((s) => s.id),
							completed: true,
						},
					},
					dismissedForever: false,
				},
				nextTrack: null,
				onResetTrack: () => {},
				onTrackChange: () => {},
				onClose: () => {},
			}),
		);
		assert.equal(completedHtml.toLowerCase().includes("успешно"), false, "Tour completion view must not use AI-slop успешно");

		// 2. Help catalog & knowledgeArticlesData: zero "за 5 секунд" & per-pouch DataMatrix
		// [TEST REMOVAL] Dropped ScheduleGuide SSR check (dead file removed via 2FP).
		const helpCatalogJson = JSON.stringify(CLINICAL_SECTION_GUIDES);
		assert.equal(helpCatalogJson.includes("за 5 секунд"), false);
		assert.equal(helpCatalogJson.includes("DataMatrix"), false);
		const kbJson = JSON.stringify(ILLUSTRATED_KB_ARTICLES);
		assert.equal(kbJson.includes("за 5 секунд"), false);

		// 3. RetroactiveBatchKpiGrid: zero "100% стерильно" / "Роспотребнадзор" / "укомплектованы"
		const emptyKpiHtml = renderToStaticMarkup(
			React.createElement(RetroactiveBatchKpiGrid, {
				stats: {
					totalDays: 14,
					workingDaysCount: 0,
					totalTraysProcessed: 0,
					totalPsoSamplesTested: 0,
					totalAutoclaveCycles: 0,
					totalRecirculatorHours: 0,
					generalCleaningsCount: 0,
				},
			}),
		);
		assert.ok(emptyKpiHtml.includes("Не заполнен"));
		assert.equal(emptyKpiHtml.includes("100%"), false);
		assert.equal(emptyKpiHtml.includes("Роспотребнадзор"), false);
		assert.equal(emptyKpiHtml.includes("укомплектованы"), false);

		const filledKpiHtml = renderToStaticMarkup(
			React.createElement(RetroactiveBatchKpiGrid, {
				stats: {
					totalDays: 14,
					workingDaysCount: 10,
					totalTraysProcessed: 120,
					totalPsoSamplesTested: 12,
					totalAutoclaveCycles: 20,
					totalRecirculatorHours: 90,
					generalCleaningsCount: 2,
				},
			}),
		);
		assert.ok(filledKpiHtml.includes("Черновик готов"));
		assert.equal(filledKpiHtml.includes("100%"), false);

		// 4. SterilizerFleetManager & deviceClass Russian formatting: zero Melag/W&H/Euronda/raw dry_heat_air
		assert.equal(formatSterilizerDeviceClassRu("autoclave_class_b"), "Автоклав класса B (паровой вакуумный)");
		assert.equal(formatSterilizerDeviceClassRu("dry_heat_air"), "Воздушный стерилизатор");
		const fleetHtml = renderToStaticMarkup(React.createElement(SterilizerFleetManager, {}));
		for (const forbidden of ["Melag", "W&amp;H", "W&H", "Euronda", "dry_heat_air", "ЦСО"]) {
			assert.equal(fleetHtml.includes(forbidden), false, `SterilizerFleetManager must not expose "${forbidden}"`);
		}

		// 6. OrthodonticsStudioModal: clean button copy "Сохранить карту", accessible --primary-text badge
		const orthoBioModalHtml = renderToStaticMarkup(
			React.createElement(OrthodonticsStudioModal, {
				isOpen: true,
				onClose: () => {},
				initialTab: "biometrics",
				patientName: "Тестовый Пациент",
			}),
		);
		assert.ok(orthoBioModalHtml.includes("Сохранить карту"));
		assert.equal(orthoBioModalHtml.includes("Сохранить данные"), false);
		assert.equal(orthoBioModalHtml.includes("Сохранение..."), false);
		assert.equal(
			orthoBioModalHtml.includes("bg-[var(--primary-soft)] text-[var(--primary)]"),
			false,
			"Ortho modal must use text-[var(--primary-text)] on --primary-soft for dark mode WCAG contrast",
		);
	});
});
