/**
 * payrollSettlementHandlers.ts  Settlement period close/reopen handlers.
 * Decomposed in modular refactoring.
 */

import type { FastifyReply, FastifyRequest } from "fastify";
import { and, asc, eq, gte, lte, sql } from "drizzle-orm";
import { calculateDoctorPeriodPayroll, formatShortEntityCode, isValidUuid, kopecksToRubles, rublesToKopecks, type CashAdvanceAllocationPolicy, type IdentSalaryModel } from "@dental/shared";
import { withTenantReadCtx, withTenantWriteCtx, type TenantDb } from "../../db/rls.js";
import {
	appointments,
	doctorPayrollStatements,
	organizations,
	patientInvoices,
	payments,
	treatmentPlans,
	users,
	visits,
} from "../../db/schema.js";
import {
	isNonSoloDoctorInCashbox,
	CASHBOX_TEAM_DOCTOR_REFUSAL_MESSAGE,
} from "../../security/cashboxAccessGuard.js";
import { permissionRefusalMessage, roleHasPermissionWithOverrides } from "../../security/permissions.js";
import { fetchRoleMatrixOverrides } from "../../security/permissionsModules/permissionGuards.js";
import { requirePayoutAccess } from "../billingRoutes/payoutAccessService.js";
import {
	acquirePayrollStatementAdvisoryLock,
	closeSettlementPeriodInDb,
	reopenSettlementPeriodInDb,
	resolveDoctorUserUuid,
} from "../payrollSettlementDbQueries.js";
import {
	fetchActiveDoctorProfiles,
	fetchDoctorPayrollDataset,
} from "../doctorPayrollDbQueries.js";
import {
	assertPayrollBatchWithinCap,
	buildDoctorCommissionContextFromRows,
	fetchDoctorPayrollDatasetBatch,
	PAYROLL_BATCH_HARD_CAP,
	PayrollDatasetTooLargeError,
} from "./payrollDatasetBatchQuery.js";
import {
	computePayrollPeriodKey,
	formatDateIsoInTimeZone,
	normalizePayrollDateInputInTimeZone,
	resolveClinicTimeZone,
	resolveDoctorCommissionContext,
	resolveDoctorPayrollSettings,
	resolvePeriodDateBoundsInTimeZone,
} from "./payrollTypesAndQueries.js";
import {
	closeSettlementSchema,
	reopenSettlementSchema,
} from "./payrollSchemas.js";

export interface SingleDoctorSettlementExecutionParams {
	readonly tx: TenantDb;
	readonly organizationId: string;
	readonly doctorId: string;
	readonly periodStart: string;
	readonly periodEnd: string;
	readonly effectiveMarkPaid: boolean;
	readonly isOwnDoctor?: boolean | undefined;
	readonly payoutModel?: "percentage" | "chair_rental" | undefined;
	readonly categoryPercent?: number | undefined;
	readonly bonusesTotalKopecks?: number | undefined;
	readonly advancePayoutKopecks?: number | undefined;
	readonly advanceDebtDeductedKopecks?: number | undefined;
	readonly identSalaryModel?: IdentSalaryModel | undefined;
	readonly cashAdvancePolicy?: CashAdvanceAllocationPolicy | undefined;
	readonly rkoNumber?: string | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly actorUserId?: string | null | undefined;
	readonly includeInactiveWithActivity?: boolean | undefined;
}

export interface SingleDoctorSettlementExecutionResult {
	readonly clinicTimeZone: string;
	readonly periodKey: string;
	readonly periodEndMonth: string;
	readonly doctorName: string;
	readonly grossKop: number;
	readonly payoutKop: number;
	readonly advancePayoutKop: number;
	readonly advanceDebtDeductedKop: number;
	readonly pendingClawbackKop: number;
	readonly cumulativeYtdGrossKop: number;
	readonly closeResult: Awaited<ReturnType<typeof closeSettlementPeriodInDb>>;
}

/**
 * Shared SSOT for single-doctor payroll closing used by BOTH REST (`closeSettlementHandler`)
 * and AI agent tools (`manageStaffAnalyticsTool` `accrue_payroll` / `payout_payroll`).
 * Enforces deterministic lock order: advisory lock -> users FOR NO KEY UPDATE ->
 * doctor_payroll_statements FOR UPDATE -> payments FOR UPDATE.
 */
