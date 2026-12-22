/**
 * accountingPeriodsService.ts — Управление отчётными периодами и защита от мутаций задним числом.
 *
 * Инварианты B3-B:
 * - Закрытый период (status = 'closed') запрещает проведение кассовых, платёжных и зарплатных мутаций
 *   задним числом (HTTP 409 AccountingPeriodClosed).
 * - Возврат за закрытый прошлый период проводится текущей датой в текущем открытом периоде
 *   с созданием записи payroll_clawback_adjustments в текущем открытом периоде.
 */

import {
	basisPointsFromPercent,
	percentageOfKopecks,
	toExactKopecks,
} from "@dental/shared";
import { and, desc, eq, gte, lte, or, sql } from "drizzle-orm";
import type { TenantDb } from "../../db/rls.js";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import {
	accountingPeriods,
	doctorCommissions,
	payrollClawbackAdjustments,
} from "../../db/schema.js";
import {
	formatDateIsoInTimeZone,
	resolveClinicTimeZone,
} from "../../routes/payrollModules/payrollTypesAndQueries.js";

export class AccountingPeriodClosedError extends Error {
	readonly statusCode = 409;
	readonly code = "AccountingPeriodClosed";
	readonly periodMonth: string;

	constructor(periodMonth: string, message?: string) {
		super(
			message ??
				`Отчётный период ${periodMonth} закрыт. Проведение и изменение финансовых операций за закрытый период запрещено.`,
		);
		this.name = "AccountingPeriodClosedError";
		this.periodMonth = periodMonth;
	}
}

export interface PeriodMonthBounds {
	readonly periodMonth: string;
	readonly startDate: string;
	readonly endDate: string;
}

export class InvalidAccountingDateError extends Error {
	readonly statusCode = 400;
	readonly code = "ValidationError";

	constructor(message: string) {
		super(message);
		this.name = "InvalidAccountingDateError";
	}
}

function assertValidCalendarDateIso(dateIso: string): void {
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso);
	if (!match) {
		throw new InvalidAccountingDateError(`Некорректный формат даты: ${dateIso}`);
	}
	const year = Number.parseInt(match[1] ?? "", 10);
	const month = Number.parseInt(match[2] ?? "", 10);
	const day = Number.parseInt(match[3] ?? "", 10);
	if (!Number.isInteger(year) || month < 1 || month > 12 || day < 1 || day > 31) {
		throw new InvalidAccountingDateError(`Некорректная календарная дата: ${dateIso}`);
	}
	const probe = new Date(Date.UTC(year, month - 1, day));
	if (
		probe.getUTCFullYear() !== year ||
		probe.getUTCMonth() !== month - 1 ||
		probe.getUTCDate() !== day
	) {
		throw new InvalidAccountingDateError(`Несуществующая календарная дата: ${dateIso}`);
	}
}

export function computePeriodMonthBounds(periodMonth: string): PeriodMonthBounds {
	const match = /^(\d{4})-(\d{2})$/.exec(periodMonth.trim());
	if (!match) {
		throw new InvalidAccountingDateError(
			`Некорректный формат отчётного периода (ожидается YYYY-MM): ${periodMonth}`,
		);
	}
	const year = Number.parseInt(match[1] ?? "", 10);
	const month = Number.parseInt(match[2] ?? "", 10);
	if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
		throw new InvalidAccountingDateError(`Некорректный месяц отчётного периода: ${periodMonth}`);
	}
	const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
	const mm = String(month).padStart(2, "0");
	const dd = String(lastDay).padStart(2, "0");
	return {
		periodMonth: `${year}-${mm}`,
		startDate: `${year}-${mm}-01`,
		endDate: `${year}-${mm}-${dd}`,
	};
}

export function resolveDateAndMonthInTimeZone(
	dateOrPeriod: Date | string,
	timeZone: string,
): { dateIso: string; endDateIso: string; periodMonth: string } {
	if (dateOrPeriod instanceof Date) {
		if (Number.isNaN(dateOrPeriod.getTime())) {
			throw new InvalidAccountingDateError("Некорректное значение даты операции.");
		}
		const dateIso = formatDateIsoInTimeZone(dateOrPeriod, timeZone);
		return { dateIso, endDateIso: dateIso, periodMonth: dateIso.slice(0, 7) };
	}

	const trimmed = dateOrPeriod.trim();
	if (/^\d{4}-\d{2}$/.test(trimmed)) {
		const bounds = computePeriodMonthBounds(trimmed);
		return {
			dateIso: bounds.startDate,
			endDateIso: bounds.endDate,
			periodMonth: bounds.periodMonth,
		};
	}

	if (/^\d{4}-\d{2}-\d{2}\.\.\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
		const [startPart, endPart] = trimmed.split("..");
		const dateIso = startPart ?? "";
		const endDateIso = endPart ?? "";
		assertValidCalendarDateIso(dateIso);
		assertValidCalendarDateIso(endDateIso);
		if (dateIso > endDateIso) {
			throw new InvalidAccountingDateError("Дата начала периода не может быть позже даты окончания.");
		}
		return { dateIso, endDateIso, periodMonth: dateIso.slice(0, 7) };
	}

	if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
		assertValidCalendarDateIso(trimmed);
		return { dateIso: trimmed, endDateIso: trimmed, periodMonth: trimmed.slice(0, 7) };
	}

	const parsed = new Date(trimmed);
	if (!Number.isNaN(parsed.getTime())) {
		const dateIso = formatDateIsoInTimeZone(parsed, timeZone);
		return { dateIso, endDateIso: dateIso, periodMonth: dateIso.slice(0, 7) };
	}

	// GOV-P1-6: запрещён тихий fallback на текущую дату (обход AccountingPeriodClosedError)
	throw new InvalidAccountingDateError(`Некорректная дата отчётного периода: ${trimmed}`);
}

