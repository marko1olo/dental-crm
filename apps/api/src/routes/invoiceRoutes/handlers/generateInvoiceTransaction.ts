import { randomUUID } from "node:crypto";
import { formatDiscountPercent, parseStrictFiniteNumber } from "@dental/shared";
import { and, asc, eq } from "drizzle-orm";
import { withTenantWriteCtx } from "../../../db/rls.js";
import { invoiceItems, patientInvoices } from "../../../db/schema/billing.js";
import { treatmentItems, treatmentPlans } from "../../../db/schema/clinical.js";
import {
	buildTreatmentItemsToInsert,
	findCatalogRowByServiceOrCode,
} from "../invoiceCalculationHelpers.js";
import type {
	CatalogRow,
	GenerateInvoiceFromPlanBody,
	TreatmentPlanItemRow,
} from "../types.js";

/** Executes ACID transaction inserting invoice and associated treatment items */
export async function executeGenerateInvoiceTransaction(params: {
	orgId: string;
	data: GenerateInvoiceFromPlanBody;
	totalNetRub: number;
	invoiceNumber: string;
	validationReport: ReturnType<typeof import("@dental/shared").validatePlanToInvoice>;
	catalogRows: CatalogRow[];
	targetPlanDbItems: TreatmentPlanItemRow[];
}): Promise<{ invoiceId: string; createdItemIds: string[] }> {
	const {
		orgId,
		data,
		totalNetRub,
		invoiceNumber,
		validationReport,
		catalogRows,
		targetPlanDbItems,
	} = params;

	const finalInvoiceId: string = randomUUID();
	const createdItemIds: string[] = [];

	await withTenantWriteCtx(orgId, async (tx) => {
		if (data.planId) {
			await tx
				.select()
				.from(treatmentPlans)
				.where(
					and(
						eq(treatmentPlans.id, data.planId),
						eq(treatmentPlans.organizationId, orgId),
					),
				)
				.orderBy(asc(treatmentPlans.id))
				.for("update")
				.limit(1);
		}

		await tx.insert(patientInvoices).values({
			id: finalInvoiceId,
			organizationId: orgId,
			patientId: data.patientId,
			treatmentPlanId: data.planId ?? null,
			totalPriceKopecks: BigInt(validationReport.effectiveInvoiceNetKopecks),
			status: "draft",
			issuedAt: new Date(),
		});

		if (validationReport.items.length > 0) {
			const itemsToInsert = buildTreatmentItemsToInsert({
				validationReportItems: validationReport.items,
				reqItems: data.items,
				catalogRows,
				targetPlanDbItems,
				orgId,
				patientId: data.patientId,
				doctorUserId: data.doctorUserId,
				invoiceNumber,
			});

			const insertedRows = await tx
				.insert(treatmentItems)
				.values(itemsToInsert)
				.returning({ id: treatmentItems.id });

			for (const inserted of insertedRows) {
				createdItemIds.push(inserted.id);
			}

			// [SEV-1.3] Вставка строк счёта в invoiceItems для полного соответствия ст. 4.7 54-ФЗ
			const invoiceItemsToInsert = validationReport.items.map((it, idx) => {
				const reqItem = data.items[idx];
				const matchingCatalog = findCatalogRowByServiceOrCode(catalogRows, {
					serviceId: reqItem?.serviceId,
					code804n: it.code804n,
					suggestedServiceId: it.suggested804nAnalogue?.serviceId,
				});
				const rawQty = parseStrictFiniteNumber(it.quantity);
				const qty = rawQty !== null && rawQty > 0 ? rawQty : 1;
				const rawUnitPriceKop = parseStrictFiniteNumber(it.effectiveUnitPriceKopecks);
				const unitPriceKop = rawUnitPriceKop !== null ? Math.max(0, Math.round(rawUnitPriceKop)) : 0;
				const grossKop = unitPriceKop * qty;
				const rawDiscountKop = parseStrictFiniteNumber(it.effectiveDiscountKopecks);
				const discountKop = rawDiscountKop !== null ? Math.max(0, Math.round(rawDiscountKop)) : 0;
				const safeGrossKop = Math.max(0, grossKop);
				const safeDiscountKop = Math.min(safeGrossKop, discountKop);
				const discountPercentStr = formatDiscountPercent(safeGrossKop, safeDiscountKop);

				return {
					organizationId: orgId,
					invoiceId: finalInvoiceId,
					priceListItemId: matchingCatalog?.id ?? null,
					name: it.nameRu,
					quantity: String(it.quantity),
					unitPriceKopecks: BigInt(unitPriceKop),
					discountPercent: discountPercentStr,
					totalPriceKopecks: BigInt(
						Number.isFinite(Number(it.effectiveLineNetKopecks))
							? Math.max(0, Math.round(Number(it.effectiveLineNetKopecks)))
							: Math.max(0, safeGrossKop - safeDiscountKop),
					),
					serviceCode: it.code804n.trim() || matchingCatalog?.code?.trim() || null,
					toothCode: it.toothNumber ? String(it.toothNumber) : null,
				};
			});

			await tx.insert(invoiceItems).values(invoiceItemsToInsert);
		}
	});

	return { invoiceId: finalInvoiceId, createdItemIds };
}