export async function executeSingleDoctorSettlementInTx(
	params: SingleDoctorSettlementExecutionParams,
): Promise<SingleDoctorSettlementExecutionResult | null> {
	const {
		tx,
		organizationId: orgId,
		doctorId: resolvedDocId,
		effectiveMarkPaid,
	} = params;
	const isOwnDoctor = params.isOwnDoctor === true;
	const clinicTimeZone = await resolveClinicTimeZone(tx, orgId);
	const normalizedStart = normalizePayrollDateInputInTimeZone(params.periodStart, clinicTimeZone);
	const normalizedEnd = normalizePayrollDateInputInTimeZone(params.periodEnd, clinicTimeZone);
	const { fromDate, toDate } = resolvePeriodDateBoundsInTimeZone(
		normalizedStart,
		normalizedEnd,
		clinicTimeZone,
	);
	const periodKey = computePayrollPeriodKey(normalizedStart, normalizedEnd);
	const periodEndMonth = formatDateIsoInTimeZone(toDate, clinicTimeZone).slice(0, 7);

	// Unified lock order (A61-01): advisory lock strictly BEFORE any row FOR UPDATE
	await acquirePayrollStatementAdvisoryLock(tx, orgId, resolvedDocId, periodKey);

	if (params.includeInactiveWithActivity !== undefined) {
		const eligibleProfiles = params.includeInactiveWithActivity
			? await fetchActiveDoctorProfiles(orgId, tx, {
				includeInactiveWithActivity: true,
				fromDate,
				toDate,
				periodMonth: periodEndMonth,
				periodKey,
			})
			: await fetchActiveDoctorProfiles(orgId, tx);
		if (!eligibleProfiles.some((d) => d.id === resolvedDocId)) {
			return null;
		}
	}

	const [docUser] = await tx
		.select({
			id: users.id,
			fullName: users.fullName,
			specialties: users.specialties,
			uiPreferences: users.uiPreferences,
		})
		.from(users)
		.where(and(eq(users.id, resolvedDocId), eq(users.organizationId, orgId)))
		.orderBy(asc(users.id))
		.for("no key update")
		.limit(1);
	if (!docUser) {
		return null;
	}

	await tx
		.select({ id: doctorPayrollStatements.id })
		.from(doctorPayrollStatements)
		.where(
			and(
				eq(doctorPayrollStatements.organizationId, orgId),
				eq(doctorPayrollStatements.doctorId, resolvedDocId),
			),
		)
		.orderBy(asc(doctorPayrollStatements.id))
		.for("update");
	const lockedPayments = await tx
		.select({ id: payments.id })
		.from(payments)
		.where(
			and(
				eq(payments.organizationId, orgId),
				gte(payments.paidAt, fromDate),
				lte(payments.paidAt, toDate),
			),
		)
		.orderBy(asc(payments.id))
		.limit(PAYROLL_BATCH_HARD_CAP + 1)
		.for("update");
	assertPayrollBatchWithinCap(lockedPayments, "payments");

	const doctorName = docUser.fullName?.trim() || "";
	const specId = Array.isArray(docUser.specialties) && docUser.specialties[0]
		? String(docUser.specialties[0]).trim()
		: "";
	const doctorSettings = resolveDoctorPayrollSettings(docUser.uiPreferences);
	const commCtx = await resolveDoctorCommissionContext(
		tx,
		orgId,
		resolvedDocId,
		isOwnDoctor ? undefined : params.categoryPercent,
		{ effectiveAsOfDate: toDate },
	);
	const docPayoutModel = isOwnDoctor
		? doctorSettings.payoutModel
		: (params.payoutModel ?? doctorSettings.payoutModel);
	const isRental = docPayoutModel === "chair_rental";
	const resolvedPct = !isOwnDoctor && params.categoryPercent !== undefined
		? params.categoryPercent
		: commCtx.basePercent;

	const {
		shiftsCount,
		completedServices,
		refundDeductions,
		unallocatedLabKop,
		priorDebtCarryOverKop,
		pendingClawbackKop,
		pendingClawbackIds,
		cumulativeYtdGrossKop,
	} = await fetchDoctorPayrollDataset({
		orgId,
		resolvedDocId,
		fromStr: normalizedStart,
		toStr: normalizedEnd,
		fromDate,
		toDate,
		tx,
	});

	const enrichedServices = completedServices.map((cs) => ({
		...cs,
		customCommissionPercent: commCtx.resolveServiceCommissionPercent(
			cs.category,
			cs.serviceNameRu,
			cs.serviceCode,
		),
	}));

	const manualBonusKop = !isOwnDoctor && params.bonusesTotalKopecks !== undefined
		? params.bonusesTotalKopecks
		: 0;
	const advancePayoutKop = !isOwnDoctor && params.advancePayoutKopecks !== undefined
		? params.advancePayoutKopecks
		: 0;
	const advanceDebtDeductedKop = !isOwnDoctor && params.advanceDebtDeductedKopecks !== undefined
		? params.advanceDebtDeductedKopecks
		: 0;

	const payrollResult = calculateDoctorPeriodPayroll({
		doctorId: resolvedDocId,
		doctorName,
		specialtyId: specId,
		periodStartIso: normalizedStart,
		periodEndIso: normalizedEnd,
		clinicTimezone: clinicTimeZone,
		services: enrichedServices,
		customBasePercentage: resolvedPct,
		...(isOwnDoctor || params.categoryPercent === undefined ? { categoryRates: commCtx.categoryRatesMap } : {}),
		payoutModel: docPayoutModel,
		chairRentalKop: isRental ? shiftsCount * doctorSettings.defaultShiftRateKop : 0,
		advancePayoutKop,
		...(advanceDebtDeductedKop > 0 ? { advanceDebtDeductedKop } : {}),
		taxRegime: doctorSettings.taxRegime,
		...(manualBonusKop > 0 ? { manualAdjustmentKop: manualBonusKop } : {}),
		refundDeductions,
		unallocatedLabKop,
		identSalaryModel: isOwnDoctor ? undefined : params.identSalaryModel,
		cashAdvancePolicy: isOwnDoctor ? undefined : params.cashAdvancePolicy,
		priorDebtCarryOverKop: (priorDebtCarryOverKop ?? 0) + (pendingClawbackKop ?? 0),
		cumulativeYtdGrossKop: cumulativeYtdGrossKop ?? 0,
	});

	const grossKop = payrollResult.totalGrossRevenueKop;
	const labKop = payrollResult.totalLabDeductionsKop;
	const matKop = payrollResult.totalMaterialDeductionsKop;
	const netBaseKop = payrollResult.totalNetBaseKop;
	const totalAccruedKop = payrollResult.grossPayoutBeforeTaxKop;
	const totalBonusesKop = (payrollResult.kpiBonusEarnedKop ?? 0) + manualBonusKop;
	const ndflKop = payrollResult.ndflTaxKop ?? payrollResult.ndfl13TaxKop ?? 0;
	const chairRentalKop = payrollResult.chairRentalKop || 0;
	const serviceSalaryKop = payrollResult.serviceSalaryPriceKop ?? 0;
	const priorDebtDeductedKop = payrollResult.priorDebtDeductedKop ?? 0;
	const payoutKop = payrollResult.mainPayoutKop ?? payrollResult.netPayoutToDoctorKop;

	const closeResult = await closeSettlementPeriodInDb({
		organizationId: orgId,
		doctorId: resolvedDocId,
		periodKey,
		periodEndMonth,
		fromDate,
		toDate,
		payoutModel: docPayoutModel,
		grossRevenueKopecks: grossKop,
		labCostKopecks: labKop,
		materialsCostKopecks: matKop,
		netBaseRevenueKopecks: netBaseKop,
		categoryPercent: resolvedPct,
		calculatedPieceworkKopecks: totalAccruedKop,
		fixedSalaryKopecks: chairRentalKop,
		serviceSalaryPriceKopecks: serviceSalaryKop,
		bonusesTotalKopecks: totalBonusesKop,
		penaltiesTotalKopecks: priorDebtDeductedKop,
		totalAccruedKopecks: totalAccruedKop,
		ndfl13Kopecks: ndflKop,
		netPayoutKopecks: payoutKop,
		laborCode137DeferredKopecks: payrollResult.laborCode137DeferredKop ?? 0,
		negativeCarryOverKopecks: payrollResult.negativeCarryOverKop ?? 0,
		includedClawbackIds: pendingClawbackIds ?? [],
		rkoNumber: params.rkoNumber,
		markPaid: payoutKop > 0 ? effectiveMarkPaid : false,
		idempotencyKey: params.idempotencyKey,
		actorUserId: params.actorUserId ?? null,
	}, tx);

	return {
		clinicTimeZone,
		periodKey,
		periodEndMonth,
		doctorName,
		grossKop,
		payoutKop,
		advancePayoutKop,
		advanceDebtDeductedKop: payrollResult.advanceDebtDeductedKop ?? 0,
		pendingClawbackKop: pendingClawbackKop ?? 0,
		cumulativeYtdGrossKop: cumulativeYtdGrossKop ?? 0,
		closeResult,
	};
}

