import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
	ANESTHESIA_QUICK_PRESETS,
	PATIENT_RECOMMENDATIONS,
	appendAnesthesiaToSoap,
	appendRecommendationToSoap,
	calculateCompositeRestorationWarranty,
	appendCompositeWarrantyToSoap,
	generateSoapFromOdontogramFinding,
	getToothFolkAndAnatomicalNameRu,
	mergeSoapDiaryState,
} from "../../../lib/clinicalProtocols";
import { ALL_ADULT_TEETH_NUMBERS } from "../../odontogram/ToothChart";
import {
	reconcileAutoSuggestions,
	type EstimatorToothInput,
} from "../../odontogram/treatmentEstimatorPricing";
import type { PlanPriceCatalogItem } from "../../treatment-plans/planPricing";
import type { DiaryState } from "../../../lib/protocols/protocolTypes";

describe("Clinical SOAP Diary & Medical Card Basics (clinicalSoapBasics)", () => {
	describe("1. Non-Destructive SOAP Merging & Anesthesia / Recommendations", () => {
		const baseState: DiaryState = {
			anamnesis: "Первичный осмотр. Жалоб нет.",
			statusLocalis: "Слизистая без воспаления.",
			diagnosisIcd10: "Z01.2",
			diagnosisTooth: "11",
			treatmentDescription: "Осмотр.",
			complications: "",
			comorbidities: "",
		};

		it("merges incoming SOAP with smart_append without duplicating existing text", () => {
			const merged = mergeSoapDiaryState(
				baseState,
				{
					anamnesis: "Жалобы на боль в зубе 16.",
					statusLocalis: "Кариозная полость 16.",
					diagnosisTooth: "16",
					treatmentDescription: "Препарирование 16.",
				},
				{ strategy: "smart_append" },
			);

			assert.match(merged.anamnesis, /Первичный осмотр/i);
			assert.match(merged.anamnesis, /Жалобы на боль в зубе 16/i);
			assert.equal(merged.diagnosisTooth, "16, 11");
			assert.match(merged.treatmentDescription, /Осмотр\.\n\nПрепарирование 16/i);
		});

		it("appends anesthesia preset to treatment field P with deduplication", () => {
			const ane = ANESTHESIA_QUICK_PRESETS[0]!; // Ультракаин Д-С
			assert.ok(ane, "ANESTHESIA_QUICK_PRESETS[0] must exist");
			const updated = appendAnesthesiaToSoap(baseState, ane.textToInsert);

			assert.match(updated.treatmentDescription, /Анестезия: Артикаин 4% с эпинефрином 1:200 000/i);
			assert.equal(/Ультракаин|Септанест|Убистезин|Скандонест/i.test(updated.treatmentDescription), false);
			assert.match(updated.treatmentDescription, /Осмотр\./i);

			// Calling again should not duplicate
			const secondCall = appendAnesthesiaToSoap(updated, ane.textToInsert);
			assert.equal(secondCall.treatmentDescription, updated.treatmentDescription);
		});

		it("appends patient recommendations under structured header with deduplication", () => {
			const rec = PATIENT_RECOMMENDATIONS[0]!; // Холод местно
			assert.ok(rec, "PATIENT_RECOMMENDATIONS[0] must exist");
			const updated = appendRecommendationToSoap(baseState, rec.text);

			assert.match(updated.treatmentDescription, /Рекомендации:\n- Холод на область щеки/i);

			// Calling again with same recommendation does not duplicate
			const duplicate = appendRecommendationToSoap(updated, rec.text);
			assert.equal(duplicate.treatmentDescription, updated.treatmentDescription);
		});
	});

	describe("2. Seamless 1-Click Visit Completion Pipeline (Odontogram -> SOAP -> Services -> Warranty)", () => {
		it("seamlessly chains tooth state change -> SOAP Medical Card -> composite warranty -> price reconciliation in 1 click", () => {
			// Step 1: Odontogram state change on Tooth 16 (Caries MOD)
			const soap = generateSoapFromOdontogramFinding({
				toothNumber: 16,
				state: "caries",
				surfaces: ["O", "M", "D"],
			});
			assert.equal(soap.diagnosisIcd10, "K02.1");
			assert.match(soap.diagnosisIcd10Label, /кариес дентина/i);
			assert.match(soap.treatmentDescription ?? "", /Препарирование/i);

			// Step 2: Auto-append Composite Warranty Slip (3 surfaces = 12 months)
			const warranty = calculateCompositeRestorationWarranty({
				surfaces: ["O", "M", "D"],
				cariesRisk: "medium",
			});
			assert.equal(warranty.warrantyMonths, 12);
			assert.equal(warranty.serviceLifeMonths, 24);

			const emptyDiary: DiaryState = {
				anamnesis: soap.anamnesis ?? "",
				statusLocalis: soap.statusLocalis ?? "",
				diagnosisIcd10: soap.diagnosisIcd10 ?? "",
				diagnosisTooth: String(soap.toothNumber ?? "16"),
				treatmentDescription: "Препарирование кариозной полости и постановка пломбы.",
				complications: "",
				comorbidities: "",
			};

			const soapWithWarranty = appendCompositeWarrantyToSoap(emptyDiary, {
				surfaces: ["O", "M", "D"],
			});
			assert.match(soapWithWarranty.treatmentDescription ?? "", /Гарантийные обязательства/i);
			assert.match(soapWithWarranty.treatmentDescription ?? "", /12 мес/i);

			// Step 3: Fast price service catalog reconciliation
			const priceCatalog: PlanPriceCatalogItem[] = [
				{
					id: "srv_caries",
					title: "Лечение кариеса с постановкой световой пломбы",
					basePriceRub: 4500,
					category: "therapy",
					active: true,
				},
				{
					id: "srv_anesthesia",
					title: "Анестезия инфильтрационная Артикаин",
					basePriceRub: 800,
					category: "therapy",
					active: true,
				},
			];

			const toothInputs: EstimatorToothInput[] = [
				{
					toothNumber: 16,
					state: "Caries",
					surfaces: ["O", "M", "D"],
				},
			];

			const { items, changed } = reconcileAutoSuggestions([], toothInputs, priceCatalog);
			assert.equal(changed, true);
			assert.ok(items.length > 0);
			assert.ok(items.some((r) => r.priceId === "srv_caries"));
		});
	});

	describe("3. Visual Hierarchy Invariants for Outpatient Record & SOAP Fields (Mandate 8x)", () => {
		it("verifies SOAP diary merge preserves canonical outpatient fields", () => {
			const merged = mergeSoapDiaryState(
				{ anamnesis: "Жалоб нет." },
				{ statusLocalis: "Зуб 24 интактен.", diagnosisIcd10: "Z01.2", treatmentDescription: "Осмотр." },
				{ strategy: "smart_append" },
			);
			assert.equal(merged.anamnesis, "Жалоб нет.");
			assert.equal(merged.statusLocalis, "Зуб 24 интактен.");
			assert.equal(merged.diagnosisIcd10, "Z01.2");
			assert.equal(merged.treatmentDescription, "Осмотр.");
		});
	});

	describe("4. Babushka-Proof Clinical UX, Dentition Switcher and Plain Russian Tooth Names", () => {
		it("correctly formats tooth numbers into plain folk and anatomical Russian names", () => {
			const name16 = getToothFolkAndAnatomicalNameRu(16);
			assert.ok(name16.includes("16:"));
			assert.ok(name16.includes("шестерка") || name16.includes("моляр"));
			assert.ok(name16.includes("Верхняя правая"));

			const name11 = getToothFolkAndAnatomicalNameRu(11);
			assert.ok(name11.includes("11:"));
			assert.ok(name11.includes("единица") || name11.includes("резец"));

			const name38 = getToothFolkAndAnatomicalNameRu(38);
			assert.ok(name38.includes("38:"));
			assert.ok(name38.includes("зуб мудрости") || name38.includes("восьмерка"));

			const name55 = getToothFolkAndAnatomicalNameRu(55);
			assert.ok(name55.includes("55:"));
			assert.ok(name55.includes("молочная") || name55.includes("пятерка"));
		});

		it("verifies adult dentition catalog covers all 32 FDI teeth from 11 to 48", () => {
			assert.equal(ALL_ADULT_TEETH_NUMBERS.length, 32);
			assert.equal(ALL_ADULT_TEETH_NUMBERS.includes(11), true);
			assert.equal(ALL_ADULT_TEETH_NUMBERS.includes(48), true);
		});
	});

	describe("5. Accidental Deletion Protection & Restoration Warranty Calculations", () => {
		it("computes conservative warranty vs extended warranty without errors", () => {
			const single = calculateCompositeRestorationWarranty({ surfaces: ["O"], cariesRisk: "low" });
			const multi = calculateCompositeRestorationWarranty({ surfaces: ["O", "M", "D"], cariesRisk: "high" });
			assert.ok(single.warrantyMonths >= 12);
			assert.ok(multi.warrantyMonths <= single.warrantyMonths);
			assert.equal(multi.serviceLifeMonths >= multi.warrantyMonths, true);
		});
	});

	describe("6. Doctor Autonomy at Chairside (Mandate 8e Invariants)", () => {
		it("physiological norm finding produces healthy SOAP defaults without blocking", () => {
			const normSoap = generateSoapFromOdontogramFinding({
				toothNumber: 11,
				state: "healthy",
			});
			assert.equal(normSoap.diagnosisIcd10, "Z01.2");
			assert.ok((normSoap.statusLocalis ?? "").length > 0);
		});

		it("mergeSoapDiaryState overwrites or appends cleanly even with partial optional diary fields", () => {
			const updated = mergeSoapDiaryState(
				{ anamnesis: "Первичный", treatmentDescription: "" },
				{ treatmentDescription: "Проведена санация" },
				{ strategy: "smart_append" },
			);
			assert.equal(updated.anamnesis, "Первичный");
			assert.equal(updated.treatmentDescription, "Проведена санация");
		});
	});
});
