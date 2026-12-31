import { formatInClinicTz, getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import {
	kopecksToRubles,
	resolveValidIanaTimeZone,
} from "@dental/shared";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { requireClinicalReadContext } from "../../../security/tenantContext.js";
import {
	isNotVoidedOrCancelledInvoicePaymentSql,
	paymentSignedFlowKopecksSql,
} from "../../../db/paymentRefundSql.js";
import { withTenantReadCtx } from "../../../db/rls.js";
import { patientInvoices, payments } from "../../../db/schema/billing.js";
import { patients } from "../../../db/schema/patients.js";
import { isNotSandboxPaymentSql } from "../../../services/finance/trainingSandboxIsolation.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import { bigintToSafeKopecks } from "../../billingRoutes/invoiceBalanceReconciler.js";
import { formatCanonicalInvoiceNumber } from "../helpers/invoiceNumberFormatHelper.js";

/** GET /api/invoices/pending — Hot queue of unpaid invoices for cashbox 54-FZ */
export async function handlePendingInvoices(
	request: FastifyRequest,
	reply: FastifyReply,
): Promise<void> {
	if (reply.sent) return;
	const context = await requireClinicalReadContext(
		request,
		reply,
		"invoices pending queue",
	);
	if (!context) return;
	const orgId = context.organizationId;

	const { invoiceRows, paidRows, tz } = await withTenantReadCtx(orgId, async (tx) => {
		const rows = await tx
			.select({
				id: patientInvoices.id,
				organizationId: patientInvoices.organizationId,
				patientId: patientInvoices.patientId,
				visitId: patientInvoices.visitId,
				totalPriceKopecks: patientInvoices.totalPriceKopecks,
				status: patientInvoices.status,
				issuedAt: patientInvoices.issuedAt,
				paidAt: patientInvoices.paidAt,
				createdAt: patientInvoices.createdAt,
				patientName: patients.fullName,
				patientPhone: patients.phone,
			})
			.from(patientInvoices)
			.leftJoin(patients, eq(patientInvoices.patientId, patients.id))
			.where(
				and(
					eq(patientInvoices.organizationId, orgId),
					inArray(patientInvoices.status, ["draft", "issued", "partially_paid"]),
				),
			)
			.orderBy(desc(patientInvoices.createdAt))
			.limit(50);

		const invoiceIds = rows.map((inv) => inv.id);
		const visitIds = Array.from(
			new Set(rows.map((inv) => inv.visitId).filter((v): v is string => Boolean(v))),
		);

		const linkedPayments =
			invoiceIds.length > 0
				? await tx
						.select({
							patientId: payments.patientId,
							invoiceId: payments.invoiceId,
							documentId: payments.documentId,
							visitId: payments.visitId,
							signedFlowKopecks: sql<string>`coalesce(sum(${paymentSignedFlowKopecksSql()}), 0)::bigint`,
						})
						.from(payments)
						.where(
							and(
								eq(payments.organizationId, orgId),
								inArray(payments.status, ["paid", "refunded"]),
								isNotSandboxPaymentSql(),
								isNotVoidedOrCancelledInvoicePaymentSql(orgId),
								visitIds.length > 0
									? or(
											inArray(payments.invoiceId, invoiceIds),
											and(
												isNull(payments.invoiceId),
												inArray(payments.documentId, invoiceIds),
											),
											and(
												isNull(payments.invoiceId),
												isNull(payments.documentId),
												inArray(payments.visitId, visitIds),
											),
										)
									: or(
											inArray(payments.invoiceId, invoiceIds),
											and(
												isNull(payments.invoiceId),
												inArray(payments.documentId, invoiceIds),
											),
										),
							),
						)
						.groupBy(
							payments.patientId,
							payments.invoiceId,
							payments.documentId,
							payments.visitId,
						)
				: [];

		return {
			invoiceRows: rows,
			paidRows: linkedPayments,
			tz: resolveValidIanaTimeZone(await clinicTimeZone(orgId, tx)),
		};
	});

	const pendingInvoices = invoiceRows.map((inv) => {
		const totalAmountKopecks = bigintToSafeKopecks(
			inv.totalPriceKopecks ?? 0n,
			"patientInvoices.totalPriceKopecks",
		);
		const matchingPayments = paidRows.filter((p) => {
			const targetInvId = p.invoiceId ?? p.documentId;
			if (targetInvId !== null) {
				return targetInvId === inv.id;
			}
			return (
				inv.visitId !== null &&
				p.visitId === inv.visitId &&
				p.patientId === inv.patientId
			);
		});
		const netPaidKopBig = matchingPayments.reduce(
			(sum, p) => sum + BigInt(p.signedFlowKopecks ?? 0),
			0n,
		);
		const paidAmountKopecks = bigintToSafeKopecks(
			netPaidKopBig > 0n ? netPaidKopBig : 0n,
		);
		const remainingAmountKopecks = Math.max(0, totalAmountKopecks - paidAmountKopecks);
		const refInstant = inv.createdAt ?? new Date();
		const year = getClinicWallClockParts(refInstant, tz).year;
		const invoiceNumber = formatCanonicalInvoiceNumber(inv.id, year);

		return {
			id: inv.id,
			number: invoiceNumber,
			invoiceNumber,
			patientId: inv.patientId,
			patientName: inv.patientName || "",
			patientPhone: inv.patientPhone || undefined,
			visitId: inv.visitId,
			organizationId: inv.organizationId,
			totalAmountRub: kopecksToRubles(totalAmountKopecks),
			totalAmountKopecks,
			paidAmountRub: kopecksToRubles(paidAmountKopecks),
			paidAmountKopecks,
			remainingAmountRub: kopecksToRubles(remainingAmountKopecks),
			remainingAmountKopecks,
			status: inv.status,
			issuedAt: inv.issuedAt?.toISOString() || null,
			paidAt: inv.paidAt?.toISOString() || null,
			createdAt: inv.createdAt?.toISOString() || refInstant.toISOString(),
			date: formatInClinicTz(refInstant, tz, "DD.MM.YYYY"),
		};
	});

	return reply.code(200).send({
		success: true,
		invoices: pendingInvoices,
		count: pendingInvoices.length,
	});
}
