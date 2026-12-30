/**
 * apps/api/src/routes/loyaltyModules/certificateRedemption.ts
 *
 * Statutory 54-FZ Gift Certificate Redemption & Journal Listing.
 * Mandate 8b Sweet Spot Architecture (<= 250 lines).
 */

import {
	isExpiredInClinicTimeZone,
	parseKopecks,
	kopecksToRubles,
	resolveExpirationCalendarYmdInClinicTz,
	resolveValidIanaTimeZone,
	type RedeemCertificateBody,
} from "@dental/shared";
import { and, asc, desc, eq, gte, inArray, sql } from "drizzle-orm";
import {
	isNotVoidedOrCancelledInvoicePaymentSql,
	paymentSignedFlowKopecksSql,
} from "../../db/paymentRefundSql.js";
import { withSavepoint, withTenantReadCtx, withTenantWriteCtx, type TenantDb } from "../../db/rls.js";
import { isNotSandboxPaymentSql } from "../../services/finance/trainingSandboxIsolation.js";
import { clinicTimeZone } from "../../services/reports/managerReports/timezone.js";
import {
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	fiscalReceiptQueue,
	giftCertificates,
	patientInvoices,
	payments,
} from "../../db/schema.js";
import {
	bigintToSafeKopecks,
	reconcileInvoiceBalanceInDb,
} from "../billingRoutes/invoiceBalanceReconciler.js";
import { isPgUniqueViolation, resolveCanonicalInvoiceTotalKop } from "./bonusRedemptionUtils.js";
import type { FormattedCertificateDto, RedeemCertificateResult } from "./certificateTypes.js";

async function buildCertificateRedeemReplay(
	tx: TenantDb,
	params: {
		orgId: string;
		cleanedSerial: string;
		invoiceId: string | null | undefined;
		fallbackInvoiceAmountRub: number | undefined;
		existingPayment: typeof payments.$inferSelect;
	},
): Promise<RedeemCertificateResult | null> {
	const [existingCert] = await tx
		.select()
		.from(giftCertificates)
		.where(
			and(
				eq(giftCertificates.organizationId, params.orgId),
				sql`REPLACE(REPLACE(${giftCertificates.serialNumber}, '-', ''), ' ', '') = ${params.cleanedSerial}`,
			),
		)
		.limit(1);
	if (!existingCert) return null;

	const existingRedeemedKop = Number(params.existingPayment.amountKopecks ?? 0);
	const existingRedeemedRub = kopecksToRubles(existingRedeemedKop);
	const currentBalKop = Number(existingCert.currentBalanceKopecks ?? 0);
	const currentBalRub = kopecksToRubles(currentBalKop);

	let remainingInvoiceKop = 0;
	const targetInvoiceId =
		params.invoiceId ??
		params.existingPayment.invoiceId ??
		params.existingPayment.documentId;
	if (targetInvoiceId) {
		const [inv] = await tx
			.select({
				totalPriceKopecks: patientInvoices.totalPriceKopecks,
			})
			.from(patientInvoices)
			.where(
				and(
					eq(patientInvoices.organizationId, params.orgId),
					eq(patientInvoices.id, targetInvoiceId),
				),
			)
			.limit(1);
		if (inv) {
			const invTotalKop = resolveCanonicalInvoiceTotalKop(inv);
			const [paidAgg] = await tx
				.select({
					netPaidKopecks: sql<string>`coalesce(sum(${paymentSignedFlowKopecksSql()}), 0)::bigint`,
				})
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, params.orgId),
						sql`coalesce(${payments.invoiceId}, ${payments.documentId}) = ${targetInvoiceId}`,
						inArray(payments.status, ["paid", "refunded"]),
						isNotSandboxPaymentSql(),
						isNotVoidedOrCancelledInvoicePaymentSql(params.orgId),
					),
				);
			const paidKopBig = BigInt(paidAgg?.netPaidKopecks ?? 0);
			const paidKop = bigintToSafeKopecks(paidKopBig > 0n ? paidKopBig : 0n);
			remainingInvoiceKop = Math.max(0, invTotalKop - paidKop);
		}
	} else {
		const invoiceAmountKop =
			params.fallbackInvoiceAmountRub !== undefined
				? parseKopecks(params.fallbackInvoiceAmountRub)
				: existingRedeemedKop;
		remainingInvoiceKop = Math.max(0, invoiceAmountKop - existingRedeemedKop);
	}

	return {
		success: true as const,
		replayed: true as const,
		certificateId: existingCert.id,
		serialNumber: existingCert.serialNumber,
		previousBalanceRub: kopecksToRubles(currentBalKop + existingRedeemedKop),
		redeemedAmountRub: existingRedeemedRub,
		newBalanceRub: currentBalRub,
		remainingInvoiceAmountRub: kopecksToRubles(remainingInvoiceKop),
		status: existingCert.status,
		paymentId: params.existingPayment.id,
		invoicePaid: remainingInvoiceKop <= 0,
		fiscal54FzSplit: {
			tag1215AdvanceOffsetKop: existingRedeemedKop,
			tag1081ElectronicKop: remainingInvoiceKop,
		},
	};
}

