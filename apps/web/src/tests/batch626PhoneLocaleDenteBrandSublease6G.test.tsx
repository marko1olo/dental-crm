import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Patient } from "@dental/shared";
import { ClinicLocaleProvider, createI18nStore, formatPhoneInputForLocale } from "../i18n";
import { arAeNav } from "../i18n/dictionaries/ar-AE/nav";
import { deDeNav } from "../i18n/dictionaries/de-DE/nav";
import { enUsNav } from "../i18n/dictionaries/en-US/nav";
import { esEsNav } from "../i18n/dictionaries/es-ES/nav";
import { kkKzNav } from "../i18n/dictionaries/kk-KZ/nav";
import { ruRuNav } from "../i18n/dictionaries/ru-RU/nav";
import { uzLatnUzNav } from "../i18n/dictionaries/uz-Latn-UZ/nav";
import { PatientAdministrativeForm } from "../components/patients/PatientAdministrativeForm";
import { PatientRepresentativeFields } from "../components/patients/PatientRepresentativeFields";
import { PatientTopHeaderIdentity } from "../components/patients/header/PatientTopHeaderIdentity";
import { PatientHeaderContactRow } from "../components/patients/headerModules/PatientHeaderContactRow";
import { PatientMasterRow } from "../components/patients/masterListModules/PatientMasterRow";
import { MobilePatientCardItem } from "../components/patients/mobile/MobilePatientCardItem";
import { MobilePatientInfoTab } from "../components/patients/mobileProfile/MobilePatientInfoTab";
import { PatientDemographicsBasicCard } from "../components/patients/tabs/generalInfo/PatientDemographicsBasicCard";
import { RepresentativeFormInputs } from "../components/patients/tabs/generalInfo/RepresentativeFormInputs";
import type { PatientAdministrativeProfileDraft } from "../components/patients/patientsViewModules";
import { CopilotActionConfirm } from "../components/copilot/actionConfirm/CopilotActionConfirm";
import { ACTION_TITLES } from "../components/copilot/actionConfirm/actionConfirmSSOT";
import { CopilotVisitCardConfirm } from "../components/copilot/cards/CopilotVisitCardConfirm";
import { EstimateTierCard } from "../components/copilot/cards/EstimateTierCard";
import { KnowledgeService } from "../services/knowledge/knowledgeService";
import { useVisitStore } from "../store/visitStore";
import { useTreatmentPlansHydration } from "../components/patients/tabs/treatmentPlans/useTreatmentPlansHydration";
import { ThreeTierComparisonPanel } from "../components/treatment-plans/threeTier/ThreeTierComparisonPanel";
import { createHookRunner } from "./helpers/reactHookTestRunner";

function makePatient(overrides: Partial<Patient> = {}): Patient {
	return {
		id: "01960f00-0000-7000-8000-000000000626",
		organizationId: "01960f00-0000-7000-8000-000000000001",
		status: "active",
		fullName: "Max Mustermann",
		phone: "+49 30 123456",
		birthDate: "1990-05-12",
		gender: "male",
		email: "max@example.de",
		notes: null,
		balanceRub: 0,
		balanceKopecks: 0,
		familyGroupId: null,
		administrativeProfile: null,
		createdAt: "2026-12-01T10:00:00.000Z",
		updatedAt: "2026-12-01T10:00:00.000Z",
		...overrides,
	};
}

function makeAdminDraft(repPhone: string): PatientAdministrativeProfileDraft {
	return {
		preferredLanguage: "",
		preferredContactChannel: "",
		preferredDays: [],
		preferredTimeWindow: "",
		identityDocument: "",
		registrationAddress: "",
		residentialAddress: "",
		taxpayerInn: "",
		snils: "",
		omsPolicy: "",
		dmsPolicy: "",
		insuranceCompany: "",
		employmentPlace: "",
		legalRepresentativeFullName: "",
		legalRepresentativeRelationship: "",
		legalRepresentativeIdentityDocument: "",
		legalRepresentativePhone: repPhone,
		preferredDocumentRecipient: "",
		dataProcessingBasisNote: "",
	};
}

