import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { generateWarrantyPassportRecord } from "@dental/shared";
import { onClinicEvent } from "../../../lib/clinicEventBus";
import { useVisitStore } from "../../../store/visitStore";
import { ImplantPassportCard } from "../../implants/ImplantPassportCard";
import { MobileSheetSummary } from "../../lab/mobile/statusSheetModules/MobileSheetSummary";
import { Tooth46ProstheticBar } from "../../odontogram/gate0/Tooth46ProstheticBar";
import { RAW_CROWNS } from "../../odontogram/gate0/Tooth46CrownData";
import { DEFAULT_TOOTH46_LAYERS } from "../../odontogram/gate0/tooth46Types";
import { restorePlannedImplantsFromStored } from "../../radiology/cbctPlanningMarkupAdapter";
import {
	StandaloneClinicalBundlesHost,
	applyDiagnosisBundleToVisit,
	exportDiagnosisBundleToCashier,
} from "../StandaloneClinicalBundlesHost";
import { PROSTHO_FAST_PRESETS } from "../../../lib/protocols/prosthoProtocols";
import { DEFAULT_CLINICAL_VISITS_PART2 } from "../../patients/patientHistory/defaultClinicalVisitsPart2";
import { PROMO_CODE_PRESETS } from "../../loyalty/loyaltyCatalogData";
import { premiumPreset } from "../../../features/settings-onboarding/sections/integrations/botPresets";

