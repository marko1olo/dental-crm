/**
 * shiftAutoCloseService.ts — Automated Schedule & Duration Shift Closer (Mandates 8e, 8n).
 *
 * Clinical Invariant:
 * If a doctor leaves the clinic without pressing "Close Shift", the shift MUST
 * automatically close at schedule end (+ default 30 min buffer) or upon day rollover,
 * taking Z-report and releasing cashbox locks WITHOUT blocking next working day.
 */

import { and, asc, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { kopecksToRub } from "@dental/shared";
import { requireSafeKopecksNumber } from "../../core/safeJson.js";
import type { TenantDb } from "../../db/rls.js";
import {
	appointments,
	cashBoxes,
	cashBoxShifts,
} from "../../db/schema.js";
import { assertAccountingPeriodOpen } from "../../services/finance/accountingPeriodsService.js";
import { reconcileSingleShift } from "../cashbox/cashboxShiftModules/shiftReconciliationEngine.js";
import {
	DEFAULT_CLINIC_TIME_ZONE,
	clinicTimeZone,
} from "../../services/reports/managerReports/timezone.js";
import { resolveScheduleDateBounds } from "../appointments/appointmentsQueryRoutes.js";

function formatShiftDateInTimeZone(date: Date, timeZone: string): string {
	try {
		return new Intl.DateTimeFormat("en-CA", {
			timeZone,
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
		}).format(date);
	} catch {
		return new Intl.DateTimeFormat("en-CA", {
			timeZone: DEFAULT_CLINIC_TIME_ZONE,
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
		}).format(date);
	}
}

export const DEFAULT_SHIFT_BUFFER_MINUTES = 30;
export const DEFAULT_MAX_SHIFT_HOURS = 12;

export interface AutoCloseExpiredShiftsOptions {
	maxHours?: number | undefined;
	bufferMinutesAfterSchedule?: number | undefined;
	now?: Date | undefined;
	force?: boolean | undefined;
}

export interface AutoClosedShiftSummary {
	shiftId: string;
	cashBoxId: string;
	shiftNumber: number;
	openedAt: Date;
	closedAt: Date;
	reason: "past_midnight" | "schedule_ended_with_buffer" | "max_duration_exceeded" | "force";
	zReportNumber: string;
}

/**
 * Checks all open shifts in the organization and automatically closes those
 * that have expired due to:
 * 1. Opened on a previous calendar day (past midnight rollover).
 * 2. Exceeded maximum allowed continuous duration (default: 12 hours).
 * 3. Working schedule has concluded + 30-minute grace buffer with no active patients.
 */
export async function checkAndAutoCloseExpiredShifts(
	tx: TenantDb,
	orgId: string,
	options: AutoCloseExpiredShiftsOptions = {},
): Promise<{
	closedShifts: AutoClosedShiftSummary[];
	hasExpiredShifts: boolean;
}> {
	const now = options.now ?? new Date();
	const maxHours = options.maxHours ?? DEFAULT_MAX_SHIFT_HOURS;
	const bufferMinutes = options.bufferMinutesAfterSchedule ?? DEFAULT_SHIFT_BUFFER_MINUTES;

	// Also lock all boxes BEFORE shifts (global lock order: advisory -> cashBoxes -> cashBoxShifts)
	const preOpenShifts = await tx
		.select({ id: cashBoxShifts.id, cashBoxId: cashBoxShifts.cashBoxId })
		.from(cashBoxShifts)
		.where(
			and(
				eq(cashBoxShifts.organizationId, orgId),
				eq(cashBoxShifts.status, "open"),
			),
		)
		.orderBy(asc(cashBoxShifts.id));

	if (preOpenShifts.length === 0) {
		return { closedShifts: [], hasExpiredShifts: false };
	}

	const preBoxIds = [...new Set(preOpenShifts.map((s) => s.cashBoxId))].sort();
	const boxes = preBoxIds.length > 0
		? await tx
				.select()
				.from(cashBoxes)
				.where(and(eq(cashBoxes.organizationId, orgId), inArray(cashBoxes.id, preBoxIds)))
				.orderBy(asc(cashBoxes.id))
				.for("update")
		: [];
	const boxMap = new Map(boxes.map((b) => [b.id, b]));

	const openShifts = await tx
		.select()
		.from(cashBoxShifts)
		.where(
			and(
				eq(cashBoxShifts.organizationId, orgId),
				eq(cashBoxShifts.status, "open"),
			),
		)
		.orderBy(asc(cashBoxShifts.id))
		.for("update");

	if (openShifts.length === 0) {
		return { closedShifts: [], hasExpiredShifts: false };
	}

	const zone = (await clinicTimeZone(orgId, tx)) || DEFAULT_CLINIC_TIME_ZONE;
	const nowDateStr = formatShiftDateInTimeZone(now, zone);

	const closedSummaries: AutoClosedShiftSummary[] = [];
	const shiftsToClose: Array<{
		shift: typeof cashBoxShifts.$inferSelect;
		box: typeof cashBoxes.$inferSelect | undefined;
		reason: AutoClosedShiftSummary["reason"];
		closingBalKop: number;
	}> = [];

	for (const shift of openShifts) {
		const openedAt = new Date(shift.openedAt);
		const elapsedMs = now.getTime() - openedAt.getTime();
		const elapsedHours = elapsedMs / (1000 * 60 * 60);

		// Condition 1: Past midnight rollover (opened on a previous calendar day in clinic timezone)
		const shiftDateStr = formatShiftDateInTimeZone(openedAt, zone);
		const isPastMidnight = shiftDateStr < nowDateStr;

		// Condition 2: Max duration exceeded (>= 12 hours)
		const isMaxDurationExceeded = elapsedHours >= maxHours;

		// Condition 3: Schedule ended with buffer check
		let isScheduleEnded = false;
		if (!isPastMidnight && !isMaxDurationExceeded && elapsedHours >= 2) {
			// Query latest active appointment on the shift's calendar day in clinic timezone
			const { dayStart: startOfDay, dayEnd: endOfDay } = resolveScheduleDateBounds(
				shiftDateStr,
				zone,
			);

			const dayAppointments = await tx
				.select({
					id: appointments.id,
					status: appointments.status,
					endsAt: appointments.endsAt,
				})
				.from(appointments)
				.where(
					and(
						eq(appointments.organizationId, orgId),
						gte(appointments.startsAt, startOfDay),
						lte(appointments.startsAt, endOfDay),
						sql`${appointments.status} NOT IN ('cancelled', 'no_show')`,
					),
				)
				.orderBy(desc(appointments.endsAt))
				.limit(20);

			const hasActiveInTreatment = dayAppointments.some(
				(appt) =>
					appt.status === "in_treatment" &&
					appt.endsAt &&
					new Date(appt.endsAt).getTime() > now.getTime(),
			);

			if (dayAppointments.length > 0 && !hasActiveInTreatment) {
				const latestAppointment = dayAppointments[0];
				if (latestAppointment?.endsAt) {
					const latestEndMs = new Date(latestAppointment.endsAt).getTime();
					const graceThresholdMs = latestEndMs + bufferMinutes * 60 * 1000;
					// If current time is past the latest appointment + 30 min buffer
					if (now.getTime() >= graceThresholdMs) {
						isScheduleEnded = true;
					}
				}
			}
		}

		const shouldAutoClose =
			Boolean(options.force) ||
			isPastMidnight ||
			isMaxDurationExceeded ||
			isScheduleEnded;

		if (!shouldAutoClose) {
			continue;
		}

		const reason: AutoClosedShiftSummary["reason"] = options.force
			? "force"
			: isPastMidnight
				? "past_midnight"
				: isScheduleEnded
					? "schedule_ended_with_buffer"
					: "max_duration_exceeded";

		const box = boxMap.get(shift.cashBoxId);
		const closingBalKop = requireSafeKopecksNumber(
			box?.balanceKopecks,
			"cash_boxes.balance_kopecks",
		);
		shiftsToClose.push({ shift, box, reason, closingBalKop });
	}

	if (shiftsToClose.length === 0) {
		return { closedShifts: [], hasExpiredShifts: false };
	}

	// Ensure accounting period is open before closing any expired shift
	await assertAccountingPeriodOpen(tx, orgId, now);

	// Two-pass close: reconcile ALL expired shifts BEFORE flipping any status to "closed"
	const reconciledToClose: Array<{
		shift: typeof cashBoxShifts.$inferSelect;
		reason: AutoClosedShiftSummary["reason"];
		closingBalKop: number;
		reconciliationResult: Awaited<ReturnType<typeof reconcileSingleShift>>;
	}> = [];
	for (const entry of shiftsToClose) {
		const reconciliationResult = await reconcileSingleShift(
			tx,
			orgId,
			entry.shift,
			entry.box,
			{
				countedCashRub:
					entry.box?.type === "main" ? undefined : kopecksToRub(entry.closingBalKop),
			},
			entry.shift.openedByUserId,
			now,
		);
		reconciledToClose.push({
			shift: entry.shift,
			reason: entry.reason,
			closingBalKop: entry.closingBalKop,
			reconciliationResult,
		});
	}

	for (const { shift, reason, closingBalKop, reconciliationResult } of reconciledToClose) {
		const updatedZReportData = {
			...reconciliationResult.zReportData,
			autoClosedBySchedule: true,
			autoCloseReason: reason,
			autoClosedAt: now.toISOString(),
		};

		const grossShiftIncomeKop =
			reconciliationResult.totalsKopecks.incomeCashKop +
			reconciliationResult.totalsKopecks.incomeElectronicKop +
			reconciliationResult.totalsKopecks.incomeSbpKop +
			reconciliationResult.totalsKopecks.advanceOffsetKop +
			reconciliationResult.totalsKopecks.insuranceTotalKop +
			reconciliationResult.totalsKopecks.totalIntroductionsKop;
		const existingIncomeKop = BigInt(shift.incomeTotalKopecks ?? 0n);
		const incomeKop =
			existingIncomeKop > grossShiftIncomeKop ? existingIncomeKop : grossShiftIncomeKop;

		const combinedExpenseKop =
			reconciliationResult.totalsKopecks.returnTotalKop +
			reconciliationResult.totalsKopecks.operationalExpenseKop +
			reconciliationResult.totalsKopecks.totalWithdrawalsKop;
		const existingExpenseKop = BigInt(shift.expenseTotalKopecks ?? 0n);
		const expenseKop =
			existingExpenseKop > combinedExpenseKop ? existingExpenseKop : combinedExpenseKop;

		await tx
			.update(cashBoxShifts)
			.set({
				status: "closed",
				closedAt: now,
				closedByUserId: shift.openedByUserId,
				closingBalanceKopecks: BigInt(closingBalKop),
				incomeTotalKopecks: incomeKop,
				expenseTotalKopecks: expenseKop,
				zReportNumber: reconciliationResult.zReportNumber,
				zReportData: updatedZReportData,
				updatedAt: now,
			})
			.where(
				and(
					eq(cashBoxShifts.id, shift.id),
					eq(cashBoxShifts.organizationId, orgId),
				),
			);

		closedSummaries.push({
			shiftId: shift.id,
			cashBoxId: shift.cashBoxId,
			shiftNumber: shift.shiftNumber,
			openedAt: new Date(shift.openedAt),
			closedAt: now,
			reason,
			zReportNumber: reconciliationResult.zReportNumber,
		});
	}

	if (closedSummaries.length > 0 && !options.force) {
		// Закрываем только реально истекшие приёмы (endsAt <= now), не затрагивая активные приёмы текущего часа
		await tx
			.update(appointments)
			.set({
				status: "completed",
			})
			.where(
				and(
					eq(appointments.organizationId, orgId),
					eq(appointments.status, "in_treatment"),
					lte(appointments.endsAt, now),
				),
			);
	}

	return {
		closedShifts: closedSummaries,
		hasExpiredShifts: closedSummaries.length > 0,
	};
}
