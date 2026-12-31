import assert from "node:assert/strict";
import test, { describe } from "node:test";
import {
	ENDO_OBTURATION_SPEC,
	ENDO_PREP_SPEC,
	ORDER_804N_PROCEDURES,
	calculateLiveInvoiceItems,
	getAnatomicalRootCanalCount,
	getEndoObturationProcedure,
	getEndoPreparationProcedure,
	type ClinicServiceCatalogEntry,
	type LiveInvoiceCashierExport,
	type LiveInvoiceItem,
} from "../OdontogramLiveInvoice";
import type { ToothData } from "../ToothChart";
import { isDeciduousTooth } from "../../treatment-plans/treatmentPlanStagesEngine";

const TEST_CLINIC_CATALOG: readonly ClinicServiceCatalogEntry[] = [
	{ order804nCode: "A16.07.002.010", title: "Пломба фотополимер (1 пов.)", priceKopecks: 450000, active: true },
	{ order804nCode: "A16.07.002.011", title: "Пломба фотополимер (2+ пов.)", priceKopecks: 600000, active: true },
	{ order804nCode: "A16.07.004.001", title: "Коронка из диоксида циркония", priceKopecks: 2400000, active: true },
	{ order804nCode: "A16.07.030.001", title: "Обработка корневого канала", priceKopecks: 350000, active: true },
	{ order804nCode: "A16.07.008.002", title: "Пломбирование корневого канала", priceKopecks: 300000, active: true },
	{ order804nCode: "A16.07.054.001", title: "Дентальная имплантация", priceKopecks: 4200000, active: true },
	{ order804nCode: "A16.07.041", title: "Костная пластика", priceKopecks: 2800000, active: true },
	{ order804nCode: "A16.07.006", title: "Протезирование на имплантате", priceKopecks: 3200000, active: true },
	{ order804nCode: "A16.07.051", title: "SRP / гигиена", priceKopecks: 500000, active: true },
	{ order804nCode: "A16.07.039", title: "Закрытый кюретаж", priceKopecks: 350000, active: true },
	{ order804nCode: "A16.07.019", title: "Шинирование", priceKopecks: 400000, active: true },
	{ order804nCode: "A16.07.002.001", title: "Лечение кариеса временного зуба", priceKopecks: 320000, active: true },
	{ order804nCode: "A16.07.008.001", title: "Пульпотомия временного зуба", priceKopecks: 580000, active: true },
	{ order804nCode: "A16.07.001", title: "Удаление временного зуба", priceKopecks: 180000, active: true },
];

