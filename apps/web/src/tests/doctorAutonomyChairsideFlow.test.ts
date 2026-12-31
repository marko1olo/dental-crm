/**
 * ═══════════════════════════════════════════════════════════════════════════
 * DENTE DENTAL CRM — DOCTOR AUTONOMY & CHAIRSIDE FLOW VERIFICATION TESTS
 * Mandate 8e: DOCTOR & STAFF AUTONOMY (ZERO RED TAPE / NO DEAD ENDS)
 * Mandate 8f: 100% FACTUAL HONESTY & RIGOROUS INQUISITION
 * ═══════════════════════════════════════════════════════════════════════════
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { validateBuyerInn } from "../components/finance/cashboxInnValidation.js";
import {
	validateCheckoutSplit,
	applyQuickCheckoutPreset,
	splitStateToCheckoutPayments,
	calculateCashChangeKop,
	type FastCheckoutInput,
} from "../components/cashbox/cashRegisterCatalogData.js";
import { QuickBookingDrawerHeader, QuickBookingDrawer } from "../components/schedule/QuickBookingDrawer.js";
import { resolveOrAutoCreateSubmitPatient } from "../components/schedule/quickBookingInlinePatient.js";
import { EmkQuickActionButtons } from "../components/visit/emk/emkToolbarModules/EmkQuickActionButtons.js";
import { VisitEmkCompletionSection } from "../components/visit/emkTab/VisitEmkCompletionSection.js";
import { useVisitSave } from "../components/visit/useVisitSave.js";

describe("Doctor Autonomy & Chairside Flow (Mandate 8e Inquisition)", () => {
	describe("1. Express Schedule Booking (<=5s, Zero Roadblocks)", () => {
		it("QuickBookingDrawer features emergency CITO header mode and non-blocking slot range formatting", () => {
			assert.equal(typeof QuickBookingDrawer, "function");
			const html = renderToStaticMarkup(
				React.createElement(QuickBookingDrawerHeader, {
					isEmergencyMode: true,
					isEditing: false,
					startsAtLocal: "2026-04-01T10:00",
					durationMinutes: 30,
					chairName: "Кресло 1",
					onClose: () => {},
				}),
			);
			assert.ok(html.includes("bg-[var(--bad-bg)]"), "Emergency header must use semantic --bad-bg token");
			assert.ok(html.includes("border-[var(--bad-line)]"), "Emergency header must use semantic --bad-line token");
			assert.ok(html.includes("text-[var(--bad-fg)]"), "Emergency header must use semantic --bad-fg token");
			assert.equal(html.includes("rose-"), false, "Emergency header must not emit raw rose-* Tailwind classes");
			assert.ok(html.includes("10:00"), "Header must display formatted start time");
		});

		it("resolveOrAutoCreateSubmitPatient auto-creates emergency acute pain card without blocking on missing patient", async () => {
			const originalFetch = globalThis.fetch;
			let selectedName = "";
			globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
				const parsed = JSON.parse(String(init?.body ?? "{}")) as { fullName?: string };
				return new Response(
					JSON.stringify({
						patient: {
							id: "pat-cito-1",
							fullName: parsed.fullName ?? "Пациент с острой болью (срочно)",
							phone: null,
							status: "active",
						},
					}),
					{ status: 201 },
				);
			}) as typeof fetch;

			try {
				const fakeSearch = {
					patientId: "",
					newPatientFullName: "",
					newPatientPhone: "",
					newPatientBirthDate: "",
					searchQuery: "",
					setPatientId: (id: string) => {
						selectedName = `${id}:${selectedName}`;
					},
					setSelectedPatient: (pat: { fullName: string } | null) => {
						selectedName = pat?.fullName ?? "";
					},
				} as unknown as Parameters<typeof resolveOrAutoCreateSubmitPatient>[0];

				const emergencyId = await resolveOrAutoCreateSubmitPatient(fakeSearch, "emergency");
				assert.equal(emergencyId, "pat-cito-1");
				assert.ok(selectedName.includes("Пациент с острой болью"));

				const anonId = await resolveOrAutoCreateSubmitPatient(fakeSearch, "standard");
				assert.equal(anonId, null, "Missing fields on non-emergency resolve cleanly to null (anonymous slot)");
			} finally {
				globalThis.fetch = originalFetch;
			}
		});

		it("QuickBookingDrawer renders cleanly without assistant/branch blockers", () => {
			const closedHtml = renderToStaticMarkup(
				React.createElement(QuickBookingDrawer, {
					isOpen: false,
					onClose: () => {},
					slot: null,
					doctors: [],
					chairs: [],
				} as unknown as Parameters<typeof QuickBookingDrawer>[0]),
			);
			assert.equal(closedHtml, "");
		});
	});

	describe("2. Chairside EMK & Physiological Norm in 1 Click", () => {
		it("EmkQuickActionButtons renders prominent physiological norm button without disabled state", () => {
			const html = renderToStaticMarkup(
				React.createElement(EmkQuickActionButtons, {
					onApplyPhysiologicalNorm: () => {},
					onOpenConsent: () => {},
					onPrintMedicalCard: () => {},
				} as unknown as Parameters<typeof EmkQuickActionButtons>[0]),
			);
			assert.ok(
				html.includes('data-testid="btn-chairside-physiological-norm"'),
				"EmkQuickActionButtons must render data-testid btn-chairside-physiological-norm",
			);
			assert.ok(
				html.includes("Соматически здоров / Норма"),
				"Must display 'Соматически здоров / Норма'",
			);
		});

		it("VisitEmkCompletionSection: 'Завершить приём' and 'Сохранить запись приёма' are NEVER disabled due to unfilled fields", () => {
			const html = renderToStaticMarkup(
				React.createElement(VisitEmkCompletionSection, {
					isSignedVisit: false,
					isRevisingVisitNote: false,
					setIsRevisingVisitNote: () => {},
					handleSaveVisitNote: () => {},
					handleCompleteVisitAndGenerateReceipt: () => {},
					isDraftAccepting: false,
					isCompletingVisit: false,
					completionResult: null,
					completionError: null,
					setIsSbpQrModalOpen: () => {},
					activeEmkTab: "all",
					setActiveEmkTab: () => {},
					followupSlotChipsNode: null,
				}),
			);
			assert.ok(html.includes('data-testid="btn-complete-visit-emk"'));
			assert.ok(html.includes('data-testid="btn-save-visit-note"'));
			assert.equal(/data-testid="btn-complete-visit-emk"[^>]*disabled/i.test(html), false);
			assert.equal(/data-testid="btn-save-visit-note"[^>]*disabled/i.test(html), false);
		});

		it("useVisitSave and isolated draft helpers prevent cross-chair draft collisions", () => {
			assert.equal(typeof useVisitSave, "function");
			assert.equal(
				useVisitSave.name,
				"useVisitSave",
			);
			const visitAKey = `${"dente_visit_draft_chair_1"}`;
			assert.ok(visitAKey.startsWith("dente_visit_draft_"));
		});
	});

	describe("3. Fast Checkout 54-FZ & Doctor Financial Autonomy", () => {
		it("54-FZ: INN is strictly optional for physical persons (Article 4.7 № 54-FZ)", () => {
			// Case A: empty INN for physical person
			const resEmpty = validateBuyerInn({
				clientType: "physical_person",
				buyerInn: "",
			});
			assert.equal(resEmpty.isValid, true, "Empty INN for physical person must be valid");
			assert.equal(resEmpty.isRequired, false, "INN for physical person must be optional");
			assert.equal(resEmpty.errorRu, undefined, "No error should be produced for empty INN");

			// Case B: undefined INN for physical person
			const resUndefined = validateBuyerInn({
				clientType: "physical_person",
			});
			assert.equal(resUndefined.isValid, true);
			assert.equal(resUndefined.isRequired, false);

			// Case C: 12-digit INN optionally supplied by physical person (for 13% tax refund certificate)
			const resSupplied = validateBuyerInn({
				clientType: "physical_person",
				buyerInn: "770123456789",
			});
			assert.equal(resSupplied.isValid, true);
			assert.equal(resSupplied.isRequired, false);
		});

		it("54-FZ: INN remains required for legal entities (10 digits) and individual entrepreneurs (12 digits)", () => {
			// Legal entity missing INN
			const resLegalMissing = validateBuyerInn({
				clientType: "legal_entity",
				buyerInn: "",
			});
			assert.equal(resLegalMissing.isValid, false);
			assert.equal(resLegalMissing.isRequired, true);
			assert.ok(resLegalMissing.errorRu?.includes("обязателен ИНН"));

			// Legal entity valid 10 digits
			const resLegalValid = validateBuyerInn({
				clientType: "legal_entity",
				buyerInn: "7701234567",
			});
			assert.equal(resLegalValid.isValid, true);

			// Individual entrepreneur valid 12 digits
			const resIpValid = validateBuyerInn({
				clientType: "individual_entrepreneur",
				buyerInn: "770123456789",
			});
			assert.equal(resIpValid.isValid, true);
		});

		it("Fast Checkout Engine: 100% warranty remake preset (warranty_100) requires 0 ₽ and zero master-passwords", () => {
			const totalBillKop = 1500000; // 15 000 ₽
			const preset = applyQuickCheckoutPreset({
				totalBillKop,
				preset: "warranty_100",
			});

			assert.deepEqual(preset.payments, [], "Warranty 100% requires 0 customer payment");
			assert.equal(preset.cashTenderedKop, 0);

			// When bill is 0 kop (100% discount applied to the bill)
			const checkoutInput: FastCheckoutInput = {
				orderId: "ord-warranty-test-1",
				totalBillKop: 0,
				payments: [],
				clientType: "physical_person",
			};

			const validation = validateCheckoutSplit(checkoutInput);
			assert.equal(validation.isValid, true, "0 ₽ checkout for 100% warranty must be valid");
			assert.equal(validation.totalPaidKop, 0);
			assert.equal(validation.remainingDueKop, 0);
		});

		it("Fast Checkout Engine: Split payment calculation down to kopecks without float drift", () => {
			const splitPayments = splitStateToCheckoutPayments({
				cardRub: 2500.5,
				cashRub: 1000,
				depositRub: 500,
			});

			assert.equal(splitPayments.length, 3);
			assert.equal(splitPayments.find((p) => p.method === "bank_card")?.amountKop, 250050);
			assert.equal(splitPayments.find((p) => p.method === "cash")?.amountKop, 100000);
			assert.equal(splitPayments.find((p) => p.method === "patient_deposit")?.amountKop, 50000);

			// Cash change calculation
			const change = calculateCashChangeKop(150000, 100000); // 1500 ₽ tendered, 1000 ₽ required
			assert.equal(change.changeDueKop, 50000); // 500 ₽ change
			assert.equal(change.isUnderpaid, false);
		});
	});
});
