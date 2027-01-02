import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parseSafetyProfileFromText } from "../components/patients/safetyMath/somaticTextParser";
import { formatSafetyProfileToDiaryText } from "../components/patients/safetyEvaluation/safetyDiaryFormatter";
import { buildAllergyAwareAnamnesisNorm } from "../components/visit/anamnesisTab/useAnamnesisAutosave";
import { executeApplySomaticNormAutonomy } from "../components/visit/view/visitViewAutonomyActions";
import { EmkComplaintsSection } from "../components/visit/emk/EmkComplaintsSection";
import { useAppStore } from "../store/appStore";
import { PatientCockpit } from "../shiftViewModules/PatientCockpit";
import { resolvePatientCockpitScope } from "../shiftViewModules/patientCockpitScope";
import { ClinicalViewRouter } from "../components/appLayout/viewRouterModules/ClinicalViewRouter";
import { PatientCockpitFeatureGrid } from "../components/shift/PatientCockpitFeatureGrid";
import { TreatmentPlansSavedListSelector } from "../components/patients/tabs/treatmentPlans/TreatmentPlansSavedListSelector";
import { QuickDepositOperationsPanel } from "../components/patients/tabs/finance/QuickDepositOperationsPanel";
import { PatientOpenInvoicesCard } from "../components/patients/tabs/finance/PatientOpenInvoicesCard";
import {
	FinanceModalsHost,
	resolveFinanceModalCheckoutTarget,
	type FinanceModalsHostState,
} from "../views/financeView/modalModules/FinanceModalsHost";
import { ChairsideEndoQuickBar } from "../components/endo/ChairsideEndoQuickBar";
import { ChairsideProtocolsSection } from "../components/visit/mobileChairside/ChairsideProtocolsSection";
import { createTestDashboard, createTestPatient } from "../components/schedule/__tests__/scheduleTestFixtures";

const noop = () => {};

function normalizeNbsp(input: string): string {
	return input.replace(/\u00a0/g, " ");
}

