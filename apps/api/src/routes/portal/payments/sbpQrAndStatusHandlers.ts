import {
	formatShortEntityCode,
	generateUuidV7,
	kopecksToRubles,
	rublesToKopecks,
} from "@dental/shared";
import { and, desc, eq, like, or, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { toSafeKopecksNumber } from "../../../core/safeJson.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import {
	organizations,
	patientInvoices,
	sberbankTransactions,
} from "../../../db/schema.js";
import { resolveAcquiringFiscalTaxationInTx } from "../../sberbankRoutes/fiscalTaxation.js";
import { extractPortalPatient } from "../portalAuthStore.js";
import { generateDeterministicQrSvg } from "../portalUtils.js";
import {
	buildAvailablePortalSbpBanks,
	buildPortalSbpNspkPayload,
	deriveDeterministicSbpOrderId,
	extractBankRequisites,
	isPortalSbpTxConfirmedStatus,
	readHeaderString,
	resolveInvoiceTotalKopecks,
} from "../portalPaymentsHelpers.js";
import { createSbpQrBodySchema, paymentStatusQuerySchema } from "../types.js";
import { computeInvoiceNetPaidKopecks } from "./portalPaymentQueries.js";

/**
 * 11. Create Dynamic SBP QR Code for Stage/Invoice Payment (Protected)
 */
