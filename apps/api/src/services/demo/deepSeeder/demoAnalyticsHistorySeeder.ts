/**
 * demoAnalyticsHistorySeeder.ts — Детерминированная 60-дневная клиническая и финансовая история
 * для демонстрационной клиники DENTE CRM (HM-02, HM-18).
 *
 * Засевает строго реальные таблицы PG18 (целые *Kopecks BIGINT, таймзона клиники):
 * - ставки комиссий для всех 5 врачей;
 * - 6 планов лечения по всем 3 тарифам (basic/optimum/premium) и статусам воронки куратора;
 * - ~60 дней будничного расписания по 3 креслам (загрузка ~60–81% + неявки/отмены для теплокарты);
 * - визиты, выполненные позиции (с привязкой к treatmentPlanId), счета и оплаты (card/cash/online/family_wallet/split + 2 возврата);
 * - операционные расходы (cash_operations expense), заказы ЗТЛ с labCostKopecks, списания склада и ведомости ЗП.
 */

import {
	basisPointsFromPercent,
	formatKopecksToRubles,
	percentageOfKopecksBigInt,
	resolveValidIanaTimeZone,
	todayDateKeyInTimeZone,
	wallClockToUtcInTimeZone,
} from "@dental/shared";
import { and, asc, eq, ilike, inArray, isNull, or } from "drizzle-orm";
import {
	appointments,
	cashBoxes,
	cashOperations,
	doctorCommissions,
	doctorPayrollStatements,
	doctorShiftRosters,
	inventoryItems,
	inventoryTransactions,
	labOrders,
	patientInvoices,
	payments,
	serviceCatalogItems,
	treatmentItems,
	treatmentPlans,
	treatmentPlanStages,
	users,
	visits,
	warehouses,
} from "../../../db/schema.js";
import { clinicTimeZone } from "../../reports/managerReports/timezone.js";
import {
	HISTORY_DEMO_PLAN_ITEMS_BY_SEQ,
	seedDemoPlanItemsIfMissing,
} from "./demoPlanItemsSeeder.js";
import {
	type DbTx,
	DEMO_DOCTOR_2_ID,
	DEMO_OWNER_ID,
	DEMO_SHOWCASE_ORG_ID,
} from "./types.js";

export interface SeedDemoAnalyticsHistoryParams {
	readonly organizationId: string;
	readonly p0Id: string;
	readonly p1Id: string;
	readonly p2Id: string;
	readonly p3Id: string;
	readonly doctorUserId: string;
	readonly orthopedistUserId: string;
	readonly surgeonUserId: string;
	readonly orthodontistUserId?: string | undefined;
	readonly ownerUserId?: string | undefined;
	readonly primaryChairId: string;
	readonly chair2Id: string;
	readonly chair3Id: string;
	readonly primaryPlanId?: string | undefined;
}

export interface DemoAnalyticsHistorySeedSummary {
	readonly appointmentsAdded: number;
	readonly visitsAdded: number;
	readonly paymentsAdded: number;
	readonly expensesAdded: number;
	readonly plansAdded: number;
}

function histUuid(isCanonical: boolean, groupHex4: string, seq: number): string | undefined {
	if (!isCanonical) return undefined;
	return `01a00000-0000-0000-${groupHex4}-${String(seq).padStart(12, "0")}`;
}

function shiftIsoDay(isoDate: string, deltaDays: number): string {
	const [yStr, mStr, dStr] = isoDate.split("-");
	const dt = new Date(Date.UTC(Number(yStr), Number(mStr) - 1, Number(dStr) + deltaDays));
	const y = dt.getUTCFullYear();
	const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
	const d = String(dt.getUTCDate()).padStart(2, "0");
	return `${y}-${m}-${d}`;
}

function isoWeekday(isoDate: string): number {
	const [yStr, mStr, dStr] = isoDate.split("-");
	return new Date(Date.UTC(Number(yStr), Number(mStr) - 1, Number(dStr))).getUTCDay();
}

function prevMonthPeriodKey(isoDate: string): string {
	const [yStr, mStr] = isoDate.split("-");
	const dt = new Date(Date.UTC(Number(yStr), Number(mStr) - 2, 1));
	return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
}

function utcAt(dateIso: string, hh: number, mm: number, tz: string): Date {
	return wallClockToUtcInTimeZone(dateIso, hh, mm, tz) ?? new Date(`${dateIso}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00Z`);
}

interface CatalogPick {
	readonly id: string | null;
	readonly title: string;
	readonly priceKopecks: number;
	readonly diagnosis: string;
}

function pickCatalogService(
	rows: ReadonlyArray<{ id: string; code: string | null; title: string; priceKopecks: bigint | number | null; basePriceKopecks: bigint | number | null }>,
	preferredCodes: readonly string[],
	fallbackTitle: string,
	fallbackKopecks: number,
	diagnosis: string,
): CatalogPick {
	for (const code of preferredCodes) {
		const matches = rows.filter((r) => r.code === code);
		if (matches.length === 0) continue;
		const hit =
			matches.find((r) => {
				const base = Number(r.basePriceKopecks ?? 0);
				const price = Number(r.priceKopecks ?? 0);
				return base > 0 && base === price;
			}) ??
			matches.find((r) => Number(r.basePriceKopecks ?? 0) > 0) ??
			matches[0];
		if (!hit) continue;
		const baseKop = Number(hit.basePriceKopecks ?? 0);
		const priceKop = Number(hit.priceKopecks ?? 0);
		const kop = baseKop > 0 ? baseKop : priceKop;
		return {
			id: hit.id,
			title: hit.title,
			priceKopecks: kop > 0 ? kop : fallbackKopecks,
			diagnosis,
		};
	}
	return { id: null, title: fallbackTitle, priceKopecks: fallbackKopecks, diagnosis };
}

