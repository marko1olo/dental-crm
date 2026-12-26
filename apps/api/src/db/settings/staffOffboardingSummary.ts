/**
 * apps/api/src/db/settings/staffOffboardingSummary.ts
 *
 * Неблокирующий аудит клинических и финансовых хвостов сотрудника при увольнении/деактивации
 * (8e / 08W-B) и транзакционная пакетная передача обязанностей действующему врачу клиники.
 *
 * Инварианты:
 * - Работает строго внутри переданного `tx: TenantDb` (0 глобального `db`, 0 `SELECT *`, 0 N+1).
 * - Явный фильтр `organizationId` в каждом запросе и каждом JOIN (защита от cross-tenant BOLA).
 * - Все денежные суммы `*Kopecks` считаются в PostgreSQL `BIGINT` и возвращаются строкой через
 *   `formatBigIntForJson` (0 потерь точности IEEE-754, 0 `/ 100`).
 * - Реальная схема PG18: отдельных таблиц `payroll_advances` / `payroll_statements` в БД нет;
 *   учитываются `doctor_payroll_statements`, `payroll_clawback_adjustments` и неотработанные авансы
 *   ортодонта в `ortho_treatment_courses`. У `installment_contracts` нет `doctor_id` — связь идёт
 *   через `treatment_plans` (`doctor_id` / `curator_id`).
 */

import { and, desc, eq, gte, inArray, notInArray, or, sql } from "drizzle-orm";
import { formatBigIntForJson, toBigIntKopecks } from "../../lib/moneyBigint.js";
import type { TenantDb } from "../rls.js";
import {
	appointments,
	doctorPayrollStatements,
	installmentContracts,
	labOrders,
	orthoTreatmentCourses,
	payrollClawbackAdjustments,
	treatmentPlans,
} from "../schema.js";

export const STAFF_AUDIT_ACTION_DEACTIVATED = "STAFF_DEACTIVATED" as const;
export const STAFF_AUDIT_ACTION_RESPONSIBILITIES_REASSIGNED =
	"STAFF_RESPONSIBILITIES_REASSIGNED" as const;

export const DOCTOR_REASSIGN_ALLOWED_ROLES = [
	"doctor",
	"head_doctor",
	"owner",
] as const;

const ACTIVE_FUTURE_APPOINTMENT_STATUSES = [
	"planned",
	"confirmed",
	"arrived",
	"in_treatment",
] as const;

const ACTIVE_TREATMENT_PLAN_STATUSES = ["Draft", "Active", "Approved"] as const;
const ACTIVE_INSTALLMENT_STATUSES = ["active", "overdue"] as const;
const ACTIVE_ORTHO_COURSE_STATUSES = ["active", "retention"] as const;
const CLOSED_LAB_ORDER_STATUSES = ["completed", "cancelled"] as const;

export interface StaffOffboardingSummary {
	readonly futureAppointmentsCount: number;
	readonly futureDoctorAppointmentsCount: number;
	readonly futureAssistantAppointmentsCount: number;
	readonly activeTreatmentPlansCount: number;
	readonly activeInstallmentContractsCount: number;
	readonly activeInstallmentRemainingKopecks: string;
	readonly activeOrthoCoursesCount: number;
	readonly orthoUnearnedAdvanceKopecks: string;
	readonly openLabOrdersCount: number;
	readonly openLabOrdersCostKopecks: string;
	readonly unpaidPayrollStatementsCount: number;
	readonly unpaidPayrollPayoutKopecks: string;
	readonly payrollDebtCarryOverKopecks: string;
	readonly pendingPayrollClawbacksCount: number;
	readonly pendingPayrollClawbacksKopecks: string;
	readonly telegramUnlinkedCount: number;
	readonly sessionsRevokedCount: number;
}

export interface StaffOffboardingReassignScope {
	readonly appointments: boolean;
	readonly treatmentPlans: boolean;
	readonly orthoCourses: boolean;
	readonly labOrders: boolean;
}

export interface StaffOffboardingReassignResult {
	readonly reassignedAppointmentsCount: number;
	readonly conflictingAppointmentsCount: number;
	readonly conflictingAppointmentIds: string[];
	readonly reassignedTreatmentPlansCount: number;
	readonly reassignedOrthoCoursesCount: number;
	readonly reassignedLabOrdersCount: number;
}

function normalizePgBigIntString(raw: unknown): string {
	if (typeof raw === "bigint" || typeof raw === "number" || typeof raw === "string") {
		return formatBigIntForJson(toBigIntKopecks(raw));
	}
	return "0";
}

/**
 * Возвращает количество будущих активных записей, где сотрудник назначен врачом или ассистентом.
 * Никогда не блокирует деактивацию — используется для честной сводки администратору.
 */
