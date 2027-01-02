import { and, eq, gte, inArray, lte } from "drizzle-orm";
import {
	basisPointsFromPercent,
	calculateDoctorPeriodPayroll,
	percentageOfKopecks,
	rublesToKopecks,
	type DoctorTodayEarningsSummary,
} from "@dental/shared";
import type { TenantDb } from "../../db/rls.js";
import {
	appointments,
	treatmentPlans,
	users,
} from "../../db/schema.js";
import {
	isNotSandboxAppointmentSql,
	isNotSandboxTreatmentPlanSql,
} from "../../services/finance/trainingSandboxIsolation.js";
import { fetchDoctorPayrollDataset } from "../doctorPayrollDbQueries.js";
import { buildDoctorOrderEarningsBreakdown } from "../payrollModules/payrollDatasetAssembly.js";
import {
	resolveClinicTimeZone,
	resolveDoctorCommissionContext,
	resolveDoctorPayrollSettings,
	resolvePeriodDateBoundsInTimeZone,
} from "../payrollModules/payrollTypesAndQueries.js";

const PLANNED_APPOINTMENT_STATUSES = new Set([
	"planned",
	"confirmed",
	"arrived",
	"waiting",
	"in_chair",
	"in_progress",
]);

export interface ComputeDoctorTodayEarningsParams {
	readonly tx: TenantDb;
	readonly organizationId: string;
	readonly doctorId: string;
	readonly dateIso: string;
	readonly visitIdForDelta?: string | undefined;
}

export interface ComputeDoctorTodayEarningsResult {
	readonly summary: DoctorTodayEarningsSummary;
	readonly visitEarningsDeltaKopecks: number;
	readonly commissionRateConfigured: boolean;
}

function resolveTreatmentPlanTotalKopecks(plan: {
	totalPriceKopecks: bigint | number | null;
	totalPriceRub?: string | number | null | undefined;
	totalPrice: string | number | null;
}): number {
	if (plan.totalPriceKopecks != null) {
		const kop = Number(plan.totalPriceKopecks);
		if (Number.isFinite(kop) && kop > 0) return Math.round(kop);
	}
	const rub = Number(plan.totalPriceRub ?? plan.totalPrice ?? 0);
	if (Number.isFinite(rub) && rub > 0) {
		return rublesToKopecks(rub);
	}
	return 0;
}