export async function findClosedAccountingPeriod(
	tx: TenantDb,
	organizationId: string,
	dateOrPeriod: Date | string,
	clinicTimeZone?: string,
): Promise<typeof accountingPeriods.$inferSelect | null> {
	const tz = clinicTimeZone ?? (await resolveClinicTimeZone(tx, organizationId));
	const { dateIso, endDateIso, periodMonth } = resolveDateAndMonthInTimeZone(dateOrPeriod, tz);

	const [closed] = await tx
		.select()
		.from(accountingPeriods)
		.where(
			and(
				eq(accountingPeriods.organizationId, organizationId),
				eq(accountingPeriods.status, "closed"),
				or(
					eq(accountingPeriods.periodMonth, periodMonth),
					and(
						lte(accountingPeriods.startDate, endDateIso),
						gte(accountingPeriods.endDate, dateIso),
					),
				),
			),
		)
		.limit(1);

	return closed ?? null;
}

export async function assertAccountingPeriodOpen(
	tx: TenantDb,
	organizationId: string,
	dateOrPeriod: Date | string,
	clinicTimeZone?: string,
): Promise<{ periodMonth: string; dateIso: string }> {
	const tz = clinicTimeZone ?? (await resolveClinicTimeZone(tx, organizationId));
	const resolved = resolveDateAndMonthInTimeZone(dateOrPeriod, tz);
	const closed = await findClosedAccountingPeriod(tx, organizationId, dateOrPeriod, tz);
	if (closed) {
		throw new AccountingPeriodClosedError(closed.periodMonth);
	}
	return { periodMonth: resolved.periodMonth, dateIso: resolved.dateIso };
}

export async function listAccountingPeriodsInDb(
	tx: TenantDb,
	organizationId: string,
): Promise<(typeof accountingPeriods.$inferSelect)[]> {
	return tx
		.select()
		.from(accountingPeriods)
		.where(eq(accountingPeriods.organizationId, organizationId))
		.orderBy(desc(accountingPeriods.periodMonth));
}

export async function closeAccountingPeriodInDb(
	tx: TenantDb,
	params: {
		organizationId: string;
		periodMonth: string;
		actorUserId?: string | null | undefined;
		notes?: string | null | undefined;
	},
): Promise<typeof accountingPeriods.$inferSelect> {
	const bounds = computePeriodMonthBounds(params.periodMonth);
	const now = new Date();
	const [period] = await tx
		.insert(accountingPeriods)
		.values({
			organizationId: params.organizationId,
			periodMonth: bounds.periodMonth,
			startDate: bounds.startDate,
			endDate: bounds.endDate,
			status: "closed",
			closedBy: params.actorUserId ?? null,
			closedAt: now,
			notes: params.notes ?? null,
			updatedAt: now,
		})
		.onConflictDoUpdate({
			target: [accountingPeriods.organizationId, accountingPeriods.periodMonth],
			set: {
				status: "closed",
				closedBy: params.actorUserId ?? null,
				closedAt: now,
				notes: params.notes ?? sql`${accountingPeriods.notes}`,
				updatedAt: now,
			},
		})
		.returning();

	if (!period) {
		throw new Error(`Не удалось закрыть отчётный период ${bounds.periodMonth}`);
	}

	await recordAuditEventInDb(
		params.organizationId,
		{
			entityType: "accounting_period",
			entityId: period.id,
			action: "close_accounting_period",
			actorUserId: params.actorUserId ?? null,
			reason: `Закрытие отчётного периода ${bounds.periodMonth}`,
		},
		tx,
	);

	return period;
}

