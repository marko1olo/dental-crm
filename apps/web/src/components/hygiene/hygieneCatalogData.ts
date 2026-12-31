/**
 * @dental/web/components/hygiene/hygieneCatalogData.ts
 *
 * DENTE Dental CRM — Канонический клинический каталог профессиональной гигиены,
 * индекса OHI-S Грина-Вермиллиона, протоколов чистки и рекомендаций домашнего ухода (Мандаты 8b, 8e, 8n, 8x).
 * Sweet Spot: 280–350 строк.
 */

import { showToast } from "../GlobalToast";
import { DentePrintEngine } from "../print/DentePrintEngine";
import { useVisitStore } from "../../store/visitStore";
import { clientLogger } from "../../services/logging/clientLogger";
import { isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders";
import { calculateOhiSScore, escapeHtml, generateUuidV7, rublesToKopecks } from "@dental/shared";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { resolveActiveOfflineOrgScope, UNSCOPED_OFFLINE_ORG_SCOPE } from "../../lib/orgScope";
import { apiQuickWriteoffVisitBundle } from "../inventory/quickWriteoff/quickWriteoffApiClient";

export type OhiSLevel = "ideal" | "fair" | "poor" | "severe";

export interface OhiSPreset {
	readonly id: OhiSLevel;
	readonly score: number;
	readonly debris: number;
	readonly calculus: number;
	readonly label: string;
	readonly statusDescription: string;
	readonly colorHex: string;
	readonly badgeClass: string;
	readonly ratingText: string;
}

export interface UnmeasuredOhiSState {
	readonly id: "unmeasured";
	readonly score: null;
	readonly debris: null;
	readonly calculus: null;
	readonly label: string;
	readonly statusDescription: string;
	readonly colorHex: string;
	readonly badgeClass: string;
	readonly ratingText: string;
}

export type HygieneOhiSDisplayState = OhiSPreset | UnmeasuredOhiSState;

export const UNMEASURED_OHI_S_STATE: UnmeasuredOhiSState = {
	id: "unmeasured",
	score: null,
	debris: null,
	calculus: null,
	label: "Не измерено",
	statusDescription: "Оцените налёт и камень на индексных зубах или нажмите «Норма (0.0)».",
	colorHex: "var(--muted)",
	badgeClass: "bg-[var(--paper-soft)] text-[var(--ink-muted)] border-[var(--line)]",
	ratingText: "OHI-S: не измерено",
};

export const CANONICAL_OHI_S_TEETH = [
	{ toothNumber: 16, surfaceAspect: "vestibular", surfaceLabelRu: "16 щечная" },
	{ toothNumber: 11, surfaceAspect: "vestibular", surfaceLabelRu: "11 губная" },
	{ toothNumber: 26, surfaceAspect: "vestibular", surfaceLabelRu: "26 щечная" },
	{ toothNumber: 31, surfaceAspect: "vestibular", surfaceLabelRu: "31 губная" },
	{ toothNumber: 36, surfaceAspect: "lingual", surfaceLabelRu: "36 язычная" },
	{ toothNumber: 46, surfaceAspect: "lingual", surfaceLabelRu: "46 язычная" },
] as const;

export function createIdealOhiSTeethScores(): Record<number, { debris: number; calculus: number }> {
	return {
		16: { debris: 0, calculus: 0 },
		11: { debris: 0, calculus: 0 },
		26: { debris: 0, calculus: 0 },
		31: { debris: 0, calculus: 0 },
		36: { debris: 0, calculus: 0 },
		46: { debris: 0, calculus: 0 },
	};
}

export function computeCanonicalOhiS(
	teeth: Readonly<Record<number, { debris?: number; calculus?: number }>>
): OhiSPreset {
	const sharedInput: Record<number, { debrisScore?: number; calculusScore?: number }> = {};
	for (const t of CANONICAL_OHI_S_TEETH) {
		const rec = teeth[t.toothNumber];
		sharedInput[t.toothNumber] = {
			debrisScore: rec?.debris ?? 0,
			calculusScore: rec?.calculus ?? 0,
		};
	}

	const sharedResult = calculateOhiSScore(sharedInput);
	const score = sharedResult.totalScore ?? 0;
	const debrisAvg = sharedResult.debrisScore ?? 0;
	const calculusAvg = sharedResult.calculusScore ?? 0;

	let id: OhiSLevel = "ideal";
	let label = "Идеальная (0.0)";
	let statusDescription = "Зубной налет и камень отсутствуют, десна интактная (норма ВОЗ).";
	let colorHex = "#0f766e";
	let badgeClass = "bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--teal-border)]";

	if (score === 0.0) {
		id = "ideal";
		label = "Идеальная (0.0)";
		statusDescription = "Зубной налет и камень отсутствуют, десна интактная (норма ВОЗ).";
		colorHex = "#0f766e";
		badgeClass = "bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--teal-border)]";
	} else if (score <= 1.2) {
		id = "fair";
		label = `Хорошая (${score.toFixed(1)})`;
		statusDescription = "Незначительный мягкий налет, наддесневой камень минимален.";
		colorHex = "#0ea5e9";
		badgeClass = "bg-[var(--info-bg)] text-[var(--info-fg)] border-[var(--info-fg)]/30";
	} else if (score <= 3.0) {
		id = "poor";
		label = `Удовлетворительная (${score.toFixed(1)})`;
		statusDescription = "Умеренный зубной налет до 1/2 коронки, наддесневой зубной камень.";
		colorHex = "#f59e0b";
		badgeClass = "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]";
	} else {
		id = "severe";
		label = `Неудовлетворительная (${score.toFixed(1)})`;
		statusDescription = "Обильный зубной налет, массивный над- и поддесневой камень.";
		colorHex = "#ef4444";
		badgeClass = "bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)]";
	}

	return {
		id,
		score,
		debris: debrisAvg,
		calculus: calculusAvg,
		label,
		statusDescription,
		colorHex,
		badgeClass,
		ratingText: `OHI-S: ${score.toFixed(1)} (${label})`,
	};
}

export const OHI_S_PRESETS: readonly OhiSPreset[] = [
	{
		id: "ideal",
		score: 0.0,
		debris: 0.0,
		calculus: 0.0,
		label: "Идеальная (0.0)",
		statusDescription: "Зубной налет и камень отсутствуют, десна бледно-розовая, интактная (норма ВОЗ).",
		colorHex: "#0f766e",
		badgeClass: "bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--teal-border)]",
		ratingText: "OHI-S: 0.0 (Отличная гигиена / норма ВОЗ)",
	},
	{
		id: "fair",
		score: 0.8,
		debris: 0.8,
		calculus: 0.0,
		label: "Хорошая (0.8)",
		statusDescription: "Мягкий налет до 1/3 коронковой части, минерализованные отложения не определяются.",
		colorHex: "#0ea5e9",
		badgeClass: "bg-[var(--info-bg)] text-[var(--info-fg)] border-[var(--info-fg)]/30",
		ratingText: "OHI-S: 0.8 (Хорошая гигиена)",
	},
	{
		id: "poor",
		score: 1.8,
		debris: 1.0,
		calculus: 0.8,
		label: "Удовлетворительная (1.8)",
		statusDescription: "Плотный налет и наддесневой зубной камень на язычных поверхностях нижних резцов.",
		colorHex: "#f59e0b",
		badgeClass: "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]",
		ratingText: "OHI-S: 1.8 (Удовлетворительная гигиена)",
	},
	{
		id: "severe",
		score: 3.2,
		debris: 1.8,
		calculus: 1.4,
		label: "Неудовлетворительная (3.2)",
		statusDescription: "Обильный над- и поддесневой камень, кровоточивость маргинального края при зондировании.",
		colorHex: "#ef4444",
		badgeClass: "bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)]",
		ratingText: "OHI-S: 3.2 (Неудовлетворительная гигиена)",
	},
];

export interface CleaningServiceItem {
	readonly code: string;
	readonly title: string;
	readonly priceRub: number;
	readonly priceKopecks?: number;
}

export interface CleaningProtocol {
	readonly id: "complex" | "perio" | "pediatric" | "fluoridation";
	readonly title: string;
	readonly description: string;
	readonly durationMinutes: number;
	readonly primaryService: CleaningServiceItem;
	readonly additionalServices?: readonly CleaningServiceItem[];
	readonly consumables: readonly string[];
	readonly clinicalDiaryTemplate: string;
}

export const CLEANING_PROTOCOLS: readonly [CleaningProtocol, ...CleaningProtocol[]] = [
	{
		id: "complex",
		title: "Комплекс профессиональной гигиены",
		description: "Ультразвуковой скейлинг над- и поддесневого камня, воздушно-абразивная обработка, полировка абразивной пастой и глубокое фторирование эмали.",
		durationMinutes: 45,
		primaryService: { code: "A16.07.051", title: "Комплексная профессиональная гигиена полости рта", priceRub: 5500, priceKopecks: 550000 },
		consumables: ["Порошок для воздушно-абразивной обработки (глицин)", "Абразивная полировочная паста", "Нейлоновая полировочная щетка", "Фторсодержащий защитный лак", "Ретрактор мягких тканей и слюноотсос"],
		clinicalDiaryTemplate: "Проведена комплексная профессиональная гигиена полости рта. Обезболивание аппликационное (Лидокаин-спрей 10%). Ультразвуковым пьезо-скейлером удалены над- и поддесневые зубные отложения во всех секстантах. Поверхности зубов обработаны воздушно-абразивным методом с порошком на основе глицина. Межзубные промежутки очищены флоссом и штрипсами. Проведена финишная циркулярная полировка абразивной пастой с чашечками и щетками. Выполнена аппликация фторсодержащего защитного лака. Пациент обучен правилам индивидуальной гигиены.",
	},
	{
		id: "perio",
		title: "Пародонтологическая чистка и кюретаж",
		description: "Атравматичное субгингивальное снятие отложений, медикаментозная обработка десневых карманов антисептиком и дентальный гель.",
		durationMinutes: 60,
		primaryService: { code: "A16.07.051", title: "Профессиональная гигиена при заболеваниях пародонта", priceRub: 6200, priceKopecks: 620000 },
		additionalServices: [{ code: "A11.07.010", title: "Медикаментозная обработка патологических зубодесневых карманов", priceRub: 1200, priceKopecks: 120000 }],
		consumables: ["Субгингивальный порошок для полировки корней (глицин)", "Раствор хлоргексидина 0.05% (50 мл)", "Антимикробный дентальный гель", "Стерильные пародонтологические насадки"],
		clinicalDiaryTemplate: "Проведена профессиональная гигиена при заболеваниях пародонта. Обильные поддесневые отложения удалены пародонтологическими насадками пьезо-скейлера с минимальной амплитудой. Субгингивальная полировка шеек корней порошком глицина. Пародонтальные карманы промыты раствором хлоргексидина 0.05%, введена лечебная десневая повязка с антибактериальным препаратом. Кровоточивость купирована. Назначен курс антисептических полосканий на 7 дней.",
	},
	{
		id: "pediatric",
		title: "Детская гигиена и обучение чистке",
		description: "Мягкое окрашивание зубного налета индикатором, атравматичная полировка резиновыми чашечками и глубокая реминерализирующая терапия.",
		durationMinutes: 30,
		primaryService: { code: "A16.07.051", title: "Профессиональная гигиена у детей и подростков", priceRub: 3200, priceKopecks: 320000 },
		consumables: ["Индикатор зубного налета", "Безабразивная детская полировочная паста", "Мягкие резиновые полировочные колпачки", "Реминерализующий гель с кальцием и фосфатами"],
		clinicalDiaryTemplate: "Проведена профессиональная гигиена в детском приёме. Проведена визуализация налета двухцветным индикатором, проведена беседа с ребенком и родителями по технике чистки. Зубы очищены вращающейся мягкой щеткой с пастой без абразива. Проведена глубокая реминерализирующая терапия гелем с биодоступным кальцием в индивидуальных каппах на 5 минут. Даны рекомендации по домашнему уходу.",
	},
	{
		id: "fluoridation",
		title: "Глубокое фторирование эмали",
		description: "Аппликационное насыщение твердых тканей фторидами и кальцием для снятия гиперестезии шеек зубов.",
		durationMinutes: 20,
		primaryService: { code: "A11.07.012", title: "Глубокое фторирование твердых тканей зубов (все зубы)", priceRub: 2200, priceKopecks: 220000 },
		consumables: ["Двухкомпонентный эмаль-герметизирующий ликвид", "Аппликационные микробраши", "Ватные валики и ретрактор"],
		clinicalDiaryTemplate: "Проведена процедура глубокого фторирования твердых тканей зубов. Поверхности зубов высушены теплым воздухом, изолированы от слюны. Нанесен эмаль-герметизирующий ликвид №1, затем препарат гидроокиси кальция-меди №2. Произошла микрокристаллизация фтористого кальция в порах эмали. Рекомендовано не принимать пищу в течение 2 часов.",
	},
];

export interface HomeCarePlan {
	readonly id: "standard" | "perio" | "ortho";
	readonly label: string;
	readonly description: string;
	readonly toothbrush: string;
	readonly monotuft: string;
	readonly interdental: string;
	readonly toothpaste: string;
	readonly irrigator: string;
	readonly recallMonths: number;
	readonly clinicalAdvice: string;
}

export const HOME_CARE_PLANS: readonly [HomeCarePlan, ...HomeCarePlan[]] = [
	{
		id: "standard",
		label: "Стандартный уход",
		description: "Профилактика кариеса и поддержание здоровья эмали у взрослых без патологии пародонта.",
		toothbrush: "Мягкая зубная щетка с густой щетиной (чистка выметающими движениями 2 раза в день по 2-3 мин)",
		monotuft: "Монопучковая щетка для пришеечной зоны моляров",
		interdental: "Межзубные ершики 0.6–0.8 мм ежедневно перед сном",
		toothpaste: "Низкоабразивная паста с фторидами 1450 ppm (RDA < 50)",
		irrigator: "Ирригатор полости рта на мощности 3-4 после вечерней чистки",
		recallMonths: 6,
		clinicalAdvice: "Исключить горизонтальные пилящие движения щеткой во избежание клиновидных дефектов.",
	},
	{
		id: "perio",
		label: "При пародонтите и кровоточивости",
		description: "Атравматичный бережный уход при воспалении десны и оголении шеек зубов.",
		toothbrush: "Сверхмягкая щетина с атравматичным закругленным кончиком",
		monotuft: "Монопучковая щетка с изогнутой шейкой для бережной очистки обнаженных шеек корней",
		interdental: "Калиброванные пародонтологические ершики 0.7–1.1 мм",
		toothpaste: "Пародонтологическая паста с гидроксиапатитом (RDA < 40) без жестких абразивов",
		irrigator: "Ирригатор с пародонтологической насадкой на минимальном давлении (режим 1-2)",
		recallMonths: 3,
		clinicalAdvice: "Не используйте жесткие щетки и деревянные зубочистки. Контроль карманов через 3 месяца.",
	},
	{
		id: "ortho",
		label: "С брекетами и элайнерами",
		description: "Специализированная гигиена при наличии ортодонтических конструкций и ретейнеров.",
		toothbrush: "Ортодонтическая зубная щетка с V-образным углублением под дугу",
		monotuft: "Монопучковая зубная щетка (точечная чистка брекетов и ретейнеров)",
		interdental: "Ортодонтический суперфлосс и ершики увеличенного калибра 1.1–1.4 мм",
		toothpaste: "Паста с гидроксиапатитом и энзимами (RDA < 50) для защиты от деминерализации",
		irrigator: "Ирригатор с ортодонтической насадкой после каждого приема пищи",
		recallMonths: 3,
		clinicalAdvice: "Использовать индикатор налета 1 раз в неделю для самоконтроля качества очистки.",
	},
];

export function resolveHygieneOrganizationId(overrideOrgId?: string | undefined): string | null {
	const scoped = resolveActiveOfflineOrgScope(overrideOrgId);
	return scoped !== UNSCOPED_OFFLINE_ORG_SCOPE ? scoped : null;
}

export async function deductWarehouseHygieneConsumables(options: {
	readonly organizationId?: string | undefined;
	readonly visitId?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly protocolTitle?: string | undefined;
	readonly idempotencyKey?: string | undefined;
}): Promise<boolean> {
	const orgId = resolveHygieneOrganizationId(options.organizationId);
	if (!orgId) {
		clientLogger.warn("Skipped warehouse deduction: organizationId is missing", undefined, { module: "hygieneCatalogData" });
		showToast("Склад: расходники гигиены учтены в карте приёма (организация не определена)", "info", 2500);
		return false;
	}
	try {
		const trimmedDoctor = options.doctorName?.trim() ?? "";
		const trimmedProtocol = options.protocolTitle?.trim() || "Комплекс";
		const doctorNotePart = trimmedDoctor ? ` [Врач: ${trimmedDoctor}]` : "";
		const response = await apiQuickWriteoffVisitBundle(
			{
				organizationId: orgId,
				getHeaders: (extra) => denteClinicalMutationHeaders(extra),
			},
			"hygiene",
			{
				...(options.visitId !== undefined ? { visitId: options.visitId } : {}),
				notes: `Профгигиена: ${trimmedProtocol}${doctorNotePart}`,
				idempotencyKey: options.idempotencyKey ?? generateUuidV7(),
			},
		);
		if (response.ok) {
			const data: unknown = unwrapApiEnvelope(await response.json());
			const record = isPlainRecord(data) ? data : null;
			const deductedItems = record && Array.isArray(record.deductedItems) ? record.deductedItems : null;
			const isOverdraft = record ? record.isOverdraft === true : false;
			const countSuffix = deductedItems !== null ? ` (${deductedItems.length} поз.)` : "";
			const overdraftSuffix = isOverdraft ? ", списание прошло в минус" : "";
			if (typeof window !== "undefined" && typeof CustomEvent !== "undefined") {
				emitClinicEvent("inventory:updated", {
					type: "quick-writeoff-visit-bundle",
					visitType: "hygiene",
					...(deductedItems !== null ? { deductedItems } : {}),
				});
			}
			showToast(`Склад: списан комплект профгигиены${countSuffix}${overdraftSuffix}`, "success", 3000);
			return true;
		}
		clientLogger.warn("Warehouse deduction responded with non-OK status", { status: response.status }, { module: "hygieneCatalogData" });
		showToast(`Не удалось списать комплект профгигиены со склада (${response.status})`, "error", 3500);
		return false;
	} catch (err) {
		clientLogger.warn("Warehouse deduction network failure", err, { module: "hygieneCatalogData" });
		showToast("Сетевая ошибка при списании расходников гигиены", "error", 3500);
		return false;
	}
}

export function dispatchHygieneInvoiceAndServices(protocol: CleaningProtocol): void {
	const primaryPriceKopecks = protocol.primaryService.priceKopecks ?? rublesToKopecks(protocol.primaryService.priceRub);
	const primaryService = {
		code: protocol.primaryService.code,
		name: protocol.primaryService.title,
		title: protocol.primaryService.title,
		price: protocol.primaryService.priceRub,
		priceRub: protocol.primaryService.priceRub,
		priceKopecks: primaryPriceKopecks,
		amountKopecks: primaryPriceKopecks,
		quantity: 1,
		category: "hygiene",
	};
	emitClinicEvent("estimate:add-service", primaryService);
	emitClinicEvent("billing:add-services-to-invoice", { ...primaryService, service: primaryService, services: [primaryService] });

	if (protocol.additionalServices) {
		for (const addSvc of protocol.additionalServices) {
			const extraPriceKopecks = addSvc.priceKopecks ?? rublesToKopecks(addSvc.priceRub);
			const extra = {
				code: addSvc.code,
				name: addSvc.title,
				title: addSvc.title,
				price: addSvc.priceRub,
				priceRub: addSvc.priceRub,
				priceKopecks: extraPriceKopecks,
				amountKopecks: extraPriceKopecks,
				quantity: 1,
				category: "hygiene",
			};
			emitClinicEvent("estimate:add-service", extra);
			emitClinicEvent("billing:add-services-to-invoice", { ...extra, service: extra, services: [extra] });
		}
	}
}

export function computeMeasuredOhiSOrNull(
	teeth: Readonly<Record<number, { debris?: number | undefined; calculus?: number | undefined }>>,
): HygieneOhiSDisplayState {
	const hasMeasurement = CANONICAL_OHI_S_TEETH.some((t) => {
		const rec = teeth[t.toothNumber];
		return (
			(typeof rec?.debris === "number" && Number.isFinite(rec.debris)) ||
			(typeof rec?.calculus === "number" && Number.isFinite(rec.calculus))
		);
	});
	if (!hasMeasurement) return UNMEASURED_OHI_S_STATE;

	const sharedInput: Record<number, { debrisScore?: number | undefined; calculusScore?: number | undefined }> = {};
	for (const t of CANONICAL_OHI_S_TEETH) {
		const rec = teeth[t.toothNumber];
		if (!rec) continue;
		const debrisVal = typeof rec.debris === "number" && Number.isFinite(rec.debris) ? rec.debris : undefined;
		const calculusVal = typeof rec.calculus === "number" && Number.isFinite(rec.calculus) ? rec.calculus : undefined;
		if (debrisVal !== undefined || calculusVal !== undefined) {
			sharedInput[t.toothNumber] = {
				...(debrisVal !== undefined ? { debrisScore: debrisVal } : {}),
				...(calculusVal !== undefined ? { calculusScore: calculusVal } : {}),
			};
		}
	}
	const sharedResult = calculateOhiSScore(sharedInput);
	if (sharedResult.totalScore === null || sharedResult.debrisScore === null || sharedResult.calculusScore === null) {
		return UNMEASURED_OHI_S_STATE;
	}
	return computeCanonicalOhiSFromScores(sharedResult.totalScore, sharedResult.debrisScore, sharedResult.calculusScore);
}

function computeCanonicalOhiSFromScores(
	score: number,
	debrisAvg: number,
	calculusAvg: number,
): OhiSPreset {
	let id: OhiSLevel = "ideal";
	let label = "Идеальная (0.0)";
	let statusDescription = "Зубной налет и камень отсутствуют, десна интактная (норма ВОЗ).";
	let colorHex = "#0f766e";
	let badgeClass = "bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--teal-border)]";

	if (score === 0.0) {
		id = "ideal";
		label = "Идеальная (0.0)";
		statusDescription = "Зубной налет и камень отсутствуют, десна интактная (норма ВОЗ).";
		colorHex = "#0f766e";
		badgeClass = "bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--teal-border)]";
	} else if (score <= 1.2) {
		id = "fair";
		label = `Хорошая (${score.toFixed(1)})`;
		statusDescription = "Незначительный мягкий налет, наддесневой камень минимален.";
		colorHex = "#0ea5e9";
		badgeClass = "bg-[var(--info-bg)] text-[var(--info-fg)] border-[var(--info-fg)]/30";
	} else if (score <= 3.0) {
		id = "poor";
		label = `Удовлетворительная (${score.toFixed(1)})`;
		statusDescription = "Умеренный зубной налет до 1/2 коронки, наддесневой зубной камень.";
		colorHex = "#f59e0b";
		badgeClass = "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]";
	} else {
		id = "severe";
		label = `Неудовлетворительная (${score.toFixed(1)})`;
		statusDescription = "Обильный зубной налет, массивный над- и поддесневой камень.";
		colorHex = "#ef4444";
		badgeClass = "bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)]";
	}

	return {
		id,
		score,
		debris: debrisAvg,
		calculus: calculusAvg,
		label,
		statusDescription,
		colorHex,
		badgeClass,
		ratingText: `OHI-S: ${score.toFixed(1)} (${label})`,
	};
}

export interface CommitHygieneProtocolParams {
	readonly ohiS: HygieneOhiSDisplayState;
	readonly protocol?: CleaningProtocol | undefined;
	readonly cleaningProtocol?: CleaningProtocol | undefined;
	readonly carePlan?: HomeCarePlan | undefined;
	readonly homeCarePlan?: HomeCarePlan | undefined;
	readonly patientName?: string | undefined;
	readonly patientId?: string | undefined;
	readonly visitId?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly customNotes?: string | undefined;
	readonly warehouseIdempotencyKey?: string | undefined;
}

export function commitHygieneVisitProtocol(params: CommitHygieneProtocolParams): void {
	const activeProtocol = params.protocol ?? params.cleaningProtocol ?? CLEANING_PROTOCOLS[0];
	const activeCarePlan = params.carePlan ?? params.homeCarePlan ?? HOME_CARE_PLANS[0];

	const ohiSData = params.ohiS.score !== null
		? {
			ohi_s: params.ohiS.score,
			debris: params.ohiS.debris,
			calculus: params.ohiS.calculus,
			date: new Date().toISOString(),
		}
		: null;
	const ohiSLine = params.ohiS.score !== null
		? `• Индекс гигиены Грина-Вермиллиона OHI-S: ${params.ohiS.score} (${params.ohiS.label}).`
		: "• Индекс гигиены Грина-Вермиллиона OHI-S: не измерено.";
	const fullSoapText = [
		ohiSLine,
		`• Статус полости рта: ${params.ohiS.statusDescription}`,
		`• Проведённая процедура: ${activeProtocol.title}. ${activeProtocol.clinicalDiaryTemplate}`,
		`• Рекомендован домашний уход (${activeCarePlan.label}): щетка ${activeCarePlan.toothbrush}; ${activeCarePlan.monotuft}; ${activeCarePlan.interdental}; паста ${activeCarePlan.toothpaste}; ${activeCarePlan.irrigator}. Контрольный осмотр через ${activeCarePlan.recallMonths} мес.`,
		params.customNotes ? `• Особые отметки: ${params.customNotes}` : "",
	].filter(Boolean).join("\n");

	useVisitStore.getState().setVisitNoteForm((prev) => ({
		...prev,
		objectiveStatus: prev.objectiveStatus ? `${prev.objectiveStatus}\n\n${fullSoapText}` : fullSoapText,
		...(ohiSData !== null ? { hygieneIndices: ohiSData } : {}),
	}));
	emitClinicEvent("soap:apply-protocol", {
			soap: { objectiveStatus: fullSoapText },
			objectiveStatus: fullSoapText,
			mode: "smart_append",
		});

	dispatchHygieneInvoiceAndServices(activeProtocol);
	void deductWarehouseHygieneConsumables({
		visitId: params.visitId,
		doctorName: params.doctorName,
		protocolTitle: activeProtocol.title,
		idempotencyKey: params.warehouseIdempotencyKey,
	});
	showToast("✓ Протокол гигиены записан в карту приёма и кассу", "success", 3500);
}

export function printHtmlViaIframe(htmlContent: string): void {
	DentePrintEngine.printHtml(htmlContent, {
		iframeId: "dente-hygiene-print-iframe",
		title: "Памятка гигиены полости рта",
	});
}

export function buildHygieneHomeCareMemoHtml(params: {
	readonly patientName: string;
	readonly doctorName: string;
	readonly carePlan: HomeCarePlan;
	readonly ohiS: HygieneOhiSDisplayState;
}): string {
	const cleanPatientName = params.patientName.trim();
	const cleanDoctorName = params.doctorName.trim();
	const safePatientName = escapeHtml(cleanPatientName);
	const safeDoctorName = escapeHtml(cleanDoctorName);
	const safeOhiSScore = params.ohiS.score !== null ? escapeHtml(params.ohiS.score) : "не измерено";
	const safeOhiSLabel = escapeHtml(params.ohiS.label);
	const safeOhiSDescription = escapeHtml(params.ohiS.statusDescription);
	const safeToothbrush = escapeHtml(params.carePlan.toothbrush);
	const safeMonotuft = escapeHtml(params.carePlan.monotuft);
	const safeInterdental = escapeHtml(params.carePlan.interdental);
	const safeToothpaste = escapeHtml(params.carePlan.toothpaste);
	const safeIrrigator = escapeHtml(params.carePlan.irrigator);
	const safeClinicalAdvice = escapeHtml(params.carePlan.clinicalAdvice);
	const safeRecallMonths = escapeHtml(params.carePlan.recallMonths);
	const safeDate = escapeHtml(new Date().toLocaleDateString("ru-RU"));
	return `
		<!DOCTYPE html>
		<html lang="ru">
		<head>
			<meta charset="utf-8" />
			<title>${safePatientName ? `Памятка домашнего ухода — ${safePatientName}` : "Памятка домашнего ухода"}</title>
			<style>
				@page { size: A4 portrait; margin: 15mm; }
				body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; font-size: 11pt; line-height: 1.5; color: #111827; margin: 0; padding: 10px; }
				.header { border-bottom: 2px solid #115e59; padding-bottom: 8px; margin-bottom: 16px; display: flex; justify-content: space-between; }
				.logo { font-size: 16pt; font-weight: 800; color: #115e59; }
				.sub { font-size: 9pt; color: #475569; }
				h1 { font-size: 13pt; margin: 0 0 12px 0; color: #111827; }
				.score-box { background: #f0fdfa; border: 1px solid #ccfbf1; padding: 10px; border-radius: 8px; margin-bottom: 16px; }
				.item { margin-bottom: 10px; padding-bottom: 8px; border-bottom: 1px dashed #e2e8f0; }
				.item-title { font-size: 9pt; font-weight: 700; color: #115e59; }
				.item-desc { font-size: 10pt; }
				.footer { margin-top: 24px; font-size: 9pt; color: #94a3b8; border-top: 1px solid #e2e8f0; padding-top: 8px; }
			</style>
		</head>
		<body>
			<div class="header">
				<div><div class="logo">DENTE Clinic</div><div class="sub">Персональная карта домашнего ухода</div></div>
				<div style="text-align: right; font-size: 9pt;">${safePatientName ? `<div><strong>Пациент:</strong> ${safePatientName}</div>` : ""}<div><strong>Дата:</strong> ${safeDate}</div></div>
			</div>
			<h1>Рекомендации по индивидуальной гигиене</h1>
			<div class="score-box"><strong>Текущий индекс гигиены OHI-S:</strong> ${safeOhiSScore} — ${safeOhiSLabel}<br/><span style="font-size: 9pt; color: #475569;">${safeOhiSDescription}</span></div>
			<div class="item"><div class="item-title">1. Основная зубная щетка</div><div class="item-desc">${safeToothbrush}</div></div>
			<div class="item"><div class="item-title">2. Монопучковая щетка</div><div class="item-desc">${safeMonotuft}</div></div>
			<div class="item"><div class="item-title">3. Межзубные ершики и флосс</div><div class="item-desc">${safeInterdental}</div></div>
			<div class="item"><div class="item-title">4. Зубная паста и реминерализация</div><div class="item-desc">${safeToothpaste}</div></div>
			<div class="item"><div class="item-title">5. Ирригатор полости рта</div><div class="item-desc">${safeIrrigator}</div></div>
			<div class="item"><div class="item-title">6. Клинические советы</div><div class="item-desc">${safeClinicalAdvice}</div></div>
			<div class="footer">DENTE Dental CRM • Контрольный осмотр через ${safeRecallMonths} месяцев.${safeDoctorName ? ` Врач: ${safeDoctorName}` : ""}</div>
		</body>
		</html>
	`;
}

export function printHygieneHomeCareMemo(params: {
	readonly patientName: string;
	readonly doctorName: string;
	readonly carePlan: HomeCarePlan;
	readonly ohiS: HygieneOhiSDisplayState;
}): void {
	if (typeof window === "undefined") return;
	printHtmlViaIframe(buildHygieneHomeCareMemoHtml(params));
}