/**
 * Списание средств с подарочного сертификата в счет оплаты лечения.
 * Фискальный зачёт аванса по 54-ФЗ (тег 1215). Метод оплаты: "certificate".
 */
export async function executeRedeemGiftCertificate(
	orgId: string,
	data: RedeemCertificateBody,
	clientMutationId?: string | null | undefined,
	txClient?: TenantDb | undefined,
	asOfDate: Date = new Date(),
): Promise<RedeemCertificateResult> {
	const {
		serialNumber,
		invoiceId,
		invoiceAmountRub,
		amountToRedeemRub,
		amountKopecks,
		patientId,
		description,
	} = data;

	const cleaned = serialNumber.replace(/[\s-]/g, "");

	const execute = async (tx: TenantDb): Promise<RedeemCertificateResult> => {
		if (clientMutationId) {
			await tx.execute(
				sql`SELECT pg_advisory_xact_lock(hashtext(${orgId} || ':cert_redeem:' || ${clientMutationId}))`,
			);
			const [existingPayment] = await tx
				.select()
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, orgId),
						eq(payments.clientMutationId, clientMutationId),
					),
				)
				.orderBy(asc(payments.id))
				.limit(1)
				.for("update");

			if (existingPayment) {
				const replayed = await buildCertificateRedeemReplay(tx, {
					orgId,
					cleanedSerial: cleaned,
					invoiceId,
					fallbackInvoiceAmountRub: invoiceAmountRub,
					existingPayment,
				});
				if (replayed) return replayed;
			}
		}

		let lockedInvoice: {
			id: string;
			patientId: string;
			status: string;
			totalPriceKopecks: number | bigint | null;
		} | null = null;
		let serverInvoiceRemainingKop = 0;

		if (invoiceId) {
			const [inv] = await tx
				.select({
					id: patientInvoices.id,
					patientId: patientInvoices.patientId,
					status: patientInvoices.status,
					totalPriceKopecks: patientInvoices.totalPriceKopecks,
				})
				.from(patientInvoices)
				.where(
					and(
						eq(patientInvoices.organizationId, orgId),
						eq(patientInvoices.id, invoiceId),
					),
				)
				.orderBy(asc(patientInvoices.id))
				.for("update")
				.limit(1);

			if (!inv) {
				return { error: true, message: "Счёт не найден", code: 404 };
			}
			if (patientId && inv.patientId !== patientId) {
				return { error: true, message: "Счёт принадлежит другому пациенту", code: 403 };
			}
			if (
				inv.status === "paid" ||
				inv.status === "refunded" ||
				inv.status === "voided" ||
				inv.status === "cancelled"
			) {
				return { error: true, message: "Счёт уже оплачен или аннулирован", code: 409 };
			}
			lockedInvoice = inv;

			const invoiceTotalKop = resolveCanonicalInvoiceTotalKop(inv);
			const [paidAgg] = await tx
				.select({
					netPaidKopecks: sql<string>`coalesce(sum(${paymentSignedFlowKopecksSql()}), 0)::bigint`,
				})
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, orgId),
						sql`coalesce(${payments.invoiceId}, ${payments.documentId}) = ${invoiceId}`,
						inArray(payments.status, ["paid", "refunded"]),
						isNotSandboxPaymentSql(),
						isNotVoidedOrCancelledInvoicePaymentSql(orgId),
					),
				);
			const alreadyPaidKopBig = BigInt(paidAgg?.netPaidKopecks ?? 0);
			const alreadyPaidKop = bigintToSafeKopecks(
				alreadyPaidKopBig > 0n ? alreadyPaidKopBig : 0n,
			);
			serverInvoiceRemainingKop = Math.max(0, invoiceTotalKop - alreadyPaidKop);
			if (invoiceTotalKop > 0 && serverInvoiceRemainingKop <= 0) {
				return { error: true, message: "Счёт уже полностью оплачен", code: 409 };
			}
		}

		const [cert] = await tx
			.select()
			.from(giftCertificates)
			.where(
				and(
					eq(giftCertificates.organizationId, orgId),
					sql`REPLACE(REPLACE(${giftCertificates.serialNumber}, '-', ''), ' ', '') = ${cleaned}`,
				),
			)
			.orderBy(asc(giftCertificates.id))
			.limit(1)
			.for("update");

		if (!cert) {
			return { notFound: true, message: "Сертификат не найден" };
		}

		if (cert.status === "depleted") {
			return { error: true, message: "Баланс сертификата полностью исчерпан", code: 400 };
		}
		if (cert.status === "cancelled") {
			return { error: true, message: "Сертификат аннулирован администрацией клиники", code: 400 };
		}
		const clinicTz = resolveValidIanaTimeZone(await clinicTimeZone(orgId, tx));
		if (isExpiredInClinicTimeZone(cert.expiresAt, clinicTz, asOfDate)) {
			return {
				error: true,
				message: `Срок действия сертификата истек ${resolveExpirationCalendarYmdInClinicTz(cert.expiresAt, clinicTz)}`,
				code: 400,
			};
		}

		const currentBalanceKop = Number(cert.currentBalanceKopecks ?? 0);
		if (currentBalanceKop <= 0) {
			return { error: true, message: "Баланс сертификата равен 0 ₽", code: 400 };
		}

		const invoiceAmountKop = lockedInvoice
			? serverInvoiceRemainingKop
			: invoiceAmountRub !== undefined
				? parseKopecks(invoiceAmountRub)
				: 0;
		const requestedDeductionKop =
			amountKopecks !== undefined
				? amountKopecks
				: amountToRedeemRub !== undefined
					? parseKopecks(amountToRedeemRub)
					: (invoiceAmountKop > 0 ? invoiceAmountKop : currentBalanceKop);

		if (!Number.isFinite(requestedDeductionKop) || requestedDeductionKop <= 0) {
			return { error: true, message: "Сумма списания сертификата должна быть больше 0", code: 400 };
		}

		const targetPatientId =
			patientId ||
			lockedInvoice?.patientId ||
			cert.recipientPatientId ||
			cert.purchaserPatientId ||
			null;

		if (invoiceId && !targetPatientId) {
			return {
				error: true,
				message: "Не удалось определить пациента для проведения платежа по счёту",
				code: 400,
			};
		}

		const maxAllowedKop = invoiceAmountKop > 0 ? Math.min(currentBalanceKop, invoiceAmountKop) : currentBalanceKop;
		const redeemedKop = Math.min(maxAllowedKop, requestedDeductionKop);
		if (redeemedKop <= 0) {
			return { error: true, message: "Сумма списания сертификата должна быть больше 0", code: 400 };
		}
		const redeemedBig = BigInt(redeemedKop);
		const redeemedRub = kopecksToRubles(redeemedKop);

		const [updatedCert] = await tx
			.update(giftCertificates)
			.set({
				currentBalanceKopecks: sql`${giftCertificates.currentBalanceKopecks} - ${redeemedBig}`,
				status: sql`CASE WHEN ${giftCertificates.currentBalanceKopecks} - ${redeemedBig} <= 0 THEN 'depleted' ELSE 'active' END`,
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(giftCertificates.id, cert.id),
					eq(giftCertificates.organizationId, orgId),
					gte(giftCertificates.currentBalanceKopecks, redeemedBig),
				),
			)
			.returning({
				currentBalanceKopecks: giftCertificates.currentBalanceKopecks,
				status: giftCertificates.status,
			});

		if (!updatedCert) {
			return { error: true, message: "Недостаточно средств на сертификате", code: 409 };
		}

		const newBalanceKop = Math.max(0, Number(updatedCert.currentBalanceKopecks ?? 0n));
		const newBalanceRub = kopecksToRubles(newBalanceKop);
		const newStatus = updatedCert.status;

		let paymentId: string | null = null;
		let invoicePaid = false;
		let remainingInvoiceKop = Math.max(0, invoiceAmountKop - redeemedKop);

		if (targetPatientId) {
			// Проводка платежа: метод строго канонический "certificate" (SEV-1)
			const [payRecord] = await tx
				.insert(payments)
				.values({
					organizationId: orgId,
					patientId: targetPatientId,
					documentId: invoiceId || null,
					invoiceId: invoiceId || null,
					amountKopecks: BigInt(redeemedKop),
					method: "certificate",
					status: "paid",
					paidAt: new Date(),
					note: description || `Зачёт аванса: подарочный сертификат ${cert.serialNumber} (тег 1215: ${redeemedRub} ₽)`,
					clientMutationId: clientMutationId ?? null,
				})
				.returning({ id: payments.id });

			paymentId = payRecord?.id ?? null;

			// Проводка зачета аванса по сертификату в кассовый журнал со строгим enum кассы (income)
			const [cashDeskBox] = await tx
				.select()
				.from(cashBoxes)
				.where(
					and(
						eq(cashBoxes.organizationId, orgId),
						eq(cashBoxes.isLocked, false),
					),
				)
				.orderBy(
					sql`case when ${cashBoxes.isMain} or ${cashBoxes.type} = 'main' then 0 when not ${cashBoxes.isCashless} then 1 else 2 end`,
					asc(cashBoxes.id),
				)
				.limit(1)
				.for("update");

			if (cashDeskBox) {
				const deskBalKop = BigInt(cashDeskBox.balanceKopecks ?? 0n);
				const [openShift] = await tx
					.select({ id: cashBoxShifts.id })
					.from(cashBoxShifts)
					.where(
						and(
							eq(cashBoxShifts.organizationId, orgId),
							eq(cashBoxShifts.cashBoxId, cashDeskBox.id),
							eq(cashBoxShifts.status, "open"),
						),
					)
					.limit(1);
				await tx.insert(cashOperations).values({
					organizationId: orgId,
					cashBoxId: cashDeskBox.id,
					shiftId: openShift?.id ?? null,
					operationType: "income",
					amountKopecks: BigInt(redeemedKop),
					balanceBeforeKopecks: deskBalKop,
					balanceAfterKopecks: deskBalKop,
					patientId: targetPatientId,
					invoiceId: invoiceId || null,
					kkmDocNumber: `CERT-${Date.now()}`,
					reasonText: `Зачёт аванса (сертификат №${cert.serialNumber}): оплата стоматологических услуг`,
					operatorName: "",
					metadata: {
						tenderType: "certificate",
						isAdvanceOffset: true,
						certificateNumber: cert.serialNumber,
						tag1215AdvanceKopecks: Number(redeemedKop),
					},
				});
			}

			// Фискализация чека 54-ФЗ (тег 1215: зачет аванса, метод "certificate", SEV-1)
			await tx.insert(fiscalReceiptQueue).values({
				organizationId: orgId,
				paymentId: payRecord?.id,
				clientMutationId: clientMutationId ?? null,
				receiptType: "income",
				status: "pending_print",
				payloadJson: {
					amountRub: redeemedRub,
					amountKopecks: Number(redeemedKop),
					method: "certificate",
					advanceOffsetRub: redeemedRub,
					certificateOffsetRub: redeemedRub,
					certificateNumber: cert.serialNumber,
					fiscalReceiptNumber: `CERT-${Date.now()}`,
					patientId: targetPatientId,
					invoiceId: invoiceId || null,
					note: `Зачёт аванса: подарочный сертификат ${cert.serialNumber} (тег 1215)`,
				},
				retryCount: 0,
			});

			if (invoiceId) {
				const rec = await reconcileInvoiceBalanceInDb(tx, orgId, invoiceId);
				invoicePaid = rec.isFullyPaid;
				remainingInvoiceKop = rec.remainingKopecks;
			}
		}

		const remainingInvoiceAmountRub = kopecksToRubles(remainingInvoiceKop);

		return {
			success: true as const,
			certificateId: cert.id,
			serialNumber: cert.serialNumber,
			previousBalanceRub: kopecksToRubles(currentBalanceKop),
			redeemedAmountRub: redeemedRub,
			newBalanceRub,
			remainingInvoiceAmountRub,
			status: newStatus,
			paymentId,
			invoicePaid,
			fiscal54FzSplit: {
				tag1215AdvanceOffsetKop: redeemedKop,
				tag1081ElectronicKop: remainingInvoiceKop,
			},
		};
	};

	const execTenant = () =>
		txClient ? withSavepoint(txClient, execute) : withTenantWriteCtx(orgId, execute);

	if (clientMutationId) {
		try {
			return await execTenant();
		} catch (err) {
			if (isPgUniqueViolation(err)) {
				const lookupReplay = async (tx: TenantDb): Promise<RedeemCertificateResult | null> => {
					const [existingPayment] = await tx
						.select()
						.from(payments)
						.where(
							and(
								eq(payments.organizationId, orgId),
								eq(payments.clientMutationId, clientMutationId),
							),
						)
						.limit(1);
					if (!existingPayment) return null;
					return buildCertificateRedeemReplay(tx, {
						orgId,
						cleanedSerial: cleaned,
						invoiceId,
						fallbackInvoiceAmountRub: invoiceAmountRub,
						existingPayment,
					});
				};
				const replayed = txClient
					? await lookupReplay(txClient)
					: await withTenantReadCtx(orgId, lookupReplay);
				if (replayed) return replayed;
			}
			throw err;
		}
	}

	return execTenant();
}

