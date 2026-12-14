/**
 * interbranchClearingService.ts — Wave W18 (DDL 0344)
 *
 * Implements paired 3-branch A -> B -> C clearing ledger entries and monthly
 * mutual settlement acts (`акты взаимозачёта`) using pure BigInt kopecks,
 * native DATE in `clinic.timezone`, `ORDER BY id ASC FOR UPDATE`, and ZERO
 * distortion to cashbox Z-reports (`affectsCashboxZReport: false`).
 */

import { randomUUID } from "node:crypto";
import {
	resolveValidIanaTimeZone,
	todayDateKeyInTimeZone,
	type W18CreateClearingChainRequest,
	type W18SettleClearingBatchRequest,
} from "@dental/shared";
import { and, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import type { TenantDb } from "../../db/client.js";
import {
	cashBoxShifts,
	cashOperations,
	clinics,
	interbranchClearingBatches,
	interbranchClearingEntries,
} from "../../db/schema.js";
import { toBigIntKopecks } from "../../lib/moneyBigint.js";

export class ClearingDomainError extends Error {
	readonly statusCode: number;
	readonly code: string;

	constructor(statusCode: number, code: string, message: string) {
		super(message);
		this.name = "ClearingDomainError";
		this.statusCode = statusCode;
		this.code = code;
	}
}

function getMonthDateBounds(periodYm: string): {
	readonly startDate: string;
	readonly endDate: string;
} {
	const match = /^(\d{4})-(\d{2})$/.exec(periodYm);
	if (!match) {
		throw new ClearingDomainError(
			422,
			"INVALID_PERIOD_YM",
			`Некорректный период взаимозачёта: ${periodYm}`,
		);
	}
	const year = Number(match[1]);
	const month = Number(match[2]);
	if (month < 1 || month > 12) {
		throw new ClearingDomainError(
			422,
			"INVALID_PERIOD_YM",
			`Месяц должен быть от 01 до 12: ${periodYm}`,
		);
	}
	const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
	const mm = String(month).padStart(2, "0");
	const dd = String(lastDay).padStart(2, "0");
	return {
		startDate: `${year}-${mm}-01`,
		endDate: `${year}-${mm}-${dd}`,
	};
}

export interface ClearingChainCreationResult {
	readonly settlementGroupId: string;
	readonly businessDate: string;
	readonly totalAmountKopecks: bigint;
	readonly hops: number;
	readonly entries: ReadonlyArray<{
		readonly id: string;
		readonly clinicId: string;
		readonly legDirection: "debit" | "credit";
		readonly fromClinicId: string;
		readonly toClinicId: string;
		readonly amountKopecks: bigint;
		readonly affectsCashboxZReport: false;
	}>;
}

/**
 * Records a balanced 2-branch (A -> C) or 3-branch (A -> B -> C) interbranch clearing transfer.
 * Guarantees:
 * - Paired debit + credit legs sum to 0n net across transit clinic B.
 * - `affectsCashboxZReport` is strictly `false` (checked in PG DDL too) so cashbox Z-reports are untouched.
 */
export async function createInterbranchClearingChainInTx(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly input: W18CreateClearingChainRequest;
		readonly idempotencyKey?: string | null | undefined;
	},
): Promise<ClearingChainCreationResult> {
	const { organizationId, input } = params;
	const viaClinicId = input.viaClinicId ?? null;

	if (input.fromClinicId === input.toClinicId) {
		throw new ClearingDomainError(
			422,
			"SAME_CLINIC_CLEARING",
			"Филиал-отправитель и филиал-получатель должны различаться.",
		);
	}
	if (
		viaClinicId &&
		(viaClinicId === input.fromClinicId || viaClinicId === input.toClinicId)
	) {
		throw new ClearingDomainError(
			422,
			"INVALID_VIA_CLINIC",
			"Транзитный филиал должен отличаться от отправителя и получателя.",
		);
	}

	const amountKopecks = toBigIntKopecks(input.amountKopecks);
	if (amountKopecks <= 0n) {
		throw new ClearingDomainError(
			422,
			"INVALID_AMOUNT",
			"Сумма клиринга должна быть положительной.",
		);
	}

	if (params.idempotencyKey) {
		const existing = await tx
			.select()
			.from(interbranchClearingEntries)
			.where(
				and(
					eq(interbranchClearingEntries.organizationId, organizationId),
					eq(interbranchClearingEntries.idempotencyKey, params.idempotencyKey),
				),
			);
		if (existing.length > 0 && existing[0]) {
			const first = existing[0];
			return {
				settlementGroupId: first.settlementGroupId,
				businessDate: first.businessDate,
				totalAmountKopecks: amountKopecks,
				hops: viaClinicId ? 2 : 1,
				entries: existing.map((e) => ({
					id: e.id,
					clinicId: e.clinicId,
					legDirection: e.legDirection,
					fromClinicId: e.fromClinicId,
					toClinicId: e.toClinicId,
					amountKopecks: e.amountKopecks,
					affectsCashboxZReport: false,
				})),
			};
		}
	}

	const requiredClinicIds = viaClinicId
		? [input.fromClinicId, viaClinicId, input.toClinicId]
		: [input.fromClinicId, input.toClinicId];

	const clinicRows = await tx
		.select({ id: clinics.id, timezone: clinics.timezone })
		.from(clinics)
		.where(
			and(
				eq(clinics.organizationId, organizationId),
				inArray(clinics.id, requiredClinicIds),
			),
		);

	if (clinicRows.length !== requiredClinicIds.length) {
		throw new ClearingDomainError(
			404,
			"CLINIC_NOT_FOUND",
			"Один или несколько филиалов не найдены в текущей организации.",
		);
	}

	const fromClinic = clinicRows.find((c) => c.id === input.fromClinicId);
	const tz = resolveValidIanaTimeZone(fromClinic?.timezone);
	const businessDate = input.businessDate ?? todayDateKeyInTimeZone(tz);
	const settlementGroupId = randomUUID();

	const hops: ReadonlyArray<{
		readonly fromClinicId: string;
		readonly toClinicId: string;
		readonly kind: "cross_branch_advance" | "cross_branch_treatment" | "chain_clearing_hop" | "mutual_offset";
	}> = viaClinicId
		? [
				{
					fromClinicId: input.fromClinicId,
					toClinicId: viaClinicId,
					kind: "chain_clearing_hop",
				},
				{
					fromClinicId: viaClinicId,
					toClinicId: input.toClinicId,
					kind: input.kind,
				},
			]
		: [
				{
					fromClinicId: input.fromClinicId,
					toClinicId: input.toClinicId,
					kind: input.kind,
				},
			];

	const rowsToInsert = hops.flatMap((hop) => [
		{
			organizationId,
			clinicId: hop.fromClinicId,
			settlementGroupId,
			legDirection: "debit" as const,
			fromClinicId: hop.fromClinicId,
			toClinicId: hop.toClinicId,
			patientId: input.patientId ?? null,
			paymentId: input.paymentId ?? null,
			amountKopecks,
			kind: hop.kind,
			businessDate,
			affectsCashboxZReport: false,
			settlementStatus: "unsettled" as const,
			idempotencyKey: params.idempotencyKey ?? null,
			memo: input.memo ?? null,
		},
		{
			organizationId,
			clinicId: hop.toClinicId,
			settlementGroupId,
			legDirection: "credit" as const,
			fromClinicId: hop.fromClinicId,
			toClinicId: hop.toClinicId,
			patientId: input.patientId ?? null,
			paymentId: input.paymentId ?? null,
			amountKopecks,
			kind: hop.kind,
			businessDate,
			affectsCashboxZReport: false,
			settlementStatus: "unsettled" as const,
			idempotencyKey: params.idempotencyKey ?? null,
			memo: input.memo ?? null,
		},
	]);

	const inserted = await tx
		.insert(interbranchClearingEntries)
		.values(rowsToInsert)
		.returning();

	return {
		settlementGroupId,
		businessDate,
		totalAmountKopecks: amountKopecks,
		hops: hops.length,
		entries: inserted.map((e) => ({
			id: e.id,
			clinicId: e.clinicId,
			legDirection: e.legDirection,
			fromClinicId: e.fromClinicId,
			toClinicId: e.toClinicId,
			amountKopecks: e.amountKopecks,
			affectsCashboxZReport: false,
		})),
	};
}