export async function closeSettlementHandler(
	request: FastifyRequest,
	reply: FastifyReply,
	externalTx?: TenantDb | undefined,
) {
	const payoutAccess = await requirePayoutAccess(request, reply);
	if (!payoutAccess) return;

	const parsed = closeSettlementSchema.safeParse(request.body);
	if (!parsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректные параметры закрытия расчетного периода",
			details: parsed.error.format(),
		});
	}

	const orgId = payoutAccess.organizationId;
	const body = parsed.data;
	const isOwnDoctor = payoutAccess.scope === "own";

	if (isOwnDoctor) {
		if (body.doctorId === "all") {
			return reply.code(403).send({
				error: "PermissionDenied",
				permission: "payroll.read",
				role: payoutAccess.role,
				message: "Врач может подтверждать акт сверки только по собственным начислениям",
			});
		}

		if (body.doctorId && body.doctorId !== payoutAccess.userId && body.doctorId !== "solo-doctor") {
			return reply.code(403).send({
				error: "PermissionDenied",
				permission: "payroll.read",
				role: payoutAccess.role,
				message: "Подтверждение начислений других врачей клиники запрещено",
			});
		}

		if (body.bonusesTotalKopecks !== undefined && body.bonusesTotalKopecks > 0) {
			return reply.code(403).send({
				error: "PermissionDenied",
				permission: "payroll.read",
				role: payoutAccess.role,
				message: "Врач не может самостоятельно начислять премию к своей ведомости",
			});
		}
		if (body.advancePayoutKopecks !== undefined && body.advancePayoutKopecks > 0) {
			return reply.code(403).send({
				error: "PermissionDenied",
				permission: "payroll.read",
				role: payoutAccess.role,
				message: "Врач не может самостоятельно указывать удержание аванса",
			});
		}
		if (
			body.payoutModel !== undefined ||
			body.categoryPercent !== undefined ||
			body.identSalaryModel !== undefined ||
			body.cashAdvancePolicy !== undefined
		) {
			return reply.code(403).send({
				error: "PermissionDenied",
				permission: "payroll.read",
				role: payoutAccess.role,
				message: "Врач не может изменять модель расчёта, ставку комиссии или политику удержаний",
			});
		}
	}

	if (body.doctorId === "all" && body.bonusesTotalKopecks !== undefined && body.bonusesTotalKopecks > 0) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Индивидуальную премию нельзя начислить пакетом всем врачам сразу — укажите конкретного врача",
		});
	}
	if (body.doctorId === "all" && body.advancePayoutKopecks !== undefined && body.advancePayoutKopecks > 0) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Индивидуальный аванс нельзя удержать пакетом со всех врачей сразу — укажите конкретного врача",
		});
	}
	if (body.doctorId === "all" && body.rkoNumber && body.rkoNumber.trim().length > 0) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Единый номер РКО нельзя назначить пакетом всем врачам сразу — оставьте поле пустым для автонумерации или закройте период по одному врачу",
		});
	}

	const effectiveMarkPaid = isOwnDoctor ? false : (body.markPaid ?? true);
	if (effectiveMarkPaid) {
		if (payoutAccess.role.trim().toLowerCase() === "doctor") {
			const clinicMode = await (async () => {
				const run = async (tx: TenantDb) => {
					const [orgRow] = await tx
						.select({ clinicMode: organizations.clinicMode })
						.from(organizations)
						.where(eq(organizations.id, orgId))
						.limit(1);
					return orgRow?.clinicMode ?? null;
				};
				return externalTx ? run(externalTx) : withTenantReadCtx(orgId, run);
			})();
			if (isNonSoloDoctorInCashbox(payoutAccess.role, clinicMode)) {
				return reply.code(403).send({
					error: "CashboxDoctorForbidden",
					role: payoutAccess.role,
					message: CASHBOX_TEAM_DOCTOR_REFUSAL_MESSAGE,
				});
			}
		}
		const roleMatrixOverrides = await fetchRoleMatrixOverrides(orgId, externalTx);
		if (!roleHasPermissionWithOverrides(payoutAccess.role, "finance.write", roleMatrixOverrides)) {
			return reply.code(403).send({
				error: "PermissionDenied",
				permission: "finance.write",
				role: payoutAccess.role,
				message: permissionRefusalMessage(payoutAccess.role, "finance.write"),
			});
		}
	}

	const rawIdemKey = request.headers["idempotency-key"] || request.headers["x-idempotency-key"] || body.idempotencyKey;
	const idempotencyKey = typeof rawIdemKey === "string" && rawIdemKey.trim().length > 0 ? rawIdemKey.trim() : undefined;

	if (idempotencyKey) {
		if (!isValidUuid(idempotencyKey)) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Заголовок Idempotency-Key должен содержать корректный UUID (рекомендуется UUIDv7).",
			});
		}
		reply.header("Idempotency-Key", idempotencyKey);
		reply.header("X-Idempotency-Key", idempotencyKey);
	}

	if (body.doctorId === "all") {
		const batchStatements: (NonNullable<Awaited<ReturnType<typeof closeSettlementPeriodInDb>>["statement"]> & {
			grossRevenueRub: number;
			netPayoutRub: number;
		})[] = [];
		let totalClosedAppts = 0;

		const runBatchClose = async (tx: TenantDb) => {
			const clinicTimeZone = await resolveClinicTimeZone(tx, orgId);
			const normalizedStart = normalizePayrollDateInputInTimeZone(body.periodStart, clinicTimeZone);
			const normalizedEnd = normalizePayrollDateInputInTimeZone(body.periodEnd, clinicTimeZone);
			const { fromDate, toDate } = resolvePeriodDateBoundsInTimeZone(
				normalizedStart,
				normalizedEnd,
				clinicTimeZone,
			);
			const batchPeriodKey = computePayrollPeriodKey(normalizedStart, normalizedEnd);
			const batchPeriodEndMonth = formatDateIsoInTimeZone(toDate, clinicTimeZone).slice(0, 7);

			// A61-01: acquire ALL advisory locks in strictly sorted order BEFORE any FOR UPDATE
			// on doctor_payroll_statements or payments so batch close, single close, and reopen
			// share the exact same lock order (advisory -> statements -> payments) and cannot deadlock (40P01).
			// Include UNION of active/activity doctors, existing statements' doctorIds, and doctors linked to
			// payments inside [fromDate, toDate] so even a newly added doctor with no prior statement cannot bypass the lock barrier.
			const activeDoctors = await fetchActiveDoctorProfiles(orgId, tx, {
				includeInactiveWithActivity: true,
				fromDate,
				toDate,
				periodMonth: batchPeriodEndMonth,
				periodKey: batchPeriodKey,
			});
			const existingStatementDoctors = await tx
				.select({ doctorId: doctorPayrollStatements.doctorId })
				.from(doctorPayrollStatements)
				.where(eq(doctorPayrollStatements.organizationId, orgId));
			const periodPaymentDoctors = await tx
				.select({
					appointmentDoctorId: appointments.doctorUserId,
					planDoctorId: treatmentPlans.doctorId,
				})
				.from(payments)
				.leftJoin(
					patientInvoices,
					and(
						sql`${patientInvoices.id} = coalesce(${payments.invoiceId}, ${payments.documentId})`,
						eq(patientInvoices.organizationId, orgId),
					),
				)
				.leftJoin(
					visits,
					and(
						sql`${visits.id} = coalesce(${payments.visitId}, ${patientInvoices.visitId})`,
						eq(visits.organizationId, orgId),
					),
				)
				.leftJoin(
					appointments,
					and(eq(visits.appointmentId, appointments.id), eq(appointments.organizationId, orgId)),
				)
				.leftJoin(
					treatmentPlans,
					and(eq(patientInvoices.treatmentPlanId, treatmentPlans.id), eq(treatmentPlans.organizationId, orgId)),
				)
				.where(
					and(
						eq(payments.organizationId, orgId),
						gte(payments.paidAt, fromDate),
						lte(payments.paidAt, toDate),
					),
				)
				.limit(PAYROLL_BATCH_HARD_CAP + 1);
			assertPayrollBatchWithinCap(periodPaymentDoctors, "payments");
			const lockDoctorIdSet = new Set<string>();
			for (const doc of activeDoctors) lockDoctorIdSet.add(doc.id);
			for (const row of existingStatementDoctors) lockDoctorIdSet.add(row.doctorId);
			for (const row of periodPaymentDoctors) {
				if (row.appointmentDoctorId) lockDoctorIdSet.add(row.appointmentDoctorId);
				if (row.planDoctorId) lockDoctorIdSet.add(row.planDoctorId);
			}
			const lockDoctorIds = Array.from(lockDoctorIdSet).sort();
			for (const docId of lockDoctorIds) {
				await acquirePayrollStatementAdvisoryLock(tx, orgId, docId, batchPeriodKey);
			}
			const sortedDoctorIds = activeDoctors.map((doc) => doc.id).sort();
			await tx
				.select({ id: doctorPayrollStatements.id })
				.from(doctorPayrollStatements)
				.where(eq(doctorPayrollStatements.organizationId, orgId))
				.orderBy(asc(doctorPayrollStatements.id))
				.for("update");
			const lockedBatchPayments = await tx
				.select({ id: payments.id })
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, orgId),
						gte(payments.paidAt, fromDate),
						lte(payments.paidAt, toDate),
					),
				)
				.orderBy(asc(payments.id))
				.limit(PAYROLL_BATCH_HARD_CAP + 1)
				.for("update");
			assertPayrollBatchWithinCap(lockedBatchPayments, "payments");
			const batch = await fetchDoctorPayrollDatasetBatch({
				orgId,
				doctorIds: sortedDoctorIds,
				fromStr: normalizedStart,
				toStr: normalizedEnd,
				fromDate,
				toDate,
				tx,
			});
			const statementsByDoctorAndPeriod = await tx
				.select({
					doctorId: doctorPayrollStatements.doctorId,
					isFinalized: doctorPayrollStatements.isFinalized,
				})
				.from(doctorPayrollStatements)
				.where(
					and(
						eq(doctorPayrollStatements.organizationId, orgId),
						eq(doctorPayrollStatements.period, batchPeriodKey),
					),
				);
			const alreadyFinalizedDocIds = new Set(
				statementsByDoctorAndPeriod.filter((s) => s.isFinalized).map((s) => s.doctorId),
			);
			for (const doc of activeDoctors) {
				// Batch close ("all") skips already-finalized doctors for the same period,
				// while still closing remaining doctors atomically. Single-doctor close fails closed with 409.
				if (alreadyFinalizedDocIds.has(doc.id)) {
					continue;
				}
				const commCtx = buildDoctorCommissionContextFromRows({
					commissionRows: batch.commissionRows,
					pricelistRows: batch.pricelistRules,
					resolvedDocId: doc.id,
				});
				const {
					shiftsCount,
					completedServices,
					refundDeductions,
					unallocatedLabKop,
					priorDebtCarryOverKop,
					pendingClawbackKop,
					pendingClawbackIds,
					cumulativeYtdGrossKop,
				} = batch.byDoctor.get(doc.id) ?? {
					shiftsCount: 0,
					completedServices: [],
					refundDeductions: [],
					unallocatedLabKop: 0,
					priorDebtCarryOverKop: 0,
					pendingClawbackKop: 0,
					pendingClawbackIds: [],
					cumulativeYtdGrossKop: 0,
				};

				const enrichedServices = completedServices.map((cs) => ({
					...cs,
					customCommissionPercent: commCtx.resolveServiceCommissionPercent(
						cs.category,
						cs.serviceNameRu,
						cs.serviceCode,
					),
				}));

				const docPayoutModel = doc.payoutModel === "chair_rental" ? "chair_rental" : "percentage";
				const isRental = docPayoutModel === "chair_rental";

				const payrollResult = calculateDoctorPeriodPayroll({
					doctorId: doc.id,
					doctorName: doc.name,
					specialtyId: doc.specialtyId,
					periodStartIso: normalizedStart,
					periodEndIso: normalizedEnd,
					clinicTimezone: clinicTimeZone,
					services: enrichedServices,
					customBasePercentage: commCtx.basePercent ?? doc.commissionPercent,
					categoryRates: commCtx.categoryRatesMap,
					payoutModel: docPayoutModel,
					chairRentalKop: isRental ? shiftsCount * doc.defaultShiftRateKop : 0,
					advancePayoutKop: 0,
					taxRegime: doc.taxRegime,
					refundDeductions,
					unallocatedLabKop,
					identSalaryModel: body.identSalaryModel,
					cashAdvancePolicy: body.cashAdvancePolicy,
					priorDebtCarryOverKop: (priorDebtCarryOverKop ?? 0) + (pendingClawbackKop ?? 0),
					cumulativeYtdGrossKop: cumulativeYtdGrossKop ?? 0,
				});

				const payoutKopecks = payrollResult.mainPayoutKop ?? payrollResult.netPayoutToDoctorKop;
				const batchBonusesKop = payrollResult.kpiBonusEarnedKop ?? 0;
				const batchNdflKop = payrollResult.ndflTaxKop ?? payrollResult.ndfl13TaxKop ?? 0;
				const rkoNumber = `РКО-${formatShortEntityCode(doc.id, 4)}-${batchPeriodKey}`;

				const res = await closeSettlementPeriodInDb({
					organizationId: orgId,
					doctorId: doc.id,
					periodKey: batchPeriodKey,
					periodEndMonth: batchPeriodEndMonth,
					fromDate,
					toDate,
					payoutModel: docPayoutModel,
					grossRevenueKopecks: payrollResult.totalGrossRevenueKop,
					labCostKopecks: payrollResult.totalLabDeductionsKop,
					materialsCostKopecks: payrollResult.totalMaterialDeductionsKop,
					netBaseRevenueKopecks: payrollResult.totalNetBaseKop,
					categoryPercent: commCtx.basePercent ?? doc.commissionPercent,
					// calculatedPieceworkKopecks отражает полное начисление до налогов для отчёта рентабельности врачей
					calculatedPieceworkKopecks: payrollResult.grossPayoutBeforeTaxKop,
					fixedSalaryKopecks: payrollResult.chairRentalKop || 0,
					serviceSalaryPriceKopecks: payrollResult.serviceSalaryPriceKop ?? 0,
					bonusesTotalKopecks: batchBonusesKop,
					penaltiesTotalKopecks: payrollResult.priorDebtDeductedKop ?? 0,
					totalAccruedKopecks: payrollResult.grossPayoutBeforeTaxKop,
					ndfl13Kopecks: batchNdflKop,
					netPayoutKopecks: payoutKopecks,
					laborCode137DeferredKopecks: payrollResult.laborCode137DeferredKop ?? 0,
					negativeCarryOverKopecks: payrollResult.negativeCarryOverKop ?? 0,
					includedClawbackIds: pendingClawbackIds ?? [],
					rkoNumber,
					markPaid: payoutKopecks > 0 ? effectiveMarkPaid : false,
					idempotencyKey: idempotencyKey ? `${idempotencyKey}:${doc.id}` : undefined,
					actorUserId: payoutAccess.userId ?? null,
				}, tx);

				if (res.statement) {
					batchStatements.push({
						...res.statement,
						grossRevenueRub: kopecksToRubles(res.statement.grossRevenueKopecks ?? 0),
						netPayoutRub: kopecksToRubles(res.statement.netPayoutKopecks ?? 0),
					});
				}
				totalClosedAppts += res.closedAppointmentsCount;
			}
		};
		try {
			if (externalTx) {
				await runBatchClose(externalTx);
			} else {
				await withTenantWriteCtx(orgId, runBatchClose);
			}
		} catch (err) {
			if (err instanceof PayrollDatasetTooLargeError) {
				return reply.code(422).send({
					error: err.code,
					message: err.message,
					table: err.tableLabel,
					limit: err.limit,
				});
			}
			throw err;
		}

		return reply.send({
			ok: true,
			statementId: batchStatements[0]?.id || "batch",
			statement: batchStatements[0] || null,
			statements: batchStatements,
			count: batchStatements.length,
			closedAppointmentsCount: totalClosedAppts,
			message: `Пакетное утверждение ведомостей клиники: зафиксированы расчетные периоды для ${batchStatements.length} врачей`,
		});
	}

	const resolvedDocId = await resolveDoctorUserUuid(
		orgId,
		body.doctorId,
		payoutAccess.userId ?? undefined,
		request.log,
		externalTx,
	);
	if (!resolvedDocId) {
		return reply.code(404).send({ error: "DoctorNotFoundError", message: "Врач не найден" });
	}

	if (isOwnDoctor && resolvedDocId !== payoutAccess.userId) {
		return reply.code(403).send({
			error: "PermissionDenied",
			permission: "payroll.read",
			role: payoutAccess.role,
			message: "Врач может утверждать только собственную ведомость",
		});
	}

	const clientRequestedGrossKop = (body.grossRevenueKopecks ?? body.grossRevenueKop) !== undefined
		? Math.max(0, body.grossRevenueKopecks ?? body.grossRevenueKop ?? 0)
		: body.grossRevenueRub !== undefined
			? rublesToKopecks(Math.max(0, body.grossRevenueRub))
			: undefined;

	const clientRequestedPayoutKop = (body.amountKopecks ?? body.netPayoutKopecks ?? body.netPayoutKop) !== undefined
		? (body.amountKopecks ?? body.netPayoutKopecks ?? body.netPayoutKop)
		: body.netPayoutRub !== undefined
			? rublesToKopecks(body.netPayoutRub)
			: undefined;

	const runSingleClose = async (tx: TenantDb) => {
		const executed = await executeSingleDoctorSettlementInTx({
			tx,
			organizationId: orgId,
			doctorId: resolvedDocId,
			periodStart: body.periodStart,
			periodEnd: body.periodEnd,
			effectiveMarkPaid,
			isOwnDoctor,
			payoutModel: body.payoutModel,
			categoryPercent: body.categoryPercent,
			bonusesTotalKopecks: body.bonusesTotalKopecks,
			advancePayoutKopecks: body.advancePayoutKopecks,
			advanceDebtDeductedKopecks: body.advanceDebtDeductedKopecks,
			identSalaryModel: body.identSalaryModel,
			cashAdvancePolicy: body.cashAdvancePolicy,
			rkoNumber: body.rkoNumber,
			idempotencyKey,
			actorUserId: payoutAccess.userId ?? null,
		});
		if (!executed) {
			return null;
		}
		const {
			periodKey: effectivePeriodKey,
			grossKop,
			payoutKop,
			advancePayoutKop,
			advanceDebtDeductedKop,
			pendingClawbackKop,
			cumulativeYtdGrossKop,
			closeResult: result,
		} = executed;

		const clientMismatchDetected =
			(clientRequestedGrossKop !== undefined && clientRequestedGrossKop !== grossKop) ||
			(clientRequestedPayoutKop !== undefined && clientRequestedPayoutKop !== payoutKop);
		if (clientMismatchDetected) {
			request.log.warn(
				{
					orgId,
					doctorId: resolvedDocId,
					periodKey: effectivePeriodKey,
					clientRequestedGrossKop: clientRequestedGrossKop ?? null,
					serverGrossKop: grossKop,
					clientRequestedPayoutKop: clientRequestedPayoutKop ?? null,
					serverPayoutKop: payoutKop,
				},
				"Client-submitted payroll totals differed from PG18 server calculation; enforced server-verified amounts",
			);
		}

		if (result.replayed) {
			reply.header("idempotency-replayed", "true");
			reply.header("x-idempotency-replayed", "true");
		}

		return {
			ok: true,
			serverRecalculated: true,
			clientMismatchDetected,
			statementId: result.statementId,
			advancePayoutKopecks: advancePayoutKop,
			advanceDebtDeductedKopecks: advanceDebtDeductedKop,
			pendingClawbackKopecks: pendingClawbackKop,
			cumulativeYtdGrossKopecks: cumulativeYtdGrossKop,
			statement: result.statement
				? {
						...result.statement,
						grossRevenueRub: kopecksToRubles(result.statement.grossRevenueKopecks ?? 0),
						netPayoutRub: kopecksToRubles(result.statement.netPayoutKopecks ?? 0),
					}
				: null,
			closedAppointmentsCount: result.closedAppointmentsCount,
			message: isOwnDoctor
				? "Акт сверки смены подтверждён врачом"
				: "Расчётный период закрыт и записан в РКО",
		};
	};
	const responsePayload = await (async () => {
		try {
			return externalTx
				? await runSingleClose(externalTx)
				: await withTenantWriteCtx(orgId, runSingleClose);
		} catch (err) {
			if (err instanceof PayrollDatasetTooLargeError) {
				await reply.code(422).send({
					error: err.code,
					message: err.message,
					table: err.tableLabel,
					limit: err.limit,
				});
				return "__HANDLED__" as const;
			}
			throw err;
		}
	})();
	if (responsePayload === "__HANDLED__") return;
	if (!responsePayload) {
		return reply.code(404).send({ error: "DoctorNotFoundError", message: "Врач не найден" });
	}

	return reply.send(responsePayload);
}