export async function countStaffFutureAppointmentsInTx(
	tx: TenantDb,
	organizationId: string,
	staffId: string,
): Promise<number> {
	const now = new Date();
	const [row] = await tx
		.select({
			count: sql<number>`count(*)::int`,
		})
		.from(appointments)
		.where(
			and(
				eq(appointments.organizationId, organizationId),
				or(
					eq(appointments.doctorUserId, staffId),
					eq(appointments.assistantUserId, staffId),
				),
				gte(appointments.startsAt, now),
				inArray(appointments.status, [...ACTIVE_FUTURE_APPOINTMENT_STATUSES]),
			),
		);
	return row?.count ?? 0;
}

/**
 * Полный неблокирующий аудит клинических и финансовых хвостов сотрудника внутри текущей TX.
 */
export async function getStaffOffboardingSummaryInTx(
	tx: TenantDb,
	organizationId: string,
	staffId: string,
	options?: {
		readonly telegramUnlinkedCount?: number | undefined;
		readonly sessionsRevokedCount?: number | undefined;
	},
): Promise<StaffOffboardingSummary> {
	const now = new Date();

	const [apptRow] = await tx
		.select({
			totalCount: sql<number>`count(*)::int`,
			asDoctorCount: sql<number>`count(*) filter (where ${eq(appointments.doctorUserId, staffId)})::int`,
			asAssistantCount: sql<number>`count(*) filter (where ${eq(appointments.assistantUserId, staffId)})::int`,
		})
		.from(appointments)
		.where(
			and(
				eq(appointments.organizationId, organizationId),
				or(
					eq(appointments.doctorUserId, staffId),
					eq(appointments.assistantUserId, staffId),
				),
				gte(appointments.startsAt, now),
				inArray(appointments.status, [...ACTIVE_FUTURE_APPOINTMENT_STATUSES]),
			),
		);

	const [plansRow] = await tx
		.select({
			activeCount: sql<number>`count(*)::int`,
		})
		.from(treatmentPlans)
		.where(
			and(
				eq(treatmentPlans.organizationId, organizationId),
				or(
					eq(treatmentPlans.doctorId, staffId),
					eq(treatmentPlans.curatorId, staffId),
				),
				inArray(treatmentPlans.status, [...ACTIVE_TREATMENT_PLAN_STATUSES]),
			),
		);

	const [installmentsRow] = await tx
		.select({
			activeCount: sql<number>`count(*)::int`,
			remainingKopecks: sql<string>`coalesce(sum(${installmentContracts.remainingAmountKopecks}), 0)::bigint::text`,
		})
		.from(installmentContracts)
		.innerJoin(
			treatmentPlans,
			and(
				eq(installmentContracts.treatmentPlanId, treatmentPlans.id),
				eq(treatmentPlans.organizationId, organizationId),
			),
		)
		.where(
			and(
				eq(installmentContracts.organizationId, organizationId),
				inArray(installmentContracts.status, [...ACTIVE_INSTALLMENT_STATUSES]),
				or(
					eq(treatmentPlans.doctorId, staffId),
					eq(treatmentPlans.curatorId, staffId),
				),
			),
		);

	const [orthoRow] = await tx
		.select({
			activeCount: sql<number>`count(*) filter (where ${inArray(orthoTreatmentCourses.status, [...ACTIVE_ORTHO_COURSE_STATUSES])})::int`,
			unearnedAdvanceKopecks: sql<string>`coalesce(sum(greatest(0::bigint, coalesce(${orthoTreatmentCourses.orthodontistAdvancePaidKopecks}, 0::bigint) - coalesce(${orthoTreatmentCourses.orthodontistEarnedKopecks}, 0::bigint))), 0)::bigint::text`,
		})
		.from(orthoTreatmentCourses)
		.where(
			and(
				eq(orthoTreatmentCourses.organizationId, organizationId),
				eq(orthoTreatmentCourses.doctorUserId, staffId),
				sql`${orthoTreatmentCourses.status} <> 'terminated_zozpp'`,
			),
		);

	const [labRow] = await tx
		.select({
			openCount: sql<number>`count(*)::int`,
			costKopecks: sql<string>`coalesce(sum(coalesce(${labOrders.labCostKopecks}, 0::bigint)), 0)::bigint::text`,
		})
		.from(labOrders)
		.where(
			and(
				eq(labOrders.organizationId, organizationId),
				eq(labOrders.doctorId, staffId),
				notInArray(labOrders.status, [...CLOSED_LAB_ORDER_STATUSES]),
			),
		);

	const [payrollRow] = await tx
		.select({
			unpaidCount: sql<number>`count(*) filter (where ${doctorPayrollStatements.isFinalized} = false or (${doctorPayrollStatements.paidAt} is null and ${doctorPayrollStatements.netPayoutKopecks} > 0))::int`,
			unpaidPayoutKopecks: sql<string>`coalesce(sum(greatest(0::bigint, ${doctorPayrollStatements.netPayoutKopecks})) filter (where ${doctorPayrollStatements.paidAt} is null), 0)::bigint::text`,
		})
		.from(doctorPayrollStatements)
		.where(
			and(
				eq(doctorPayrollStatements.organizationId, organizationId),
				eq(doctorPayrollStatements.doctorId, staffId),
			),
		);

	// Перенос долга берём только из последней ведомости врача (по аналогии с payrollDatasetQuery.ts),
	// иначе при суммировании по месяцам один и тот же долг удвоится.
	const [latestStatement] = await tx
		.select({
			negativeCarryOverKopecks: doctorPayrollStatements.negativeCarryOverKopecks,
		})
		.from(doctorPayrollStatements)
		.where(
			and(
				eq(doctorPayrollStatements.organizationId, organizationId),
				eq(doctorPayrollStatements.doctorId, staffId),
			),
		)
		.orderBy(
			desc(doctorPayrollStatements.period),
			desc(doctorPayrollStatements.createdAt),
		)
		.limit(1);

	const carryOverRaw = latestStatement?.negativeCarryOverKopecks ?? 0n;
	const payrollDebtCarryOverKopecks = formatBigIntForJson(
		carryOverRaw > 0n ? carryOverRaw : 0n,
	);

	const [clawbackRow] = await tx
		.select({
			pendingCount: sql<number>`count(*)::int`,
			pendingKopecks: sql<string>`coalesce(sum(coalesce(${payrollClawbackAdjustments.clawbackAmountKopecks}, 0::bigint)), 0)::bigint::text`,
		})
		.from(payrollClawbackAdjustments)
		.where(
			and(
				eq(payrollClawbackAdjustments.organizationId, organizationId),
				eq(payrollClawbackAdjustments.doctorId, staffId),
				eq(payrollClawbackAdjustments.status, "pending"),
			),
		);

	return {
		futureAppointmentsCount: apptRow?.totalCount ?? 0,
		futureDoctorAppointmentsCount: apptRow?.asDoctorCount ?? 0,
		futureAssistantAppointmentsCount: apptRow?.asAssistantCount ?? 0,
		activeTreatmentPlansCount: plansRow?.activeCount ?? 0,
		activeInstallmentContractsCount: installmentsRow?.activeCount ?? 0,
		activeInstallmentRemainingKopecks: normalizePgBigIntString(
			installmentsRow?.remainingKopecks,
		),
		activeOrthoCoursesCount: orthoRow?.activeCount ?? 0,
		orthoUnearnedAdvanceKopecks: normalizePgBigIntString(
			orthoRow?.unearnedAdvanceKopecks,
		),
		openLabOrdersCount: labRow?.openCount ?? 0,
		openLabOrdersCostKopecks: normalizePgBigIntString(labRow?.costKopecks),
		unpaidPayrollStatementsCount: payrollRow?.unpaidCount ?? 0,
		unpaidPayrollPayoutKopecks: normalizePgBigIntString(
			payrollRow?.unpaidPayoutKopecks,
		),
		payrollDebtCarryOverKopecks,
		pendingPayrollClawbacksCount: clawbackRow?.pendingCount ?? 0,
		pendingPayrollClawbacksKopecks: normalizePgBigIntString(
			clawbackRow?.pendingKopecks,
		),
		telegramUnlinkedCount: options?.telegramUnlinkedCount ?? 0,
		sessionsRevokedCount: options?.sessionsRevokedCount ?? 0,
	};
}

