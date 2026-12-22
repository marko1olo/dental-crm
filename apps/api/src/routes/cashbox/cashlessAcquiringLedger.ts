/**
 * cashlessAcquiringLedger.ts — Shared SSOT Cashless & SBP Acquiring Ledger Helper.
 *
 * Delegates directly to `applyCashlessAcquiringBoxOnlyInTx`, ensuring bank/POS/SBP settlements
 * and refunds strictly update cashless/SBP boxes and NEVER fall back to physical cash drawer `"main"`.
 */

import type { TenantDb } from "../../db/rls.js";
import { applyCashlessAcquiringBoxOnlyInTx } from "../../services/acquiring/acquiringGatewayService.js";

export interface AcquiringLedgerParams {
	organizationId: string;
	direction: "income" | "refund";
	amountKopecks: number | bigint;
	paymentMethod: "card" | "online";
	patientId: string;
	paymentId: string | null;
	invoiceId?: string | null | undefined;
	reasonText: string;
	sourceTag: string;
}

/**
 * Applies an acquiring income or refund movement to the clinic's cashless/SBP box,
 * open shift counters, and `cash_operations` ledger inside an active tenant transaction.
 * Idempotent on `(organizationId, sourceTag, direction)` to prevent double-counting on webhook retries.
 */
export async function applyAcquiringCashboxLedgerInTx(
	tx: TenantDb,
	params: AcquiringLedgerParams,
): Promise<{ cashBoxId: string; cashOperationId: string } | null> {
	const amtKopBig =
		typeof params.amountKopecks === "bigint"
			? params.amountKopecks
			: Number.isFinite(params.amountKopecks) && Number.isInteger(params.amountKopecks)
				? BigInt(params.amountKopecks)
				: 0n;
	if (amtKopBig <= 0n) {
		return null;
	}

	return applyCashlessAcquiringBoxOnlyInTx(tx, {
		organizationId: params.organizationId,
		direction: params.direction,
		amountKopecks: amtKopBig,
		paymentMethod: params.paymentMethod,
		patientId: params.patientId,
		paymentId: params.paymentId,
		invoiceId: params.invoiceId,
		reasonText: params.reasonText,
		sourceTag: params.sourceTag,
	});
}
