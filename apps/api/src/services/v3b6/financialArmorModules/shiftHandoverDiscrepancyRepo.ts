import type { RecordShiftHandoverDiscrepancyBody } from "@dental/shared";
import { and, asc, eq } from "drizzle-orm";
import { recordAuditEventInDb } from "../../../db/auditQuery.js";
import type { TenantDb } from "../../../db/rls.js";
import {
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	cashShiftHandoverDiscrepancies,
	clinicAnomalyAlerts,
	users,
} from "../../../db/schema.js";
import {
	AccountingPeriodClosedError,
	assertAccountingPeriodOpen,
} from "../../finance/accountingPeriodsService.js";
import {
	clinicTimeZone,
	DEFAULT_CLINIC_TIME_ZONE,
} from "../../reports/managerReports/timezone.js";
import {
	type RecordShiftHandoverDiscrepancyResult,
	SHIFT_DISCREPANCY_ALERT_THRESHOLD_KOPECKS,
} from "./financialArmorTypes.js";

export async function recordShiftHandoverDiscrepancyInTx(
	tx: TenantDb,
	organizationId: string,
	shiftId: string,
	outgoingUserId: string | null | undefined,
	body: RecordShiftHandoverDiscrepancyBody,
): Promise<RecordShiftHandoverDiscrepancyResult> {
	const [shift] = await tx
		.select()
		.from(cashBoxShifts)
		.where(
			and(
				eq(cashBoxShifts.organizationId, organizationId),
				eq(cashBoxShifts.id, shiftId),
			),
		)
		.orderBy(asc(cashBoxShifts.id))
		.for("update")
		.limit(1);

	if (!shift) {
		return {
			ok: false,
			statusCode: 404,
			error: "ShiftNotFound",
			message: "Кассовая смена не найдена.",
		};
	}

	const timeZone =
		(await clinicTimeZone(organizationId, tx)) ?? DEFAULT_CLINIC_TIME_ZONE;
	try {
		await assertAccountingPeriodOpen(
			tx,
			organizationId,
			shift.closedAt ?? shift.openedAt,
			timeZone,
		);
	} catch (err: unknown) {
		if (err instanceof AccountingPeriodClosedError) {
			return {
				ok: false,
				statusCode: err.statusCode,
				error: err.code,
				message: err.message,
			};
		}
		throw err;
	}

	const [existingDiscrepancy] = await tx
		.select({ id: cashShiftHandoverDiscrepancies.id })
		.from(cashShiftHandoverDiscrepancies)
		.where(
			and(
				eq(cashShiftHandoverDiscrepancies.organizationId, organizationId),
				eq(cashShiftHandoverDiscrepancies.cashShiftId, shiftId),
			),
		)
		.limit(1);

	if (existingDiscrepancy) {
		return {
			ok: false,
			statusCode: 409,
			error: "ShiftDiscrepancyAlreadyRecorded",
			message: "Расхождение при передаче этой смены уже зафиксировано.",
		};
	}

	const targetBoxId = body.cashBoxId ?? shift.cashBoxId;
	const [lockedBox] = await tx
		.select()
		.from(cashBoxes)
		.where(
			and(
				eq(cashBoxes.organizationId, organizationId),
				eq(cashBoxes.id, targetBoxId),
			),
		)
		.orderBy(asc(cashBoxes.id))
		.for("update")
		.limit(1);

	if (!lockedBox) {
		return {
			ok: false,
			statusCode: 404,
			error: "CashBoxNotFound",
			message: "Целевой кассовый счёт не найден.",
		};
	}

	const expectedCashKopBig =
		body.expectedCashKopecks !== undefined
			? BigInt(body.expectedCashKopecks)
			: shift.closingBalanceKopecks !== null
				? BigInt(shift.closingBalanceKopecks)
				: BigInt(shift.startBalanceKopecks ?? 0n) +
					BigInt(shift.incomeTotalKopecks ?? 0n) -
					BigInt(shift.expenseTotalKopecks ?? 0n);
	const countedCashKopBig = BigInt(body.countedCashKopecks);
	const deltaKopBig = countedCashKopBig - expectedCashKopBig;

	if (deltaKopBig === 0n) {
		return {
			ok: false,
			statusCode: 400,
			error: "ZeroHandoverDiscrepancy",
			message:
				"Фактический остаток наличных совпадает с расчётным; расхождение отсутствует.",
		};
	}

	const expectedCashKopecks = Number(expectedCashKopBig);
	const deltaKopecks = Number(deltaKopBig);

	let validOutgoingUserId: string | null = null;
	if (outgoingUserId) {
		const [u] = await tx
			.select({ id: users.id })
			.from(users)
			.where(
				and(eq(users.id, outgoingUserId), eq(users.organizationId, organizationId)),
			)
			.limit(1);
		validOutgoingUserId = u?.id ?? null;
	}

	let validIncomingUserId: string | null = null;
	if (body.incomingCashierUserId) {
		const [u] = await tx
			.select({ id: users.id })
			.from(users)
			.where(
				and(
					eq(users.id, body.incomingCashierUserId),
					eq(users.organizationId, organizationId),
				),
			)
			.limit(1);
		if (!u) {
			return {
				ok: false,
				statusCode: 404,
				error: "IncomingCashierNotFound",
				message: "Принимающий кассир не найден в текущей организации.",
			};
		}
		validIncomingUserId = u.id;
	}

	const boxBalanceBefore = BigInt(lockedBox.balanceKopecks ?? 0n);
	const boxBalanceAfter = boxBalanceBefore + deltaKopBig;
	if (boxBalanceAfter < 0n) {
		return {
			ok: false,
			statusCode: 409,
			error: "InsufficientCashBoxBalance",
			message: "Остаток на кассовом счёте недостаточен для отражения недостачи смены.",
		};
	}
	const absDeltaBig = deltaKopBig < 0n ? -deltaKopBig : deltaKopBig;

	const [adjustingOperation] = await tx
		.insert(cashOperations)
		.values({
			organizationId,
			cashBoxId: lockedBox.id,
			shiftId: shift.id,
			operationType: deltaKopBig > 0n ? "introduction" : "withdrawal",
			amountKopecks: absDeltaBig,
			balanceBeforeKopecks: boxBalanceBefore,
			balanceAfterKopecks: boxBalanceAfter,
			reasonText: `Выравнивание при передаче смены #${shift.shiftNumber} (${deltaKopecks > 0 ? "излишек" : "недостача"}): ${body.comment ?? body.resolutionMode}`,
			operatorId: validOutgoingUserId,
			metadata: {
				handoverDiscrepancy: true,
				expectedCashKopecks,
				countedCashKopecks: body.countedCashKopecks,
				deltaKopecks,
				resolutionMode: body.resolutionMode,
			},
		})
		.returning();

	if (!adjustingOperation) {
		throw new Error("Не удалось создать выравнивающую кассовую проводку");
	}

	await tx
		.update(cashBoxes)
		.set({
			balanceKopecks: boxBalanceAfter,
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(cashBoxes.organizationId, organizationId),
				eq(cashBoxes.id, lockedBox.id),
			),
		);

	const [discrepancy] = await tx
		.insert(cashShiftHandoverDiscrepancies)
		.values({
			organizationId,
			cashShiftId: shift.id,
			cashBoxId: lockedBox.id,
			expectedCashKopecks: expectedCashKopBig,
			countedCashKopecks: countedCashKopBig,
			deltaKopecks: deltaKopBig,
			adjustingCashOperationId: adjustingOperation.id,
			resolutionMode: body.resolutionMode,
			outgoingCashierUserId: validOutgoingUserId,
			incomingCashierUserId: validIncomingUserId,
			comment: body.comment ?? null,
		})
		.returning();

	if (!discrepancy) {
		throw new Error("Не удалось зафиксировать расхождение передачи смены");
	}

	let alertCreated = false;
	if (absDeltaBig >= BigInt(SHIFT_DISCREPANCY_ALERT_THRESHOLD_KOPECKS)) {
		const severity = absDeltaBig >= 500_000n ? "critical" : "high";
		await tx
			.insert(clinicAnomalyAlerts)
			.values({
				organizationId,
				ruleCode: "shift_cash_discrepancy",
				severity,
				entityType: "cash_box_shift",
				entityId: shift.id,
				actorUserId: validOutgoingUserId,
				estimatedExposureKopecks: absDeltaBig,
				evidence: {
					shiftId: shift.id,
					shiftNumber: shift.shiftNumber,
					expectedCashKopecks,
					countedCashKopecks: body.countedCashKopecks,
					deltaKopecks,
					resolutionMode: body.resolutionMode,
					adjustingCashOperationId: adjustingOperation.id,
				},
				status: "open",
				dedupeKey: `shift_cash_discrepancy:${shift.id}`,
			})
			.onConflictDoNothing({
				target: [
					clinicAnomalyAlerts.organizationId,
					clinicAnomalyAlerts.dedupeKey,
				],
			});
		alertCreated = true;
	}

	await recordAuditEventInDb(
		organizationId,
		{
			entityType: "cash_shift_handover_discrepancy",
			entityId: discrepancy.id,
			action: "handover_discrepancy_recorded",
			actorUserId: validOutgoingUserId ?? undefined,
			reason: `shift=${shift.shiftNumber};delta=${deltaKopBig.toString()};mode=${body.resolutionMode}`,
		},
		tx,
	);

	return {
		ok: true,
		discrepancy,
		adjustingOperation,
		alertCreated,
	};
}