describe("OdontogramLiveInvoice — Order 804n Nomenclature & Endodontic Anatomical Math", () => {
	test("Все клинические диагнозы одонтограммы строго сопоставлены с кодами услуг и НЕ несут фантомных цен на Дне 1", () => {
		const expectedCodes: Record<string, string> = {
			Caries: "A16.07.002.010",
			Crown: "A16.07.004.001",
			EndoPrep1Canal: "A16.07.030.001",
			EndoObturation1Canal: "A16.07.008.002",
			EndoMedicationCaOH2: "A16.07.030.003",
			EndoUnsealing: "A16.07.082",
			Implant: "A16.07.054.001",
			Planned_Implant: "A16.07.054.001",
			Missing: "A16.07.054.001",
			BoneGrafting: "A16.07.041",
			ImplantProsthetics: "A16.07.006",
			PeriodontalScaling: "A16.07.051",
			PeriodontalHygiene: "A16.07.051",
			PeriodontalCurettage: "A16.07.039",
			PeriodontalSplinting: "A16.07.019",
			PediatricCaries: "A16.07.002.001",
			PediatricPulpitis: "A16.07.008.001",
			PediatricExtraction: "A16.07.001",
			PediatricCrown: "A16.07.004.003",
			PediatricFissureSeal: "A16.07.057",
		};

		assert.equal(ORDER_804N_PROCEDURES.EndoPrep2Canals, undefined);
		assert.equal(ORDER_804N_PROCEDURES.EndoPrep3Canals, undefined);
		assert.equal(ORDER_804N_PROCEDURES.EndoPrep4Canals, undefined);
		assert.equal(ORDER_804N_PROCEDURES.EndoObturation2Canals, undefined);
		assert.equal(ORDER_804N_PROCEDURES.EndoObturation3Canals, undefined);
		assert.equal(ORDER_804N_PROCEDURES.EndoObturation4Canals, undefined);
		assert.equal(ENDO_PREP_SPEC.code, "A16.07.030.001");
		assert.equal(ENDO_OBTURATION_SPEC.code, "A16.07.008.002");
		assert.notEqual(ORDER_804N_PROCEDURES.PeriodontalHygiene?.code, "A16.07.050");
		assert.notEqual(ENDO_PREP_SPEC.code, ORDER_804N_PROCEDURES.EndoMedicationCaOH2?.code, "EndoPrep must not collide with Ca(OH)2 A16.07.030.003");
		for (const [key, expectedCode] of Object.entries(expectedCodes)) {
			const proc = ORDER_804N_PROCEDURES[key];
			assert.ok(proc, `Процедура для ${key} должна быть определена в ORDER_804N_PROCEDURES`);
			assert.equal(proc.code, expectedCode, `Код для ${key} должен быть ${expectedCode}`);
			assert.ok(proc.title.length > 0, `Название процедуры для ${key} не должно быть пустым`);
			assert.equal(proc.price, null, `Цена по умолчанию для ${key} обязана быть null до загрузки прайса`);
			assert.equal(proc.amountKopecks, null, `amountKopecks по умолчанию для ${key} обязан быть null`);
			assert.ok(proc.category.length > 0, `Категория для ${key} должна быть указана`);
		}

		const unpriced = calculateLiveInvoiceItems([{ toothNumber: 16, state: "Caries" }]);
		assert.equal(unpriced.length, 1);
		assert.equal(unpriced[0]?.price, null);
		assert.equal(unpriced[0]?.amountKopecks, null);
		assert.equal(unpriced[0]?.priceMissing, true);
	});

	test("Определение анатомического количества корневых каналов (ISO 3950 / FDI)", () => {
		// Резцы и клыки верхней челюсти (11..13, 21..23): 1 канал
		for (const tooth of [11, 12, 13, 21, 22, 23]) {
			assert.equal(getAnatomicalRootCanalCount(tooth), 1, `Зуб ${tooth} должен иметь 1 канал`);
		}

		// Резцы и клыки нижней челюсти (31..33, 41..43): 1 канал
		for (const tooth of [31, 32, 33, 41, 42, 43]) {
			assert.equal(getAnatomicalRootCanalCount(tooth), 1, `Зуб ${tooth} должен иметь 1 канал`);
		}

		// Верхние первые премоляры (14, 24): 2 канала
		assert.equal(getAnatomicalRootCanalCount(14), 2, "Зуб 14 должен иметь 2 канала");
		assert.equal(getAnatomicalRootCanalCount(24), 2, "Зуб 24 должен иметь 2 канала");

		// Верхние вторые премоляры (15, 25): 1 канал
		assert.equal(getAnatomicalRootCanalCount(15), 1, "Зуб 15 должен иметь 1 канал");
		assert.equal(getAnatomicalRootCanalCount(25), 1, "Зуб 25 должен иметь 1 канал");

		// Нижние премоляры (34, 35, 44, 45): 1 канал
		for (const tooth of [34, 35, 44, 45]) {
			assert.equal(getAnatomicalRootCanalCount(tooth), 1, `Зуб ${tooth} должен иметь 1 канал`);
		}

		// Нижние моляры (36, 37, 46, 47, 38, 48): 3 канала (MB, ML, Distal)
		for (const tooth of [36, 37, 46, 47, 38, 48]) {
			assert.equal(getAnatomicalRootCanalCount(tooth), 3, `Зуб ${tooth} должен иметь 3 канала`);
		}

		// Верхние моляры (16, 17, 26, 27, 18, 28): 4 канала по умолчанию (MB1, MB2, DB, Palatal)
		for (const tooth of [16, 17, 26, 27, 18, 28]) {
			assert.equal(getAnatomicalRootCanalCount(tooth), 4, `Зуб ${tooth} должен иметь 4 канала`);
		}

		// Клиническое переопределение (custom clinicalCanalCount)
		assert.equal(getAnatomicalRootCanalCount(36, 4), 4, "Нижний моляр с 4 каналами по КЛКТ");
		assert.equal(getAnatomicalRootCanalCount(16, 3), 3, "Верхний моляр с 3 каналами по КЛКТ");
		assert.equal(getAnatomicalRootCanalCount(11, 2), 2, "Редкая анатомия резца с 2 каналами");
	});

	test("Эндодонтическая смета пульпита (Pulpitis) масштабирует quantity по каналам на канонических кодах 804н", () => {
		// 1. Резец (11): 1 канал -> A16.07.030.001 (3500×1) + A16.07.008.002 (3000×1) = 6500 ₽
		const incisorItems = calculateLiveInvoiceItems([{ toothNumber: 11, state: "Pulpitis" }], { clinicServiceCatalog: TEST_CLINIC_CATALOG });
		assert.equal(incisorItems.length, 2);
		assert.equal(incisorItems[0]?.code, "A16.07.030.001");
		assert.equal(incisorItems[0]?.quantity, 1);
		assert.equal(incisorItems[0]?.amountKopecks, 350000);
		assert.equal(incisorItems[1]?.code, "A16.07.008.002");
		assert.equal(incisorItems[1]?.quantity, 1);
		assert.equal(incisorItems[1]?.amountKopecks, 300000);
		assert.equal(incisorItems.reduce((acc, it) => acc + (it.amountKopecks ?? 0), 0), 650000);

		// 2. Верхний премоляр (24): 2 канала -> A16.07.030.001 × 2 (7000) + A16.07.008.002 × 2 (6000) = 13000 ₽
		const premolarItems = calculateLiveInvoiceItems([{ toothNumber: 24, state: "Pulpitis" }], { clinicServiceCatalog: TEST_CLINIC_CATALOG });
		assert.equal(premolarItems.length, 2);
		assert.equal(premolarItems[0]?.code, "A16.07.030.001");
		assert.equal(premolarItems[0]?.quantity, 2);
		assert.equal(premolarItems[0]?.amountKopecks, 700000);
		assert.equal(premolarItems[1]?.code, "A16.07.008.002");
		assert.equal(premolarItems[1]?.quantity, 2);
		assert.equal(premolarItems[1]?.amountKopecks, 600000);
		assert.equal(premolarItems.reduce((acc, it) => acc + (it.amountKopecks ?? 0), 0), 1300000);

		// 3. Нижний моляр (46): 3 канала -> A16.07.030.001 × 3 (10500) + A16.07.008.002 × 3 (9000) = 19500 ₽
		const lowerMolarItems = calculateLiveInvoiceItems([{ toothNumber: 46, state: "Pulpitis" }], { clinicServiceCatalog: TEST_CLINIC_CATALOG });
		assert.equal(lowerMolarItems.length, 2);
		assert.equal(lowerMolarItems[0]?.code, "A16.07.030.001");
		assert.equal(lowerMolarItems[0]?.quantity, 3);
		assert.equal(lowerMolarItems[0]?.amountKopecks, 1050000);
		assert.equal(lowerMolarItems[1]?.code, "A16.07.008.002");
		assert.equal(lowerMolarItems[1]?.quantity, 3);
		assert.equal(lowerMolarItems[1]?.amountKopecks, 900000);

		// 4. Верхний моляр (16): 4 канала по умолчанию -> A16.07.030.001 × 4 + A16.07.008.002 × 4 = 26000 ₽
		const upperMolarItems = calculateLiveInvoiceItems([{ toothNumber: 16, state: "Pulpitis" }], { clinicServiceCatalog: TEST_CLINIC_CATALOG });
		assert.equal(upperMolarItems.length, 2);
		assert.equal(upperMolarItems[0]?.code, "A16.07.030.001");
		assert.equal(upperMolarItems[0]?.quantity, 4);
		assert.equal(upperMolarItems[0]?.amountKopecks, 1400000);
		assert.equal(upperMolarItems[1]?.code, "A16.07.008.002");
		assert.equal(upperMolarItems[1]?.quantity, 4);
		assert.equal(upperMolarItems[1]?.amountKopecks, 1200000);
		assert.equal(upperMolarItems.some((i) => i.code === "A16.07.030.004" || i.code === "A16.07.008.004"), false);

		// 5. Верхний моляр (16) с клиническим 3-канальным переопределением через clinicalData -> qty = 3
		const threeCanalItems = calculateLiveInvoiceItems([
			{ toothNumber: 16, state: "Pulpitis", clinicalData: { canals: [1, 2, 3] } },
		], { clinicServiceCatalog: TEST_CLINIC_CATALOG });
		assert.equal(threeCanalItems.length, 2);
		assert.equal(threeCanalItems[0]?.code, "A16.07.030.001");
		assert.equal(threeCanalItems[0]?.quantity, 3);
		assert.equal(threeCanalItems[1]?.code, "A16.07.008.002");
		assert.equal(threeCanalItems[1]?.quantity, 3);
	});

	test("Эндодонтическая смета периодонтита (Periodontitis) строится на процедурах каталога без навязывания симуляций", () => {
		// Нижний моляр (36): 3 канала -> Обработка A16.07.030.001 × 3 (10500) + Обтурация A16.07.008.002 × 3 (9000) = 19500 ₽
		const perioItems = calculateLiveInvoiceItems([{ toothNumber: 36, state: "Periodontitis" }], { clinicServiceCatalog: TEST_CLINIC_CATALOG });
		assert.equal(perioItems.length, 2);
		assert.equal(perioItems[0]?.code, "A16.07.030.001");
		assert.equal(perioItems[0]?.quantity, 3);
		assert.equal(perioItems[1]?.code, "A16.07.008.002");
		assert.equal(perioItems[1]?.quantity, 3);
		assert.equal(perioItems.reduce((acc, it) => acc + (it.amountKopecks ?? 0), 0), 1950000);
	});

	test("Клиническое переопределение числа каналов через clinicalData.canals", () => {
		const customTooth: ToothData = {
			toothNumber: 36, // Нижний моляр (по умолчанию 3 канала)
			state: "Pulpitis",
			clinicalData: {
				canals: [
					{ id: "c1", canalName: "MB", referencePoint: "", workingLengthMm: 21, masterApicalFile: "", taper: "", obturationTechnique: "" },
					{ id: "c2", canalName: "ML", referencePoint: "", workingLengthMm: 21, masterApicalFile: "", taper: "", obturationTechnique: "" },
					{ id: "c3", canalName: "DB", referencePoint: "", workingLengthMm: 21, masterApicalFile: "", taper: "", obturationTechnique: "" },
					{ id: "c4", canalName: "DL", referencePoint: "", workingLengthMm: 21, masterApicalFile: "", taper: "", obturationTechnique: "" },
				],
			},
		};

		const items = calculateLiveInvoiceItems([customTooth], { clinicServiceCatalog: TEST_CLINIC_CATALOG });
		assert.equal(items.length, 2);
		assert.equal(items[0]?.code, "A16.07.030.001");
		assert.equal(items[0]?.quantity, 4);
		assert.equal(items[1]?.code, "A16.07.008.002");
		assert.equal(items[1]?.quantity, 4);
		assert.equal(items[0]?.amountKopecks, 1400000);
		assert.equal(items[1]?.amountKopecks, 1200000);
	});

	test("Автоматический расчет для детской стоматологии (молочные зубы 51..85)", () => {
		const pedTeeth: ToothData[] = [
			{ toothNumber: 54, state: "Caries" },
			{ toothNumber: 65, state: "Pulpitis" },
			{ toothNumber: 75, state: "Periodontitis" },
		];

		const items = calculateLiveInvoiceItems(pedTeeth, { clinicServiceCatalog: TEST_CLINIC_CATALOG });
		assert.equal(items.length, 3);
		assert.equal(items[0]?.code, "A16.07.002.001");
		assert.equal(items[0]?.price, 3200);
		assert.equal(items[1]?.code, "A16.07.008.001", "Пульпотомия временного зуба");
		assert.equal(items[1]?.price, 5800);
		assert.equal(items[2]?.code, "A16.07.001", "Удаление временного зуба");
		assert.equal(items[2]?.price, 1800);
	});

	test("Поддержка исключения позиций (excludedKeys), количества (quantity) и скидок", () => {
		const teeth: ToothData[] = [
			{ toothNumber: 11, state: "Caries" },
			{ toothNumber: 14, state: "Pulpitis" },
		];

		// Исключаем обтурацию каналов для 14 зуба, оставляем только инструментальную обработку (2 канала × 3500 = 7000)
		const prepCode = "A16.07.030.001";
		const obtCode = "A16.07.008.002";
		const excludedKeys = new Set<string>([`14-${obtCode}`]);

		const quantities: Record<string, number> = {
			[`11-A16.07.002.010`]: 2, // 2 поверхности кариеса
		};

		const items = calculateLiveInvoiceItems(teeth, {
			excludedKeys,
			quantities,
			discountPercent: 10,
			clinicServiceCatalog: TEST_CLINIC_CATALOG,
		});

		// Должно быть 2 позиции: Caries (qty: 2) и EndoPrep 14 (qty: 2, obturation excluded)
		assert.equal(items.length, 2);

		const cariesItem = items.find((i) => i.toothNumber === 11);
		assert.ok(cariesItem);
		assert.equal(cariesItem.quantity, 2);
		assert.equal(cariesItem.price, 4500);
		assert.equal(cariesItem.discountRub, 900); // 10% от 9000

		const endoItem = items.find((i) => i.toothNumber === 14);
		assert.ok(endoItem);
		assert.equal(endoItem.code, prepCode);
		assert.equal(endoItem.quantity, 2);
		assert.equal(endoItem.price, 3500);
		assert.equal(endoItem.discountRub, 700); // 10% от 7000
	});

	test("Интактные зубы (Healthy) и пломбированные (Filled) не генерируют смету", () => {
		const healthyTeeth: ToothData[] = [
			{ toothNumber: 11, state: "Healthy" },
			{ toothNumber: 21, state: "Filled" },
			{ toothNumber: 31, state: "Healthy" },
		];

		const items = calculateLiveInvoiceItems(healthyTeeth);
		assert.equal(items.length, 0, "Для интактных и санированных зубов смета пуста");
	});

	test("getEndoPreparationProcedure и getEndoObturationProcedure возвращают канонические базовые коды 1 канала без .004", () => {
		for (const count of [-2, 0, 2.8, 5, 10]) {
			const prep = getEndoPreparationProcedure(count);
			const obt = getEndoObturationProcedure(count);
			assert.equal(prep.code, "A16.07.030.001");
			assert.equal(obt.code, "A16.07.008.002");
			assert.notEqual(prep.code, "A16.07.030.004");
			assert.notEqual(obt.code, "A16.07.008.004");
		}
	});

	test("Формирование комплексной сметы с пародонтологией, костной пластикой и имплантацией", () => {
		const complexTeeth: ToothData[] = [
			{ toothNumber: 16, state: "Missing", boneLossLevel: 2 }, // Удаление + Костная пластика A16.07.041 + Протезирование на имплантате A16.07.006
			{ toothNumber: 21, state: "Caries" }, // Кариес A16.07.002.001
			{ toothNumber: 31, state: "Healthy", boneLossLevel: 1, mobility: 2 }, // Пародонтология: SRP A16.07.051 + Шинирование A16.07.019
		];

		const items = calculateLiveInvoiceItems(complexTeeth, { clinicServiceCatalog: TEST_CLINIC_CATALOG });
		assert.ok(items.length >= 4);

		// Проверяем наличие костной пластики A16.07.041
		assert.ok(items.some((i) => i.toothNumber === 16 && i.code === "A16.07.041"));
		// Проверяем протезирование на имплантате A16.07.006
		assert.ok(items.some((i) => i.toothNumber === 16 && i.code === "A16.07.006"));
		// Проверяем кариес (фотополимер I, V, VI класс — A16.07.002.010)
		assert.ok(items.some((i) => i.toothNumber === 21 && i.code === "A16.07.002.010"));
		// Проверяем шинирование
		assert.ok(items.some((i) => i.toothNumber === 31 && i.code === "A16.07.019"));
	});

	test("Кариес по стандарту 804н: 1 поверхность фотополимер A16.07.002.010, 2+ поверхности A16.07.002.011, вторичный кариес под пломбой (DEF 2.5)", () => {
		// 1 поверхность кариеса
		const tooth1Surf: ToothData[] = [
			{ toothNumber: 16, state: "Caries", surfaces: ["occlusal"] },
		];
		const items1 = calculateLiveInvoiceItems(tooth1Surf, { clinicServiceCatalog: TEST_CLINIC_CATALOG });
		assert.equal(items1.length, 1);
		assert.equal(items1[0]?.code, "A16.07.002.010");
		assert.equal(items1[0]?.price, 4500);
		assert.equal(items1[0]?.amountKopecks, 450000);

		// 2 поверхности кариеса (MODBL: mesial + occlusal)
		const tooth2Surfs: ToothData[] = [
			{ toothNumber: 16, state: "Caries", surfaces: ["mesial", "occlusal"] },
		];
		const items2 = calculateLiveInvoiceItems(tooth2Surfs, { clinicServiceCatalog: TEST_CLINIC_CATALOG });
		assert.equal(items2.length, 1);
		assert.equal(items2[0]?.code, "A16.07.002.011");
		assert.equal(items2[0]?.price, 6000);
		assert.equal(items2[0]?.amountKopecks, 600000);

		// Пломбированный зуб с вторичным кариесом НЕ должен пропускаться!
		const toothSecondaryCaries: ToothData[] = [
			{
				toothNumber: 46,
				state: "Filled",
				hasSecondaryCaries: true,
				surfaces: ["distal", "occlusal"],
			},
		];
		const itemsSecondary = calculateLiveInvoiceItems(toothSecondaryCaries, { clinicServiceCatalog: TEST_CLINIC_CATALOG });
		assert.equal(itemsSecondary.length, 1, "Пломбированный зуб с вторичным кариесом обязан включаться в смету");
		assert.equal(itemsSecondary[0]?.code, "A16.07.002.011");
		assert.ok(itemsSecondary[0]?.title.includes("Вторичный кариес"));
	});
});