function renderWithCountry(
	countryCode: "DE" | "UZ" | "AE" | "KZ" | "RU",
	node: React.ReactElement,
): string {
	const store = createI18nStore({ countryCode, staffUiLocale: "ru-RU" });
	return renderToStaticMarkup(
		React.createElement(ClinicLocaleProvider, { store, syncDocumentDir: false }, node),
	);
}

describe("Batch626: locale-aware patients phone formatting, neutral rental i18n, DENTE brand, and no silent optimum", () => {
	it("1. formatPhoneInputForLocale preserves 152-FZ masks, strips unsafe characters, and preserves non-RU numbers without +7 hijacking", () => {
		assert.equal(formatPhoneInputForLocale("+7 (916) ***-**-02", "RU"), "+7 (916) ***-**-02");
		assert.equal(formatPhoneInputForLocale("+7 (916) •••-••-02", "RU"), "+7 (916) •••-••-02");
		assert.equal(formatPhoneInputForLocale("+49 *** 456", "DE"), "+49 *** 456");
		assert.equal(formatPhoneInputForLocale("+7 (916) ***<script>-02", "RU"), "+7 (916) ***-02");
		assert.equal(formatPhoneInputForLocale("+49 30 123456", "DE"), "+4930123456");
		assert.equal(formatPhoneInputForLocale("+998 90 123 45 67", "UZ"), "+998901234567");
		assert.equal(formatPhoneInputForLocale("+971 50 123 4567", "AE"), "+971501234567");
		assert.equal(formatPhoneInputForLocale("+77011234567", "KZ"), "+7 (701) 123-45-67");
		assert.equal(formatPhoneInputForLocale("89165550102", "RU"), "+7 (916) 555-01-02");
	});

	it("2. all 9 patients/ components preserve DE/UZ/AE/KZ/RU phones and 152-FZ masks", () => {
		const dummyMenuRef: React.RefObject<HTMLDivElement | null> = { current: null };
		const cases = [
			{ countryCode: "DE" as const, phone: "+49 30 123456", expected: "+4930123456", waExpected: "wa.me/4930123456" },
			{ countryCode: "UZ" as const, phone: "+998 90 123 45 67", expected: "+998901234567", waExpected: "wa.me/998901234567" },
			{ countryCode: "AE" as const, phone: "+971 50 123 4567", expected: "+971501234567", waExpected: "wa.me/971501234567" },
			{ countryCode: "KZ" as const, phone: "87011234567", expected: "+7 (701) 123-45-67", waExpected: "wa.me/77011234567" },
			{ countryCode: "RU" as const, phone: "89165550102", expected: "+7 (916) 555-01-02", waExpected: "wa.me/79165550102" },
		];

		for (const c of cases) {
			const patient = makePatient({ phone: c.phone });
			const topHtml = renderWithCountry(
				c.countryCode,
				React.createElement(PatientTopHeaderIdentity, {
					patientId: patient.id,
					fullName: patient.fullName,
					initials: "MM",
					birthDateStr: "12.05.1990",
					phone: c.phone,
					cardNumber: "K-10",
				}),
			);
			assert.ok(topHtml.includes(c.expected), `PatientTopHeaderIdentity ${c.countryCode}: expected ${c.expected}`);

			const contactHtml = renderWithCountry(
				c.countryCode,
				React.createElement(PatientHeaderContactRow, {
					resolvedPatient: { id: patient.id, fullName: patient.fullName, phone: c.phone },
					fullName: patient.fullName,
					birthDateStr: "12.05.1990",
					phone: c.phone,
				}),
			);
			assert.ok(contactHtml.includes(c.expected), `PatientHeaderContactRow ${c.countryCode}: expected ${c.expected}`);

			const rowHtml = renderWithCountry(
				c.countryCode,
				React.createElement(PatientMasterRow, {
					patient,
					isSelected: false,
					riskDistinguishes: false,
					nextActionDistinguishes: false,
					money: (v) => `${v}`,
					isRowMenuOpen: false,
					rowMenuRef: dummyMenuRef,
					onToggleRowMenu: () => {},
					onCloseRowMenu: () => {},
					onSelectPatient: () => {},
					onOpenVisit: () => {},
					onBookAppointment: () => {},
					onOpenPatientCard: () => {},
				}),
			);
			assert.ok(rowHtml.includes(c.expected), `PatientMasterRow ${c.countryCode}: expected ${c.expected}`);

			const mobileCardHtml = renderWithCountry(
				c.countryCode,
				React.createElement(MobilePatientCardItem, {
					patient,
					isSelected: false,
					money: (v) => `${v}`,
					onSelectPatient: () => {},
				}),
			);
			assert.ok(mobileCardHtml.includes(c.expected), `MobilePatientCardItem ${c.countryCode}: expected ${c.expected}`);
			assert.ok(mobileCardHtml.includes(c.waExpected), `MobilePatientCardItem WA ${c.countryCode}: expected ${c.waExpected}`);

			const mobileInfoHtml = renderWithCountry(
				c.countryCode,
				React.createElement(MobilePatientInfoTab, {
					patient,
					onApplySomaticNorm: () => {},
				}),
			);
			assert.ok(mobileInfoHtml.includes(c.expected), `MobilePatientInfoTab ${c.countryCode}: expected ${c.expected}`);

			const demoHtml = renderWithCountry(
				c.countryCode,
				React.createElement(PatientDemographicsBasicCard, {
					patient: { id: patient.id, fullName: patient.fullName, phone: c.phone },
					currentProfile: {
						hasPenicillinAllergy: false,
						hasNsaidAllergy: false,
						hasLatexAllergy: false,
						hasLocalAnestheticAllergy: false,
						otherAllergies: "",
						isPregnant: false,
						isBreastfeeding: false,
						hasAnticoagulants: false,
						hasBisphosphonates: false,
						hasDiabetes: false,
						hasHypertension: false,
						hasPacemaker: false,
						hasHepatitisBOrC: false,
						hasHiv: false,
						hasAsthma: false,
						hasEpilepsy: false,
						customRiskNotes: "",
					},
				}),
			);
			assert.ok(demoHtml.includes(`value="${c.expected}"`), `PatientDemographicsBasicCard ${c.countryCode}: expected ${c.expected}`);
			if (c.countryCode !== "RU" && c.countryCode !== "KZ") {
				assert.equal(demoHtml.includes('placeholder="+7'), false, `PatientDemographicsBasicCard ${c.countryCode} must not use +7 placeholder`);
			}

			const repInputsHtml = renderWithCountry(
				c.countryCode,
				React.createElement(RepresentativeFormInputs, {
					patient: { id: patient.id, representativePhone: c.phone },
				}),
			);
			assert.ok(repInputsHtml.includes(`value="${c.expected}"`), `RepresentativeFormInputs ${c.countryCode}: expected ${c.expected}`);
			if (c.countryCode !== "RU" && c.countryCode !== "KZ") {
				assert.equal(repInputsHtml.includes('placeholder="+7'), false, `RepresentativeFormInputs ${c.countryCode} must not use +7 placeholder`);
			}

			const repFieldsHtml = renderWithCountry(
				c.countryCode,
				React.createElement(PatientRepresentativeFields, {
					draft: makeAdminDraft(c.phone),
					updateDraft: () => {},
				}),
			);
			assert.ok(repFieldsHtml.includes(`value="${c.phone}"`));
			if (c.countryCode !== "RU" && c.countryCode !== "KZ") {
				assert.equal(repFieldsHtml.includes('placeholder="+7'), false, `PatientRepresentativeFields ${c.countryCode} must not use +7 placeholder`);
			}

			const adminFormHtml = renderWithCountry(
				c.countryCode,
				React.createElement(PatientAdministrativeForm, {
					patientAdministrativeProfileDraft: makeAdminDraft(c.phone),
					updatePatientAdministrativeProfileDraft: () => {},
				}),
			);
			assert.ok(adminFormHtml.includes(`value="${c.phone}"`));
		}

		// 152-FZ masked phone stays intact in header identity
		const maskedHtml = renderWithCountry(
			"RU",
			React.createElement(PatientTopHeaderIdentity, {
				patientId: "01960f00-0000-7000-8000-000000000626",
				fullName: "Тест Маски",
				initials: "ТМ",
				birthDateStr: "",
				phone: "+7 (916) ***-**-02",
				cardNumber: "",
			}),
		);
		assert.ok(maskedHtml.includes("+7 (916) ***-**-02"));
	});

	it("3. shiftKpi* and shiftRentalTermsTitle remove sublease/субаренда across all 7 locales", () => {
		const bannedRe = /субаренд|sublease|untermiete|subarriendo|қосалқы жалдау/i;
		const dicts = [
			["ru-RU", ruRuNav],
			["en-US", enUsNav],
			["de-DE", deDeNav],
			["es-ES", esEsNav],
			["kk-KZ", kkKzNav],
			["ar-AE", arAeNav],
			["uz-Latn-UZ", uzLatnUzNav],
		] as const;

		for (const [locale, dict] of dicts) {
			for (const key of ["shiftRentalTermsTitle", "shiftKpiNetSublease", "shiftKpiOpenSubleaseAct"] as const) {
				const value = dict[key];
				assert.ok(value && value.trim().length > 0, `${locale}.${key} must be non-empty`);
				assert.equal(bannedRe.test(value), false, `${locale}.${key} still contains sublease term: ${value}`);
			}
		}
		assert.equal(ruRuNav.shiftKpiNetSublease, "Чистый доход (аренда)");
		assert.equal(ruRuNav.shiftKpiOpenSubleaseAct, "Акт сверки аренды");
		assert.equal(enUsNav.shiftKpiNetSublease, "Net income (rental)");
	});

	it("4. Copilot action titles, visit card, estimate tier card, and knowledge tour use DENTE brand instead of ДЕНТА", () => {
		const legacyRe = /ДЕНТА(?![А-Яа-яЁё])|Дента(?![А-Яа-яЁё])/;
		for (const [k, title] of Object.entries(ACTION_TITLES)) {
			assert.equal(legacyRe.test(title), false, `ACTION_TITLES.${k} has legacy ДЕНТА: ${title}`);
		}
		const actionHtml = renderToStaticMarkup(
			React.createElement(CopilotActionConfirm, {
				name: "save_clinical_diary",
				args: { tooth: "36", diagnosis: "K02.1" },
			}),
		);
		assert.ok(actionHtml.includes("DENTE сформировала дневник приёма"));
		assert.equal(legacyRe.test(actionHtml), false);

		const visitHtml = renderToStaticMarkup(
			React.createElement(CopilotVisitCardConfirm, { data: { diagnosis: "K02.1" } }),
		);
		assert.ok(visitHtml.includes("DENTE сформировала дневник приёма"));
		assert.equal(legacyRe.test(visitHtml), false);

		const estimateHtml = renderToStaticMarkup(
			React.createElement(EstimateTierCard, {
				data: {
					patientName: "Тест",
					tiers: [
						{ tierKey: "economy", tierName: "Эконом", badge: "Базовый", totalRub: 10000, taxDeductionRub: 1300, netCostAfterDeductionRub: 8700, warrantyDescription: "1 год", materialsDescription: "Стандарт", keyAdvantages: [] },
						{ tierKey: "optimum", tierName: "Оптимум", badge: "Стандарт", totalRub: 20000, taxDeductionRub: 2600, netCostAfterDeductionRub: 17400, warrantyDescription: "2 года", materialsDescription: "Керамика", keyAdvantages: [] },
					],
				},
			}),
		);
		assert.ok(estimateHtml.includes("DENTE предлагает план лечения: 3 тарифных варианта"));
		assert.ok(estimateHtml.includes('data-testid="copilot-estimate-tier-unselected"'));
		assert.equal(estimateHtml.includes('aria-selected="true"'), false);
		assert.equal(legacyRe.test(estimateHtml), false);

		const firstComp = KnowledgeService.getAllComponents()[0];
		assert.ok(firstComp, "Expected at least one component in knowledge registry");
		const tour = KnowledgeService.generateInteractiveTour(firstComp.id);
		assert.ok(tour, "Expected generated tour");
		const lastStep = tour.steps[tour.steps.length - 1];
		assert.ok(lastStep?.content.includes("ассистента DENTE"));
		assert.equal(legacyRe.test(lastStep?.content ?? ""), false);
	});

	it("5. EstimateTierCard does not invent tooth 36 on empty teeth and useTreatmentPlansHydration starts with null selectedTier", () => {
		const before = useVisitStore.getState().teeth;
		// Verify empty teeth stays clean when applying without teeth
		const estimateEmptyTeethHtml = renderToStaticMarkup(
			React.createElement(EstimateTierCard, {
				data: {
					selectedTier: "economy",
					teeth: [],
					tiers: [
						{ tierKey: "economy", tierName: "Эконом", badge: "Базовый", totalRub: 10000, taxDeductionRub: 1300, netCostAfterDeductionRub: 8700, warrantyDescription: "1 год", materialsDescription: "Стандарт", keyAdvantages: [] },
					],
				},
			}),
		);
		assert.ok(estimateEmptyTeethHtml.includes("Эконом"));
		assert.ok(estimateEmptyTeethHtml.includes("Зуб не указан"));
		assert.deepEqual(useVisitStore.getState().teeth, before);

		const runner = createHookRunner((props: { alternativeTier?: string | null }) =>
			useTreatmentPlansHydration({
				patientId: "01960f00-0000-7000-8000-000000000626",
				plans: [
					{
						id: "plan-626",
						patientId: "01960f00-0000-7000-8000-000000000626",
						name: "План без выбранного тарифа",
						status: "draft",
						totalPrice: 12000,
						createdAt: "2026-12-01T10:00:00.000Z",
						alternativeTier: props.alternativeTier ?? null,
					},
				],
				tiers: [
					{ id: "economy", title: "Эконом", tagline: "База", totalRub: 10000, warrantyYears: 1, accentClass: "", badgeText: "Базовый" },
					{ id: "optimum", title: "Оптимум", tagline: "Стандарт", totalRub: 20000, warrantyYears: 2, accentClass: "", badgeText: "Стандарт" },
				],
			}),
		);
		try {
			const resUnselected = runner.render({ alternativeTier: null });
			assert.equal(resUnselected.selectedTier, null);
			assert.equal(resUnselected.activeTierData, null);

			const resExplicit = runner.rerender({ alternativeTier: "premium" });
			assert.equal(resExplicit.selectedTier, "premium");
		} finally {
			runner.unmount();
		}

		const panelHtml = renderToStaticMarkup(
			React.createElement(ThreeTierComparisonPanel, {
				selectedTierId: null,
				tiers: [
					{ tierId: "economy", title: "Эконом", subtitle: "", badge: "", isRecommended: false, totalRub: 10000, totalKopecks: 1000000, amountKopecks: 1000000n, warrantyYears: 1, keyAdvantages: [], stages: [{ id: "s1", stageNumber: 1, stageKind: "stage_1_therapy", title: "Этап 1", subtitle: "", clinicalGoal: "", totalRub: 10000, totalKopecks: 1000000, estimatedVisits: 1, estimatedWeeks: 1, status: "draft", items: [{ id: "i1", name: "Осмотр", priceRub: 10000, unitPriceRub: 10000, discountRub: 0, quantity: 1, stageKind: "stage_1_therapy", isCompleted: false }] }] },
					{ tierId: "optimum", title: "Оптимум", subtitle: "", badge: "", isRecommended: true, totalRub: 20000, totalKopecks: 2000000, amountKopecks: 2000000n, warrantyYears: 2, keyAdvantages: [], stages: [{ id: "s2", stageNumber: 1, stageKind: "stage_1_therapy", title: "Этап 1", subtitle: "", clinicalGoal: "", totalRub: 20000, totalKopecks: 2000000, estimatedVisits: 1, estimatedWeeks: 1, status: "draft", items: [{ id: "i2", name: "Керамика", priceRub: 20000, unitPriceRub: 20000, discountRub: 0, quantity: 1, stageKind: "stage_1_therapy", isCompleted: false }] }] },
				],
				onSelectTier: () => {},
			}),
		);
		assert.ok(panelHtml.includes('data-testid="three-tier-unselected-mobile"'));
		const tierSegmentedIdx = panelHtml.indexOf('data-testid="treatment-3tier-segmented-control"');
		const mobilePaymentIdx = panelHtml.indexOf('data-testid="treatment-3tier-mobile-payment-controls"');
		assert.ok(tierSegmentedIdx >= 0 && mobilePaymentIdx > tierSegmentedIdx);
		const tierSegmentedSlice = panelHtml.slice(tierSegmentedIdx, mobilePaymentIdx);
		assert.equal(tierSegmentedSlice.includes('aria-selected="true"'), false);
		assert.equal(tierSegmentedSlice.includes('data-active="true"'), false);
	});
});
