import { isValidUuid } from "@dental/shared";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import { toSafeKopecksNumber } from "../../../core/safeJson.js";
import { payments, sberbankTransactions } from "../../../db/schema.js";
import {
	isNotVoidedOrCancelledInvoicePaymentSql,
	paymentSignedFlowKopecksSql,
} from "../../../db/paymentRefundSql.js";
import { isNotSandboxPaymentSql } from "../../../services/finance/trainingSandboxIsolation.js";

/**
 * Point-lookup helper that probes `sberbank_transactions_org_order_id_uidx` first and falls back
 * to `sberbank_transactions_pkey` (`eq(id, sbpTxId)`) when `sbpTxId` is a valid UUID — avoiding
 * `id::text` casts and `OR` scans across large org transaction histories.
 */
export async function findSberbankTxByOrderOrIdInTx(
	tx: TenantDb,
	organizationId: string,
	sbpTxId: string,
	options?: { readonly forUpdate?: boolean | undefined },
): Promise<typeof sberbankTransactions.$inferSelect | undefined> {
	const queryBy = (cond: ReturnType<typeof and>) => {
		const base = tx
			.select()
			.from(sberbankTransactions)
			.where(cond)
			.orderBy(asc(sberbankTransactions.id));
		return options?.forUpdate ? base.for("update").limit(1) : base.limit(1);
	};

	const [byOrderId] = await queryBy(
		and(
			eq(sberbankTransactions.organizationId, organizationId),
			eq(sberbankTransactions.orderId, sbpTxId),
		),
	);
	if (byOrderId || !isValidUuid(sbpTxId)) {
		return byOrderId;
	}

	const [byPkId] = await queryBy(
		and(
			eq(sberbankTransactions.organizationId, organizationId),
			eq(sberbankTransactions.id, sbpTxId),
		),
	);
	return byPkId;
}

/**
 * Computes net paid kopecks for an invoice in integer BigInt math:
 * sums confirmed `"paid"` payments and subtracts separate refund records
 * (ignoring failed/pending/cancelled attempts and `refundedInPlace` originals).
 */
export async function computeInvoiceNetPaidKopecks(
	tx: TenantDb,
	organizationId: string,
	invoiceId: string,
): Promise<number> {
	const [agg] = await tx
		.select({
			netPaidKop: sql<string>`coalesce(sum(${paymentSignedFlowKopecksSql()}), 0)::text`,
		})
		.from(payments)
		.where(
			and(
				eq(payments.organizationId, organizationId),
				sql`coalesce(${payments.invoiceId}, ${payments.documentId}) = ${invoiceId}`,
				inArray(payments.status, ["paid", "refunded"]),
				isNotSandboxPaymentSql(),
				isNotVoidedOrCancelledInvoicePaymentSql(organizationId),
			),
		);

	const netPaidKopBi = BigInt(agg?.netPaidKop ?? "0");
	return netPaidKopBi > 0n ? toSafeKopecksNumber(netPaidKopBi) : 0;
}