describe("StandaloneClinicalBundlesHost & Quality Ratchet Regression Fixes (6G)", () => {
	beforeEach(() => {
		useVisitStore.getState().resetDraft();
	});

	it("StandaloneClinicalBundlesHost renders full 32-tooth FDI selector trigger and 0 disabled buttons", () => {
		const html = renderToStaticMarkup(
			React.createElement(StandaloneClinicalBundlesHost, { onClose: () => {} }),
		);
		assert.ok(html.includes('data-testid="clinical-bundles-workspace"'));
		assert.ok(html.includes("Все 32 зуба (11–48)"), "Doctor must be able to pick any of 32 FDI teeth");
		assert.ok(html.includes("Зуб не выбран"));
		assert.equal(/<button[^>]*\sdisabled(?==|[\s>])/i.test(html), false, "Mandate 8e: zero disabled buttons");
	});

	it("applyDiagnosisBundleToVisit persists lines & services, emits billing event, and deduplicates repeat click", () => {
		const emittedBilling: unknown[] = [];
		const unsub = onClinicEvent("billing:add-services-to-invoice", (payload) => {
			emittedBilling.push(payload);
		});
		try {
			const lines = [
				"Выполнено: [A16.07.002.011] Восстановление зуба пломбой (зуб 24) — 4 500 ₽",
			];
			const payload = {
				bundleId: "caries",
				bundleTitle: "Лечение кариеса",
				diagnosisIcd10: "K02.1",
				toothNumber: 24,
				toothCode: "24",
				patientId: "pat-bundle-1",
				source: "chairside_diagnosis_package" as const,
				services: [
					{
						id: "srv-1",
						code: "A16.07.002.011",
						code804n: "A16.07.002.011",
						title: "Восстановление зуба пломбой",
						price: 4500,
						priceRub: 4500,
						unitPriceRub: 4500,
						priceKopecks: 450000,
						quantity: 1,
						toothCode: "24",
						toothNumber: 24,
					},
				],
			};

			const first = applyDiagnosisBundleToVisit(lines, payload);
			assert.equal(first.addedLinesCount, 1);
			assert.equal(first.addedServicesCount, 1);
			assert.equal(useVisitStore.getState().completedServices.length, 1);
			assert.ok(useVisitStore.getState().visitNoteForm.treatmentPlan.includes("A16.07.002.011"));
			assert.equal(emittedBilling.length, 1);

			const second = applyDiagnosisBundleToVisit(lines, payload);
			assert.equal(second.addedLinesCount, 0);
			assert.equal(second.addedServicesCount, 0);
			assert.equal(useVisitStore.getState().completedServices.length, 1);
			assert.equal(emittedBilling.length, 1);
		} finally {
			unsub();
		}
	});

	it("exportDiagnosisBundleToCashier deduplicates already-added items and navigates to cashbox studio once", () => {
		const studioEvents: unknown[] = [];
		const cashboxEvents: unknown[] = [];
		const billingEvents: unknown[] = [];
		const unsubStudio = onClinicEvent("studio:open", (p) => studioEvents.push(p));
		const unsubCashbox = onClinicEvent("cashbox:open", (p) => cashboxEvents.push(p));
		const unsubBilling = onClinicEvent("billing:add-services-to-invoice", (p) => billingEvents.push(p));
		try {
			const exportPayload = {
				source: "chairside_diagnosis_package" as const,
				bundleId: "caries",
				diagnosisIcd10: "K02.1",
				diagnosisTitle: "Кариес дентина",
				toothCode: "24",
				toothNumber: 24,
				patientId: "pat-bundle-2",
				totalKopecks: 450000,
				totalRub: 4500,
				itemsCount: 1,
				receiptItems: [
					{
						name: "Восстановление зуба пломбой (зуб 24)",
						code804n: "A16.07.002.011",
						serviceCode: "A16.07.002.011",
						priceKopecks: 450000,
						quantity: 1,
						sumKopecks: 450000,
						taxRate: "none" as const,
						paymentSubject: 4 as const,
						paymentMethod: 4 as const,
						toothNumber: 24,
						toothCode: "24",
					},
				],
			};

			const first = exportDiagnosisBundleToCashier(exportPayload, "pat-bundle-2");
			assert.equal(first.addedServicesCount, 1);
			assert.equal(billingEvents.length, 1);
			assert.equal(studioEvents.length, 1);
			assert.equal(cashboxEvents.length, 0, "Must use single navigateToStudio door without duplicate cashbox:open");
			assert.deepEqual(studioEvents[0], {
				studio: {
					kind: "cashbox",
					mode: "checkout",
					patientId: "pat-bundle-2",
					amountKopecks: 450000,
				},
			});

			const second = exportDiagnosisBundleToCashier(exportPayload, "pat-bundle-2");
			assert.equal(second.addedServicesCount, 0, "Repeat export must not duplicate services");
			assert.equal(billingEvents.length, 1);
			assert.equal(useVisitStore.getState().completedServices.length, 1);
		} finally {
			unsubStudio();
			unsubCashbox();
			unsubBilling();
		}
	});

	it("restorePlannedImplantsFromStored skips invalid fdiCode instead of inventing tooth 36 and preserves valid 46", () => {
		const baseItem = {
			id: "imp-bad",
			diameter: 4.0,
			length: 10.0,
			startWorld: [0, 0, 0] as [number, number, number],
			endWorld: [0, 0, -10] as [number, number, number],
			boneDensity: { averageHU: 0, classification: "" },
			distanceToNerve: null,
			systemId: "osstem-ts3-4010",
		};
		const result = restorePlannedImplantsFromStored([
			{ ...baseItem, id: "zero", fdiCode: "0" },
			{ ...baseItem, id: "out-of-range", fdiCode: "99" },
			{ ...baseItem, id: "alpha", fdiCode: "abc" },
			{ ...baseItem, id: "empty", fdiCode: "" },
			{ ...baseItem, id: "valid-46", fdiCode: "46" },
		]);
		assert.equal(result.length, 1);
		assert.equal(result[0]?.id, "valid-46");
		assert.equal(result[0]?.toothFdi, 46);
	});

	it("ImplantPassportCard renders honest blanks when empty and preserves explicit D3 density", () => {
		const emptyPassport = generateWarrantyPassportRecord({ toothFdi: null, boneDensity: "" });
		assert.equal(emptyPassport.boneDensity, "");
		const emptyHtml = renderToStaticMarkup(
			React.createElement(ImplantPassportCard, { data: emptyPassport }),
		);
		assert.equal(emptyHtml.includes("D2 (Misch)"), false, "Must never fabricate D2 bone density");
		assert.equal(emptyHtml.includes("35 Н·см"), false, "Must never fabricate 35 N·cm torque");
		assert.equal(emptyHtml.includes("2028-11-30"), false, "Must never fabricate expiration date");

		const d3Passport = generateWarrantyPassportRecord({ toothFdi: 46, boneDensity: "D3", torqueNcm: 40 });
		const d3Html = renderToStaticMarkup(
			React.createElement(ImplantPassportCard, { data: d3Passport }),
		);
		assert.ok(d3Html.includes("Плотность кости"), "Must render bone density label");
		assert.ok(d3Html.includes(">D3<"), "Must preserve explicit D3 bone density");
		assert.equal(d3Html.includes("(Misch)"), false, "Passport card must omit Misch classification jargon");
		assert.ok(d3Html.includes("40 Н·см"), "Must preserve explicit torque");
	});

	it("MobileSheetSummary hides phantom technician and shows real technician verbatim", () => {
		const emptyHtml = renderToStaticMarkup(
			React.createElement(MobileSheetSummary, {
				order: {
					id: "m-1",
					orderNumber: "ЗТЛ-1",
					patientId: "p-1",
					patientName: "Тест",
					toothFdi: "21",
					constructionType: "Коронка",
					status: "in_progress",
					labName: null,
					technicianName: null,
				},
			}),
		);
		assert.ok(emptyHtml.includes("Лаборатория не указана"));
		assert.equal(emptyHtml.includes("Центральная CAD/CAM ЗТЛ"), false);
		assert.equal(emptyHtml.includes("Дежурный зубной техник"), false);

		const filledHtml = renderToStaticMarkup(
			React.createElement(MobileSheetSummary, {
				order: {
					id: "m-2",
					orderNumber: "ЗТЛ-2",
					patientId: "p-1",
					patientName: "Тест",
					toothFdi: "21",
					constructionType: "Коронка",
					status: "in_progress",
					labName: "ЗТЛ Мастер",
					technicianName: "Орлов А. И.",
				},
			}),
		);
		assert.ok(filledHtml.includes("ЗТЛ Мастер"));
		assert.ok(filledHtml.includes("Орлов А. И."));
	});

	it("Block 2 brand/copy purge preserves clinical labels without E-Max, Temp-Bond NE, Air-Flow, or безупречн*", () => {
		const crownSerialized = JSON.stringify(RAW_CROWNS);
		assert.equal(crownSerialized.includes("E-Max"), false);
		assert.ok(crownSerialized.includes("Пресс-керамика"));

		const barHtml = renderToStaticMarkup(
			React.createElement(Tooth46ProstheticBar, {
				layers: { ...DEFAULT_TOOTH46_LAYERS, zirconiaCrown: true },
			}),
		);
		assert.equal(barHtml.includes("E-Max"), false);
		assert.ok(barHtml.includes("Пресс-керамика"));

		assert.equal(JSON.stringify(DEFAULT_CLINICAL_VISITS_PART2).includes("Temp-Bond NE"), false);
		assert.equal(JSON.stringify(PROSTHO_FAST_PRESETS).includes("Temp-Bond NE"), false);
		assert.equal(JSON.stringify(PROMO_CODE_PRESETS).includes("Air-Flow"), false);
		assert.equal(JSON.stringify(premiumPreset).includes("безупречн"), false);
	});
});
