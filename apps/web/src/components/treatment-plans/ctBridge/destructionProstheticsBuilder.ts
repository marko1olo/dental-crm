import type { CatalogServiceLookupItem } from "../treatmentPlanStagesEngine";
import type { TreatmentPlanItem, TreatmentPlanTierId } from "../types";
import { makePlanItem, resolveCatalogPrice } from "./implantBrandDefaults";
import type { CbctToothDestructionFinding, DestructionPlanBreakdown } from "./types";

function buildTherapyAndExtractionItems(
	finding: CbctToothDestructionFinding,
	catalog?: readonly CatalogServiceLookupItem[] | undefined,
): { surgeryItems: TreatmentPlanItem[]; therapyItems: TreatmentPlanItem[] } {
	const toothFdi = finding.toothFdi;
	const prefix = `[Зуб ${toothFdi}] `;
	const now = Date.now();
	const surgeryItems: TreatmentPlanItem[] = [];
	const therapyItems: TreatmentPlanItem[] = [];

	if (finding.isHopelessForExtraction || finding.destructionLevel === "subgingival_fracture_hopeless") {
		const isMolar = toothFdi % 10 >= 6 || toothFdi % 10 === 8;
		const extCode = isMolar ? "A16.07.001.003" : "A16.07.001.001";
		const extTitle = isMolar
			? `${prefix}Разъединение корней и сложное удаление зуба`
			: `${prefix}Атравматичное удаление корня зуба с сохранением лунки`;
		const extPrice = resolveCatalogPrice(extCode, isMolar ? 5200 : 3500, catalog);
		surgeryItems.push(
			makePlanItem(`cbct-ext-${toothFdi}-${now}`, toothFdi, extCode, extTitle, "Хирургия", extPrice, 3, "stage_2_surgery", isMolar ? "Хирургический бор, элеваторы" : "Люксаторы", `КЛКТ: поддесневой перелом корня #${toothFdi} > 80%.`),
			makePlanItem(`cbct-cur-${toothFdi}-${now}`, toothFdi, "A16.07.039.001", `${prefix}Кюретаж лунки зуба и санация периапикального очага`, "Хирургия", resolveCatalogPrice("A16.07.039.001", 1100, catalog), 3, "stage_2_surgery", "Кюретажная ложка, хлоргексидин 0.05%", "Санация очага инфекции"),
			makePlanItem(`cbct-hem-${toothFdi}-${now}`, toothFdi, "A16.07.095", `${prefix}Гемостаз и внесение гемостатической губки в лунку`, "Хирургия", resolveCatalogPrice("A16.07.095", 800, catalog), 3, "stage_2_surgery", "Коллагеновая гемостатическая губка", "Профилактика альвеолита"),
			makePlanItem(`cbct-sock-${toothFdi}-${now}`, toothFdi, "A16.07.041", `${prefix}Консервация костной лунки ксеногенным материалом`, "Хирургия", resolveCatalogPrice("A16.07.041", 9500, catalog), 3, "stage_2_surgery", "Коллаген-ксеногенный блок 100 мг", "Сохранение контура альвеолярного гребня для отсроченной имплантации"),
		);
	} else if (finding.destructionLevel === "pulpitis" || finding.destructionLevel === "periodontitis_periapical") {
		const canals = finding.rootCanalCount ?? (toothFdi % 10 >= 6 ? 3 : toothFdi % 10 >= 4 ? 2 : 1);
		const prepUnitPrice = resolveCatalogPrice("A16.07.030.001", 3500, catalog);
		const obtUnitPrice = resolveCatalogPrice("A16.07.008.002", 2900, catalog);
		const prepItem = makePlanItem(`cbct-prep-${toothFdi}-${now}`, toothFdi, "A16.07.030.001", `${prefix}Машинная обработка ${canals} корневых каналов`, "Эндодонтия", prepUnitPrice * canals, 2, "stage_1_therapy", "Ротационные никель-титановые файлы, гипохлорит натрия 3.25%", `КЛКТ-контроль: обработка ${canals} каналов`);
		const obtItem = makePlanItem(`cbct-obt-${toothFdi}-${now}`, toothFdi, "A16.07.008.002", `${prefix}3D-обтурация ${canals} корневых каналов гуттаперчей`, "Эндодонтия", obtUnitPrice * canals, 2, "stage_1_therapy", "Гуттаперчевые штифты, эпоксидный силер", "Трехмерная герметизация апекса");
		therapyItems.push(
			{ ...prepItem, unitPriceRub: prepUnitPrice, quantity: canals },
			{ ...obtItem, unitPriceRub: obtUnitPrice, quantity: canals },
			makePlanItem(`cbct-bld-${toothFdi}-${now}`, toothFdi, "A16.07.031", `${prefix}Восстановление культи зуба (билд-ап со штифтом)`, "Терапия", resolveCatalogPrice("A16.07.031", 4800, catalog), 2, "stage_1_therapy", "Стекловолоконный штифт, композит двойного отверждения", "Культевая опора под коронку"),
		);
	} else if (finding.destructionLevel === "caries") {
		therapyItems.push(
			makePlanItem(`cbct-caries-${toothFdi}-${now}`, toothFdi, "A16.07.002.010", `${prefix}Лечение кариеса и восстановление зуба нанокомпозитом`, "Терапия", resolveCatalogPrice("A16.07.002.010", 4800, catalog), 2, "stage_1_therapy", "Светоотверждаемый нанокомпозит", "Восстановление анатомической формы"),
		);
	}

	return { surgeryItems, therapyItems };
}

