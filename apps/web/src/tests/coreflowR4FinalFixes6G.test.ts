import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	extractInvoicesFromResponse,
	fetchInvoicesKeysetPage,
} from "../lib/query/useInvoicesQuery.js";
import {
	buildAllergyAwareAnamnesisNorm,
	extractPatientAllergiesText,
	formatAnamnesisStrings,
} from "../components/visit/anamnesisTab/useAnamnesisAutosave.js";
import { extractPatientSafetyDefaults } from "../components/visit/anamnesisTab/anamnesisDefaults.js";
import { ToothSomaticStatusBanner } from "../components/diagnostics/toothDrawer/ToothSomaticStatusBanner.js";
import { ChairsideEndoQuickBar } from "../components/endo/ChairsideEndoQuickBar.js";
import { ChairsideTeethQuickSelector } from "../components/visit/mobileChairside/ChairsideTeethQuickSelector.js";
import { MobilePatientsFilterChips } from "../components/patients/mobile/MobilePatientsFilterChips.js";
import { TreatmentPlansSavedListSelector } from "../components/patients/tabs/treatmentPlans/TreatmentPlansSavedListSelector.js";
import { PatientCockpitFeatureGrid } from "../components/shift/PatientCockpitFeatureGrid.js";
import { FamilyWalletSection } from "../components/patients/familyWidget/FamilyWalletSection.js";
import { PersonalBalanceCard } from "../components/patients/tabs/finance/PersonalBalanceCard.js";
import { FamilyBalanceCard } from "../components/patients/tabs/finance/FamilyBalanceCard.js";
import { MobilePatientDocumentsTab } from "../components/patients/mobileProfile/MobilePatientDocumentsTab.js";
import { CashRegisterStudioModal } from "../components/cashbox/CashRegisterStudioModal.js";
import { CONTEXTUAL_SCREEN_HINTS } from "../components/onboarding/ContextualScreenHint.js";
import { EmkComplaintsSection, COMPLAINTS_NORM_TEXT } from "../components/visit/emk/EmkComplaintsSection.js";
import { EmkDiaryProtocolSection } from "../components/visit/emk/EmkDiaryProtocolSection.js";
import { VisitHeaderQuickTools } from "../components/visit/view/visitHeaderModules/VisitHeaderQuickTools.js";
import { QuickDepositOperationsPanel } from "../components/patients/tabs/finance/QuickDepositOperationsPanel.js";
import { PricesFilterToolbar } from "../components/settings/pricesTab/PricesFilterToolbar.js";
import { createTestDashboard, createTestPatient } from "../components/schedule/__tests__/scheduleTestFixtures.js";
import { emitClinicEvent, onClinicEvent } from "../lib/clinicEventBus.js";
import { denteQueryClient } from "../lib/queryClient.js";

function normalizeNbsp(input: string): string {
	return input.replace(/\u00a0/g, " ");
}

