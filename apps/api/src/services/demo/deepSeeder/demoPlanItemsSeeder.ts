/**
 * demoPlanItemsSeeder.ts — Идемпотентный сидер позиций планов лечения
 * (`treatment_plan_items_new`) для всех 8 демо-планов (primary + 7 планов воронки).
 *
 * Инварианты:
 * - Сумма `SUM(priceKopecks * quantity - discountKopecks)` каждой сметы строго равна
 *   `treatment_plans.total_price_kopecks` (чистая целочисленная BigInt-арифметика).
 * - Legacy numeric(12,2) поля `price`/`discount` формируются только через `formatKopecksToRubles`
 *   (0 float `/ 100`).
 * - Идемпотентность: вставляет позиции ТОЛЬКО для планов, у которых 0 строк в `treatment_plan_items_new`.
 *   Существующие позиции никогда не перезаписываются и не дублируются.
 * - Связывает `treatment_items.treatment_plan_item_id` для канонического демо-контура (если NULL),
 *   чтобы `loadTreatmentPlansForPatient` отдавал реальный прогресс выполнения позиций.
 */

import { formatKopecksToRubles } from "@dental/shared";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import {
	serviceCatalogItems,
	treatmentItems,
	treatmentPlanItemsNew,
	treatmentPlanStages,
} from "../../../db/schema.js";
import {
	type DbTx,
	DEMO_SHOWCASE_ORG_ID,
	DEMO_TREATMENT_ITEM_1_ID,
	DEMO_TREATMENT_ITEM_2_ID,
	DEMO_TREATMENT_ITEM_3_ID,
	DEMO_TREATMENT_ITEM_4_ID,
	DEMO_TREATMENT_ITEM_5_ID,
	DEMO_TREATMENT_ITEM_6_ID,
} from "./types.js";

export const PRIMARY_DEMO_PLAN_TITLE = "Комплексный план санации полости рта";
export const PRIMARY_DEMO_PLAN_TOTAL_KOPECKS = 1_850_000n;

interface DemoPlanLineItemSpec {
	readonly seq: number;
	readonly toothNumber: number | null;
	readonly serviceCode: string;
	readonly name: string;
	readonly quantity: number;
	readonly unitPriceKopecks: bigint;
	readonly discountKopecks?: bigint | undefined;
	readonly phase: number;
}

export interface DemoPlanItemsTarget {
	readonly planId: string;
	readonly doctorId: string;
	readonly expectedTotalKopecks: bigint;
	readonly items: readonly DemoPlanLineItemSpec[];
}

function planItemUuid(isCanonical: boolean, seq: number): string | undefined {
	if (!isCanonical) return undefined;
	return `01a00000-0000-0000-100c-${String(seq).padStart(12, "0")}`;
}

export const PRIMARY_DEMO_PLAN_ITEMS: readonly DemoPlanLineItemSpec[] = [
	{
		seq: 1,
		toothNumber: 16,
		serviceCode: "B01.065.001",
		name: "Прием (осмотр, консультация) врача-стоматолога терапевта первичный",
		quantity: 1,
		unitPriceKopecks: 150_000n,
		phase: 1,
	},
	{
		seq: 2,
		toothNumber: 16,
		serviceCode: "B01.003.004.005",
		name: "Инфильтрационная анестезия",
		quantity: 1,
		unitPriceKopecks: 95_000n,
		phase: 1,
	},
	{
		seq: 3,
		toothNumber: 16,
		serviceCode: "A16.07.002",
		name: "Изоляция операционного поля (наложение коффердама / раббердама)",
		quantity: 1,
		unitPriceKopecks: 65_000n,
		phase: 1,
	},
	{
		seq: 4,
		toothNumber: 16,
		serviceCode: "A16.07.002.010",
		name: "Восстановление зуба пломбой (светоотверждаемый наногибридный композит)",
		quantity: 1,
		unitPriceKopecks: 350_000n,
		phase: 1,
	},
	{
		seq: 5,
		toothNumber: 36,
		serviceCode: "A16.07.030",
		name: "Инструментальная и медикаментозная обработка корневого канала",
		quantity: 1,
		unitPriceKopecks: 550_000n,
		phase: 2,
	},
	{
		seq: 6,
		toothNumber: 36,
		serviceCode: "A16.07.008",
		name: "Пломбирование корневого канала гуттаперчей методом латеральной компакции",
		quantity: 1,
		unitPriceKopecks: 640_000n,
		phase: 2,
	},
];

