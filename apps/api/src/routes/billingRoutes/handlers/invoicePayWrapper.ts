import { kopecksToRubles, rublesToKopecks, sumPaymentFlowBigInt } from "@dental/shared";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { TenantDb } from "../../../db/client.js";
import { requireResolvedOrganizationId } from "../../../security/tenantContext.js";
import { withTenantReadCtx } from "../../../db/rls.js";
import { installmentContracts, patientInvoices, payments } from "../../../db/schema.js";
import { handleCreatePayment } from "./paymentCreateHandler.js";
import { bigintToSafeKopecks } from "../invoiceBalanceReconciler.js";

const invoicePayParamsSchema = z
	.object({
		id: z.string().uuid("Некорректный идентификатор счёта (ожидается UUID)."),
	})
	.strict();

const invoicePayBodySchema = z.record(z.unknown());

export async function invoicePayHandler(
	request: FastifyRequest,
	reply: FastifyReply,
	externalCtx?: { organizationId: string; tx: TenantDb },
) {
	const paramsParsed = invoicePayParamsSchema.safeParse(request.params);
	if (!paramsParsed.success) {
		return reply.code(400).send({
			error: "BillingValidationError",
			message: "Некорректный идентификатор счёта (ожидается UUID).",
		});
	}
	const invoiceId = paramsParsed.data.id;
	const parsedBody =
		request.body && typeof request.body === "object" && !Array.isArray(request.body)
			? invoicePayBodySchema.safeParse(request.body)
			: null;
	const body: Record<string, unknown> = parsedBody?.success ? parsedBody.data : {};
	const idemHeader = request.headers["idempotency-key"];
	const xIdemHeader = request.headers["x-idempotency-key"];
	const rawMutationId =
		typeof body.clientMutationId === "string" && body.clientMutationId.trim()
			? body.clientMutationId.trim()
			: typeof idemHeader === "string" && idemHeader.trim()
				? idemHeader.trim()
				: typeof xIdemHeader === "string" && xIdemHeader.trim()
					? xIdemHeader.trim()
					: null;

	if (!rawMutationId) {
		return reply.code(400).send({
			error: "IdempotencyKeyRequired",
			message:
				"Для проведения оплаты счёта обязателен уникальный ключ идемпотентности (заголовок Idempotency-Key или поле clientMutationId).",
		});
	}
	const mutationId = rawMutationId;
	const orgId =
		externalCtx?.organizationId ??
		(await requireResolvedOrganizationId(
			request,
			reply,
			"billing invoice payment",
		));
	if (reply.sent || !orgId) return reply;

	let patientId = body.patientId;
	let amountKopecks =
		typeof body.amountKopecks === "number" &&
		Number.isFinite(body.amountKopecks) &&
		Number.isInteger(body.amountKopecks) &&
		body.amountKopecks >= 0
			? body.amountKopecks
			: undefined;
	let amountRub =
		body.amountRub !== undefined
			? body.amountRub
			: amountKopecks !== undefined
				? kopecksToRubles(amountKopecks)
				: undefined;

	if (!patientId || (amountRub === undefined && amountKopecks === undefined)) {
		const resolveInvoice = async (tx: TenantDb) => {
			const [invRow] = await tx
				.select({
					id: patientInvoices.id,
					totalPriceKopecks: patientInvoices.totalPriceKopecks,
					visitId: patientInvoices.visitId,
					patientId: patientInvoices.patientId,
				})
				.from(patientInvoices)
				.where(
					and(
						eq(patientInvoices.organizationId, orgId),
						eq(patientInvoices.id, invoiceId),
					),
				)
				.limit(1);
			if (!invRow) return null;

			const totalKop = BigInt(invRow.totalPriceKopecks ?? 0n);

			let useLegacyVisitFallback = false;
			if (invRow.visitId) {
				const [cntRow] = await tx
					.select({ cnt: sql<number>`count(*)::int` })
					.from(patientInvoices)
					.where(
						and(
							eq(patientInvoices.organizationId, orgId),
							eq(patientInvoices.visitId, invRow.visitId),
						),
					);
				useLegacyVisitFallback = (cntRow?.cnt ?? 0) === 1;
			}

			const linkedContracts = await tx
				.select({ id: installmentContracts.id })
				.from(installmentContracts)
				.where(
					and(
						eq(installmentContracts.organizationId, orgId),
						eq(installmentContracts.patientId, invRow.patientId),
						sql`${installmentContracts.notes} like ${`%[invoice:${invRow.id}]%`}`,
					),
				);
			const linkedContractIds = linkedContracts.map((c) => c.id);

			const linkConditions = [eq(payments.documentId, invoiceId)];
			if (linkedContractIds.length > 0) {
				linkConditions.push(inArray(payments.documentId, linkedContractIds));
			}
			if (invRow.visitId && useLegacyVisitFallback) {
				const visitLegacyCond = and(eq(payments.visitId, invRow.visitId), isNull(payments.documentId));
				if (visitLegacyCond) {
					linkConditions.push(visitLegacyCond);
				}
			}

			const paidRows = await tx
				.select({
					amountKopecks: payments.amountKopecks,
					status: payments.status,
					fiscalReceipt: payments.fiscalReceipt,
				})
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, orgId),
						eq(payments.patientId, invRow.patientId),
						or(eq(payments.status, "paid"), eq(payments.status, "refunded")),
						linkConditions.length === 1 ? linkConditions[0] : or(...linkConditions),
					),
				);

			// SSOT: same canonical BigInt ledger math as invoiceBalanceReconciler —
			// in-place refunds (positive rows with status "refunded") contribute 0,
			// negative counter-entry rows deduct.
			const flowSummary = sumPaymentFlowBigInt(paidRows, "ledger");
			const netPaidKop = flowSummary.netKopecks > 0n ? flowSummary.netKopecks : 0n;
			const remainingKop = netPaidKop >= totalKop ? 0n : totalKop - netPaidKop;
			return {
				patientId: invRow.patientId,
				remainingKopecks: bigintToSafeKopecks(remainingKop),
			};
		};
		const resolved = externalCtx
			? await resolveInvoice(externalCtx.tx)
			: await withTenantReadCtx(orgId, resolveInvoice);

		if (resolved) {
			if (!patientId) patientId = resolved.patientId;
			if (amountKopecks === undefined && amountRub === undefined) {
				amountKopecks = resolved.remainingKopecks;
				amountRub = kopecksToRubles(resolved.remainingKopecks);
			}
		}
	}

	const paymentPayload: Record<string, unknown> = {
		...body,
		documentId: body.documentId || invoiceId,
		clientMutationId: mutationId,
		...(patientId ? { patientId } : {}),
		...(amountKopecks !== undefined ? { amountKopecks } : {}),
		...(amountRub !== undefined ? { amountRub } : {}),
	};
	return handleCreatePayment(request, reply, paymentPayload, externalCtx);
}
