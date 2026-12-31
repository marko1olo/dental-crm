import { and, asc, eq, or } from "drizzle-orm";
import { requireSafeKopecksNumber } from "../../core/safeJson.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import { payments, sberbankTransactions } from "../../db/schema.js";
import { acquireSberTxAdvisoryLock } from "../sberbankRoutes/sberbankUtils.js";
import { handleSbpWebhookRefund } from "./sbpWebhookRefund.js";
import { handleSbpWebhookSuccess } from "./sbpWebhookSuccess.js";
import type { ProcessSbpWebhookResult } from "./sbpWebhookTypes.js";
import type { SbpWebhookTargetContext } from "./types.js";

const TERMINAL_FAILURE_STATUSES = new Set([
	"failed",
	"rejected",
	"expired",
	"canceled",
	"cancelled",
	"declined",
	"rjct",
	"deadline_expired",
	"timeout",
]);

const INTERMEDIATE_PENDING_STATUSES = new Set([
	"pending",
	"created",
	"new",
	"processing",
	"in_progress",
	"wait",
	"waiting",
	"initiated",
	"authorized",
	"waiting_for_confirm",
	"waiting_for_client_confirm",
	"waiting_for_accept",
]);

const MAX_SAFE_KOPECKS_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

function parseStrictIncomingKopecks(raw: unknown): number | "invalid" {
	if (typeof raw === "number") {
		if (!Number.isSafeInteger(raw) || raw <= 0) return "invalid";
		return raw;
	}
	if (typeof raw === "bigint") {
		if (raw <= 0n || raw > MAX_SAFE_KOPECKS_BIGINT) return "invalid";
		return requireSafeKopecksNumber(raw, "sbp.webhook.amountKopecks");
	}
	if (typeof raw === "string") {
		const trimmed = raw.trim();
		if (!/^\d+$/.test(trimmed)) return "invalid";
		const parsedBig = BigInt(trimmed);
		if (parsedBig <= 0n || parsedBig > MAX_SAFE_KOPECKS_BIGINT) return "invalid";
		return requireSafeKopecksNumber(parsedBig, "sbp.webhook.amountKopecks");
	}
	return "invalid";
}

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
		const parsedIncoming =
			rawIncomingAmount !== null ? parseStrictIncomingKopecks(rawIncomingAmount) : null;

		if (parsedIncoming === "invalid") {
			return {
				statusCode: 400,
				body: {
					error: "InvalidAmount",
					message: "Сумма операции СБП должна быть положительным целым числом в копейках",
				},
			};
		}
		const incomingAmountKopecks = parsedIncoming;

		const operation = String(payload.operation ?? "").trim().toLowerCase();
		// P1-1 (S03): no default-to-success. An HMAC-valid webhook without a
		// recognizable status must never be treated as a PAID settlement.
		const rawStatus = String(payload.status ?? payload.operation ?? "").trim().toLowerCase();
		const isRefundEvent =
			operation === "refunded" ||
			operation === "refund" ||
			rawStatus === "refunded" ||
			rawStatus === "refund";

		if (isRefundEvent) {
			const rawRefundId =
				payload.refundId ?? payload.providerRefundId ?? payload.refund_id;
			const providerRefundId =
				typeof rawRefundId === "string" && rawRefundId.trim().length > 0
					? rawRefundId.trim()
					: undefined;
			return await handleSbpWebhookRefund({
				tx,
				orgId,
				lockedSberTx,
				lockedPayment,
				incomingAmountKopecks,
				providerRefundId,
			});
		}

		if (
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

		if (currentTxStatus === "success" || lockedPayment?.status === "paid") {
			return {
				statusCode: 200,
				body: {
					success: true,
					processed: false,
					reason: "already_processed",
					status: "PAID",
					paymentId: lockedPayment?.id ?? undefined,
				},
			};
		}

		const isTerminalFailure =
			TERMINAL_FAILURE_STATUSES.has(rawStatus) || TERMINAL_FAILURE_STATUSES.has(operation);
		if (isTerminalFailure) {
			if (lockedSberTx) {
				await tx
					.update(sberbankTransactions)
					.set({ status: "failed", updatedAt: new Date() })
					.where(eq(sberbankTransactions.id, lockedSberTx.id));
			}

			return {
				statusCode: 200,
				body: { success: true, processed: true, status: "FAILED" },
			};
		}

		const isIntermediate =
			INTERMEDIATE_PENDING_STATUSES.has(rawStatus) ||
			INTERMEDIATE_PENDING_STATUSES.has(operation);
		// Intermediate or unrecognized webhook status MUST NOT transition the transaction
		// to terminal "failed", otherwise a subsequent real "paid" webhook would be dropped!
		if (!isIntermediate && logWarn) {
			logWarn(
				{ operationId, rawStatus, operation },
				"[SbpWebhook] Unrecognized webhook status; leaving transaction pending for manual reconciliation",
			);
		}

		return {
			statusCode: 200,
			body: {
				success: true,
				processed: false,
				reason: isIntermediate ? "pending_intermediate" : "unrecognized_status",
				status: "PENDING",
			},
		};
	});
}
