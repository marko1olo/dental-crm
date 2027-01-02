/**
 * payrollCalculationsHandler.ts  Payroll calculation handlers for the salary settlement period.
 * Decomposed in modular refactoring.
 */

import type { FastifyReply, FastifyRequest } from "fastify";
import { and, eq } from "drizzle-orm";
import { calculateDoctorPeriodPayroll, formatShortEntityCode, safeParseKopecks } from "@dental/shared";
import { withTenantReadCtx, type TenantDb } from "../../db/rls.js";
import { users } from "../../db/schema.js";
import { getRequestIdentity } from "../../security/identity.js";
import { roleHasPermissionWithOverrides } from "../../security/permissions.js";
import { fetchRoleMatrixOverrides } from "../../security/permissionsModules/permissionGuards.js";
import { requirePayoutAccess } from "../billingRoutes/payoutAccessService.js";
import { resolveDoctorUserUuid } from "../payrollSettlementDbQueries.js";
import {
	fetchActiveDoctorProfiles,
	fetchClosedPayrollStatements,
	fetchDoctorPayrollDataset,
	type ClosedPayrollPeriodDto,
	type PayrollOrderDto,
} from "../doctorPayrollDbQueries.js";
import {
	buildDoctorCommissionContextFromRows,
	fetchDoctorPayrollDatasetBatch,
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
	type PayrollCalculationsQuery,
	payrollCalculationsQuerySchema,
} from "./payrollSchemas.js";

function parseNonNegativeIntParam(raw: string | number | undefined): number | null | undefined {
	if (raw === undefined) return undefined;
	if (typeof raw === "string" && raw.trim() === "") return 0;
	const n = typeof raw === "number" ? raw : Number(raw.replace(/[\s\u00a0\u202f]+/g, ""));
	if (!Number.isFinite(n) || n < 0) return null;
	return Math.round(n);
}

export async function handleGetDoctorsList(
	request: FastifyRequest,
	reply: FastifyReply,
	externalTx?: TenantDb | undefined,
) {
	const identity = getRequestIdentity(request);
	if (!identity.organizationId) {
		return reply.code(401).send({
			error: "AuthRequired",
			message: "Не указан идентификатор организации",
		});
	}
	const orgId = identity.organizationId;

	const doctors = await fetchActiveDoctorProfiles(orgId, externalTx);
	const roleMatrixOverrides = identity.role
		? await fetchRoleMatrixOverrides(orgId, externalTx)
		: null;
	const hasFullPayrollAccess = identity.role
		? roleHasPermissionWithOverrides(identity.role, "payroll.read", roleMatrixOverrides)
		: false;
	const hasOwnPayrollAccess = identity.role
		? roleHasPermissionWithOverrides(identity.role, "payroll.read.own", roleMatrixOverrides)
		: false;

	const sanitizedDoctors = doctors.map((doc) => {
		const isSelf = Boolean(identity.userId && identity.userId === doc.id);
		const canSeeCommission = hasFullPayrollAccess || (isSelf && hasOwnPayrollAccess);
		if (canSeeCommission) {
			return doc;
		}
		return {
			...doc,
			commissionPercent: 0,
			defaultShiftRateKop: 0,
			minGuaranteeMonthlyKop: 0,
		};
	});
	return reply.send({ ok: true, doctors: sanitizedDoctors });
}

