import assert from "node:assert/strict";
import test, { describe } from "node:test";
import {
	calculateEndoTreatmentPriceKopecks,
	detectOrder804nCategory,
	getAnatomicalRootCanalCount,
	getEndodonticOrder804nPair,
	getOrder804nEndoProcedureForTooth,
	getToothCanalsCount,
	isValidOrder804nCode,
	mapCanalsTo804nCode,
	ORDER_804N_ENDODONTIC_PACKAGES,
	ORDER_804N_INSTRUMENTATION,
	ORDER_804N_OBTURATIONS,
	TOOTH_CANAL_ANATOMY_MAP,
} from "../toothCanalsAndBilling804n.js";
import { ORDER_804N_CODE_REGEX } from "../pricelist/index.js";
import { classifyServiceCategory } from "../finance/payrollModules/index.js";
import * as ModularToothCanalsBilling from "../clinical/toothCanalsBilling/index.js";

describe("toothCanalsAndBilling804n — Root Canals & Minzdrav Order 804n Billing", () => {
	test("Derives accurate anatomical root canal counts for all FDI permanent and primary teeth", () => {
		// Upper Incisors & Canines (11, 12, 13, 21, 22, 23): 1 canal
		for (const tooth of [11, 12, 13, 21, 22, 23]) {
			assert.equal(getAnatomicalRootCanalCount(tooth), 1, `Зуб ${tooth} должен иметь 1 корневой канал`);
		}

		// Upper 1st Premolars (14, 24): 2 canals (Buccal + Palatal)
		for (const tooth of [14, 24]) {
			assert.equal(getAnatomicalRootCanalCount(tooth), 2, `Зуб ${tooth} (1-й премоляр) должен иметь 2 корневых канала`);
		}

		// Upper 2nd Premolars (15, 25): 1 canal
		for (const tooth of [15, 25]) {
			assert.equal(getAnatomicalRootCanalCount(tooth), 1, `Зуб ${tooth} (2-й премоляр) должен иметь 1 корневой канал`);
		}

		// Upper Molars (16, 17, 18, 26, 27, 28): 3 canals standard baseline (MB, DB, P)
		for (const tooth of [16, 17, 18, 26, 27, 28]) {
			assert.equal(getAnatomicalRootCanalCount(tooth), 3, `Зуб ${tooth} (верхний моляр) должен иметь 3 корневых канала`);
		}

		// Lower Incisors & Canines (31, 32, 33, 41, 42, 43): 1 canal
		for (const tooth of [31, 32, 33, 41, 42, 43]) {
			assert.equal(getAnatomicalRootCanalCount(tooth), 1, `Зуб ${tooth} должен иметь 1 корневой канал`);
		}

		// Lower Premolars (34, 35, 44, 45): 1 canal
		for (const tooth of [34, 35, 44, 45]) {
			assert.equal(getAnatomicalRootCanalCount(tooth), 1, `Зуб ${tooth} (нижний премоляр) должен иметь 1 корневой канал`);
		}

		// Lower Molars (36, 37, 38, 46, 47, 48): 3 canals (MB, ML, D)
		for (const tooth of [36, 37, 38, 46, 47, 48]) {
			assert.equal(getAnatomicalRootCanalCount(tooth), 3, `Зуб ${tooth} (нижний моляр) должен иметь 3 корневых канала`);
		}

		// Primary Upper Molars (54, 55, 64, 65): 3 canals
		for (const tooth of [54, 55, 64, 65]) {
			assert.equal(getAnatomicalRootCanalCount(tooth), 3, `Молочный верхний моляр ${tooth} должен иметь 3 канала`);
		}

		// Primary Lower Molars (74, 75, 84, 85): 2 canals
		for (const tooth of [74, 75, 84, 85]) {
			assert.equal(getAnatomicalRootCanalCount(tooth), 2, `Молочный нижний моляр ${tooth} должен иметь 2 канала`);
		}

		// Primary Incisors & Canines (51..53, 61..63, 71..73, 81..83): 1 canal
		for (const tooth of [51, 52, 53, 61, 62, 63, 71, 72, 73, 81, 82, 83]) {
			assert.equal(getAnatomicalRootCanalCount(tooth), 1, `Молочный передний зуб ${tooth} должен иметь 1 канал`);
		}
	});

	test("Order 804n codes use canonical per-canal codes without nonexistent .004 subcodes or collisions", () => {
		// Instrumentation: A16.07.030.001 (per canal unit)
		for (const count of [1, 2, 3, 4] as const) {
			assert.equal(ORDER_804N_INSTRUMENTATION[count].code, "A16.07.030.001");
			assert.equal(ORDER_804N_INSTRUMENTATION[count].price, 3500);
			assert.equal(ORDER_804N_OBTURATIONS[count].code, "A16.07.008.002");
			assert.equal(ORDER_804N_OBTURATIONS[count].price, 4000);
			assert.equal(ORDER_804N_ENDODONTIC_PACKAGES[count].code, "A16.07.008.002");
			assert.notEqual(ORDER_804N_INSTRUMENTATION[count].code, "A16.07.030.004");
			assert.notEqual(ORDER_804N_OBTURATIONS[count].code, "A16.07.008.004");
			assert.notEqual(ORDER_804N_OBTURATIONS[count].code, "A16.07.008.003");
		}
		assert.equal(ModularToothCanalsBilling.ORDER_804N_MEDICATION_CAOH2.code, "A16.07.030.003");
		assert.notEqual(ModularToothCanalsBilling.ORDER_804N_MEDICATION_CAOH2.code, "A16.07.091");
		assert.equal(ModularToothCanalsBilling.ORDER_804N_SURGERY_CATALOG.periostotomy.code, "A16.07.011");
		assert.notEqual(ModularToothCanalsBilling.ORDER_804N_SURGERY_CATALOG.periostotomy.code, "A16.07.017");
		assert.equal(ModularToothCanalsBilling.ORDER_804N_THERAPY_CATALOG.inlayVeneerRestoration.code, "A16.07.003");
		assert.equal(ModularToothCanalsBilling.ORDER_804N_THERAPY_CATALOG.inlayVeneerRestoration.category, "Ортопедическая стоматология");
	});

	test("getEndodonticOrder804nPair computes per-canal combined pricing for multi-canal teeth", () => {
		for (const count of [1, 2, 3, 4] as const) {
			const pair = getEndodonticOrder804nPair(count);
			assert.equal(pair.instrumentation.code, "A16.07.030.001");
			assert.equal(pair.obturation.code, "A16.07.008.002");
			assert.equal(pair.combinedPrice, (3500 + 4000) * count);
			assert.equal(pair.combinedPriceKopecks, (350_000 + 400_000) * count);
		}
	});

	test("getOrder804nEndoProcedureForTooth returns canonical code and anatomical canalCount", () => {
		const p11 = getOrder804nEndoProcedureForTooth(11);
		assert.equal(p11.canalCount, 1);
		assert.equal(p11.code, "A16.07.008.002");

		const p14 = getOrder804nEndoProcedureForTooth(14);
		assert.equal(p14.canalCount, 2);
		assert.equal(p14.code, "A16.07.008.002");

		const p16 = getOrder804nEndoProcedureForTooth(16);
		assert.equal(p16.canalCount, 3);
		assert.equal(p16.code, "A16.07.008.002");

		const p16_mb2 = getOrder804nEndoProcedureForTooth(16, 4);
		assert.equal(p16_mb2.canalCount, 4);
		assert.equal(p16_mb2.code, "A16.07.008.002");

		const p46 = getOrder804nEndoProcedureForTooth(46);
		assert.equal(p46.canalCount, 3);
		assert.equal(p46.code, "A16.07.008.002");

		const p46_4c = getOrder804nEndoProcedureForTooth(46, 4);
		assert.equal(p46_4c.canalCount, 4);
		assert.equal(p46_4c.code, "A16.07.008.002");
	});

	test("isValidOrder804nCode validates statutory codes and rejects non-standard strings", () => {
		assert.equal(ModularToothCanalsBilling.ORDER_804N_CODE_REGEX, ORDER_804N_CODE_REGEX);
		assert.equal(isValidOrder804nCode("A16.07.002"), true);
		assert.equal(isValidOrder804nCode("A16.07.002.001"), true);
		assert.equal(isValidOrder804nCode("А16.07.002.010"), true);
		assert.equal(isValidOrder804nCode("В01.065.001"), true);
		assert.equal(isValidOrder804nCode("B01.065.001"), true);
		assert.equal(isValidOrder804nCode("A06.07.003"), true);
		assert.equal(isValidOrder804nCode("A11.07.012"), true);

		assert.equal(isValidOrder804nCode("A16.07"), false);
		assert.equal(isValidOrder804nCode("A16.07.002.12"), false);
		assert.equal(isValidOrder804nCode(""), false);
		assert.equal(isValidOrder804nCode("INVALID"), false);
		assert.equal(isValidOrder804nCode("123.456"), false);
		assert.equal(isValidOrder804nCode("C16.07.002"), false);
	});

	test("detectOrder804nCategory accurately maps 28+ statutory 804n codes with neutral/misleading titles and matches payroll SSOT", () => {
		const cases: ReadonlyArray<readonly [string, string, string, string]> = [
			// [code, misleadingOrNeutralTitle, billingCategory, payrollCategory]
			["A16.07.002", "Процедура клиники №1", "therapy", "therapy"],
			["A16.07.008.002", "Удаление гуттаперчи и обтурация", "therapy", "therapy"],
			["A16.07.030", "Инструментальная обработка", "therapy", "therapy"],
			["A16.07.031", "Подготовка полости", "therapy", "therapy"],
			["A16.07.032", "Позиция композитная культевая", "orthopedics", "orthopedics"],
			["A16.07.033", "Позиция цельнолитая культевая", "orthopedics", "orthopedics"],
			["A16.07.082", "Удаление старого материала из канала", "therapy", "therapy"],
			["A16.07.091", "Снятие временной повязки", "therapy", "therapy"],
			["A16.07.093", "Позиция внутриканальная", "therapy", "therapy"],
			["A16.07.001", "Позиция №2", "surgery", "surgery"],
			["A16.07.007", "Позиция №3", "surgery", "surgery"],
			["A16.07.011", "Позиция №4", "surgery", "surgery"],
			["A16.07.012", "Позиция №5", "surgery", "surgery"],
			["A16.07.016", "Позиция №6", "surgery", "surgery"],
			["A16.07.017", "Позиция №7", "surgery", "surgery"],
			["A16.07.059", "Гемисекция зуба", "surgery", "surgery"],
			["A15.07.004", "Снятие шины с одной челюсти", "surgery", "surgery"],
			["A16.07.024", "Позиция №8", "surgery", "surgery"],
			["A16.07.041", "Позиция №9", "surgery", "surgery"],
			["A16.07.054", "Позиция №10", "surgery", "surgery"],
			["A16.07.055", "Позиция №11", "surgery", "surgery"],
			["A16.07.003", "Вкладка керамическая", "orthopedics", "orthopedics"],
			["A16.07.004", "Позиция №12", "orthopedics", "orthopedics"],
			["A16.07.004.001", "Позиция №13", "orthopedics", "orthopedics"],
			["A16.07.005", "Позиция №14", "orthopedics", "orthopedics"],
			["A16.07.006", "Работа на имплантате", "orthopedics", "orthopedics"],
			["A16.07.023", "Позиция №15", "orthopedics", "orthopedics"],
			["A16.07.035", "Позиция №16", "orthopedics", "orthopedics"],
			["A16.07.049", "Позиция №17", "orthopedics", "orthopedics"],
			["A16.07.053", "Позиция №18", "orthopedics", "orthopedics"],
			["A16.07.028", "Позиция №19", "orthodontics", "orthodontics"],
			["A16.07.046", "Позиция №20", "orthodontics", "orthodontics"],
			["A16.07.047", "Позиция №21", "orthodontics", "orthodontics"],
			["A16.07.048", "Позиция №22", "orthodontics", "orthodontics"],
			["A16.07.050", "Позиция №23", "hygiene", "hygiene"],
			["A16.07.051", "Позиция №24", "hygiene", "hygiene"],
			["A11.07.012", "Позиция №25", "hygiene", "hygiene"],
			["A16.07.020", "Удаление зубных отложений ультразвуком", "periodontics", "periodontology"],
			["А16.07.020", "Удаление наддесневых и поддесневых зубных отложений", "periodontics", "periodontology"],
			["A16.07.038", "Позиция №26", "periodontics", "periodontology"],
			["A16.07.039", "Позиция №27", "periodontics", "periodontology"],
			["A16.07.019", "Позиция №28", "periodontics", "periodontology"],
			["A11.07.010", "Позиция №29", "periodontics", "periodontology"],
			["A22.07.001", "Позиция №30", "periodontics", "periodontology"],
			["A22.07.002", "Удаление отложений в области зуба", "periodontics", "periodontology"],
			["B01.065.001", "Приём врача-стоматолога-терапевта первичный", "consultation", "other"],
			["В01.065.001", "Позиция консультативная", "consultation", "other"],
			["B01.003.004", "Позиция анестезия", "anesthesia", "other"],
			["A06.07.003", "Позиция снимок", "radiology", "other"],
		];
		for (const [code, title, expectedBilling, expectedPayroll] of cases) {
			assert.equal(
				detectOrder804nCategory(code, title),
				expectedBilling,
				`Billing category mismatch for ${code} («${title}»)`,
			);
			assert.equal(
				classifyServiceCategory(title, code),
				expectedPayroll,
				`Payroll category mismatch for ${code} («${title}»)`,
			);
		}
		assert.equal(detectOrder804nCategory("A16.07.0201", "Invalid suffix"), "other");
		assert.equal(detectOrder804nCategory("PKG.CHECKUP", "Пакет чекап"), "package");
	});

	test("TOOTH_CANAL_ANATOMY_MAP, getToothCanalsCount, and mapCanalsTo804nCode maintain 100% parity", () => {
		assert.equal(Object.keys(TOOTH_CANAL_ANATOMY_MAP).length, 52, "Must define all 32 permanent and 20 primary teeth");
		assert.equal(TOOTH_CANAL_ANATOMY_MAP[16]?.defaultCanals, 3);
		assert.equal(TOOTH_CANAL_ANATOMY_MAP[14]?.defaultCanals, 2);
		assert.equal(TOOTH_CANAL_ANATOMY_MAP[11]?.defaultCanals, 1);
		assert.equal(TOOTH_CANAL_ANATOMY_MAP[74]?.defaultCanals, 2);
		assert.equal(TOOTH_CANAL_ANATOMY_MAP[54]?.defaultCanals, 3);

		assert.equal(getToothCanalsCount(16), 3);
		assert.equal(getToothCanalsCount("14"), 2);
		assert.equal(getToothCanalsCount(36, 4), 4);

		assert.equal(mapCanalsTo804nCode(1, "instrumentation"), "A16.07.030.001");
		assert.equal(mapCanalsTo804nCode(2, "obturation"), "A16.07.008.002");
		assert.equal(mapCanalsTo804nCode(3, "package"), "A16.07.008.002");
		assert.equal(mapCanalsTo804nCode(4, "instrumentation"), "A16.07.030.001");
	});

	test("calculateEndoTreatmentPriceKopecks keeps anesthesia/cofferdam 1x per tooth and scales per-canal items", () => {
		// 1-canal upper central incisor (11): infiltration (800) + cofferdam (800) + inst (3500) + obt (4000) = 9100 RUB (910_000 kopecks)
		const res11 = calculateEndoTreatmentPriceKopecks({ fdiNumber: 11 });
		assert.equal(res11.canalCount, 1);
		assert.equal(res11.anesthesiaPriceKopecks, 80_000);
		assert.equal(res11.cofferdamPriceKopecks, 80_000);
		assert.equal(res11.instrumentationPriceKopecks, 350_000);
		assert.equal(res11.obturationPriceKopecks, 400_000);
		assert.equal(res11.totalPriceKopecks, 910_000);
		assert.equal(res11.totalRub, 9100);

		// 3-canal lower molar (36) with retreatment & Ca(OH)2 & multi-surface restoration:
		// conduction (950, 1x) + cofferdam (800, 1x) + unsealing 3x2500 (7500) + inst 3x3500 (10500) + Ca(OH)2 (2000) + obt 3x4000 (12000) + filling II class (5500) = 39250 RUB (3_925_000 kopecks)
		const res36 = calculateEndoTreatmentPriceKopecks({
			fdiNumber: 36,
			isRetreatment: true,
			includeMedicationCaOH2: true,
			includeRestoration: true,
			isMultiSurfaceRestoration: true,
		});
		assert.equal(res36.canalCount, 3);
		assert.equal(res36.anesthesiaPriceKopecks, 95_000);
		assert.equal(res36.cofferdamPriceKopecks, 80_000);
		assert.equal(res36.unsealingPriceKopecks, 750_000);
		assert.equal(res36.instrumentationPriceKopecks, 1_050_000);
		assert.equal(res36.medicationPriceKopecks, 200_000);
		assert.equal(res36.obturationPriceKopecks, 1_200_000);
		assert.equal(res36.restorationPriceKopecks, 550_000);
		assert.equal(res36.totalPriceKopecks, 3_925_000);
		assert.equal(res36.totalRub, 39250);
		const anesthLine = res36.lineItems.find((l) => l.code === "B01.003.004.002");
		const damLine = res36.lineItems.find((l) => l.code === "CLINIC.COFFERDAM");
		const caLine = res36.lineItems.find((l) => l.code === "A16.07.030.003");
		assert.equal(anesthLine?.quantity, 1, "Anesthesia must stay 1x per tooth");
		assert.equal(damLine?.quantity, 1, "Cofferdam must stay 1x per tooth");
		assert.ok(caLine, "Ca(OH)2 medication must use A16.07.030.003");

		// 4-canal upper molar (16): per-canal items = 4x, per-tooth anesthesia/cofferdam = 1x
		const res16_4 = calculateEndoTreatmentPriceKopecks({ fdiNumber: 16, canalCount: 4 });
		assert.equal(res16_4.anesthesiaPriceKopecks, 80_000);
		assert.equal(res16_4.cofferdamPriceKopecks, 80_000);
		assert.equal(res16_4.instrumentationPriceKopecks, 1_400_000);
		assert.equal(res16_4.obturationPriceKopecks, 1_600_000);
		assert.equal(res16_4.totalPriceKopecks, 3_160_000);

		// Direct module reference equality with facade
		assert.equal(ModularToothCanalsBilling.getAnatomicalRootCanalCount, getAnatomicalRootCanalCount);
		assert.equal(ModularToothCanalsBilling.calculateEndoTreatmentPriceKopecks, calculateEndoTreatmentPriceKopecks);
	});
});