export async function computeDoctorTodayEarningsInTx(
	params: ComputeDoctorTodayEarningsParams,
): Promise<ComputeDoctorTodayEarningsResult> {
	const { tx, organizationId, doctorId, dateIso, visitIdForDelta } = params;
	const dayStr = dateIso.slice(0, 10);
	// Канон дат (мандат 8bm/досье S05-D1): «сегодня» — календарный день в
	// таймзоне клиники, а не UTC-полуночье. Границы суток строятся по оффсету
	// зоны, иначе приёмы утра/вечера съезжают в соседний день.
	const clinicTimeZone = await resolveClinicTimeZone(tx, organizationId);
	const { fromDate, toDate } = resolvePeriodDateBoundsInTimeZone(
		dayStr,
		dayStr,
		clinicTimeZone,
	);

	const [docUser] = await tx
		.select({
			id: users.id,
			fullName: users.fullName,
			specialties: users.specialties,
			uiPreferences: users.uiPreferences,
		})
		.from(users)
		.where(and(eq(users.id, doctorId), eq(users.organizationId, organizationId)))
		.limit(1);

	const commCtx = await resolveDoctorCommissionContext(tx, organizationId, doctorId, undefined, {
		effectiveAsOfDate: toDate,
	});

	const dataset = await fetchDoctorPayrollDataset({
		orgId: organizationId,
		resolvedDocId: doctorId,
		fromStr: dayStr,
		toStr: dayStr,
		fromDate,
		toDate,
		tx,
	});

	const todayAppointments = await tx
		.select({
			id: appointments.id,
			status: appointments.status,
			treatmentPlanId: appointments.treatmentPlanId,
		})
		.from(appointments)
		.where(
			and(
				eq(appointments.organizationId, organizationId),
				eq(appointments.doctorUserId, doctorId),
				gte(appointments.startsAt, fromDate),
				lte(appointments.startsAt, toDate),
				isNotSandboxAppointmentSql(),
			),
		);

	const doctorSettings = resolveDoctorPayrollSettings(docUser?.uiPreferences);
	const specId = Array.isArray(docUser?.specialties) && docUser.specialties[0]
		? String(docUser.specialties[0]).trim()
		: "";
	const baseCommissionPercent = commCtx.basePercent;
	const commissionRateConfigured = commCtx.rateConfigured;

	const enrichedCompletedServices = dataset.completedServices.map((cs) => ({
		...cs,
		customCommissionPercent: commCtx.resolveServiceCommissionPercent(
			cs.category,
			cs.serviceNameRu,
			cs.serviceCode,
		),
	}));

	// A61-09: route shift summary through the exact same SSOT engine as doctorMyEarningsHandler
	// so lab costs, materials, refunds/stornos, and IDENT salary model cannot diverge.
	const identSalaryModel = "net_proportional_discount" as const;
	const cashAdvancePolicy = "proportional" as const;
	const resolvedPayoutModel = doctorSettings.payoutModel;
	const resolvedChairRentalKop =
		resolvedPayoutModel === "chair_rental"
			? dataset.shiftsCount * doctorSettings.defaultShiftRateKop
			: 0;

	const payrollResult = calculateDoctorPeriodPayroll({
		doctorId,
		doctorName: docUser?.fullName?.trim() || "",
		specialtyId: specId,
		periodStartIso: dayStr,
		periodEndIso: dayStr,
		clinicTimezone: clinicTimeZone,
		services: enrichedCompletedServices,
		customBasePercentage: baseCommissionPercent,
		categoryRates: commCtx.categoryRatesMap,
		payoutModel: resolvedPayoutModel,
		chairRentalKop: resolvedChairRentalKop,
		advancePayoutKop: 0,
		taxRegime: doctorSettings.taxRegime,
		refundDeductions: dataset.refundDeductions,
		unallocatedLabKop: dataset.unallocatedLabKop,
		identSalaryModel,
		cashAdvancePolicy,
		priorDebtCarryOverKop: 0,
		cumulativeYtdGrossKop: dataset.cumulativeYtdGrossKop ?? 0,
	});

	const orderBreakdown = buildDoctorOrderEarningsBreakdown({
		orders: dataset.orders,
		stornoItems: payrollResult.stornoItems,
		refundVisitIdByPaymentId: dataset.refundVisitIdByPaymentId,
		identSalaryModel,
		cashAdvancePolicy,
		payoutModel: resolvedPayoutModel,
		resolveCommissionPercent: commCtx.resolveServiceCommissionPercent,
	});

	let visitEarningsDeltaKopecks = 0;
	const completedVisitIds = new Set<string>();
	for (const order of dataset.orders) {
		if (visitIdForDelta && order.visitId === visitIdForDelta) {
			visitEarningsDeltaKopecks += orderBreakdown.byOrderId.get(order.id)?.earnedKop ?? 0;
		}
		if (order.visitId) {
			completedVisitIds.add(order.visitId);
		}
	}

	const visitGrossTodayKopecks = dataset.orders.reduce(
		(sum, ord) => sum + Math.max(0, Math.round(ord.grossKopecks)),
		0,
	);
	// grossTodayKopecks reflects patient gross billed/paid revenue (matching existing contract in doctorPayroll.test.ts:939),
	// while earnedTodayKopecks comes 1:1 from calculateDoctorPeriodPayroll (after salaryPriceKopecks, ZTL, materials, and refunds).
	const grossTodayKopecks =
		visitGrossTodayKopecks > 0
			? visitGrossTodayKopecks
			: Math.max(0, Math.round(payrollResult.totalGrossRevenueKop));
	const earnedTodayKopecks = Math.max(0, Math.round(payrollResult.grossPayoutBeforeTaxKop));

	const completedAppointmentCount = todayAppointments.filter(
		(a) => a.status === "completed",
	).length;
	const completedVisitsCount = Math.max(
		completedAppointmentCount,
		completedVisitIds.size,
	);

	const plannedPlanIds = Array.from(
		new Set(
			todayAppointments.flatMap((a) =>
				PLANNED_APPOINTMENT_STATUSES.has(a.status) &&
				typeof a.treatmentPlanId === "string" &&
				a.treatmentPlanId.length > 0
					? [a.treatmentPlanId]
					: [],
			),
		),
	);

	let plannedEarningsKopecks = 0;
	if (plannedPlanIds.length > 0) {
		const plans = await tx
			.select({
				id: treatmentPlans.id,
				totalPriceKopecks: treatmentPlans.totalPriceKopecks,
				totalPrice: treatmentPlans.totalPrice,
			})
			.from(treatmentPlans)
			.where(
				and(
					eq(treatmentPlans.organizationId, organizationId),
					inArray(treatmentPlans.id, plannedPlanIds),
					isNotSandboxTreatmentPlanSql(),
				),
			);

		const planTotalById = new Map<string, number>();
		for (const plan of plans) {
			planTotalById.set(plan.id, resolveTreatmentPlanTotalKopecks(plan));
		}

		const baseBps = basisPointsFromPercent(baseCommissionPercent);
		for (const appt of todayAppointments) {
			if (!PLANNED_APPOINTMENT_STATUSES.has(appt.status) || !appt.treatmentPlanId) {
				continue;
			}
			const planGrossKop = planTotalById.get(appt.treatmentPlanId) ?? 0;
			if (planGrossKop > 0) {
				plannedEarningsKopecks += percentageOfKopecks(planGrossKop, baseBps);
			}
		}
	}

	return {
		summary: {
			earnedTodayKopecks: Math.max(0, Math.round(earnedTodayKopecks)),
			grossTodayKopecks: Math.max(0, Math.round(grossTodayKopecks)),
			commissionPercent: baseCommissionPercent,
			completedVisitsCount,
			plannedEarningsKopecks: Math.max(0, Math.round(plannedEarningsKopecks)),
		},
		visitEarningsDeltaKopecks: Math.max(0, Math.round(visitEarningsDeltaKopecks)),
		commissionRateConfigured,
	};
}
