/**
 * Batch483 — Web 6G Regression Suite (Zero SUT mocks, behavioral assertions):
 * 1. SanPinSterilizationJournal & buildShiftAutofillRequestBody: no Day-1 12 packages / fake surgery labels.
 * 2. AlignerCaseTracker & createDefaultOrthoProtocolState: empty IPR start, explicit template button, no mass-complete, >=44px mobile.
 * 3. HygieneStudioModal & commitHygieneVisitProtocol: no phantom "Пациент приёма", checks warehouse failure before closing, skipSyncSideEffects prevents duplicates.
 * 4. DentalLabKanbanCardMenu & DentalLabKanbanCard: portal menu via DenteDropdownMenu, hides partial delivery when onPartialDelivery absent, zero slashes/brackets.
 * 5. ChairsideBomChips: collapsed calm norm row, auto-expand on showOverdraft, 0px noise when empty, no font-mono, no disabled on deduct button.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SanPinSterilizationJournal } from "../components/sanpin/SanPinSterilizationJournal";
import { buildShiftAutofillRequestBody } from "../components/sanpin/journalModules/useSanPinBatchActions";
import { AlignerCaseTracker } from "../components/orthodontics/AlignerCaseTracker";
import { createDefaultOrthoProtocolState } from "../components/orthodontics/orthodonticsCatalogData";
import { HygieneStudioModal } from "../components/hygiene/HygieneStudioModal";
import { HygieneIndicesPanel } from "../components/hygiene/HygieneIndicesPanel";
import {
	CLEANING_PROTOCOLS,
	HOME_CARE_PLANS,
	OHI_S_PRESETS,
	buildHygieneHomeCareMemoHtml,
	commitHygieneVisitProtocol,
} from "../components/hygiene/hygieneCatalogData";
import { buildDentalLabKanbanMenuItems } from "../components/lab/DentalLabKanbanCardMenu";
import { DentalLabKanbanCard } from "../components/lab/DentalLabKanbanCard";
import { createDentalLabOrder } from "../components/lab/dentalLabWorkflowEngine";
import { ChairsideBomChips } from "../components/visit/ChairsideBomChips";
import { onClinicEvent } from "../lib/clinicEventBus";
import { findButtonTags, hasDisabledAttrOnTag } from "./helpers/htmlButtonAssertions.js";

const TEST_VISIT_UUID = "11111111-1111-4111-8111-111111111483";

describe("Batch483 Web: Simulators Cleanup, Honest IPR/Hygiene, Lab Portal Menu & Calm Chairside BOM", () => {
	it("1. SanPinSterilizationJournal Day-1 has zero phantom 12-packages default and blank autofill descriptions", () => {
		const html = renderToStaticMarkup(React.createElement(SanPinSterilizationJournal));
		assert.equal(html.includes("12 наборов"), false);
		assert.equal(html.includes("12 пакетов"), false);
		assert.ok(html.includes("Создать черновик цикла (134°C)"));

		const shiftBody = buildShiftAutofillRequestBody({
			targetPeriod: "shift",
			todayStr: "2026-12-20",
			year: 2026,
			month: 12,
		});
		const serialized = JSON.stringify(shiftBody);
		assert.equal(serialized.includes("Терапевтический инструментарий"), false);
		assert.equal(serialized.includes("Хирургический инструментарий"), false);
		assert.equal(serialized.includes("щипцы"), false);
	});

	it("2. AlignerCaseTracker starts with empty IPR contacts, explicit template button, no mass-complete, and >=44px mobile controls", () => {
		const defaultState = createDefaultOrthoProtocolState();
		assert.deepEqual(defaultState.alignerTracking.iprContacts, []);

		const html = renderToStaticMarkup(
			React.createElement(AlignerCaseTracker, {
				tracking: {
					...defaultState.alignerTracking,
					iprCompleted: true,
					iprContacts: [],
				},
				onChange: () => {},
			}),
		);
		assert.ok(html.includes('data-testid="ipr-contacts-empty"'), "Empty IPR contacts must render empty state instead of 10 fake contacts");
		assert.ok(html.includes('data-testid="add-ipr-template-btn"'), "Must expose explicit button to add template contacts");
		assert.equal(html.includes("Выполнить все"), false, "Must NOT offer one-click mark-all IPR contacts completed");
		assert.equal(html.includes("0.2 мм"), false, "Must NOT auto-populate 0.2 mm contacts");
		assert.equal(html.includes("0.3 мм"), false, "Must NOT auto-populate 0.3 mm contacts");
		assert.equal(html.includes("min-h-0"), false, "Mobile touch targets must not force min-h-0");
		assert.equal(html.includes("!h-7"), false, "Inputs/selects must not lock !h-7 on mobile");
		assert.ok(html.includes("max-md:min-h-[44px]"));
	});

	it("3. HygieneStudioModal & HygieneIndicesPanel omit phantom 'Пациент приёма' and commitHygieneVisitProtocol reports warehouse failures", async () => {
		const studioHtml = renderToStaticMarkup(
			React.createElement(HygieneStudioModal, {
				isOpen: true,
				onClose: () => {},
			}),
		);
		assert.equal(studioHtml.includes("Пациент приёма"), false);

		const panelHtml = renderToStaticMarkup(
			React.createElement(HygieneIndicesPanel, {}),
		);
		assert.equal(panelHtml.includes("Пациент приёма"), false);

		const memoHtml = buildHygieneHomeCareMemoHtml({
			patientName: "",
			doctorName: "",
			carePlan: HOME_CARE_PLANS[0],
			ohiS: OHI_S_PRESETS[0]!,
		});
		assert.equal(memoHtml.includes("Пациент приёма"), false);
		assert.equal(memoHtml.includes("<strong>Пациент:</strong>"), false);

		const origFetch = globalThis.fetch;
		const origWindow = globalThis.window;
		const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, "window");
		const origLocalStorage = (globalThis as { localStorage?: unknown }).localStorage;
		const storeMap = new Map<string, string>([
			["dente_organization_id", "01940000-0000-7000-8000-000000000483"],
		]);
		const fakeStorage = {
			getItem: (k: string) => storeMap.get(k) ?? null,
			setItem: (k: string, v: string) => { storeMap.set(k, v); },
			removeItem: (k: string) => { storeMap.delete(k); },
		};
		if (typeof globalThis.window === "undefined") {
			Object.defineProperty(globalThis, "window", {
				value: Object.assign(new EventTarget(), { localStorage: fakeStorage }),
				configurable: true,
				writable: true,
			});
		}
		Object.defineProperty(globalThis, "localStorage", { value: fakeStorage, configurable: true, writable: true });

		let soapEventsCount = 0;
		let invoiceEventsCount = 0;
		const unsubSoap = onClinicEvent("soap:apply-protocol", () => { soapEventsCount += 1; });
		const unsubInv = onClinicEvent("billing:add-services-to-invoice", () => { invoiceEventsCount += 1; });

		try {
			globalThis.fetch = (async () =>
				new Response(JSON.stringify({ error: "ServerError" }), {
					status: 500,
					headers: { "content-type": "application/json" },
				})) as typeof fetch;

			const failRes = await commitHygieneVisitProtocol({
				ohiS: OHI_S_PRESETS[0]!,
				protocol: CLEANING_PROTOCOLS[0],
				carePlan: HOME_CARE_PLANS[0],
				visitId: TEST_VISIT_UUID,
			});
			assert.equal(failRes.ok, false);
			assert.equal(failRes.warehouseStatus, "failed");
			assert.equal(soapEventsCount, 1);
			assert.equal(invoiceEventsCount, 1);

			globalThis.fetch = (async () =>
				new Response(JSON.stringify({ success: true, data: { isOverdraft: false, deductedItems: [] } }), {
					status: 200,
					headers: { "content-type": "application/json" },
				})) as typeof fetch;

			const retryRes = await commitHygieneVisitProtocol({
				ohiS: OHI_S_PRESETS[0]!,
				protocol: CLEANING_PROTOCOLS[0],
				carePlan: HOME_CARE_PLANS[0],
				visitId: TEST_VISIT_UUID,
				skipSyncSideEffects: true,
			});
			assert.equal(retryRes.ok, true);
			assert.equal(retryRes.warehouseStatus, "ok");
			assert.equal(soapEventsCount, 1, "Retry must not duplicate SOAP events");
			assert.equal(invoiceEventsCount, 1, "Retry must not duplicate invoice events");
		} finally {
			unsubSoap();
			unsubInv();
			globalThis.fetch = origFetch;
			if (origLocalStorage === undefined) {
				delete (globalThis as { localStorage?: unknown }).localStorage;
			} else {
				Object.defineProperty(globalThis, "localStorage", { value: origLocalStorage, configurable: true, writable: true });
			}
			if (!hadWindow) {
				delete (globalThis as { window?: unknown }).window;
			} else {
				Object.defineProperty(globalThis, "window", { value: origWindow, configurable: true, writable: true });
			}
		}
	});

	it("4. DentalLabKanbanCardMenu hides partial delivery when handler is omitted and never falls back to warranty rework", () => {
		const multiToothOrder = createDentalLabOrder({
			patientId: "pat-483",
			doctorId: "doc-483",
			orderNumber: "ЗТЛ-483",
			patientName: "Пациент Тест",
			doctorName: "Врач Тест",
			labName: "Лаборатория Тест",
			workTypeId: "crown_emax",
			selectedTeeth: [16, 17],
			shadeCode: "A2",
			expectedLabDate: "2026-12-30",
			pricePerUnitRub: 20000,
			costPerUnitRub: 6000,
			initialStatus: "ready_in_clinic",
		});

		let reworkCalls = 0;
		let partialCalls = 0;

		const itemsWithoutPartial = buildDentalLabKanbanMenuItems({
			order: multiToothOrder,
			columnId: "ready_in_clinic",
			onCloseMenu: () => {},
			onInspectOrder: () => {},
			onPrintBlank: () => {},
			onAttachBitePhoto: () => {},
			onTechnicianComment: () => {},
			onRepeatFitting: () => {},
			onRequestWarrantyRework: () => { reworkCalls += 1; },
		});
		assert.equal(itemsWithoutPartial.some((it) => it.id === "partial-delivery"), false);
		for (const item of itemsWithoutPartial) {
			assert.equal(/[()/]/.test(item.label), false, `Menu label "${item.label}" must not contain brackets or slashes`);
		}

		const itemsWithPartial = buildDentalLabKanbanMenuItems({
			order: multiToothOrder,
			columnId: "fitting_scheduled",
			onCloseMenu: () => {},
			onInspectOrder: () => {},
			onPrintBlank: () => {},
			onAttachBitePhoto: () => {},
			onTechnicianComment: () => {},
			onRepeatFitting: () => {},
			onRequestWarrantyRework: () => { reworkCalls += 1; },
			onPartialDelivery: () => { partialCalls += 1; },
		});
		const partialItem = itemsWithPartial.find((it) => it.id === "partial-delivery");
		assert.ok(partialItem);
		partialItem.onSelect();
		assert.equal(partialCalls, 1);
		assert.equal(reworkCalls, 0, "Partial delivery must never fall back to full warranty rework");
		assert.ok(itemsWithPartial.some((it) => it.id === "repeat-fitting"));

		const cardHtml = renderToStaticMarkup(
			React.createElement(DentalLabKanbanCard, {
				order: multiToothOrder,
				columnId: "ready_in_clinic",
				isMenuOpen: false,
				onToggleMenu: () => {},
				onCloseMenu: () => {},
				onInspectOrder: () => {},
				onAdvanceStage: () => {},
				onPrintBlank: () => {},
				onAttachBitePhoto: () => {},
				onTechnicianComment: () => {},
				onRepeatFitting: () => {},
				onRequestWarrantyRework: () => {},
			}),
		);
		assert.equal(cardHtml.includes("bottom-[calc(100%+4px)]"), false);
	});

	it("5. ChairsideBomChips collapses normal materials list, auto-expands on overdraft, removes font-mono, and uses 0px when empty", () => {
		const normHtml = renderToStaticMarkup(
			React.createElement(ChairsideBomChips, {
				item: { id: "norm-483", title: "Пломба", quantity: 1, unitPriceRub: 4500 },
				materials: [{ name: "Композит A2", quantity: 1, unit: "шпр." }],
				showOverdraft: false,
				visitId: TEST_VISIT_UUID,
				deductedConsumablesCount: 3,
			}),
		);
		assert.ok(normHtml.includes("Списано по техкарте · 3 поз."));
		assert.ok(normHtml.includes('data-testid="bom-toggle-norm-483"'));
		assert.ok(normHtml.includes('aria-expanded="false"'));
		assert.equal(normHtml.includes('data-testid="bom-chip-norm-483-0"'), false);
		assert.equal(normHtml.includes("font-mono"), false);
		const deductBtn = findButtonTags(normHtml).find((tag) => tag.includes('data-testid="btn-deduct-bom-norm-483"')) ?? "";
		assert.equal(hasDisabledAttrOnTag(deductBtn), false);

		const overdraftHtml = renderToStaticMarkup(
			React.createElement(ChairsideBomChips, {
				item: { id: "ov-483", title: "Пломба", quantity: 1, unitPriceRub: 4500 },
				materials: [{ name: "Композит A2", quantity: 1, unit: "шпр.", isOverdraft: true }],
				showOverdraft: true,
				visitId: TEST_VISIT_UUID,
			}),
		);
		assert.ok(overdraftHtml.includes('data-testid="bom-chip-ov-483-0"'));
		assert.ok(overdraftHtml.includes('data-testid="overdraft-warning-ov-483"'));
		assert.equal(overdraftHtml.includes("font-mono"), false);

		const emptyHtml = renderToStaticMarkup(
			React.createElement(ChairsideBomChips, {
				item: { id: "empty-483", title: "Осмотр", quantity: 1, unitPriceRub: 1000 },
				materials: [],
				showOverdraft: false,
				deductedConsumablesCount: 0,
			}),
		);
		assert.equal(emptyHtml, "", "Empty BOM section must render 0px");
	});
});
