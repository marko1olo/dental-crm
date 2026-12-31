import { randomUUID } from "node:crypto";
import { getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import {
	allocateGlobalDiscountCents,
	basisPointsFromPercent,
	kopecksToRubles,
	parseStrictFiniteNumber,
	parseStrictInteger,
	percentageOfKopecksBigInt,
	resolveValidIanaTimeZone,
	rublesToKopecks,
} from "@dental/shared";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireClinicalMutationContext } from "../../../security/tenantContext.js";
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";
import { withTenantWriteCtx } from "../../../db/rls.js";
import { invoiceItems, patientInvoices } from "../../../db/schema/billing.js";
import { treatmentItems } from "../../../db/schema/clinical.js";
import { patients } from "../../../db/schema/patients.js";
import { wsBroker } from "../../../services/websocketBroker.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import { bigintToSafeKopecks } from "../../billingRoutes/invoiceBalanceReconciler.js";
import { formatCanonicalInvoiceNumber } from "../helpers/invoiceNumberFormatHelper.js";
import { createInvoiceSchema, type CreateInvoiceInput } from "../types.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /api/invoices, /api/v1/billing/invoices, /api/visits/:visitId/invoice
 * Создание счёта по факту завершённого клинического приёма с сохранением в PostgreSQL 18.
 */
