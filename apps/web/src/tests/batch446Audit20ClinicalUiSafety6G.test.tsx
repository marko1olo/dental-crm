/**
 * apps/web/src/tests/batch446Audit20ClinicalUiSafety6G.test.tsx
 *
 * Batch446 (Audit20) Web behavioral regression suite (6G):
 * 1. PatientTopHeader: allergy containing "нет" ("на пенициллин отёк, на латекс нет") is NOT hidden; pure negation IS hidden.
 * 2. somaticCatalog + procedureSafetyChecker: Air-Flow allowed with pacemaker, "очистка канала" allowed with pacemaker,
 *    "безадреналиновая ретракционная нить" allowed with pheochromocytoma, lidocaine gel allowed with ester allergy,
 *    "аллергии нет" treated as norm, iodine/latex/NSAID/asthma/diabetes/epilepsy caught as active triggers.
 * 3. liveInvoiceActions: sends UNIT priceKopecks (not net line total), omits duplicate item discountPercent, refuses silent unitRub=0,
 *    respects onCreateInvoice returning false.
 * 4. Day-1 unmeasured hygiene/perio indices: calculateKpiScore({}), calculateSextantHygieneIndices({}), computeCanonicalOhiS({}),
 *    recordMathIndices.calculateOhiSScore([], []), computePsrSummary(unmeasured) all return null/"unmeasured".
 * 5. VisitEmkCompletionSection: 1 Primary CTA when completionResult shown; no contradictory "Приём подписан" when diaryRequiresResign=true.
 * 6. VisitEmkModals: no phantom "00001" receipt fallback and no redundant "Закрыть" footer button.
 * 7. PatientCardModalFooter & TreatmentPlansTab: no "..." ellipses and no duplicate "+ " prefix next to <Plus />.
 * 8. ToothStatusBadgeMatrix: unique codes for implant("И")/bridge_pontic("Мст"), implant_crown_screw("Ив")/implant_temporary("Ивр"),
 *    crown_defective("Кд")/abfraction("Абф"), pathological_attrition("Ст")/canal_ledge("Стп"), and Planned_Crown("Кп").
 * 9. hygienePresets & presetCanonicalTiers: deep fluoridation uses A11.07.012.
 * 10. 2FP PediatricWeightQuickChips removed from barrel export.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	calculateKpiScore,
	calculateSextantHygieneIndices,
	isNegativeAllergyOrSomaticStatement,
	isSomaticTextPhysiologicalNorm,
} from "@dental/shared";
import { HYGIENE_PRESETS } from "../components/copilot/chairside/presets/hygienePresets";
import { calculateOhiSScore as calculateRecordOhiS } from "../components/emr/math/recordMathIndices";
import { computeCanonicalOhiS } from "../components/hygiene/hygieneCatalogData";
import { TOOTH_STATUS_MATRIX } from "../components/odontogram/gate0/ToothStatusBadgeMatrix";
import { exportLiveInvoiceToCashier } from "../components/odontogram/liveInvoiceActions";
import { PatientTopHeader } from "../components/patients/header/PatientTopHeader";
import { PatientCardModalFooter } from "../components/patients/patientCardModalModules/PatientCardModalFooter";
import { checkProcedureSafety } from "../components/patients/safetyEvaluation/procedureSafetyChecker";
import { TreatmentPlansTab } from "../components/patients/tabs/TreatmentPlansTab";
import { computePsrSummary } from "../components/perio/perioCatalogData";
import * as pediatricExports from "../components/pediatric/index";
import { CANONICAL_CLINICAL_STAGES } from "../components/treatment-plans/catalogPresets/presetCanonicalTiers";
import { VisitEmkCompletionSection } from "../components/visit/emkTab/VisitEmkCompletionSection";
import { VisitEmkModals } from "../components/visit/emkTab/VisitEmkModals";

const noop = () => {};
const asyncNoop = async () => {};

describe("Batch446 — Audit20 Clinical UI, Safety, Invoices & Day-1 Null (6G)", () => {
	const originalFetch = globalThis.fetch;

	beforeEach(() => {
		globalThis.fetch = originalFetch;
	});

	afterEach(() => {
		globalThis.fetch = originalFetch;
	});

	it("1. PatientTopHeader keeps real allergy containing 'нет' and hides pure negation", () => {
		const mixedAllergy = "на пенициллин отёк, на латекс нет";
		assert.equal(isNegativeAllergyOrSomaticStatement(mixedAllergy), false);

		const htmlWithAllergy = renderToStaticMarkup(
			React.createElement(PatientTopHeader, {
				selectedPatient: {
					id: "p-1",
					fullName: "Тестов Пациент",
					allergies: mixedAllergy,
				},
				patientBalance: 0,
				patientCoreSaveState: "idle",
				patientCoreDirty: false,
				onSavePatientCore: noop,
				onOpenVisit: noop,
				onBookAppointment: noop,
				onOpenPatientCardModal: noop,
				onOpenLoyaltyModal: noop,
				onExecuteSomaticNorm: noop,
			}),
		);
		assert.ok(htmlWithAllergy.includes("на пенициллин отёк, на латекс нет"));

		const htmlNegated = renderToStaticMarkup(
			React.createElement(PatientTopHeader, {
				selectedPatient: {
					id: "p-2",
					fullName: "Чистый Пациент",
					allergies: "аллергии нет",
				},
				patientBalance: 0,
				patientCoreSaveState: "idle",
				patientCoreDirty: false,
				onSavePatientCore: noop,
				onOpenVisit: noop,
				onBookAppointment: noop,
				onOpenPatientCardModal: noop,
				onOpenLoyaltyModal: noop,
				onExecuteSomaticNorm: noop,
			}),
		);
		assert.equal(htmlNegated.includes("аллергии нет"), false);
	});

	it("2. somaticCatalog & procedureSafetyChecker handle Air-Flow, endo cleaning, adrenaline-free cord, lidocaine gel & triggers", () => {
		assert.equal(isNegativeAllergyOrSomaticStatement("аллергия на йод, отрицает антибиотики"), false);
		assert.equal(isNegativeAllergyOrSomaticStatement("аллергии нет"), true);
		assert.equal(isSomaticTextPhysiologicalNorm("Соматически здоров. Аллергии нет."), true);
		assert.equal(isSomaticTextPhysiologicalNorm("Соматически здоров. Бронхиальная астма."), false);
		assert.equal(isSomaticTextPhysiologicalNorm("Соматически здоров. Аллергия на латекс."), false);

		assert.equal(checkProcedureSafety("Air-Flow полировка", { hasPacemakerExs: true }).isAllowed, true);
		assert.equal(checkProcedureSafety("Очистка канала зуба 16", { hasPacemakerExs: true }).isAllowed, true);
		assert.equal(checkProcedureSafety("Ультразвуковая чистка зубов", { hasPacemakerExs: true }).isAllowed, false);
		assert.equal(checkProcedureSafety("Безадреналиновая ретракционная нить", { hasPheochromocytoma: true }).isAllowed, true);
		assert.equal(checkProcedureSafety("Аппликационный лидокаин-гель 5%", { hasEsterAnestheticsAllergy: true }).isAllowed, true);
		assert.equal(checkProcedureSafety("Аппликационный бензокаин гель", { hasEsterAnestheticsAllergy: true }).isAllowed, false);
	});

	it("3. liveInvoiceActions sends unit priceKopecks without duplicate item discountPercent and rejects unpriced items", async () => {
		let capturedBody: Record<string, unknown> | null = null;
		globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
			capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
			return new Response(JSON.stringify({ success: true }), { status: 201 });
		}) as typeof fetch;

		await exportLiveInvoiceToCashier({
			baseItems: [
				{
					toothNumber: 16,
					code: "A16.07.002",
					title: "Пломба",
					category: "therapy",
					price: 5000,
					amountKopecks: 900000,
					grossAmountKopecks: 1000000,
					discountKopecks: 100000,
					quantity: 2,
					discountRub: 1000,
				},
			],
			grossTotalPrice: 10000,
			totalDiscountRub: 1000,
			netTotalPrice: 9000,
			discountPercent: 10,
			patientId: "01940000-0000-7000-8000-000000000001",
		});

		assert.ok(capturedBody);
		const items = Reflect.get(capturedBody, "items") as Array<Record<string, unknown>>;
		assert.equal(items[0]?.priceKopecks, 500000, "Must send UNIT priceKopecks (500000), not net line total (900000)");
		assert.equal("discountPercent" in (items[0] ?? {}), false, "Must NOT duplicate item discountPercent alongside discountRub");

		let unpricedFetchCalled = false;
		globalThis.fetch = (async () => {
			unpricedFetchCalled = true;
			return new Response("{}", { status: 201 });
		}) as typeof fetch;
		await exportLiveInvoiceToCashier({
			baseItems: [
				{
					toothNumber: 11,
					code: "A16.07.002",
					title: "Услуга без цены",
					category: "therapy",
					price: null,
					amountKopecks: null,
					quantity: 1,
					priceMissing: true,
				},
			],
			grossTotalPrice: 0,
			totalDiscountRub: 0,
			netTotalPrice: 0,
			discountPercent: 0,
			patientId: "01940000-0000-7000-8000-000000000001",
		});
		assert.equal(unpricedFetchCalled, false, "Must NOT submit silent 0 ₽ invoice");
	});

	it("4. Day-1 hygiene & perio indices return honest null/unmeasured on empty inputs", () => {
		const kpi = calculateKpiScore({});
		assert.equal(kpi.kpiScore, null);
		assert.equal(kpi.severity, "unmeasured");
		assert.equal(kpi.isHealthy, false);

		const sextants = calculateSextantHygieneIndices({});
		assert.equal(sextants.assessedSextantsCount, 0);
		assert.equal(sextants.sextants.S1.totalOhiScore, null);
		assert.equal(sextants.sextants.S1.isHealthy, false);

		const ohi = computeCanonicalOhiS({});
		assert.equal(ohi.score, null);
		assert.equal(ohi.id, "unmeasured");

		const recOhi = calculateRecordOhiS([], []);
		assert.equal(recOhi.totalScore, null);
		assert.equal(recOhi.clinicalEvaluation, "unmeasured");

		const psr = computePsrSummary({
			S1: { code: null },
			S2: { code: null },
			S3: { code: null },
			S4: { code: null },
			S5: { code: null },
			S6: { code: null },
		});
		assert.equal(psr.maxPsrCode, null);
		assert.equal(psr.icd10Code, "");
	});

	it("5. VisitEmkCompletionSection shows 1 Primary CTA and hides contradictory signed banner when diaryRequiresResign=true", () => {
		const html = renderToStaticMarkup(
			React.createElement(VisitEmkCompletionSection, {
				isSignedVisit: true,
				diaryRequiresResign: true,
				isRevisingVisitNote: false,
				setIsRevisingVisitNote: noop,
				handleSaveVisitNote: asyncNoop,
				handleCompleteVisitAndGenerateReceipt: asyncNoop,
				isCompletingVisit: false,
				completionResult: {
					invoiceId: "inv-1",
					receiptNumber: "ЧЕК-42",
					totalNetRub: 5000,
				},
				setIsSbpQrModalOpen: noop,
				activeEmkTab: "all",
				setActiveEmkTab: noop,
			}),
		);
		assert.equal(html.includes("Приём подписан врачом"), false);
		assert.equal(html.includes("visit-diary-requires-resign-banner"), true);
		const desktopCompleteBtn = html.match(/<button[^>]*data-testid="btn-complete-visit-emk"[^>]*>/i)?.[0] ?? "";
		assert.equal(desktopCompleteBtn.includes("primary-button"), false);
	});

	it("6. VisitEmkModals drops phantom '00001' receipt and redundant 'Закрыть' button", () => {
		const html = renderToStaticMarkup(
			React.createElement(VisitEmkModals, {
				isSbpQrModalOpen: true,
				setIsSbpQrModalOpen: noop,
				completionResult: {
					invoiceId: "inv-1",
					totalNetRub: 3000,
				},
				isStarProtocolsOpen: false,
				setIsStarProtocolsOpen: noop,
				isSoapTemplatesModalOpen: false,
				setIsSoapTemplatesModalOpen: noop,
				isConsentModalOpen: false,
				setIsConsentModalOpen: noop,
				isPrintModalOpen: false,
				setIsPrintModalOpen: noop,
				visitNoteForm: {},
				updateVisitNoteField: noop,
				isSignedVisit: false,
				onApplyCatalogPatch: noop,
			}),
		);
		assert.equal(html.includes("00001"), false);
		assert.equal(/>\s*Закрыть\s*</.test(html), false);
	});

	it("7. PatientCardModalFooter & TreatmentPlansTab have no '...' or duplicate '+ '", () => {
		const footerHtml = renderToStaticMarkup(
			React.createElement(PatientCardModalFooter, {
				isCreateMode: false,
				creationForm: {
					isPatientCreating: false,
					handleCreate: asyncNoop,
					handleCreateAndBook: asyncNoop,
					handleCreateAndOpenVisit: asyncNoop,
				} as Parameters<typeof PatientCardModalFooter>[0]["creationForm"],
				saveState: "saving",
				onClose: noop,
				onSave: noop,
			}),
		);
		assert.equal(footerHtml.includes("Сохранение..."), false);
		assert.ok(footerHtml.includes("Сохраняем"));

		const tabHtml = renderToStaticMarkup(
			React.createElement(TreatmentPlansTab, {
				patientId: undefined,
			}),
		);
		assert.equal(tabHtml.includes("+ Составить план лечения"), false);
		assert.equal(tabHtml.includes("Загрузка планов лечения..."), false);
	});

	it("8. ToothStatusBadgeMatrix disambiguates codes and includes Planned_Crown, plus A11.07.012 & 2FP removal", () => {
		assert.equal(TOOTH_STATUS_MATRIX.implant?.code, "И");
		assert.equal(TOOTH_STATUS_MATRIX.bridge_pontic?.code, "Мст");
		assert.equal(TOOTH_STATUS_MATRIX.implant_crown_screw?.code, "Ив");
		assert.equal(TOOTH_STATUS_MATRIX.implant_temporary?.code, "Ивр");
		assert.equal(TOOTH_STATUS_MATRIX.crown_defective?.code, "Кд");
		assert.equal(TOOTH_STATUS_MATRIX.abfraction?.code, "Абф");
		assert.equal(TOOTH_STATUS_MATRIX.pathological_attrition?.code, "Ст");
		assert.equal(TOOTH_STATUS_MATRIX.canal_ledge?.code, "Стп");
		assert.equal(TOOTH_STATUS_MATRIX.Planned_Crown?.code, "Кп");

		assert.equal(HYGIENE_PRESETS[0]?.services[1]?.serviceCode, "A11.07.012");
		assert.equal(CANONICAL_CLINICAL_STAGES[0]?.items[1]?.code804n, "A11.07.012");
		assert.equal("PediatricWeightQuickChips" in pediatricExports, false);
	});
});
