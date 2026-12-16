import { and, asc, eq, or } from "drizzle-orm";
import { withTenantWriteCtx } from "../../db/rls.js";
import { payments, sberbankTransactions } from "../../db/schema.js";
import { acquireSberTxAdvisoryLock } from "../sberbankRoutes/sberbankUtils.js";
import { handleSbpWebhookRefund } from "./sbpWebhookRefund.js";
import { handleSbpWebhookSuccess } from "./sbpWebhookSuccess.js";
import type { ProcessSbpWebhookResult } from "./sbpWebhookTypes.js";
import type { SbpWebhookTargetContext } from "./types.js";

/** Processes incoming SBP webhook payment within organization tenant boundary */
export async function processSbpWebhookTransaction(params: {
	orgId: string;
	operationId: string;
	targetContext: SbpWebhookTargetContext;
	payload: Record<string, unknown>;
	logWarn?: (obj: Record<string, unknown>, msg: string) => void;
}): Promise<ProcessSbpWebhookResult> {
	const { orgId, operationId, targetContext, payload, logWarn } = params;
	const mutationId = `sbp:${operationId}`;

	return await withTenantWriteCtx(orgId, async (tx) => {
		await acquireSberTxAdvisoryLock(tx, orgId, String(operationId));
		let lockedSberTx: typeof sberbankTransactions.$inferSelect | undefined;
		if (targetContext.source === "sberbankTransactions") {
			const [locked] = await tx
				.select()
				.from(sberbankTransactions)
				.where(and(eq(sberbankTransactions.orderId, String(operationId)), eq(sberbankTransactions.organizationId, orgId)))
				.orderBy(asc(sberbankTransactions.id))
				.for("update")
				.limit(1);
			lockedSberTx = locked;
		}

		const [lockedPayment] = await tx
			.select()
			.from(payments)
			.where(and(eq(payments.organizationId, orgId), or(eq(payments.clientMutationId, mutationId), eq(payments.clientMutationId, String(operationId)))))
			.orderBy(asc(payments.id))
			.for("update")
			.limit(1);

		const rawIncomingAmount =
			payload.amountKopecks !== undefined && payload.amountKopecks !== null
				? payload.amountKopecks
				: payload.amount !== undefined && payload.amount !== null
					? payload.amount
					: payload.sum !== undefined && payload.sum !== null
						? payload.sum
						: null;
		const incomingAmountKopecks =
			rawIncomingAmount !== null ? Number(rawIncomingAmount) : null;

		if (
			incomingAmountKopecks !== null &&
			(!Number.isFinite(incomingAmountKopecks) || !Number.isInteger(incomingAmountKopecks) || incomingAmountKopecks <= 0)
		) {
			return {
				statusCode: 400,
				body: {
					error: "InvalidAmount",
					message: "Сумма операции СБП должна быть положительным целым числом в копейках",
				},
			};
		}		if (
			incomingAmountKopecks !== null &&
			targetContext.amountKopecks !== null &&
			incomingAmountKopecks !== targetContext.amountKopecks
		) {
			if (logWarn) {
				logWarn({ operationId, expected: targetContext.amountKopecks, received: incomingAmountKopecks }, "[SbpWebhook] Amount mismatch detected");
			}
			// P2-1 (S03): never overwrite the registered amount and never settle a
			// contradicting webhook. Log + dispute status for operator review.
			if (lockedSberTx) {
				await tx
					.update(sberbankTransactions)
					.set({ status: "dispute", updatedAt: new Date() })
					.where(eq(sberbankTransactions.id, lockedSberTx.id));
			}
			return {
				statusCode: 400,
				body: { error: "AmountMismatch", message: "Сумма в уведомлении СБП не совпадает с суммой зарегистрированной операции. Операция помечена как dispute." },
			};
		}

		const operation = String(payload.operation ?? "").toLowerCase();
		// P1-1 (S03): no default-to-success. An HMAC-valid webhook without a
		// recognizable status must never be treated as a PAID settlement.
		const rawStatus = String(payload.status ?? payload.operation ?? "").toLowerCase();

		if (operation === "refunded" || operation === "refund" || rawStatus === "refunded" || rawStatus === "refund") {
			return await handleSbpWebhookRefund({ tx, orgId, lockedSberTx, lockedPayment });
		}

		const isSuccess = ["deposited", "paid", "success", "accepted", "2"].includes(rawStatus) || ["deposited", "paid"].includes(operation);
		if (isSuccess) {
			return await handleSbpWebhookSuccess({
				tx,
				orgId,
				operationId,
				mutationId,
				targetContext,
				payload,
				incomingAmountKopecks,
				lockedSberTx,
				lockedPayment,
			});
		}

		// Unknown/truncated webhook payload: fail honestly (never a fake success).
		if (logWarn) {
			logWarn({ operationId, rawStatus, operation }, "[SbpWebhook] Unrecognized webhook status; treating as non-success");
		}



		const currentTxStatus = lockedSberTx?.status?.toLowerCase();
		if (
			currentTxStatus === "refunded" ||
			currentTxStatus === "reversed" ||
			lockedPayment?.status === "refunded"
		) {
			return {
				statusCode: 200,
				body: {
					success: true,
					processed: false,
					reason: "already_refunded",
					status: "REFUNDED",
					paymentId: lockedPayment?.id ?? undefined,
				},
			};
		}

		if (lockedSberTx && lockedSberTx.status !== "success") {
			await tx
				.update(sberbankTransactions)
				.set({ status: "failed", updatedAt: new Date() })
				.where(eq(sberbankTransactions.id, lockedSberTx.id));
		}

		return {
			statusCode: 200,
			body: { success: true, processed: true, status: "FAILED" },
		};
	});
}