export async function seedDemoAnalyticsHistory(
	tx: DbTx,
	params: SeedDemoAnalyticsHistoryParams,
): Promise<DemoAnalyticsHistorySeedSummary> {
	const {
		organizationId,
		p0Id,
		p1Id,
		p2Id,
		p3Id,
		doctorUserId,
		orthopedistUserId,
		surgeonUserId,
		primaryChairId,
		chair2Id,
		chair3Id,
	} = params;

	const isCanonical = organizationId === DEMO_SHOWCASE_ORG_ID;
	const orthodontistUserId = params.orthodontistUserId ?? (isCanonical ? DEMO_DOCTOR_2_ID : doctorUserId);
	const ownerUserId = params.ownerUserId ?? (isCanonical ? DEMO_OWNER_ID : doctorUserId);

	const resolvedTz = resolveValidIanaTimeZone(await clinicTimeZone(organizationId, tx));
	const todayIso = todayDateKeyInTimeZone(resolvedTz);
	const patientIds = [p0Id, p1Id, p2Id, p3Id] as const;

	// 1. Комиссии для ортодонта и главврача/владельца (терапевт/ортопед/хирург уже засеяны)
	const extraCommissions: Array<typeof doctorCommissions.$inferInsert> = [];
	if (orthodontistUserId !== doctorUserId) {
		extraCommissions.push({
			organizationId,
			userId: orthodontistUserId,
			doctorId: orthodontistUserId,
			specialty: "orthodontist",
			serviceCategory: "orthodontics",
			commissionPercent: "28.00",
			commissionPct: "28.00",
			materialCostDeductionPct: "10.00",
			labCostDeductionPct: "0.00",
			isActive: true,
			effectiveFrom: utcAt(shiftIsoDay(todayIso, -90), 9, 0, resolvedTz),
		});
	}
	if (ownerUserId !== doctorUserId && ownerUserId !== orthodontistUserId) {
		extraCommissions.push({
			organizationId,
			userId: ownerUserId,
			doctorId: ownerUserId,
			specialty: "therapist",
			serviceCategory: "therapy",
			commissionPercent: "30.00",
			commissionPct: "30.00",
			materialCostDeductionPct: "8.00",
			labCostDeductionPct: "0.00",
			isActive: true,
			effectiveFrom: utcAt(shiftIsoDay(todayIso, -90), 9, 0, resolvedTz),
		});
	}
	if (extraCommissions.length > 0) {
		await tx.insert(doctorCommissions).values(extraCommissions).onConflictDoNothing();
	}

	// 2. Активный справочник услуг для привязки выполненных позиций
	const catalogRows = await tx
		.select({
			id: serviceCatalogItems.id,
			code: serviceCatalogItems.code,
			title: serviceCatalogItems.title,
			priceKopecks: serviceCatalogItems.priceKopecks,
			basePriceKopecks: serviceCatalogItems.basePriceKopecks,
		})
		.from(serviceCatalogItems)
		.where(
			and(
				eq(serviceCatalogItems.organizationId, organizationId),
				eq(serviceCatalogItems.isActive, true),
			),
		)
		.orderBy(asc(serviceCatalogItems.code), asc(serviceCatalogItems.title), asc(serviceCatalogItems.id));

	const svcTherapy = pickCatalogService(catalogRows, ["A16.07.002.010", "A16.07.002"], "Восстановление зуба пломбой с фотополимеризацией", 890000, "K02.1 Кариес дентина");
	const svcEndo = pickCatalogService(catalogRows, ["A16.07.008.002", "A16.07.008"], "Эндодонтическое лечение корневых каналов", 1450000, "K04.0 Пульпит");
	const svcCrown = pickCatalogService(catalogRows, ["A16.07.004", "A16.07.004.001"], "Протезирование зуба коронкой из диоксида циркония", 2850000, "K08.8 Другие уточнённые изменения зубов и их опорного аппарата");
	const svcImplant = pickCatalogService(catalogRows, ["A16.07.054", "A16.07.054.001"], "Внутрикостная дентальная имплантация", 4200000, "K08.1 Потеря зубов вследствие несчастного случая, удаления или локальной периодонтальной болезни");
	const svcOrtho = pickCatalogService(catalogRows, ["A16.07.048", "A16.07.047"], "Ортодонтическая коррекция и активация системы", 1650000, "K07.3 Аномалии положения зубов");
	const svcHygiene = pickCatalogService(catalogRows, ["A16.07.051", "A16.07.020"], "Комплексная профессиональная гигиена полости рта", 720000, "K03.6 Отложения (наросты) на зубах");

	// 3. 6 комплексных планов лечения для воронки куратора (все 3 тира и статусы)
	const planSpecs: ReadonlyArray<{
		seq: number;
		patientId: string;
		doctorId: string;
		title: string;
		status: "Draft" | "Approved" | "Active" | "Completed";
		tier: "basic" | "optimum" | "premium";
		totalKopecks: number;
		daysAgo: number;
		stageName: string;
		stagePct: number;
	}> = [
		{
			seq: 1,
			patientId: p0Id,
			doctorId: doctorUserId,
			title: "Терапевтическая санация и эндодонтия (Оптимум)",
			status: "Completed",
			tier: "optimum",
			totalKopecks: 5400000,
			daysAgo: 28,
			stageName: "Санация и реставрация жевательной группы",
			stagePct: 100,
		},
		{
			seq: 2,
			patientId: p1Id,
			doctorId: orthopedistUserId,
			title: "Эстетическое протезирование диоксидом циркония (Премиум)",
			status: "Completed",
			tier: "premium",
			totalKopecks: 14200000,
			daysAgo: 22,
			stageName: "Фиксация циркониевых коронок 1.1–2.1",
			stagePct: 100,
		},
		{
			seq: 3,
			patientId: p3Id,
			doctorId: surgeonUserId,
			title: "Дентальная имплантация и синус-лифтинг (Премиум)",
			status: "Active",
			tier: "premium",
			totalKopecks: 18500000,
			daysAgo: 15,
			stageName: "Хирургический этап имплантации 4.6",
			stagePct: 55,
		},
		{
			seq: 4,
			patientId: p2Id,
			doctorId: orthodontistUserId,
			title: "Ортодонтическое лечение на элайнерах (Оптимум)",
			status: "Active",
			tier: "optimum",
			totalKopecks: 12600000,
			daysAgo: 11,
			stageName: "Выравнивание зубного ряда, капы 1–12",
			stagePct: 45,
		},
		{
			seq: 5,
			patientId: p1Id,
			doctorId: doctorUserId,
			title: "Профгигиена и реминерализация (Базовый)",
			status: "Approved",
			tier: "basic",
			totalKopecks: 3400000,
			daysAgo: 6,
			stageName: "Профгигиена и лечение кариеса 2.4",
			stagePct: 30,
		},
		{
			seq: 6,
			patientId: p2Id,
			doctorId: ownerUserId,
			title: "Комплексная диагностика и восстановление (Базовый)",
			status: "Draft",
			tier: "basic",
			totalKopecks: 4800000,
			daysAgo: 3,
			stageName: "Согласование сметы и КТ-планирование",
			stagePct: 0,
		},
		{
			seq: 7,
			patientId: p3Id,
			doctorId: orthopedistUserId,
			title: "Тотальная реконструкция окклюзии (Оптимум)",
			status: "Draft",
			tier: "optimum",
			totalKopecks: 9600000,
			daysAgo: 1,
			stageName: "Первичная консультация и фотопротокол",
			stagePct: 0,
		},
	];

	const planInsertRows = planSpecs.map((spec) => {
		const createdAt = utcAt(shiftIsoDay(todayIso, -spec.daysAgo), 11, 0, resolvedTz);
		const id = histUuid(isCanonical, "1001", spec.seq);
		return {
			...(id ? { id } : {}),
			organizationId,
			patientId: spec.patientId,
			doctorId: spec.doctorId,
			title: spec.title,
			name: spec.title,
			status: spec.status,
			alternativeTier: spec.tier,
			totalPrice: formatKopecksToRubles(spec.totalKopecks),
			totalPriceKopecks: BigInt(spec.totalKopecks),
			approvedAt: spec.status === "Draft" ? null : createdAt,
			createdAt,
			updatedAt: createdAt,
		};
	});

	const existingPlanIdByTitle = new Map<string, string>();
	if (!isCanonical) {
		const existingByTitle = await tx
			.select({ id: treatmentPlans.id, title: treatmentPlans.title })
			.from(treatmentPlans)
			.where(
				and(
					eq(treatmentPlans.organizationId, organizationId),
					inArray(
						treatmentPlans.title,
						planSpecs.map((s) => s.title),
					),
				),
			)
			.orderBy(asc(treatmentPlans.createdAt), asc(treatmentPlans.id));
		for (const row of existingByTitle) {
			if (!existingPlanIdByTitle.has(row.title)) {
				existingPlanIdByTitle.set(row.title, row.id);
			}
		}
	}

	const rowsToInsert = isCanonical
		? planInsertRows
		: planInsertRows.filter((row) => !existingPlanIdByTitle.has(row.title));

	const insertedPlans =
		rowsToInsert.length > 0
			? await tx
					.insert(treatmentPlans)
					.values(rowsToInsert)
					.onConflictDoNothing()
					.returning({ id: treatmentPlans.id, title: treatmentPlans.title })
			: [];

	const resolvedPlanIds: string[] = planSpecs.map((spec) => {
		const canonical = histUuid(isCanonical, "1001", spec.seq);
		if (canonical) return canonical;
		return (
			insertedPlans.find((p) => p.title === spec.title)?.id ??
			existingPlanIdByTitle.get(spec.title) ??
			params.primaryPlanId ??
			""
		);
	});

	const validResolvedPlanIds = resolvedPlanIds.filter((id) => id.trim().length > 0);
	const existingStagePlanIds = new Set<string>();
	if (validResolvedPlanIds.length > 0) {
		const existingStages = await tx
			.select({ planId: treatmentPlanStages.planId })
			.from(treatmentPlanStages)
			.where(
				and(
					eq(treatmentPlanStages.organizationId, organizationId),
					inArray(treatmentPlanStages.planId, validResolvedPlanIds),
				),
			);
		for (const st of existingStages) {
			existingStagePlanIds.add(st.planId);
		}
	}

	const stageRows = planSpecs
		.map((spec, idx) => {
			const planId = resolvedPlanIds[idx];
			if (!planId || existingStagePlanIds.has(planId)) return null;
			return {
				organizationId,
				planId,
				stageOrder: 1,
				stageName: spec.stageName,
				completionPercentage: spec.stagePct,
				autoArchived: false,
			};
		})
		.filter((row): row is NonNullable<typeof row> => row !== null);

	if (stageRows.length > 0) {
		await tx.insert(treatmentPlanStages).values(stageRows).onConflictDoNothing();
	}

	const planItemTargets = planSpecs
		.map((spec, idx) => {
			const planId = resolvedPlanIds[idx];
			const items = HISTORY_DEMO_PLAN_ITEMS_BY_SEQ[spec.seq];
			if (!planId || !items) return null;
			return {
				planId,
				doctorId: spec.doctorId,
				expectedTotalKopecks: BigInt(spec.totalKopecks),
				items,
			};
		})
		.filter((t): t is NonNullable<typeof t> => t !== null);

	await seedDemoPlanItemsIfMissing(tx, organizationId, planItemTargets);

	// 4. 60-дневное расписание по 3 креслам + смены врачей + визиты/позиции/счета/оплаты
	const rosterDoctorIds = Array.from(
		new Set([doctorUserId, orthopedistUserId, surgeonUserId, orthodontistUserId, ownerUserId]),
	);
	const doctorNameById = new Map<string, string>();
	if (rosterDoctorIds.length > 0) {
		const doctorRows = await tx
			.select({ id: users.id, fullName: users.fullName })
			.from(users)
			.where(
				and(
					eq(users.organizationId, organizationId),
					inArray(users.id, rosterDoctorIds),
				),
			);
		for (const row of doctorRows) {
			doctorNameById.set(row.id, row.fullName);
		}
	}
	const shiftDocs = [
		{ doc: doctorUserId, name: doctorNameById.get(doctorUserId) ?? "", chair: primaryChairId, role: "doctor", specialty: "Терапевт" },
		{ doc: orthopedistUserId, name: doctorNameById.get(orthopedistUserId) ?? "", chair: chair2Id, role: "doctor", specialty: "Ортопед" },
		{ doc: surgeonUserId, name: doctorNameById.get(surgeonUserId) ?? "", chair: chair2Id, role: "doctor", specialty: "Хирург" },
		{ doc: orthodontistUserId, name: doctorNameById.get(orthodontistUserId) ?? "", chair: chair3Id, role: "doctor", specialty: "Ортодонт" },
		{ doc: ownerUserId, name: doctorNameById.get(ownerUserId) ?? "", chair: primaryChairId, role: "owner", specialty: "Главврач" },
	];

	const apptRows: Array<typeof appointments.$inferInsert> = [];
	const rosterRows: Array<typeof doctorShiftRosters.$inferInsert> = [];
	const visitRows: Array<typeof visits.$inferInsert> = [];
	const itemRows: Array<typeof treatmentItems.$inferInsert> = [];
	const invoiceRows: Array<typeof patientInvoices.$inferInsert> = [];
	const paymentRows: Array<typeof payments.$inferInsert> = [];

	let apptSeq = 0;
	let visitSeq = 0;
	let itemSeq = 0;
	let invSeq = 0;
	let paySeq = 0;
	let rosterSeq = 0;

	const paymentMethods = [
		"card",
		"cash",
		"card",
		"online",
		"card",
		"online",
		"cash",
		"family_wallet",
		"card",
		"split",
	] as const;

	interface VisitBillingSeed {
		readonly apptId: string;
		readonly patientId: string;
		readonly doctorId: string;
		readonly chairId: string;
		readonly startsAt: Date;
		readonly endsAt: Date;
		readonly daysAgo: number;
		readonly svc: CatalogPick;
		readonly toothCode: string;
		readonly planId: string | null;
		readonly amountKopecks: number;
	}
	const billedQueue: VisitBillingSeed[] = [];

	// Генерируем будни за 60 дней назад (59..1) + 3 утренних завершённых приёма на сегодня (08:30–09:30)
	for (let daysAgo = 59; daysAgo >= 0; daysAgo--) {
		const dateIso = shiftIsoDay(todayIso, -daysAgo);
		const dow = isoWeekday(dateIso);
		const isWeekday = dow >= 1 && dow <= 5;
		if (daysAgo > 0 && !isWeekday) continue;

		// Исторические смены врачей (чтобы shiftsCount > 0 в my-earnings и payroll)
		if (daysAgo > 0 && daysAgo <= 35) {
			const seenDocs = new Set<string>();
			for (const entry of shiftDocs) {
				if (seenDocs.has(entry.doc)) continue;
				seenDocs.add(entry.doc);
				rosterSeq += 1;
				const rId = histUuid(isCanonical, "100b", rosterSeq) ?? crypto.randomUUID();
				rosterRows.push({
					id: rId,
					organizationId,
					doctorId: entry.doc,
					doctorName: entry.name,
					chairId: entry.chair,
					dateIso,
					startTime: "09:00",
					endTime: "18:00",
					role: entry.role,
					specialty: entry.specialty,
				});
			}
		}

		// Сегодняшний день: 3 утренних завершённых приёма строго до 10:00 (08:00, 08:40, 09:20)
		if (daysAgo === 0) {
			const todayMorningSpecs = [
				{ doc: doctorUserId, chair: primaryChairId, pat: p0Id, svc: svcTherapy, tooth: "16", planIdx: 0, sh: 8, sm: 0 },
				{ doc: orthopedistUserId, chair: chair2Id, pat: p1Id, svc: svcCrown, tooth: "11", planIdx: 1, sh: 8, sm: 40 },
				{ doc: ownerUserId, chair: chair3Id, pat: p2Id, svc: svcHygiene, tooth: "24", planIdx: 4, sh: 9, sm: 20 },
			];
			for (const spec of todayMorningSpecs) {
				apptSeq += 1;
				const aId = histUuid(isCanonical, "1002", apptSeq) ?? crypto.randomUUID();
				const startsAt = utcAt(dateIso, spec.sh, spec.sm, resolvedTz);
				const endsAt = new Date(startsAt.getTime() + 35 * 60 * 1000);
				apptRows.push({
					id: aId,
					organizationId,
					patientId: spec.pat,
					doctorUserId: spec.doc,
					chairId: spec.chair,
					status: "completed",
					startsAt,
					endsAt,
					reason: spec.svc.title,
					comment: "Утренний плановый приём выполнен в полном объёме",
				});
				billedQueue.push({
					apptId: aId,
					patientId: spec.pat,
					doctorId: spec.doc,
					chairId: spec.chair,
					startsAt,
					endsAt,
					daysAgo: 0,
					svc: spec.svc,
					toothCode: spec.tooth,
					planId: resolvedPlanIds[spec.planIdx] || null,
					amountKopecks: spec.svc.priceKopecks,
				});
			}
			continue;
		}

		// Исторический будний день (daysAgo 1..59):
		// Кресло 1 (Терапия): 450 мин (~80% от смены)
		// Кресло 2 (Ортопедия / Хирургия): 405 мин (~72% от смены)
		// Кресло 3 (Ортодонтия / Гигиена): 360 мин (~64% от смены)
		// Цены позиций строго совпадают с базовой ценой связанного прайса (0 расхождений по копейкам).
		const daySlots: ReadonlyArray<{
			chairId: string;
			doctorId: string;
			patientId: string;
			startH: number;
			startM: number;
			durationMin: number;
			svc: CatalogPick;
			tooth: string;
			planIdx: number | null;
			billable: boolean;
		}> = [
			// Chair 1 (155 + 150 + 145 = 450 min) — ~80% occupancy
			{
				chairId: primaryChairId,
				doctorId: doctorUserId,
				patientId: p0Id,
				startH: 9,
				startM: 0,
				durationMin: 155,
				svc: daysAgo % 2 === 0 ? svcEndo : svcTherapy,
				tooth: daysAgo % 2 === 0 ? "36" : "16",
				planIdx: daysAgo <= 28 ? 0 : null,
				billable: true,
			},
			{
				chairId: primaryChairId,
				doctorId: daysAgo % 2 === 0 ? ownerUserId : doctorUserId,
				patientId: p0Id,
				startH: 11,
				startM: 45,
				durationMin: 150,
				svc: svcTherapy,
				tooth: "24",
				planIdx: daysAgo <= 10 ? 4 : null,
				billable: daysAgo % 3 === 0,
			},
			{
				chairId: primaryChairId,
				doctorId: doctorUserId,
				patientId: p0Id,
				startH: 14,
				startM: 30,
				durationMin: 145,
				svc: svcHygiene,
				tooth: "11",
				planIdx: null,
				billable: false,
			},
			// Chair 2 (200 + 205 = 405 min) — ~72% occupancy
			{
				chairId: chair2Id,
				doctorId: daysAgo % 2 === 0 ? orthopedistUserId : surgeonUserId,
				patientId: daysAgo % 2 === 0 ? p1Id : p3Id,
				startH: 9,
				startM: 0,
				durationMin: 200,
				svc: daysAgo % 2 === 0 ? svcCrown : svcImplant,
				tooth: daysAgo % 2 === 0 ? "11" : "46",
				planIdx: daysAgo <= 24 ? (daysAgo % 2 === 0 ? 1 : 2) : null,
				billable: true,
			},
			{
				chairId: chair2Id,
				doctorId: daysAgo % 2 === 0 ? surgeonUserId : orthopedistUserId,
				patientId: daysAgo % 2 === 0 ? p3Id : p1Id,
				startH: 12,
				startM: 45,
				durationMin: 205,
				svc: svcCrown,
				tooth: "26",
				planIdx: null,
				billable: daysAgo % 4 === 1,
			},
			// Chair 3 (185 + 175 = 360 min) — ~64% occupancy
			{
				chairId: chair3Id,
				doctorId: orthodontistUserId,
				patientId: p2Id,
				startH: 9,
				startM: 30,
				durationMin: 185,
				svc: svcOrtho,
				tooth: "12",
				planIdx: daysAgo <= 14 ? 3 : null,
				billable: daysAgo % 2 === 1,
			},
			{
				chairId: chair3Id,
				doctorId: daysAgo % 3 === 0 ? ownerUserId : orthodontistUserId,
				patientId: p2Id,
				startH: 13,
				startM: 0,
				durationMin: 175,
				svc: svcHygiene,
				tooth: "31",
				planIdx: null,
				billable: daysAgo % 5 === 2,
			},
		];

		for (const slot of daySlots) {
			apptSeq += 1;
			const aId = histUuid(isCanonical, "1002", apptSeq) ?? crypto.randomUUID();
			const startsAt = utcAt(dateIso, slot.startH, slot.startM, resolvedTz);
			const endsAt = new Date(startsAt.getTime() + slot.durationMin * 60 * 1000);
			apptRows.push({
				id: aId,
				organizationId,
				patientId: slot.patientId,
				doctorUserId: slot.doctorId,
				chairId: slot.chairId,
				status: "completed",
				startsAt,
				endsAt,
				reason: slot.svc.title,
				comment: "Приём завершён по плану лечения",
			});

			if (slot.billable) {
				billedQueue.push({
					apptId: aId,
					patientId: slot.patientId,
					doctorId: slot.doctorId,
					chairId: slot.chairId,
					startsAt,
					endsAt,
					daysAgo,
					svc: slot.svc,
					toothCode: slot.tooth,
					planId: slot.planIdx !== null ? (resolvedPlanIds[slot.planIdx] || null) : null,
					amountKopecks: slot.svc.priceKopecks,
				});
			}
		}

		// Реалистичные неявки и отмены для теплокарты неявок (не влияют на chairLoad!)
		if (daysAgo % 5 === 2) {
			apptSeq += 1;
			const aId = histUuid(isCanonical, "1002", apptSeq) ?? crypto.randomUUID();
			const startsAt = utcAt(dateIso, 16, 30, resolvedTz);
			apptRows.push({
				id: aId,
				organizationId,
				patientId: patientIds[daysAgo % 4] ?? p0Id,
				doctorUserId,
				chairId: primaryChairId,
				status: "no_show",
				startsAt,
				endsAt: new Date(startsAt.getTime() + 45 * 60 * 1000),
				reason: "Контрольный осмотр (неявка пациента)",
			});
		} else if (daysAgo % 6 === 3) {
			apptSeq += 1;
			const aId = histUuid(isCanonical, "1002", apptSeq) ?? crypto.randomUUID();
			const startsAt = utcAt(dateIso, 16, 15, resolvedTz);
			apptRows.push({
				id: aId,
				organizationId,
				patientId: patientIds[(daysAgo + 1) % 4] ?? p1Id,
				doctorUserId: orthopedistUserId,
				chairId: chair2Id,
				status: "cancelled",
				startsAt,
				endsAt: new Date(startsAt.getTime() + 45 * 60 * 1000),
				reason: "Перенос записи по просьбе пациента",
			});
		}
	}

	// Собираем визиты, позиции, счета и платежи для каждого оплаченного приёма
	const planCollectedBudgetCap = new Map<string, number>([
		[resolvedPlanIds[0] ?? "", 5400000],
		[resolvedPlanIds[1] ?? "", 14200000],
		[resolvedPlanIds[2] ?? "", 9200000],
		[resolvedPlanIds[3] ?? "", 6300000],
		[resolvedPlanIds[4] ?? "", 1200000],
	]);
	const planCollectedSoFar = new Map<string, number>();

	let firstPaidForRefund1: { id: string; patientId: string; visitId: string; invoiceId: string; amountKopecks: number } | null = null;
	let firstPaidForRefund2: { id: string; patientId: string; visitId: string; invoiceId: string; amountKopecks: number } | null = null;

	for (const billed of billedQueue) {
		visitSeq += 1;
		const vId = histUuid(isCanonical, "1003", visitSeq) ?? crypto.randomUUID();
		visitRows.push({
			id: vId,
			organizationId,
			patientId: billed.patientId,
			appointmentId: billed.apptId,
			status: "signed",
			signedAt: billed.endsAt,
			createdAt: billed.startsAt,
			updatedAt: billed.endsAt,
			complaint: `Плановый этап: ${billed.svc.title}`,
			diagnosis: billed.svc.diagnosis,
			treatmentPlan: "Выполнена процедура согласно утверждённому плану лечения.",
		});

		itemSeq += 1;
		const tiId = histUuid(isCanonical, "1004", itemSeq) ?? crypto.randomUUID();
		itemRows.push({
			id: tiId,
			organizationId,
			patientId: billed.patientId,
			visitId: vId,
			treatmentPlanId: billed.planId,
			serviceId: billed.svc.id,
			title: billed.svc.title,
			toothCode: billed.toothCode,
			quantity: "1.00",
			priceKopecks: BigInt(billed.amountKopecks),
			unitPriceKopecks: BigInt(billed.amountKopecks),
			discountKopecks: 0n,
			status: "completed",
			plannedDoctorUserId: billed.doctorId,
			plannedChairId: billed.chairId,
		});

		invSeq += 1;
		const invId = histUuid(isCanonical, "1005", invSeq) ?? crypto.randomUUID();
		invoiceRows.push({
			id: invId,
			organizationId,
			patientId: billed.patientId,
			visitId: vId,
			treatmentPlanId: billed.planId,
			totalPriceKopecks: BigInt(billed.amountKopecks),
			status: "paid",
			issuedAt: billed.endsAt,
			paidAt: billed.endsAt,
			createdAt: billed.endsAt,
			updatedAt: billed.endsAt,
		});

		paySeq += 1;
		const pId = histUuid(isCanonical, "1006", paySeq) ?? crypto.randomUUID();
		const method = paymentMethods[(paySeq - 1) % paymentMethods.length] ?? "card";

		// Привязываем documentId = planId только в пределах бюджета плана (честная конверсия воронки куратора!)
		let linkedDocId: string | null = null;
		if (billed.planId) {
			const cap = planCollectedBudgetCap.get(billed.planId) ?? 0;
			const cur = planCollectedSoFar.get(billed.planId) ?? 0;
			if (cur < cap) {
				linkedDocId = billed.planId;
				planCollectedSoFar.set(billed.planId, cur + billed.amountKopecks);
			}
		}

		const amountKopBigInt = BigInt(billed.amountKopecks);
		const splitCashBigInt = percentageOfKopecksBigInt(amountKopBigInt, basisPointsFromPercent(40));
		const splitCash = Number(splitCashBigInt);
		const splitCard = Number(amountKopBigInt - splitCashBigInt);
		const fiscalReceipt =
			method === "split"
				? {
						provider: "atol_online_v4",
						cashKopecks: splitCash,
						cardKopecks: splitCard,
						sbpKopecks: 0,
						advanceOffsetKopecks: 0,
					}
				: {
						provider: "atol_online_v4",
						method,
					};

		paymentRows.push({
			id: pId,
			organizationId,
			patientId: billed.patientId,
			visitId: vId,
			invoiceId: invId,
			documentId: linkedDocId,
			method,
			amountKopecks: BigInt(billed.amountKopecks),
			status: "paid",
			paidAt: billed.endsAt,
			fiscalReceiptNumber: `ФД-${String(paySeq).padStart(5, "0")}`,
			fiscalReceipt,
			createdAt: billed.endsAt,
			updatedAt: billed.endsAt,
		});

		if (!firstPaidForRefund1 && billed.daysAgo >= 16 && billed.daysAgo <= 20 && billed.amountKopecks >= 1500000) {
			firstPaidForRefund1 = { id: pId, patientId: billed.patientId, visitId: vId, invoiceId: invId, amountKopecks: billed.amountKopecks };
		}
		if (!firstPaidForRefund2 && billed.daysAgo >= 5 && billed.daysAgo <= 9 && billed.amountKopecks >= 1500000) {
			firstPaidForRefund2 = { id: pId, patientId: billed.patientId, visitId: vId, invoiceId: invId, amountKopecks: billed.amountKopecks };
		}
	}

	// 2 честных возврата (income_return, отрицательные копейки) на будние дни с доходом,
	// чтобы нетто-выручка не проваливалась в минус в пустой выходной день.
	const resolveWeekdayDaysAgo = (target: number): number => {
		for (let offset = 0; offset < 4; offset++) {
			const cand = target - offset;
			const dow = isoWeekday(shiftIsoDay(todayIso, -cand));
			if (dow >= 1 && dow <= 5) return cand;
		}
		return target;
	};
	const refundSpecs = [
		{ target: firstPaidForRefund1, daysAgo: resolveWeekdayDaysAgo(16), amountKop: 850000, seqOffset: 1 },
		{ target: firstPaidForRefund2, daysAgo: resolveWeekdayDaysAgo(5), amountKop: 1200000, seqOffset: 2 },
	];
	for (const ref of refundSpecs) {
		if (!ref.target) continue;
		const safeRefundKop = Math.min(ref.amountKop, Math.floor(ref.target.amountKopecks / 2));
		if (safeRefundKop <= 0) continue;
		paySeq += 1;
		const rId = histUuid(isCanonical, "1006", 190 + ref.seqOffset) ?? crypto.randomUUID();
		const refDate = utcAt(shiftIsoDay(todayIso, -ref.daysAgo), 17, 10, resolvedTz);
		paymentRows.push({
			id: rId,
			organizationId,
			patientId: ref.target.patientId,
			visitId: ref.target.visitId,
			invoiceId: ref.target.invoiceId,
			parentPaymentId: ref.target.id,
			method: "card",
			amountKopecks: BigInt(-safeRefundKop),
			status: "refunded",
			paidAt: refDate,
			fiscalReceipt: {
				operationType: "income_return",
			},
			note: "Частичный возврат по заявлению пациента",
			createdAt: refDate,
			updatedAt: refDate,
		});
	}

	// Батч-вставки (<= 200 строк за батч, соблюдая лимит bind-параметров PG18)
	const insertInChunks = async <T extends Record<string, unknown>>(
		rows: readonly T[],
		insertFn: (chunk: T[]) => Promise<unknown>,
	) => {
		const chunkSize = 150;
		for (let i = 0; i < rows.length; i += chunkSize) {
			await insertFn(rows.slice(i, i + chunkSize) as T[]);
		}
	};

	await insertInChunks(rosterRows, (chunk) =>
		tx.insert(doctorShiftRosters).values(chunk).onConflictDoNothing(),
	);
	await insertInChunks(apptRows, (chunk) =>
		tx.insert(appointments).values(chunk).onConflictDoNothing(),
	);
	const insertedApptIds = new Set(
		(
			await tx
				.select({ id: appointments.id })
				.from(appointments)
				.where(eq(appointments.organizationId, organizationId))
		).map((r) => r.id),
	);
	const safeVisitRows = visitRows.filter(
		(v) => v.appointmentId != null && insertedApptIds.has(v.appointmentId),
	);
	const safeVisitIds = new Set(safeVisitRows.map((v) => v.id));
	const safeItemRows = itemRows.filter((ti) => ti.visitId != null && safeVisitIds.has(ti.visitId));
	const safeInvoiceRows = invoiceRows.filter((inv) => inv.visitId != null && safeVisitIds.has(inv.visitId));
	const safeInvoiceIds = new Set(safeInvoiceRows.map((inv) => inv.id));
	const safePaymentRows = paymentRows.filter((p) => {
		if (p.parentPaymentId) return false; // append refunds after filtering paid parents
		return p.invoiceId != null && safeInvoiceIds.has(p.invoiceId);
	});
	const safePaidIds = new Set(safePaymentRows.map((p) => p.id));
	const safeRefundRows = paymentRows.filter(
		(p) => p.parentPaymentId != null && safePaidIds.has(p.parentPaymentId),
	);

	await insertInChunks(safeVisitRows, (chunk) =>
		tx.insert(visits).values(chunk).onConflictDoNothing(),
	);
	await insertInChunks(safeItemRows, (chunk) =>
		tx.insert(treatmentItems).values(chunk).onConflictDoNothing(),
	);
	await insertInChunks(safeInvoiceRows, (chunk) =>
		tx.insert(patientInvoices).values(chunk).onConflictDoNothing(),
	);
	await insertInChunks([...safePaymentRows, ...safeRefundRows], (chunk) =>
		tx.insert(payments).values(chunk).onConflictDoNothing(),
	);

	// 5. Операционные расходы клиники (cash_operations expense) за 60 дней для честного P&L (~28% маржа)
	const orgCashBoxes = await tx
		.select({ id: cashBoxes.id, type: cashBoxes.type, isCashless: cashBoxes.isCashless })
		.from(cashBoxes)
		.where(eq(cashBoxes.organizationId, organizationId));
	const bankBox = orgCashBoxes.find((b) => b.type === "bank_account" || b.isCashless === true) ?? orgCashBoxes[0];

	let expensesAdded = 0;
	if (bankBox) {
		const expenseTemplates: ReadonlyArray<{
			daysAgo: number;
			reasonCode: number;
			amountKop: number;
			comment: string;
		}> = [
			// Текущий 30-дневный период (итого ~885 000 ₽ OPEX)
			{ daysAgo: 25, reasonCode: 100, amountKop: 18500000, comment: "Аренда помещения клиники (текущий месяц)" },
			{ daysAgo: 22, reasonCode: 4, amountKop: 9800000, comment: "Закупка пломбировочных композитов и анестетиков" },
			{ daysAgo: 18, reasonCode: 1, amountKop: 21000000, comment: "Аванс врачам и ассистентам клиники" },
			{ daysAgo: 14, reasonCode: 6, amountKop: 7200000, comment: "Продвижение в геосервисах и на медицинских порталах" },
			{ daysAgo: 10, reasonCode: 11, amountKop: 8800000, comment: "Оплата наряда ЗТЛ" },
			{ daysAgo: 5, reasonCode: 1, amountKop: 19000000, comment: "Выплата гонораров и окладов администраторов" },
			{ daysAgo: 2, reasonCode: 10, amountKop: 4200000, comment: "Коммунальные услуги, утилизация и сервис автоклава" },
			// Прошлый 30-дневный период (итого ~845 000 ₽ OPEX)
			{ daysAgo: 55, reasonCode: 100, amountKop: 18500000, comment: "Аренда помещения клиники (прошлый месяц)" },
			{ daysAgo: 50, reasonCode: 4, amountKop: 9200000, comment: "Закупка расходных материалов и перчаток" },
			{ daysAgo: 46, reasonCode: 1, amountKop: 19800000, comment: "Аванс врачам и ассистентам клиники" },
			{ daysAgo: 42, reasonCode: 6, amountKop: 6800000, comment: "Реклама и привлечение первичных пациентов" },
			{ daysAgo: 38, reasonCode: 11, amountKop: 8200000, comment: "Оплата лабораторных работ ЗТЛ" },
			{ daysAgo: 34, reasonCode: 1, amountKop: 18200000, comment: "Окончательный расчёт ФОТ за прошлый месяц" },
			{ daysAgo: 31, reasonCode: 10, amountKop: 3800000, comment: "Коммунальные платежи и стерилизация" },
		];

		let runningBalanceKop = 300_000_000n;
		const expenseRows = expenseTemplates.map((exp, idx) => {
			const expenseDateIso = shiftIsoDay(todayIso, -exp.daysAgo);
			const createdAt = utcAt(expenseDateIso, 15, 0, resolvedTz);
			const amt = BigInt(exp.amountKop);
			const before = runningBalanceKop;
			const after = runningBalanceKop >= amt ? runningBalanceKop - amt : 0n;
			runningBalanceKop = after > 50_000_000n ? after : 250_000_000n;
			const id = histUuid(isCanonical, "1007", idx + 1);
			return {
				...(id ? { id } : {}),
				organizationId,
				cashBoxId: bankBox.id,
				operationType: "expense",
				amountKopecks: amt,
				balanceBeforeKopecks: before,
				balanceAfterKopecks: after,
				reasonCode: exp.reasonCode,
				reasonText: exp.comment,
				operatorId: ownerUserId,
				createdAt,
				metadata: {
					expenseDate: expenseDateIso,
					source: "demo_analytics_history",
				},
			};
		});

		await tx.insert(cashOperations).values(expenseRows).onConflictDoNothing();
		expensesAdded = expenseRows.length;
	}

	// 6. Исторические наряды ЗТЛ с реальной себестоимостью labCostKopecks (HM-18)
	const histLabSpecs = [
		{ seq: 1, pat: p1Id, tooth: "14", mat: "Коронка цельнокерамическая", colorVita: "A2", priceKop: 2200000n, costKop: 720000n, daysAgo: 20 },
		{ seq: 2, pat: p3Id, tooth: "46", mat: "Индивидуальный титановый абатмент + диоксид циркония", colorVita: "A2", priceKop: 2650000n, costKop: 890000n, daysAgo: 12 },
		{ seq: 3, pat: p0Id, tooth: "36", mat: "Керамическая вкладка (дисиликат лития)", colorVita: "A2", priceKop: 1750000n, costKop: 560000n, daysAgo: 7 },
		{ seq: 4, pat: p1Id, tooth: "21", mat: "Винир керамический", colorVita: "A1", priceKop: 3100000n, costKop: 980000n, daysAgo: 42 },
	];
	const histLabRows = histLabSpecs.map((spec) => {
		const dt = utcAt(shiftIsoDay(todayIso, -spec.daysAgo), 12, 0, resolvedTz);
		const id = histUuid(isCanonical, "1008", spec.seq);
		return {
			...(id ? { id } : {}),
			organizationId,
			orderNumber: `ЗТЛ-00100${spec.seq}`,
			patientId: spec.pat,
			doctorId: orthopedistUserId,
			doctorName: doctorNameById.get(orthopedistUserId) ?? null,
			secureToken: `ztl-hist-${isCanonical ? organizationId.slice(0, 8) : organizationId}-${spec.seq}`,
			toothFdi: spec.tooth,
			material: spec.mat,
			colorVita: spec.colorVita,
			status: "completed",
			dueDate: dt,
			priceKopecks: spec.priceKop,
			labCostKopecks: spec.costKop,
			isLockedInstalled: true,
			sentAt: utcAt(shiftIsoDay(todayIso, -(spec.daysAgo + 5)), 11, 0, resolvedTz),
			installedAt: dt,
			completedAt: dt,
			createdAt: dt,
			updatedAt: dt,
		};
	});
	await tx.insert(labOrders).values(histLabRows).onConflictDoNothing();
	if (isCanonical) {
		for (const spec of histLabSpecs) {
			const id = histUuid(true, "1008", spec.seq);
			if (!id) continue;
			await tx
				.update(labOrders)
				.set({ orderNumber: `ЗТЛ-00100${spec.seq}` })
				.where(
					and(
						eq(labOrders.organizationId, organizationId),
						eq(labOrders.id, id),
						isNull(labOrders.orderNumber),
					),
				);
			await tx
				.update(labOrders)
				.set({ material: spec.mat, colorVita: spec.colorVita })
				.where(
					and(
						eq(labOrders.organizationId, organizationId),
						eq(labOrders.id, id),
						or(
							ilike(labOrders.material, "%e.max%"),
							ilike(labOrders.material, "%ZrO2%"),
							ilike(labOrders.material, "%Prettau%"),
							ilike(labOrders.material, "%VITA A1%"),
						),
					),
				);
		}
	}

	// 7. Списания расходников по визитам (inventory_transactions usage) для себестоимости материалов в P&L
	const [orgWarehouse] = await tx
		.select({ id: warehouses.id })
		.from(warehouses)
		.where(eq(warehouses.organizationId, organizationId))
		.limit(1);
	const orgItems = await tx
		.select({ id: inventoryItems.id })
		.from(inventoryItems)
		.where(eq(inventoryItems.organizationId, organizationId))
		.limit(4);

	if (orgWarehouse && orgItems.length > 0) {
		const usageSpecs = [
			{ seq: 1, daysAgo: 26, qty: "4.000", unitKop: 320000n },
			{ seq: 2, daysAgo: 19, qty: "5.000", unitKop: 280000n },
			{ seq: 3, daysAgo: 13, qty: "3.000", unitKop: 450000n },
			{ seq: 4, daysAgo: 6, qty: "6.000", unitKop: 260000n },
			{ seq: 5, daysAgo: 48, qty: "4.000", unitKop: 310000n },
			{ seq: 6, daysAgo: 35, qty: "5.000", unitKop: 270000n },
		];
		const usageRows = usageSpecs.map((u, idx) => {
			const itemRef = orgItems[idx % orgItems.length];
			const dt = utcAt(shiftIsoDay(todayIso, -u.daysAgo), 18, 0, resolvedTz);
			const id = histUuid(isCanonical, "1009", u.seq);
			return {
				...(id ? { id } : {}),
				organizationId,
				itemId: itemRef?.id ?? null,
				inventoryItemId: itemRef?.id ?? null,
				warehouseId: orgWarehouse.id,
				transactionType: "usage",
				qty: u.qty,
				quantityChanged: `-${u.qty}`,
				unitCostKopecks: u.unitKop,
				isOverdraft: false,
				userId: doctorUserId,
				notes: "Автосписание расходных материалов по техкартам приёмов",
				createdAt: dt,
			};
		});
		await tx.insert(inventoryTransactions).values(usageRows).onConflictDoNothing();
	}

	// 8. Закрытые расчётные ведомости ЗП врачей за прошлый месяц (doctor_payroll_statements)
	const prevPeriod = prevMonthPeriodKey(todayIso);
	const payrollPaidAt = utcAt(shiftIsoDay(todayIso, -15), 16, 0, resolvedTz);
	const stmtDoctors = [
		{ seq: 1, docId: doctorUserId, gross: 54000000n, lab: 0n, mat: 4200000n, pct: 30 },
		{ seq: 2, docId: orthopedistUserId, gross: 68000000n, lab: 19500000n, mat: 3800000n, pct: 25 },
		{ seq: 3, docId: surgeonUserId, gross: 52000000n, lab: 0n, mat: 6400000n, pct: 35 },
		{ seq: 4, docId: orthodontistUserId, gross: 39000000n, lab: 0n, mat: 2900000n, pct: 28 },
	];
	const seenStmtDocs = new Set<string>();
	const stmtRows: Array<typeof doctorPayrollStatements.$inferInsert> = [];
	for (const st of stmtDoctors) {
		if (seenStmtDocs.has(st.docId)) continue;
		seenStmtDocs.add(st.docId);
		const netBase = st.gross - st.lab - st.mat;
		const piecework = (netBase * BigInt(st.pct)) / 100n;
		const ndfl = (piecework * 13n) / 100n;
		const netPayout = piecework - ndfl;
		const id = histUuid(isCanonical, "100a", st.seq);
		stmtRows.push({
			...(id ? { id } : {}),
			organizationId,
			doctorId: st.docId,
			period: prevPeriod,
			grossRevenueKopecks: st.gross,
			labCostKopecks: st.lab,
			materialsCostKopecks: st.mat,
			netBaseRevenueKopecks: netBase,
			categoryPercent: st.pct,
			calculatedPieceworkKopecks: piecework,
			fixedSalaryKopecks: 0n,
			serviceSalaryPriceKopecks: 0n,
			bonusesTotalKopecks: 0n,
			penaltiesTotalKopecks: 0n,
			totalAccruedKopecks: piecework,
			ndfl13Kopecks: ndfl,
			netPayoutKopecks: netPayout,
			laborCode137DeferredKopecks: 0n,
			negativeCarryOverKopecks: 0n,
			isFinalized: true,
			rkoNumber: `РКО-${prevPeriod}-${st.seq}`,
			paidAt: payrollPaidAt,
			createdAt: payrollPaidAt,
			updatedAt: payrollPaidAt,
		});
	}
	if (stmtRows.length > 0) {
		await tx.insert(doctorPayrollStatements).values(stmtRows).onConflictDoNothing();
	}

	return {
		appointmentsAdded: apptRows.length,
		visitsAdded: visitRows.length,
		paymentsAdded: paymentRows.length,
		expensesAdded,
		plansAdded: planSpecs.length,
	};
}
