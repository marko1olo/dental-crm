/**
 * receiptDraftHandlers.ts — Layer 1: Receipt Draft Validation, Catalog Price Safeguards & Pre-Flight.
 *
 * Implements Mandate 8e (Doctor Autonomy on Discounts up to 100%) and protects against price tampering.
 */

import {
	type CreateFiscalReceiptPayloadOutput as CreateFiscalReceiptPayload,
	basisPointsFromPercent,
	createFiscalReceiptPayloadSchema,
	kopecksToRub,
	multiplyKopecks,
	multiplyKopecksFractional,
	parseKopecks,
	percentageOfKopecks,
	toExactKopecks,
} from "@dental/shared";
import { and, eq, inArray } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { requireClinicalReadContext } from "../../../security/tenantContext.js";
import { withTenantReadCtx } from "../../../db/rls.js";
import { serviceCatalogItems } from "../../../db/schema.js";
import { FiscalReceiptFactory } from "../../../services/kkt/FiscalReceiptFactory.js";
import { resolveAcquiringFiscalTaxationInTx } from "../../sberbankRoutes/fiscalTaxation.js";

export type CatalogPriceVerificationResult =
	| { success: true; normalizedItems: CreateFiscalReceiptPayload["items"] }
	| {
			success: false;
			statusCode: number;
			response: {
				error: string;
				message: string;
				details?: unknown;
			};
	  };

/**
 * Validates line items against organization service catalog.
 * Protects against price inflation while preserving Doctor Autonomy (discounts up to 100%).
 */
export async function verifyAndEnforceCatalogPrices(
	orgId: string,
	items: CreateFiscalReceiptPayload["items"],
): Promise<CatalogPriceVerificationResult> {
	const serviceIds = items
		.map((it) => it.serviceId || it.catalogItemId)
		.filter((id): id is string => typeof id === "string" && id.length > 0);

	if (serviceIds.length === 0) {
		return { success: true, normalizedItems: items };
	}

	const catalogRows = await withTenantReadCtx(orgId, async (tx) => {
		return tx
			.select()
			.from(serviceCatalogItems)
			.where(
				and(
					eq(serviceCatalogItems.organizationId, orgId),
					inArray(serviceCatalogItems.id, serviceIds),
				),
			);
	});

	const catalogMap = new Map(catalogRows.map((r) => [r.id, r]));
	const normalizedItems: CreateFiscalReceiptPayload["items"] = [];

	for (const item of items) {
		const sId = item.serviceId || item.catalogItemId;
		if (!sId) {
			normalizedItems.push(item);
			continue;
		}
		const catalogItem = catalogMap.get(sId);
		if (!catalogItem) {
			return {
				success: false,
				statusCode: 400,
				response: {
					error: "FiscalPriceVerificationError",
					message: `Услуга с ID «${sId}» не найдена в каталоге клиники.`,
				},
			};
		}

		const catalogUnitPriceKop = Number(catalogItem.priceKopecks ?? 0);
		let discountKop = 0;
		if (item.discountKopecks !== undefined && item.discountKopecks !== null) {
			discountKop = item.discountKopecks;
		} else if (item.discountPercent !== undefined && item.discountPercent !== null) {
			discountKop = percentageOfKopecks(catalogUnitPriceKop, basisPointsFromPercent(item.discountPercent));
		}

		const expectedUnitPriceKop = Math.max(0, catalogUnitPriceKop - discountKop);
		const maxCatalogTotalItemKop = Number.isInteger(item.quantity)
			? multiplyKopecks(toExactKopecks(catalogUnitPriceKop), item.quantity)
			: multiplyKopecksFractional(toExactKopecks(catalogUnitPriceKop), item.quantity);

		const expectedTotalItemKop = Number.isInteger(item.quantity)
			? multiplyKopecks(toExactKopecks(expectedUnitPriceKop), item.quantity)
			: multiplyKopecksFractional(toExactKopecks(expectedUnitPriceKop), item.quantity);

		if (item.amountKopecks <= maxCatalogTotalItemKop) {
			const actualDiscountKop = maxCatalogTotalItemKop - item.amountKopecks;
			normalizedItems.push(
				actualDiscountKop > 0
					? { ...item, discountKopecks: actualDiscountKop }
					: item,
			);
		} else {
			return {
				success: false,
				statusCode: 400,
				response: {
					error: "FiscalPriceSpoofingError",
					message: `Обнаружена попытка необоснованного завышения цены услуги «${catalogItem.title}»: в каталоге ${kopecksToRub(catalogUnitPriceKop)} ₽/ед., передано ${item.amountKopecks} коп.`,
					details: {
						serviceId: sId,
						serviceTitle: catalogItem.title,
						catalogUnitPriceKopecks: catalogUnitPriceKop,
						expectedAmountKopecks: expectedTotalItemKop,
						receivedAmountKopecks: item.amountKopecks,
					},
				},
			};
		}
	}

	return { success: true, normalizedItems };
}

/**
 * POST /api/fiscal/validate
 * Pre-flight validator for line items, kopeck exactness, Chestny ZNAK DataMatrix barcodes, and FFD 1.2 tags.
 */
export async function handleFiscalValidate(
	request: FastifyRequest,
	reply: FastifyReply,
): Promise<void> {
	const ctx = await requireClinicalReadContext(request, reply, "fiscal validate");
	if (!ctx) return;

	const parsed = createFiscalReceiptPayloadSchema.safeParse(request.body);
	if (!parsed.success) {
		return reply.status(400).send({
			error: "ValidationError",
			message: "Некорректные параметры кассового чека",
			details: parsed.error.issues,
		});
	}

	const verification = await verifyAndEnforceCatalogPrices(ctx.organizationId, parsed.data.items);
	if (!verification.success) {
		return reply.status(verification.statusCode).send(verification.response);
	}

	try {
		const resolvedTaxationSystem =
			parsed.data.taxationSystem ??
			(await withTenantReadCtx(ctx.organizationId, async (tx) => {
				return (await resolveAcquiringFiscalTaxationInTx(tx, ctx.organizationId)).taxationSystem;
			}));
		const compiled = FiscalReceiptFactory.buildFfd12Receipt({
			...parsed.data,
			taxationSystem: resolvedTaxationSystem,
			items: verification.normalizedItems,
		});
		return reply.status(200).send({
			success: true,
			valid: true,
			totalKopecks: compiled.totalKopecks,
			totalRub: compiled.tag1020_totalRub,
			taxDeductionCategory: compiled.taxDeductionCategory,
			compiledReceipt: compiled,
		});
	} catch (err: unknown) {
		const message = err instanceof Error ? err.message : "Ошибка валидации фискального чека";
		return reply.status(422).send({
			error: "FiscalValidationFailure",
			message,
		});
	}
}