export const HISTORY_DEMO_PLAN_ITEMS_BY_SEQ: Readonly<Record<number, readonly DemoPlanLineItemSpec[]>> = {
	// Plan 1: 54 000 ₽ (5 400 000 kop) — Терапевтическая санация и эндодонтия (Оптимум)
	1: [
		{ seq: 7, toothNumber: 36, serviceCode: "A16.07.008.002", name: "Эндодонтическое лечение корневых каналов", quantity: 1, unitPriceKopecks: 1_450_000n, phase: 1 },
		{ seq: 8, toothNumber: 36, serviceCode: "A16.07.002.010", name: "Восстановление зуба пломбой с фотополимеризацией", quantity: 1, unitPriceKopecks: 1_150_000n, phase: 1 },
		{ seq: 9, toothNumber: 16, serviceCode: "A16.07.002.010", name: "Восстановление жевательного зуба пломбой", quantity: 1, unitPriceKopecks: 1_050_000n, phase: 2 },
		{ seq: 10, toothNumber: 24, serviceCode: "A16.07.002", name: "Реставрация контактного пункта и фиссур", quantity: 1, unitPriceKopecks: 980_000n, phase: 2 },
		{ seq: 11, toothNumber: null, serviceCode: "A16.07.051", name: "Комплексная профессиональная гигиена полости рта", quantity: 1, unitPriceKopecks: 770_000n, phase: 2 },
	],
	// Plan 2: 142 000 ₽ (14 200 000 kop) — Эстетическое протезирование диоксидом циркония (Премиум)
	2: [
		{ seq: 12, toothNumber: 11, serviceCode: "A16.07.004", name: "Коронка из диоксида циркония на центральный резец", quantity: 1, unitPriceKopecks: 3_400_000n, phase: 1 },
		{ seq: 13, toothNumber: 21, serviceCode: "A16.07.004", name: "Коронка из диоксида циркония на центральный резец", quantity: 1, unitPriceKopecks: 3_400_000n, phase: 1 },
		{ seq: 14, toothNumber: 12, serviceCode: "A16.07.004.001", name: "Керамический винир с индивидуальной характеристикой", quantity: 1, unitPriceKopecks: 3_200_000n, phase: 2 },
		{ seq: 15, toothNumber: 22, serviceCode: "A16.07.004.001", name: "Керамический винир с индивидуальной характеристикой", quantity: 1, unitPriceKopecks: 3_200_000n, phase: 2 },
		{ seq: 16, toothNumber: null, serviceCode: "A06.07.013", name: "Диагностическое моделирование и снятие оптических слепков", quantity: 1, unitPriceKopecks: 1_000_000n, phase: 1 },
	],
	// Plan 3: 185 000 ₽ (18 500 000 kop) — Дентальная имплантация и синус-лифтинг (Премиум)
	3: [
		{ seq: 17, toothNumber: 46, serviceCode: "A16.07.054", name: "Внутрикостная дентальная имплантация", quantity: 1, unitPriceKopecks: 4_500_000n, phase: 1 },
		{ seq: 18, toothNumber: 47, serviceCode: "A16.07.054", name: "Внутрикостная дентальная имплантация", quantity: 1, unitPriceKopecks: 4_500_000n, phase: 1 },
		{ seq: 19, toothNumber: 16, serviceCode: "A16.07.055", name: "Открытый синус-лифтинг и костная пластика", quantity: 1, unitPriceKopecks: 3_800_000n, phase: 1 },
		{ seq: 20, toothNumber: 46, serviceCode: "A16.07.004", name: "Индивидуальный абатмент и коронка на имплантате", quantity: 1, unitPriceKopecks: 2_850_000n, phase: 2 },
		{ seq: 21, toothNumber: 47, serviceCode: "A16.07.004", name: "Индивидуальный абатмент и коронка на имплантате", quantity: 1, unitPriceKopecks: 2_850_000n, phase: 2 },
	],
	// Plan 4: 126 000 ₽ (12 600 000 kop) — Ортодонтическое лечение на элайнерах (Оптимум)
	4: [
		{ seq: 22, toothNumber: null, serviceCode: "A06.07.012", name: "Ортодонтическая диагностика и расчёт снимков", quantity: 1, unitPriceKopecks: 1_200_000n, phase: 1 },
		{ seq: 23, toothNumber: null, serviceCode: "A16.07.048", name: "Комплект прозрачных кап (этап 1, 1–12)", quantity: 1, unitPriceKopecks: 6_800_000n, phase: 1 },
		{ seq: 24, toothNumber: null, serviceCode: "A16.07.047", name: "Контрольные активации и коррекции (4 визита)", quantity: 4, unitPriceKopecks: 900_000n, phase: 2 },
		{ seq: 25, toothNumber: null, serviceCode: "A16.07.047", name: "Ретенционный протокол и фиксация ретейнера", quantity: 1, unitPriceKopecks: 1_000_000n, phase: 3 },
	],
	// Plan 5: 34 000 ₽ (3 400 000 kop) — Профгигиена и реминерализация (Базовый)
	5: [
		{ seq: 26, toothNumber: null, serviceCode: "A16.07.051", name: "Комплексная профессиональная гигиена полости рта", quantity: 1, unitPriceKopecks: 720_000n, phase: 1 },
		{ seq: 27, toothNumber: null, serviceCode: "A16.07.020", name: "Глубокая реминерализация и фторирование", quantity: 1, unitPriceKopecks: 480_000n, phase: 1 },
		{ seq: 28, toothNumber: 24, serviceCode: "A16.07.002.010", name: "Лечение кариеса с восстановлением анатомической формы", quantity: 1, unitPriceKopecks: 1_100_000n, phase: 1 },
		{ seq: 29, toothNumber: 25, serviceCode: "A16.07.002.010", name: "Лечение кариеса с восстановлением контактного пункта", quantity: 1, unitPriceKopecks: 1_100_000n, phase: 1 },
	],
	// Plan 6: 48 000 ₽ (4 800 000 kop) — Комплексная диагностика и восстановление (Базовый)
	6: [
		{ seq: 30, toothNumber: null, serviceCode: "A06.07.013", name: "Компьютерная томография обеих челюстей и разбор", quantity: 1, unitPriceKopecks: 650_000n, phase: 1 },
		{ seq: 31, toothNumber: null, serviceCode: "B01.065.001", name: "Первичная комплексная консультация и фотопротокол", quantity: 1, unitPriceKopecks: 350_000n, phase: 1 },
		{ seq: 32, toothNumber: 14, serviceCode: "A16.07.002.010", name: "Реставрация премоляра фотополимером", quantity: 2, unitPriceKopecks: 1_050_000n, phase: 2 },
		{ seq: 33, toothNumber: null, serviceCode: "A16.07.051", name: "Профессиональная гигиена и обучение уходу", quantity: 1, unitPriceKopecks: 700_000n, phase: 2 },
		{ seq: 34, toothNumber: null, serviceCode: "A16.07.020", name: "Реминерализация и защитная капа", quantity: 1, unitPriceKopecks: 1_000_000n, phase: 2 },
	],
	// Plan 7: 96 000 ₽ (9 600 000 kop) — Тотальная реконструкция окклюзии (Оптимум)
	7: [
		{ seq: 35, toothNumber: null, serviceCode: "A06.07.013", name: "Цифровой протокол и восковое моделирование окклюзии", quantity: 1, unitPriceKopecks: 1_600_000n, phase: 1 },
		{ seq: 36, toothNumber: 16, serviceCode: "A16.07.004", name: "Керамическая накладка для восстановления высоты прикуса", quantity: 2, unitPriceKopecks: 2_400_000n, phase: 2 },
		{ seq: 37, toothNumber: 36, serviceCode: "A16.07.004", name: "Временная и постоянная окклюзионная стабилизация", quantity: 1, unitPriceKopecks: 3_200_000n, phase: 2 },
	],
};

