import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { findButtonTags, hasDisabledAttrOnTag } from "./helpers/htmlButtonAssertions.js";
import { useVisitStore } from "../store/visitStore";
import { applyClinicalPresetToVisitNote } from "../components/visit/clinicalSoapFormat";
import type { ClinicalSoapPreset } from "../components/visit/clinicalSoapTypes";
import { getClinicalDiff } from "../components/copilot/actionConfirm/actionConfirmDiff";
import { generateOrthopedicReadyMessage } from "../store/telephonyModules/telephonyMessagingEngine";
import { ShiftActionsToolbar } from "../components/shift/mobileCockpit/ShiftActionsToolbar";
import { useWarrantyItemsSelection } from "../components/warranty/warrantyPassport/hooks/useWarrantyItemsSelection";
import { mapCompletedStagesToWarrantyItems } from "../components/warranty/warrantyPassport/constants";
import { EmkPerioSection } from "../components/visit/emk/EmkPerioSection";
import { VisitTherapyProtocolWidget } from "../components/visit/therapy/VisitTherapyProtocolWidget";
import { useVisitTherapyState, type UseVisitTherapyStateParams } from "../components/visit/therapy/modules/useVisitTherapyState";
import { CopilotVisitCardConfirm } from "../components/copilot/cards/CopilotVisitCardConfirm";
import { ToothRadialFooterActions } from "../components/odontogram/radialMenu/ToothRadialFooterActions";
import { usePerioStudioState, type UsePerioStudioStateProps } from "../components/perio/usePerioStudioState";
import { collectWorkflowEstimateItems } from "../components/visit/workflowModules/collectWorkflowEstimateItems";
import { assembleVisitStoreCompletedServices } from "../components/visit/completionModules/visitCompletionServicesAssembler";
import { syncBillingItemsToVisitStore } from "../components/visit/visitBillingTypes";
import { VisitBillingModals } from "../components/visit/VisitBillingModals";
import { VisitServiceBillingWidget } from "../components/visit/VisitServiceBillingWidget";
import { useVisitServiceItemActions } from "../components/visit/billing/useVisitServiceItemActions";
import { mapVoiceIntentToHUDProposals } from "../components/copilot/chairside/chairsideVoiceIntentMapper";
import { applyChairsideServicesProposal } from "../components/copilot/chairside/chairsideProposalActions";
import { useCopilotStore } from "../store/copilotStore";
import { mapServicesToRefundableItems } from "../components/finance/refunds/refundServiceModalModules/refundUtils";
import { calculatePartialRefund } from "@dental/shared";
import { calculateClinicalProtocol } from "../components/pediatric/protocolWidget/protocolCalculation";
import { FRANKL_EXPRESS_ITEMS, PEDIATRIC_PROTOCOL_PRESETS } from "../components/pediatric/protocolWidget/constants";
import type { DentalVoiceIntent } from "../services/voice";

function normalizeHtml(raw: string): string {
	return raw.replace(/<!--.*?-->/g, "").replace(/\u00a0/g, " ").replace(/\s+/g, " ");
}

function renderTherapyHook(params: UseVisitTherapyStateParams) {
	let result: ReturnType<typeof useVisitTherapyState> | null = null;
	function Probe() {
		result = useVisitTherapyState(params);
		return React.createElement("span", null, "probe");
	}
	renderToStaticMarkup(React.createElement(Probe));
	if (!result) throw new Error("Failed to capture useVisitTherapyState result");
	return result;
}

function renderPerioHook(props: UsePerioStudioStateProps) {
	let result: ReturnType<typeof usePerioStudioState> | null = null;
	function Probe() {
		result = usePerioStudioState(props);
		return React.createElement("span", null, "probe");
	}
	renderToStaticMarkup(React.createElement(Probe));
	if (!result) throw new Error("Failed to capture usePerioStudioState result");
	return result;
}

function renderWarrantyHook(isOpen: boolean) {
	let result: ReturnType<typeof useWarrantyItemsSelection> | null = null;
	function Probe() {
		result = useWarrantyItemsSelection({
			isOpen,
			initialCategory: "composite_restoration",
		});
		return React.createElement("span", null, "probe");
	}
	renderToStaticMarkup(React.createElement(Probe));
	if (!result) throw new Error("Failed to capture useWarrantyItemsSelection result");
	return result;
}