export async function handleCreateSbpQr(
	request: FastifyRequest,
	reply: FastifyReply,
) {
	const auth = await extractPortalPatient(request);
	if (!auth) {
		reply.status(401);
		return { error: "Unauthorized" };
	}

	const idempotencyKey =
		readHeaderString(request.headers["idempotency-key"]) ??
		readHeaderString(request.headers["x-idempotency-key"]);

	const parsedBody = createSbpQrBodySchema.safeParse(request.body ?? {});
	if (!parsedBody.success) {
		reply.status(400);
		return {
			error: "ValidationError",
			message: "Некорректные параметры создания СБП-платежа.",
			details: parsedBody.error.format(),
		};
	}

	const invoiceId = parsedBody.data.invoiceId?.trim() ?? "";
	const stageId = parsedBody.data.stageId?.trim() ?? "";
	const explicitAmount = parsedBody.data.amountRub;

	return withTenantWriteCtx(auth.organizationId, async (tx) => {
		let amountRub = explicitAmount || 0;
		let resolvedInvoiceKopecks = 0;
		let resolvedClinicId: string | null = null;
		let invoiceNumber = `СЧ-${formatShortEntityCode(generateUuidV7(), 8)}`;

		if (invoiceId) {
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
				reply.status(404);
				return {
					error: "InvoiceNotFound",
					message: "Счёт на оплату не найден в клинике или не принадлежит пациенту.",
				};
			}

			if (inv.status === "paid" || inv.status === "voided" || inv.status === "cancelled") {
				reply.status(409);
				return {
					error: "InvoiceAlreadyPaidOrClosed",
					message: "Счёт уже оплачен или аннулирован.",
				};
			}

			resolvedClinicId = inv.clinicId ?? null;
			invoiceNumber = `СЧ-${formatShortEntityCode(inv.id, 8)}`;
			const invAmtKop = resolveInvoiceTotalKopecks(inv);
			const alreadyPaidKop = await computeInvoiceNetPaidKopecks(tx, auth.organizationId, inv.id);
			const remainingInvoiceKop = Math.max(0, invAmtKop - alreadyPaidKop);
			if (remainingInvoiceKop <= 0) {
				reply.status(409);
				return {
					error: "InvoiceAlreadyPaid",
					message: "Счёт уже оплачен полностью.",
				};
			}
			resolvedInvoiceKopecks = remainingInvoiceKop;
			amountRub = explicitAmount !== undefined ? explicitAmount : kopecksToRubles(remainingInvoiceKop);
			const requestedKop = rublesToKopecks(amountRub);
			if (requestedKop > remainingInvoiceKop) {
				reply.status(400);
				return {
					error: "OverpaymentNotAllowed",
					message: "Сумма платежа превышает остаток по счёту.",
				};
			}
		}

		if (amountRub <= 0) {
			reply.status(400);
			return {
				error: "InvalidAmount",
				message: "Сумма к оплате должна быть положительным числом.",
			};
		}

		const [org] = await tx
			.select({
				name: organizations.name,
				inn: organizations.inn,
				kpp: organizations.kpp,
				ogrn: organizations.ogrn,
				bankDetails: organizations.bankDetails,
			})
			.from(organizations)
			.where(eq(organizations.id, auth.organizationId))
			.limit(1);

		// [DEF-PORTAL-05] Проверка реальных банковских реквизитов организации (защита от хардкодных тестовых счетов)
		const requisites = extractBankRequisites(org?.bankDetails);
		const recipientAccount = requisites.account;
		const bankBic = requisites.bic;

		if (!recipientAccount || !bankBic) {
			reply.status(422);
			return {
				error: "PAYMENT_REQUISITES_UNAVAILABLE",
				message: "Банковские реквизиты клиники для приёма платежей через СБП не настроены. Обратитесь к администратору клиники.",
			};
		}

		const recipientLegalName = org?.name?.trim() ?? "";
		const recipientInn = org?.inn || "";

		const amountKopecks =
			explicitAmount === undefined && resolvedInvoiceKopecks > 0
				? resolvedInvoiceKopecks
				: rublesToKopecks(amountRub);
		const deterministicQrId = idempotencyKey
			? deriveDeterministicSbpOrderId(idempotencyKey)
			: undefined;

		// Idempotency serialization lock + lookup: reuse existing SBP QR row on retry
		let existingTx: typeof sberbankTransactions.$inferSelect | undefined;
		if (deterministicQrId && idempotencyKey) {
			if (typeof tx.execute === "function") {
				await tx.execute(
					sql`SELECT pg_advisory_xact_lock(hashtext(${`${auth.organizationId}:portal-sbp-qr:${idempotencyKey}`}))`,
				);
			}
			const [found] = await tx
				.select()
				.from(sberbankTransactions)
				.where(
					and(
						eq(sberbankTransactions.organizationId, auth.organizationId),
						eq(sberbankTransactions.patientId, auth.patientId),
						or(
							eq(sberbankTransactions.orderId, deterministicQrId),
							eq(sberbankTransactions.orderId, idempotencyKey),
						),
					),
				)
				.limit(1);
			existingTx = found;
		}
		if (!existingTx && invoiceId) {
			const [foundByInv] = await tx
				.select()
				.from(sberbankTransactions)
				.where(
					and(
						eq(sberbankTransactions.organizationId, auth.organizationId),
						eq(sberbankTransactions.patientId, auth.patientId),
						eq(sberbankTransactions.invoiceId, invoiceId),
						eq(sberbankTransactions.status, "WAITING_FOR_CARD"),
						eq(sberbankTransactions.amountKopecks, BigInt(amountKopecks)),
						like(sberbankTransactions.orderId, "SBPA%"),
					),
				)
				.orderBy(desc(sberbankTransactions.createdAt))
				.limit(1);
			existingTx = foundByInv;
		}

		const SBP_QR_TTL_MS = 72 * 3600 * 1000;
		const nowMs = Date.now();
		let expiredReused = false;
		let qrId: string;
		let expiresAtMs = nowMs + SBP_QR_TTL_MS;

		if (existingTx) {
			const createdMs = existingTx.createdAt ? existingTx.createdAt.getTime() : 0;
			const isExpired = createdMs <= 0 || nowMs - createdMs >= SBP_QR_TTL_MS;
			if (isExpired) {
				expiredReused = true;
				await tx
					.update(sberbankTransactions)
					.set({ status: "expired", updatedAt: new Date(nowMs) })
					.where(
						and(
							eq(sberbankTransactions.id, existingTx.id),
							eq(sberbankTransactions.organizationId, auth.organizationId),
						),
					);
				existingTx = undefined;
			}
		}

		if (existingTx) {
			qrId = existingTx.orderId;
			expiresAtMs = existingTx.createdAt.getTime() + SBP_QR_TTL_MS;
			reply.header("idempotency-replayed", "true");
		} else {
			qrId =
				deterministicQrId && !expiredReused
					? deterministicQrId
					: `SBPA${generateUuidV7().replace(/-/g, "").toUpperCase()}`;

			await tx.insert(sberbankTransactions).values({
				organizationId: auth.organizationId,
				patientId: auth.patientId,
				invoiceId: invoiceId || null,
				orderId: qrId,
				amountKopecks: BigInt(amountKopecks),
				status: "WAITING_FOR_CARD",
			});
		}

		if (idempotencyKey) {
			reply.header("X-Idempotency-Key", idempotencyKey);
		}

		const sbpTaxation = await resolveAcquiringFiscalTaxationInTx(
			tx,
			auth.organizationId,
			resolvedClinicId,
		);
		const sbpNspkPayloadString = buildPortalSbpNspkPayload({
			qrId,
			amountKopecks,
			sbpBankId: requisites.sbpBankId,
			bic: bankBic,
		});
		const qrSvg = generateDeterministicQrSvg(sbpNspkPayloadString, 180);
		const expiresAt = new Date(expiresAtMs).toISOString();

		const sbpPayload = {
			qrId,
			...(invoiceId ? { invoiceId } : {}),
			...(stageId ? { stageId } : {}),
			invoiceNumber,
			amountRub,
			amountKopecks,
			recipientLegalName,
			recipientInn,
			recipientAccount,
			bankBic,
			paymentPurpose: `Оплата стоматологических услуг по счету № ${invoiceNumber} (${sbpTaxation.vatLabelRu})`,
			sbpNspkPayloadString,
			qrSvg,
			qrMode: "static_requisites" as const,
			isDynamicBankQr: false,
			expiresAtIso: expiresAt,
			availableBanks: buildAvailablePortalSbpBanks(qrId, sbpNspkPayloadString),
		};

		return { success: true, sbpPayload };
	});
}

