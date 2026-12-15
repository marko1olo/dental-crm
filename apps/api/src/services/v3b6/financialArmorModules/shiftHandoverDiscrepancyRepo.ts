import type { RecordShiftHandoverDiscrepancyBody } from "@dental/shared";
import { and, asc, eq } from "drizzle-orm";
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

	const expectedCashKopecks =
		body.expectedCashKopecks ??
		Number(
			shift.closingBalanceKopecks ??
				Number(shift.startBalanceKopecks ?? 0) +
					Number(shift.incomeTotalKopecks ?? 0) -
					Number(shift.expenseTotalKopecks ?? 0),
		);
	const deltaKopecks = body.countedCashKopecks - expectedCashKopecks;

	if (deltaKopecks === 0) {
		return {
			ok: false,
			statusCode: 400,
			error: "ZeroHandoverDiscrepancy",
			message:
				"Фактический остаток наличных совпадает с расчётным; расхождение отсутствует.",
		};
	}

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
		validIncomingUserId = u?.id ?? null;
	}

	const boxBalanceBefore = BigInt(lockedBox.balanceKopecks ?? 0n);
	const deltaKopBig = BigInt(deltaKopecks);
	const boxBalanceAfter = boxBalanceBefore + deltaKopBig;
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
			expectedCashKopecks: BigInt(expectedCashKopecks),
			countedCashKopecks: BigInt(body.countedCashKopecks),
			deltaKopecks: BigInt(deltaKopecks),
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
	if (Math.abs(deltaKopecks) >= SHIFT_DISCREPANCY_ALERT_THRESHOLD_KOPECKS) {
		const severity = Math.abs(deltaKopecks) >= 500_000 ? "critical" : "high";
		await tx
			.insert(clinicAnomalyAlerts)
			.values({
				organizationId,
				ruleCode: "shift_cash_discrepancy",
				severity,
				entityType: "cash_box_shift",
				entityId: shift.id,
				actorUserId: validOutgoingUserId,
				estimatedExposureKopecks: BigInt(Math.abs(deltaKopecks)),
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

	return {
		ok: true,
		discrepancy,
		adjustingOperation,
		alertCreated,
	};
}