export async function handleCreateInvoice(
	request: FastifyRequest,
	reply: FastifyReply,
): Promise<void> {
	if (reply.sent) return;
	const context = await requireClinicalMutationContext(
		request,
		reply,
		"create invoice",
	);
	if (!context) return;
	const orgId = context.organizationId;

	const paramsParsed = z
		.object({ visitId: z.string().optional() })
		.passthrough()
		.safeParse(request.params ?? {});
	const params = paramsParsed.success ? paramsParsed.data : {};
	const bodyParsed = z.record(z.unknown()).safeParse(request.body ?? {});
	const body = bodyParsed.success ? bodyParsed.data : {};

	const visitIdFromParam = params.visitId && UUID_PATTERN.test(params.visitId.trim())
		? params.visitId.trim()
		: undefined;
	if (params.visitId !== undefined && !visitIdFromParam) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректный идентификатор приёма (ожидается UUID).",
		});
	}

	const parsed = createInvoiceSchema.safeParse({
		...body,
		visitId: body.visitId ?? visitIdFromParam,
	});

	if (!parsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректные параметры создания счёта.",
			details: parsed.error.issues,
		});
	}

	const data: CreateInvoiceInput = parsed.data;
	const effectiveVisitId = data.visitId ?? visitIdFromParam ?? null;

	// Расчёт позиций и итоговой суммы строго в целочисленных BigInt-копейках (0 Number() round-trips)
	let totalItemsNetKopecks = 0n;
	let totalItemDiscountsKopecks = 0n;
	const preparedItems = data.items.map((item, idx) => {
		const qty = Math.max(1, Math.round(item.quantity ?? 1));
		let unitKopecks = 0n;

		if (item.priceKopecks !== null && item.priceKopecks !== undefined) {
			unitKopecks = BigInt(Math.max(0, item.priceKopecks));
		} else if (item.unitPriceRub !== null && item.unitPriceRub !== undefined) {
			unitKopecks = BigInt(Math.max(0, rublesToKopecks(item.unitPriceRub)));
		} else if (item.priceRub !== null && item.priceRub !== undefined) {
			unitKopecks = BigInt(Math.max(0, rublesToKopecks(item.priceRub)));
		}

		const grossLineKopecks = unitKopecks * BigInt(qty);
		let itemDiscountKopecks = 0n;

		if (item.discountPercent && item.discountPercent > 0) {
			const basisPoints = basisPointsFromPercent(Math.min(100, Math.max(0, item.discountPercent)));
			itemDiscountKopecks = percentageOfKopecksBigInt(grossLineKopecks, basisPoints);
		} else if (item.discountRub && item.discountRub > 0) {
			itemDiscountKopecks = BigInt(Math.max(0, rublesToKopecks(item.discountRub)));
		}

		if (itemDiscountKopecks > grossLineKopecks) {
			itemDiscountKopecks = grossLineKopecks;
		}

		const netLineKopecks = grossLineKopecks - itemDiscountKopecks;
		totalItemsNetKopecks += netLineKopecks;
		totalItemDiscountsKopecks += itemDiscountKopecks;

		const title =
			item.serviceName?.trim() ||
			item.title?.trim() ||
			item.nameRu?.trim() ||
			`Стоматологическая услуга #${idx + 1}`;

		const toothCode =
			item.toothCode?.trim() ||
			(item.toothNumber !== null && item.toothNumber !== undefined
				? String(item.toothNumber).trim()
				: null);

		const serviceId =
			item.serviceId && UUID_PATTERN.test(item.serviceId.trim())
				? item.serviceId.trim()
				: null;

		return {
			serviceId,
			serviceCode: item.serviceCode?.trim() || item.code804n?.trim() || serviceId || null,
			toothCode,
			title,
			quantity: qty,
			unitKopecks,
			discountKopecks: itemDiscountKopecks,
			netLineKopecks,
			discountPercent: item.discountPercent ?? 0,
			unitPriceRub: kopecksToRubles(unitKopecks),
			discountRub: kopecksToRubles(itemDiscountKopecks),
			priceRub: kopecksToRubles(netLineKopecks),
		};
	});

	// Если передана общая скидка на счёт без построчных скидок — распределяем её методом Гамильтона-Хэра,
	// чтобы сумма invoice_items/treatment_items строго совпадала с patient_invoices.total_price_kopecks.
	if (
		preparedItems.length > 0 &&
		totalItemDiscountsKopecks === 0n &&
		(data.discountPercent > 0 || data.discountRub > 0)
	) {
		let headerDiscountKopecks = 0n;
		if (data.discountPercent > 0) {
			const basisPoints = basisPointsFromPercent(Math.min(100, Math.max(0, data.discountPercent)));
			headerDiscountKopecks = percentageOfKopecksBigInt(totalItemsNetKopecks, basisPoints);
		} else if (data.discountRub > 0) {
			headerDiscountKopecks = BigInt(Math.max(0, rublesToKopecks(data.discountRub)));
		}
		if (headerDiscountKopecks > 0n) {
			const allocated = allocateGlobalDiscountCents(
				preparedItems.map((it, idx) => ({ id: String(idx), amountCents: it.netLineKopecks })),
				headerDiscountKopecks,
			);
			let nextTotalNet = 0n;
			for (let idx = 0; idx < preparedItems.length; idx += 1) {
				const it = preparedItems[idx];
				if (!it) continue;
				const share = allocated.get(String(idx)) ?? 0n;
				it.discountKopecks = share;
				it.netLineKopecks = it.netLineKopecks - share;
				it.discountRub = kopecksToRubles(share);
				it.priceRub = kopecksToRubles(it.netLineKopecks);
				if (data.discountPercent > 0) {
					it.discountPercent = data.discountPercent;
				}
				nextTotalNet += it.netLineKopecks;
			}
			totalItemsNetKopecks = nextTotalNet;
		}
	}

	const suppliedTotalKopecks =
		data.totalAmountKopecks !== undefined && data.totalAmountKopecks !== null
			? BigInt(Math.max(0, data.totalAmountKopecks))
			: data.totalAmountRub !== undefined && data.totalAmountRub !== null
				? BigInt(Math.max(0, rublesToKopecks(data.totalAmountRub)))
				: undefined;

	let finalNetKopecks = 0n;
	if (preparedItems.length > 0) {
		finalNetKopecks = totalItemsNetKopecks;
		if (suppliedTotalKopecks !== undefined && suppliedTotalKopecks !== finalNetKopecks) {
			return reply.code(400).send({
				error: "InvoiceTotalMismatch",
				message:
					"Сумма счёта не совпадает со стоимостью позиций. Проверьте цены и скидки и повторите попытку.",
			});
		}
	} else if (suppliedTotalKopecks !== undefined) {
		finalNetKopecks = suppliedTotalKopecks;
	}

	const totalAmountRub = kopecksToRubles(finalNetKopecks);
	const invoiceId = randomUUID();
	const invoiceStatus = data.status ?? "issued";
	const now = new Date();

	// Устранение TOCTOU-гонки: единая транзакция с advisory lock по visitId
	const result = await withTenantWriteCtx(orgId, async (tx) => {
		if (effectiveVisitId) {
			await tx.execute(
				sql`SELECT pg_advisory_xact_lock(hashtext(${orgId} || ':invoice_visit:' || ${effectiveVisitId}))`,
			);
		}

		const tz = resolveValidIanaTimeZone(await clinicTimeZone(orgId, tx));

		// 1. Проверяем существование пациента
		const [patient] = await tx
			.select({ id: patients.id, fullName: patients.fullName })
			.from(patients)
			.where(
				and(
					eq(patients.id, data.patientId),
					eq(patients.organizationId, orgId),
				),
			)
			.limit(1);

		if (!patient) {
			return { kind: "patient_not_found" as const };
		}

		// 2. Идемпотентность: проверяем наличие открытого счёта по visitId
		if (effectiveVisitId) {
			const [existingInvoice] = await tx
				.select()
				.from(patientInvoices)
				.where(
					and(
						eq(patientInvoices.organizationId, orgId),
						eq(patientInvoices.visitId, effectiveVisitId),
						inArray(patientInvoices.status, ["draft", "issued"]),
					),
				)
				.orderBy(asc(patientInvoices.id))
				.for("update")
				.limit(1);

			if (existingInvoice) {
				const year = getClinicWallClockParts(
					existingInvoice.createdAt ?? now,
					tz,
				).year;
				const invoiceNumber = formatCanonicalInvoiceNumber(existingInvoice.id, year);

				const existingItemsRows = await tx
					.select()
					.from(invoiceItems)
					.where(
						and(
							eq(invoiceItems.organizationId, orgId),
							eq(invoiceItems.invoiceId, existingInvoice.id),
						),
					);

				const existingItems = existingItemsRows.map((it) => {
					const qty = parseStrictFiniteNumber(it.quantity) ?? 1;
					const grossKop = it.unitPriceKopecks * BigInt(Math.max(1, Math.round(qty)));
					const discKop = grossKop > it.totalPriceKopecks ? grossKop - it.totalPriceKopecks : 0n;
					const toothNum = it.toothCode ? parseStrictInteger(it.toothCode, 10) : null;
					return {
						id: it.id,
						serviceId: it.priceListItemId || it.serviceCode || undefined,
						serviceCode: it.serviceCode || undefined,
						code: it.serviceCode || undefined,
						toothCode: it.toothCode,
						toothNumber: toothNum !== null && toothNum > 0 ? toothNum : undefined,
						title: it.name,
						name: it.name,
						quantity: qty,
						unitPriceRub: kopecksToRubles(it.unitPriceKopecks),
						priceRub: kopecksToRubles(it.totalPriceKopecks),
						discountRub: kopecksToRubles(discKop),
						totalAmountRub: kopecksToRubles(it.totalPriceKopecks),
					};
				});

				return {
					kind: "idempotent_existing" as const,
					invoice: existingInvoice,
					invoiceNumber,
					patientName: patient.fullName,
					items: existingItems,
				};
			}
		}

		// 3. Создаем новый счет
		await tx.insert(patientInvoices).values({
			id: invoiceId,
			organizationId: orgId,
			patientId: data.patientId,
			visitId: effectiveVisitId,
			totalPriceKopecks: finalNetKopecks,
			status: invoiceStatus,
			issuedAt: now,
			createdAt: now,
		});

		let insertedItems: Array<typeof invoiceItems.$inferSelect> = [];
		if (preparedItems.length > 0) {
			const itemsToInsert = preparedItems.map((it) => ({
				organizationId: orgId,
				invoiceId: invoiceId,
				priceListItemId: it.serviceId || null,
				name: it.title,
				quantity: String(it.quantity),
				unitPriceKopecks: it.unitKopecks,
				discountPercent: String(it.discountPercent),
				totalPriceKopecks: it.netLineKopecks,
				serviceCode: it.serviceCode || it.serviceId || null,
				toothCode: it.toothCode || null,
			}));

			insertedItems = await tx.insert(invoiceItems).values(itemsToInsert).returning();

			const itemNotes = data.notes
				? `${data.notes} | Счёт ${invoiceId}`
				: `Счёт ${invoiceId}`;
			const treatmentItemStatus =
				invoiceStatus === "draft"
					? ("proposed" as const)
					: effectiveVisitId
						? ("completed" as const)
						: ("approved" as const);
			const treatmentItemsToInsert = preparedItems.map((it) => ({
				organizationId: orgId,
				patientId: data.patientId,
				visitId: effectiveVisitId,
				invoiceId,
				serviceId: it.serviceId,
				toothCode: it.toothCode,
				title: it.title,
				quantity: String(it.quantity),
				unitPriceKopecks: it.unitKopecks,
				priceKopecks: it.netLineKopecks,
				discountKopecks: it.discountKopecks,
				status: treatmentItemStatus,
				plannedDoctorUserId: data.doctorId ?? null,
				notes: itemNotes,
			}));
			await tx.insert(treatmentItems).values(treatmentItemsToInsert);
		}

		return {
			kind: "created" as const,
			patientName: patient.fullName,
			insertedItems,
			tz,
		};
	});

	if (result.kind === "patient_not_found") {
		return reply.code(404).send({
			error: "PatientNotFound",
			message: `Пациент с ID '${data.patientId}' не найден в текущей организации.`,
		});
	}

	if (result.kind === "idempotent_existing") {
		const responsePayload = {
			success: true,
			idempotent: true,
			invoice: {
				id: result.invoice.id,
				number: result.invoiceNumber,
				invoiceNumber: result.invoiceNumber,
				patientId: result.invoice.patientId,
				patientName: result.patientName,
				visitId: result.invoice.visitId,
				totalAmountRub: kopecksToRubles(result.invoice.totalPriceKopecks ?? 0n),
				totalAmountKopecks: requireSafeKopecksNumber(result.invoice.totalPriceKopecks, "patient_invoices.total_price_kopecks"),
				status: result.invoice.status,
				issuedAt: result.invoice.issuedAt?.toISOString() || null,
				createdAt: result.invoice.createdAt.toISOString(),
				items: result.items,
			},
			items: result.items,
			itemsCount: result.items.length,
		};

		return reply.code(200).send(responsePayload);
	}

	const year = getClinicWallClockParts(now, result.tz).year;
	const invoiceNumber = formatCanonicalInvoiceNumber(invoiceId, year);

	const returnedItems = result.insertedItems.map((it, idx) => {
		const prep = preparedItems[idx];
		return {
			id: it.id,
			serviceId: it.priceListItemId || it.serviceCode || prep?.serviceId || undefined,
			serviceCode: it.serviceCode || prep?.serviceId || undefined,
			code: it.serviceCode || prep?.serviceId || undefined,
			toothCode: it.toothCode ?? prep?.toothCode ?? null,
			toothNumber: it.toothCode
				? Number(it.toothCode) || undefined
				: prep?.toothCode
					? Number(prep.toothCode) || undefined
					: undefined,
			title: it.name,
			name: it.name,
			quantity: Number(it.quantity) || prep?.quantity || 1,
			unitPriceRub: kopecksToRubles(it.unitPriceKopecks),
			priceRub: kopecksToRubles(it.totalPriceKopecks),
			discountRub: prep?.discountRub ?? 0,
			totalAmountRub: kopecksToRubles(it.totalPriceKopecks),
		};
	});

	try {
		wsBroker.broadcastToOrganization(orgId, {
			type: "INVOICE_CREATED",
			payload: {
				invoiceId,
				invoiceNumber,
				patientId: data.patientId,
				patientName: result.patientName,
				visitId: effectiveVisitId,
				totalAmountRub,
				status: invoiceStatus,
			},
		});
	} catch (wsErr) {
		request.log.warn({ err: wsErr }, "WebSocket broadcast failed for INVOICE_CREATED");
	}

	const responsePayload = {
		success: true,
		invoice: {
			id: invoiceId,
			number: invoiceNumber,
			invoiceNumber,
			patientId: data.patientId,
			patientName: result.patientName,
			visitId: effectiveVisitId,
			totalAmountRub,
			totalAmountKopecks: bigintToSafeKopecks(finalNetKopecks),
			status: invoiceStatus,
			issuedAt: now.toISOString(),
			updatedAt: now.toISOString(),
			createdAt: now.toISOString(),
			items: returnedItems,
		},
		items: returnedItems,
		itemsCount: returnedItems.length,
	};

	return reply.code(201).send(responsePayload);
}
