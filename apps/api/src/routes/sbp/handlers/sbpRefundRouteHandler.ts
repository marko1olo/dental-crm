import { and, eq, or } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import { payments, sberbankTransactions } from "../../../db/schema.js";
import { requireResolvedOrganizationId } from "../../../security/tenantContext.js";
import { createSbpBankAdapter } from "../../../services/sbp/sbpBankAdapters.js";
import { extractIdempotencyKey, isValidUuid } from "../../../utils/httpIdempotency.js";

const sbpRefundBodySchema = z
	.object({
		provider: z.enum(["tbank", "sber", "tochka"]).optional(),
		baseUrl: z.string().url().optional(),
		refundAmountKopecks: z.number().int().positive().optional(),
		reason: z.string().max(240).optional(),
		originalTrxId: z.string().max(128).optional(),
	})
	.strict();

export async function handleRefundSbpQr(
	request: FastifyRequest<{ Params: { id: string } }>,
	reply: FastifyReply,
): Promise<void> {
	const orgId = await requireResolvedOrganizationId(
		request,
		reply,
		"refund SBP payment",
	);
	if (reply.sent || !orgId) return;

	const idempotencyKey = extractIdempotencyKey(request);
	if (!idempotencyKey || !isValidUuid(idempotencyKey)) {
		return reply.code(400).send({
			error: "IdempotencyKeyRequired",
			message: "Для возврата СБП обязателен заголовок Idempotency-Key (UUID).",
		});
	}

	const operationId = request.params?.id?.trim();
	if (!operationId) {
		return reply.code(400).send({
			error: "MissingOperationId",
			message: "Идентификатор операции СБП не указан.",
		});
	}

	const parsed = sbpRefundBodySchema.safeParse(request.body ?? {});
	if (!parsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректные параметры возврата СБП.",
			issues: parsed.error.issues,
		});
	}

	const lookup = await withTenantReadCtx(orgId, async (tx) => {
		const [pay] = await tx
			.select()
			.from(payments)
			.where(
				and(
					eq(payments.organizationId, orgId),
					or(
						eq(payments.clientMutationId, `sbp:${operationId}`),
						eq(payments.clientMutationId, operationId),
					),
				),
			)
			.limit(1);
		const [sberTx] = await tx
			.select()
			.from(sberbankTransactions)
			.where(
				and(
					eq(sberbankTransactions.organizationId, orgId),
					eq(sberbankTransactions.orderId, operationId),
				),
			)
			.limit(1);
		return { pay: pay ?? null, sberTx: sberTx ?? null };
	});

	if (!lookup.pay && !lookup.sberTx) {
		return reply.code(404).send({
			error: "PaymentNotFound",
			message: `Операция СБП '${operationId}' не найдена.`,
		});
	}

	const rawFallbackKop = BigInt(lookup.pay?.amountKopecks ?? lookup.sberTx?.amountKopecks ?? 0n);
	const absFallbackKop = rawFallbackKop < 0n ? -rawFallbackKop : rawFallbackKop;
	const refundAmountKopecks =
		parsed.data.refundAmountKopecks ?? Number(absFallbackKop);

	let providerResult: {
		provider: string;
		refundId: string;
		status: string;
		refundAmountKopecks: number;
		message: string;
	} = {
		provider: parsed.data.provider ?? "stub_manual",
		refundId: idempotencyKey,
		status: "completed",
		refundAmountKopecks,
		message: "Возврат СБП проведён",
	};

	const bankEndpoint = parsed.data.baseUrl || process.env.SBP_BANK_BASE_URL;
	if (parsed.data.provider && bankEndpoint) {
		const adapter = createSbpBankAdapter({
			provider: parsed.data.provider,
			baseUrl: bankEndpoint,
			terminalKey: process.env.TBANK_TERMINAL_KEY,
			secretPassword: process.env.TBANK_TERMINAL_PASSWORD,
			bearerToken: process.env.SBP_API_TOKEN,
		});
		providerResult = await adapter.createRefund({
			organizationId: orgId,
			qrcId: operationId,
			providerOrderId: operationId,
			originalTrxId: parsed.data.originalTrxId || operationId,
			refundAmountKopecks,
			reason: parsed.data.reason,
			idempotencyKey,
		});
	}

	await withTenantWriteCtx(orgId, async (tx) => {
		if (lookup.pay) {
			await tx
				.update(payments)
				.set({
					status: "refunded",
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(payments.id, lookup.pay.id),
						eq(payments.organizationId, orgId),
					),
				);
		}
		if (lookup.sberTx) {
			await tx
				.update(sberbankTransactions)
				.set({
					status: "REFUNDED",
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(sberbankTransactions.id, lookup.sberTx.id),
						eq(sberbankTransactions.organizationId, orgId),
					),
				);
		}
	});

	return reply.code(200).send({
		success: true,
		operationId,
		...providerResult,
	});
}
