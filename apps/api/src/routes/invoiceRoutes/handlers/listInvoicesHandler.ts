import { formatInClinicTz, getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import {
	kopecksToRubles,
	multiplyKopecksFractional,
	parseStrictFiniteNumber,
	parseStrictInteger,
	resolveValidIanaTimeZone,
} from "@dental/shared";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import {
	buildDescTimestampIdKeysetCondition,
	parseIsoTimestampCursor,
	pgTimestampUtcMicrosExpr,
} from "../../../db/keysetPagination.js";
import type { TenantDb } from "../../../db/client.js";
import { requireClinicalReadContext } from "../../../security/tenantContext.js";
import { withTenantReadCtx } from "../../../db/rls.js";
import { invoiceItems, patientInvoices, payments } from "../../../db/schema/billing.js";
import { cashBoxes, cashOperations } from "../../../db/schema/finance.js";
import { patients } from "../../../db/schema/patients.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import { formatCanonicalInvoiceNumber } from "../helpers/invoiceNumberFormatHelper.js";
import { invoiceListQuerySchema } from "../types.js";

/** GET /api/invoices & /api/v1/billing/invoices */
export async function handleListInvoices(
	request: FastifyRequest,
	reply: FastifyReply,
	externalCtx?: { organizationId: string; tx: TenantDb },
): Promise<void> {
	if (reply.sent) return;
	const context =
		externalCtx ??
		(await requireClinicalReadContext(request, reply, "invoices list"));
	if (!context) return;
	const orgId = context.organizationId;

	const parsedQuery = invoiceListQuerySchema.safeParse(request.query);
	if (!parsedQuery.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Параметр patientId должен быть валидным UUID.",
			details: parsedQuery.error.issues,
		});
	}
	const { patientId, status, limit = 100, cursorUpdatedAt, cursorId, sortBy } = parsedQuery.data;
	const parsedCursorTs = cursorUpdatedAt ? parseIsoTimestampCursor(cursorUpdatedAt) : null;
	if (cursorUpdatedAt && !parsedCursorTs) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректный формат даты cursorUpdatedAt.",
		});
	}
	const useUpdatedAtKeyset =
		(parsedCursorTs !== null && Boolean(cursorId)) || sortBy === "updatedAt";
	const keysetCondition =
		parsedCursorTs && cursorId
			? buildDescTimestampIdKeysetCondition(
					patientInvoices.updatedAt,
					patientInvoices.id,
					{ ts: parsedCursorTs.ts, tsIsoUs: parsedCursorTs.tsIsoUs, id: cursorId },
				)
			: undefined;

	const statusCondition = status
		? status === "pending" || status === "unpaid"
			? inArray(patientInvoices.status, ["draft", "issued", "partially_paid"])
			: eq(patientInvoices.status, status)
		: sql`TRUE`;

	const runQuery = async (tx: TenantDb) => {
		const invRows = await tx
			.select({
				id: patientInvoices.id,
				organizationId: patientInvoices.organizationId,
				patientId: patientInvoices.patientId,
				visitId: patientInvoices.visitId,
				totalPriceKopecks: patientInvoices.totalPriceKopecks,
				status: patientInvoices.status,
				issuedAt: patientInvoices.issuedAt,
				paidAt: patientInvoices.paidAt,
				updatedAt: patientInvoices.updatedAt,
				cursorUpdatedAtUs: pgTimestampUtcMicrosExpr(patientInvoices.updatedAt),
				createdAt: patientInvoices.createdAt,
				patientName: patients.fullName,
				patientPhone: patients.phone,
			})
			.from(patientInvoices)
			.leftJoin(patients, eq(patientInvoices.patientId, patients.id))
			.where(
				and(
					eq(patientInvoices.organizationId, orgId),
					patientId ? eq(patientInvoices.patientId, patientId) : sql`TRUE`,
					statusCondition,
					keysetCondition ?? sql`TRUE`,
				),
			)
			.orderBy(
				...(useUpdatedAtKeyset
					? [desc(patientInvoices.updatedAt), desc(patientInvoices.id)]
					: [desc(patientInvoices.createdAt), desc(patientInvoices.id)]),
			)
			.limit(limit + 1);

		const pageRows = invRows.slice(0, limit);
		const invoiceIds = pageRows.map((inv) => inv.id);
		const visitIds = Array.from(
			new Set(pageRows.map((inv) => inv.visitId).filter((v): v is string => Boolean(v))),
		);

		const invItems =
			invoiceIds.length > 0
				? await tx
						.select()
						.from(invoiceItems)
						.where(
							and(
								eq(invoiceItems.organizationId, orgId),
								inArray(invoiceItems.invoiceId, invoiceIds),
							),
						)
						.orderBy(desc(invoiceItems.createdAt))
				: [];

		const invPayments =
			invoiceIds.length > 0
				? await tx
						.select({
							id: payments.id,
							invoiceId: payments.invoiceId,
							documentId: payments.documentId,
							visitId: payments.visitId,
							patientId: payments.patientId,
							method: payments.method,
							paidAt: payments.paidAt,
							amountKopecks: payments.amountKopecks,
						})
						.from(payments)
						.where(
							and(
								eq(payments.organizationId, orgId),
								eq(payments.status, "paid"),
								visitIds.length > 0
									? or(
											inArray(payments.invoiceId, invoiceIds),
											inArray(payments.documentId, invoiceIds),
											inArray(payments.visitId, visitIds),
										)
									: or(
											inArray(payments.invoiceId, invoiceIds),
											inArray(payments.documentId, invoiceIds),
										),
							),
						)
						.orderBy(desc(payments.paidAt), desc(payments.createdAt))
				: [];

		const opsRows =
			invoiceIds.length > 0
				? await tx
						.select({
							cashBoxId: cashOperations.cashBoxId,
							invoiceId: cashOperations.invoiceId,
						})
						.from(cashOperations)
						.where(
							and(
								eq(cashOperations.organizationId, orgId),
								eq(cashOperations.operationType, "income"),
								inArray(cashOperations.invoiceId, invoiceIds),
							),
						)
						.orderBy(desc(cashOperations.createdAt))
				: [];

		const boxesRows =
			invoiceIds.length > 0
				? await tx
						.select({
							id: cashBoxes.id,
							type: cashBoxes.type,
						})
						.from(cashBoxes)
						.where(eq(cashBoxes.organizationId, orgId))
				: [];

		return {
			invoiceRows: invRows,
			rawItems: invItems,
			paidRows: invPayments,
			incomeOps: opsRows,
			orgCashBoxes: boxesRows,
			tz: resolveValidIanaTimeZone(await clinicTimeZone(orgId, tx)),
		};
	};
	const { invoiceRows: rawFetchedRows, rawItems, paidRows, incomeOps, orgCashBoxes, tz } = externalCtx
		? await runQuery(externalCtx.tx)
		: await withTenantReadCtx(orgId, runQuery);

	const cashBoxByType = new Map<string, string>();
	for (const box of orgCashBoxes) {
		if (!cashBoxByType.has(box.type)) {
			cashBoxByType.set(box.type, box.id);
		}
	}
	const cashBoxByInvoiceId = new Map<string, string>();
	for (const op of incomeOps) {
		if (op.invoiceId && !cashBoxByInvoiceId.has(op.invoiceId)) {
			cashBoxByInvoiceId.set(op.invoiceId, op.cashBoxId);
		}
	}

	const projectInvoiceItem = (item: typeof rawItems[number]) => {
		const parsedQty = parseStrictFiniteNumber(item.quantity);
		if (parsedQty === null || parsedQty <= 0) {
			request.log.warn(
				{ invoiceId: item.invoiceId, invoiceItemId: item.id, rawQuantity: item.quantity },
				"Invalid non-positive invoice item quantity in DB",
			);
			return null;
		}
		const qty = parsedQty;
		const parsedTooth = item.toothCode ? parseStrictInteger(item.toothCode, 10) : null;
		const grossKopecks = multiplyKopecksFractional(Number(item.unitPriceKopecks), qty);
		const discountKopecks = Math.max(0, grossKopecks - Number(item.totalPriceKopecks));
		return {
			id: item.id,
			serviceId: item.priceListItemId || item.serviceCode || undefined,
			serviceCode: item.serviceCode || undefined,
			code: item.serviceCode || undefined,
			toothCode: item.toothCode,
			toothNumber: parsedTooth !== null && parsedTooth > 0 ? parsedTooth : undefined,
			title: item.name,
			name: item.name,
			quantity: qty,
			unitPriceRub: kopecksToRubles(item.unitPriceKopecks),
			priceRub: kopecksToRubles(item.totalPriceKopecks),
			discountRub: kopecksToRubles(discountKopecks),
			totalAmountRub: kopecksToRubles(item.totalPriceKopecks),
		};
	};

	const lineItems: Array<NonNullable<ReturnType<typeof projectInvoiceItem>>> = [];
	const lineItemsByInvoiceId = new Map<string, Array<NonNullable<ReturnType<typeof projectInvoiceItem>>>>();
	for (const rawItem of rawItems) {
		const projected = projectInvoiceItem(rawItem);
		if (!projected) {
			return reply.code(500).send({
				error: "DataIntegrityError",
				message: "Обнаружена некорректная позиция счёта (неположительное или повреждённое количество).",
			});
		}
		lineItems.push(projected);
		const bucket = lineItemsByInvoiceId.get(rawItem.invoiceId) ?? [];
		bucket.push(projected);
		lineItemsByInvoiceId.set(rawItem.invoiceId, bucket);
	}

	const pageInvoiceRows = rawFetchedRows.slice(0, limit);
	const invoices = pageInvoiceRows.map((inv) => {
		const totalAmountKopecks = Number(inv.totalPriceKopecks ?? 0);
		const matchingPayments = paidRows.filter(
			(p) =>
				p.invoiceId === inv.id ||
				p.documentId === inv.id ||
				(inv.visitId !== null && p.visitId === inv.visitId && p.patientId === inv.patientId),
		);
		const primaryPayment = matchingPayments[0];
		const inferredBoxId =
			cashBoxByInvoiceId.get(inv.id) ||
			(primaryPayment?.method === "card" || primaryPayment?.method === "online"
				? cashBoxByType.get("cashless")
				: primaryPayment?.method === "bank_transfer"
					? cashBoxByType.get("account") || cashBoxByType.get("cashless")
					: primaryPayment?.method === "cash"
						? cashBoxByType.get("main")
						: undefined);
		const paidAmountKopecks =
			matchingPayments.length > 0
				? matchingPayments.reduce((sum, p) => sum + Number(p.amountKopecks ?? 0), 0)
				: inv.status === "paid"
					? totalAmountKopecks
					: 0;
		const paidAmountRub = kopecksToRubles(paidAmountKopecks);
		const remainingAmountKopecks = Math.max(0, totalAmountKopecks - paidAmountKopecks);
		const remainingAmountRub = kopecksToRubles(remainingAmountKopecks);
		const refInstant = inv.createdAt ?? new Date();
		const year = getClinicWallClockParts(refInstant, tz).year;
		const invoiceNumber = formatCanonicalInvoiceNumber(inv.id, year);

		const matchingItems = lineItemsByInvoiceId.get(inv.id) ?? [];

		return {
			id: inv.id,
			number: invoiceNumber,
			invoiceNumber,
			patientId: inv.patientId,
			patientName: inv.patientName || "",
			patientPhone: inv.patientPhone || undefined,
			visitId: inv.visitId,
			organizationId: inv.organizationId,
			originalPaymentId: primaryPayment?.id,
			paymentMethod: primaryPayment?.method,
			cashBoxId: inferredBoxId,
			totalAmountRub: kopecksToRubles(totalAmountKopecks),
			totalAmountKopecks,
			paidAmountRub,
			paidAmountKopecks,
			remainingAmountRub,
			remainingAmountKopecks,
			status: inv.status,
			issuedAt: inv.issuedAt?.toISOString() || null,
			paidAt: inv.paidAt?.toISOString() || null,
			updatedAt: inv.updatedAt.toISOString(),
			createdAt: inv.createdAt?.toISOString() || refInstant.toISOString(),
			date: formatInClinicTz(refInstant, tz, "DD.MM.YYYY"),
			items: matchingItems,
			lineItems: matchingItems,
		};
	});

	const hasMore = rawFetchedRows.length > limit;
	const lastInvoiceRow = pageInvoiceRows[pageInvoiceRows.length - 1];
	const nextCursorUpdatedAt = hasMore && lastInvoiceRow ? lastInvoiceRow.cursorUpdatedAtUs : null;
	const nextCursorId = hasMore && lastInvoiceRow ? lastInvoiceRow.id : null;

	reply.header("X-Has-More", String(hasMore));
	if (nextCursorUpdatedAt && nextCursorId) {
		reply.header("X-Next-Cursor-Updated-At", nextCursorUpdatedAt);
		reply.header("X-Next-Cursor-Id", nextCursorId);
	}

	return reply.code(200).send({
		success: true,
		data: invoices,
		invoices,
		lineItems,
		// TODO: legacy alias kept for compatibility (useInvoicesQuery fallback & coreflowR4FinalFixes6G); prefer `lineItems`.
		items: lineItems,
		hasMore,
		nextCursorUpdatedAt,
		nextCursorId,
	});
}
