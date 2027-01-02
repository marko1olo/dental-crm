/**
 * payrollSettlementHandlers.ts  Settlement period close/reopen handlers.
 * Decomposed in modular refactoring.
 */

import type { FastifyReply, FastifyRequest } from "fastify";
import { and, asc, eq, gte, lte } from "drizzle-orm";
import { calculateDoctorPeriodPayroll, formatShortEntityCode, isValidUuid, kopecksToRubles, rublesToKopecks } from "@dental/shared";
import { withTenantReadCtx, withTenantWriteCtx, type TenantDb } from "../../db/rls.js";
import { doctorPayrollStatements, organizations, payments, users } from "../../db/schema.js";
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
	buildDoctorCommissionContextFromRows,
	fetchDoctorPayrollDatasetBatch,
	PayrollDatasetTooLargeError,
} from "./payrollDatasetBatchQuery.js";
import {
	computePayrollPeriodKey,
	resolveClinicTimeZone,
	resolveDoctorCommissionContext,
	resolveDoctorPayrollSettings,
	resolvePeriodDateBoundsInTimeZone,
} from "./payrollTypesAndQueries.js";
import {
	closeSettlementSchema,
	reopenSettlementSchema,
} from "./payrollSchemas.js";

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

	const periodKey = computePayrollPeriodKey(body.periodStart, body.periodEnd);

	if (body.doctorId === "all") {
		const batchStatements: (NonNullable<Awaited<ReturnType<typeof closeSettlementPeriodInDb>>["statement"]> & {
			grossRevenueRub: number;
			netPayoutRub: number;
		})[] = [];
		let totalClosedAppts = 0;

		const runBatchClose = async (tx: TenantDb) => {
			const clinicTimeZone = await resolveClinicTimeZone(tx, orgId);
			const { fromDate, toDate } = resolvePeriodDateBoundsInTimeZone(
				body.periodStart,
				body.periodEnd,
				clinicTimeZone,
			);
			await tx
				.select({ id: doctorPayrollStatements.id })
				.from(doctorPayrollStatements)
				.where(eq(doctorPayrollStatements.organizationId, orgId))
				.orderBy(asc(doctorPayrollStatements.id))
				.for("update");
			await tx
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
				.for("update");
			const activeDoctors = await fetchActiveDoctorProfiles(orgId, tx, {
				includeInactiveWithActivity: true,
				fromDate,
				toDate,
				periodMonth: body.periodEnd.slice(0, 7),
				periodKey,
			});
			// F-01: deterministic sorted advisory locks before batch dataset reads prevent deadlock & duplicate statements
			const sortedDoctorIds = activeDoctors.map((doc) => doc.id).sort();
			for (const docId of sortedDoctorIds) {
				await acquirePayrollStatementAdvisoryLock(tx, orgId, docId, periodKey);
			}
			const batch = await fetchDoctorPayrollDatasetBatch({
				orgId,
				doctorIds: sortedDoctorIds,
				fromStr: body.periodStart,
				toStr: body.periodEnd,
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
						eq(doctorPayrollStatements.period, periodKey),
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
					periodStartIso: body.periodStart.slice(0, 10),
					periodEndIso: body.periodEnd.slice(0, 10),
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
				const rkoNumber = `РКО-${formatShortEntityCode(doc.id, 4)}-${periodKey}`;

				const res = await closeSettlementPeriodInDb({
					organizationId: orgId,
					doctorId: doc.id,
					periodKey,
					periodEndMonth: body.periodEnd.slice(0, 7),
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
		const clinicTimeZone = await resolveClinicTimeZone(tx, orgId);
		const { fromDate, toDate } = resolvePeriodDateBoundsInTimeZone(
			body.periodStart,
			body.periodEnd,
			clinicTimeZone,
		);
		// F-01: acquire transaction-scoped advisory lock BEFORE dataset reads (serializes concurrent close on empty table)
		await acquirePayrollStatementAdvisoryLock(tx, orgId, resolvedDocId, periodKey);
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

		// Deterministic row locks against concurrent settlement/payment mutations (ORDER BY id ASC FOR UPDATE)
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
		await tx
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
			.for("update");

		const doctorName = docUser?.fullName?.trim() || "";
		const specId = Array.isArray(docUser?.specialties) && docUser.specialties[0]
			? String(docUser.specialties[0]).trim()
			: "";
		const doctorSettings = resolveDoctorPayrollSettings(docUser?.uiPreferences);
		const commCtx = await resolveDoctorCommissionContext(
			tx,
			orgId,
			resolvedDocId,
			isOwnDoctor ? undefined : body.categoryPercent,
			{ effectiveAsOfDate: toDate },
		);
		const docPayoutModel = isOwnDoctor ? doctorSettings.payoutModel : (body.payoutModel ?? doctorSettings.payoutModel);
		const isRental = docPayoutModel === "chair_rental";
		const resolvedPct = !isOwnDoctor && body.categoryPercent !== undefined
			? body.categoryPercent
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
			fromStr: body.periodStart,
			toStr: body.periodEnd,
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

		const manualBonusKop = !isOwnDoctor && body.bonusesTotalKopecks !== undefined
			? body.bonusesTotalKopecks
			: 0;
		const advancePayoutKop = !isOwnDoctor && body.advancePayoutKopecks !== undefined
			? body.advancePayoutKopecks
			: 0;

		const payrollResult = calculateDoctorPeriodPayroll({
			doctorId: resolvedDocId,
			doctorName,
			specialtyId: specId,
			periodStartIso: body.periodStart.slice(0, 10),
			periodEndIso: body.periodEnd.slice(0, 10),
			clinicTimezone: clinicTimeZone,
			services: enrichedServices,
			customBasePercentage: resolvedPct,
			...(isOwnDoctor || body.categoryPercent === undefined ? { categoryRates: commCtx.categoryRatesMap } : {}),
			payoutModel: docPayoutModel,
			chairRentalKop: isRental ? shiftsCount * doctorSettings.defaultShiftRateKop : 0,
			advancePayoutKop,
			taxRegime: doctorSettings.taxRegime,
			...(manualBonusKop > 0 ? { manualAdjustmentKop: manualBonusKop } : {}),
			refundDeductions,
			unallocatedLabKop,
			identSalaryModel: isOwnDoctor ? undefined : body.identSalaryModel,
			cashAdvancePolicy: isOwnDoctor ? undefined : body.cashAdvancePolicy,
			priorDebtCarryOverKop: (priorDebtCarryOverKop ?? 0) + (pendingClawbackKop ?? 0),
			cumulativeYtdGrossKop: cumulativeYtdGrossKop ?? 0,
		});

		// Сервер никогда не принимает клиентские вычисленные суммы на веру — расчёт строго по БД в целых копейках.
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

		const clientMismatchDetected =
			(clientRequestedGrossKop !== undefined && clientRequestedGrossKop !== grossKop) ||
			(clientRequestedPayoutKop !== undefined && clientRequestedPayoutKop !== payoutKop);
		if (clientMismatchDetected) {
			request.log.warn(
				{
					orgId,
					doctorId: resolvedDocId,
					periodKey,
					clientRequestedGrossKop: clientRequestedGrossKop ?? null,
					serverGrossKop: grossKop,
					clientRequestedPayoutKop: clientRequestedPayoutKop ?? null,
					serverPayoutKop: payoutKop,
				},
				"Client-submitted payroll totals differed from PG18 server calculation; enforced server-verified amounts",
			);
		}

		const result = await closeSettlementPeriodInDb({
			organizationId: orgId,
			doctorId: resolvedDocId,
			periodKey,
			periodEndMonth: body.periodEnd.slice(0, 7),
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
			// C3/S13-1: персистируем отложенный остаток долга ст. 137 ТК РФ,
			// чтобы следующий период читал его вместо модуля signedNetBalance.
			laborCode137DeferredKopecks: payrollResult.laborCode137DeferredKop ?? 0,
			negativeCarryOverKopecks: payrollResult.negativeCarryOverKop ?? 0,
			includedClawbackIds: pendingClawbackIds ?? [],
			rkoNumber: body.rkoNumber,
			markPaid: payoutKop > 0 ? effectiveMarkPaid : false,
			idempotencyKey,
			actorUserId: payoutAccess.userId ?? null,
		}, tx);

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
			pendingClawbackKopecks: pendingClawbackKop ?? 0,
			cumulativeYtdGrossKopecks: cumulativeYtdGrossKop ?? 0,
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
	const responsePayload = externalTx
		? await runSingleClose(externalTx)
		: await withTenantWriteCtx(orgId, runSingleClose);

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
	const periodKey = computePayrollPeriodKey(body.periodStart, body.periodEnd);

	const reopened = await reopenSettlementPeriodInDb(
		orgId,
		resolvedDocId,
		periodKey,
		externalTx,
		idempotencyKey ?? undefined,
		{ userId: payoutAccess.userId ?? null },
	);
	if (!reopened) {
		return reply.code(404).send({
			error: "SettlementNotFound",
			message: `Расчетная ведомость за период ${periodKey} не найдена`,
		});
	}
	if (idempotencyKey) {
		reply.header("Idempotency-Key", idempotencyKey);
		reply.header("X-Idempotency-Key", idempotencyKey);
	}
	return reply.send({ ok: true, isFinalized: false, statementId: reopened.id });
}