describe("Zero Phantom Clinical Defaults 6G (visit, store, shift, anesthesia, odontogram, perio, copilot, warranty)", () => {
	it("1. billingInvoiceSlice skips invalid or missing tooth codes instead of billing tooth 16", () => {
		const store = useVisitStore.getState();
		store.resetVisitToothState();
		store.setActiveToothNumber(null);

		store.applyServicesToToothState({
			services: [
				{ code804n: "A16.07.051", title: "Профессиональная гигиена Air-Flow", price: 5500 },
				{ code804n: "A16.07.002", title: "Пломба", toothCode: "invalid", price: 4200 },
				{ code804n: "A16.07.002", title: "Пломба", toothCode: "99", price: 4200 },
				{ code804n: "A16.07.002", title: "Пломба", toothCode: "0", price: 4200 },
			],
		});

		const afterInvalid = useVisitStore.getState();
		assert.equal(afterInvalid.visitToothStateByCode["16"], undefined, "Invalid/general services must NOT mutate tooth 16");
		assert.equal(afterInvalid.visitToothRecordsByCode["16"], undefined, "Invalid/general services must NOT create record for tooth 16");
		assert.equal(afterInvalid.activeToothNumber, null, "activeToothNumber must remain null when no valid tooth was provided");

		// Empty service list with invalid toothCode must also skip cleanly
		store.applyServicesToToothState({ toothCode: "not-a-tooth" });
		assert.equal(useVisitStore.getState().visitToothStateByCode["16"], undefined);
		assert.equal(useVisitStore.getState().activeToothNumber, null);

		// Valid tooth code 24 must still work accurately
		store.applyServicesToToothState({
			services: [{ code804n: "A16.07.002", title: "Пломба композитная", toothCode: "24", price: 4900 }],
		});
		const afterValid = useVisitStore.getState();
		assert.equal(afterValid.visitToothStateByCode["24"], "done");
		assert.equal(afterValid.visitToothRecordsByCode["24"]?.toothNumber, 24);
		assert.equal(afterValid.visitToothStateByCode["16"], undefined);
		assert.equal(afterValid.activeToothNumber, 24);
	});

	it("2. odontogramSlice ignores invalid codes instead of mutating tooth 16", () => {
		const store = useVisitStore.getState();
		store.resetVisitToothState();

		store.setToothState("", "caries");
		store.setToothState("abc", "done");
		store.setToothState("0", "done");
		store.setToothState("99", "crown");
		store.setVisitToothRecord("bad-code", { diagnosis: "K02.1", state: "treatment" });

		const afterInvalid = useVisitStore.getState();
		assert.equal(afterInvalid.visitToothStateByCode["16"], undefined, "setToothState must NOT fallback to tooth 16");
		assert.equal(afterInvalid.visitToothRecordsByCode["16"], undefined, "setVisitToothRecord must NOT fallback to tooth 16");
		assert.equal(afterInvalid.visitToothRecordsByCode["bad-code"], undefined);

		store.setToothState("24", "caries");
		store.setVisitToothRecord("24", { diagnosis: "K02.1" });
		const afterValid = useVisitStore.getState();
		assert.equal(afterValid.visitToothStateByCode["24"], "caries");
		assert.equal(afterValid.visitToothRecordsByCode["24"]?.toothNumber, 24);
		assert.equal(afterValid.visitToothRecordsByCode["16"], undefined);
	});

	it("3. applyClinicalPresetToVisitNote never invents tooth 16 when targetTooth and defaultTooth are absent", () => {
		const preset: ClinicalSoapPreset = {
			id: "test_caries_no_default",
			title: "Лечение кариеса дентина",
			shortTitle: "Кариес",
			category: "therapy",
			icd10: "K02.1",
			icd10Label: "Кариес дентина",
			toothState: "done",
			complaint: "Боль от холодного",
			anamnesis: "Беспокоит 1 неделю",
			statusLocalis: "Кариозная полость в пределах дентина",
			treatmentDescription: "Препарирование и пломбирование композитом",
			recommendations: "Щадящая диета 2 часа",
		};

		const withoutTooth = applyClinicalPresetToVisitNote({}, preset, {});
		assert.equal(String(withoutTooth.diagnosis).includes("16"), false, "Must NOT inject phantom tooth 16 into diagnosis");
		assert.equal(String(withoutTooth.objectiveStatus).includes("Зуб 16"), false, "Must NOT inject phantom tooth 16 into objectiveStatus");

		const explicitNull = applyClinicalPresetToVisitNote({}, { ...preset, defaultTooth: 24 }, { targetTooth: null });
		assert.equal(String(explicitNull.diagnosis).includes("24"), false, "Explicit targetTooth: null must override preset.defaultTooth");
		assert.equal(String(explicitNull.diagnosis).includes("16"), false);

		const explicit24 = applyClinicalPresetToVisitNote({}, preset, { targetTooth: 24 });
		assert.ok(String(explicit24.diagnosis).includes("Зуб 24"), "Explicit tooth 24 must be included");
		assert.ok(String(explicit24.objectiveStatus).includes("Зуб 24:"));
	});

	it("4. actionConfirmDiff never invents phantom tooth 36 or 46 when args omit tooth", () => {
		const odontoDiff = getClinicalDiff("update_odontogram", { status: "Кариес" }, "Одонтограмма");
		assert.ok(odontoDiff !== null);
		assert.equal(odontoDiff.target.includes("36"), false, "Odontogram diff must NOT fallback to tooth 36");
		assert.equal(odontoDiff.target, "Зубная формула");

		const estimateDiff = getClinicalDiff("calculate_treatment_estimate", { diagnosis: "Кариес" }, "План");
		assert.ok(estimateDiff !== null);
		assert.equal(estimateDiff.target.includes("46"), false, "Estimate diff must NOT fallback to tooth 46");
		assert.equal(estimateDiff.target, "План лечения");

		const explicitOdonto = getClinicalDiff("update_odontogram", { tooth: "24", status: "Пломба" }, "Одонтограмма");
		assert.equal(explicitOdonto?.target, "Зуб 24");
	});

	it("5. generateOrthopedicReadyMessage omits tooth instead of inventing tooth 16", () => {
		const smsWithoutTooth = generateOrthopedicReadyMessage({
			patientName: "Иванов Сергей",
			material: "Цирконий",
			doctorName: "Петров А.В.",
			clinicName: "DENTE",
			channel: "sms",
		});
		assert.equal(smsWithoutTooth.includes("16"), false, "SMS must NOT invent phantom tooth 16");
		assert.ok(smsWithoutTooth.includes("(Цирконий)"));

		const waWithoutTooth = generateOrthopedicReadyMessage({
			patientName: "Иванов Сергей",
			material: "Цирконий",
			doctorName: "Петров А.В.",
			clinicName: "DENTE",
			channel: "whatsapp",
		});
		assert.equal(waWithoutTooth.includes("16"), false, "WhatsApp message must NOT invent phantom tooth 16");

		const smsWith24 = generateOrthopedicReadyMessage({
			patientName: "Иванов Сергей",
			toothFdi: 24,
			material: "Цирконий",
			doctorName: "Петров А.В.",
			clinicName: "DENTE",
			channel: "sms",
		});
		assert.ok(smsWith24.includes("зуб 24"));
	});

	it("6. ShiftActionsToolbar never injects phantom 15000 / 22500 / 5000 cash drawer amounts", () => {
		const htmlWithoutCash = normalizeHtml(
			renderToStaticMarkup(
				React.createElement(ShiftActionsToolbar, {
					isShiftOpen: true,
					onToggleShift: () => {},
					isCashInSheetOpen: false,
					setIsCashInSheetOpen: () => {},
					isCashOutSheetOpen: true,
					setIsCashOutSheetOpen: () => {},
					cashInAmount: 0,
					setCashInAmount: () => {},
					cashInReason: "",
					setCashInReason: () => {},
					isSubmittingCashIn: false,
					cashOutMode: "keep_float",
					setCashOutMode: () => {},
					isSubmittingCashOut: false,
					handleConfirmCashIn: () => {},
					handleConfirmCashOutAndZReport: () => {},
					consumables: [],
					userRole: "administrator",
				}),
			),
		);
		assert.equal(htmlWithoutCash.includes("15 000"), false, "Must NOT display phantom 15 000 ₽");
		assert.equal(htmlWithoutCash.includes("22 500"), false, "Must NOT display phantom 22 500 ₽");
		assert.equal(htmlWithoutCash.includes("5 000"), false, "Must NOT display phantom 5 000 ₽");
		assert.ok(htmlWithoutCash.includes("—"), "Must display honest dash when drawer balance is not loaded");

		const htmlWithRealCash = normalizeHtml(
			renderToStaticMarkup(
				React.createElement(ShiftActionsToolbar, {
					isShiftOpen: true,
					onToggleShift: () => {},
					isCashInSheetOpen: false,
					setIsCashInSheetOpen: () => {},
					isCashOutSheetOpen: true,
					setIsCashOutSheetOpen: () => {},
					cashInAmount: 0,
					setCashInAmount: () => {},
					cashInReason: "",
					setCashInReason: () => {},
					isSubmittingCashIn: false,
					cashOutMode: "keep_float",
					setCashOutMode: () => {},
					isSubmittingCashOut: false,
					handleConfirmCashIn: () => {},
					handleConfirmCashOutAndZReport: () => {},
					cashInDrawerRub: 8400,
					cardSumRub: 12100,
					sbpSumRub: 3200,
					consumables: [],
					userRole: "administrator",
				}),
			),
		);
		assert.ok(htmlWithRealCash.includes("8 400,00 ₽"));
		assert.ok(htmlWithRealCash.includes("12 100,00 ₽"));
		assert.ok(htmlWithRealCash.includes("3 200,00 ₽"));
		assert.equal(htmlWithRealCash.includes("8400"), false, "Amount must be formatted with thousands separator");
		assert.equal(htmlWithRealCash.includes("0,00 ₽") && !htmlWithRealCash.includes("8 400,00 ₽") && !htmlWithRealCash.includes("12 100,00 ₽") && !htmlWithRealCash.includes("3 200,00 ₽"), false);
	});

	it("7. Warranty selection and stage mapping never invent phantom A2 VITA shade", () => {
		const hookState = renderWarrantyHook(false);
		assert.equal(hookState.currentShade, "", "Initial warranty shade must be empty string, not phantom A2");

		const mapped = mapCompletedStagesToWarrantyItems([
			{ serviceTitle: "Композитная реставрация", toothNumber: "24" },
		]);
		assert.equal(mapped.length, 1);
		assert.equal(mapped[0]?.vitaShade, undefined, "Mapped stage without shade must NOT invent A2");
	});

	// [TEST REMOVAL] AnesthesiaStudioModal deleted via 2FP in ROT-061 W1

	it("9. VisitTherapyProtocolWidget & useVisitTherapyState hold null tooth, keep Primary CTA unlocked, and work with explicit tooth 24", () => {
		const emptyState = renderTherapyHook({});
		assert.equal(emptyState.effectiveTooth, null, "effectiveTooth must be null when activeTooth is omitted");
		assert.equal(emptyState.isToothSelected, false);
		assert.equal(emptyState.soapResult, null);
		assert.equal(emptyState.therapyServices.length, 0);

		const htmlEmpty = normalizeHtml(
			renderToStaticMarkup(React.createElement(VisitTherapyProtocolWidget, {})),
		);
		assert.equal(htmlEmpty.includes("Зуб 16"), false, "Widget must NOT render phantom Зуб 16");
		assert.equal(htmlEmpty.includes("#16"), false, "Widget must NOT render phantom #16");
		assert.ok(htmlEmpty.includes("зуб не выбран"));
		// Primary CTA must NEVER be disabled (Mandate 8e)
		const applyTags = findButtonTags(htmlEmpty).filter((tag) =>
			tag.includes('data-testid="therapy-btn-apply-diary"'),
		);
		assert.equal(applyTags.length, 1, "Expected therapy-btn-apply-diary button");
		assert.equal(
			hasDisabledAttrOnTag(applyTags[0] ?? ""),
			false,
			"Primary CTA must never be disabled",
		);

		const tooth24State = renderTherapyHook({ activeTooth: 24 });
		assert.equal(tooth24State.effectiveTooth, 24);
		assert.equal(tooth24State.isToothSelected, true);
		assert.ok(tooth24State.soapResult !== null);
		assert.ok(tooth24State.therapyServices.length > 0);

		const html24 = normalizeHtml(
			renderToStaticMarkup(React.createElement(VisitTherapyProtocolWidget, { activeTooth: 24 })),
		);
		assert.ok(html24.includes("Зуб 24"));
	});

	it("10. EmkPerioSection, CopilotVisitCardConfirm, ToothRadialFooterActions and usePerioStudioState have zero phantom 16/36/46", () => {
		const perioHtml = normalizeHtml(
			renderToStaticMarkup(
				React.createElement(EmkPerioSection, {
					visitNoteForm: {},
					activeTooth: 24,
				}),
			),
		);
		assert.ok(perioHtml.includes("#24"), "EmkPerioSection must include explicit tooth #24");

		const copilotNoTooth = normalizeHtml(
			renderToStaticMarkup(
				React.createElement(CopilotVisitCardConfirm, {
					data: { patientName: "Петров И.И." },
				}),
			),
		);
		assert.equal(copilotNoTooth.includes("Зуб 36"), false, "CopilotVisitCardConfirm must NOT invent Зуб 36");
		assert.equal(copilotNoTooth.includes("MOD 36"), false, "CopilotVisitCardConfirm must NOT invent MOD 36 text");

		const copilot24 = normalizeHtml(
			renderToStaticMarkup(
				React.createElement(CopilotVisitCardConfirm, {
					data: { patientName: "Петров И.И.", tooth: "24", diagnosis: "K02.1" },
				}),
			),
		);
		assert.ok(copilot24.includes("Зуб 24"));

		const radialNoTooth = normalizeHtml(
			renderToStaticMarkup(
				React.createElement(ToothRadialFooterActions, {
					currentState: "Implant",
					onClose: () => {},
				}),
			),
		);
		assert.equal(radialNoTooth.includes("зуб 16"), false, "Radial footer must NOT inject phantom зуб 16");
		assert.equal(radialNoTooth.includes("#46"), false, "Radial footer must NOT inject phantom #46");
		assert.equal(radialNoTooth.includes("Katana STML"), false, "Radial footer must NOT render trade brand Katana STML");

		const perioHookNoTooth = renderPerioHook({ patientId: "pat-perio-zero-phantom" });
		assert.equal(perioHookNoTooth.selectedToothNum, null, "usePerioStudioState must NOT default to tooth 16");

		const perioHook24 = renderPerioHook({
			patientId: "pat-perio-zero-phantom",
			initialSelectedTooth: 24,
		});
		assert.equal(perioHook24.selectedToothNum, 24);
	});

	it("11. billingInvoiceSlice, collectWorkflowEstimateItems, visitCompletionServicesAssembler, and syncBillingItemsToVisitStore never invent phantom A16.07.001 / A16.07.002 codes", () => {
		const store = useVisitStore.getState();
		store.resetVisitToothState();
		store.setCompletedServices([]);

		// billingInvoiceSlice must NOT invent A16.07.001 (tooth extraction!) when service has no code
		store.applyServicesToToothState({
			services: [{ title: "Без кода услуга", toothCode: "24", price: 1500 }],
		});
		const tooth24Services = useVisitStore.getState().visitToothRecordsByCode["24"]?.services ?? [];
		assert.equal(tooth24Services.length, 1);
		assert.equal(tooth24Services[0]?.code, "", "Missing code must stay empty string, never A16.07.001");

		// collectWorkflowEstimateItems must omit code instead of fabricating A16.07.002
		const collected = collectWorkflowEstimateItems({
			patientId: "pat-code-check",
			diary: {},
			completedPlanItems: [{ id: "plan-1", title: "Услуга без кода", price: 2000, quantity: 1 }],
		});
		assert.equal(collected.length, 1);
		assert.equal(collected[0]?.code, undefined, "Missing plan item code must remain undefined, never A16.07.002");

		// syncBillingItemsToVisitStore must keep empty code empty
		syncBillingItemsToVisitStore([
			{
				id: "bill-1",
				code804n: "",
				title: "Услуга без кода",
				toothCode: "25",
				quantity: 1,
				unitPriceRub: 1800,
			},
		]);
		assert.equal(useVisitStore.getState().completedServices[0]?.code804n, "");

		// assembleVisitStoreCompletedServices must NOT leak serviceId or invent A16.07.002, and must keep two codeless tooth services distinct
		useVisitStore.setState({
			completedServices: [
				{ serviceId: "uuid-only-1", name: "Осмотр без кода", priceRub: 1000, quantity: 1, toothNumber: 24 },
			],
			visitToothRecordsByCode: {
				"24": {
					toothNumber: 24,
					state: "done",
					services: [
						{ code: "", title: "Первая манипуляция без кода", price: 500 },
						{ code: "", title: "Вторая манипуляция без кода", price: 700 },
					],
				},
			},
		});
		const assembled = assembleVisitStoreCompletedServices();
		assert.equal(assembled.length, 3, "Codeless tooth services must not collide as duplicates");
		assert.equal(assembled[0]?.code, undefined, "Missing code804n must stay undefined, not uuid-only-1 or A16.07.002");
		assert.equal(assembled[1]?.code, undefined);
		assert.equal(assembled[2]?.code, undefined);

		// VisitServiceBillingWidget & VisitBillingModals render cleanly with codeless store items
		useVisitStore.setState({
			completedServices: [
				{ serviceId: "codeless-w-1", code804n: "", name: "Консультация", priceRub: 900, quantity: 1 },
			],
		});
		const widgetHtml = renderToStaticMarkup(
			React.createElement(VisitServiceBillingWidget, { doctorName: "Врач" }),
		);
		assert.equal(widgetHtml.includes("A16.07.002"), false, "Widget must NOT display phantom A16.07.002");
		assert.equal(widgetHtml.includes("A16.07.001"), false, "Widget must NOT display phantom A16.07.001");

		const modalsHtml = renderToStaticMarkup(
			React.createElement(VisitBillingModals, {
				isPaymentModalOpen: false,
				onClosePaymentModal: () => {},
				patientId: "pat-1",
				patientName: "Пациент",
				patientPhone: "",
				totals: { rawTotalRub: 900, discountRub: 0, totalDueRub: 900, effectiveDiscountPercent: 0, isWarranty100: false, itemsCount: 1 },
				patientDepositRub: 0,
				patientFamilyBalanceRub: 0,
				doctorName: "Врач",
				clinicLegalName: "",
				globalDiscountPercent: 0,
				globalDiscountReason: "",
				effectiveDmsCoverage: 0,
				services: [{ id: "m-1", code804n: "", title: "Консультация", quantity: 1, unitPriceRub: 900 }],
				selectedBomService: null,
				onCloseBomModal: () => {},
				isDmsModalOpen: false,
				onCloseDmsModal: () => {},
				onSaveDmsLetter: () => {},
			}),
		);
		assert.equal(modalsHtml.includes("A16.07.002"), false);

		// useVisitServiceItemActions.handleAddService must leave code804n empty instead of fabricating A16.07.002
		let capturedActions: ReturnType<typeof useVisitServiceItemActions> | null = null;
		let addedItems: Array<{ code804n: string }> = [];
		function ActionsProbe() {
			capturedActions = useVisitServiceItemActions({
				services: [],
				updateServices: (next) => {
					addedItems = next;
				},
				setServices: () => {},
			});
			return React.createElement("span", null, "probe");
		}
		renderToStaticMarkup(React.createElement(ActionsProbe));
		if (!capturedActions) throw new Error("Failed to capture useVisitServiceItemActions");
		(capturedActions as ReturnType<typeof useVisitServiceItemActions>).handleAddService();
		assert.equal(addedItems.length, 1);
		assert.equal(addedItems[0]?.code804n, "", "Manual add service must not invent phantom A16.07.002");
	});

	it("12. voice intent mapper, copilot proposal draft, refund utils, and pediatric protocol leave missing codes empty", () => {
		const voiceIntent: DentalVoiceIntent = {
			id: "vi-1",
			timestamp: "2026-12-29T10:00:00.000Z",
			rawTranscript: "консультация",
			type: "invoice_items",
			confidence: 0.9,
			confidenceLevel: "high",
			teethUpdates: [],
			detectedTeeth: [],
			anesthesia: null,
			procedures804n: [{ code804n: "", name: "Процедура без кода", quantity: 1, priceRub: 1500 }],
			soapNotes: { subjective: "", objective: "", assessment: "", plan: "", recommendations: "" },
			summary: "Процедура без кода",
		};
		const mappedHud = mapVoiceIntentToHUDProposals(voiceIntent, {
			complaint: "",
			anamnesis: "",
			objectiveStatus: "",
			diagnosis: "",
			treatmentPlan: "",
		});
		assert.equal(mappedHud.servicesProposal?.length, 1);
		assert.equal(mappedHud.servicesProposal?.[0]?.serviceCode, "");
		assert.equal(mappedHud.servicesProposal?.[0]?.code804n, undefined);
		assert.equal(mappedHud.servicesProposal?.[0]?.regulatoryCode, undefined);

		useCopilotStore.getState().clearUnconfirmedDraft();
		applyChairsideServicesProposal({
			servicesProposal: [{ id: "sp-1", serviceCode: "", title: "Авторская услуга", quantity: 1, priceKopecks: 150000, priceRub: 1500 }],
			servicesTotalKopecks: 150000,
			servicesTotalPrice: 1500,
		});
		assert.equal(useCopilotStore.getState().unconfirmedDraft?.billingServices?.[0]?.code, "");
		useCopilotStore.getState().clearUnconfirmedDraft();

		const refundItems = mapServicesToRefundableItems(
			[{ id: "rf-1", name: "Авторская манипуляция", priceRub: 2000, quantity: 1 }],
			"",
			0,
		);
		assert.equal(refundItems[0]?.code804n, "");
		const refundCalc = calculatePartialRefund({
			invoiceId: "inv-rf-1",
			invoiceNumber: "СЧ-1",
			patientId: "pat-rf-1",
			patientName: "Тест",
			cashierFullName: "",
			paymentMethod: "card",
			items: refundItems,
			refundRequests: [{ itemId: "rf-1", quantityToRefund: 1 }],
			reasonCategory: "patient_refusal",
			defaultDoctorCommissionPct: 0,
		});
		assert.equal(refundCalc.refundedItems[0]?.code804n, "");
		assert.equal(refundCalc.refundedItems[0]?.tag1030_subjectName, "Авторская манипуляция");

		const calc = calculateClinicalProtocol({
			currentTooth: 54,
			activePreset: { ...PEDIATRIC_PROTOCOL_PRESETS[0], serviceCode: "" },
			activePresetId: "adaptation_visit",
			selectedSurfaces: [],
			selectedMaterial: "Щёточка",
			anesthesiaText: "",
			sedation: { enabled: false, gasRatioN2O: 30, gasRatioO2: 70, spO2Percent: 99, pulseBpm: 90, durationMinutes: 20, postOxygenationMinutes: 5 },
			representative: { role: "Мать", fullName: "", phone: "" },
			representativeText: "",
			somaticStatus: { physicalDevelopmentRu: "Норма", allergiesRu: "Нет", chronicDiseasesRu: "Нет" },
			somaticText: "",
			activeFrankl: FRANKL_EXPRESS_ITEMS[2],
			orthoFrenulumNormal: true,
			orthoNasalBreathing: true,
			orthoNoHarmfulHabits: true,
		});
		assert.equal(calc.services[0]?.code, "");
		assert.equal(calc.fullClinicalNoteText.includes("A16.07.002.001"), false);
		assert.equal(calc.fullClinicalNoteText.includes("Услуги и манипуляции:  "), false);
	});
});