describe("CoreFlow R5 Surgical Fixes (6G — Allergy Isolation, Cockpit Patient Match, Mobile Layout, Cashbox Math, Copy)", () => {
	it("1. Lidocaine allergy from notes NEVER leaks into 'Сопутствующие соматические заболевания' across parser, anamnesis norm, autonomy action, and EmkComplaintsSection", () => {
		const smirnova = {
			id: "pat-smirnova",
			fullName: "Смирнова Анна Сергеевна",
			allergies: null,
			notes: "Постоянный пациент. ВНИМАНИЕ: Аллергия на Лидокаин!",
		};

		// 1a. somaticTextParser must NOT leak allergen-only text into customChronicNotes
		const parsedLido = parseSafetyProfileFromText("Лидокаин");
		assert.equal(parsedLido.hasLidocaineAllergy, true);
		assert.equal(parsedLido.customChronicNotes, undefined, "Pure allergen token MUST NOT become customChronicNotes");

		const parsedAllergySentence = parseSafetyProfileFromText("ВНИМАНИЕ: Аллергия на Лидокаин!");
		assert.equal(parsedAllergySentence.hasLidocaineAllergy, true);
		assert.equal(parsedAllergySentence.customChronicNotes, undefined);

		const parsedMixed = parseSafetyProfileFromText("Аллергия на Лидокаин. Гипертоническая болезнь 2 ст.");
		assert.equal(parsedMixed.hasLidocaineAllergy, true);
		assert.equal(parsedMixed.hasHypertension, true);
		assert.equal(parsedMixed.customChronicNotes, "Гипертоническая болезнь 2 ст");
		assert.equal(parsedMixed.customChronicNotes?.includes("Лидокаин"), false);

		const diaryFromParsedLido = formatSafetyProfileToDiaryText(parsedLido);
		assert.ok(diaryFromParsedLido.includes("Лидокаин"));
		assert.equal(
			diaryFromParsedLido.includes("Сопутствующие соматические заболевания"),
			false,
			`Lidocaine must NEVER be printed as a chronic somatic disease: ${diaryFromParsedLido}`,
		);

		// 1b. buildAllergyAwareAnamnesisNorm keeps allergen in allergy section only
		const smirnovaNorm = buildAllergyAwareAnamnesisNorm(smirnova);
		assert.ok(smirnovaNorm.includes("Лидокаин"), `Expected Лидокаин in: ${smirnovaNorm}`);
		assert.equal(
			smirnovaNorm.includes("Сопутствующие соматические заболевания"),
			false,
			`Smirnova norm MUST NOT contain 'Сопутствующие соматические заболевания: Лидокаин': ${smirnovaNorm}`,
		);
		assert.ok(
			smirnovaNorm.includes("В остальном без особенностей"),
			`Expected clean somatic remainder in: ${smirnovaNorm}`,
		);

		// 1c. Custom unrecognized allergen + mixed known/custom allergen also never leak to chronic diseases
		const customAllergenNorm = buildAllergyAwareAnamnesisNorm({ allergies: "Хлоргексидин" });
		assert.ok(customAllergenNorm.includes("Хлоргексидин"));
		assert.equal(customAllergenNorm.includes("Сопутствующие соматические заболевания"), false);

		const mixedAllergenNorm = buildAllergyAwareAnamnesisNorm({ allergies: "Лидокаин, Хлоргексидин" });
		assert.ok(mixedAllergenNorm.includes("Лидокаин"));
		assert.ok(mixedAllergenNorm.includes("Хлоргексидин"));
		assert.equal(mixedAllergenNorm.includes("Сопутствующие соматические заболевания"), false);

		// 1d. Real somatic disease alongside allergy stays cleanly separated
		const allergyAndDiabetesNorm = buildAllergyAwareAnamnesisNorm({
			notes: "Аллергия на Лидокаин!",
			somaticNotes: "Сахарный диабет 2 типа",
		});
		assert.ok(allergyAndDiabetesNorm.includes("Лидокаин"));
		assert.ok(allergyAndDiabetesNorm.includes("Сахарный диабет"));
		const somaticPart = allergyAndDiabetesNorm.split("Сопутствующие соматические заболевания:")[1] ?? "";
		assert.equal(somaticPart.includes("Лидокаин"), false, "Allergen must not leak into somatic disease list");

		// 1d-2. 2 allergies + real chronic disease ("Гипертония II ст.") + idempotent repeated norm click
		const twoAllergiesAndHypertension = buildAllergyAwareAnamnesisNorm({
			allergies: "Лидокаин, Пенициллин",
			somaticNotes: "Гипертония II ст.",
		});
		assert.ok(twoAllergiesAndHypertension.includes("Лидокаин"));
		assert.ok(twoAllergiesAndHypertension.includes("Пенициллины"));
		assert.ok(twoAllergiesAndHypertension.includes("Гипертония II ст"));
		const hypSomaticPart = twoAllergiesAndHypertension.split("Сопутствующие соматические заболевания:")[1] ?? "";
		assert.equal(hypSomaticPart.includes("Лидокаин"), false);
		assert.equal(hypSomaticPart.includes("Пенициллин"), false);
		const repeatedNorm = buildAllergyAwareAnamnesisNorm({
			allergies: "Лидокаин, Пенициллин",
			somaticNotes: "Гипертония II ст.",
		});
		assert.equal(repeatedNorm, twoAllergiesAndHypertension, "Repeated norm application must be strictly idempotent (no duplicate lines)");
		assert.equal(
			(repeatedNorm.match(/Аллергологический анамнез:/g) ?? []).length,
			1,
			"Allergy heading must appear strictly once",
		);

		// 1e. executeApplySomaticNormAutonomy also keeps Lidocaine out of chronic diseases
		let capturedAnamnesis = "";
		executeApplySomaticNormAutonomy({
			activePatient: smirnova,
			visitNoteForm: {},
			updateVisitNoteField: (field, val) => {
				if (field === "anamnesis") capturedAnamnesis = val;
			},
			showToastFn: noop,
		});
		assert.ok(capturedAnamnesis.includes("Лидокаин"));
		assert.equal(capturedAnamnesis.includes("Сопутствующие соматические заболевания"), false);

		// 1f. EmkComplaintsSection switches norm button label when active patient has recorded allergy
		const prevDashboard = useAppStore.getState().dashboard;
		try {
			useAppStore.setState({
				dashboard: createTestDashboard({
					patients: [createTestPatient(smirnova)],
					activeVisit: {
						id: "visit-smirnova",
						organizationId: "org-1",
						patientId: smirnova.id,
						doctorUserId: "doc-1",
						status: "open",
						startedAt: "2026-12-26T10:00:00.000Z",
					},
				}),
			});
			const allergyBtnHtml = renderToStaticMarkup(
				React.createElement(EmkComplaintsSection, {
					visitNoteForm: { complaint: "", anamnesis: "" },
					updateVisitNoteField: noop,
					isLocked: false,
				}),
			);
			assert.ok(allergyBtnHtml.includes("Норма (с аллергиями)"));
			assert.equal(allergyBtnHtml.includes(">Соматически здоров<"), false);

			useAppStore.setState({
				dashboard: createTestDashboard({
					patients: [createTestPatient({ id: "pat-clean", fullName: "Иванов Иван", allergies: null, notes: null })],
					activeVisit: {
						id: "visit-clean",
						organizationId: "org-1",
						patientId: "pat-clean",
						doctorUserId: "doc-1",
						status: "open",
						startedAt: "2026-12-26T10:00:00.000Z",
					},
				}),
			});
			const cleanBtnHtml = renderToStaticMarkup(
				React.createElement(EmkComplaintsSection, {
					visitNoteForm: { complaint: "", anamnesis: "" },
					updateVisitNoteField: noop,
					isLocked: false,
				}),
			);
			assert.ok(cleanBtnHtml.includes("Соматически здоров"));
		} finally {
			useAppStore.setState({ dashboard: prevDashboard });
		}
	});

	it("2. ClinicalViewRouter + PatientCockpit strictly isolate insight, tasks, imaging, and documents by cockpitPatient.id (0 152-FZ leaks)", () => {
		const smirnova = createTestPatient({
			id: "pat-smirnova",
			fullName: "Смирнова Анна Сергеевна",
			balanceRub: 0,
		});
		const kuznetsov = createTestPatient({
			id: "pat-kuznetsov",
			fullName: "Кузнецов Михаил Викторович",
			balanceRub: -67700,
		});
		const kuznetsovInsight = {
			patientId: "pat-kuznetsov",
			riskLevel: "high" as const,
			nextBestAction: "Напомнить об оплате счёта",
			balanceDueRub: 67700,
			openTasks: 2,
			missingDocumentKinds: [],
		};
		const smirnovaOwnInsight = {
			patientId: "pat-smirnova",
			riskLevel: "low" as const,
			nextBestAction: "Завершить плановый осмотр",
			balanceDueRub: 0,
			openTasks: 0,
			missingDocumentKinds: [],
		};
		const kuzTask = {
			id: "task-kuz-1",
			organizationId: "org-1",
			patientId: "pat-kuznetsov",
			appointmentId: null,
			visitId: null,
			documentId: null,
			assignedRole: "administrator" as const,
			channel: "phone" as const,
			intent: "payment_reminder" as const,
			status: "needs_call" as const,
			priority: "high" as const,
			dueAt: "2026-12-26T15:00:00.000Z",
			title: "Долг Кузнецова",
			body: "Напомнить об оплате",
			lastEventAt: null,
			createdAt: "2026-12-26T09:00:00.000Z",
		};
		const kuzStudy = {
			id: "study-kuz-1",
			organizationId: "org-1",
			patientId: "pat-kuznetsov",
			visitId: null,
			kind: "cbct" as const,
			title: "КЛКТ Кузнецова",
			toothCode: "36",
			capturedAt: "2026-12-20T10:00:00.000Z",
		};
		const smirnovaStudy = {
			id: "study-smirnova-1",
			organizationId: "org-1",
			patientId: "pat-smirnova",
			visitId: "visit-smirnova",
			kind: "rvg" as const,
			title: "Визиограмма Смирновой",
			toothCode: "16",
			capturedAt: "2026-12-26T10:00:00.000Z",
		};
		const kuzDoc = {
			id: "doc-kuz-1",
			organizationId: "org-1",
			patientId: "pat-kuznetsov",
			visitId: null,
			kind: "informed_consent" as const,
			status: "issued" as const,
			title: "ИДС Кузнецова",
			issuedAt: "2026-12-20T10:00:00.000Z",
			createdAt: "2026-12-20T10:00:00.000Z",
		};
		const smirnovaDocVoided = {
			id: "doc-smirnova-void",
			organizationId: "org-1",
			patientId: "pat-smirnova",
			visitId: "visit-smirnova",
			kind: "informed_consent" as const,
			status: "voided" as const,
			title: "Аннулированное ИДС Смирновой",
			issuedAt: "2026-12-26T09:00:00.000Z",
			createdAt: "2026-12-26T09:00:00.000Z",
		};

		const fullDash = createTestDashboard({
			patients: [kuznetsov, smirnova],
			patientInsights: [kuznetsovInsight, smirnovaOwnInsight],
			activeVisit: {
				id: "visit-smirnova",
				organizationId: "org-1",
				patientId: smirnova.id,
				doctorUserId: "doc-1",
				status: "open",
				startedAt: "2026-12-26T10:00:00.000Z",
			},
			communicationTasks: [kuzTask],
			imagingStudies: [kuzStudy, smirnovaStudy],
			documents: [kuzDoc, smirnovaDocVoided],
		});

		// 2a. ClinicalViewRouter: activeVisitPatient=Smirnova while activePatient=Kuznetsov
		// Render inside a React hook-safe probe component so useTranslation("nav") has a valid dispatcher.
		let routerTree: React.ReactNode = null;
		function ClinicalRouterProbe() {
			routerTree = ClinicalViewRouter({
				currentView: "shift",
				dashboard: fullDash,
				activeStaffUser: null,
				activeVisitPatient: smirnova,
				activePatient: kuznetsov,
				activePatientInsight: kuznetsovInsight,
				activeCommunicationTasks: [kuzTask, { id: "untyped-kuz-task", title: "Без patientId задача Кузнецова" }],
				activeImagingStudies: [kuzStudy],
				activeUsableDocuments: [kuzDoc, { id: "untyped-kuz-doc", title: "Без patientId документ Кузнецова" }],
				patientId: kuznetsov.id,
				clinicProfileDraft: null,
				appLogicValue: null,
			});
			return null;
		}
		renderToStaticMarkup(React.createElement(ClinicalRouterProbe));
		const findCockpitEl = (node: React.ReactNode): React.ReactElement<Record<string, unknown>> | null => {
			if (!node || typeof node !== "object") return null;
			if (Array.isArray(node)) {
				for (const item of node) {
					const found = findCockpitEl(item);
					if (found) return found;
				}
				return null;
			}
			if (React.isValidElement(node)) {
				const props = node.props as Record<string, unknown>;
				if ("activePatient" in props && "activeCommunicationTasks" in props && "activeImagingStudies" in props && "activeUsableDocuments" in props) {
					return node as React.ReactElement<Record<string, unknown>>;
				}
				return findCockpitEl(props.children as React.ReactNode);
			}
			return null;
		};
		const cockpitEl = findCockpitEl(routerTree);
		assert.ok(cockpitEl, "ClinicalViewRouter(shift) must render PatientCockpit element");
		assert.equal(cockpitEl.key, smirnova.id, "PatientCockpit must use keyed remount by cockpitPatient.id");
		assert.equal((cockpitEl.props.activePatient as { id?: string } | null)?.id, smirnova.id);
		assert.equal((cockpitEl.props.activePatientInsight as { patientId?: string } | null)?.patientId, smirnova.id);
		assert.deepEqual(cockpitEl.props.activeCommunicationTasks, [], "ClinicalViewRouter MUST NOT leak Kuznetsov's tasks to Smirnova");
		assert.deepEqual(
			(cockpitEl.props.activeImagingStudies as Array<{ id: string }>).map((s) => s.id),
			["study-smirnova-1"],
			"ClinicalViewRouter MUST pass ONLY Smirnova's imaging studies, never Kuznetsov's",
		);
		assert.deepEqual(
			cockpitEl.props.activeUsableDocuments,
			[],
			"ClinicalViewRouter MUST NOT leak Kuznetsov's documents or Smirnova's voided documents",
		);

		// 2b. resolvePatientCockpitScope also filters explicit foreign items even when activePatient === cockpitPatient
		const defensiveScope = resolvePatientCockpitScope({
			cockpitPatient: smirnova,
			activePatient: smirnova,
			activePatientInsight: kuznetsovInsight,
			dashboard: fullDash,
			activeCommunicationTasks: [kuzTask],
			activeImagingStudies: [kuzStudy, smirnovaStudy],
			activeUsableDocuments: [kuzDoc, smirnovaDocVoided],
		});
		assert.equal(defensiveScope.cockpitPatientInsight?.patientId, smirnova.id);
		assert.equal(defensiveScope.cockpitCommunicationTasks.length, 0);
		assert.equal(defensiveScope.cockpitImagingStudies.length, 1);
		assert.equal(defensiveScope.cockpitUsableDocuments.length, 0);

		// 2c. Direct PatientCockpit render with leaked Kuznetsov insight/tasks/studies/docs under Smirnova -> zero foreign counts or rubles
		const prevRole = useAppStore.getState().selectedWorkspaceRole;
		try {
			useAppStore.setState({ selectedWorkspaceRole: "owner" });
			const mismatchedNoFallbackHtml = normalizeNbsp(
				renderToStaticMarkup(
					React.createElement(PatientCockpit, {
						activePatient: smirnova,
						activePatientInsight: kuznetsovInsight,
						dashboard: createTestDashboard({
							patients: [smirnova],
							patientInsights: [kuznetsovInsight],
						}),
						activeCommunicationTasks: [kuzTask],
						activeImagingStudies: [kuzStudy],
						activeUsableDocuments: [kuzDoc],
					}),
				),
			);
			assert.ok(mismatchedNoFallbackHtml.includes("Смирнова Анна Сергеевна"));
			assert.equal(mismatchedNoFallbackHtml.includes("67 700"), false, "Foreign patient debt MUST NOT render under Smirnova");
			assert.equal(mismatchedNoFallbackHtml.includes("Напомнить об оплате счёта"), false);
			assert.ok(mismatchedNoFallbackHtml.includes("По этому визиту документов нет"), "Foreign documents MUST be filtered out in PatientCockpit");
			assert.ok(mismatchedNoFallbackHtml.includes("Обращений нет"), "Foreign communication tasks MUST be filtered out in PatientCockpit");
			assert.ok(mismatchedNoFallbackHtml.includes("Снимков нет"), "Foreign imaging studies MUST be filtered out in PatientCockpit");

			// Mismatched prop WITH Smirnova's own insight in dashboard -> resolves Smirnova's insight strictly by ID
			const resolvedFromDashboardHtml = normalizeNbsp(
				renderToStaticMarkup(
					React.createElement(PatientCockpit, {
						activePatient: smirnova,
						activePatientInsight: kuznetsovInsight,
						dashboard: fullDash,
						activeCommunicationTasks: [kuzTask],
						activeImagingStudies: [kuzStudy, smirnovaStudy],
						activeUsableDocuments: [kuzDoc],
					}),
				),
			);
			assert.ok(resolvedFromDashboardHtml.includes("Завершить плановый осмотр"));
			assert.equal(resolvedFromDashboardHtml.includes("67 700"), false);
			assert.ok(resolvedFromDashboardHtml.includes("1 снимок"));
			assert.ok(resolvedFromDashboardHtml.includes("Обращений нет"));
			assert.ok(resolvedFromDashboardHtml.includes("По этому визиту документов нет"));

			// Rapid switching Patient A (67 700 ₽) -> Patient B (0 ₽) -> Patient A (67 700 ₽) with stale insight/list props never leaks
			const step1KuzHtml = normalizeNbsp(
				renderToStaticMarkup(
					React.createElement(PatientCockpit, {
						activePatient: kuznetsov,
						activePatientInsight: kuznetsovInsight,
						dashboard: fullDash,
						activeCommunicationTasks: [kuzTask],
						activeImagingStudies: [kuzStudy],
						activeUsableDocuments: [kuzDoc],
					}),
				),
			);
			assert.ok(step1KuzHtml.includes("67 700"));
			assert.ok(step1KuzHtml.includes("1 задача"));
			assert.ok(step1KuzHtml.includes("1 документ по визиту"));

			const step2SmirnovaWithStaleKuzPropHtml = normalizeNbsp(
				renderToStaticMarkup(
					React.createElement(PatientCockpit, {
						activePatient: smirnova,
						activePatientInsight: kuznetsovInsight,
						dashboard: fullDash,
						activeCommunicationTasks: [kuzTask],
						activeImagingStudies: [kuzStudy],
						activeUsableDocuments: [kuzDoc],
					}),
				),
			);
			assert.equal(step2SmirnovaWithStaleKuzPropHtml.includes("67 700"), false);
			assert.ok(step2SmirnovaWithStaleKuzPropHtml.includes("Завершить плановый осмотр"));
			assert.ok(step2SmirnovaWithStaleKuzPropHtml.includes("Обращений нет"));
			assert.ok(step2SmirnovaWithStaleKuzPropHtml.includes("По этому визиту документов нет"));

			const step3BackToKuzWithStaleSmirnovaPropHtml = normalizeNbsp(
				renderToStaticMarkup(
					React.createElement(PatientCockpit, {
						activePatient: kuznetsov,
						activePatientInsight: smirnovaOwnInsight,
						dashboard: fullDash,
						activeCommunicationTasks: [kuzTask],
						activeImagingStudies: [kuzStudy],
						activeUsableDocuments: [kuzDoc],
					}),
				),
			);
			assert.ok(step3BackToKuzWithStaleSmirnovaPropHtml.includes("67 700"));
			assert.equal(step3BackToKuzWithStaleSmirnovaPropHtml.includes("Завершить плановый осмотр"), false);
		} finally {
			useAppStore.setState({ selectedWorkspaceRole: prevRole });
		}

		// Feature grid renders cleanly inside cockpit
		const gridHtml = renderToStaticMarkup(
			React.createElement(PatientCockpitFeatureGrid, {
				activeUsableDocuments: [],
				dashboard: createTestDashboard(),
				activeCommunicationTasks: [],
				activeImagingStudies: [],
				userRole: "owner",
				clinicMode: "small_clinic",
			}),
		);
		assert.ok(gridHtml.includes('class="patient-feature-grid"'));
	});

	it("3. TreatmentPlansSavedListSelector passes multiline to DenteButton so mobile 390px cards use h-auto instead of fixed max-md:h-11", () => {
		const html = renderToStaticMarkup(
			React.createElement(TreatmentPlansSavedListSelector, {
				loadedPlans: [
					{
						id: "pl-1",
						patientId: "pat-1",
						name: "Комплексная санация и имплантация 36, 46",
						totalPrice: 185000,
						status: "Approved",
						createdAt: "2026-12-20T10:00:00.000Z",
					},
					{
						id: "pl-2",
						patientId: "pat-1",
						name: "Эстетическая реставрация фронтальной группы",
						totalPrice: 64000,
						status: "Draft",
						createdAt: "2026-12-21T10:00:00.000Z",
					},
				],
				selectedPlanId: "pl-1",
				onSelectPlan: noop,
				onNewPlan: noop,
			}),
		);
		const buttons = html.match(/<button\b[\s\S]*?<\/button>/g) ?? [];
		const planButtons = buttons.filter((b) => !b.includes('data-testid="btn-new-plan-selector"'));
		assert.equal(planButtons.length, 2, "Expected 2 saved plan card buttons");
		for (const btn of planButtons) {
			assert.ok(btn.includes("max-md:h-auto"), "Multiline plan cards must use max-md:h-auto to avoid vertical slicing");
			assert.ok(btn.includes("max-md:min-h-[44px]"));
			assert.equal(btn.includes("max-md:h-11"), false, "Fixed 44px max-md:h-11 must NOT clip 2-line plan cards");
			assert.ok(btn.includes("whitespace-normal"));
		}
		assert.ok(html.includes("Утверждён"));
		assert.ok(html.includes("Черновик"));
	});

	it("4. QuickDepositOperationsPanel uses compact non-clipping labels & DenteSegmented; PatientOpenInvoicesCard renders loading skeleton", () => {
		const depositHtml = renderToStaticMarkup(
			React.createElement(QuickDepositOperationsPanel, {
				personalBalance: 7500,
				isSubmitting: false,
				onExecute: noop,
			}),
		);
		assert.ok(depositHtml.includes('role="tablist"'), "Mode switch must use canonical DenteSegmented");
		assert.ok(depositHtml.includes('data-testid="btn-mode-topup"'));
		assert.ok(depositHtml.includes('data-testid="btn-mode-charge"'));
		assert.ok(depositHtml.includes(">Пополнение<"));
		assert.ok(depositHtml.includes(">Списание<"));
		assert.equal(depositHtml.includes("Списание / Зачёт (-)"), false);
		assert.ok(depositHtml.includes(">Личный<"));
		assert.ok(depositHtml.includes(">Семейный<"));
		assert.equal(depositHtml.includes("Личный депозит"), false);
		assert.equal(depositHtml.includes("Семейный счёт"), false);
		assert.ok(depositHtml.includes(">Карта<"));
		assert.ok(depositHtml.includes(">Наличные<"));
		assert.ok(depositHtml.includes(">СБП<"));
		assert.equal(depositHtml.includes("СБП QR"), false);
		assert.ok(depositHtml.includes("flex flex-wrap gap-2"));
		assert.ok(depositHtml.includes("min-h-[44px]"));

		const loadingInvoicesHtml = renderToStaticMarkup(
			React.createElement(PatientOpenInvoicesCard, {
				patientId: "pat-loading",
				isLoading: true,
			}),
		);
		assert.ok(loadingInvoicesHtml.includes('data-testid="patient-open-invoices-loading"'));
		assert.ok(loadingInvoicesHtml.includes("dente-skeleton"));
		assert.ok(loadingInvoicesHtml.includes("Загружаем счета пациента"));
		assert.equal(loadingInvoicesHtml.includes("..."), false);

		const loadedInvoicesHtml = renderToStaticMarkup(
			React.createElement(PatientOpenInvoicesCard, {
				patientId: "pat-loaded",
				isLoading: false,
				initialInvoices: [
					{
						id: "inv-1",
						invoiceNumber: "СЧ-2026-F36DC8",
						status: "issued",
						totalKopecks: 770000,
						remainingKopecks: 770000,
						createdAt: "2026-12-20T10:00:00.000Z",
					},
				],
			}),
		);
		assert.equal(loadedInvoicesHtml.includes('data-testid="patient-open-invoices-loading"'), false);
		assert.ok(loadedInvoicesHtml.includes("СЧ-2026-F36DC8"));
	});

	it("5. FinanceModalsHost opens exact single-invoice kopecks (7 700 ₽, not 67 700 ₽), preserves pay-all (32 700 ₽), and unifies 'Касса и чеки' title", () => {
		const singleInvoiceCheckout = {
			patientId: "pat-kuz",
			patientName: "Кузнецов Михаил Викторович",
			invoiceId: "inv-f36dc8",
			receiptNumber: "СЧ-2026-F36DC8",
			services: [{ name: "Осмотр и снимок", priceRub: 7700, quantity: 1 }],
			totalDueRub: 7700,
			totalDueKopecks: 770000,
		};
		const totalDebtSummary = {
			totalDueRub: 67700,
			totalPaidRub: 0,
			totalPlannedRub: 67700,
			totalDiscountRub: 0,
			draftDocumentAmountRub: 0,
			insuranceCoverageRub: 0,
			taxDeductionEligibleRub: 0,
			openTreatmentItems: 2,
			unpaidDocuments: 2,
		};

		// Paying specific invoice СЧ-2026-F36DC8 (7 700 ₽) must NOT substitute 67 700 ₽ total debt
		const singleTarget = resolveFinanceModalCheckoutTarget({
			paymentAmount: "7700",
			pendingCheckout: singleInvoiceCheckout,
			effectiveBillingSummary: totalDebtSummary,
		});
		assert.equal(singleTarget.totalDueKopecks, 770000);
		assert.equal(singleTarget.invoiceId, "inv-f36dc8");

		// Paying all open invoices (32 700 ₽) uses 3 270 000 kopecks and clears single invoiceId
		const payAllTarget = resolveFinanceModalCheckoutTarget({
			paymentAmount: "32700",
			pendingCheckout: singleInvoiceCheckout,
			effectiveBillingSummary: totalDebtSummary,
		});
		assert.equal(payAllTarget.totalDueKopecks, 3270000);
		assert.equal(payAllTarget.invoiceId, undefined);

		// Partial payment (3 000 ₽) against single invoice binds invoiceId
		const partialTarget = resolveFinanceModalCheckoutTarget({
			paymentAmount: "3000",
			pendingCheckout: singleInvoiceCheckout,
			effectiveBillingSummary: totalDebtSummary,
		});
		assert.equal(partialTarget.totalDueKopecks, 300000);
		assert.equal(partialTarget.invoiceId, "inv-f36dc8");

		// Fallback when no pendingCheckout and no manual amount uses effectiveBillingSummary
		const fallbackTarget = resolveFinanceModalCheckoutTarget({
			paymentAmount: "",
			pendingCheckout: null,
			effectiveBillingSummary: totalDebtSummary,
		});
		assert.equal(fallbackTarget.totalDueKopecks, 6770000);

		const mockFinanceState: FinanceModalsHostState = {
			paymentAmount: "7700",
			pendingCheckout: singleInvoiceCheckout,
			effectiveBillingSummary: totalDebtSummary,
			activePatient: createTestPatient({ id: "pat-kuz", fullName: "Кузнецов Михаил Викторович" }),
			documentPatient: createTestPatient({ id: "pat-kuz", fullName: "Кузнецов Михаил Викторович" }),
			effectivePatient: createTestPatient({ id: "pat-kuz", fullName: "Кузнецов Михаил Викторович" }),
			dashboard: createTestDashboard(),
			taxDeductionPayments: [],
			isPnlOpen: false,
			setIsPnlOpen: noop,
			isInvoicesOpen: false,
			setIsInvoicesOpen: noop,
			isCashboxOpen: true,
			setIsCashboxOpen: noop,
			isShiftOpen: true,
			paymentFiscalCashierName: "Иванова О.С.",
			handleCloseShift: noop,
			markCheckoutSettled: noop,
			loadDashboard: async () => {},
			isQuickExpenseOpen: false,
			setIsQuickExpenseOpen: noop,
			isSplitPaymentOpen: false,
			setIsSplitPaymentOpen: noop,
			isAccountingExportOpen: false,
			setIsAccountingExportOpen: noop,
			isBillingActOpen: false,
			setIsBillingActOpen: noop,
			isFamilyBillingOpen: false,
			setIsFamilyBillingOpen: noop,
			isTaxModalOpen: false,
			setIsTaxModalOpen: noop,
			isShiftTimesheetOpen: false,
			setIsShiftTimesheetOpen: noop,
			isTimesheetT13Open: false,
			setIsTimesheetT13Open: noop,
		};

		const modalHtml = normalizeNbsp(
			renderToStaticMarkup(React.createElement(FinanceModalsHost, { s: mockFinanceState })),
		);
		assert.ok(modalHtml.includes("Касса и чеки"), "Cashbox modal must use unified title 'Касса и чеки'");
		assert.equal(modalHtml.includes("Касса клиники · Приём оплаты"), false);
		assert.ok(modalHtml.includes("7 700"), "Studio cashbox modal must display 7 700 ₽ for selected invoice");
		assert.equal(modalHtml.includes("67 700"), false, "Studio cashbox modal must NOT pull 67 700 ₽ total debt for single 7 700 ₽ invoice");
	});

	it("6. ChairsideEndoQuickBar uses 'Периодонтит (биокерамика)' and ChairsideProtocolsSection removes ellipses & bureaucratic copy", () => {
		const endoHtml = renderToStaticMarkup(
			React.createElement(ChairsideEndoQuickBar, { activeTooth: 16 }),
		);
		assert.ok(endoHtml.includes("Периодонтит (биокерамика)"));
		assert.equal(endoHtml.includes("Периодонтит (Био)"), false);

		const step4Html = renderToStaticMarkup(
			React.createElement(ChairsideProtocolsSection, {
				currentStep: "treatment",
				visitNoteForm: {},
				updateVisitNoteField: noop,
				activePatient: createTestPatient({ id: "pat-1", fullName: "Смирнова Анна" }),
				activeAppointment: null,
				loadedTreatmentPlan: null,
				isStageTaken: false,
				onTakeStage: noop,
				activeQuadrant: 1,
				onQuadrantChange: noop,
				toothStateByCode: {},
				setToothState: noop,
				billingItems: [],
				totalBillingAmountRub: 0,
				onAddBillingItem: noop,
				onRemoveBillingItem: noop,
				isCheckoutSheetOpen: false,
				onCloseCheckoutSheet: noop,
				onConfirmCheckout: noop,
			}),
		);
		assert.ok(step4Html.includes('placeholder="Что сделали на приёме и рекомендации"'));
		assert.equal(step4Html.includes("Опишите выполненные манипуляции"), false);
		assert.equal(step4Html.includes("рекомендации)..."), false);
	});

	it("7. ClinicalViewRouter presentation & orthodontic perspectives never leak foreign patientName or visitId on deep-link mismatch", () => {
		const foreignPatient = createTestPatient({ id: "P2", fullName: "Чужой Пациент" });
		const targetPatient = createTestPatient({ id: "P1", fullName: "Свой Пациент" });
		const visitOfForeign = {
			id: "visit-P2",
			organizationId: "org-1",
			patientId: "P2",
			doctorUserId: "doc-1",
			status: "open" as const,
			startedAt: "2026-12-26T10:00:00.000Z",
		};
		const visitOfTarget = {
			id: "visit-P1",
			organizationId: "org-1",
			patientId: "P1",
			doctorUserId: "doc-1",
			status: "open" as const,
			startedAt: "2026-12-26T11:00:00.000Z",
		};

		const renderVisitPerspective = (args: {
			perspective: "presentation" | "orthodontic";
			patientId: string | null;
			activePatient: typeof foreignPatient | null;
			activeVisitPatient: typeof foreignPatient | null;
			activeVisit: typeof visitOfForeign | null;
		}): React.ReactElement<Record<string, unknown>> => {
			let tree: React.ReactNode = null;
			function Probe() {
				tree = ClinicalViewRouter({
					currentView: "visit",
					dashboard: createTestDashboard({
						patients: [foreignPatient, targetPatient],
						...(args.activeVisit ? { activeVisit: args.activeVisit } : {}),
					}),
					activeStaffUser: null,
					activeVisitPatient: args.activeVisitPatient,
					activePatient: args.activePatient,
					activePatientInsight: null,
					activeCommunicationTasks: [],
					activeImagingStudies: [],
					activeUsableDocuments: [],
					patientId: args.patientId,
					perspective: args.perspective,
					clinicProfileDraft: null,
					appLogicValue: null,
				});
				return null;
			}
			renderToStaticMarkup(React.createElement(Probe));
			const findTargetEl = (node: React.ReactNode): React.ReactElement<Record<string, unknown>> | null => {
				if (!node || typeof node !== "object") return null;
				if (Array.isArray(node)) {
					for (const item of node) {
						const found = findTargetEl(item);
						if (found) return found;
					}
					return null;
				}
				if (React.isValidElement(node)) {
					const props = node.props as Record<string, unknown>;
					if ("isOpen" in props && "onClose" in props) {
						return node as React.ReactElement<Record<string, unknown>>;
					}
					return findTargetEl(props.children as React.ReactNode);
				}
				return null;
			};
			const el = findTargetEl(tree);
			assert.ok(el, `Expected modal element for perspective=${args.perspective}`);
			return el;
		};

		// 7a. Presentation deep-link mismatch: patientId=P1 while activePatient=P2 -> patientName MUST be ""
		const mismatchPres = renderVisitPerspective({
			perspective: "presentation",
			patientId: "P1",
			activePatient: foreignPatient,
			activeVisitPatient: null,
			activeVisit: visitOfForeign,
		});
		assert.equal(mismatchPres.key, "tp:P1");
		assert.equal(mismatchPres.props.patientId, "P1");
		assert.equal(mismatchPres.props.patientName, "");

		// 7b. Whitespace-padded patientId=P1 still fails closed against P2
		const paddedPres = renderVisitPerspective({
			perspective: "presentation",
			patientId: "  P1  ",
			activePatient: foreignPatient,
			activeVisitPatient: foreignPatient,
			activeVisit: visitOfForeign,
		});
		assert.equal(paddedPres.props.patientId, "P1");
		assert.equal(paddedPres.props.patientName, "");

		// 7c. Presentation exact match via activePatient
		const matchedPres = renderVisitPerspective({
			perspective: "presentation",
			patientId: "P1",
			activePatient: targetPatient,
			activeVisitPatient: null,
			activeVisit: visitOfTarget,
		});
		assert.equal(matchedPres.props.patientId, "P1");
		assert.equal(matchedPres.props.patientName, "Свой Пациент");

		// 7d. Presentation exact match via activeVisitPatient when activePatient is stale P2
		const visitMatchedPres = renderVisitPerspective({
			perspective: "presentation",
			patientId: "P1",
			activePatient: foreignPatient,
			activeVisitPatient: targetPatient,
			activeVisit: visitOfTarget,
		});
		assert.equal(visitMatchedPres.props.patientId, "P1");
		assert.equal(visitMatchedPres.props.patientName, "Свой Пациент");

		// 7e. Presentation without patientId never uses "anonymous" mixing
		const fallbackPres = renderVisitPerspective({
			perspective: "presentation",
			patientId: null,
			activePatient: foreignPatient,
			activeVisitPatient: null,
			activeVisit: null,
		});
		assert.equal(fallbackPres.key, "tp:P2");
		assert.equal(fallbackPres.props.patientId, "P2");
		assert.equal(fallbackPres.props.patientName, "Чужой Пациент");

		const emptyPres = renderVisitPerspective({
			perspective: "presentation",
			patientId: null,
			activePatient: null,
			activeVisitPatient: null,
			activeVisit: null,
		});
		assert.equal(emptyPres.key, "tp:draft");
		assert.equal(emptyPres.props.patientId, "");
		assert.equal(emptyPres.props.patientName, "");

		// 7f. Orthodontic deep-link mismatch never leaks foreign patientName or foreign visitId
		const mismatchOrtho = renderVisitPerspective({
			perspective: "orthodontic",
			patientId: "P1",
			activePatient: foreignPatient,
			activeVisitPatient: foreignPatient,
			activeVisit: visitOfForeign,
		});
		assert.equal(mismatchOrtho.props.patientId, "P1");
		assert.equal(mismatchOrtho.props.patientName, undefined);
		assert.equal(mismatchOrtho.props.visitId, undefined);

		const matchedOrtho = renderVisitPerspective({
			perspective: "orthodontic",
			patientId: "P1",
			activePatient: targetPatient,
			activeVisitPatient: null,
			activeVisit: visitOfTarget,
		});
		assert.equal(matchedOrtho.props.patientId, "P1");
		assert.equal(matchedOrtho.props.patientName, "Свой Пациент");
		assert.equal(matchedOrtho.props.visitId, "visit-P1");
	});
});