/**
 * 13. Get Payment / Invoice Status (Protected)
 */
export async function handleGetPaymentStatus(
	request: FastifyRequest,
	reply: FastifyReply,
) {
	const auth = await extractPortalPatient(request);
	if (!auth) {
		reply.status(401);
		return { error: "Unauthorized" };
	}

	const parsedQuery = paymentStatusQuerySchema.safeParse(request.query ?? {});
	if (!parsedQuery.success) {
		reply.status(400);
		return {
			error: "ValidationError",
			message: "Некорректные параметры запроса статуса оплаты.",
			details: parsedQuery.error.format(),
		};
	}

	const invoiceId = parsedQuery.data.invoiceId?.trim();
	const invoiceNumber = parsedQuery.data.invoiceNumber?.trim();

	return withTenantReadCtx(auth.organizationId, async (tx) => {
		let inv: typeof patientInvoices.$inferSelect | undefined;

		if (invoiceId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(invoiceId)) {
			const [found] = await tx
				.select()
				.from(patientInvoices)
				.where(and(eq(patientInvoices.id, invoiceId), eq(patientInvoices.organizationId, auth.organizationId), eq(patientInvoices.patientId, auth.patientId)))
				.limit(1);
			inv = found;
		}

		if (!inv && invoiceNumber) {
			const cleanId = invoiceNumber.replace(/^СЧ-/i, "").toLowerCase();
			const cleanHex = cleanId.replace(/-/g, "");
			if (cleanHex.length >= 8 && /^[0-9a-f-]+$/.test(cleanId)) {
				const isExactShortCode =
					/^[0-9a-f]{8}$/.test(cleanId) &&
					invoiceNumber === `СЧ-${cleanId.toUpperCase()}`;
				const candidates = await tx
					.select()
					.from(patientInvoices)
					.where(
						and(
							eq(patientInvoices.organizationId, auth.organizationId),
							eq(patientInvoices.patientId, auth.patientId),
							isExactShortCode
								? or(
										sql`starts_with(${patientInvoices.id}::text, ${cleanId})`,
										sql`right(replace(${patientInvoices.id}::text, '-', ''), 8) = ${cleanId}`,
									)
								: sql`starts_with(${patientInvoices.id}::text, ${cleanId})`,
						),
					)
					.orderBy(desc(patientInvoices.createdAt))
					.limit(5);
				inv = candidates.find(
					(i) =>
						i.id.toLowerCase() === cleanId ||
						`СЧ-${formatShortEntityCode(i.id, 8)}` === invoiceNumber ||
						i.id.toLowerCase().startsWith(cleanId),
				);
			}
		}

		if (!inv) {
			// Also check sberbankTransactions if invoice was registered via SBP QR
			const orderIdLookup = invoiceId || invoiceNumber;
			if (orderIdLookup) {
				const [txRow] = await tx
					.select()
					.from(sberbankTransactions)
					.where(and(eq(sberbankTransactions.organizationId, auth.organizationId), eq(sberbankTransactions.patientId, auth.patientId), eq(sberbankTransactions.orderId, orderIdLookup)))
					.limit(1);

				if (txRow) {
					const isSettled = isPortalSbpTxConfirmedStatus(txRow.status);
					const txAmountKop = toSafeKopecksNumber(txRow.amountKopecks);
					const paidAmountKopecks = isSettled ? txAmountKop : 0;
					return {
						success: true,
						status: isSettled ? "paid" : txRow.status.toLowerCase(),
						isPaid: isSettled,
						paidAmountKopecks,
						paidAmountRub: kopecksToRubles(paidAmountKopecks),
						paidAtIso: txRow.updatedAt?.toISOString() || null,
					};
				}
			}

			reply.status(404);
			return { error: "InvoiceNotFound", message: "Счёт на оплату не найден." };
		}

		const isPaid = inv.status === "paid";
		const invoiceTotalKop = resolveInvoiceTotalKopecks(inv);
		const netPaidKop = await computeInvoiceNetPaidKopecks(tx, auth.organizationId, inv.id);
		const paidAmountKopecks = isPaid
			? netPaidKop > 0
				? netPaidKop
				: invoiceTotalKop
			: netPaidKop;
		return {
			success: true,
			status: inv.status,
			isPaid,
			paidAmountKopecks,
			paidAmountRub: kopecksToRubles(paidAmountKopecks),
			paidAtIso: inv.paidAt?.toISOString() || null,
		};
	});
}
