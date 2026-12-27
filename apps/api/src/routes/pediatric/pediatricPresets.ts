import type { FastifyInstance } from "fastify";
import { PRIMARY_TEETH_SET } from "@dental/shared";
import { definePublicRoute } from "../../core/routeFactories.js";

export const PRIMARY_TEETH = PRIMARY_TEETH_SET;
export { PRIMARY_TEETH_SET };

export interface PediatricPresetDto {
	readonly id: string;
	readonly titleRu: string;
	readonly shortLabelRu: string;
	readonly subtitleRu: string;
	readonly diagnosisIcd10: string;
	readonly diagnosisNameRu: string;
	readonly serviceCode: string;
	readonly serviceName: string;
	readonly materials: readonly string[];
	readonly defaultMaterial: string;
	readonly defaultSurfaces: readonly string[];
	readonly allowsSurfaces: boolean;
	readonly defaultToothFindingState: "Filled" | "EndoTreated" | "Watch" | "Healthy" | "Extracted" | "Crown";
}

export const CANONICAL_PEDIATRIC_PRESETS: readonly PediatricPresetDto[] = [
	{
		id: "adaptation_visit",
		titleRu: "Адаптационный визит (знакомство)",
		shortLabelRu: "Адаптация",
		subtitleRu: "Знакомство с кабинетом, зеркальце, «ветерок», чистка зубок щеточкой, грамота за храбрость",
		diagnosisIcd10: "Z01.2",
		diagnosisNameRu: "Стоматологическое обследование / адаптационный прием",
		serviceCode: "B01.064.003",
		serviceName: "Прием (осмотр, консультация) врача-стоматолога детского первичный",
		materials: ["Циркулярная щеточка со сладкой пастой", "Защитный реминерализующий лак", "Диплом за храбрость"],
		defaultMaterial: "Диплом за храбрость",
		defaultSurfaces: [],
		allowsSurfaces: false,
		defaultToothFindingState: "Healthy",
	},
	{
		id: "icon_infiltration",
		titleRu: "Инфильтрация кариеса эмали (без бормашины)",
		shortLabelRu: "Инфильтрация эмали",
		subtitleRu: "Протравливание 15% HCl 2 мин, сушка этанолом 30 с, смолистый инфильтрант 3 мин + полимеризация 40 с",
		diagnosisIcd10: "K02.0",
		diagnosisNameRu: "Кариес эмали / стадия пятна без образования полости (K02.0)",
		serviceCode: "A11.07.024",
		serviceName: "Местное применение реминерализующих препаратов в области зуба (инфильтрация кариозного пятна)",
		materials: [
			"Протравливающий гель 15% соляной кислоты (HCl)",
			"Осушающий раствор этанола",
			"Светоотверждаемый инфильтрант (TEGDMA-матрица)",
			"Коффердам / раббердам",
		],
		defaultMaterial: "Светоотверждаемый инфильтрант (TEGDMA-матрица)",
		defaultSurfaces: ["V"],
		allowsSurfaces: true,
		defaultToothFindingState: "Watch",
	},
	{
		id: "fissure_sealing",
		titleRu: "Герметизация фиссур",
		shortLabelRu: "Герметизация фиссур",
		subtitleRu: "Неинвазивная / инвазивная герметизация моляров светоотверждаемым герметиком",
		diagnosisIcd10: "K02.0",
		diagnosisNameRu: "Профилактика кариеса ямок и фиссур (K02.0 / Z29.8)",
		serviceCode: "A16.07.057",
		serviceName: "Запечатывание фиссуры зуба герметиком",
		materials: ["Светоотверждаемый герметик фиссур", "Фторвыделяющий герметик фиссур", "Композитный герметик ямок и фиссур"],
		defaultMaterial: "Светоотверждаемый герметик фиссур",
		defaultSurfaces: ["O"],
		allowsSurfaces: false,
		defaultToothFindingState: "Healthy",
	},
	{
		id: "caries_primary",
		titleRu: "Лечение кариеса молочного зуба (композит/СИЦ)",
		shortLabelRu: "Кариес (СИЦ / композит)",
		subtitleRu: "Препарирование, медикаментозная обработка, стеклоиономерный цемент / композит / цветной компомер",
		diagnosisIcd10: "K02.1",
		diagnosisNameRu: "Кариес дентина временного зуба (K02.1)",
		serviceCode: "A16.07.002",
		serviceName: "Восстановление временного зуба пломбой (СИЦ / композит / компомер)",
		materials: ["Стеклоиономерный цемент (СИЦ)", "Цветной компомер", "Текучий композит + светоотверждаемый нанокомпозит", "Конденсируемый СИЦ"],
		defaultMaterial: "Стеклоиономерный цемент (СИЦ)",
		defaultSurfaces: ["O"],
		allowsSurfaces: true,
		defaultToothFindingState: "Filled",
	},
	{
		id: "pulpotomy_primary",
		titleRu: "Пульпотомия / Лечение пульпита молочного зуба",
		shortLabelRu: "Пульпотомия",
		subtitleRu: "Ампутация коронковой пульпы, гемостаз, биокерамический / биосиликатный цемент, герметичная реставрация",
		diagnosisIcd10: "K04.0",
		diagnosisNameRu: "Пульпит временного зуба обратимый (K04.0)",
		serviceCode: "A16.07.009",
		serviceName: "Пульпотомия (ампутация коронковой пульпы временного зуба)",
		materials: ["Пульпотомический препарат", "Биосиликатный цемент", "Минеральный триоксидный агрегат (MTA)"],
		defaultMaterial: "Биосиликатный цемент",
		defaultSurfaces: ["O"],
		allowsSurfaces: true,
		defaultToothFindingState: "EndoTreated",
	},
	{
		id: "silvering_deep_fluoridation",
		titleRu: "Серебрение / Фторирование глубокое",
		shortLabelRu: "Серебрение / Фтор",
		subtitleRu: "Глубокое фторирование эмали и дентина / серебрение раствором нитрата серебра",
		diagnosisIcd10: "K02.0",
		diagnosisNameRu: "Кариес эмали / стадия пятна (K02.0)",
		serviceCode: "A11.07.012",
		serviceName: "Глубокое фторирование твердых тканей зубов / серебрение временных зубов",
		materials: [
			"Раствор диамина фтористого серебра 38%",
			"Препарат глубокого фторирования эмали и дентина (фторсиликат + гидроксид кальция)",
			"Двухкомпонентный фторирующий состав",
			"Раствор нитрата серебра 30%",
		],
		defaultMaterial: "Препарат глубокого фторирования эмали и дентина (фторсиликат + гидроксид кальция)",
		defaultSurfaces: ["V"],
		allowsSurfaces: false,
		defaultToothFindingState: "Watch",
	},
	{
		id: "extraction_primary_exfoliation",
		titleRu: "Удаление молочного зуба при физиологической смене",
		shortLabelRu: "Удаление (смена корней)",
		subtitleRu: "Аппликационный гель (вишня), детские щипцы, марлевый тампон",
		diagnosisIcd10: "K08.8",
		diagnosisNameRu: "Физиологическая резорбция корней временного зуба (K08.8)",
		serviceCode: "A16.07.001.001",
		serviceName: "Удаление временного зуба при физиологической смене",
		materials: ["Аппликационный анестезирующий гель (лидокаин)", "Инфильтрация Артикаин 1:200 000 (по показаниям)"],
		defaultMaterial: "Аппликационный анестезирующий гель (лидокаин)",
		defaultSurfaces: [],
		allowsSurfaces: false,
		defaultToothFindingState: "Extracted",
	},
	{
		id: "standard_crown",
		titleRu: "Восстановление стандартной защитной коронкой",
		shortLabelRu: "Коронка (Hall / SSC)",
		subtitleRu: "Металл / цирконий, методика Hall, фиксация на стеклоиономерный цемент",
		diagnosisIcd10: "K02.1",
		diagnosisNameRu: "Кариес дентина / разрушение коронки временного моляра (K02.1 / K04.0)",
		serviceCode: "A16.07.004.001",
		serviceName: "Восстановление зуба стандартной защитной коронкой (металл / цирконий, методика Hall)",
		materials: [
			"Стандартная стальная коронка",
			"Циркониевая педиатрическая коронка",
			"Коронка для временных зубов",
			"Стеклоиономерный цемент фиксационный",
			"Конденсируемый цемент для фиксации",
		],
		defaultMaterial: "Стандартная стальная коронка",
		defaultSurfaces: ["O"],
		allowsSurfaces: false,
		defaultToothFindingState: "Crown",
	},
	{
		id: "trauma_iadt",
		titleRu: "Острая травма зубов (IADT)",
		shortLabelRu: "Травма (IADT)",
		subtitleRu: "Шинирование TTS / композит, репозиция, визиография, диспансерный календарь (1, 3, 6-8 нед, 6 мес, 1 год)",
		diagnosisIcd10: "S02.5",
		diagnosisNameRu: "Перелом зуба / вывих / острая травма зуба (S02.5)",
		serviceCode: "A15.07.001",
		serviceName: "Наложение иммобилизационной повязки при вывихах (подвывихах) зубов (временное шинирование при травме)",
		materials: [
			"Титановая лента TTS (Titanium Trauma Splint)",
			"Текучий композит высокой текучести",
			"Ортодонтическая проволока 0.016",
			"Кальцийсодержащая паста",
		],
		defaultMaterial: "Титановая лента TTS (Titanium Trauma Splint)",
		defaultSurfaces: ["V"],
		allowsSurfaces: true,
		defaultToothFindingState: "Watch",
	},
	{
		id: "space_maintainer",
		titleRu: "Удерживатель места (кольцо-петля)",
		shortLabelRu: "Кольцо-петля",
		subtitleRu: "Профилактика мезиального смещения при ранней потере моляров 54-85, слепок + фиксация несъемного удерживателя",
		diagnosisIcd10: "K07.3",
		diagnosisNameRu: "Аномалии положения зубов / ранняя потеря временных моляров (K07.3)",
		serviceCode: "A16.07.046",
		serviceName: "Ортодонтическая коррекция с применением несъемного держателя места (кольцо-петля)",
		materials: [
			"Ортодонтическое кольцо-петля (Space Maintainer)",
			"Стеклоиономерный цемент фиксационный",
			"Альгинатная слепочная масса",
		],
		defaultMaterial: "Ортодонтическое кольцо-петля (Space Maintainer)",
		defaultSurfaces: ["O"],
		allowsSurfaces: false,
		defaultToothFindingState: "Crown",
	},
];

export function registerPediatricPresetRoutes(app: FastifyInstance): void {
	definePublicRoute(app, {
		method: "GET",
		path: "/api/pediatric/presets",
		reason: "Canonical static catalog of pediatric clinical presets without tenant or patient data",
		handler: async ({ reply }) =>
			reply.send({
				success: true,
				count: CANONICAL_PEDIATRIC_PRESETS.length,
				presets: CANONICAL_PEDIATRIC_PRESETS,
			}),
	});
}