/**
 * Получение списка выпущенных сертификатов клиники.
 */
export async function listGiftCertificates(
	orgId: string,
	txClient?: TenantDb | undefined,
): Promise<readonly FormattedCertificateDto[]> {
	const run = async (tx: TenantDb) => {
		const rows = await tx
			.select()
			.from(giftCertificates)
			.where(eq(giftCertificates.organizationId, orgId))
			.orderBy(desc(giftCertificates.createdAt))
			.limit(100);

		return rows.map((r) => {
			const nomKop = Number(r.nominalKopecks ?? 0);
			const curBalKop = Number(r.currentBalanceKopecks ?? 0);
			return {
				id: r.id,
				serialNumber: r.serialNumber,
				nominalRub: kopecksToRubles(nomKop),
				currentBalanceRub: kopecksToRubles(curBalKop),
				nominalKop: nomKop,
				currentBalanceKop: curBalKop,
				purchaserName: r.purchaserName,
				recipientName: r.recipientName,
				recipientPhone: r.recipientPhone,
				status: r.status,
				issuedAtIso: r.issuedAt.toISOString(),
				expiresAtIso: r.expiresAt.toISOString(),
				notes: r.notes,
			};
		});
	};

	return txClient ? run(txClient) : withTenantReadCtx(orgId, run);
}
