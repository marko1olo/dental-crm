/**
 * installmentHelpers.ts — Pure helpers & locked cashbox lookup for 0% clinic installments.
 */

import {
	kopecksToRubles,
} from "@dental/shared";
import {
	paymentAbsKopecksSql,
	paymentFlowSignSql,
} from "../../../db/paymentRefundSql.js";
import { isNotSandboxPaymentSql } from "../../../services/finance/trainingSandboxIsolation.js";
import {
	getClinicWallClockParts,
	isExpiredInClinicTimeZone,
	resolveClinicTimeZone,
	resolveExpirationCalendarYmdInClinicTz,
} from "@dental/shared/time/clinicTime";
import { and, asc, eq, isNull, or, sql } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";
import type { TenantDb } from "../../../db/rls.js";
import {
	cashBoxes,
	installmentContracts,
	installmentTranches,
	payments,
} from "../../../db/schema.js";
import { ensureOrganizationCashBoxes } from "../../../db/seeds/seed_cash_and_reasons.js";

export function bigintToSafeInstallmentKopecks(value: bigint): number {
	if (value > BigInt(Number.MAX_SAFE_INTEGER)) return Number.MAX_SAFE_INTEGER;
	if (value < -BigInt(Number.MAX_SAFE_INTEGER)) return -Number.MAX_SAFE_INTEGER;
	return Number(value);
}

export interface InstallmentOverdueSummary {
	readonly hasOverdueTranches: boolean;
	readonly overdueTranchesCount: number;
	readonly overdueAmountKopecks: number;
	readonly overdueAmountRub: number;
	readonly clinicTimezone: string;
}

export function isInstallmentTrancheOverdue(
	tranche: Pick<
		typeof installmentTranches.$inferSelect,
		"amountKopecks" | "paidAmountKopecks" | "isPaid" | "status" | "dueDate"
	>,
	clinicTz: string,
	now: Date = new Date(),
	contractStatus?: string,
): boolean {
	if (
		contractStatus === "cancelled" ||
		contractStatus === "completed" ||
		contractStatus === "closed_early"
	) {
		return false;
	}
	if (tranche.isPaid || tranche.status === "cancelled" || tranche.status === "voided") {
		return false;
	}
	const nominalKop = BigInt(tranche.amountKopecks ?? 0n);
	const paidKop = BigInt(tranche.paidAmountKopecks ?? 0n);
	if (paidKop >= nominalKop) return false;
	return isExpiredInClinicTimeZone(tranche.dueDate, clinicTz, now);
}

export function computeContractOverdueSummary(
	tranches: ReadonlyArray<typeof installmentTranches.$inferSelect>,
	clinicTz: string,
	now: Date = new Date(),
	contractStatus?: string,
): InstallmentOverdueSummary {
	const resolvedTz = resolveClinicTimeZone(clinicTz);
	let overdueCount = 0;
	let overdueKopBig = 0n;
	for (const tranche of tranches) {
		if (!isInstallmentTrancheOverdue(tranche, resolvedTz, now, contractStatus)) continue;
		const nominalKop = BigInt(tranche.amountKopecks ?? 0n);
		const paidKop = BigInt(tranche.paidAmountKopecks ?? 0n);
		const remainingKop = nominalKop > paidKop ? nominalKop - paidKop : 0n;
		if (remainingKop > 0n) {
			overdueCount += 1;
			overdueKopBig += remainingKop;
		}
	}
	const overdueAmountKopecks = bigintToSafeInstallmentKopecks(overdueKopBig);
	return {
		hasOverdueTranches: overdueCount > 0,
		overdueTranchesCount: overdueCount,
		overdueAmountKopecks,
		overdueAmountRub: kopecksToRubles(overdueAmountKopecks),
		clinicTimezone: resolvedTz,
	};
}

export interface ClinicTzScheduledTranche {
	readonly monthIndex: number;
	readonly dueDate: Date;
	readonly dueDateYmd: string;
	readonly amountKopecks: bigint;
}

