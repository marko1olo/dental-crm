import crypto from "node:crypto";
import type {
	CreateAccountingAdjustmentNoteBody,
	ListAccountingAdjustmentNotesQuery,
} from "@dental/shared";
import { and, asc, desc, eq } from "drizzle-orm";
import { recordAuditEventInDb } from "../../../db/auditQuery.js";
import type { TenantDb } from "../../../db/rls.js";
import {
	accountingAdjustmentNotes,
	accountingPeriods,
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	users,
} from "../../../db/schema.js";
import type { CreateAccountingAdjustmentNoteResult } from "./financialArmorTypes.js";

export async function createAccountingAdjustmentNoteInTx(
	tx: TenantDb,
	organizationId: string,
	approvedByUserId: string | null | undefined,
	body: CreateAccountingAdjustmentNoteBody,
): Promise<CreateAccountingAdjustmentNoteResult> {
	if (!approvedByUserId) {
		return {
			ok: false,
			statusCode: 403,
			error: "StaffUserRequired",
			message:
				"Создание корректировочной записки требует персонифицированной сессии владельца или директора.",
		};
	}

	const [approver] = await tx
		.select({ id: users.id })
		.from(users)
		.where(
			and(eq(users.id, approvedByUserId), eq(users.organizationId, organizationId)),
		)
		.limit(1);

	if (!approver) {
		return {
			ok: false,
			statusCode: 403,
			error: "ApproverNotFound",
			message: "Подтверждающий сотрудник не найден в текущей организации.",
		};
	}

	if (body.postingOpenPeriodYm <= body.targetClosedPeriodYm) {
		return {
			ok: false,
			statusCode: 400,
			error: "InvalidAdjustmentPeriodOrder",
			message:
				"Открытый период проводки должен быть строго позже целевого закрытого периода.",
		};
	}

	const [targetPeriod] = await tx
		.select({
			id: accountingPeriods.id,
			status: accountingPeriods.status,
		})
		.from(accountingPeriods)
		.where(
			and(
				eq(accountingPeriods.organizationId, organizationId),
				eq(accountingPeriods.periodMonth, body.targetClosedPeriodYm),
			),
		)
		.limit(1);

	if (
		!targetPeriod ||
		(targetPeriod.status !== "closed" && targetPeriod.status !== "hard_closed")
	) {
		return {
			ok: false,
			statusCode: 409,
			error: "TargetPeriodNotClosed",
			message: `Корректировочная записка (adjustment note) оформляется только на жёстко закрытый период; период ${body.targetClosedPeriodYm} не закрыт.`,
		};
	}

	const [postingPeriod] = await tx
		.select({
			id: accountingPeriods.id,
			status: accountingPeriods.status,
		})
		.from(accountingPeriods)
		.where(
			and(
				eq(accountingPeriods.organizationId, organizationId),
				eq(accountingPeriods.periodMonth, body.postingOpenPeriodYm),
			),
		)
		.limit(1);

	if (postingPeriod && postingPeriod.status !== "open") {
		return {
			ok: false,
			statusCode: 409,
			error: "PostingPeriodClosed",
			message: `Период проводки ${body.postingOpenPeriodYm} уже закрыт. Выберите открытый период.`,
		};
	}

	// Lock target cash box and optionally open shift to record append-only cash_operation
	const boxCondition = body.cashBoxId
		? and(
				eq(cashBoxes.organizationId, organizationId),
				eq(cashBoxes.id, body.cashBoxId),
			)
		: eq(cashBoxes.organizationId, organizationId);

	const [lockedBox] = await tx
		.select()
		.from(cashBoxes)
		.where(boxCondition)
		.orderBy(desc(cashBoxes.isMain), asc(cashBoxes.id))
		.for("update")
		.limit(1);

	if (body.cashBoxId && !lockedBox) {
		return {
			ok: false,
			statusCode: 404,
			error: "CashBoxNotFound",
			message: "Указанный кассовый счёт не найден в текущей организации.",
		};
	}

	let insertedCashOp: typeof cashOperations.$inferSelect | null = null;
	if (lockedBox) {
		let shiftIdToUse: string | null = null;
		if (body.shiftId) {
			const [shiftRow] = await tx
				.select({ id: cashBoxShifts.id, cashBoxId: cashBoxShifts.cashBoxId })
				.from(cashBoxShifts)
				.where(
					and(
						eq(cashBoxShifts.organizationId, organizationId),
						eq(cashBoxShifts.id, body.shiftId),
					),
				)
				.limit(1);
			if (!shiftRow) {
				return {
					ok: false,
					statusCode: 404,
					error: "ShiftNotFound",
					message: "Указанная кассовая смена не найдена в текущей организации.",
				};
			}
			if (shiftRow.cashBoxId !== lockedBox.id) {
				return {
					ok: false,
					statusCode: 400,
					error: "ShiftCashBoxMismatch",
					message: "Указанная кассовая смена принадлежит другому кассовому счёту.",
				};
			}
			shiftIdToUse = shiftRow.id;
		} else {
			const [openShift] = await tx
				.select({ id: cashBoxShifts.id })
				.from(cashBoxShifts)
				.where(
					and(
						eq(cashBoxShifts.organizationId, organizationId),
						eq(cashBoxShifts.cashBoxId, lockedBox.id),
						eq(cashBoxShifts.status, "open"),
					),
				)
				.orderBy(asc(cashBoxShifts.id))
				.limit(1);
			shiftIdToUse = openShift?.id ?? null;
		}

		const beforeKop = BigInt(lockedBox.balanceKopecks ?? 0n);
		const deltaKopBig = BigInt(body.signedDeltaKopecks);
		const afterKop = beforeKop + deltaKopBig;
		if (afterKop < 0n) {
			return {
				ok: false,
				statusCode: 409,
				error: "InsufficientCashBoxBalance",
				message: "Недостаточно средств на выбранном кассовом счёте для проведения корректировки.",
			};
		}
		const absAmountKop = deltaKopBig < 0n ? -deltaKopBig : deltaKopBig;

		const [op] = await tx
			.insert(cashOperations)
			.values({
				organizationId,
				cashBoxId: lockedBox.id,
				shiftId: shiftIdToUse,
				operationType: deltaKopBig > 0n ? "income" : "expense",
				amountKopecks: absAmountKop,
				balanceBeforeKopecks: beforeKop,
				balanceAfterKopecks: afterKop,
				reasonText: `Корректировочная записка (${body.noteKind}) за период ${body.targetClosedPeriodYm} в ${body.postingOpenPeriodYm}: ${body.reason}`,
				operatorId: approvedByUserId,
				metadata: {
					adjustmentNoteKind: body.noteKind,
					targetClosedPeriodYm: body.targetClosedPeriodYm,
					postingOpenPeriodYm: body.postingOpenPeriodYm,
					referenceEntityType: body.referenceEntityType,
					referenceEntityId: body.referenceEntityId,
				},
			})
			.returning();

		if (!op) {
			throw new Error("Не удалось создать кассовую операцию корректировки");
		}
		insertedCashOp = op;

		await tx
			.update(cashBoxes)
			.set({
				balanceKopecks: afterKop,
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(cashBoxes.organizationId, organizationId),
					eq(cashBoxes.id, lockedBox.id),
				),
			);
	}

	const noteNumber = `ADJ-${body.postingOpenPeriodYm.replace("-", "")}-${crypto
		.randomUUID()
		.slice(0, 8)
		.toUpperCase()}`;

	const [createdNote] = await tx
		.insert(accountingAdjustmentNotes)
		.values({
			organizationId,
			noteNumber,
			noteKind: body.noteKind,
			targetClosedPeriodYm: body.targetClosedPeriodYm,
			postingOpenPeriodYm: body.postingOpenPeriodYm,
			referenceEntityType: body.referenceEntityType,
			referenceEntityId: body.referenceEntityId,
			signedDeltaKopecks: BigInt(body.signedDeltaKopecks),
			reason: body.reason,
			resultingCashOperationId: insertedCashOp?.id ?? null,
			approvedByUserId,
		})
		.returning();

	if (!createdNote) {
		throw new Error("Не удалось сохранить корректировочную записку");
	}

	await recordAuditEventInDb(
		organizationId,
		{
			entityType: "accounting_adjustment_note",
			entityId: createdNote.id,
			action: "adjustment_note_posted",
			actorUserId: approvedByUserId,
			reason: `${body.noteKind} ${noteNumber} (${body.targetClosedPeriodYm} -> ${body.postingOpenPeriodYm}, delta=${body.signedDeltaKopecks}): ${body.reason}`,
		},
		tx,
	);

	return {
		ok: true,
		note: createdNote,
		cashOperation: insertedCashOp,
	};
}

export async function listAccountingAdjustmentNotesInTx(
	tx: TenantDb,
	organizationId: string,
	query: ListAccountingAdjustmentNotesQuery,
) {
	const conditions = [eq(accountingAdjustmentNotes.organizationId, organizationId)];
	if (query.targetClosedPeriodYm) {
		conditions.push(
			eq(
				accountingAdjustmentNotes.targetClosedPeriodYm,
				query.targetClosedPeriodYm,
			),
		);
	}
	if (query.postingOpenPeriodYm) {
		conditions.push(
			eq(
				accountingAdjustmentNotes.postingOpenPeriodYm,
				query.postingOpenPeriodYm,
			),
		);
	}
	if (query.noteKind) {
		conditions.push(eq(accountingAdjustmentNotes.noteKind, query.noteKind));
	}

	return tx
		.select()
		.from(accountingAdjustmentNotes)
		.where(and(...conditions))
		.orderBy(desc(accountingAdjustmentNotes.createdAt))
		.limit(query.limit);
}