export async function getPayrollCalculationsHandler(
	request: FastifyRequest,
	reply: FastifyReply,
	externalTx?: TenantDb | undefined,
) {
	const payoutAccess = await requirePayoutAccess(request, reply);
	if (!payoutAccess) return;

	const parsedQuery = payrollCalculationsQuerySchema.safeParse(request.query ?? {});
	if (!parsedQuery.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректные параметры запроса расчёта зарплаты.",
			details: parsedQuery.error.format(),
		});
	}
	const q: PayrollCalculationsQuery = parsedQuery.data;
	const orgId = payoutAccess.organizationId;
	let rawDocId = q.doctorId || payoutAccess.userId || "";

	if (payoutAccess.scope === "own") {
		if (rawDocId === "all") {
			return reply.code(403).send({
				error: "PermissionDenied",
				permission: "payroll.read",
				role: payoutAccess.role,
				message: "Врач может просматривать расчеты только по собственным начислениям",
			});
		}

		if (rawDocId && rawDocId !== payoutAccess.userId && rawDocId !== "solo-doctor") {
			return reply.code(403).send({
				error: "PermissionDenied",
				permission: "payroll.read",
				role: payoutAccess.role,
				message: "Доступ к начислениям других врачей клиники запрещен",
			});
		}
		rawDocId = payoutAccess.userId;
	}

	const identSalaryModel = q.identSalaryModel ?? "net_proportional_discount";
	const cashAdvancePolicy = q.cashAdvancePolicy ?? "proportional";
	const manualCarryOverKop = parseNonNegativeIntParam(q.carryOverDebtKopecks);
	if (manualCarryOverKop === null) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректная сумма переноса долга (carryOverDebtKopecks).",
		});
	}
	const parsedChairRentalRubKop =
		q.chairRentalRub !== undefined ? safeParseKopecks(q.chairRentalRub) : undefined;
	if (parsedChairRentalRubKop === null || (parsedChairRentalRubKop !== undefined && parsedChairRentalRubKop < 0)) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректная сумма аренды кресла (chairRentalRub).",
		});
	}
	const parsedChairRentalKop = parseNonNegativeIntParam(q.chairRentalKop);
	if (parsedChairRentalKop === null) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректная сумма аренды кресла в копейках (chairRentalKop).",
		});
	}
	const parsedAdvanceKop = q.advanceRub !== undefined ? safeParseKopecks(q.advanceRub) : 0;
	if (parsedAdvanceKop === null || parsedAdvanceKop < 0) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректная сумма аванса (advanceRub).",
		});
	}

	if (rawDocId === "all") {
		const runAll = async (tx: TenantDb) => {
			const clinicTimeZone = await resolveClinicTimeZone(tx, orgId);
			const fromStr = normalizePayrollDateInputInTimeZone(
				q.from ||
					q.startDate ||
					q.startDateIso ||
					formatDateIsoInTimeZone(new Date(Date.now() - 30 * 86400000), clinicTimeZone),
				clinicTimeZone,
			);
			const toStr = normalizePayrollDateInputInTimeZone(
				q.to ||
					q.endDate ||
					q.endDateIso ||
					formatDateIsoInTimeZone(new Date(), clinicTimeZone),
				clinicTimeZone,
			);
			const { fromDate, toDate } = resolvePeriodDateBoundsInTimeZone(fromStr, toStr, clinicTimeZone);

			const periodKey = computePayrollPeriodKey(fromStr, toStr);
			const periodEndMonth = formatDateIsoInTimeZone(toDate, clinicTimeZone).slice(0, 7);
			const activeDoctors = await fetchActiveDoctorProfiles(orgId, tx, {
				includeInactiveWithActivity: true,
				fromDate,
				toDate,
				periodMonth: periodEndMonth,
				periodKey,
			});
			const allOrders: PayrollOrderDto[] = [];
			const allClosedPeriods: ClosedPayrollPeriodDto[] = [];
			let totalClinicShifts = 0;
			let totalClinicGrossKop = 0;
			let totalClinicLabKop = 0;
			let totalClinicMaterialKop = 0;
			let totalClinicNetBaseKop = 0;
			let totalClinicAccruedKop = 0;
			let totalClinicChairRentalKop = 0;
			let totalClinicNdflKop = 0;
			let totalClinicPriorDebtDeductedKop = 0;
			let totalClinicNegativeCarryOverKop = 0;
			let totalClinicPendingClawbackKop = 0;
			let totalClinicPayoutKop = 0;

			const doctorSummaries: Record<string, { payoutStatus: "paid_rko" | "finalized_unpaid" | "accrued"; [key: string]: unknown }> = {};

			const rawOverridePct =
				q.commissionPercent !== undefined
					? Number(q.commissionPercent)
					: q.percent !== undefined
						? Number(q.percent)
						: undefined;
			const overridePct =
				rawOverridePct !== undefined && !Number.isNaN(rawOverridePct)
					? rawOverridePct
					: undefined;
			const doctorIds = activeDoctors.map((doc) => doc.id);
			const batch = await fetchDoctorPayrollDatasetBatch({
				orgId,
				doctorIds,
				fromStr,
				toStr,
				fromDate,
				toDate,
				tx,
			});
			const allStatementsRes = activeDoctors.length > 0
				? await fetchClosedPayrollStatements(orgId, "all", "", tx)
				: { closedPeriods: [] as ClosedPayrollPeriodDto[], statements: [] };
			const statementsByDoctor = new Map<string, typeof allStatementsRes.statements>();
			for (const stmt of allStatementsRes.statements) {
				const list = statementsByDoctor.get(stmt.doctorId);
				if (list) {
					list.push(stmt);
				} else {
					statementsByDoctor.set(stmt.doctorId, [stmt]);
				}
			}

			for (const doc of activeDoctors) {
				const commCtx = buildDoctorCommissionContextFromRows({
					commissionRows: batch.commissionRows,
					pricelistRows: batch.pricelistRules,
					resolvedDocId: doc.id,
					...(overridePct !== undefined ? { overrideBasePercent: overridePct } : {}),
				});
				const {
					shiftsCount,
					orders,
					completedServices,
					refundDeductions,
					unallocatedLabKop,
					priorDebtCarryOverKop,
					pendingClawbackKop,
					cumulativeYtdGrossKop,
				} = batch.byDoctor.get(doc.id) ?? {
					shiftsCount: 0,
					orders: [],
					completedServices: [],
					refundDeductions: [],
					unallocatedLabKop: 0,
					priorDebtCarryOverKop: 0,
					pendingClawbackKop: 0,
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

				const docPayoutModel: "percentage" | "chair_rental" =
					doc.payoutModel === "chair_rental" ? "chair_rental" : "percentage";
				const isRental = docPayoutModel === "chair_rental";
				const effectivePriorDebtKop =
					(manualCarryOverKop ?? priorDebtCarryOverKop ?? 0) + (pendingClawbackKop ?? 0);

				const payrollResult = calculateDoctorPeriodPayroll({
					doctorId: doc.id,
					doctorName: doc.name,
					specialtyId: doc.specialtyId,
					periodStartIso: fromStr.slice(0, 10),
					periodEndIso: toStr.slice(0, 10),
					clinicTimezone: clinicTimeZone,
					services: enrichedServices,
					customBasePercentage: overridePct ?? commCtx.basePercent ?? doc.commissionPercent,
					...(overridePct === undefined ? { categoryRates: commCtx.categoryRatesMap } : {}),
					payoutModel: docPayoutModel,
					chairRentalKop: isRental ? shiftsCount * doc.defaultShiftRateKop : 0,
					advancePayoutKop: 0,
					taxRegime: doc.taxRegime,
					refundDeductions,
					unallocatedLabKop,
					identSalaryModel,
					cashAdvancePolicy,
					priorDebtCarryOverKop: effectivePriorDebtKop,
					cumulativeYtdGrossKop: cumulativeYtdGrossKop ?? 0,
				});

				const docStatements = statementsByDoctor.get(doc.id) ?? [];
				const closedPeriods: ClosedPayrollPeriodDto[] = docStatements.map((s) => ({
					id: s.id,
					doctorId: s.doctorId,
					periodLabelRu: s.period,
					dateClosedIso: formatDateIsoInTimeZone(s.createdAt, clinicTimeZone),
					doctorName: doc.name,
					rkoReceiptNumber: s.rkoNumber || `РКО-${formatShortEntityCode(s.id, 8)}`,
					grossKopecks: Number(s.grossRevenueKopecks ?? 0),
					labCostKopecks: Number(s.labCostKopecks ?? 0),
					materialCostKopecks: Number(s.materialsCostKopecks ?? 0),
					netBaseKopecks: Number(s.netBaseRevenueKopecks ?? 0),
					payoutKopecks: Number(s.netPayoutKopecks ?? 0),
					isPaidRko: Boolean(s.paidAt),
				}));
				const statements = docStatements;
				allClosedPeriods.push(...closedPeriods);
				allOrders.push(...orders);

				const docNdflTotalKop = payrollResult.ndflTaxKop ?? payrollResult.ndfl13TaxKop ?? 0;
				totalClinicShifts += shiftsCount;
				totalClinicGrossKop += payrollResult.totalGrossRevenueKop;
				totalClinicLabKop += payrollResult.totalLabDeductionsKop;
				totalClinicMaterialKop += payrollResult.totalMaterialDeductionsKop;
				totalClinicNetBaseKop += payrollResult.totalNetBaseKop;
				totalClinicAccruedKop += payrollResult.grossPayoutBeforeTaxKop;
				totalClinicChairRentalKop += payrollResult.chairRentalKop || 0;
				totalClinicNdflKop += docNdflTotalKop;
				totalClinicPriorDebtDeductedKop += payrollResult.priorDebtDeductedKop ?? 0;
				totalClinicNegativeCarryOverKop += payrollResult.negativeCarryOverKop ?? 0;
				totalClinicPendingClawbackKop += pendingClawbackKop ?? 0;
				totalClinicPayoutKop += (payrollResult.mainPayoutKop ?? payrollResult.netPayoutToDoctorKop);

				// A61-05: match statement strictly to requested periodKey and distinguish paid_rko (paidAt set) vs finalized_unpaid
				const periodStmt = statements.find((s) => s.period === periodKey);
				const docPayoutStatus: "paid_rko" | "finalized_unpaid" | "accrued" = periodStmt?.isFinalized
					? (periodStmt.paidAt ? "paid_rko" : "finalized_unpaid")
					: "accrued";
				const docRkoNumber = periodStmt?.isFinalized ? (periodStmt.rkoNumber || null) : null;
				const docCommissionRateConfigured = overridePct !== undefined || commCtx.rateConfigured;
				const docCommissionPercent = docCommissionRateConfigured
					? (overridePct ?? commCtx.basePercent)
					: null;
				doctorSummaries[doc.id] = {
					doctorId: doc.id,
					doctorName: doc.name,
					isActive: doc.isActive !== false,
					schemeType: isRental ? "chair_rental" : "net_percentage",
					commissionPercent: docCommissionPercent,
					commissionRateConfigured: docCommissionRateConfigured,
					identSalaryModel: payrollResult.identSalaryModel,
					cashAdvancePolicy: payrollResult.cashAdvancePolicy,
					totalGrossKopecks: payrollResult.totalGrossRevenueKop,
					serviceSalaryPriceKopecks: payrollResult.serviceSalaryPriceKop ?? 0,
					totalLabCostKopecks: payrollResult.totalLabDeductionsKop,
					totalMaterialCostKopecks: payrollResult.totalMaterialDeductionsKop,
					totalNetBaseKopecks: payrollResult.totalNetBaseKop,
					doctorAccruedKopecks: payrollResult.grossPayoutBeforeTaxKop,
					chairRentalKopecks: payrollResult.chairRentalKop || 0,
					advanceKopecks: payrollResult.advancePayoutKop || 0,
					ndfl13TaxKopecks: docNdflTotalKop,
					ndflBase13TaxKopecks: payrollResult.ndfl13TaxKop ?? 0,
					ndfl15TaxKopecks: payrollResult.ndfl15TaxKop ?? 0,
					ndflTaxKopecks: docNdflTotalKop,
					cumulativeYtdGrossKopecks: cumulativeYtdGrossKop ?? 0,
					isProgressiveTaxApplied: payrollResult.isProgressiveTaxApplied === true,
					pendingClawbackKopecks: pendingClawbackKop ?? 0,
					priorDebtDeductedKopecks: payrollResult.priorDebtDeductedKop ?? 0,
					negativeCarryOverKopecks: payrollResult.negativeCarryOverKop ?? 0,
					priorDebtCarryOverKopecks: priorDebtCarryOverKop ?? 0,
					carryOverOverridden: manualCarryOverKop !== undefined,
					signedNetBalanceKopecks: payrollResult.signedNetBalanceKop ?? (payrollResult.mainPayoutKop ?? payrollResult.netPayoutToDoctorKop),
					payoutKopecks: payrollResult.mainPayoutKop ?? payrollResult.netPayoutToDoctorKop,
					payoutStatus: docPayoutStatus,
					rkoNumber: docRkoNumber,
					servicesCount: orders.length,
					minimumGuaranteeApplied: payrollResult.minimumGuaranteeApplied,
				};
			}

			const allPaidRko =
				activeDoctors.length > 0 &&
				activeDoctors.every((d) => doctorSummaries[d.id]?.payoutStatus === "paid_rko");
			const allFinalized =
				activeDoctors.length > 0 &&
				activeDoctors.every((d) => {
					const st = doctorSummaries[d.id]?.payoutStatus;
					return st === "paid_rko" || st === "finalized_unpaid";
				});
			const somePaidOrFinalized = Object.values(doctorSummaries).some(
				(s) => s.payoutStatus === "paid_rko" || s.payoutStatus === "finalized_unpaid",
			);
			const clinicPayoutStatus = allPaidRko
				? "paid_rko"
				: (allFinalized ? "finalized_unpaid" : (somePaidOrFinalized ? "partially_paid" : "accrued"));

			return {
				ok: true,
				shiftsCount: totalClinicShifts,
				summary: {
					doctorId: "all",
					doctorName: "Все врачи клиники",
					schemeType: "clinic_consolidated",
					totalGrossKopecks: totalClinicGrossKop,
					totalLabCostKopecks: totalClinicLabKop,
					totalMaterialCostKopecks: totalClinicMaterialKop,
					totalNetBaseKopecks: totalClinicNetBaseKop,
					doctorAccruedKopecks: totalClinicAccruedKop,
					chairRentalKopecks: totalClinicChairRentalKop,
					advanceKopecks: 0,
					ndfl13TaxKopecks: totalClinicNdflKop,
					ndflTaxKopecks: totalClinicNdflKop,
					pendingClawbackKopecks: totalClinicPendingClawbackKop,
					priorDebtDeductedKopecks: totalClinicPriorDebtDeductedKop,
					negativeCarryOverKopecks: totalClinicNegativeCarryOverKop,
					carryOverOverridden: manualCarryOverKop !== undefined,
					payoutKopecks: totalClinicPayoutKop,
					payoutStatus: clinicPayoutStatus,
					rkoNumber: null,
					servicesCount: allOrders.length,
					minimumGuaranteeApplied: false,
				},
				doctorSummaries,
				orders: allOrders,
				closedPeriods: allClosedPeriods,
			};
		};
		let consolidated: Awaited<ReturnType<typeof runAll>>;
		try {
			consolidated = externalTx
				? await runAll(externalTx)
				: await withTenantReadCtx(orgId, runAll);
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

		return reply.send(consolidated);
	}

	const resolvedDocId = await resolveDoctorUserUuid(
		orgId,
		rawDocId,
		payoutAccess.userId ?? undefined,
		request.log,
		externalTx,
	);
	if (!resolvedDocId) {
		return reply.code(404).send({ error: "DoctorNotFound", message: "Врач не найден" });
	}

	const runSingle = async (tx: TenantDb) => {
		const clinicTimeZone = await resolveClinicTimeZone(tx, orgId);
		const fromStr = normalizePayrollDateInputInTimeZone(
			q.from ||
				q.startDate ||
				q.startDateIso ||
				formatDateIsoInTimeZone(new Date(Date.now() - 30 * 86400000), clinicTimeZone),
			clinicTimeZone,
		);
		const toStr = normalizePayrollDateInputInTimeZone(
			q.to ||
				q.endDate ||
				q.endDateIso ||
				formatDateIsoInTimeZone(new Date(), clinicTimeZone),
			clinicTimeZone,
		);
		const { fromDate, toDate } = resolvePeriodDateBoundsInTimeZone(fromStr, toStr, clinicTimeZone);
		const periodKey = computePayrollPeriodKey(fromStr, toStr);

		const [docUser] = await tx
			.select({
				id: users.id,
				fullName: users.fullName,
				specialties: users.specialties,
				uiPreferences: users.uiPreferences,
			})
			.from(users)
			.where(and(eq(users.id, resolvedDocId), eq(users.organizationId, orgId)))
			.limit(1);

		const doctorName = docUser?.fullName?.trim() || "";
		const specId = Array.isArray(docUser?.specialties) && docUser.specialties[0]
			? String(docUser.specialties[0]).trim()
			: "";
		const doctorSettings = resolveDoctorPayrollSettings(docUser?.uiPreferences);
		const customRate =
			q.commissionPercent !== undefined
				? Number(q.commissionPercent)
				: q.percent !== undefined
					? Number(q.percent)
					: undefined;
		const validCustomRate =
			customRate !== undefined && !Number.isNaN(customRate) ? customRate : undefined;
		const commCtx = await resolveDoctorCommissionContext(
			tx,
			orgId,
			resolvedDocId,
			validCustomRate,
			{ effectiveAsOfDate: toDate },
		);
		const resolvedPayoutModel = q.payoutModel ?? doctorSettings.payoutModel;
		const resolvedTaxRegime = q.taxRegime ?? doctorSettings.taxRegime;
		const resolvedShiftRateKop =
			q.shiftRateKop !== undefined && Number.isFinite(Number(q.shiftRateKop))
				? Number(q.shiftRateKop)
				: doctorSettings.defaultShiftRateKop;

		const {
			shiftsCount,
			orders,
			completedServices,
			refundDeductions,
			unallocatedLabKop,
			priorDebtCarryOverKop,
			pendingClawbackKop,
			cumulativeYtdGrossKop,
		} = await fetchDoctorPayrollDataset({
			orgId,
			resolvedDocId,
			fromStr,
			toStr,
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

		const effectivePriorDebtKop =
			(manualCarryOverKop ?? priorDebtCarryOverKop ?? 0) + (pendingClawbackKop ?? 0);

		const payrollResult = calculateDoctorPeriodPayroll({
			doctorId: resolvedDocId,
			doctorName,
			specialtyId: specId,
			periodStartIso: fromStr.slice(0, 10),
			periodEndIso: toStr.slice(0, 10),
			clinicTimezone: clinicTimeZone,
			services: enrichedServices,
			customBasePercentage: commCtx.basePercent,
			...(validCustomRate === undefined ? { categoryRates: commCtx.categoryRatesMap } : {}),
			payoutModel: resolvedPayoutModel,
			chairRentalKop:
				parsedChairRentalRubKop !== undefined
					? parsedChairRentalRubKop
					: parsedChairRentalKop !== undefined
						? parsedChairRentalKop
						: resolvedPayoutModel === "chair_rental"
							? shiftsCount * resolvedShiftRateKop
							: 0,
			advancePayoutKop: parsedAdvanceKop,
			taxRegime: resolvedTaxRegime,
			refundDeductions,
			unallocatedLabKop,
			identSalaryModel,
			cashAdvancePolicy,
			priorDebtCarryOverKop: effectivePriorDebtKop,
			cumulativeYtdGrossKop: cumulativeYtdGrossKop ?? 0,
		});

		const { closedPeriods, statements } = await fetchClosedPayrollStatements(orgId, resolvedDocId, doctorName, tx);
		const periodStmt = statements.find((s) => s.period === periodKey);
		const singlePayoutStatus: "paid_rko" | "finalized_unpaid" | "accrued" = periodStmt?.isFinalized
			? (periodStmt.paidAt ? "paid_rko" : "finalized_unpaid")
			: "accrued";
		const singleRkoNumber = periodStmt?.isFinalized ? (periodStmt.rkoNumber || null) : null;
		const docCommissionRateConfigured = validCustomRate !== undefined || commCtx.rateConfigured;
		const docCommissionPercent = docCommissionRateConfigured
			? (validCustomRate ?? commCtx.basePercent)
			: null;
		const docNdflTotalKop = payrollResult.ndflTaxKop ?? payrollResult.ndfl13TaxKop ?? 0;

		return {
			ok: true,
			shiftsCount,
			summary: {
				doctorId: resolvedDocId,
				doctorName,
				schemeType: payrollResult.payoutModel === "chair_rental" ? "chair_rental" : "net_percentage",
				commissionPercent: docCommissionPercent,
				commissionRateConfigured: docCommissionRateConfigured,
				identSalaryModel: payrollResult.identSalaryModel,
				cashAdvancePolicy: payrollResult.cashAdvancePolicy,
				totalGrossKopecks: payrollResult.totalGrossRevenueKop,
				serviceSalaryPriceKopecks: payrollResult.serviceSalaryPriceKop ?? 0,
				totalLabCostKopecks: payrollResult.totalLabDeductionsKop,
				totalMaterialCostKopecks: payrollResult.totalMaterialDeductionsKop,
				totalNetBaseKopecks: payrollResult.totalNetBaseKop,
				doctorAccruedKopecks: payrollResult.grossPayoutBeforeTaxKop,
				chairRentalKopecks: payrollResult.chairRentalKop || 0,
				advanceKopecks: payrollResult.advancePayoutKop || 0,
				ndfl13TaxKopecks: docNdflTotalKop,
				ndflBase13TaxKopecks: payrollResult.ndfl13TaxKop ?? 0,
				ndfl15TaxKopecks: payrollResult.ndfl15TaxKop ?? 0,
				ndflTaxKopecks: docNdflTotalKop,
				cumulativeYtdGrossKopecks: cumulativeYtdGrossKop ?? 0,
				isProgressiveTaxApplied: payrollResult.isProgressiveTaxApplied === true,
				pendingClawbackKopecks: pendingClawbackKop ?? 0,
				priorDebtDeductedKopecks: payrollResult.priorDebtDeductedKop ?? 0,
				negativeCarryOverKopecks: payrollResult.negativeCarryOverKop ?? 0,
				priorDebtCarryOverKopecks: priorDebtCarryOverKop ?? 0,
				carryOverOverridden: manualCarryOverKop !== undefined,
				signedNetBalanceKopecks: payrollResult.signedNetBalanceKop ?? (payrollResult.mainPayoutKop ?? payrollResult.netPayoutToDoctorKop),
				payoutKopecks: payrollResult.mainPayoutKop ?? payrollResult.netPayoutToDoctorKop,
				payoutStatus: singlePayoutStatus,
				rkoNumber: singleRkoNumber,
				servicesCount: orders.length,
				minimumGuaranteeApplied: payrollResult.minimumGuaranteeApplied,
			},
			orders,
			closedPeriods,
		};
	};
	const singleDoctorPayload = externalTx
		? await runSingle(externalTx)
		: await withTenantReadCtx(orgId, runSingle);

	return reply.send(singleDoctorPayload);
}
