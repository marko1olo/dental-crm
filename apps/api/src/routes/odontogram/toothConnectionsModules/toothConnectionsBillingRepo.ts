import { formatKopecksRu } from "@dental/shared";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import { invoiceItems, patientInvoices, payments } from "../../../db/schema.js";
import type {
	ToothConnectionInvoice,
	ToothConnectionInvoiceItem,
	ToothHistoryTimelineEvent,
	ToothInvoicePaymentStatus,
	ToothInvoicePaymentStatusRu,
	ToothMatchedProcedureRef,
} from "./toothConnections.types.js";
import { isToothReferenced } from "./toothConnectionsFormatters.pure.js";
import { formatCanonicalInvoiceNumber } from "../../invoiceRoutes/helpers/invoiceNumberFormatHelper.js";

export interface ToothInvoicesFetchResult {
	connectedInvoices: ToothConnectionInvoice[];
	totalInvoicedKopecks: number;
	totalPaidKopecks: number;
	totalDebtKopecks: number;
	events: ToothHistoryTimelineEvent[];
}

export async function fetchToothInvoicesInTx(
	txDb: TenantDb,
	orgId: string,
	patientId: string,
	toothNum: number,
	sqlScanLimit: number,
	procedures: readonly ToothMatchedProcedureRef[],
): Promise<ToothInvoicesFetchResult> {
	const events: ToothHistoryTimelineEvent[] = [];
	const toothBoundaryRegex = `(^|[^0-9])${toothNum}([^0-9]|$)`;
	const toothStr = String(toothNum);

	const matchedInvoices = await txDb
		.select({
			id: patientInvoices.id,
			visitId: patientInvoices.visitId,
			treatmentPlanId: patientInvoices.treatmentPlanId,
			totalPriceKopecks: patientInvoices.totalPriceKopecks,
			status: patientInvoices.status,
			issuedAt: patientInvoices.issuedAt,
			paidAt: patientInvoices.paidAt,
			createdAt: patientInvoices.createdAt,
		})
		.from(patientInvoices)
		.where(
			and(
				eq(patientInvoices.organizationId, orgId),
				eq(patientInvoices.patientId, patientId),
				sql`(
					EXISTS (
						SELECT 1 FROM invoice_items ii
						WHERE ii.invoice_id = "patient_invoices"."id"
						  AND ii.organization_id = ${orgId}
						  AND ii.tooth_code IS NOT NULL
						  AND (ii.tooth_code = ${toothStr} OR ii.tooth_code ~ ${toothBoundaryRegex} OR ii.tooth_code ~ '[-–—]')
					)
					OR EXISTS (
						SELECT 1 FROM treatment_items ti
						WHERE ti.invoice_id = "patient_invoices"."id"
						  AND ti.organization_id = ${orgId}
						  AND ti.patient_id = ${patientId}
						  AND ti.tooth_code IS NOT NULL
						  AND (ti.tooth_code = ${toothStr} OR ti.tooth_code ~ ${toothBoundaryRegex} OR ti.tooth_code ~ '[-–—]')
					)
				)`,
			),
		)
		.orderBy(desc(patientInvoices.createdAt))
		.limit(sqlScanLimit);

	const connectedInvoices: ToothConnectionInvoice[] = [];
	let totalInvoicedKopecks = 0;
	let totalPaidKopecks = 0;
	let totalDebtKopecks = 0;

	if (matchedInvoices.length === 0) {
		return {
			connectedInvoices,
			totalInvoicedKopecks,
			totalPaidKopecks,
			totalDebtKopecks,
			events,
		};
	}

	const matchedInvIds = matchedInvoices.map((inv) => inv.id);
	// Sequential awaits keep queries serialized on the single PG18 transaction connection (pg v9 safe).
	const invItemRows = await txDb
		.select({
			invoiceId: invoiceItems.invoiceId,
			name: invoiceItems.name,
			quantity: invoiceItems.quantity,
			totalPriceKopecks: invoiceItems.totalPriceKopecks,
			toothCode: invoiceItems.toothCode,
		})
		.from(invoiceItems)
		.where(
			and(
				eq(invoiceItems.organizationId, orgId),
				inArray(invoiceItems.invoiceId, matchedInvIds),
			),
		);
	const paymentRows = await txDb
		.select({
			invoiceId: payments.invoiceId,
			amountKopecks: payments.amountKopecks,
			status: payments.status,
			paidAt: payments.paidAt,
		})
		.from(payments)
		.where(
			and(
				eq(payments.organizationId, orgId),
				eq(payments.patientId, patientId),
				inArray(payments.invoiceId, matchedInvIds),
			),
		);

	const itemsByInvoice = new Map<string, typeof invItemRows>();
	for (const it of invItemRows) {
		const list = itemsByInvoice.get(it.invoiceId) ?? [];
		list.push(it);
		itemsByInvoice.set(it.invoiceId, list);
	}

	const paymentsByInvoice = new Map<string, typeof paymentRows>();
	for (const p of paymentRows) {
		if (!p.invoiceId) continue;
		const list = paymentsByInvoice.get(p.invoiceId) ?? [];
		list.push(p);
		paymentsByInvoice.set(p.invoiceId, list);
	}

	for (const inv of matchedInvoices) {
		const allInvItems = itemsByInvoice.get(inv.id) ?? [];
		const toothSpecificItems = allInvItems.filter(
			(it) => it.toothCode !== null && isToothReferenced(it.toothCode, toothNum),
		);
		// Also consider treatment_items referencing this tooth if invoice_items had null toothCode
		const hasToothTreatmentLink = procedures.some(
			(pr) => pr.invoiceId === inv.id && isToothReferenced(pr.toothCode, toothNum),
		);
		if (allInvItems.length > 0 && toothSpecificItems.length === 0 && !hasToothTreatmentLink) {
			continue;
		}

		const invPayments = paymentsByInvoice.get(inv.id) ?? [];
		let paidKopecks = 0;
		let refundedKopecks = 0;
		for (const pay of invPayments) {
			const amt = Number(pay.amountKopecks ?? 0);
			if (pay.status === "paid" && amt > 0) {
				paidKopecks += amt;
			} else if (pay.status === "refunded") {
				refundedKopecks += Math.abs(amt);
			} else if (pay.status === "paid" && amt < 0) {
				refundedKopecks += Math.abs(amt);
			}
		}

		const invoiceTotalKopecks = Number(inv.totalPriceKopecks ?? 0);
		const toothItemsTotalKopecks =
			toothSpecificItems.length > 0
				? toothSpecificItems.reduce((acc, it) => acc + Number(it.totalPriceKopecks ?? 0), 0)
				: invoiceTotalKopecks;

		const netPaidKopecks = Math.max(0, paidKopecks - refundedKopecks);
		let paymentStatus: ToothInvoicePaymentStatus = "debt";
		let paymentStatusRu: ToothInvoicePaymentStatusRu = "Долг";
		let debtKopecks = Math.max(0, invoiceTotalKopecks - netPaidKopecks);

		if (
			inv.status === "refunded" ||
			(invoiceTotalKopecks > 0 && refundedKopecks >= invoiceTotalKopecks && netPaidKopecks === 0)
		) {
			paymentStatus = "refunded";
			paymentStatusRu = "Возврат";
			debtKopecks = 0;
		} else if (
			inv.status === "paid" ||
			(invoiceTotalKopecks > 0 && netPaidKopecks >= invoiceTotalKopecks)
		) {
			paymentStatus = "paid";
			paymentStatusRu = "Оплачен";
			paidKopecks = Math.max(netPaidKopecks, invoiceTotalKopecks);
			debtKopecks = 0;
		} else if (netPaidKopecks > 0) {
			paymentStatus = "partial";
			paymentStatusRu = "Частично";
			paidKopecks = netPaidKopecks;
		} else {
			paidKopecks = 0;
		}

		const invoiceNumber = formatCanonicalInvoiceNumber(inv.id);
		const relevantItems = toothSpecificItems.length > 0 ? toothSpecificItems : allInvItems;
		const mappedItems: ToothConnectionInvoiceItem[] = relevantItems.map((it) => ({
			name: it.name,
			quantity: Number(it.quantity ?? 1) || 1,
			totalKopecks: Number(it.totalPriceKopecks ?? 0),
		}));

		if (paymentStatus !== "refunded") {
			totalInvoicedKopecks += invoiceTotalKopecks;
		}
		totalPaidKopecks += paidKopecks;
		totalDebtKopecks += debtKopecks;

		connectedInvoices.push({
			invoiceId: inv.id,
			invoiceNumber,
			status: inv.status,
			paymentStatus,
			paymentStatusRu,
			totalKopecks: invoiceTotalKopecks,
			totalKopecksStr: String(invoiceTotalKopecks),
			toothItemsTotalKopecks,
			paidKopecks,
			paidKopecksStr: String(paidKopecks),
			debtKopecks,
			debtKopecksStr: String(debtKopecks),
			refundedKopecks,
			visitId: inv.visitId ?? null,
			planId: inv.treatmentPlanId ?? null,
			issuedAtIso: inv.issuedAt ? inv.issuedAt.toISOString() : null,
			paidAtIso: inv.paidAt ? inv.paidAt.toISOString() : null,
			createdAtIso: inv.createdAt.toISOString(),
			items: mappedItems,
		});

		const itemsTitleSummary =
			mappedItems.length > 0
				? mappedItems.map((i) => i.name).slice(0, 2).join(", ")
				: "Стоматологические услуги";
		const debtPart = debtKopecks > 0 ? `, долг ${formatKopecksRu(debtKopecks)}` : "";
		events.push({
			type: "invoice",
			date: inv.paidAt || inv.issuedAt || inv.createdAt,
			description: `Счёт ${invoiceNumber}: ${itemsTitleSummary} — ${paymentStatusRu} (${formatKopecksRu(invoiceTotalKopecks)}${debtPart})`,
			authorId: "Касса клиники",
			visitId: inv.visitId ?? null,
			amountKopecks: invoiceTotalKopecks,
			statusLabel: paymentStatusRu,
			links: {
				invoiceId: inv.id,
				visitId: inv.visitId ?? null,
				planId: inv.treatmentPlanId ?? null,
			},
		});
	}

	return {
		connectedInvoices,
		totalInvoicedKopecks,
		totalPaidKopecks,
		totalDebtKopecks,
		events,
	};
}