function computeItemsTotalKopecks(items: readonly DemoPlanLineItemSpec[]): bigint {
	let total = 0n;
	for (const item of items) {
		const disc = item.discountKopecks ?? 0n;
		total += item.unitPriceKopecks * BigInt(item.quantity) - disc;
	}
	return total;
}

const CANONICAL_PRIMARY_TREATMENT_ITEM_IDS = [
	DEMO_TREATMENT_ITEM_1_ID,
	DEMO_TREATMENT_ITEM_2_ID,
	DEMO_TREATMENT_ITEM_3_ID,
	DEMO_TREATMENT_ITEM_4_ID,
	DEMO_TREATMENT_ITEM_5_ID,
	DEMO_TREATMENT_ITEM_6_ID,
] as const;

export async function linkPrimaryDemoTreatmentItemsToPlanItems(
	tx: DbTx,
	organizationId: string,
	planId: string,
): Promise<void> {
	if (organizationId !== DEMO_SHOWCASE_ORG_ID) return;

	const existingPlanItems = await tx
		.select({ id: treatmentPlanItemsNew.id })
		.from(treatmentPlanItemsNew)
		.where(
			and(
				eq(treatmentPlanItemsNew.organizationId, organizationId),
				eq(treatmentPlanItemsNew.planId, planId),
			),
		)
		.orderBy(asc(treatmentPlanItemsNew.createdAt), asc(treatmentPlanItemsNew.id));

	const pairCount = Math.min(CANONICAL_PRIMARY_TREATMENT_ITEM_IDS.length, existingPlanItems.length);
	for (let i = 0; i < pairCount; i++) {
		const treatmentItemId = CANONICAL_PRIMARY_TREATMENT_ITEM_IDS[i];
		const planItemId = existingPlanItems[i]?.id;
		if (!treatmentItemId || !planItemId) continue;
		await tx
			.update(treatmentItems)
			.set({ treatmentPlanItemId: planItemId })
			.where(
				and(
					eq(treatmentItems.organizationId, organizationId),
					eq(treatmentItems.id, treatmentItemId),
					isNull(treatmentItems.treatmentPlanItemId),
				),
			);
	}
}