function buildCrownOrthoItems(
	finding: CbctToothDestructionFinding,
	tierId: TreatmentPlanTierId,
	catalog?: readonly CatalogServiceLookupItem[] | undefined,
): TreatmentPlanItem[] {
	if (finding.crownRecommendation === "composite" || finding.destructionLevel === "caries") return [];
	const toothFdi = finding.toothFdi;
	const prefix = `[Зуб ${toothFdi}] `;
	const now = Date.now();

	if (tierId === "optimum") {
		return [
			makePlanItem(`cbct-scn-${toothFdi}-${now}`, toothFdi, "A02.07.010.001", `${prefix}Интраоральное 3D-сканирование`, "Ортопедия", resolveCatalogPrice("A02.07.010.001", 4500, catalog), 4, "stage_3_orthopedics", "Интраоральный 3D-сканер", "Оптический 3D-слепок"),
			makePlanItem(`cbct-emx-${toothFdi}-${now}`, toothFdi, "A16.07.004.003", `${prefix}Цельнокерамическая коронка (прессованный дисиликат лития)`, "Ортопедия", resolveCatalogPrice("A16.07.004.003", 38000, catalog), 4, "stage_3_orthopedics", "Пресс-керамика (дисиликат лития)", "Премиальная эстетика эмали"),
			makePlanItem(`cbct-fxa-${toothFdi}-${now}`, toothFdi, "A16.07.004.005", `${prefix}Адгезивная фиксация коронки`, "Ортопедия", resolveCatalogPrice("A16.07.004.005", 2500, catalog), 4, "stage_3_orthopedics", "Адгезивный композитный цемент двойного отверждения", "Монолитная фиксация"),
		];
	}
	if (tierId === "standard") {
		return [
			makePlanItem(`cbct-imp-${toothFdi}-${now}`, toothFdi, "A02.07.010", `${prefix}Прецизионный оттиск А-силиконом`, "Ортопедия", resolveCatalogPrice("A02.07.010", 2500, catalog), 4, "stage_3_orthopedics", "А-силиконовая оттискная масса", "Точный оттиск уступа"),
			makePlanItem(`cbct-zr-${toothFdi}-${now}`, toothFdi, "A16.07.004.003", `${prefix}Анатомическая коронка ZrO2 (многослойный диоксид циркония)`, "Ортопедия", resolveCatalogPrice("A16.07.004.003", 26000, catalog), 4, "stage_3_orthopedics", "Многослойный диоксид циркония", "Прочность и градиент цвета"),
			makePlanItem(`cbct-fxz-${toothFdi}-${now}`, toothFdi, "A16.07.004.005", `${prefix}Фиксация циркониевой коронки на модифицированный цемент`, "Ортопедия", resolveCatalogPrice("A16.07.004.005", 2000, catalog), 4, "stage_3_orthopedics", "Полимер-модифицированный стеклоиономерный цемент", "Надежное краевое прилегание"),
		];
	}
	return [
		makePlanItem(`cbct-imp-e-${toothFdi}-${now}`, toothFdi, "A02.07.010", `${prefix}Анатомический оттиск для металлокерамики`, "Ортопедия", resolveCatalogPrice("A02.07.010", 2200, catalog), 4, "stage_3_orthopedics", "С-силикон / А-силикон", "Анатомический оттиск"),
		makePlanItem(`cbct-mc-${toothFdi}-${now}`, toothFdi, "A16.07.004.001", `${prefix}Металлокерамическая коронка Co-Cr`, "Ортопедия", resolveCatalogPrice("A16.07.004.001", 16000, catalog), 4, "stage_3_orthopedics", "КХС каркас, керамическая масса", "Восстановление жевания"),
		makePlanItem(`cbct-fxm-${toothFdi}-${now}`, toothFdi, "A16.07.004.002", `${prefix}Фиксация металлокерамики на стеклоиономерный цемент`, "Ортопедия", resolveCatalogPrice("A16.07.004.002", 1500, catalog), 4, "stage_3_orthopedics", "Стеклоиономерный фиксирующий цемент", "Долговременная фиксация"),
	];
}

export function buildDestructionAndProstheticsItems(
	finding: CbctToothDestructionFinding,
	tierId: TreatmentPlanTierId,
	catalog?: readonly CatalogServiceLookupItem[] | undefined,
): DestructionPlanBreakdown {
	const { surgeryItems, therapyItems } = buildTherapyAndExtractionItems(finding, catalog);
	const orthoItems = buildCrownOrthoItems(finding, tierId, catalog);
	return { emergencyItems: [], therapyItems, surgeryItems, orthoItems };
}