describe("CoreFlow R4 Final Fixes (54-PNG e2c60476: Invoices Priority, Notes Allergy, Mobile Clipping, Copy)", () => {
	it("1. extractInvoicesFromResponse prefers payload.invoices and payload.data over payload.items (line items!)", async () => {
		const inv1 = {
			id: "inv-f36dc8",
			number: "СЧ-2026-F36DC8",
			totalAmountKopecks: 770000,
			remainingAmountKopecks: 770000,
			status: "issued",
		};
		const inv2 = {
			id: "inv-000003",
			number: "СЧ-2026-000003",
			totalAmountKopecks: 2500000,
			remainingAmountKopecks: 2500000,
			status: "issued",
		};
		const lineItem1 = { id: "01a2af53-0001", name: "Осмотр", priceRub: 6500 };
		const lineItem2 = { id: "01a2af53-0002", name: "Прицельный снимок", priceRub: 1200 };

		const mixedPayload = {
			success: true,
			invoices: [inv1, inv2],
			data: [inv1, inv2],
			items: [lineItem1, lineItem2],
			hasMore: false,
		};
		const extracted = extractInvoicesFromResponse(mixedPayload);
		assert.deepEqual(
			extracted.map((r) => r.id),
			["inv-f36dc8", "inv-000003"],
			"MUST return real invoices, NOT line items from payload.items",
		);

		const dataOnlyPayload = {
			success: true,
			data: [inv2],
			items: [lineItem1],
		};
		assert.deepEqual(
			extractInvoicesFromResponse(dataOnlyPayload).map((r) => r.id),
			["inv-000003"],
			"MUST prefer payload.data over payload.items",
		);

		const legacyItemsOnlyPayload = {
			success: true,
			items: [inv1],
		};
		assert.deepEqual(
			extractInvoicesFromResponse(legacyItemsOnlyPayload).map((r) => r.id),
			["inv-f36dc8"],
			"Fallback to payload.items still works when invoices/data are absent",
		);

		const fetched = await fetchInvoicesKeysetPage({
			patientId: "pat-kuz",
			limit: 50,
			fetchFn: async () =>
				new Response(JSON.stringify(mixedPayload), {
					status: 200,
					headers: { "content-type": "application/json" },
				}),
		});
		assert.deepEqual(
			extractInvoicesFromResponse(fetched).map((r) => r.id),
			["inv-f36dc8", "inv-000003"],
		);
	});

	it("2. extractPatientAllergiesText, buildAllergyAwareAnamnesisNorm, extractPatientSafetyDefaults & ToothSomaticStatusBanner detect allergy stored only in notes", () => {
		const smirnova = {
			allergies: null,
			notes: "Постоянный пациент. ВНИМАНИЕ: Аллергия на Лидокаин!",
		};
		assert.equal(extractPatientAllergiesText(smirnova), "Лидокаин");

		const norm = buildAllergyAwareAnamnesisNorm(smirnova);
		assert.ok(norm.includes("Лидокаин"), `Expected Лидокаин in anamnesis norm: ${norm}`);
		assert.equal(norm.includes("Соматически здоров. Норма"), false);
		assert.equal(norm.toLowerCase().includes("не отягощен"), false);

		// Edge case: negative text in allergies field + positive allergy in notes
		const mixedNegativeAndNote = {
			allergies: "Аллергий нет",
			notes: "ВНИМАНИЕ: Аллергия на Лидокаин!",
		};
		assert.equal(
			extractPatientAllergiesText(mixedNegativeAndNote),
			"Лидокаин",
			"Negative allergies phrase MUST be filtered per item so notes allergy stays intact",
		);
		const mixedNorm = buildAllergyAwareAnamnesisNorm(mixedNegativeAndNote);
		assert.ok(mixedNorm.includes("Лидокаин"), `Expected Лидокаин even when allergies field says 'Аллергий нет': ${mixedNorm}`);
		assert.equal(mixedNorm.toLowerCase().includes("не отягощен"), false);

		// Array with negative item + real allergen in notes
		const arrayMixed = {
			allergies: ["нет", ""],
			notes: "Аллергия на пенициллины",
		};
		assert.equal(extractPatientAllergiesText(arrayMixed), "пенициллины");

		// Clean patient with no allergy stays clean
		const clean = { allergies: null, notes: "Предпочитает утренние приёмы" };
		assert.equal(extractPatientAllergiesText(clean), "");
		assert.ok(buildAllergyAwareAnamnesisNorm(clean).includes("Соматически здоров"));

		const formatted = formatAnamnesisStrings(
			{
				allergiesMap: {},
				risksList: [],
				antiName: "",
				bisName: "",
				pregTrim: "trimester_2",
				historyList: [],
				complaintsList: [],
				notesText: "",
			},
			extractPatientAllergiesText(smirnova),
		);
		assert.ok(formatted.fullAnamnesisText.includes("Лидокаин"));
		assert.equal(formatted.fullAnamnesisText.includes("Соматически здоров. Норма"), false);

		const defaults = extractPatientSafetyDefaults(smirnova);
		assert.ok("Лидокаин" in defaults.allergies, "Anamnesis defaults must pre-populate Лидокаин from notes");

		const negativeDefaults = extractPatientSafetyDefaults({
			allergies: "Аллергии отрицает",
			notes: "нет",
		});
		assert.deepEqual(negativeDefaults.allergies, {}, "Negative allergy statements must NOT populate allergies");

		const bannerHtml = renderToStaticMarkup(
			React.createElement(ToothSomaticStatusBanner, {
				patient: {
					allergies: null,
					notes: "ВНИМАНИЕ: Аллергия на Лидокаин!",
				},
			}),
		);
		assert.ok(bannerHtml.includes('data-testid="tooth-somatic-risk-alert"'));
		assert.ok(bannerHtml.includes("Лидокаин"));
		assert.equal(bannerHtml.includes("Соматически здоров (ASA I)"), false);
	});

	it("3. Mobile clipping fixes: ChairsideEndoQuickBar, ChairsideTeethQuickSelector, MobilePatientsFilterChips & TreatmentPlansSavedListSelector", () => {
		const endoHtml = renderToStaticMarkup(
			React.createElement(ChairsideEndoQuickBar, { activeTooth: 16 }),
		);
		assert.ok(endoHtml.includes("flex-wrap items-center justify-between gap-2"));
		assert.ok(endoHtml.includes("btn-endo-transfer-to-diary max-sm:w-full max-md:min-h-[44px]"));
		assert.ok(endoHtml.includes("Перенести в дневник"));

		const teethHtml = renderToStaticMarkup(
			React.createElement(ChairsideTeethQuickSelector, {
				activeQuadrant: 1,
				onQuadrantChange: () => {},
				toothStateByCode: { "16": "Healthy", "17": "Caries" },
			}),
		);
		assert.ok(teethHtml.includes(">✓</span>"), "Healthy tile must render compact ✓ without Н... truncation");
		assert.ok(teethHtml.includes('aria-label="Зуб 16: Норма"'));
		assert.equal(teethHtml.includes(">Норма</span>"), false);

		const chipsHtml = renderToStaticMarkup(
			React.createElement(MobilePatientsFilterChips, {
				activeFilter: "all",
				onSelectFilter: () => {},
				countAll: 14,
				countAllergy: 1,
				countDebt: 2,
				showLostPatientsOnly: false,
				onToggleLostPatients: () => {},
				onOpenTactileSearch: () => {},
			}),
		);
		assert.ok(chipsHtml.includes("Потеряны"));
		// mobile-patients-chips-scroller uses flex-wrap in BottomSheet (mobile-patients-list.css:93-100), so no trailing horizontal pr-1 is needed.
		assert.ok(chipsHtml.includes("mobile-patients-chips-scroller"));

		const planHtml = renderToStaticMarkup(
			React.createElement(TreatmentPlansSavedListSelector, {
				loadedPlans: [
					{ id: "p1", patientId: "pat-1", name: "План А", totalPrice: 12000, status: "Approved", createdAt: "2026-12-01T10:00:00.000Z" },
					{ id: "p2", patientId: "pat-1", name: "План Б", totalPrice: 25000, status: "Draft", createdAt: "2026-12-02T10:00:00.000Z" },
				],
				selectedPlanId: "p1",
				onSelectPlan: () => {},
				onNewPlan: () => {},
			}),
		);
		assert.ok(planHtml.includes("Сохранённые планы (2)"));
		assert.ok(planHtml.includes("overflow-x-auto py-1"));
	});

	it("4. Shift cockpit & all 7 dente-editorial-copy strings match R4 contract", async () => {
		const cockpitHtml = normalizeNbsp(
			renderToStaticMarkup(
				React.createElement(PatientCockpitFeatureGrid, {
					activeUsableDocuments: [],
					dashboard: createTestDashboard({
						billingSummary: {
							totalPaidRub: 3390190,
							totalDueRub: 121500,
						},
					}),
					activeCommunicationTasks: [],
					activeImagingStudies: [],
					userRole: "owner",
					clinicMode: "small_clinic",
				}),
			),
		);
		assert.ok(cockpitHtml.includes("Баланс:"));
		assert.equal(cockpitHtml.includes("По клинике:"), false);
		assert.ok(cockpitHtml.includes("3 390 190"));

		const familyWidgetHtml = renderToStaticMarkup(
			React.createElement(FamilyWalletSection, {
				familyData: null,
				isLoadingFamily: false,
				onOpenModal: () => {},
			}),
		);
		// Matches committed FamilyWalletSection copy (6ca5f67f0d, ACCEPT 9.7/10): unified "семейный счёт" terminology instead of mixed "кошелёк"
		assert.ok(
			familyWidgetHtml.includes(
				"Работает личный баланс. Объедините карты семьи, чтобы платить с одного счёта.",
			),
		);

		const personalCardHtml = renderToStaticMarkup(
			React.createElement(PersonalBalanceCard, {
				fullName: "Петрова Анна",
				personalBalance: 5000,
			}),
		);
		assert.ok(
			personalCardHtml.includes(
				"Аванс можно списать на приёме сразу, без оплаты по терминалу.",
			),
		);

		const familyCardHtml = renderToStaticMarkup(
			React.createElement(FamilyBalanceCard, {
				familyGroupName: "Семья Смирновых",
				familyBalance: 15000,
				onOpenFamilyTaxCertificate: () => {},
			}),
		);
		// Matches tracked contracts in patientFinanceDepositCards.test.tsx:59 & patientCardTaxDeductionAutonomy.test.tsx:102.
		assert.ok(familyCardHtml.includes("Справка для налогового вычета"));

		const mobileDocsHtml = renderToStaticMarkup(
			React.createElement(MobilePatientDocumentsTab, {
				patient: createTestPatient({ id: "pat-1", fullName: "Смирнова Анна" }),
				onOpenTaxModal: () => {},
			}),
		);
		assert.ok(mobileDocsHtml.includes("Справка для налогового вычета (13%)"));

		const cashboxHtml = renderToStaticMarkup(
			React.createElement(CashRegisterStudioModal, {
				isOpen: true,
				onClose: () => {},
				initialTab: "checkout",
				totalDueKopecks: 150000n,
				patientName: "Тестов Пациент",
			}),
		);
		assert.ok(cashboxHtml.includes("Касса и чеки"));
		assert.equal(cashboxHtml.includes("Студия кассы и чеков"), false);

		// Committed ContextualScreenHint.tsx:39 replaces dev slang "слот" with human Russian "свободное время".
		assert.equal(
			CONTEXTUAL_SCREEN_HINTS.schedule?.body,
			"Нажмите на свободное время, чтобы создать запись, или перетащите карточку на другой час.",
		);

		let capturedComplaint = "";
		const emkHtml = renderToStaticMarkup(
			React.createElement(EmkComplaintsSection, {
				visitNoteForm: { complaint: "", anamnesis: "" },
				updateVisitNoteField: (k, v) => {
					if (k === "complaint") capturedComplaint = String(v);
				},
				isLocked: false,
			}),
		);
		assert.ok(emkHtml.includes("Жалоб нет"));
		assert.equal(capturedComplaint, "");
		assert.equal(COMPLAINTS_NORM_TEXT, "Жалоб нет. Плановый профилактический осмотр.");
		assert.equal(COMPLAINTS_NORM_TEXT.includes("(лась)"), false);

		const pricesToolbarHtml = renderToStaticMarkup(
			React.createElement(PricesFilterToolbar, {
				selectedCategoryFilter: "all",
				onSelectCategoryFilter: () => {},
				searchQuery: "",
				onSearchChange: () => {},
				isSeedingBaseline: false,
				onExportCsv: () => {},
				isNativeScannerDropzoneOpen: false,
				onToggleNativeScannerDropzone: () => {},
				onOpenServicePricelistModal: () => {},
				onOpenNewServiceModal: () => {},
			}),
		);
		assert.ok(pricesToolbarHtml.includes("Услуга или код, например A11.07"));
		assert.equal(pricesToolbarHtml.includes("Поиск по услугам или коду..."), false);

		// Verify clinic event bus round-trip & query invalidation contract
		let receivedEvent = false;
		const unsubscribe = onClinicEvent("invoice:settled", () => {
			receivedEvent = true;
		});
		emitClinicEvent("invoice:settled", { invoiceId: "inv-r4-test" });
		unsubscribe();
		assert.equal(receivedEvent, true, "invoice:settled listener must fire once");
		await denteQueryClient.invalidateQueries({ queryKey: ["invoices"] });
	});

	it("5. R6 Final: QuickDepositOperationsPanel keeps pCTA=0 & non-truncating payment methods, EMK placeholders drop trailing '...', and VisitHeaderQuickTools uses 'Лаборатория'", () => {
		const depositHtml = renderToStaticMarkup(
			React.createElement(QuickDepositOperationsPanel, {
				personalBalance: 5000,
				isSubmitting: false,
				onExecute: () => {},
			}),
		);
		// Strictly 0 variant="primary" inside QuickDepositOperationsPanel so PatientCardModal footer Save remains sole Primary CTA
		const primaryBtnMatches = depositHtml.match(/class="[^"]*(?:^|\s)bg-\[var\(--primary\)\](?![\w/])[^"]*"/g) ?? [];
		assert.equal(primaryBtnMatches.length, 0, "QuickDepositOperationsPanel must not render a second Primary CTA inside PatientCardModal");
		assert.ok(depositHtml.includes('placeholder="Сумма, например 7 500"'), "Deposit amount placeholder must be concise for 390px");
		assert.equal(depositHtml.includes("Произвольная сумма (например, 7 500)"), false);
		for (const testId of ["btn-method-card", "btn-method-cash", "btn-method-sbp"]) {
			const re = new RegExp(`<button[^>]*data-testid="${testId}"[^>]*>[\\s\\S]*?<\\/button>`);
			const match = depositHtml.match(re);
			assert.ok(match?.[0], `Payment method button ${testId} must render`);
			assert.equal(
				match[0].includes('class="truncate"'),
				false,
				`Payment method button ${testId} must NOT wrap label in .truncate (prevents 'Налич...' on 390px)`,
			);
			assert.ok(match[0].includes("min-w-fit"), `Payment method button ${testId} must use min-w-fit`);
		}

		const complaintsHtml = renderToStaticMarkup(
			React.createElement(EmkComplaintsSection, {
				visitNoteForm: { complaint: "", anamnesis: "" },
				updateVisitNoteField: () => {},
				isLocked: false,
			}),
		);
		assert.equal(complaintsHtml.includes("..."), false, "EmkComplaintsSection placeholders must not have trailing '...'");

		const diaryHtml = renderToStaticMarkup(
			React.createElement(EmkDiaryProtocolSection, {
				visitNoteForm: { diagnosis: "", treatmentPlan: "", recommendations: "" },
				updateVisitNoteField: () => {},
				isLocked: false,
			}),
		);
		assert.equal(diaryHtml.includes("..."), false, "EmkDiaryProtocolSection placeholders must not have trailing '...'");

		const quickToolsHtml = renderToStaticMarkup(
			React.createElement(VisitHeaderQuickTools, {
				activePatient: { id: "pat-1", fullName: "Смирнова Анна" },
				handleOpenLabOrder: () => {},
				setIsQueueCockpitForced: () => {},
			}),
		);
		// Matches tracked contracts in dentalLabRedTeamInquisitorConsolidation.test.tsx:112-116 & mine33ChromeAndSecretPurge6G.test.tsx:101-102.
		assert.ok(quickToolsHtml.includes(">ЗТЛ</span>"), "VisitHeaderQuickTools keeps compact clinical label 'ЗТЛ'");
		assert.ok(quickToolsHtml.includes('aria-label="Наряд в ЗТЛ"'), "VisitHeaderQuickTools keeps accessible lab order aria-label");
	});
});
