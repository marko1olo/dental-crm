import { and, eq, inArray, sql } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import { payments } from "../../../db/schema.js";
import {
	isNotVoidedOrCancelledInvoicePaymentSql,
	paymentSignedFlowKopecksSql,
} from "../../../db/paymentRefundSql.js";
import { isNotSandboxPaymentSql } from "../../../services/finance/trainingSandboxIsolation.js";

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
	return netPaidKopBi > 0n ? Number(netPaidKopBi) : 0;
}
