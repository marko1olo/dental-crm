/**
 * payrollSettlementDbQueries.ts — Персистенция закрытия расчетных периодов врачей в PostgreSQL.
 * Mandate 8wy: 100% реальный PostgreSQL без моков и без raw SQL float.
 */

import { and, asc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { formatShortEntityCode, generateUuidV7, rublesToKopecks, kopecksToRubles } from "@dental/shared";
import {
	formatDateIsoInTimeZone,
	parseClosedPeriodRange,
	resolveClinicTimeZone,
} from "./payrollModules/payrollTypesAndQueries.js";
import { withTenantReadCtx, withTenantWriteCtx, type TenantDb } from "../db/rls.js";
import { isNotSandboxAppointmentSql } from "../services/finance/trainingSandboxIsolation.js";
import {
	appointments,
	auditEvents,
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	doctorPayrollStatements,
	payrollClawbackAdjustments,
	users,
} from "../db/schema.js";
import { createApiLogger } from "../observability/logger.js";
import { assertAccountingPeriodOpen } from "../services/finance/accountingPeriodsService.js";
import { toBigIntKopecks } from "../lib/moneyBigint.js";

export class NoUnlockedCashBoxError extends Error {
	readonly code = "NoUnlockedCashBox";
	readonly statusCode = 409;

	constructor(
		message = "Все кассы заблокированы — невозможно провести выплату зарплаты. Разблокируйте кассу или закройте период без выплаты.",
	) {
		super(message);
		this.name = "NoUnlockedCashBoxError";
	}
}

export class PayrollStatementConflictError extends Error {
	readonly code = "PayrollStatementAlreadyFinalized";
	readonly statusCode = 409;

	constructor(periodKey: string) {
		super(`Ведомость за период ${periodKey} уже утверждена. Переоткройте период или повторите запрос с исходным ключом операции.`);
		this.name = "PayrollStatementConflictError";
	}
}

export class LaterStatementExistsError extends Error {
	readonly code = "LaterStatementExists";
	readonly statusCode = 409;

	constructor(periodKey: string, laterPeriodKey: string) {
		super(
			`Невозможно переоткрыть ведомость за период ${periodKey}: существует более поздняя утверждённая ведомость за период ${laterPeriodKey}. Сначала переоткройте более поздний период, чтобы избежать повторного удержания перенесённого долга.`,
		);
		this.name = "LaterStatementExistsError";
	}
}

export interface SettlementPeriodCloseParams {
	readonly organizationId: string;
	readonly doctorId: string;
	readonly periodKey: string;
	readonly periodEndMonth?: string | undefined;
	readonly fromDate: Date;
	readonly toDate: Date;
	readonly payoutModel: "percentage" | "chair_rental";
	readonly grossRevenueKopecks?: number | undefined;
	readonly labCostKopecks?: number | undefined;
	readonly materialsCostKopecks?: number | undefined;
	readonly netBaseRevenueKopecks?: number | undefined;
	readonly categoryPercent: number;
	readonly calculatedPieceworkKopecks?: number | undefined;
	readonly fixedSalaryKopecks?: number | undefined;
	readonly serviceSalaryPriceKopecks?: number | undefined;
	readonly bonusesTotalKopecks?: number | undefined;
	readonly penaltiesTotalKopecks?: number | undefined;
	readonly totalAccruedKopecks?: number | undefined;
	readonly ndfl13Kopecks?: number | undefined;
	readonly netPayoutKopecks?: number | undefined;
	// C3/S13-1: персистируются при закрытии ведомости (ст. 137 ТК РФ), см. negative_carry_over_kop.
	readonly laborCode137DeferredKopecks?: number | undefined;
	readonly negativeCarryOverKopecks?: number | undefined;
	/** Exact pending clawback adjustment IDs included in the calculation (prevents racing refunds from being swallowed). */
	readonly includedClawbackIds?: readonly string[] | undefined;
	readonly grossRevenueRub?: number | undefined;
	readonly labCostRub?: number | undefined;
	readonly materialsCostRub?: number | undefined;
	readonly netBaseRevenueRub?: number | undefined;
	readonly calculatedPieceworkRub?: number | undefined;
	readonly fixedSalaryRub?: number | undefined;
	readonly bonusesTotalRub?: number | undefined;
	readonly penaltiesTotalRub?: number | undefined;
	readonly totalAccruedRub?: number | undefined;
	readonly ndfl13Rub?: number | undefined;
	readonly netPayoutRub?: number | undefined;
	readonly markPaid?: boolean | undefined;
	readonly rkoNumber?: string | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly actorUserId?: string | null | undefined;
	readonly actorName?: string | null | undefined;
}

function resolveBoxBalanceKopecks(box: {
	balanceKopecks: number | bigint | null | undefined;
}): bigint {
	return box.balanceKopecks != null ? BigInt(box.balanceKopecks) : 0n;
}

function resolveShiftIncomeKopecks(shift: {
	incomeTotalKopecks: number | bigint | null | undefined;
}): bigint {
	return shift.incomeTotalKopecks != null ? BigInt(shift.incomeTotalKopecks) : 0n;
}

function resolveShiftExpenseKopecks(shift: {
	expenseTotalKopecks: number | bigint | null | undefined;
}): bigint {
	return shift.expenseTotalKopecks != null ? BigInt(shift.expenseTotalKopecks) : 0n;
}

/**
 * Serializes concurrent close/reopen operations per (org, doctor, period) without requiring DDL UNIQUE index.
 * Uses 64-bit `hashtextextended(..., 0)` advisory lock scoped to the transaction.
 */
export async function acquirePayrollStatementAdvisoryLock(
	tx: TenantDb,
	organizationId: string,
	doctorId: string,
	periodKey: string,
): Promise<void> {
	const lockKey = `${organizationId}:${doctorId}:${periodKey}`;
	await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`);
}

async function resolveActorOperatorName(
	tx: TenantDb,
	organizationId: string,
	actorUserId?: string | null | undefined,
	explicitActorName?: string | null | undefined,
): Promise<string> {
	const trimmedExplicit = explicitActorName?.trim();
	if (trimmedExplicit) return trimmedExplicit;
	if (actorUserId) {
		const [actorRow] = await tx
			.select({ fullName: users.fullName })
			.from(users)
			.where(and(eq(users.id, actorUserId), eq(users.organizationId, organizationId)))
			.limit(1);
		const actorFullName = actorRow?.fullName?.trim();
		if (actorFullName) return actorFullName;
	}
	return "Бухгалтерия клиники";
}

async function resolveClawbackEndMonth(
	tx: TenantDb,
	organizationId: string,
	toDate: Date,
	periodKey: string,
	explicitPeriodEndMonth?: string | undefined,
): Promise<string> {
	const trimmed = explicitPeriodEndMonth?.trim().slice(0, 7);
	if (trimmed && /^\d{4}-\d{2}$/.test(trimmed)) {
		return trimmed;
	}
	const clinicTimeZone = await resolveClinicTimeZone(tx, organizationId);
	const endMonth = formatDateIsoInTimeZone(toDate, clinicTimeZone).slice(0, 7);
	return /^\d{4}-\d{2}$/.test(endMonth) ? endMonth : periodKey.slice(0, 7);
}

function notStornoedPayrollOpCondition(organizationId: string) {
	return sql`NOT EXISTS (
		SELECT 1 FROM cash_operations AS st
		WHERE st.organization_id = ${organizationId}
			AND (st.metadata->>'isStorno') = 'true'
			AND (st.metadata->>'originalCashOperationId') = "cash_operations"."id"::text
	)`;
}

export async function resolveDoctorUserUuid(
	orgId: string,
	doctorIdOrSolo: string,
	fallbackUserId?: string | null,
	logger?: FastifyBaseLogger | undefined,
	externalTx?: TenantDb | undefined,
): Promise<string | null> {
	const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(doctorIdOrSolo);
	const targetId = (isUuid && doctorIdOrSolo !== "solo-doctor")
		? doctorIdOrSolo
		: (fallbackUserId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(fallbackUserId) ? fallbackUserId : null);

	if (!targetId) {
		return null;
	}

	const queryUser = async (tx: TenantDb) =>
		tx
			.select({ id: users.id })
			.from(users)
			.where(
				and(
					eq(users.id, targetId),
					eq(users.organizationId, orgId),
				),
			)
			.limit(1);

	try {
		const docUser = externalTx
			? await queryUser(externalTx)
			: await withTenantReadCtx(orgId, queryUser);
		return docUser[0]?.id ?? null;
	} catch (err) {
		const log = logger ?? createApiLogger("payroll");
		log.error({ err, orgId, targetId }, "[resolveDoctorUserUuid] DB query failed");
		throw err;
	}
}

export async function findPayrollStatement(
	orgId: string,
	doctorId: string,
	periodKey: string,
	logger?: FastifyBaseLogger,
) {
	try {
		return await withTenantReadCtx(orgId, async (tx) => {
			const rows = await tx
				.select()
				.from(doctorPayrollStatements)
				.where(
					and(
						eq(doctorPayrollStatements.organizationId, orgId),
						eq(doctorPayrollStatements.doctorId, doctorId),
						eq(doctorPayrollStatements.period, periodKey),
					),
				)
				.limit(1);
			return rows[0] ?? null;
		});
	} catch (err) {
		logger?.error(
			{ err, orgId, doctorId, periodKey },
			"[settlementPeriodDb] findPayrollStatement error",
		);
		throw err;
	}
}

export async function closeSettlementPeriodInDb(
	params: SettlementPeriodCloseParams,
	externalTx?: TenantDb,
) {
	const { organizationId, doctorId, periodKey, fromDate, toDate } = params;

	const executeWithTx = async (tx: TenantDb) => {
		await acquirePayrollStatementAdvisoryLock(tx, organizationId, doctorId, periodKey);
		await assertAccountingPeriodOpen(tx, organizationId, periodKey);

		const existingRows = await tx
			.select()
			.from(doctorPayrollStatements)
			.where(
				and(
					eq(doctorPayrollStatements.organizationId, organizationId),
					eq(doctorPayrollStatements.doctorId, doctorId),
					eq(doctorPayrollStatements.period, periodKey),
				),
			)
			.orderBy(asc(doctorPayrollStatements.id))
			.for("update");

		const now = new Date();
		const effectiveIdemKey = params.idempotencyKey?.trim() || undefined;
		const idemAuditSuffix = effectiveIdemKey ? `[idempotencyKey=${effectiveIdemKey}]` : undefined;
		const existingFinalized = existingRows.find((row) => row.isFinalized);
		if (effectiveIdemKey && existingFinalized) {
			const existingForKey = await tx
				.select({ id: cashOperations.id })
				.from(cashOperations)
				.where(
					and(
						eq(cashOperations.organizationId, organizationId),
						sql`${cashOperations.metadata}->>'statementId' = ${existingFinalized.id}`,
						sql`${cashOperations.metadata}->>'idempotencyKey' = ${effectiveIdemKey}`,
					),
				)
				.limit(1);
			const existingAuditForKey =
				existingForKey.length === 0 && idemAuditSuffix
					? await tx
						.select({ id: auditEvents.id })
						.from(auditEvents)
						.where(
							and(
								eq(auditEvents.organizationId, organizationId),
								eq(auditEvents.entityType, "doctor_payroll_statement"),
								eq(auditEvents.entityId, existingFinalized.id),
								eq(auditEvents.action, "payroll_settlement_closed"),
								sql`right(${auditEvents.reason}, ${idemAuditSuffix.length}) = ${idemAuditSuffix}`,
							),
						)
						.limit(1)
					: [];
			if (existingForKey.length > 0 || existingAuditForKey.length > 0) {
				const closedApptsReplay = await tx
					.select({ id: appointments.id })
					.from(appointments)
					.where(
						and(
							eq(appointments.organizationId, organizationId),
							eq(appointments.doctorUserId, doctorId),
							isNotSandboxAppointmentSql(),
							gte(appointments.startsAt, fromDate),
							lte(appointments.startsAt, toDate),
						),
					);
				return {
					statement: existingFinalized,
					statementId: existingFinalized.id,
					closedAppointmentsCount: closedApptsReplay.length,
					replayed: true,
				};
			}
			// Different idempotencyKey against an already-finalized statement must fail closed with 409 (prevent double payout/duplicate row).
			throw new PayrollStatementConflictError(periodKey);
		}
		if (existingFinalized) {
			throw new PayrollStatementConflictError(periodKey);
		}

		let statementId: string;
		let statementRow: typeof doctorPayrollStatements.$inferSelect | undefined;

		const grossKop = toBigIntKopecks(params.grossRevenueKopecks ?? rublesToKopecks(params.grossRevenueRub ?? 0));
		const labKop = toBigIntKopecks(params.labCostKopecks ?? rublesToKopecks(params.labCostRub ?? 0));
		const matKop = toBigIntKopecks(params.materialsCostKopecks ?? rublesToKopecks(params.materialsCostRub ?? 0));
		const computedNetBase = grossKop - labKop - matKop;
		const netBaseKop = params.netBaseRevenueKopecks !== undefined
			? toBigIntKopecks(params.netBaseRevenueKopecks)
			: computedNetBase > 0n
				? computedNetBase
				: 0n;
		const pieceworkKop = toBigIntKopecks(params.calculatedPieceworkKopecks ?? rublesToKopecks(params.calculatedPieceworkRub ?? 0));
		const fixedSalaryKop = toBigIntKopecks(params.fixedSalaryKopecks ?? rublesToKopecks(params.fixedSalaryRub ?? 0));
		const serviceSalaryKop = toBigIntKopecks(params.serviceSalaryPriceKopecks ?? 0);
		const bonusesKop = toBigIntKopecks(params.bonusesTotalKopecks ?? rublesToKopecks(params.bonusesTotalRub ?? 0));
		const penaltiesKop = toBigIntKopecks(params.penaltiesTotalKopecks ?? rublesToKopecks(params.penaltiesTotalRub ?? 0));
		const totalAccruedKop = params.totalAccruedKopecks !== undefined
			? toBigIntKopecks(params.totalAccruedKopecks)
			: pieceworkKop + fixedSalaryKop + serviceSalaryKop + bonusesKop - penaltiesKop;
		const ndflKop = toBigIntKopecks(params.ndfl13Kopecks ?? rublesToKopecks(params.ndfl13Rub ?? 0));
		const payoutKop = params.netPayoutKopecks !== undefined
			? toBigIntKopecks(params.netPayoutKopecks)
			: totalAccruedKop - ndflKop;
		const laborCode137DeferredKop = params.laborCode137DeferredKopecks !== undefined
			? toBigIntKopecks(params.laborCode137DeferredKopecks)
			: 0n;
		const negativeCarryOverKop = params.negativeCarryOverKopecks !== undefined
			? toBigIntKopecks(params.negativeCarryOverKopecks)
			: 0n;

		if (existingRows.length > 0 && existingRows[0]) {
			statementId = existingRows[0].id;
			const rkoNumber = params.rkoNumber || existingRows[0].rkoNumber || `РКО-${formatShortEntityCode(statementId, 8)}`;
			const updated = await tx
				.update(doctorPayrollStatements)
				.set({
					grossRevenueKopecks: grossKop,
					labCostKopecks: labKop,
					materialsCostKopecks: matKop,
					netBaseRevenueKopecks: netBaseKop,
					categoryPercent: params.categoryPercent,
					calculatedPieceworkKopecks: pieceworkKop,
					fixedSalaryKopecks: fixedSalaryKop,
					serviceSalaryPriceKopecks: serviceSalaryKop,
					bonusesTotalKopecks: bonusesKop,
					penaltiesTotalKopecks: penaltiesKop,
					totalAccruedKopecks: totalAccruedKop,
					ndfl13Kopecks: ndflKop,
					netPayoutKopecks: payoutKop,
					laborCode137DeferredKopecks: laborCode137DeferredKop,
					negativeCarryOverKopecks: negativeCarryOverKop,
					isFinalized: true,
					rkoNumber: rkoNumber,
					paidAt: params.markPaid && payoutKop > 0n ? now : existingRows[0].paidAt,
					updatedAt: now,
				})
				.where(
					and(
						eq(doctorPayrollStatements.id, statementId),
						eq(doctorPayrollStatements.organizationId, organizationId),
					),
				)
				.returning();
			statementRow = updated[0];
			if (!statementRow) {
				throw new Error("Не удалось обновить ведомость начисления");
			}
		} else {
			const tempId = generateUuidV7();
			const rkoNumber = params.rkoNumber || `РКО-${formatShortEntityCode(tempId, 8)}`;
			const inserted = await tx
				.insert(doctorPayrollStatements)
				.values({
					id: tempId,
					organizationId,
					doctorId,
					period: periodKey,
					grossRevenueKopecks: grossKop,
					labCostKopecks: labKop,
					materialsCostKopecks: matKop,
					netBaseRevenueKopecks: netBaseKop,
					categoryPercent: params.categoryPercent,
					calculatedPieceworkKopecks: pieceworkKop,
					fixedSalaryKopecks: fixedSalaryKop,
					serviceSalaryPriceKopecks: serviceSalaryKop,
					bonusesTotalKopecks: bonusesKop,
					penaltiesTotalKopecks: penaltiesKop,
					totalAccruedKopecks: totalAccruedKop,
					ndfl13Kopecks: ndflKop,
					netPayoutKopecks: payoutKop,
					laborCode137DeferredKopecks: laborCode137DeferredKop,
					negativeCarryOverKopecks: negativeCarryOverKop,
					isFinalized: true,
					rkoNumber: rkoNumber,
					paidAt: params.markPaid && payoutKop > 0n ? now : null,
					createdAt: now,
					updatedAt: now,
				})
				.returning();
			statementRow = inserted[0];
			if (!statementRow) {
				throw new Error("Не удалось создать ведомость начисления");
			}
			statementId = statementRow.id;
		}

		// Отмечаем отложенные удержания (clawback) по возвратам закрытых периодов:
		// если сработал лимит 20% ст. 137 ТК РФ (laborCode137DeferredKop > 0n), ставим "applied_partial"
		// (остаток хранится в doctorPayrollStatements.negativeCarryOverKopecks без двойного учёта в следующем месяце).
		// F-03: если передан includedClawbackIds, обновляем СТРОГО их (новый конкурентный возврат остаётся 'pending').
		// Если caller не передал список (legacy direct call), блокируем SELECT ... ORDER BY id ASC FOR UPDATE
		// и обновляем строго заблокированные ID.
		const nextClawbackStatus = laborCode137DeferredKop > 0n ? "applied_partial" : "applied";
		const clawbackEndMonth = await resolveClawbackEndMonth(
			tx,
			organizationId,
			toDate,
			periodKey,
			params.periodEndMonth,
		);
		let targetClawbackIds: string[];
		if (params.includedClawbackIds !== undefined) {
			targetClawbackIds = Array.from(
				new Set(params.includedClawbackIds.filter((id) => typeof id === "string" && id.trim().length > 0)),
			);
			if (targetClawbackIds.length > 0) {
				const lockedRows = await tx
					.select({ id: payrollClawbackAdjustments.id })
					.from(payrollClawbackAdjustments)
					.where(
						and(
							eq(payrollClawbackAdjustments.organizationId, organizationId),
							eq(payrollClawbackAdjustments.doctorId, doctorId),
							eq(payrollClawbackAdjustments.status, "pending"),
							inArray(payrollClawbackAdjustments.id, targetClawbackIds),
						),
					)
					.orderBy(asc(payrollClawbackAdjustments.id))
					.for("update");
				targetClawbackIds = lockedRows.map((row) => row.id);
			}
		} else {
			const lockedRows = await tx
				.select({ id: payrollClawbackAdjustments.id })
				.from(payrollClawbackAdjustments)
				.where(
					and(
						eq(payrollClawbackAdjustments.organizationId, organizationId),
						lte(payrollClawbackAdjustments.targetPeriodMonth, clawbackEndMonth),
						eq(payrollClawbackAdjustments.doctorId, doctorId),
						eq(payrollClawbackAdjustments.status, "pending"),
					),
				)
				.orderBy(asc(payrollClawbackAdjustments.id))
				.for("update");
			targetClawbackIds = lockedRows.map((row) => row.id);
		}
		if (targetClawbackIds.length > 0) {
			await tx
				.update(payrollClawbackAdjustments)
				.set({
					status: nextClawbackStatus,
					appliedStatementId: statementId,
					updatedAt: now,
				})
				.where(
					and(
						eq(payrollClawbackAdjustments.organizationId, organizationId),
						eq(payrollClawbackAdjustments.doctorId, doctorId),
						eq(payrollClawbackAdjustments.status, "pending"),
						inArray(payrollClawbackAdjustments.id, targetClawbackIds),
					),
				);
		}

		// Кассовая дисциплина 54-ФЗ: при markPaid: true создаем append-only проводку в cash_operations и синхронизируем смену
		const effectiveRkoNumber = statementRow.rkoNumber || params.rkoNumber || `РКО-${formatShortEntityCode(statementId, 8)}`;
		let cashOpInsertedForKey = false;
		if (params.markPaid && payoutKop > 0n) {
			const existingCashOps = await tx
				.select()
				.from(cashOperations)
				.where(
					and(
						eq(cashOperations.organizationId, organizationId),
						sql`${cashOperations.metadata}->>'statementId' = ${statementId}`,
					),
				)
				.orderBy(asc(cashOperations.id))
				.for("update");

			const prevNetKop = existingCashOps.reduce((sum, op) => {
				const kop = op.amountKopecks ?? 0n;
				if (op.operationType === "expense") return sum + kop;
				if (op.operationType === "introduction") return sum - kop;
				return sum;
			}, 0n);
			const deltaKop = payoutKop - prevNetKop;

			if (deltaKop !== 0n) {
				const preferredBoxId = existingCashOps[0]?.cashBoxId;
				const [box] = preferredBoxId
					? await tx
						.select()
						.from(cashBoxes)
						.where(
							and(
								eq(cashBoxes.id, preferredBoxId),
								eq(cashBoxes.organizationId, organizationId),
								eq(cashBoxes.isLocked, false),
							),
						)
						.orderBy(asc(cashBoxes.id))
						.limit(1)
						.for("update")
					: await tx
						.select()
						.from(cashBoxes)
						.where(
							and(
								eq(cashBoxes.organizationId, organizationId),
								eq(cashBoxes.isLocked, false),
							),
						)
						.orderBy(sql`${cashBoxes.isMain} desc, ${cashBoxes.displayOrder} asc`)
						.limit(1)
						.for("update");

				if (!box) {
					throw new NoUnlockedCashBoxError();
				}

				const curBalanceKop = resolveBoxBalanceKopecks(box);
				const newBalanceKop = curBalanceKop - deltaKop;
				if (newBalanceKop < 0n) {
					throw new Error(
						`Недостаточно средств в кассе «${box.name}» для выплаты зарплаты (доступно ${kopecksToRubles(curBalanceKop)} ₽, требуется ${kopecksToRubles(deltaKop)} ₽)`,
					);
				}

				const preferredShiftId = existingCashOps[0]?.shiftId;
				const [activeShift] = await tx
					.select()
					.from(cashBoxShifts)
					.where(
						preferredShiftId
							? and(
								eq(cashBoxShifts.id, preferredShiftId),
								eq(cashBoxShifts.organizationId, organizationId),
								eq(cashBoxShifts.status, "open"),
							)
							: and(
								eq(cashBoxShifts.organizationId, organizationId),
								eq(cashBoxShifts.cashBoxId, box.id),
								eq(cashBoxShifts.status, "open"),
							),
					)
					.orderBy(asc(cashBoxShifts.id))
					.for("update")
					.limit(1);

				await tx
					.update(cashBoxes)
					.set({
						balanceKopecks: newBalanceKop,
						updatedAt: now,
					})
					.where(and(eq(cashBoxes.id, box.id), eq(cashBoxes.organizationId, organizationId)));

				if (activeShift) {
					const prevExpenseKop = resolveShiftExpenseKopecks(activeShift);
					const rawNextExpense = prevExpenseKop + deltaKop;
					const nextExpenseKop = rawNextExpense > 0n ? rawNextExpense : 0n;
					await tx
						.update(cashBoxShifts)
						.set({
							expenseTotalKopecks: nextExpenseKop,
							updatedAt: now,
						})
						.where(and(eq(cashBoxShifts.id, activeShift.id), eq(cashBoxShifts.organizationId, organizationId)));
				}

				const isStorno = deltaKop < 0n;
				const operatorName = await resolveActorOperatorName(
					tx,
					organizationId,
					params.actorUserId,
					params.actorName,
				);
				await tx.insert(cashOperations).values({
					organizationId,
					cashBoxId: box.id,
					shiftId: activeShift?.id ?? null,
					operationType: isStorno ? "introduction" : "expense",
					amountKopecks: deltaKop < 0n ? -deltaKop : deltaKop,
					balanceBeforeKopecks: curBalanceKop,
					balanceAfterKopecks: newBalanceKop,
					reasonCode: 1, // Зарплата персонала
					reasonText: isStorno
						? `Сторно корректировки зарплаты по ведомости ${statementRow.period || periodKey} (${effectiveRkoNumber})`
						: `Выплата заработной платы по ведомости ${statementRow.period || periodKey} (${effectiveRkoNumber})`,
					operatorId: params.actorUserId ?? null,
					operatorName,
					metadata: {
						category: isStorno ? "payroll_storno" : "payroll",
						...(isStorno ? { isStorno: true } : {}),
						statementId: statementId,
						rkoNumber: effectiveRkoNumber,
						doctorId: doctorId,
						period: periodKey,
						...(effectiveIdemKey ? { idempotencyKey: effectiveIdemKey } : {}),
					},
				});
				cashOpInsertedForKey = true;
			}
		}

		if (effectiveIdemKey && idemAuditSuffix && !cashOpInsertedForKey) {
			await tx.insert(auditEvents).values({
				organizationId,
				actorUserId: params.actorUserId ?? null,
				entityType: "doctor_payroll_statement",
				entityId: statementId,
				action: "payroll_settlement_closed",
				reason: `Закрытие ведомости ${statementRow.period || periodKey} (${effectiveRkoNumber}) ${idemAuditSuffix}`,
			});
		}

		// Подсчет завершенных приемов врача за период
		const closedAppts = await tx
			.select({ id: appointments.id })
			.from(appointments)
			.where(
				and(
					eq(appointments.organizationId, organizationId),
					eq(appointments.doctorUserId, doctorId),
					isNotSandboxAppointmentSql(),
					gte(appointments.startsAt, fromDate),
					lte(appointments.startsAt, toDate),
				),
			);

		return {
			statement: statementRow,
			statementId,
			closedAppointmentsCount: closedAppts.length,
			replayed: false,
		};
	};

	if (externalTx) {
		return await executeWithTx(externalTx);
	}
	return await withTenantWriteCtx(organizationId, executeWithTx);
}

export async function reopenSettlementPeriodInDb(
	orgId: string,
	doctorId: string,
	periodKey: string,
	externalTx?: TenantDb | undefined,
	idempotencyKey?: string | undefined,
	actor?: { userId?: string | null | undefined; fullName?: string | null | undefined } | undefined,
) {
	const executeReopen = async (tx: TenantDb) => {
		await acquirePayrollStatementAdvisoryLock(tx, orgId, doctorId, periodKey);
		await assertAccountingPeriodOpen(tx, orgId, periodKey);

		// Защита от гонок и параллельного переоткрытия: атомарная блокировка FOR UPDATE (Мандат 8bo)
		const existingStatements = await tx
			.select()
			.from(doctorPayrollStatements)
			.where(
				and(
					eq(doctorPayrollStatements.organizationId, orgId),
					eq(doctorPayrollStatements.doctorId, doctorId),
					eq(doctorPayrollStatements.period, periodKey),
				),
			)
			.orderBy(asc(doctorPayrollStatements.id))
			.for("update");

		if (existingStatements.length === 0) {
			return null;
		}

		const firstExisting = existingStatements[0];
		const effectiveIdemKey = idempotencyKey?.trim() || undefined;
		const hasFinalized = existingStatements.some((st) => st.isFinalized);
		if (effectiveIdemKey && firstExisting && !hasFinalized) {
			const existingStornoForKey = await tx
				.select({ id: cashOperations.id })
				.from(cashOperations)
				.where(
					and(
						eq(cashOperations.organizationId, orgId),
						sql`${cashOperations.metadata}->>'idempotencyKey' = ${effectiveIdemKey}`,
						sql`${cashOperations.metadata}->>'isStorno' = 'true'`,
					),
				)
				.limit(1);
			if (existingStornoForKey.length > 0) {
				return firstExisting;
			}
		}
		if (firstExisting && !hasFinalized) {
			return firstExisting;
		}

		// A61-10: LIFO reopen guard — if any later period statement is finalized (periodEnd > reopened.periodEnd),
		// resetting applied/applied_partial clawbacks back to 'pending' would double-deduct debt that the later
		// statement already carried forward via negativeCarryOverKopecks.
		const clinicTimeZone = await resolveClinicTimeZone(tx, orgId);
		const reopenedRange = parseClosedPeriodRange(periodKey, clinicTimeZone);
		if (reopenedRange) {
			const finalizedRows = await tx
				.select({
					id: doctorPayrollStatements.id,
					period: doctorPayrollStatements.period,
				})
				.from(doctorPayrollStatements)
				.where(
					and(
						eq(doctorPayrollStatements.organizationId, orgId),
						eq(doctorPayrollStatements.doctorId, doctorId),
						eq(doctorPayrollStatements.isFinalized, true),
					),
				)
				.orderBy(asc(doctorPayrollStatements.id))
				.for("update");
			const reopenedEndMs = reopenedRange.end.getTime();
			let latestConflict: { period: string; endMs: number } | null = null;
			for (const row of finalizedRows) {
				if (row.period === periodKey) continue;
				const candidateRange = parseClosedPeriodRange(row.period, clinicTimeZone);
				if (!candidateRange) continue;
				const candEndMs = candidateRange.end.getTime();
				if (candEndMs > reopenedEndMs) {
					if (!latestConflict || candEndMs > latestConflict.endMs) {
						latestConflict = { period: row.period, endMs: candEndMs };
					}
				}
			}
			if (latestConflict) {
				throw new LaterStatementExistsError(periodKey, latestConflict.period);
			}
		}

		const updated = await tx
			.update(doctorPayrollStatements)
			.set({
				isFinalized: false,
				paidAt: null,
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(doctorPayrollStatements.organizationId, orgId),
					eq(doctorPayrollStatements.doctorId, doctorId),
					eq(doctorPayrollStatements.period, periodKey),
				),
			)
			.returning();

		const statement = updated[0];
		if (!statement) {
			return null;
		}
		const updatedStatementIds = updated.map((st) => st.id);

		const now = new Date();
		// Возвращаем отложенные удержания (clawback) к статусу pending для ВСЕХ переоткрытых строк (защита от legacy-дублей F-01)
		await tx
			.update(payrollClawbackAdjustments)
			.set({
				status: "pending",
				appliedStatementId: null,
				updatedAt: now,
			})
			.where(
				and(
					eq(payrollClawbackAdjustments.organizationId, orgId),
					inArray(payrollClawbackAdjustments.appliedStatementId, updatedStatementIds),
				),
			);

		// Сторнирование связанных кассовых расходных операций строго через append-only INSERT (по каждой затронутой ведомости)
		for (const targetStmt of updated) {
			const linkedCashOps = await tx
				.select()
				.from(cashOperations)
				.where(
					and(
						eq(cashOperations.organizationId, orgId),
						sql`${cashOperations.metadata}->>'statementId' = ${targetStmt.id}`,
					),
				)
				.orderBy(asc(cashOperations.id))
				.for("update");

			const netToRefundKop = linkedCashOps.reduce((sum, op) => {
				const kop = op.amountKopecks ?? 0n;
				if (op.operationType === "expense") return sum + kop;
				if (op.operationType === "introduction") return sum - kop;
				return sum;
			}, 0n);

			const lastExpenseOp = [...linkedCashOps].reverse().find((op) => op.operationType === "expense") ?? linkedCashOps[0];

			if (netToRefundKop > 0n && lastExpenseOp) {
				const [box] = await tx
					.select()
					.from(cashBoxes)
					.where(
						and(
							eq(cashBoxes.id, lastExpenseOp.cashBoxId),
							eq(cashBoxes.organizationId, orgId),
							eq(cashBoxes.isLocked, false),
						),
					)
					.orderBy(asc(cashBoxes.id))
					.for("update")
					.limit(1);

				if (!box) {
					throw new NoUnlockedCashBoxError(
						"Касса заблокирована — невозможно выполнить сторно выплаты при переоткрытии ведомости. Разблокируйте кассу и повторите операцию.",
					);
				}

				const curBalanceKop = resolveBoxBalanceKopecks(box);
				const newBalanceKop = curBalanceKop + netToRefundKop;

				await tx
					.update(cashBoxes)
					.set({
						balanceKopecks: newBalanceKop,
						updatedAt: now,
					})
					.where(and(eq(cashBoxes.id, box.id), eq(cashBoxes.organizationId, orgId)));

				let activeShiftId: string | null = null;
				const [openShift] = lastExpenseOp.shiftId
					? await tx
						.select()
						.from(cashBoxShifts)
						.where(
							and(
								eq(cashBoxShifts.id, lastExpenseOp.shiftId),
								eq(cashBoxShifts.organizationId, orgId),
								eq(cashBoxShifts.status, "open"),
							),
						)
						.orderBy(asc(cashBoxShifts.id))
						.for("update")
						.limit(1)
					: [];
				const [currentOpenShift] = openShift
					? [openShift]
					: await tx
						.select()
						.from(cashBoxShifts)
						.where(
							and(
								eq(cashBoxShifts.organizationId, orgId),
								eq(cashBoxShifts.cashBoxId, box.id),
								eq(cashBoxShifts.status, "open"),
							),
						)
						.orderBy(asc(cashBoxShifts.id))
						.for("update")
						.limit(1);
				if (currentOpenShift) {
					activeShiftId = currentOpenShift.id;
					if (openShift) {
						// Сторно в той же открытой смене уменьшает ранее начисленный expenseTotalKopecks
						const prevExpKop = resolveShiftExpenseKopecks(currentOpenShift);
						const rawNextExp = prevExpKop - netToRefundKop;
						const nextExpKop = rawNextExp > 0n ? rawNextExp : 0n;
						await tx
							.update(cashBoxShifts)
							.set({
								expenseTotalKopecks: nextExpKop,
								updatedAt: now,
							})
							.where(and(eq(cashBoxShifts.id, currentOpenShift.id), eq(cashBoxShifts.organizationId, orgId)));
					} else {
						// F-13: исходная смена закрыта — сторно ложится операцией `introduction` в новую открытую смену,
						// поэтому в `shiftReconciliationEngine` (`computedShiftIncomeKop = grossInflowKop + totalIntroductionsKop`)
						// должен расти именно `incomeTotalKopecks` (НЕ `expenseTotalKopecks`, иначе двойное расхождение Z-отчёта!).
						const prevIncomeKop = resolveShiftIncomeKopecks(currentOpenShift);
						const nextIncomeKop = prevIncomeKop + netToRefundKop;
						await tx
							.update(cashBoxShifts)
							.set({
								incomeTotalKopecks: nextIncomeKop,
								updatedAt: now,
							})
							.where(and(eq(cashBoxShifts.id, currentOpenShift.id), eq(cashBoxShifts.organizationId, orgId)));
					}
				}

				const operatorName = await resolveActorOperatorName(
					tx,
					orgId,
					actor?.userId,
					actor?.fullName,
				);
				await tx.insert(cashOperations).values({
					organizationId: orgId,
					cashBoxId: box.id,
					shiftId: activeShiftId,
					operationType: "introduction",
					amountKopecks: netToRefundKop,
					balanceBeforeKopecks: curBalanceKop,
					balanceAfterKopecks: newBalanceKop,
					reasonCode: 1,
					reasonText: `Сторно выплаты по ведомости ${targetStmt.period || periodKey} (${targetStmt.rkoNumber || formatShortEntityCode(lastExpenseOp.id, 8)})`,
					operatorId: actor?.userId ?? null,
					operatorName,
					metadata: {
						category: "payroll_storno",
						isStorno: true,
						isAnnulled: true,
						originalCashOperationId: lastExpenseOp.id,
						statementId: targetStmt.id,
						doctorId,
						period: periodKey,
						annulledReason: "reopen_settlement_period",
						...(effectiveIdemKey ? { idempotencyKey: effectiveIdemKey } : {}),
					},
				});
			}
		}

		return statement;
	};
	return externalTx
		? await executeReopen(externalTx)
		: await withTenantWriteCtx(orgId, executeReopen);
}
