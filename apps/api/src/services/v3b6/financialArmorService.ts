import crypto from "node:crypto";
import {
	rublesToKopecks,
	type AcquiringReconcileBody,
	type AcquiringReconcileTerminalItemInput,
	type CreateAccountingAdjustmentNoteBody,
	type ListAccountingAdjustmentNotesQuery,
	type RecordShiftHandoverDiscrepancyBody,
	type ResolveAcquiringReconciliationItemBody,
	type V3B6AcquiringMatchStatus,
	type V3B6AcquiringProvider,
} from "@dental/shared";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import type { TenantDb } from "../../db/rls.js";
import {
	accountingAdjustmentNotes,
	accountingPeriods,
	acquiringReconciliationItems,
	acquiringShiftReconciliations,
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	cashShiftHandoverDiscrepancies,
	clinicAnomalyAlerts,
	clinics,
	patients,
	payments,
	users,
} from "../../db/schema.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import {
	DEFAULT_CLINIC_TIME_ZONE,
	postgresKnowsTimeZone,
} from "../reports/managerReports/timezone.js";
import { PG_TIMEZONE_SQL_LITERALS } from "../reports/managerReports/pgTimeZoneLiterals.js";

export const SHIFT_DISCREPANCY_ALERT_THRESHOLD_KOPECKS = 10_000; // 100 ₽
const ACQUIRING_WINDOW_MS = 180_000; // +-180 seconds
const ACQUIRING_UNRESOLVED_ALERT_MS = 24 * 60 * 60 * 1000; // 24 hours

