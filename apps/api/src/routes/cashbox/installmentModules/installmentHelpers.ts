/**
 * installmentHelpers.ts — Pure helpers & locked cashbox lookup for 0% clinic installments.
 */

import { kopecksToRubles } from "@dental/shared";
import { and, asc, eq, sql } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import type { TenantDb } from "../../../db/rls.js";
import { cashBoxes, installmentContracts, installmentTranches } from "../../../db/schema.js";
import { ensureOrganizationCashBoxes } from "../../../db/seeds/seed_cash_and_reasons.js";

export function serializeInstallmentContractDto(
	contract: typeof installmentContracts.$inferSelect,
) {
	return {
		...contract,
		totalAmountRub: kopecksToRubles(Number(contract.totalAmountKopecks ?? 0)),
		downPaymentRub: kopecksToRubles(Number(contract.downPaymentKopecks ?? 0)),
		paidAmountRub: kopecksToRubles(Number(contract.paidAmountKopecks ?? 0)),
		remainingAmountRub: kopecksToRubles(Number(contract.remainingAmountKopecks ?? 0)),
	};
}

export function serializeInstallmentTrancheDto(
	tranche: typeof installmentTranches.$inferSelect,
) {
	return {
		...tranche,
		amountRub: kopecksToRubles(Number(tranche.amountKopecks ?? 0)),
		paidAmountRub: kopecksToRubles(Number(tranche.paidAmountKopecks ?? 0)),
	};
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
	return kopecksVal != null ? Number(kopecksVal) : 0;
}

export function resolveCashBoxPaymentMethod(
	box: typeof cashBoxes.$inferSelect,
): "cash" | "card" | "online" {
	if (box.type === "sbp") return "online";
	if (box.isCashless || box.type === "cashless") return "card";
	return "cash";
}

export type ResolveTargetBoxOutcome =
	| { ok: true; box: typeof cashBoxes.$inferSelect }
	| { ok: false; kind: "explicit_box_not_found" | "no_cash_box" };

export async function resolveLockedCashBoxForInstallment(
	tx: TenantDb,
	orgId: string,
	cashBoxId: string | undefined,
	defaultType: "main" | "cashless",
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
		return { ok: true, box: found };
	}

	const [preferred] = await tx
		.select()
		.from(cashBoxes)
		.where(
			and(
				eq(cashBoxes.organizationId, orgId),
				eq(cashBoxes.type, defaultType),
				eq(cashBoxes.isLocked, false),
			),
		)
		.orderBy(asc(cashBoxes.id))
		.for("update")
		.limit(1);
	if (preferred) {
		return { ok: true, box: preferred };
	}

	const preferCashlessRank =
		defaultType === "cashless"
			? sql`case when ${cashBoxes.isCashless} or ${cashBoxes.type} in ('cashless', 'sbp') then 0 else 1 end`
			: sql`case when not ${cashBoxes.isCashless} and ${cashBoxes.type} = 'main' then 0 when not ${cashBoxes.isCashless} then 1 else 2 end`;

	const [fallback] = await tx
		.select()
		.from(cashBoxes)
		.where(
			and(
				eq(cashBoxes.organizationId, orgId),
				eq(cashBoxes.isLocked, false),
			),
		)
		.orderBy(preferCashlessRank, asc(cashBoxes.id))
		.for("update")
		.limit(1);
	if (!fallback) {
		return { ok: false, kind: "no_cash_box" };
	}
	return { ok: true, box: fallback };
}
