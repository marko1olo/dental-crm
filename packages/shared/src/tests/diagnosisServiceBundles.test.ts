import assert from "node:assert/strict";
import test, { describe } from "node:test";
import {
	CANONICAL_DIAGNOSIS_BUNDLES,
	CARIES_DIAGNOSIS_BUNDLE,
	PULPITIS_DIAGNOSIS_BUNDLE,
	PERIODONTITIS_DIAGNOSIS_BUNDLE,
	EXTRACTION_DIAGNOSIS_BUNDLE,
	HYGIENE_DIAGNOSIS_BUNDLE,
	CROWN_DIAGNOSIS_BUNDLE,
	TOOTH_804N_PRESETS,
	type ToothClinicalServicePayload,
	getDiagnosisBundleByToothState,
	getDiagnosisBundleByIcd10,
	resolveServicePriceAgainstCatalog,
	createCustomizedBundle,
	exportCustomizedBundleToCashier54Fz,
} from "../clinical/diagnosisServiceBundles.js";
import { ORDER_804N_CODE_RE } from "../pricelist/order804n/order804nCodeValidation.js";

describe("Canonical Diagnosis Service Bundles & 54-FZ 1-Click Checkout Engine", () => {
	test("All 6 canonical clinical diagnosis bundles exist and have valid 804n nomenclature", () => {
		assert.equal(CANONICAL_DIAGNOSIS_BUNDLES.length, 6, "Must define exactly 6 primary clinical packages");

		const ids = CANONICAL_DIAGNOSIS_BUNDLES.map((b) => b.id);
		assert.deepEqual(
			ids,
			["caries", "endo_1", "periodontitis", "surgery_extraction", "hygiene", "crown"],
			"Bundles must match standard diagnosis IDs",
		);

		for (const bundle of CANONICAL_DIAGNOSIS_BUNDLES) {
			assert.ok(bundle.diagnosisIcd10, `Bundle ${bundle.id} must have ICD-10 code`);
			assert.ok(bundle.title, `Bundle ${bundle.id} must have title`);
			assert.ok(bundle.services.length > 0, `Bundle ${bundle.id} must contain services`);

			// Verify money invariants: exact integer kopecks
			let sumKopecks = 0;
			for (const svc of bundle.services) {
				assert.ok(
					ORDER_804N_CODE_RE.test(svc.code804n),
					`Service ${svc.id} must have valid 804n code, got: ${svc.code804n}`,
				);
				assert.ok(Number.isInteger(svc.defaultPriceKopecks), `Price kopecks must be integer for ${svc.id}`);
				assert.equal(
					svc.defaultPriceKopecks,
					Math.round(svc.defaultPriceRub * 100),
					`Kopecks must strictly match RUB * 100 for ${svc.id}`,
				);
				sumKopecks += svc.defaultPriceKopecks;
			}

			assert.equal(
				bundle.defaultTotalPriceKopecks,
				sumKopecks,
				`Bundle total kopecks must equal sum of services for ${bundle.id}`,
			);
			assert.equal(
				bundle.defaultTotalPriceKopecks,
				Math.round(bundle.defaultTotalPriceRub * 100),
				`Bundle kopecks must strictly equal defaultTotalPriceRub * 100 for ${bundle.id}`,
			);
		}
	});

	test("Caries bundle strictly contains required 804n services matching prompt specification", () => {
		const codes = CARIES_DIAGNOSIS_BUNDLE.services.map((s) => s.code804n);
		assert.deepEqual(
			codes,
			[
				"B01.003.004.005", // Инфильтрационная анестезия
				"A16.07.002", // Наложение коффердама
				"A16.07.002.010", // Препарирование и восстановление пломбой из фотополимера
				"A16.07.025.001", // Избирательное полирование зуба (шлифовка и полировка пломбы)
			],
			"Caries package must match verified unique 804n codes",
		);

		assert.equal(CARIES_DIAGNOSIS_BUNDLE.toothState, "Caries");
		assert.equal(CARIES_DIAGNOSIS_BUNDLE.diagnosisIcd10, "K02.1");
		assert.equal(CARIES_DIAGNOSIS_BUNDLE.defaultTotalPriceRub, 7500);
		assert.equal(CARIES_DIAGNOSIS_BUNDLE.defaultTotalPriceKopecks, 750000);
	});

	test("Tooth state and ICD-10 lookup functions correctly resolve bundles", () => {
		assert.equal(getDiagnosisBundleByToothState("Caries"), CARIES_DIAGNOSIS_BUNDLE);
		assert.equal(getDiagnosisBundleByToothState("Pulpitis"), PULPITIS_DIAGNOSIS_BUNDLE);
		assert.equal(getDiagnosisBundleByToothState("Periodontitis"), PERIODONTITIS_DIAGNOSIS_BUNDLE);
		assert.equal(getDiagnosisBundleByToothState("Missing"), EXTRACTION_DIAGNOSIS_BUNDLE);
		assert.equal(getDiagnosisBundleByToothState("ExtractionIndicated"), EXTRACTION_DIAGNOSIS_BUNDLE);
		assert.equal(getDiagnosisBundleByToothState("Crown"), CROWN_DIAGNOSIS_BUNDLE);
		assert.equal(getDiagnosisBundleByToothState("UnknownState"), null);

		assert.equal(getDiagnosisBundleByIcd10("K02.1"), CARIES_DIAGNOSIS_BUNDLE);
		assert.equal(getDiagnosisBundleByIcd10("K02.0"), CARIES_DIAGNOSIS_BUNDLE);
		assert.equal(getDiagnosisBundleByIcd10("K04.0"), PULPITIS_DIAGNOSIS_BUNDLE);
		assert.equal(getDiagnosisBundleByIcd10("K04.7"), PERIODONTITIS_DIAGNOSIS_BUNDLE);
		assert.equal(getDiagnosisBundleByIcd10("K08.1"), EXTRACTION_DIAGNOSIS_BUNDLE);
		assert.equal(getDiagnosisBundleByIcd10("K05.3"), HYGIENE_DIAGNOSIS_BUNDLE);
	});

	test("resolveServicePriceAgainstCatalog resolves against live clinic price list with exact 804n code preference", () => {
		const service = CARIES_DIAGNOSIS_BUNDLE.services[2]; // A16.07.002.010 Пломба световая
		assert.ok(service);
		assert.equal(service.code804n, "A16.07.002.010");

		const mockCatalog = [
			{
				id: "cat_fill_light",
				code: "A16.07.002.010",
				title: "Пломба светового отверждения (нанокомпозит)",
				basePriceRub: 4500,
				active: true,
			},
			{
				id: "cat_other",
				code: "A16.07.002",
				title: "Препарирование полости",
				basePriceRub: 1200,
				active: true,
			},
		];

		const resolved = resolveServicePriceAgainstCatalog(service, mockCatalog);
		assert.equal(resolved.fromCatalog, true);
		assert.equal(resolved.priceId, "cat_fill_light");
		assert.equal(resolved.priceRub, 4500);
		assert.equal(resolved.priceKopecks, 450000);
		assert.equal(resolved.title, "Пломба светового отверждения (нанокомпозит)");

		// Day-1 production fallback when catalog item is inactive or missing (no fake prices)
		const resolvedDay1 = resolveServicePriceAgainstCatalog(service, []);
		assert.equal(resolvedDay1.fromCatalog, false);
		assert.equal(resolvedDay1.isDraft, true);
		assert.equal(resolvedDay1.requiresManualPricing, true);
		assert.equal(resolvedDay1.priceId, null);
		assert.equal(resolvedDay1.priceRub, 0);
		assert.equal(resolvedDay1.priceKopecks, 0);

		// Matching catalog row with 0 / null / invalid price must NOT leak defaultPriceRub in prod
		const unpricedCatalog = [
			{ id: "cat_zero", order804nCode: "A16.07.002.010", title: "Пломба без цены", basePriceRub: 0, priceKopecks: 0n, active: true },
		];
		const resolvedZero = resolveServicePriceAgainstCatalog(service, unpricedCatalog);
		assert.equal(resolvedZero.fromCatalog, false);
		assert.equal(resolvedZero.isDraft, true);
		assert.equal(resolvedZero.requiresManualPricing, true);
		assert.equal(resolvedZero.priceId, "cat_zero");
		assert.equal(resolvedZero.priceRub, 0);
		assert.equal(resolvedZero.priceKopecks, 0);

		// order804nCode + string comma priceRub / bigint priceKopecks resolve cleanly
		const byOrderCode = resolveServicePriceAgainstCatalog(service, [
			{ id: "cat_order", code: "CLINIC-1", order804nCode: "a16.07.002.010", title: "Реставрация", basePriceRub: "4250,50", active: true },
		]);
		assert.equal(byOrderCode.fromCatalog, true);
		assert.equal(byOrderCode.requiresManualPricing, false);
		assert.equal(byOrderCode.priceId, "cat_order");
		assert.equal(byOrderCode.priceKopecks, 425050);
		assert.equal(byOrderCode.priceRub, 4250.5);

		const byBigIntKopecks = resolveServicePriceAgainstCatalog(service, [
			{ id: "cat_big", code: "A16.07.002.010", title: "Реставрация BigInt", priceKopecks: 510000n, active: true },
		]);
		assert.equal(byBigIntKopecks.fromCatalog, true);
		assert.equal(byBigIntKopecks.priceKopecks, 510000);
		assert.equal(byBigIntKopecks.priceRub, 5100);

		// Empty serviceCode must not match unrelated catalog item with empty code
		const emptyCodeSvc = { ...service, serviceCode: "", code804n: "" };
		const noFalseMatch = resolveServicePriceAgainstCatalog(emptyCodeSvc, [
			{ id: "cat_empty", code: "", title: "Несвязанная услуга", basePriceRub: 9999, active: true },
		]);
		assert.equal(noFalseMatch.fromCatalog, false);
		assert.equal(noFalseMatch.priceId, null);
		assert.equal(noFalseMatch.priceKopecks, 0);
		assert.equal(noFalseMatch.requiresManualPricing, true);

		// Explicit demo mode keeps showcase fallback prices
		const resolvedDemo = resolveServicePriceAgainstCatalog(service, [], { isDemoMode: true });
		assert.equal(resolvedDemo.fromCatalog, false);
		assert.equal(resolvedDemo.isDraft, false);
		assert.equal(resolvedDemo.requiresManualPricing, false);
		assert.equal(resolvedDemo.priceId, null);
		assert.equal(resolvedDemo.priceRub, 5000);
		assert.equal(resolvedDemo.priceKopecks, 500000);
	});

	test("createCustomizedBundle supports unchecking services with exact live kopeck calculation", () => {
		// Day-1 default (no catalog, no demo flag) returns 0 and requiresManualPricing
		const day1Custom = createCustomizedBundle(CARIES_DIAGNOSIS_BUNDLE, { toothCode: 16 });
		assert.equal(day1Custom.checkedCount, 4);
		assert.equal(day1Custom.totalKopecks, 0);
		assert.equal(day1Custom.totalRub, 0);
		assert.ok(day1Custom.items.every((it) => it.fromCatalog === false && it.isDraft === true && it.requiresManualPricing === true));

		// All checked by default in demo showcase mode
		const fullCustom = createCustomizedBundle(CARIES_DIAGNOSIS_BUNDLE, { toothCode: 16, isDemoMode: true });
		assert.equal(fullCustom.checkedCount, 4);
		assert.equal(fullCustom.totalKopecks, 750000);
		assert.equal(fullCustom.totalRub, 7500);

		// Doctor unchecks cofferdam and polishing
		const customized = createCustomizedBundle(CARIES_DIAGNOSIS_BUNDLE, {
			toothCode: "16",
			checkedServiceCodes: ["B01.003.004.005", "A16.07.002.010"], // no cofferdam, no polishing
			isDemoMode: true,
		});

		assert.equal(customized.checkedCount, 2);
		// Sum = 120000 + 500000 = 620000 kopecks (6200 RUB)
		assert.equal(customized.totalKopecks, 620000);
		assert.equal(customized.totalRub, 6200);

		const checkedCodes = customized.items.filter((i) => i.checked).map((i) => i.code804n);
		assert.deepEqual(checkedCodes, ["B01.003.004.005", "A16.07.002.010"]);
	});

	test("exportCustomizedBundleToCashier54Fz produces strict 54-FZ receipt items with integer kopecks and VAT exemption", () => {
		const customized = createCustomizedBundle(CARIES_DIAGNOSIS_BUNDLE, {
			toothCode: "16",
			checkedServiceCodes: ["B01.003.004.005", "A16.07.002.010"],
			isDemoMode: true,
		});

		const exported = exportCustomizedBundleToCashier54Fz(customized, {
			patientId: "pat_999",
			visitId: "vis_123",
			toothNumber: 16,
		});

		assert.equal(exported.source, "chairside_diagnosis_package");
		assert.equal(exported.patientId, "pat_999");
		assert.equal(exported.visitId, "vis_123");
		assert.equal(exported.toothNumber, 16);
		assert.equal(exported.toothCode, "16");
		assert.equal(exported.itemsCount, 2);
		// 120000 + 500000 = 620000
		assert.equal(exported.totalKopecks, 620000);
		assert.equal(exported.totalRub, 6200);

		for (const item of exported.receiptItems) {
			assert.equal(item.quantity, 1);
			assert.equal(item.taxRate, "none", "Dental medical services are exempt from VAT under Art. 149 NK RF");
			assert.equal(item.paymentSubject, 4, "Payment subject 4 = medical service under FFD 1.2");
			assert.equal(item.paymentMethod, 4, "Payment method 4 = full settlement");
			assert.ok(Number.isInteger(item.priceKopecks));
			assert.ok(Number.isInteger(item.sumKopecks));
			assert.equal(item.toothNumber, 16);
			assert.ok(ORDER_804N_CODE_RE.test(item.serviceCode ?? ""), `Invalid serviceCode: ${item.serviceCode}`);
			assert.ok(item.name.includes("(зуб 16)"));
		}
	});

	test("TOOTH_804N_PRESETS strictly provides required 1-click chairside 804n presets with exact integer prices", () => {
		// Caries
		assert.equal(TOOTH_804N_PRESETS.cariesFilling.code804n, "A16.07.002.010");
		assert.equal(TOOTH_804N_PRESETS.cariesFilling.priceRub, 4500);
		assert.equal(TOOTH_804N_PRESETS.cariesFilling.priceKopecks, 450000);

		// Endo
		assert.equal(TOOTH_804N_PRESETS.endoCanals.code804n, "A16.07.030");
		assert.equal(TOOTH_804N_PRESETS.endoCanals.priceRub, 3500);
		assert.equal(TOOTH_804N_PRESETS.endoCanals.priceKopecks, 350000);

		// Crown
		assert.equal(TOOTH_804N_PRESETS.crownZirconia.code804n, "A16.07.004");
		assert.equal(TOOTH_804N_PRESETS.crownZirconia.priceRub, 24000);
		assert.equal(TOOTH_804N_PRESETS.crownZirconia.priceKopecks, 2400000);

		// Extraction
		assert.equal(TOOTH_804N_PRESETS.extractionPermanent.code804n, "A16.07.001");
		assert.equal(TOOTH_804N_PRESETS.extractionPermanent.priceRub, 3500);
		assert.equal(TOOTH_804N_PRESETS.extractionPermanent.priceKopecks, 350000);

		// Anesthesia
		assert.equal(TOOTH_804N_PRESETS.anesthesiaInfiltration.code804n, "B01.003.004.005");
		assert.equal(TOOTH_804N_PRESETS.anesthesiaInfiltration.priceRub, 1200);
		assert.equal(TOOTH_804N_PRESETS.anesthesiaInfiltration.priceKopecks, 120000);

		// Verify building a typed ToothClinicalServicePayload attached to tooth 46
		const toothPayload: ToothClinicalServicePayload = {
			...TOOTH_804N_PRESETS.cariesFilling,
			toothNumber: 46,
			toothCode: "46",
		};

		assert.equal(toothPayload.toothNumber, 46);
		assert.equal(toothPayload.toothCode, "46");
		assert.equal(toothPayload.code804n, "A16.07.002.010");
		assert.equal(toothPayload.priceRub, 4500);
	});
});
