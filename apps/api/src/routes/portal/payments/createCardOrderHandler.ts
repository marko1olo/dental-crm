import { createHash } from "node:crypto";
import {
	formatShortEntityCode,
	generateUuidV7,
	kopecksToRubles,
	rublesToKopecks,
} from "@dental/shared";
import { and, desc, eq, inArray, notLike, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { DenteApiContainer } from "../../../di/types.js";
import { withSavepoint, withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import { patientInvoices, sberbankTransactions } from "../../../db/schema.js";
import {
	AcquiringConfigError,
	AcquiringGatewayError,
	loadSberbankEcomAdapterForOrganization,
	SberbankEcomConfigError,
	type SberbankEcomAdapter,
} from "../../../services/acquiring/index.js";
import { resolveAcquiringOrderFiscalContextInTx } from "../../sberbankRoutes/fiscalTaxation.js";
import { resolveSberReturnUrl } from "../../sberbankRoutes/sberbankUtils.js";
import { extractPortalPatient } from "../portalAuthStore.js";
import { readHeaderString, resolveInvoiceTotalKopecks } from "../portalPaymentsHelpers.js";
import { createCardOrderBodySchema } from "../types.js";
import { computeInvoiceNetPaidKopecks } from "./portalPaymentQueries.js";

/**
 * 11b. Create Online Card Payment Order via Acquiring Gateway (Protected)
 */
export async function handleCreateCardOrder(
	request: FastifyRequest,
	reply: FastifyReply,
	container: DenteApiContainer | undefined,
) {
	const auth = await extractPortalPatient(request);
	if (!auth) {
		return reply.status(401).send({ error: "Unauthorized" });
	}

	const parsedBody = createCardOrderBodySchema.safeParse(request.body ?? {});
	if (!parsedBody.success) {
		return reply.status(400).send({
			error: "ValidationError",
			message: "Некорректные параметры создания оплаты картой.",
			details: parsedBody.error.format(),
		});
	}

	const invoiceId = parsedBody.data.invoiceId.trim();
	const explicitAmountRub = parsedBody.data.amountRub;
	const idempotencyKey =
		readHeaderString(request.headers["idempotency-key"]) ??
		readHeaderString(request.headers["x-idempotency-key"]);

	const invoiceCheck = await withTenantReadCtx(auth.organizationId, async (tx) => {
		const [inv] = await tx
			.select()
			.from(patientInvoices)
			.where(
				and(
					eq(patientInvoices.id, invoiceId),
					eq(patientInvoices.organizationId, auth.organizationId),
					eq(patientInvoices.patientId, auth.patientId),
				),
			)
			.limit(1);

		if (!inv) {
			return { ok: false as const, status: 404 as const, error: "InvoiceNotFound", message: "Счёт на оплату не найден." };
		}
		if (inv.status === "paid" || inv.status === "voided" || inv.status === "cancelled") {
			return { ok: false as const, status: 409 as const, error: "InvoiceAlreadyPaid", message: "Счёт уже оплачен или аннулирован." };
		}
		const invTotalKop = resolveInvoiceTotalKopecks(inv);
		const alreadyPaidKop = await computeInvoiceNetPaidKopecks(tx, auth.organizationId, inv.id);
		const remainingInvoiceKop = Math.max(0, invTotalKop - alreadyPaidKop);
		if (remainingInvoiceKop <= 0) {
			return {
				ok: false as const,
				status: 409 as const,
				error: "InvoiceAlreadyPaid",
				message: "Счёт уже оплачен полностью.",
			};
		}

		let amountKopecks: number;
		if (explicitAmountRub !== undefined) {
			const requestedKop = rublesToKopecks(explicitAmountRub);
			if (!Number.isSafeInteger(requestedKop) || requestedKop <= 0) {
				return {
					ok: false as const,
					status: 400 as const,
					error: "InvalidAmount",
					message: "Сумма к оплате должна быть больше нуля.",
				};
			}
			if (requestedKop > remainingInvoiceKop) {
				return {
					ok: false as const,
					status: 400 as const,
					error: "OverpaymentNotAllowed",
					message: "Сумма платежа превышает остаток по счёту.",
				};
			}
			amountKopecks = requestedKop;
		} else {
			amountKopecks = remainingInvoiceKop;
		}

		if (!Number.isSafeInteger(amountKopecks) || amountKopecks <= 0) {
			return {
				ok: false as const,
				status: 400 as const,
				error: "InvalidAmount",
				message: "Сумма к оплате должна быть больше нуля.",
			};
		}
		const [existingOpenCardTx] = await tx
			.select({ orderId: sberbankTransactions.orderId })
			.from(sberbankTransactions)
			.where(
				and(
					eq(sberbankTransactions.organizationId, auth.organizationId),
					eq(sberbankTransactions.patientId, auth.patientId),
					eq(sberbankTransactions.invoiceId, inv.id),
					inArray(sberbankTransactions.status, ["WAITING_FOR_CARD", "creating", "pending"]),
					eq(sberbankTransactions.amountKopecks, BigInt(amountKopecks)),
					notLike(sberbankTransactions.orderId, "SBPA%"),
				),
			)
			.orderBy(desc(sberbankTransactions.createdAt))
			.limit(1);
		if (existingOpenCardTx) {
			return {
				ok: false as const,
				status: 409 as const,
				error: "CardOrderAlreadyPending",
				message:
					"Ссылка на оплату картой для этого счёта уже создана. Завершите оплату по открытой ссылке или оплатите через СБП.",
				orderId: existingOpenCardTx.orderId,
			};
		}

		const fiscalCtx = await resolveAcquiringOrderFiscalContextInTx(tx, {
			organizationId: auth.organizationId,
			clinicId: inv.clinicId ?? null,
			invoiceId: inv.id,
			patientId: auth.patientId,
			amountKopecks: BigInt(amountKopecks),
		});
		if (!fiscalCtx.ok) {
			return {
				ok: false as const,
				status: fiscalCtx.status,
				error: fiscalCtx.error,
				message: fiscalCtx.message,
			};
		}
		return { ok: true as const, invoice: inv, amountKopecks, fiscalCtx };
	});

	if (!invoiceCheck.ok) {
		return reply.status(invoiceCheck.status).send({
			error: invoiceCheck.error,
			message: invoiceCheck.message,
			...("orderId" in invoiceCheck && invoiceCheck.orderId
				? { orderId: invoiceCheck.orderId }
				: {}),
		});
	}

	const returnUrl = resolveSberReturnUrl(
		typeof request.headers.origin === "string" ? request.headers.origin : undefined,
		container
			? { allowLocalhostFallback: container.policies.allowSberLocalhostReturnUrl }
			: undefined,
	);
	if (!returnUrl) {
		return reply.status(500).send({
			error: "ReturnUrlNotConfigured",
			message: "Не настроен безопасный адрес возврата для платёжной формы.",
		});
	}

	let client: SberbankEcomAdapter;
	try {
		client = await loadSberbankEcomAdapterForOrganization(auth.organizationId);
	} catch (err) {
		if (err instanceof AcquiringConfigError || err instanceof SberbankEcomConfigError) {
			return reply.status(501).send({
				error: "PaymentGatewayNotConfigured",
				message: "Интернет-эквайринг для оплаты картой не подключён. Доступна оплата по СБП.",
			});
		}
		if (err instanceof AcquiringGatewayError && err.code === "ACQUIRING_SECRET_DECRYPT_FAILED") {
			request.log.error(
				{ err, organizationId: auth.organizationId, invoiceId: invoiceCheck.invoice.id },
				"Acquiring secret decryption failed during card order creation",
			);
			return reply.status(500).send({
				error: "ACQUIRING_SECRET_DECRYPT_FAILED",
				message: "Не удалось расшифровать ключ эквайринга из хранилища клиники. Сохраните его заново в настройках.",
			});
		}
		throw err;
	}

	const orderNumber = idempotencyKey
		? `CARD-${createHash("sha256").update(idempotencyKey).digest("hex").slice(0, 20).toUpperCase()}`
		: `CARD-${formatShortEntityCode(invoiceCheck.invoice.id, 8)}-${formatShortEntityCode(generateUuidV7(), 10)}`;

	// Atomically reserve a pending card-order row BEFORE contacting the acquiring gateway
	// so concurrent double-clicks cannot spawn two bank orders or create a sberTx=null window.
	const reservation = await withTenantWriteCtx(auth.organizationId, async (tx) => {
		if (typeof tx.execute === "function") {
			await tx.execute(
				sql`SELECT pg_advisory_xact_lock(hashtext(${auth.organizationId}), hashtext(${`portal_card_order:${invoiceCheck.invoice.id}`}))`,
			);
		}
		const [existingOpen] = await tx
			.select({ orderId: sberbankTransactions.orderId })
			.from(sberbankTransactions)
			.where(
				and(
					eq(sberbankTransactions.organizationId, auth.organizationId),
					eq(sberbankTransactions.patientId, auth.patientId),
					eq(sberbankTransactions.invoiceId, invoiceCheck.invoice.id),
					inArray(sberbankTransactions.status, ["WAITING_FOR_CARD", "creating", "pending"]),
					eq(sberbankTransactions.amountKopecks, BigInt(invoiceCheck.amountKopecks)),
					notLike(sberbankTransactions.orderId, "SBPA%"),
				),
			)
			.orderBy(desc(sberbankTransactions.createdAt))
			.limit(1);
		if (existingOpen) {
			return { ok: false as const, orderId: existingOpen.orderId };
		}

		const reservationOrderId = `CREATING-${generateUuidV7()}`;
		const [created] = await tx
			.insert(sberbankTransactions)
			.values({
				organizationId: auth.organizationId,
				patientId: auth.patientId,
				invoiceId: invoiceCheck.invoice.id,
				visitId: invoiceCheck.invoice.visitId ?? null,
				orderId: reservationOrderId,
				amountKopecks: BigInt(invoiceCheck.amountKopecks),
				status: "creating",
			})
			.returning({ id: sberbankTransactions.id });
		if (!created) {
			throw new Error("Failed to reserve card order row");
		}
		return { ok: true as const, reservationId: created.id };
	});

	if (!reservation.ok) {
		return reply.status(409).send({
			error: "CardOrderAlreadyPending",
			message:
				"Ссылка на оплату картой для этого счёта уже создана. Завершите оплату по открытой ссылке или оплатите через СБП.",
			orderId: reservation.orderId,
		});
	}

	const releaseReservation = async () => {
		try {
			await withTenantWriteCtx(auth.organizationId, async (tx) => {
				await tx
					.delete(sberbankTransactions)
					.where(
						and(
							eq(sberbankTransactions.id, reservation.reservationId),
							eq(sberbankTransactions.organizationId, auth.organizationId),
							eq(sberbankTransactions.status, "creating"),
						),
					);
			});
		} catch (cleanupErr) {
			request.log.warn(
				{ err: cleanupErr, organizationId: auth.organizationId, reservationId: reservation.reservationId },
				"Failed to release creating card order reservation row",
			);
		}
	};

	let orderId: string;
	let formUrl: string;
	try {
		const reg = await client.createPaymentLink({
			organizationId: auth.organizationId,
			patientId: auth.patientId,
			invoiceId: invoiceCheck.invoice.id,
			idempotencyKeyUuidV7: idempotencyKey ?? generateUuidV7(),
			orderNumber,
			amountKopecks: BigInt(invoiceCheck.amountKopecks),
			currencyCode: invoiceCheck.fiscalCtx.currencyCode,
			fiscalizationOwner: invoiceCheck.fiscalCtx.fiscalizationOwner,
			taxSystem: invoiceCheck.fiscalCtx.taxSystem,
			description: `Оплата счёта № ${formatShortEntityCode(invoiceCheck.invoice.id, 8)}`,
			returnUrl,
			receiptLines: invoiceCheck.fiscalCtx.receiptLines,
			...(invoiceCheck.fiscalCtx.customerEmail
				? { customerEmail: invoiceCheck.fiscalCtx.customerEmail }
				: {}),
			...(invoiceCheck.fiscalCtx.customerPhone
				? { customerPhone: invoiceCheck.fiscalCtx.customerPhone }
				: {}),
		});
		orderId = reg.providerPaymentId;
		formUrl = reg.confirmationUrl;
	} catch (err) {
		await releaseReservation();
		if (err instanceof AcquiringGatewayError) {
			request.log.error(
				{ err, organizationId: auth.organizationId, invoiceId: invoiceCheck.invoice.id },
				"Sberbank createPaymentLink rejected payment registration",
			);
			return reply.status(502).send({
				error: "PaymentGatewayError",
				message: "Платёжный шлюз отклонил регистрацию оплаты. Сумма по счёту не списана — оплатите по СБП или нажмите «Повторить».",
			});
		}
		throw err;
	}
	if (!orderId || !formUrl) {
		await releaseReservation();
		return reply.status(502).send({
			error: "PaymentGatewayError",
			message: "Платёжный шлюз не вернул ссылку на форму оплаты.",
		});
	}

	await withTenantWriteCtx(auth.organizationId, async (tx) => {
		try {
			await withSavepoint(tx, async (spTx) => {
				await spTx
					.update(sberbankTransactions)
					.set({
						orderId,
						status: "WAITING_FOR_CARD",
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(sberbankTransactions.id, reservation.reservationId),
							eq(sberbankTransactions.organizationId, auth.organizationId),
						),
					);
			});
		} catch (updateErr) {
			const code =
				updateErr !== null && typeof updateErr === "object"
					? Reflect.get(updateErr, "code")
					: undefined;
			const cause =
				updateErr !== null && typeof updateErr === "object"
					? Reflect.get(updateErr, "cause")
					: undefined;
			const causeCode =
				cause !== null && typeof cause === "object" ? Reflect.get(cause, "code") : undefined;
			if (code === "23505" || causeCode === "23505") {
				await tx
					.delete(sberbankTransactions)
					.where(
						and(
							eq(sberbankTransactions.id, reservation.reservationId),
							eq(sberbankTransactions.organizationId, auth.organizationId),
							eq(sberbankTransactions.status, "creating"),
						),
					);
				return;
			}
			throw updateErr;
		}
	});

	return reply.status(200).send({
		success: true,
		orderId,
		formUrl,
		amountKopecks: invoiceCheck.amountKopecks,
		amountRub: kopecksToRubles(invoiceCheck.amountKopecks),
	});
}
