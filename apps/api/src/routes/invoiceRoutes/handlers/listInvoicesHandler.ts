import { formatInClinicTz, getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import {
	kopecksToRubles,
	multiplyKopecksFractional,
	parseStrictFiniteNumber,
	parseStrictInteger,
	resolveValidIanaTimeZone,
} from "@dental/shared";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import {
	buildDescTimestampIdKeysetCondition,
	parseIsoTimestampCursor,
	pgTimestampUtcMicrosExpr,
} from "../../../db/keysetPagination.js";
import type { TenantDb } from "../../../db/client.js";
import { requireClinicalReadContext } from "../../../security/tenantContext.js";
import {
	isNotVoidedOrCancelledInvoicePaymentSql,
	paymentSignedFlowKopecksSql,
} from "../../../db/paymentRefundSql.js";
import { withTenantReadCtx } from "../../../db/rls.js";
import { invoiceItems, patientInvoices, payments } from "../../../db/schema/billing.js";
import { cashBoxes, cashOperations } from "../../../db/schema/finance.js";
import { patients } from "../../../db/schema/patients.js";
import { isNotSandboxPaymentSql } from "../../../services/finance/trainingSandboxIsolation.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import { bigintToSafeKopecks } from "../../billingRoutes/invoiceBalanceReconciler.js";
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

		const invPaymentLinkCond =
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
					);

		const linkTargetInvoiceIdExpr = sql<string | null>`coalesce(${payments.invoiceId}, ${payments.documentId})`;
		const linkVisitIdExpr = sql<string | null>`case when coalesce(${payments.invoiceId}, ${payments.documentId}) is null then ${payments.visitId} else null end`;
		const linkPatientIdExpr = sql<string | null>`case when coalesce(${payments.invoiceId}, ${payments.documentId}) is null then ${payments.patientId} else null end`;

		const invPaymentAggRows =
			invoiceIds.length > 0
				? await tx
						.select({
							invoiceId: linkTargetInvoiceIdExpr,
							visitId: linkVisitIdExpr,
							patientId: linkPatientIdExpr,
							signedFlowKopecks: sql<string>`coalesce(sum(${paymentSignedFlowKopecksSql()}), 0)::bigint`,
							paymentCount: sql<number>`count(*)::int`,
						})
						.from(payments)
						.where(
							and(
								eq(payments.organizationId, orgId),
								inArray(payments.status, ["paid", "refunded"]),
								isNotSandboxPaymentSql(),
								isNotVoidedOrCancelledInvoicePaymentSql(orgId),
								invPaymentLinkCond,
							),
						)
						.groupBy(
							linkTargetInvoiceIdExpr,
							linkVisitIdExpr,
							linkPatientIdExpr,
						)
				: [];

		const signedFlowExpr = paymentSignedFlowKopecksSql();
		const invPrimaryPayments =
			invoiceIds.length > 0
				? await tx
						.selectDistinctOn(
							[linkTargetInvoiceIdExpr, linkVisitIdExpr, linkPatientIdExpr],
							{
								id: payments.id,
								invoiceId: linkTargetInvoiceIdExpr,
								visitId: linkVisitIdExpr,
								patientId: linkPatientIdExpr,
								method: payments.method,
								status: payments.status,
								paidAt: payments.paidAt,
								signedFlowKopecks: signedFlowExpr,
							},
						)
						.from(payments)
						.where(
							and(
								eq(payments.organizationId, orgId),
								inArray(payments.status, ["paid", "refunded"]),
								isNotSandboxPaymentSql(),
								isNotVoidedOrCancelledInvoicePaymentSql(orgId),
								invPaymentLinkCond,
							),
						)
						.orderBy(
							linkTargetInvoiceIdExpr,
							linkVisitIdExpr,
							linkPatientIdExpr,
							sql`case when ${payments.status} = 'paid' and ${signedFlowExpr} > 0 then 0 when ${signedFlowExpr} > 0 then 1 else 2 end`,
							desc(payments.paidAt),
							desc(payments.createdAt),
							desc(payments.id),
						)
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
			paidAggRows: invPaymentAggRows,
			primaryPaymentRows: invPrimaryPayments,
			incomeOps: opsRows,
			orgCashBoxes: boxesRows,
			tz: resolveValidIanaTimeZone(await clinicTimeZone(orgId, tx)),
		};
	};
	const {
		invoiceRows: rawFetchedRows,
		rawItems,
		paidAggRows,
		primaryPaymentRows,
		incomeOps,
		orgCashBoxes,
		tz,
	} = externalCtx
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
		const grossKopecks = multiplyKopecksFractional(
			bigintToSafeKopecks(item.unitPriceKopecks, "invoiceItems.unitPriceKopecks"),
			qty,
		);
		const totalItemKopecks = bigintToSafeKopecks(
			item.totalPriceKopecks,
			"invoiceItems.totalPriceKopecks",
		);
		const discountKopecks = Math.max(0, grossKopecks - totalItemKopecks);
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

	const aggByInvoiceId = new Map<string, typeof paidAggRows[number]>();
	const aggByVisitPatient = new Map<string, typeof paidAggRows[number]>();
	for (const row of paidAggRows) {
		if (row.invoiceId !== null) {
			aggByInvoiceId.set(row.invoiceId, row);
		} else if (row.visitId !== null && row.patientId !== null) {
			aggByVisitPatient.set(`${row.visitId}:${row.patientId}`, row);
		}
	}

	const primaryByInvoiceId = new Map<string, typeof primaryPaymentRows[number]>();
	const primaryByVisitPatient = new Map<string, typeof primaryPaymentRows[number]>();
	for (const row of primaryPaymentRows) {
		if (row.invoiceId !== null) {
			primaryByInvoiceId.set(row.invoiceId, row);
		} else if (row.visitId !== null && row.patientId !== null) {
			primaryByVisitPatient.set(`${row.visitId}:${row.patientId}`, row);
		}
	}

	const pageInvoiceRows = rawFetchedRows.slice(0, limit);
	const invoices = pageInvoiceRows.map((inv) => {
		const totalAmountKopecks = bigintToSafeKopecks(
			inv.totalPriceKopecks ?? 0n,
			"patientInvoices.totalPriceKopecks",
		);
		const directAgg = aggByInvoiceId.get(inv.id);
		const legacyAgg =
			inv.visitId !== null ? aggByVisitPatient.get(`${inv.visitId}:${inv.patientId}`) : undefined;
		const matchingPrimaryCandidates = [
			primaryByInvoiceId.get(inv.id),
			inv.visitId !== null
				? primaryByVisitPatient.get(`${inv.visitId}:${inv.patientId}`)
				: undefined,
		].filter((p): p is typeof primaryPaymentRows[number] => p !== undefined);
		const primaryPayment =
			matchingPrimaryCandidates.find(
				(p) => p.status === "paid" && BigInt(p.signedFlowKopecks ?? 0) > 0n,
			) ??
			matchingPrimaryCandidates.find((p) => BigInt(p.signedFlowKopecks ?? 0) > 0n) ??
			matchingPrimaryCandidates[0];
		const inferredBoxId =
			cashBoxByInvoiceId.get(inv.id) ||
			(primaryPayment?.method === "card" || primaryPayment?.method === "online"
				? cashBoxByType.get("cashless")
				: primaryPayment?.method === "bank_transfer"
					? cashBoxByType.get("account") || cashBoxByType.get("cashless")
					: primaryPayment?.method === "cash"
						? cashBoxByType.get("main")
						: undefined);
		const matchingPaymentCount =
			Number(directAgg?.paymentCount ?? 0) + Number(legacyAgg?.paymentCount ?? 0);
		const netPaidKopBig =
			BigInt(directAgg?.signedFlowKopecks ?? 0) +
			BigInt(legacyAgg?.signedFlowKopecks ?? 0);
		const paidAmountKopecks =
			matchingPaymentCount > 0
				? bigintToSafeKopecks(netPaidKopBig > 0n ? netPaidKopBig : 0n)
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