/**
 * Generates an exact BIGINT kopeck schedule anchored strictly to `clinicTz` calendar days
 * (zero server-local timezone drift, end-of-month clamping e.g. Jan 31 -> Feb 28/29).
 * The first tranche absorbs any division remainder so sum(tranches) === remainingKopecks.
 */
export function buildClinicTzInstallmentSchedule(
	remainingKopecks: bigint,
	monthsCount: 3 | 6 | 10 | 12 | 18 | 24,
	clinicTz: string,
	startDateIso?: string,
	now: Date = new Date(),
): ClinicTzScheduledTranche[] {
	if (remainingKopecks <= 0n || monthsCount <= 0) {
		return [];
	}

	const resolvedTz = resolveClinicTimeZone(clinicTz);
	let startYear: number;
	let startMonth: number;
	let targetDay: number;

	const trimmedStart = startDateIso?.trim();
	const ymdMatch = trimmedStart ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmedStart) : null;
	if (ymdMatch) {
		startYear = Number.parseInt(ymdMatch[1] ?? "0", 10);
		startMonth = Number.parseInt(ymdMatch[2] ?? "0", 10);
		targetDay = Number.parseInt(ymdMatch[3] ?? "0", 10);
		const probe = new Date(Date.UTC(startYear, startMonth - 1, targetDay));
		if (
			probe.getUTCFullYear() !== startYear ||
			probe.getUTCMonth() !== startMonth - 1 ||
			probe.getUTCDate() !== targetDay
		) {
			throw new RangeError(`Некорректная календарная дата начала рассрочки: ${trimmedStart}`);
		}
	} else {
		const anchorInstant = trimmedStart ? new Date(trimmedStart) : now;
		if (Number.isNaN(anchorInstant.getTime())) {
			throw new RangeError(`Некорректная дата начала рассрочки: ${trimmedStart ?? ""}`);
		}
		const wall = getClinicWallClockParts(anchorInstant, resolvedTz);
		startYear = wall.year;
		startMonth = wall.month;
		targetDay = wall.day;
	}

	const monthsBig = BigInt(monthsCount);
	const baseKop = remainingKopecks / monthsBig;
	const remainderKop = remainingKopecks % monthsBig;

	const result: ClinicTzScheduledTranche[] = [];
	for (let i = 0; i < monthsCount; i++) {
		const zeroBasedMonth = startMonth - 1 + i;
		const targetYear = startYear + Math.floor(zeroBasedMonth / 12);
		const targetMonthIndex = zeroBasedMonth % 12;
		const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0)).getUTCDate();
		const day = Math.min(targetDay, daysInTargetMonth);
		const dueDate = new Date(Date.UTC(targetYear, targetMonthIndex, day, 0, 0, 0, 0));
		const dueDateYmd = `${String(targetYear).padStart(4, "0")}-${String(targetMonthIndex + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

		result.push({
			monthIndex: i + 1,
			dueDate,
			dueDateYmd,
			amountKopecks: i === 0 ? baseKop + remainderKop : baseKop,
		});
	}
	return result;
}

export function serializeInstallmentContractDto(
	contract: typeof installmentContracts.$inferSelect,
	overdueSummary?: InstallmentOverdueSummary,
) {
	const totalKop = bigintToSafeInstallmentKopecks(BigInt(contract.totalAmountKopecks ?? 0n));
	const downKop = bigintToSafeInstallmentKopecks(BigInt(contract.downPaymentKopecks ?? 0n));
	const paidKop = bigintToSafeInstallmentKopecks(BigInt(contract.paidAmountKopecks ?? 0n));
	const remainingKop = bigintToSafeInstallmentKopecks(BigInt(contract.remainingAmountKopecks ?? 0n));
	const effectiveStatus =
		contract.status === "active" && overdueSummary?.hasOverdueTranches
			? "overdue"
			: contract.status;

	return {
		...contract,
		status: effectiveStatus,
		totalAmountRub: kopecksToRubles(totalKop),
		downPaymentRub: kopecksToRubles(downKop),
		paidAmountRub: kopecksToRubles(paidKop),
		remainingAmountRub: kopecksToRubles(remainingKop),
		...(overdueSummary
			? {
					hasOverdueTranches: overdueSummary.hasOverdueTranches,
					overdueTranchesCount: overdueSummary.overdueTranchesCount,
					overdueAmountKopecks: overdueSummary.overdueAmountKopecks,
					overdueAmountRub: overdueSummary.overdueAmountRub,
					clinicTimezone: overdueSummary.clinicTimezone,
				}
			: {}),
	};
}

export function serializeInstallmentTrancheDto(
	tranche: typeof installmentTranches.$inferSelect,
	clinicTz?: string,
	now: Date = new Date(),
	contractStatus?: string,
) {
	const nominalKopBig = BigInt(tranche.amountKopecks ?? 0n);
	const paidKopBig = BigInt(tranche.paidAmountKopecks ?? 0n);
	const remainingKopBig = nominalKopBig > paidKopBig ? nominalKopBig - paidKopBig : 0n;
	const nominalKop = bigintToSafeInstallmentKopecks(nominalKopBig);
	const paidKop = bigintToSafeInstallmentKopecks(paidKopBig);
	const remainingKop = bigintToSafeInstallmentKopecks(remainingKopBig);
	const isOverdue = clinicTz
		? isInstallmentTrancheOverdue(tranche, clinicTz, now, contractStatus)
		: false;
	const effectiveStatus =
		contractStatus === "cancelled" && !tranche.isPaid
			? "cancelled"
			: tranche.isPaid || remainingKopBig === 0n
				? "paid"
				: isOverdue
					? "overdue"
					: paidKopBig > 0n
						? "partially_paid"
						: tranche.status;

	return {
		...tranche,
		status: effectiveStatus,
		amountRub: kopecksToRubles(nominalKop),
		paidAmountRub: kopecksToRubles(paidKop),
		remainingAmountKopecks: remainingKop,
		remainingAmountRub: kopecksToRubles(remainingKop),
		isOverdue,
		...(clinicTz
			? {
					dueDateYmd: resolveExpirationCalendarYmdInClinicTz(
						tranche.dueDate,
						resolveClinicTimeZone(clinicTz),
					),
				}
			: {}),
	};
}

/**
 * Reconciles an installment contract and its tranches from actual net ledger `payments`
 * inside an active tenant transaction (e.g. after a cashbox refund on a linked invoice/payment).
 * Guarantees 0 negative remaining and strict BigInt consistency.
 */
export async function reconcileInstallmentContractFromPaymentsTx(
	tx: TenantDb,
	orgId: string,
	contractId: string,
): Promise<void> {
	const [contract] = await tx
		.select()
		.from(installmentContracts)
		.where(
			and(
				eq(installmentContracts.id, contractId),
				eq(installmentContracts.organizationId, orgId),
			),
		)
		.orderBy(asc(installmentContracts.id))
		.for("update")
		.limit(1);

	if (!contract || contract.status === "cancelled") {
		return;
	}

	const [contractAgg] = await tx
		.select({
			paidKop: sql<string>`coalesce(sum(case when ${paymentFlowSignSql()} = 1 then ${paymentAbsKopecksSql()} else 0::bigint end), 0)::text`,
			refundedKop: sql<string>`coalesce(sum(case when ${paymentFlowSignSql()} = -1 then ${paymentAbsKopecksSql()} else 0::bigint end), 0)::text`,
			refundedRowsCount: sql<number>`count(*) filter (where ${payments.status} = 'refunded')::int`,
		})
		.from(payments)
		.where(
			and(
				eq(payments.organizationId, orgId),
				or(
					eq(payments.installmentContractId, contract.id),
					and(eq(payments.documentId, contract.id), isNull(payments.invoiceId)),
				),
				or(eq(payments.status, "paid"), eq(payments.status, "refunded")),
				isNotSandboxPaymentSql(),
			),
		);

	const paidKop = BigInt(contractAgg?.paidKop ?? "0");
	const refundedKop = BigInt(contractAgg?.refundedKop ?? "0");
	const hasAnyRefund = refundedKop > 0n || Number(contractAgg?.refundedRowsCount ?? 0) > 0;
	if (!hasAnyRefund) {
		return;
	}

	const totalKop = BigInt(contract.totalAmountKopecks ?? 0n);
	const rawNetPaidKop = paidKop > refundedKop ? paidKop - refundedKop : 0n;
	const clampedPaidKop = rawNetPaidKop > totalKop ? totalKop : rawNetPaidKop;
	const nextRemainingKop = totalKop > clampedPaidKop ? totalKop - clampedPaidKop : 0n;

	const tranches = await tx
		.select()
		.from(installmentTranches)
		.where(
			and(
				eq(installmentTranches.contractId, contract.id),
				eq(installmentTranches.organizationId, orgId),
			),
		)
		.orderBy(asc(installmentTranches.trancheNumber), asc(installmentTranches.id))
		.for("update");

	let remainingToAllocateKop = clampedPaidKop;
	const now = new Date();
	for (const tranche of tranches) {
		const nominalKop = BigInt(tranche.amountKopecks ?? 0n);
		const targetPaidKop =
			remainingToAllocateKop >= nominalKop ? nominalKop : remainingToAllocateKop;
		remainingToAllocateKop -= targetPaidKop;
		const isPaid = nominalKop > 0n ? targetPaidKop >= nominalKop : tranche.isPaid;
		const nextTrancheStatus = isPaid
			? "paid"
			: targetPaidKop > 0n
				? "partially_paid"
				: "pending";
		const prevPaidKop = BigInt(tranche.paidAmountKopecks ?? 0n);

		if (
			prevPaidKop !== targetPaidKop ||
			tranche.isPaid !== isPaid ||
			tranche.status !== nextTrancheStatus
		) {
			await tx
				.update(installmentTranches)
				.set({
					paidAmountKopecks: targetPaidKop,
					isPaid,
					status: nextTrancheStatus,
					paidAt: isPaid ? (tranche.paidAt ?? now) : targetPaidKop > 0n ? tranche.paidAt : null,
				})
				.where(
					and(
						eq(installmentTranches.id, tranche.id),
						eq(installmentTranches.organizationId, orgId),
					),
				);
		}
	}

	const nextContractStatus =
		nextRemainingKop <= 0n
			? "completed"
			: contract.status === "completed" || contract.status === "closed_early"
				? "active"
				: contract.status;

	await tx
		.update(installmentContracts)
		.set({
			paidAmountKopecks: clampedPaidKop,
			remainingAmountKopecks: nextRemainingKop,
			status: nextContractStatus,
			completedAt: nextContractStatus === "completed" ? (contract.completedAt ?? now) : null,
			updatedAt: now,
		})
		.where(
			and(
				eq(installmentContracts.id, contract.id),
				eq(installmentContracts.organizationId, orgId),
			),
		);
}

export function parseHeaderIdempotencyKey(request: FastifyRequest): string | undefined {
	const rawKey = request.headers["idempotency-key"] ?? request.headers["x-idempotency-key"];
	if (typeof rawKey === "string") return rawKey.trim();
	if (Array.isArray(rawKey) && rawKey.length > 0 && typeof rawKey[0] === "string") {
		return rawKey[0].trim();
	}
	return undefined;
}

export function resolveSafeKopecks(
	kopecksVal: number | bigint | null | undefined,
): number {
	return requireSafeKopecksNumber(kopecksVal, "installment.amountKopecks");
}

export type InstallmentPaymentMethod = "cash" | "card" | "sbp" | "online";

export function normalizeInstallmentPaymentMethod(
	method: InstallmentPaymentMethod,
): "cash" | "card" | "online" {
	return method === "sbp" ? "online" : method;
}

export function resolveCashBoxPaymentMethod(
	box: typeof cashBoxes.$inferSelect,
): "cash" | "card" | "online" {
	if (box.type === "sbp") return "online";
	if (box.isCashless || box.type === "cashless") return "card";
	return "cash";
}

export function isCashBoxCompatibleWithPaymentMethod(
	box: typeof cashBoxes.$inferSelect,
	method: InstallmentPaymentMethod,
): boolean {
	const normalized = normalizeInstallmentPaymentMethod(method);
	if (box.type === "dms" || box.type === "account" || box.type === "expenses") {
		return false;
	}
	if (normalized === "cash") {
		return !box.isCashless && box.type !== "sbp";
	}
	if (normalized === "online") {
		return box.type === "sbp" || box.type === "cashless" || box.isCashless;
	}
	return (box.type === "cashless" || box.isCashless) && box.type !== "sbp";
}

export type ResolveTargetBoxOutcome =
	| { ok: true; box: typeof cashBoxes.$inferSelect }
	| {
			ok: false;
			kind:
				| "explicit_box_not_found"
				| "no_cash_box"
				| "cash_box_method_mismatch"
				| "no_compatible_cash_box";
	  };

export async function resolveLockedCashBoxForInstallment(
	tx: TenantDb,
	orgId: string,
	cashBoxId: string | undefined,
	defaultType: "main" | "cashless",
	paymentMethod?: InstallmentPaymentMethod | undefined,
): Promise<ResolveTargetBoxOutcome> {
	await ensureOrganizationCashBoxes(tx, orgId);

	if (cashBoxId) {
		const [found] = await tx
			.select()
			.from(cashBoxes)
			.where(and(eq(cashBoxes.id, cashBoxId), eq(cashBoxes.organizationId, orgId)))
			.orderBy(asc(cashBoxes.id))
			.for("update")
			.limit(1);
		if (!found) {
			return { ok: false, kind: "explicit_box_not_found" };
		}
		if (
			paymentMethod !== undefined &&
			!isCashBoxCompatibleWithPaymentMethod(found, paymentMethod)
		) {
			return { ok: false, kind: "cash_box_method_mismatch" };
		}
		return { ok: true, box: found };
	}

	const requiredMethod: InstallmentPaymentMethod =
		paymentMethod ?? (defaultType === "cashless" ? "card" : "cash");

	const unlockedBoxes = await tx
		.select()
		.from(cashBoxes)
		.where(
			and(
				eq(cashBoxes.organizationId, orgId),
				eq(cashBoxes.isLocked, false),
			),
		)
		.orderBy(asc(cashBoxes.id))
		.for("update");

	const compatibleBoxes = unlockedBoxes.filter((box) =>
		isCashBoxCompatibleWithPaymentMethod(box, requiredMethod),
	);

	if (compatibleBoxes.length === 0) {
		return {
			ok: false,
			kind: paymentMethod !== undefined ? "no_compatible_cash_box" : "no_cash_box",
		};
	}

	const rankBox = (box: typeof cashBoxes.$inferSelect): number => {
		const normalized = normalizeInstallmentPaymentMethod(requiredMethod);
		if (normalized === "cash") {
			if (box.type === "main") return 0;
			if (box.type === "extra") return 1;
			if (box.isMain) return 2;
			return 3;
		}
		if (normalized === "online") {
			if (box.type === "sbp") return 0;
			if (box.type === "cashless") return 1;
			return 2;
		}
		if (box.type === "cashless") return 0;
		return 1;
	};

	const bestBox = compatibleBoxes.reduce((best, candidate) =>
		rankBox(candidate) < rankBox(best) ? candidate : best,
	);
	return { ok: true, box: bestBox };
}
