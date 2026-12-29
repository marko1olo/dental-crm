import {
	type validatePlanToInvoice,
	kopecksToNumericString,
} from "@dental/shared";
import type {
	CatalogRow,
	GenerateInvoiceItemInput,
	TreatmentPlanItemRow,
} from "../types.js";

export function findCatalogRowByServiceOrCode(
	catalogRows: readonly CatalogRow[],
	params: {
		serviceId?: string | null | undefined;
		code804n?: string | null | undefined;
		suggestedServiceId?: string | null | undefined;
	},
): CatalogRow | undefined {
	const normalizedCode = params.code804n?.trim().toUpperCase() ?? "";
	return catalogRows.find((c) => {
		if (params.serviceId && c.id === params.serviceId) return true;
		if (params.suggestedServiceId && c.id === params.suggestedServiceId) return true;
		if (!normalizedCode) return false;
		const rowCode = c.code?.trim().toUpperCase() ?? "";
		const rowOrderCode = c.order804nCode?.trim().toUpperCase() ?? "";
		return rowCode === normalizedCode || rowOrderCode === normalizedCode;
	});
}

export function buildTreatmentItemsToInsert(params: {
	validationReportItems: ReturnType<typeof validatePlanToInvoice>["items"];
	reqItems: GenerateInvoiceItemInput[];
	catalogRows: CatalogRow[];
	targetPlanDbItems: TreatmentPlanItemRow[];
	orgId: string;
	patientId: string;
	doctorUserId: string | undefined;
	invoiceNumber: string;
}) {
	const {
		validationReportItems,
		reqItems,
		catalogRows,
		targetPlanDbItems,
		orgId,
		patientId,
		doctorUserId,
		invoiceNumber,
	} = params;

	return validationReportItems.map((it, idx) => {
		const reqItem = reqItems[idx];
		const matchingCatalog = findCatalogRowByServiceOrCode(catalogRows, {
			serviceId: reqItem?.serviceId,
			code804n: it.code804n,
			suggestedServiceId: it.suggested804nAnalogue?.serviceId,
		});
		const matchingDbPlanItem = targetPlanDbItems.find((pi) => {
			if (
				reqItem?.serviceId &&
				pi.priceId &&
				(pi.priceId === reqItem.serviceId ||
					pi.priceId.startsWith(`${reqItem.serviceId}::`) ||
					pi.priceId.startsWith(`${reqItem.serviceId}:`) ||
					pi.priceId.startsWith(`${reqItem.serviceId}_`))
			) {
				return true;
			}
			if (it.nameRu && pi.priceId?.includes(it.nameRu)) return true;
			if (
				it.toothNumber !== null &&
				it.toothNumber !== undefined &&
				pi.toothNumber === it.toothNumber
			)
				return true;
			return false;
		});
		const rawDoctor =
			reqItem?.doctorId || matchingDbPlanItem?.doctorId || doctorUserId;
		const plannedDoctor =
			typeof rawDoctor === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawDoctor.trim())
				? rawDoctor.trim()
				: null;
		return {
			organizationId: orgId,
			patientId,
			serviceId: matchingCatalog?.id ?? null,
			toothCode: it.toothNumber ? String(it.toothNumber) : null,
			title: it.nameRu,
			quantity: String(it.quantity),
			unitPriceKopecks: BigInt(Math.max(0, Math.round(Number(it.effectiveUnitPriceKopecks)))),
			priceKopecks: BigInt(Math.max(0, Math.round(Number(it.effectiveLineNetKopecks)))),
			discountKopecks: BigInt(Math.max(0, Math.round(Number(it.effectiveDiscountKopecks)))),
			status: "proposed" as const,
			plannedDoctorUserId: plannedDoctor,
			notes: `Наряд ${invoiceNumber}. Политика: ${it.selectedResolution}${
				it.clinicAbsorptionKopecks > 0
					? ` (Абсорбция клиники: ${kopecksToNumericString(it.clinicAbsorptionKopecks)} ₽)`
					: ""
			}`,
		};
	});
}