export async function seedDemoPlanItemsIfMissing(
	tx: DbTx,
	organizationId: string,
	targets: readonly DemoPlanItemsTarget[],
): Promise<number> {
	const activeTargets = targets.filter((t) => t.planId.trim().length > 0 && t.items.length > 0);
	if (activeTargets.length === 0) return 0;

	const isCanonical = organizationId === DEMO_SHOWCASE_ORG_ID;
	const targetPlanIds = activeTargets.map((t) => t.planId);

	// 1. Validate exact sum invariant before touching PG18
	for (const target of activeTargets) {
		const computed = computeItemsTotalKopecks(target.items);
		if (computed !== target.expectedTotalKopecks) {
			throw new Error(
				`Demo plan ${target.planId} items sum mismatch: computed=${computed} expected=${target.expectedTotalKopecks}`,
			);
		}
	}

	// 2. Skip plans that already have rows in treatment_plan_items_new (idempotent & non-destructive)
	const existingPlanItemRows = await tx
		.select({ planId: treatmentPlanItemsNew.planId })
		.from(treatmentPlanItemsNew)
		.where(
			and(
				eq(treatmentPlanItemsNew.organizationId, organizationId),
				inArray(treatmentPlanItemsNew.planId, targetPlanIds),
			),
		);
	const plansWithItems = new Set(existingPlanItemRows.map((r) => r.planId));
	const missingTargets = activeTargets.filter((t) => !plansWithItems.has(t.planId));
	if (missingTargets.length === 0) return 0;

	// 3. Load stages for missing plans in one query
	const missingPlanIds = missingTargets.map((t) => t.planId);
	const stageRows = await tx
		.select({
			id: treatmentPlanStages.id,
			planId: treatmentPlanStages.planId,
			stageOrder: treatmentPlanStages.stageOrder,
		})
		.from(treatmentPlanStages)
		.where(
			and(
				eq(treatmentPlanStages.organizationId, organizationId),
				inArray(treatmentPlanStages.planId, missingPlanIds),
			),
		)
		.orderBy(asc(treatmentPlanStages.stageOrder), asc(treatmentPlanStages.id));

	const primaryStageByPlanId = new Map<string, string>();
	for (const st of stageRows) {
		if (!primaryStageByPlanId.has(st.planId)) {
			primaryStageByPlanId.set(st.planId, st.id);
		}
	}

	// 4. Resolve service catalog IDs by code in one query
	const neededCodes = Array.from(
		new Set(
			missingTargets.flatMap((t) => t.items.map((it) => it.serviceCode.trim().toUpperCase())),
		),
	);
	const catalogIdByCode = new Map<string, string>();
	if (neededCodes.length > 0) {
		const catalogRows = await tx
			.select({
				id: serviceCatalogItems.id,
				code: serviceCatalogItems.code,
			})
			.from(serviceCatalogItems)
			.where(
				and(
					eq(serviceCatalogItems.organizationId, organizationId),
					eq(serviceCatalogItems.isActive, true),
				),
			)
			.orderBy(asc(serviceCatalogItems.code), asc(serviceCatalogItems.id));
		const neededSet = new Set(neededCodes);
		for (const row of catalogRows) {
			const normCode = row.code.trim().toUpperCase();
			if (neededSet.has(normCode) && !catalogIdByCode.has(normCode)) {
				catalogIdByCode.set(normCode, row.id);
			}
		}
	}

	// 5. Build deterministic insert rows
	const rowsToInsert: Array<typeof treatmentPlanItemsNew.$inferInsert> = [];
	const baseTimeMs = Date.now() - 10_000;
	for (const target of missingTargets) {
		const stageId = primaryStageByPlanId.get(target.planId) ?? null;
		for (let idx = 0; idx < target.items.length; idx++) {
			const spec = target.items[idx];
			if (!spec) continue;
			const id = planItemUuid(isCanonical, spec.seq);
			const discKop = spec.discountKopecks ?? 0n;
			const normCode = spec.serviceCode.trim().toUpperCase();
			const priceId = catalogIdByCode.get(normCode) ?? spec.serviceCode;
			rowsToInsert.push({
				...(id ? { id } : {}),
				organizationId,
				planId: target.planId,
				stageId,
				toothNumber: spec.toothNumber,
				priceId,
				name: spec.name,
				quantity: spec.quantity,
				price: formatKopecksToRubles(spec.unitPriceKopecks),
				discount: formatKopecksToRubles(discKop),
				priceKopecks: spec.unitPriceKopecks,
				discountKopecks: discKop,
				phase: spec.phase,
				isBundle: false,
				commissionAmount: "0.00",
				commissionKopecks: 0n,
				doctorId: target.doctorId,
				createdAt: new Date(baseTimeMs + spec.seq * 10),
			});
		}
	}

	if (rowsToInsert.length === 0) return 0;

	const inserted = await tx
		.insert(treatmentPlanItemsNew)
		.values(rowsToInsert)
		.onConflictDoNothing()
		.returning({ id: treatmentPlanItemsNew.id });

	return inserted.length;
}