function formatYmdInTimeZone(date: Date, timeZone: string): string {
	return new Intl.DateTimeFormat("en-CA", {
		timeZone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).format(date);
}

function addDaysToYmd(ymd: string, deltaDays: number): string {
	const [yStr, mStr, dStr] = ymd.split("-");
	const y = Number.parseInt(yStr ?? "1970", 10);
	const m = Number.parseInt(mStr ?? "1", 10);
	const d = Number.parseInt(dStr ?? "1", 10);
	const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
	const yy = String(dt.getUTCFullYear()).padStart(4, "0");
	const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
	const dd = String(dt.getUTCDate()).padStart(2, "0");
	return `${yy}-${mm}-${dd}`;
}

export async function createAccountingAdjustmentNoteInTx(
	tx: TenantDb,
	organizationId: string,
	approvedByUserId: string | null | undefined,
	body: CreateAccountingAdjustmentNoteBody,
): Promise<
	| { ok: true; note: typeof accountingAdjustmentNotes.$inferSelect; cashOperation: typeof cashOperations.$inferSelect | null }
	| { ok: false; statusCode: number; error: string; message: string }
> {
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

	let insertedCashOp: typeof cashOperations.$inferSelect | null = null;
	if (lockedBox) {
		let shiftIdToUse: string | null = null;
		if (body.shiftId) {
			const [shiftRow] = await tx
				.select({ id: cashBoxShifts.id })
				.from(cashBoxShifts)
				.where(
					and(
						eq(cashBoxShifts.organizationId, organizationId),
						eq(cashBoxShifts.id, body.shiftId),
					),
				)
				.limit(1);
			shiftIdToUse = shiftRow?.id ?? null;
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

export async function recordShiftHandoverDiscrepancyInTx(
	tx: TenantDb,
	organizationId: string,
	shiftId: string,
	outgoingUserId: string | null | undefined,
	body: RecordShiftHandoverDiscrepancyBody,
): Promise<
	| {
			ok: true;
			discrepancy: typeof cashShiftHandoverDiscrepancies.$inferSelect;
			adjustingOperation: typeof cashOperations.$inferSelect;
			alertCreated: boolean;
	  }
	| { ok: false; statusCode: number; error: string; message: string }
> {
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

export interface NormalizedTerminalTransaction {
	readonly index: number;
	readonly externalTransactionId: string | null;
	readonly rrn: string | null;
	readonly sbpOperationId: string | null;
	readonly grossAmountKopecks: number;
	readonly transactedAt: Date;
	readonly rawPayload: Record<string, unknown>;
}

function splitCsvLine(line: string, delimiter: string): string[] {
	const result: string[] = [];
	let current = "";
	let inQuotes = false;
	for (let i = 0; i < line.length; i++) {
		const ch = line[i] ?? "";
		if (ch === '"') {
			if (inQuotes && line[i + 1] === '"') {
				current += '"';
				i++;
			} else {
				inQuotes = !inQuotes;
			}
		} else if (ch === delimiter && !inQuotes) {
			result.push(current.trim());
			current = "";
		} else {
			current += ch;
		}
	}
	result.push(current.trim());
	return result;
}

function parseTimestampStrict(raw: string): Date | null {
	const parsed = new Date(raw);
	if (!Number.isNaN(parsed.getTime())) {
		return parsed;
	}
	return null;
}

export function parseAcquiringReconcileInputOutsideTx(
	body: AcquiringReconcileBody,
): {
	items: NormalizedTerminalTransaction[];
	terminalTotalKopecks: number;
} {
	const normalized: NormalizedTerminalTransaction[] = [];

	const pushTerminalItem = (
		item: AcquiringReconcileTerminalItemInput,
		idx: number,
	) => {
		const ts = parseTimestampStrict(item.transactedAt);
		if (!ts) {
			throw new Error(
				`Некорректная дата/время терминальной транзакции #${idx + 1}: ${item.transactedAt}`,
			);
		}
		normalized.push({
			index: idx,
			externalTransactionId: item.externalTransactionId ?? null,
			rrn: item.rrn ?? null,
			sbpOperationId: item.sbpOperationId ?? null,
			grossAmountKopecks: item.grossAmountKopecks,
			transactedAt: ts,
			rawPayload: item.rawPayload ?? {
				rrn: item.rrn ?? null,
				sbpOperationId: item.sbpOperationId ?? null,
				externalTransactionId: item.externalTransactionId ?? null,
				grossAmountKopecks: item.grossAmountKopecks,
				transactedAt: ts.toISOString(),
			},
		});
	};

	if (Array.isArray(body.terminalItems)) {
		for (let i = 0; i < body.terminalItems.length; i++) {
			const item = body.terminalItems[i];
			if (item) pushTerminalItem(item, normalized.length);
		}
	}

	if (body.rawCsv && body.rawCsv.trim().length > 0) {
		const lines = body.rawCsv
			.split(/\r?\n/)
			.map((l) => l.trim())
			.filter((l) => l.length > 0);
		if (lines.length > 0) {
			const firstLine = lines[0] ?? "";
			const delimiter = firstLine.includes(";") ? ";" : ",";
			const firstCols = splitCsvLine(firstLine, delimiter).map((c) =>
				c.toLowerCase(),
			);
			const hasHeader =
				firstCols.includes("gross_amount_kopecks") ||
				firstCols.includes("amount_kopecks") ||
				firstCols.includes("amount_rub") ||
				firstCols.includes("transacted_at") ||
				firstCols.includes("rrn");

			const startRow = hasHeader ? 1 : 0;
			const colIdx = (names: string[], fallback: number): number => {
				if (!hasHeader) return fallback;
				for (const name of names) {
					const idx = firstCols.indexOf(name);
					if (idx >= 0) return idx;
				}
				return -1;
			};

			const tsIdx = colIdx(["transacted_at", "timestamp", "paid_at"], 0);
			const kopIdx = colIdx(["gross_amount_kopecks", "amount_kopecks"], 1);
			const rubIdx = colIdx(["amount_rub", "gross_amount_rub"], -1);
			const rrnIdx = colIdx(["rrn", "external_rrn"], 2);
			const sbpIdx = colIdx(["sbp_operation_id", "operation_id"], 3);
			const extIdx = colIdx(["external_transaction_id", "transaction_id"], 4);

			for (let r = startRow; r < lines.length; r++) {
				const rowCols = splitCsvLine(lines[r] ?? "", delimiter);
				const tsRaw = tsIdx >= 0 ? (rowCols[tsIdx] ?? "") : "";
				const ts = parseTimestampStrict(tsRaw);
				if (!ts) continue;

				let amountKopecks = 0;
				const kopRaw = kopIdx >= 0 ? (rowCols[kopIdx] ?? "") : "";
				if (/^\d+$/.test(kopRaw)) {
					amountKopecks = Number.parseInt(kopRaw, 10);
				} else if (rubIdx >= 0 && rowCols[rubIdx]) {
					const parsedRub = Number.parseFloat(
						(rowCols[rubIdx] ?? "0").replace(/\s+/g, "").replace(",", "."),
					);
					if (Number.isFinite(parsedRub) && parsedRub > 0) {
						amountKopecks = rublesToKopecks(parsedRub);
					}
				}
				if (!Number.isInteger(amountKopecks) || amountKopecks <= 0) continue;

				const rrnVal =
					rrnIdx >= 0 && rowCols[rrnIdx] ? (rowCols[rrnIdx] ?? null) : null;
				const sbpVal =
					sbpIdx >= 0 && rowCols[sbpIdx] ? (rowCols[sbpIdx] ?? null) : null;
				const extVal =
					extIdx >= 0 && rowCols[extIdx] ? (rowCols[extIdx] ?? null) : null;

				normalized.push({
					index: normalized.length,
					externalTransactionId: extVal,
					rrn: rrnVal,
					sbpOperationId: sbpVal,
					grossAmountKopecks: amountKopecks,
					transactedAt: ts,
					rawPayload: {
						csvLine: r + 1,
						rrn: rrnVal,
						sbpOperationId: sbpVal,
						externalTransactionId: extVal,
						grossAmountKopecks: amountKopecks,
					},
				});
			}
		}
	}

	const computedTotal = normalized.reduce(
		(acc, item) => acc + item.grossAmountKopecks,
		0,
	);
	const terminalTotalKopecks =
		body.terminalTotalKopecks !== undefined
			? body.terminalTotalKopecks
			: computedTotal;

	return {
		items: normalized,
		terminalTotalKopecks,
	};
}

interface CrmAcquiringCandidate {
	readonly id: string;
	readonly amountKopecks: number;
	readonly paidAt: Date;
	readonly method: string;
	readonly rrn: string | null;
	readonly sbpOperationId: string | null;
	readonly externalTransactionId: string | null;
}

function extractPaymentRefs(row: {
	clientMutationId: string | null;
	note: string | null;
	fiscalReceipt: unknown;
}): {
	rrn: string | null;
	sbpOperationId: string | null;
	externalTransactionId: string | null;
} {
	let rrn: string | null = null;
	let sbpOperationId: string | null = null;
	let externalTransactionId: string | null = null;

	if (isPlainRecord(row.fiscalReceipt)) {
		const fr = row.fiscalReceipt;
		if (typeof fr.rrn === "string" && fr.rrn.trim()) rrn = fr.rrn.trim();
		if (!rrn && typeof fr.externalRrn === "string" && fr.externalRrn.trim()) {
			rrn = fr.externalRrn.trim();
		}
		if (
			typeof fr.sbpOperationId === "string" &&
			fr.sbpOperationId.trim()
		) {
			sbpOperationId = fr.sbpOperationId.trim();
		}
		if (
			!sbpOperationId &&
			typeof fr.operationId === "string" &&
			fr.operationId.trim()
		) {
			sbpOperationId = fr.operationId.trim();
		}
		if (
			typeof fr.externalTransactionId === "string" &&
			fr.externalTransactionId.trim()
		) {
			externalTransactionId = fr.externalTransactionId.trim();
		}
	}

	if (row.clientMutationId) {
		const cm = row.clientMutationId.trim();
		if (cm.startsWith("SBPQR-") || cm.startsWith("sbp:")) {
			sbpOperationId = sbpOperationId ?? cm.replace(/^sbp:/, "");
		} else if (cm.startsWith("sberpos:") || cm.startsWith("sberbank:")) {
			externalTransactionId =
				externalTransactionId ?? cm.replace(/^(sberpos|sberbank):/, "");
		}
	}

	if (row.note) {
		const rrnMatch = /RRN\s*[:#]?\s*([A-Za-z0-9_-]{6,64})/i.exec(row.note);
		if (!rrn && rrnMatch?.[1]) {
			rrn = rrnMatch[1].trim();
		}
		const sbpMatch = /SBP(?:QR|_ID)?\s*[:#]?\s*([A-Za-z0-9_-]{6,128})/i.exec(
			row.note,
		);
		if (!sbpOperationId && sbpMatch?.[1]) {
			sbpOperationId = sbpMatch[1].trim();
		}
	}

	return { rrn, sbpOperationId, externalTransactionId };
}

export async function persistAcquiringReconciliationInTx(
	tx: TenantDb,
	organizationId: string,
	shiftId: string,
	provider: V3B6AcquiringProvider,
	reconciliationDateInput: string | undefined,
	parsedItems: readonly NormalizedTerminalTransaction[],
	terminalTotalKopecks: number,
): Promise<
	| {
			ok: true;
			reconciliation: typeof acquiringShiftReconciliations.$inferSelect;
			items: Array<typeof acquiringReconciliationItems.$inferSelect>;
			alertCreated: boolean;
	  }
	| { ok: false; statusCode: number; error: string; message: string }
> {
	const [shift] = await tx
		.select()
		.from(cashBoxShifts)
		.where(
			and(
				eq(cashBoxShifts.organizationId, organizationId),
				eq(cashBoxShifts.id, shiftId),
			),
		)
		.limit(1);

	if (!shift) {
		return {
			ok: false,
			statusCode: 404,
			error: "ShiftNotFound",
			message: "Кассовая смена для эквайринговой сверки не найдена.",
		};
	}

	const [firstClinic] = await tx
		.select({ timezone: clinics.timezone })
		.from(clinics)
		.where(eq(clinics.organizationId, organizationId))
		.limit(1);
	const validTz = await postgresKnowsTimeZone(firstClinic?.timezone, tx);
	const timezone = validTz ?? DEFAULT_CLINIC_TIME_ZONE;
	const tzLiteral =
		PG_TIMEZONE_SQL_LITERALS.get(timezone) ??
		sql.raw(`'${DEFAULT_CLINIC_TIME_ZONE}'`);

	const reconciliationDate =
		reconciliationDateInput ?? formatYmdInTimeZone(shift.openedAt, timezone);

	const methodFilter =
		provider === "sbp"
			? inArray(payments.method, ["online"])
			: inArray(payments.method, ["card", "online"]);

	const crmRows = await tx
		.select({
			id: payments.id,
			amountKopecks: payments.amountKopecks,
			paidAt: payments.paidAt,
			method: payments.method,
			clientMutationId: payments.clientMutationId,
			note: payments.note,
			fiscalReceipt: payments.fiscalReceipt,
		})
		.from(payments)
		.innerJoin(patients, eq(patients.id, payments.patientId))
		.where(
			and(
				eq(payments.organizationId, organizationId),
				eq(patients.isTrainingSandbox, false),
				eq(payments.status, "paid"),
				methodFilter,
				sql`((${payments.paidAt} AT TIME ZONE ${tzLiteral})::date = ${reconciliationDate}::date OR (${payments.paidAt} >= ${new Date(shift.openedAt.getTime() - ACQUIRING_WINDOW_MS)} AND ${payments.paidAt} <= ${new Date((shift.closedAt ?? new Date()).getTime() + ACQUIRING_WINDOW_MS)}))`,
			),
		)
		.orderBy(asc(payments.paidAt));

	const crmCandidates: CrmAcquiringCandidate[] = crmRows
		.filter((r) => Number(r.amountKopecks) > 0)
		.map((r) => {
			const refs = extractPaymentRefs(r);
			return {
				id: r.id,
				amountKopecks: Number(r.amountKopecks),
				paidAt: r.paidAt,
				method: r.method,
				rrn: refs.rrn,
				sbpOperationId: refs.sbpOperationId,
				externalTransactionId: refs.externalTransactionId,
			};
		});

	const crmCardTotalKopecks = crmCandidates.reduce(
		(acc, p) => acc + p.amountKopecks,
		0,
	);

	const matchedCrmIds = new Set<string>();
	const matchedTermIndices = new Set<number>();

	interface BuiltItem {
		matchStatus: V3B6AcquiringMatchStatus;
		paymentId: string | null;
		externalRrn: string | null;
		externalTransactionId: string | null;
		sbpOperationId: string | null;
		crmAmountKopecks: number | null;
		terminalAmountKopecks: number | null;
		transactedAt: Date | null;
	}

	const builtItems: BuiltItem[] = [];

	// Level 1: Exact identifier match (RRN / sbpOperationId / externalTransactionId)
	for (const term of parsedItems) {
		const match = crmCandidates.find((crm) => {
			if (matchedCrmIds.has(crm.id)) return false;
			if (term.rrn && crm.rrn && term.rrn === crm.rrn) return true;
			if (
				term.sbpOperationId &&
				crm.sbpOperationId &&
				term.sbpOperationId === crm.sbpOperationId
			) {
				return true;
			}
			if (
				term.externalTransactionId &&
				crm.externalTransactionId &&
				term.externalTransactionId === crm.externalTransactionId
			) {
				return true;
			}
			return false;
		});

		if (match) {
			matchedCrmIds.add(match.id);
			matchedTermIndices.add(term.index);
			const isSameAmount = term.grossAmountKopecks === match.amountKopecks;
			builtItems.push({
				matchStatus: isSameAmount ? "matched" : "amount_mismatch",
				paymentId: match.id,
				externalRrn: term.rrn ?? match.rrn,
				externalTransactionId:
					term.externalTransactionId ?? match.externalTransactionId,
				sbpOperationId: term.sbpOperationId ?? match.sbpOperationId,
				crmAmountKopecks: match.amountKopecks,
				terminalAmountKopecks: term.grossAmountKopecks,
				transactedAt: term.transactedAt,
			});
		}
	}

	// Level 2: Exact gross_amount_kopecks AND |transacted_at - paid_at| <= 180s
	for (const term of parsedItems) {
		if (matchedTermIndices.has(term.index)) continue;
		let bestCandidate: CrmAcquiringCandidate | null = null;
		let bestDiffMs = ACQUIRING_WINDOW_MS + 1;

		for (const crm of crmCandidates) {
			if (matchedCrmIds.has(crm.id)) continue;
			if (crm.amountKopecks !== term.grossAmountKopecks) continue;
			const diffMs = Math.abs(
				term.transactedAt.getTime() - crm.paidAt.getTime(),
			);
			if (diffMs <= ACQUIRING_WINDOW_MS && diffMs < bestDiffMs) {
				bestDiffMs = diffMs;
				bestCandidate = crm;
			}
		}

		if (bestCandidate) {
			matchedCrmIds.add(bestCandidate.id);
			matchedTermIndices.add(term.index);
			builtItems.push({
				matchStatus: "matched",
				paymentId: bestCandidate.id,
				externalRrn: term.rrn ?? bestCandidate.rrn,
				externalTransactionId:
					term.externalTransactionId ?? bestCandidate.externalTransactionId,
				sbpOperationId: term.sbpOperationId ?? bestCandidate.sbpOperationId,
				crmAmountKopecks: bestCandidate.amountKopecks,
				terminalAmountKopecks: term.grossAmountKopecks,
				transactedAt: term.transactedAt,
			});
		}
	}

	// Level 3: Remaining unmatched terminal-only & CRM-only items
	for (const term of parsedItems) {
		if (matchedTermIndices.has(term.index)) continue;
		builtItems.push({
			matchStatus: "terminal_only_unrecorded_in_crm",
			paymentId: null,
			externalRrn: term.rrn,
			externalTransactionId: term.externalTransactionId,
			sbpOperationId: term.sbpOperationId,
			crmAmountKopecks: null,
			terminalAmountKopecks: term.grossAmountKopecks,
			transactedAt: term.transactedAt,
		});
	}

	for (const crm of crmCandidates) {
		if (matchedCrmIds.has(crm.id)) continue;
		builtItems.push({
			matchStatus: "crm_only_missing_on_terminal",
			paymentId: crm.id,
			externalRrn: crm.rrn,
			externalTransactionId: crm.externalTransactionId,
			sbpOperationId: crm.sbpOperationId,
			crmAmountKopecks: crm.amountKopecks,
			terminalAmountKopecks: null,
			transactedAt: crm.paidAt,
		});
	}

	const matchedCount = builtItems.filter(
		(i) => i.matchStatus === "matched",
	).length;
	const unmatchedTerminalCount = builtItems.filter(
		(i) => i.matchStatus === "terminal_only_unrecorded_in_crm",
	).length;
	const unmatchedCrmCount = builtItems.filter(
		(i) => i.matchStatus === "crm_only_missing_on_terminal",
	).length;
	const mismatchCount = builtItems.filter(
		(i) => i.matchStatus === "amount_mismatch",
	).length;

	const deltaKopecks = terminalTotalKopecks - crmCardTotalKopecks;
	const hasDiscrepancy =
		unmatchedTerminalCount > 0 ||
		unmatchedCrmCount > 0 ||
		mismatchCount > 0 ||
		deltaKopecks !== 0;

	const [reconciliation] = await tx
		.insert(acquiringShiftReconciliations)
		.values({
			organizationId,
			cashShiftId: shift.id,
			provider,
			reconciliationDate,
			crmCardTotalKopecks: BigInt(crmCardTotalKopecks),
			terminalTotalKopecks: BigInt(terminalTotalKopecks),
			deltaKopecks: BigInt(deltaKopecks),
			matchedCount,
			unmatchedTerminalCount,
			unmatchedCrmCount,
			status: hasDiscrepancy ? "discrepancy_detected" : "matched",
			rawZreportPayload: {
				provider,
				reconciliationDate,
				terminalTotalKopecks,
				itemsCount: parsedItems.length,
			},
		})
		.returning();

	if (!reconciliation) {
		throw new Error("Не удалось сохранить акт эквайринговой сверки");
	}

	const insertedItems =
		builtItems.length > 0
			? await tx
					.insert(acquiringReconciliationItems)
					.values(
						builtItems.map((item) => ({
							organizationId,
							reconciliationId: reconciliation.id,
							matchStatus: item.matchStatus,
							paymentId: item.paymentId,
							externalRrn: item.externalRrn,
							externalTransactionId: item.externalTransactionId,
							sbpOperationId: item.sbpOperationId,
							crmAmountKopecks: item.crmAmountKopecks !== null ? BigInt(item.crmAmountKopecks) : null,
							terminalAmountKopecks: item.terminalAmountKopecks !== null ? BigInt(item.terminalAmountKopecks) : null,
							transactedAt: item.transactedAt,
						})),
					)
					.returning()
			: [];

	let alertCreated = false;
	const todayYmd = formatYmdInTimeZone(new Date(), timezone);
	const yesterdayYmd = addDaysToYmd(todayYmd, -1);
	const oldestTransacted = parsedItems.reduce<Date | null>((minDt, it) => {
		if (!minDt || it.transactedAt.getTime() < minDt.getTime()) {
			return it.transactedAt;
		}
		return minDt;
	}, null);
	const isOlderThan24h =
		reconciliationDate < yesterdayYmd ||
		(oldestTransacted !== null &&
			Date.now() - oldestTransacted.getTime() >= ACQUIRING_UNRESOLVED_ALERT_MS);

	if (hasDiscrepancy && isOlderThan24h) {
		await tx
			.insert(clinicAnomalyAlerts)
			.values({
				organizationId,
				ruleCode: "acquiring_zreport_mismatch",
				severity: "high",
				entityType: "acquiring_shift_reconciliation",
				entityId: reconciliation.id,
				estimatedExposureKopecks: BigInt(Math.abs(deltaKopecks)),
				evidence: {
					reconciliationId: reconciliation.id,
					shiftId: shift.id,
					provider,
					reconciliationDate,
					crmCardTotalKopecks,
					terminalTotalKopecks,
					deltaKopecks,
					unmatchedTerminalCount,
					unmatchedCrmCount,
					mismatchCount,
				},
				status: "open",
				dedupeKey: `acquiring_zreport_mismatch:${reconciliation.id}`,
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
		reconciliation,
		items: insertedItems,
		alertCreated,
	};
}

export async function resolveAcquiringReconciliationItemInTx(
	tx: TenantDb,
	organizationId: string,
	reconciliationId: string,
	itemId: string,
	actorUserId: string | null | undefined,
	body: ResolveAcquiringReconciliationItemBody,
): Promise<
	| { ok: true; item: typeof acquiringReconciliationItems.$inferSelect; reconciliationStatus: string }
	| { ok: false; statusCode: number; error: string; message: string }
> {
	const [item] = await tx
		.select()
		.from(acquiringReconciliationItems)
		.where(
			and(
				eq(acquiringReconciliationItems.organizationId, organizationId),
				eq(acquiringReconciliationItems.reconciliationId, reconciliationId),
				eq(acquiringReconciliationItems.id, itemId),
			),
		)
		.orderBy(asc(acquiringReconciliationItems.id))
		.for("update")
		.limit(1);

	if (!item) {
		return {
			ok: false,
			statusCode: 404,
			error: "AcquiringItemNotFound",
			message: "Позиция эквайринговой сверки не найдена.",
		};
	}

	let validActorId: string | null = null;
	if (actorUserId) {
		const [u] = await tx
			.select({ id: users.id })
			.from(users)
			.where(
				and(eq(users.id, actorUserId), eq(users.organizationId, organizationId)),
			)
			.limit(1);
		validActorId = u?.id ?? null;
	}

	const [updatedItem] = await tx
		.update(acquiringReconciliationItems)
		.set({
			resolutionNote: `[${body.resolvedStatus}] ${body.resolutionNote}`,
			resolvedAt: new Date(),
			resolvedByUserId: validActorId,
		})
		.where(
			and(
				eq(acquiringReconciliationItems.organizationId, organizationId),
				eq(acquiringReconciliationItems.id, itemId),
			),
		)
		.returning();

	if (!updatedItem) {
		throw new Error("Не удалось обновить позицию эквайринговой сверки");
	}

	const remainingUnresolved = await tx
		.select({ id: acquiringReconciliationItems.id })
		.from(acquiringReconciliationItems)
		.where(
			and(
				eq(acquiringReconciliationItems.organizationId, organizationId),
				eq(acquiringReconciliationItems.reconciliationId, reconciliationId),
				sql`${acquiringReconciliationItems.matchStatus} <> 'matched'`,
				sql`${acquiringReconciliationItems.resolvedAt} IS NULL`,
			),
		);

	const nextReconStatus =
		remainingUnresolved.length === 0 ? "resolved" : "discrepancy_detected";

	await tx
		.update(acquiringShiftReconciliations)
		.set({
			status: nextReconStatus,
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(acquiringShiftReconciliations.organizationId, organizationId),
				eq(acquiringShiftReconciliations.id, reconciliationId),
			),
		);

	return {
		ok: true,
		item: updatedItem,
		reconciliationStatus: nextReconStatus,
	};
}