export interface MonthlyClearingBatchResult {
	readonly batchId: string;
	readonly actNumber: string;
	readonly periodYm: string;
	readonly fromClinicId: string;
	readonly toClinicId: string;
	readonly totalClearedKopecks: bigint;
	readonly entriesCount: number;
	readonly settledAt: string;
}

/**
 * Generates and settles a monthly mutual settlement act (`акт взаимозачёта`)
 * for all unsettled clearing hops between `fromClinicId` and `toClinicId` inside `periodYm`.
 * Locks rows deterministically (`ORDER BY id ASC FOR UPDATE`) to prevent deadlocks.
 */
export async function settleMonthlyInterbranchBatchInTx(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly userId?: string | null | undefined;
		readonly input: W18SettleClearingBatchRequest;
	},
): Promise<MonthlyClearingBatchResult> {
	const { organizationId, userId, input } = params;
	if (input.fromClinicId === input.toClinicId) {
		throw new ClearingDomainError(
			422,
			"SAME_CLINIC_BATCH",
			"Филиалы в акте взаимозачёта должны различаться.",
		);
	}

	const { startDate, endDate } = getMonthDateBounds(input.periodYm);

	const lockedRows = await tx
		.select()
		.from(interbranchClearingEntries)
		.where(
			and(
				eq(interbranchClearingEntries.organizationId, organizationId),
				eq(interbranchClearingEntries.fromClinicId, input.fromClinicId),
				eq(interbranchClearingEntries.toClinicId, input.toClinicId),
				eq(interbranchClearingEntries.settlementStatus, "unsettled"),
				gte(interbranchClearingEntries.businessDate, startDate),
				lte(interbranchClearingEntries.businessDate, endDate),
			),
		)
		.orderBy(interbranchClearingEntries.id)
		.for("update");

	if (lockedRows.length === 0) {
		throw new ClearingDomainError(
			409,
			"NO_UNSETTLED_CLEARING_ENTRIES",
			`Нет незакрытых межфилиальных проводок за ${input.periodYm} между выбранными филиалами.`,
		);
	}

	let totalCreditKopecks = 0n;
	let totalDebitKopecks = 0n;
	const rowIds: string[] = [];
	for (const row of lockedRows) {
		rowIds.push(row.id);
		if (row.legDirection === "credit") {
			totalCreditKopecks += row.amountKopecks;
		} else {
			totalDebitKopecks += row.amountKopecks;
		}
	}

	if (totalCreditKopecks !== totalDebitKopecks) {
		throw new ClearingDomainError(
			409,
			"UNBALANCED_CLEARING_LEGS",
			`Нарушен баланс парных проводок клиринга: debit=${totalDebitKopecks.toString()}, credit=${totalCreditKopecks.toString()}`,
		);
	}

	const now = new Date();
	const actNumber =
		input.actNumber?.trim() ||
		`VZ-${input.periodYm}-${now.getTime().toString(36).toUpperCase()}`;

	const [batch] = await tx
		.insert(interbranchClearingBatches)
		.values({
			organizationId,
			clinicId: input.clinicId,
			periodYm: input.periodYm,
			fromClinicId: input.fromClinicId,
			toClinicId: input.toClinicId,
			actNumber,
			totalClearedKopecks: totalCreditKopecks,
			entriesCount: lockedRows.length,
			status: "settled",
			settledAt: now,
			settledByUserId: userId ?? null,
			notes: input.notes ?? null,
		})
		.returning();

	if (!batch) {
		throw new Error("Не удалось сохранить акт взаимозачёта");
	}

	await tx
		.update(interbranchClearingEntries)
		.set({
			settlementStatus: "settled",
			settlementBatchId: batch.id,
			settledAt: now,
			updatedAt: now,
		})
		.where(
			and(
				eq(interbranchClearingEntries.organizationId, organizationId),
				inArray(interbranchClearingEntries.id, rowIds),
			),
		);

	return {
		batchId: batch.id,
		actNumber: batch.actNumber,
		periodYm: batch.periodYm,
		fromClinicId: batch.fromClinicId,
		toClinicId: batch.toClinicId,
		totalClearedKopecks: batch.totalClearedKopecks,
		entriesCount: batch.entriesCount,
		settledAt: now.toISOString(),
	};
}