export async function reopenAccountingPeriodInDb(
	tx: TenantDb,
	params: {
		organizationId: string;
		periodMonth: string;
		actorUserId?: string | null | undefined;
		notes?: string | null | undefined;
	},
): Promise<typeof accountingPeriods.$inferSelect> {
	const bounds = computePeriodMonthBounds(params.periodMonth);
	const now = new Date();
	const [period] = await tx
		.insert(accountingPeriods)
		.values({
			organizationId: params.organizationId,
			periodMonth: bounds.periodMonth,
			startDate: bounds.startDate,
			endDate: bounds.endDate,
			status: "open",
			reopenedBy: params.actorUserId ?? null,
			reopenedAt: now,
			notes: params.notes ?? null,
			updatedAt: now,
		})
		.onConflictDoUpdate({
			target: [accountingPeriods.organizationId, accountingPeriods.periodMonth],
			set: {
				status: "open",
				reopenedBy: params.actorUserId ?? null,
				reopenedAt: now,
				notes: params.notes ?? sql`${accountingPeriods.notes}`,
				updatedAt: now,
			},
		})
		.returning();

	if (!period) {
		throw new Error(`Не удалось переоткрыть отчётный период ${bounds.periodMonth}`);
	}

	await recordAuditEventInDb(
		params.organizationId,
		{
			entityType: "accounting_period",
			entityId: period.id,
			action: "reopen_accounting_period",
			actorUserId: params.actorUserId ?? null,
			reason: `Переоткрытие отчётного периода ${bounds.periodMonth}`,
		},
		tx,
	);

	return period;
}

export async function createPayrollClawbackAdjustmentForClosedPeriodRefund(
	tx: TenantDb,
	params: {
		organizationId: string;
		originalPaymentId: string;
		refundPaymentId?: string | null | undefined;
		invoiceId?: string | null | undefined;
		doctorId?: string | null | undefined;
		originalPaidAt: Date;
		refundDate: Date;
		refundAmountKopecks: number;
		clawbackAmountKopecks?: number | undefined;
		reason?: string | null | undefined;
		clinicTimeZone?: string | undefined;
	},
): Promise<typeof payrollClawbackAdjustments.$inferSelect | null> {
	const tz =
		params.clinicTimeZone ?? (await resolveClinicTimeZone(tx, params.organizationId));
	const closedSource = await findClosedAccountingPeriod(
		tx,
		params.organizationId,
		params.originalPaidAt,
		tz,
	);
	if (!closedSource) {
		return null;
	}

	// Гарантируем, что текущий период проведения возврата открыт
	const { periodMonth: targetPeriodMonth } = await assertAccountingPeriodOpen(
		tx,
		params.organizationId,
		params.refundDate,
		tz,
	);

	const [targetPeriodRow] = await tx
		.select({ id: accountingPeriods.id })
		.from(accountingPeriods)
		.where(
			and(
				eq(accountingPeriods.organizationId, params.organizationId),
				eq(accountingPeriods.periodMonth, targetPeriodMonth),
			),
		)
		.limit(1);

	let clawbackKop = params.clawbackAmountKopecks;
	if (clawbackKop === undefined) {
		// Mandate 8n: никаких захардкоженных процентов (25%); если ставка не задана в БД — удержание 0
		let commissionPercent = 0;
		if (params.doctorId) {
			const [comm] = await tx
				.select({
					commissionPercent: doctorCommissions.commissionPercent,
					commissionPct: doctorCommissions.commissionPct,
				})
				.from(doctorCommissions)
				.where(
					and(
						eq(doctorCommissions.organizationId, params.organizationId),
						or(
							eq(doctorCommissions.userId, params.doctorId),
							eq(doctorCommissions.doctorId, params.doctorId),
						),
						eq(doctorCommissions.isActive, true),
					),
				)
				.orderBy(desc(doctorCommissions.effectiveFrom))
				.limit(1);
			const rawPct = comm?.commissionPercent ?? comm?.commissionPct;
			const parsedPct = rawPct !== undefined && rawPct !== null ? Number(rawPct) : 0;
			if (Number.isFinite(parsedPct) && parsedPct > 0) {
				commissionPercent = parsedPct;
			}
		}
		clawbackKop = percentageOfKopecks(
			toExactKopecks(Math.max(0, Math.trunc(params.refundAmountKopecks))),
			basisPointsFromPercent(commissionPercent),
		);
	}

	const [inserted] = await tx
		.insert(payrollClawbackAdjustments)
		.values({
			organizationId: params.organizationId,
			doctorId: params.doctorId ?? null,
			originalPaymentId: params.originalPaymentId,
			refundPaymentId: params.refundPaymentId ?? null,
			invoiceId: params.invoiceId ?? null,
			sourcePeriodId: closedSource.id,
			targetPeriodId: targetPeriodRow?.id ?? null,
			sourcePeriodMonth: closedSource.periodMonth,
			targetPeriodMonth,
			refundAmountKopecks: BigInt(Math.max(0, Math.trunc(params.refundAmountKopecks))),
			clawbackAmountKopecks: BigInt(Math.max(0, Math.trunc(clawbackKop))),
			status: "pending",
			reason:
				params.reason ??
				`Корректировка удержания по возврату за закрытый период ${closedSource.periodMonth}`,
			occurredAt: params.refundDate,
		})
		.returning();

	return inserted ?? null;
}