/**
 * Пакетная передача будущих записей, активных планов (вкл. связанные рассрочки), орто-курсов и нарядов ЗТЛ.
 * Вызывающий обязан заранее заблокировать обе строки `users` (`ORDER BY id ASC FOR UPDATE`)
 * и проверить принадлежность одной организации, активность и допустимую роль `targetDoctorId`.
 */
export async function reassignStaffResponsibilitiesInTx(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly sourceStaffId: string;
		readonly targetDoctorId: string;
		readonly targetDoctorFullName: string;
		readonly scope: StaffOffboardingReassignScope;
	},
): Promise<StaffOffboardingReassignResult> {
	const {
		organizationId,
		sourceStaffId,
		targetDoctorId,
		targetDoctorFullName,
		scope,
	} = params;
	const now = new Date();

	let reassignedAppointmentsCount = 0;
	let conflictingAppointmentsCount = 0;
	const conflictingAppointmentIds: string[] = [];

	if (scope.appointments) {
		const targetOverlapPredicate = sql`EXISTS (
			SELECT 1
			FROM appointments AS tgt
			WHERE tgt.organization_id = ${organizationId}::uuid
				AND tgt.doctor_user_id = ${targetDoctorId}::uuid
				AND tgt.is_overbooking = false
				AND tgt.status NOT IN ('cancelled', 'no_show')
				AND tgt.id <> "appointments"."id"
				AND tgt.starts_at < "appointments"."ends_at"
				AND tgt.ends_at > "appointments"."starts_at"
		)`;

		const baseSourceFutureApptsCond = and(
			eq(appointments.organizationId, organizationId),
			eq(appointments.doctorUserId, sourceStaffId),
			gte(appointments.startsAt, now),
			inArray(appointments.status, [...ACTIVE_FUTURE_APPOINTMENT_STATUSES]),
		);

		const conflictCond = and(
			baseSourceFutureApptsCond,
			eq(appointments.isOverbooking, false),
			targetOverlapPredicate,
		);

		const [conflictCountRow] = await tx
			.select({ count: sql<number>`count(*)::int` })
			.from(appointments)
			.where(conflictCond);
		conflictingAppointmentsCount = conflictCountRow?.count ?? 0;

		if (conflictingAppointmentsCount > 0) {
			const conflictRows = await tx
				.select({ id: appointments.id })
				.from(appointments)
				.where(conflictCond)
				.orderBy(appointments.startsAt)
				.limit(50);
			for (const row of conflictRows) {
				conflictingAppointmentIds.push(row.id);
			}
		}

		const updatedAppts = await tx
			.update(appointments)
			.set({
				doctorUserId: targetDoctorId,
				updatedAt: now,
			})
			.where(
				and(
					baseSourceFutureApptsCond,
					or(
						eq(appointments.isOverbooking, true),
						sql`NOT (${targetOverlapPredicate})`,
					),
				),
			)
			.returning({ id: appointments.id });
		reassignedAppointmentsCount = updatedAppts.length;
	}

	let reassignedTreatmentPlansCount = 0;
	if (scope.treatmentPlans) {
		const updatedPlanIds = new Set<string>();
		const doctorUpdated = await tx
			.update(treatmentPlans)
			.set({
				doctorId: targetDoctorId,
				updatedAt: now,
			})
			.where(
				and(
					eq(treatmentPlans.organizationId, organizationId),
					eq(treatmentPlans.doctorId, sourceStaffId),
					inArray(treatmentPlans.status, [...ACTIVE_TREATMENT_PLAN_STATUSES]),
				),
			)
			.returning({ id: treatmentPlans.id });
		for (const row of doctorUpdated) updatedPlanIds.add(row.id);

		const curatorUpdated = await tx
			.update(treatmentPlans)
			.set({
				curatorId: targetDoctorId,
				curatorName: targetDoctorFullName,
				updatedAt: now,
			})
			.where(
				and(
					eq(treatmentPlans.organizationId, organizationId),
					eq(treatmentPlans.curatorId, sourceStaffId),
					inArray(treatmentPlans.status, [...ACTIVE_TREATMENT_PLAN_STATUSES]),
				),
			)
			.returning({ id: treatmentPlans.id });
		for (const row of curatorUpdated) updatedPlanIds.add(row.id);

		reassignedTreatmentPlansCount = updatedPlanIds.size;
	}

	let reassignedOrthoCoursesCount = 0;
	if (scope.orthoCourses) {
		const updatedOrtho = await tx
			.update(orthoTreatmentCourses)
			.set({
				doctorUserId: targetDoctorId,
				updatedAt: now,
			})
			.where(
				and(
					eq(orthoTreatmentCourses.organizationId, organizationId),
					eq(orthoTreatmentCourses.doctorUserId, sourceStaffId),
					inArray(orthoTreatmentCourses.status, [...ACTIVE_ORTHO_COURSE_STATUSES]),
				),
			)
			.returning({ id: orthoTreatmentCourses.id });
		reassignedOrthoCoursesCount = updatedOrtho.length;
	}

	let reassignedLabOrdersCount = 0;
	if (scope.labOrders) {
		const updatedLabs = await tx
			.update(labOrders)
			.set({
				doctorId: targetDoctorId,
				doctorName: targetDoctorFullName,
				updatedAt: now,
			})
			.where(
				and(
					eq(labOrders.organizationId, organizationId),
					eq(labOrders.doctorId, sourceStaffId),
					notInArray(labOrders.status, [...CLOSED_LAB_ORDER_STATUSES]),
				),
			)
			.returning({ id: labOrders.id });
		reassignedLabOrdersCount = updatedLabs.length;
	}

	return {
		reassignedAppointmentsCount,
		conflictingAppointmentsCount,
		conflictingAppointmentIds,
		reassignedTreatmentPlansCount,
		reassignedOrthoCoursesCount,
		reassignedLabOrdersCount,
	};
}