export async function reopenSettlementHandler(
	request: FastifyRequest,
	reply: FastifyReply,
	preResolvedPayoutAccess?: NonNullable<Awaited<ReturnType<typeof requirePayoutAccess>>>,
	preExtractedIdempotencyKey?: string | null,
	externalTx?: TenantDb | undefined,
) {
	const rawKey = request.headers["idempotency-key"] || request.headers["x-idempotency-key"];
	const idempotencyKey =
		preExtractedIdempotencyKey !== undefined
			? preExtractedIdempotencyKey
			: typeof rawKey === "string"
				? rawKey.trim()
				: null;
	if (idempotencyKey && !isValidUuid(idempotencyKey)) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Заголовок Idempotency-Key должен содержать валидный UUID.",
		});
	}

	const payoutAccess = preResolvedPayoutAccess ?? (await requirePayoutAccess(request, reply));
	if (!payoutAccess) return;
	const orgId = payoutAccess.organizationId;
	if (!orgId) {
		return reply.code(403).send({
			error: "TenantContextRequired",
			message: "Требуется контекст организации",
		});
	}

	if (payoutAccess.scope !== "all") {
		return reply.code(403).send({
			error: "PermissionDenied",
			permission: "payroll.read",
			role: payoutAccess.role,
			message: "Открытие расчетных периодов доступно только управляющему клиникой",
		});
	}

	const parsed = reopenSettlementSchema.safeParse(request.body);
	if (!parsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Не указаны параметры периода",
			details: parsed.error.format(),
		});
	}
	const body = parsed.data;
	const resolvedDocId = await resolveDoctorUserUuid(
		orgId,
		body.doctorId,
		payoutAccess.userId ?? undefined,
		request.log,
		externalTx,
	);
	if (!resolvedDocId) {
		return reply.code(404).send({ error: "DoctorNotFoundError", message: "Врач не найден" });
	}
	const reopenPeriodKey = await (async () => {
		const computeKey = async (tx: TenantDb) => {
			const tz = await resolveClinicTimeZone(tx, orgId);
			return computePayrollPeriodKey(
				normalizePayrollDateInputInTimeZone(body.periodStart, tz),
				normalizePayrollDateInputInTimeZone(body.periodEnd, tz),
			);
		};
		return externalTx ? computeKey(externalTx) : withTenantReadCtx(orgId, computeKey);
	})();

	const reopened = await reopenSettlementPeriodInDb(
		orgId,
		resolvedDocId,
		reopenPeriodKey,
		externalTx,
		idempotencyKey ?? undefined,
		{ userId: payoutAccess.userId ?? null },
	);
	if (!reopened) {
		return reply.code(404).send({
			error: "SettlementNotFound",
			message: `Расчетная ведомость за период ${reopenPeriodKey} не найдена`,
		});
	}
	if (idempotencyKey) {
		reply.header("Idempotency-Key", idempotencyKey);
		reply.header("X-Idempotency-Key", idempotencyKey);
	}
	return reply.send({ ok: true, isFinalized: false, statementId: reopened.id });
}