export interface ClinicClearingNetPosition {
	readonly clinicId: string;
	readonly clinicName: string;
	readonly receivableKopecks: bigint;
	readonly payableKopecks: bigint;
	readonly netBalanceKopecks: bigint;
}

export async function getInterbranchClearingSummaryInTx(
	tx: TenantDb,
	organizationId: string,
	periodYm?: string | undefined,
): Promise<{
	readonly periodYm: string | null;
	readonly clinics: ReadonlyArray<ClinicClearingNetPosition>;
	readonly recentEntries: ReadonlyArray<typeof interbranchClearingEntries.$inferSelect>;
	readonly batches: ReadonlyArray<typeof interbranchClearingBatches.$inferSelect>;
	readonly zReportClearingLeakCount: number;
	readonly cashboxZReportTotalKopecks: bigint;
}> {
	const clinicRows = await tx
		.select({ id: clinics.id, name: clinics.name })
		.from(clinics)
		.where(eq(clinics.organizationId, organizationId));

	const bounds = periodYm ? getMonthDateBounds(periodYm) : null;
	const entryConditions = bounds
		? and(
				eq(interbranchClearingEntries.organizationId, organizationId),
				gte(interbranchClearingEntries.businessDate, bounds.startDate),
				lte(interbranchClearingEntries.businessDate, bounds.endDate),
			)
		: eq(interbranchClearingEntries.organizationId, organizationId);

	const entries = await tx
		.select()
		.from(interbranchClearingEntries)
		.where(entryConditions)
		.orderBy(desc(interbranchClearingEntries.createdAt))
		.limit(200);

	const batches = await tx
		.select()
		.from(interbranchClearingBatches)
		.where(
			periodYm
				? and(
						eq(interbranchClearingBatches.organizationId, organizationId),
						eq(interbranchClearingBatches.periodYm, periodYm),
					)
				: eq(interbranchClearingBatches.organizationId, organizationId),
		)
		.orderBy(desc(interbranchClearingBatches.createdAt))
		.limit(50);

	const stats = new Map<
		string,
		{ readonly name: string; receivable: bigint; payable: bigint }
	>();
	for (const c of clinicRows) {
		stats.set(c.id, { name: c.name, receivable: 0n, payable: 0n });
	}

	let leakCount = 0;
	for (const entry of entries) {
		if (entry.affectsCashboxZReport) {
			leakCount += 1;
		}
		if (entry.settlementStatus === "reversed") continue;
		const pos = stats.get(entry.clinicId);
		if (!pos) continue;
		if (entry.legDirection === "credit") {
			pos.receivable += entry.amountKopecks;
		} else {
			pos.payable += entry.amountKopecks;
		}
	}

	// Read real Z-report operations total separately so UI can prove clearing did not distort shift Z-reports
	const [shiftSumRow] = await tx
		.select({
			totalKopecks: sql<string>`COALESCE(SUM(${cashOperations.amountKopecks}), 0)::text`,
			activeShifts: sql<number>`COUNT(DISTINCT ${cashBoxShifts.id})::int`,
		})
		.from(cashOperations)
		.leftJoin(cashBoxShifts, eq(cashBoxShifts.id, cashOperations.shiftId))
		.where(eq(cashOperations.organizationId, organizationId));

	const clinicsSummary: ClinicClearingNetPosition[] = [];
	for (const [clinicId, val] of stats.entries()) {
		clinicsSummary.push({
			clinicId,
			clinicName: val.name,
			receivableKopecks: val.receivable,
			payableKopecks: val.payable,
			netBalanceKopecks: val.receivable - val.payable,
		});
	}

	return {
		periodYm: periodYm ?? null,
		clinics: clinicsSummary,
		recentEntries: entries.slice(0, 100),
		batches,
		zReportClearingLeakCount: leakCount,
		cashboxZReportTotalKopecks: toBigIntKopecks(shiftSumRow?.totalKopecks ?? "0"),
	};
}
