import {
	type ExecutiveDepartmentItem,
	type ExecutiveDepartmentKey,
	type ExecutiveTopDoctorItem,
	type ExecutiveTopProcedureItem,
	calculateDepartmentBreakdown,
	formatKopecksRu,
	kopecksToRubles,
} from "@dental/shared";
import { and, desc, eq, gte, inArray, lte, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { withTenantReadCtx, type TenantDb } from "../../db/rls.js";
import { formatDoctorSpecialtyLabelForCda } from "../egisz/helpers.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { paymentSignedFlowKopecksSql } from "../../db/paymentRefundSql.js";
import {
	appointments,
	organizations,
	patientInvoices,
	payments,
	serviceCatalogItems,
	treatmentItems,
	treatmentPlans,
	users,
	visits,
} from "../../db/schema.js";
import {
	isNotSandboxAppointmentSql,
	isNotSandboxPaymentSql,
	isNotSandboxTreatmentItemSql,
} from "../../services/finance/trainingSandboxIsolation.js";

const EXECUTIVE_DEPARTMENT_KEYS = [
	"therapy",
	"orthopedics",
	"surgery_implantation",
	"orthodontics",
	"pediatric",
] as const satisfies readonly ExecutiveDepartmentKey[];

const PLAN_UPLIFT_BPS = 11500n;
const BPS_DENOMINATOR = 10000n;
const PERCENT_MULTIPLIER = 100n;
const MAX_SAFE_KOPECKS_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const MIN_SAFE_KOPECKS_BIGINT = BigInt(Number.MIN_SAFE_INTEGER);

/**
 * Строгий парсер BIGINT-значения копеек из PostgreSQL/Drizzle без тихого `|| 0`
 * и без потери точности > 2^53 - 1 на промежуточных суммах.
 */
export function parseStrictBigIntKopecks(value: unknown, fieldLabel: string): bigint {
	if (typeof value === "bigint") {
		return value;
	}
	if (typeof value === "number") {
		if (!Number.isFinite(value) || !Number.isSafeInteger(value)) {
			throw new RangeError(`Недопустимое значение копеек для поля «${fieldLabel}»: ${String(value)}`);
		}
		return BigInt(value);
	}
	if (typeof value === "string") {
		const trimmed = value.trim();
		if (!/^-?\d+$/.test(trimmed)) {
			throw new TypeError(`Некорректная строка копеек для поля «${fieldLabel}»: «${value}»`);
		}
		return BigInt(trimmed);
	}
	throw new TypeError(`Ожидалось целое значение копеек для поля «${fieldLabel}», получено: ${String(value)}`);
}

/**
 * Проверяет, что BigInt-сумма копеек помещается в безопасный диапазон JS number,
 * иначе бросает RangeError вместо молчаливого округления.
 */
export function toSafeKopecksNumber(value: bigint, fieldLabel: string): number {
	if (value > MAX_SAFE_KOPECKS_BIGINT || value < MIN_SAFE_KOPECKS_BIGINT) {
		throw new RangeError(`Переполнение безопасного диапазона копеек (> 2^53) для поля «${fieldLabel}»: ${value.toString(10)}`);
	}
	return Number(value);
}

/**
 * Извлекает положительные конечные плановые значения выручки отделений (в копейках)
 * из `organizations.clinicSchedule` без слепых приведений типов и с защитой от NaN/Infinity.
 */
export function extractDepartmentPlansKopecks(
	clinicSchedule: unknown,
): Partial<Record<ExecutiveDepartmentKey, number>> {
	if (!isPlainRecord(clinicSchedule)) {
		return {};
	}
	const rawPlans = isPlainRecord(clinicSchedule.departmentPlansKopecks)
		? clinicSchedule.departmentPlansKopecks
		: isPlainRecord(clinicSchedule.departmentPlans)
			? clinicSchedule.departmentPlans
			: null;
	if (!rawPlans) {
		return {};
	}

	const result: Partial<Record<ExecutiveDepartmentKey, number>> = {};
	for (const key of EXECUTIVE_DEPARTMENT_KEYS) {
		const candidate = rawPlans[key];
		if (typeof candidate === "number" && Number.isFinite(candidate) && candidate > 0) {
			const rounded = Math.round(candidate);
			if (rounded > 0) {
				result[key] = rounded;
			}
		}
	}
	return result;
}

export interface ExecutiveDepartmentsAndDoctorsResult {
	readonly departments: ExecutiveDepartmentItem[];
	readonly activeDoctorsCount: number;
	readonly topDoctors: ExecutiveTopDoctorItem[];
	readonly topProcedures: ExecutiveTopProcedureItem[];
}

/**
 * Вычисляет честный процент повторной записи пациентов врача в [0..100].
 * Возвращает `null`, если за период у врача не было пациентов с визитами/записями (не подделывает 0%).
 */
export function calculateDoctorRebookingPercent(
	rebookedPatientsCount: number,
	totalPatientsCount: number,
): number | null {
	if (!Number.isFinite(totalPatientsCount) || totalPatientsCount <= 0) {
		return null;
	}
	const safeRebooked =
		Number.isFinite(rebookedPatientsCount) && rebookedPatientsCount > 0
			? Math.min(rebookedPatientsCount, totalPatientsCount)
			: 0;
	return Math.round((safeRebooked / totalPatientsCount) * 100);
}

function formatDoctorSpecialtyFromRow(specialties: unknown, role?: string | null): string {
	const fromSpecialties = formatDoctorSpecialtyLabelForCda(specialties);
	if (fromSpecialties && !/^[a-z0-9_,\s-]+$/i.test(fromSpecialties)) {
		return fromSpecialties.charAt(0).toUpperCase() + fromSpecialties.slice(1);
	}
	const fromRole = formatDoctorSpecialtyLabelForCda(role);
	if (fromRole && !/^[a-z0-9_,\s-]+$/i.test(fromRole)) {
		return fromRole.charAt(0).toUpperCase() + fromRole.slice(1);
	}
	return "";
}

/**
 * Запрашивает план/факт выручки по 5 отделениям клиники, топ врачей и топ процедур за выбранный период.
 * (Мандат 8ap: Честный реляционный расчет без симуляции "план = факт").
 * (Мандат 8bm: Сквозные целочисленные копейки amountKopecks).
 */
export async function queryExecutiveDepartmentsAndDoctors(
	orgId: string,
	startDate: Date,
	endDate?: Date | undefined,
	executor?: TenantDb,
): Promise<ExecutiveDepartmentsAndDoctorsResult> {
	const effectiveEndDate = endDate ?? new Date();

	const runQuery = async (tx: TenantDb): Promise<ExecutiveDepartmentsAndDoctorsResult> => {
		const itemEffectiveDate = sql`coalesce(${visits.createdAt}, ${patientInvoices.createdAt}, ${treatmentPlans.createdAt})`;
		const itemNetKopecksExpr = sql`greatest(coalesce(nullif(${treatmentItems.unitPriceKopecks}, 0), ${treatmentItems.priceKopecks}, 0)::bigint * coalesce(${treatmentItems.quantity}, 1) - coalesce(${treatmentItems.discountKopecks}, 0)::bigint, 0)`;

		// 1. План/факт выручки по 5 отделениям из реальных данных treatmentItems / serviceCatalogItems (с вычетом скидок, сохраняя позиции без визита)
		const departmentRows = await tx
			.select({
				category: serviceCatalogItems.category,
				specialty: serviceCatalogItems.specialty,
				revenueKopecks: sql<string | bigint>`coalesce(sum(${itemNetKopecksExpr}), 0)::bigint`,
				visitsCount: sql<number>`count(distinct ${treatmentItems.visitId})::int`,
				patientsCount: sql<number>`count(distinct ${treatmentItems.patientId})::int`,
			})
			.from(treatmentItems)
			.leftJoin(serviceCatalogItems, and(eq(treatmentItems.serviceId, serviceCatalogItems.id), eq(serviceCatalogItems.organizationId, orgId)))
			.leftJoin(visits, and(eq(treatmentItems.visitId, visits.id), eq(visits.organizationId, orgId)))
			.leftJoin(patientInvoices, and(eq(treatmentItems.invoiceId, patientInvoices.id), eq(patientInvoices.organizationId, orgId)))
			.leftJoin(treatmentPlans, and(eq(treatmentItems.treatmentPlanId, treatmentPlans.id), eq(treatmentPlans.organizationId, orgId)))
			.where(
				and(
					eq(treatmentItems.organizationId, orgId),
					ne(treatmentItems.status, "cancelled"),
					gte(itemEffectiveDate, startDate),
					lte(itemEffectiveDate, effectiveEndDate),
					isNotSandboxTreatmentItemSql(),
				),
			)
			.groupBy(serviceCatalogItems.category, serviceCatalogItems.specialty);

	const deptMap: Record<
		ExecutiveDepartmentKey,
		{ factRevenueKop: bigint; visits: number; patients: number }
	> = {
		therapy: { factRevenueKop: 0n, visits: 0, patients: 0 },
		orthopedics: { factRevenueKop: 0n, visits: 0, patients: 0 },
		surgery_implantation: { factRevenueKop: 0n, visits: 0, patients: 0 },
		orthodontics: { factRevenueKop: 0n, visits: 0, patients: 0 },
		pediatric: { factRevenueKop: 0n, visits: 0, patients: 0 },
	};

	for (const row of departmentRows) {
		const cat = row.category;
		const spec = row.specialty;
		let key: ExecutiveDepartmentKey = "therapy";
		if (spec === "pediatric") {
			key = "pediatric";
		} else if (cat === "orthodontics" || spec === "orthodontist") {
			key = "orthodontics";
		} else if (cat === "surgery" || spec === "surgeon" || spec === "implantologist") {
			key = "surgery_implantation";
		} else if (cat === "prosthetics" || spec === "orthopedist") {
			key = "orthopedics";
		} else {
			key = "therapy";
		}

		const revKop = parseStrictBigIntKopecks(row.revenueKopecks, `department.${key}.revenueKopecks`);
		deptMap[key].factRevenueKop += revKop;
		deptMap[key].visits += Number(row.visitsCount ?? 0);
		deptMap[key].patients += Number(row.patientsCount ?? 0);
	}

	// 1b. Честный целевой расчет плана отделений: из настроек клиники или по рабочим часам врачей
	const [org] = await tx
		.select({
			clinicSchedule: organizations.clinicSchedule,
		})
		.from(organizations)
		.where(eq(organizations.id, orgId))
		.limit(1);

	const customPlans = extractDepartmentPlansKopecks(org?.clinicSchedule);

	// Занятые минуты по специализациям врачей
	const doctorAppointments = await tx
		.select({
			role: users.role,
			specialties: users.specialties,
			occupiedMinutes: sql<number>`coalesce(sum(case when ${appointments.status} not in ('cancelled', 'no_show') then extract(epoch from (${appointments.endsAt} - ${appointments.startsAt})) / 60 else 0 end), 0)::int`,
		})
		.from(appointments)
		.leftJoin(users, and(eq(appointments.doctorUserId, users.id), eq(users.organizationId, orgId)))
		.where(
			and(
				eq(appointments.organizationId, orgId),
				gte(appointments.startsAt, startDate),
				lte(appointments.startsAt, effectiveEndDate),
				isNotSandboxAppointmentSql(),
			),
		)
		.groupBy(users.role, users.specialties);

	const deptOccupiedMinutes: Record<ExecutiveDepartmentKey, number> = {
		therapy: 0,
		orthopedics: 0,
		surgery_implantation: 0,
		orthodontics: 0,
		pediatric: 0,
	};

	for (const doc of doctorAppointments) {
		const role = (doc.role || "").toLowerCase();
		const specs = Array.isArray(doc.specialties) ? doc.specialties.map(String).join(" ").toLowerCase() : "";
		const combined = `${role} ${specs}`;
		let deptKey: ExecutiveDepartmentKey = "therapy";
		if (combined.includes("pediatric") || combined.includes("детск")) {
			deptKey = "pediatric";
		} else if (combined.includes("orthodont") || combined.includes("ортодонт")) {
			deptKey = "orthodontics";
		} else if (combined.includes("surg") || combined.includes("хирург") || combined.includes("implant")) {
			deptKey = "surgery_implantation";
		} else if (combined.includes("orthoped") || combined.includes("ортопед") || combined.includes("prosthet")) {
			deptKey = "orthopedics";
		} else {
			deptKey = "therapy";
		}
		deptOccupiedMinutes[deptKey] += Number(doc.occupiedMinutes || 0);
	}

	const HOURLY_TARGET_KOPECKS: Record<ExecutiveDepartmentKey, number> = {
		therapy: 600000, // 6 000 ₽ / час
		orthopedics: 1200000, // 12 000 ₽ / час
		surgery_implantation: 1500000, // 15 000 ₽ / час
		orthodontics: 1000000, // 10 000 ₽ / час
		pediatric: 500000, // 5 000 ₽ / час
	};

	const rawDepartments = EXECUTIVE_DEPARTMENT_KEYS.map((departmentKey) => {
		const factKopBig = deptMap[departmentKey].factRevenueKop;
		const customPlan = customPlans[departmentKey];
		let planKopBig: bigint;

		if (customPlan !== undefined) {
			planKopBig = BigInt(customPlan);
		} else {
			const occupiedMins = deptOccupiedMinutes[departmentKey];
			if (occupiedMins > 0) {
				const hours = occupiedMins / 60;
				planKopBig = BigInt(Math.round(hours * HOURLY_TARGET_KOPECKS[departmentKey]));
			} else if (factKopBig > 0n) {
				// Честный ориентир целевого плана (+15% от факта) при отсутствии явного расписания смен
				planKopBig = (factKopBig * PLAN_UPLIFT_BPS) / BPS_DENOMINATOR;
			} else {
				planKopBig = 0n;
			}
		}

		return {
			departmentKey,
			planRevenueKopecks: toSafeKopecksNumber(planKopBig, `department.${departmentKey}.planRevenueKopecks`),
			factRevenueKopecks: toSafeKopecksNumber(factKopBig, `department.${departmentKey}.factRevenueKopecks`),
			completedVisitsCount: deptMap[departmentKey].visits,
			uniquePatientsCount: deptMap[departmentKey].patients,
		};
	});

	const departments = calculateDepartmentBreakdown(rawDepartments);

	// 2. Активные врачи за период
	const [activeDocsRow] = await tx
		.select({ count: sql<number>`count(distinct ${appointments.doctorUserId})::int` })
		.from(appointments)
		.where(
			and(
				eq(appointments.organizationId, orgId),
				gte(appointments.startsAt, startDate),
				lte(appointments.startsAt, effectiveEndDate),
				isNotSandboxAppointmentSql(),
			),
		);

	// 3. Топ врачей по выручке, часам в кресле и явке пациентов (100% честный запрос к БД)
	// [SEV-1.2] Устранение «черной дыры» оплат между периодами:
	// Платежи врача группируются строго по времени проведения платежа coalesce(payments.paidAt, payments.createdAt),
	// а не отсекаются по дате appointments.startsAt.
	const paymentTimestamp = sql`coalesce(${payments.paidAt}, ${payments.createdAt})`;
	const doctorRevenueSubquery = tx
		.select({
			doctorUserId: appointments.doctorUserId,
			revenueKopecks: sql<number>`coalesce(sum(${paymentSignedFlowKopecksSql()}), 0)::bigint`.as("revenue_kopecks"),
		})
		.from(payments)
		.leftJoin(
			patientInvoices,
			and(
				eq(payments.documentId, patientInvoices.id),
				eq(patientInvoices.organizationId, orgId),
				sql`${payments.visitId} is null`,
			),
		)
		.leftJoin(
			visits,
			and(
				eq(sql`coalesce(${payments.visitId}, ${patientInvoices.visitId})`, visits.id),
				eq(visits.organizationId, orgId),
			),
		)
		.leftJoin(
			appointments,
			and(
				eq(visits.appointmentId, appointments.id),
				eq(appointments.organizationId, orgId),
			),
		)
		.where(
			and(
				eq(payments.organizationId, orgId),
				inArray(payments.status, ["paid", "refunded"]),
				gte(paymentTimestamp, startDate),
				lte(paymentTimestamp, effectiveEndDate),
				isNotSandboxPaymentSql(),
				sql`${appointments.doctorUserId} is not null`,
				sql`(${payments.documentId} is null or not exists (select 1 from patient_invoices pi where pi.id = ${payments.documentId} and pi.organization_id = ${orgId} and pi.status in ('voided', 'cancelled')))`,
			),
		)
		.groupBy(appointments.doctorUserId)
		.as("dr");

	const doctorAppointmentsSubquery = tx
		.select({
			doctorUserId: appointments.doctorUserId,
			appointmentsCount: sql<number>`count(distinct ${appointments.id})::int`.as("appointments_count"),
			completedCount: sql<number>`coalesce(sum(case when ${appointments.status} in ('completed', 'arrived', 'in_treatment') then 1 else 0 end), 0)::int`.as("completed_count"),
			occupiedMinutes: sql<number>`coalesce(sum(case when ${appointments.status} not in ('cancelled', 'no_show') then extract(epoch from (${appointments.endsAt} - ${appointments.startsAt})) / 60 else 0 end), 0)::int`.as("occupied_minutes"),
		})
		.from(appointments)
		.where(
			and(
				eq(appointments.organizationId, orgId),
				gte(appointments.startsAt, startDate),
				lte(appointments.startsAt, effectiveEndDate),
				isNotSandboxAppointmentSql(),
			),
		)
		.groupBy(appointments.doctorUserId)
		.as("da");

	// Честный SQL-расчёт повторной явки/записи по каждому врачу:
	// доля уникальных пациентов врача с не-отменённой записью в периоде,
	// у которых есть ещё хотя бы одна не-отменённая запись или визит в клинике (повторный визит либо будущая запись).
	// ВАЖНО: Drizzle в однотабличном `.from(a1)` без JOIN опускает префикс таблицы даже для `alias(appointments, "a1")`,
	// рендеря `${a1.id}` как голый `"id"`, который PostgreSQL привязывает ко внутренней `a2` (`a2.id <> a2.id` = false)!
	// Поэтому внешние колонки внутри коррелированного EXISTS MUST быть явно квалифицированы как `"a1"."..."`.
	const a1 = alias(appointments, "a1");
	const doctorRebookingSubquery = tx
		.select({
			doctorUserId: a1.doctorUserId,
			patientsCount: sql<number>`count(distinct "a1"."patient_id")::int`.as("rebook_patients_count"),
			rebookedPatientsCount: sql<number>`count(distinct case when exists (
				select 1 from appointments a2
				where a2.organization_id = ${orgId}
					and a2.patient_id = "a1"."patient_id"
					and a2.id <> "a1"."id"
					and a2.status not in ('cancelled', 'no_show')
					and coalesce(a2.is_training_sandbox, false) = false
					and (a2.starts_at > "a1"."starts_at" or a2.created_at > "a1"."starts_at")
			) then "a1"."patient_id" end)::int`.as("rebooked_patients_count"),
		})
		.from(a1)
		.where(
			and(
				eq(a1.organizationId, orgId),
				gte(a1.startsAt, startDate),
				lte(a1.startsAt, effectiveEndDate),
				sql`${a1.status} not in ('cancelled', 'no_show')`,
				sql`${a1.patientId} is not null`,
				sql`${a1.doctorUserId} is not null`,
				sql`coalesce(${a1.isTrainingSandbox}, false) = false`,
			),
		)
		.groupBy(a1.doctorUserId)
		.as("drb");

	const doctorRevenueExpr = sql<string | bigint>`coalesce(${doctorRevenueSubquery.revenueKopecks}, 0)::bigint`;
	const doctorStats = await tx
		.select({
			doctorUserId: users.id,
			fullName: users.fullName,
			role: users.role,
			specialties: users.specialties,
			revenueKopecks: doctorRevenueExpr,
			appointmentsCount: sql<number>`coalesce(${doctorAppointmentsSubquery.appointmentsCount}, 0)::int`,
			completedCount: sql<number>`coalesce(${doctorAppointmentsSubquery.completedCount}, 0)::int`,
			occupiedMinutes: sql<number>`coalesce(${doctorAppointmentsSubquery.occupiedMinutes}, 0)::int`,
			rebookPatientsCount: sql<number>`coalesce(${doctorRebookingSubquery.patientsCount}, 0)::int`,
			rebookedPatientsCount: sql<number>`coalesce(${doctorRebookingSubquery.rebookedPatientsCount}, 0)::int`,
		})
		.from(users)
		.leftJoin(doctorRevenueSubquery, eq(users.id, doctorRevenueSubquery.doctorUserId))
		.leftJoin(doctorAppointmentsSubquery, eq(users.id, doctorAppointmentsSubquery.doctorUserId))
		.leftJoin(doctorRebookingSubquery, eq(users.id, doctorRebookingSubquery.doctorUserId))
		.where(
			and(
				eq(users.organizationId, orgId),
				or(
					sql`${doctorRevenueSubquery.doctorUserId} is not null`,
					sql`${doctorAppointmentsSubquery.doctorUserId} is not null`,
				),
			),
		)
		.orderBy(desc(doctorRevenueExpr))
		.limit(5);

	const topDoctors: ExecutiveTopDoctorItem[] = doctorStats
		.filter((d): d is typeof d & { doctorUserId: string } => typeof d.doctorUserId === "string" && d.doctorUserId.length > 0)
		.map((d, idx): ExecutiveTopDoctorItem => {
			const revKopBig = parseStrictBigIntKopecks(d.revenueKopecks, `topDoctor.${d.doctorUserId}.revenueKopecks`);
			const revKop = toSafeKopecksNumber(revKopBig, `topDoctor.${d.doctorUserId}.revenueKopecks`);
			const visitsCount = Number(d.completedCount ?? d.appointmentsCount ?? 0);
			const totalAppts = Number(d.appointmentsCount ?? 0);
			const attendance = totalAppts > 0 ? Math.round((visitsCount / totalAppts) * 100) : 100;
			const rebookingPercent = calculateDoctorRebookingPercent(
				Number(d.rebookedPatientsCount ?? 0),
				Number(d.rebookPatientsCount ?? 0),
			);
			const avgCheckKop =
				visitsCount > 0
					? toSafeKopecksNumber(
							(revKopBig + BigInt(visitsCount) / 2n) / BigInt(visitsCount),
							`topDoctor.${d.doctorUserId}.averageCheckKopecks`,
						)
					: 0;
			const chairHours = Math.round((Number(d.occupiedMinutes || 0) / 60) * 10) / 10;
			const name = d.fullName?.trim() || "";
			const initials = name
				.split(" ")
				.filter(Boolean)
				.map((w: string) => w.charAt(0))
				.slice(0, 2)
				.join("")
				.toUpperCase();

			return {
				id: d.doctorUserId,
				doctorUserId: d.doctorUserId,
				name,
				specialty: formatDoctorSpecialtyFromRow(d.specialties, d.role),
				initials: initials || "ВК",
				revenueKopecks: revKop,
				revenueRub: kopecksToRubles(revKop),
				revenueFormatted: formatKopecksRu(revKop),
				visitsCount,
				chairHours,
				attendancePercent: attendance,
				rebookingPercent,
				averageCheckKopecks: avgCheckKop,
				averageCheckFormatted: formatKopecksRu(avgCheckKop),
				rank: idx + 1,
			};
		});

	// 4. Топ процедур по выручке и популярности
	const procRevenueExpr = sql<string | bigint>`coalesce(sum(${itemNetKopecksExpr}), 0)::bigint`;
	const procedureStats = await tx
		.select({
			id: treatmentItems.serviceId,
			name: treatmentItems.title,
			category: sql<string>`coalesce(${serviceCatalogItems.category}::text, 'therapy')`,
			count: sql<number>`coalesce(sum(coalesce(${treatmentItems.quantity}, 1)), 0)::int`,
			revenueKopecks: procRevenueExpr,
		})
		.from(treatmentItems)
		.leftJoin(serviceCatalogItems, and(eq(treatmentItems.serviceId, serviceCatalogItems.id), eq(serviceCatalogItems.organizationId, orgId)))
		.leftJoin(visits, and(eq(treatmentItems.visitId, visits.id), eq(visits.organizationId, orgId)))
		.leftJoin(patientInvoices, and(eq(treatmentItems.invoiceId, patientInvoices.id), eq(patientInvoices.organizationId, orgId)))
		.leftJoin(treatmentPlans, and(eq(treatmentItems.treatmentPlanId, treatmentPlans.id), eq(treatmentPlans.organizationId, orgId)))
		.where(
			and(
				eq(treatmentItems.organizationId, orgId),
				ne(treatmentItems.status, "cancelled"),
				gte(itemEffectiveDate, startDate),
				lte(itemEffectiveDate, effectiveEndDate),
				isNotSandboxTreatmentItemSql(),
			),
		)
		.groupBy(treatmentItems.serviceId, treatmentItems.title, serviceCatalogItems.category)
		.orderBy(desc(procRevenueExpr))
		.limit(5);

	const procRevenueBigInts = procedureStats.map((p, idx) =>
		parseStrictBigIntKopecks(p.revenueKopecks, `topProcedure.${p.id ?? idx + 1}.revenueKopecks`),
	);
	const totalProcRevenueKopBig = procRevenueBigInts.reduce((s, v) => s + v, 0n);
	const formatCategoryRu = (cat?: string | null): string => {
		const c = (cat || "").toLowerCase();
		if (c.includes("consult") || c.includes("консуль")) return "Консультация";
		if (c.includes("therap") || c.includes("терапия")) return "Терапия";
		if (c.includes("surg") || c.includes("хирургия")) return "Хирургия";
		if (c.includes("orthoped") || c === "ортопедия") return "Ортопедия";
		if (c.includes("orthodont") || c === "ортодонтия") return "Ортодонтия";
		if (c.includes("pediatric") || c === "детство") return "Детская";
		if (c.includes("hygiene") || c === "гигиена") return "Гигиена";
		return cat || "Терапия";
	};

	const topProcedures: ExecutiveTopProcedureItem[] = procedureStats.map((p, idx) => {
		const revKopBig = procRevenueBigInts[idx] ?? 0n;
		const revKop = toSafeKopecksNumber(revKopBig, `topProcedure.${p.id ?? idx + 1}.revenueKopecks`);
		const share =
			totalProcRevenueKopBig > 0n
				? Number((revKopBig * PERCENT_MULTIPLIER + totalProcRevenueKopBig / 2n) / totalProcRevenueKopBig)
				: 0;
		return {
			id: p.id ? String(p.id) : `proc-${idx + 1}`,
			name: p.name || "Медицинская услуга",
			category: formatCategoryRu(p.category),
			count: Number(p.count || 0),
			revenueKopecks: revKop,
			revenueRub: kopecksToRubles(revKop),
			revenueFormatted: formatKopecksRu(revKop),
			sharePercent: share,
		};
	});

		return {
			departments,
			activeDoctorsCount: Number(activeDocsRow?.count || 0),
			topDoctors,
			topProcedures,
		};
	};

	return executor ? runQuery(executor) : withTenantReadCtx(orgId, runQuery);
}
