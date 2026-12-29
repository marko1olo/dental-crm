import { type PlanItemForValidation, rublesToKopecks } from "@dental/shared";
import type {
	CatalogRow,
	GenerateInvoiceItemInput,
	PriceFreezeTokenResult,
	TreatmentPlanItemRow,
	TreatmentPlanRow,
} from "../types.js";
import { findCatalogRowByServiceOrCode } from "./invoiceItemsDbBuilder.js";
import { resolvePlanDiscount, resolvePlanPrice } from "./planPriceDiscountResolver.js";

export function buildPlanItemsForValidation(params: {
	items: GenerateInvoiceItemInput[];
	catalogRows: CatalogRow[];
	freezeToken: PriceFreezeTokenResult;
	targetPlanDbItems: TreatmentPlanItemRow[];
	targetPlan: TreatmentPlanRow | null;
	isPriceLockedFinal: boolean;
	isAdminOverrideVerified: boolean;
}): PlanItemForValidation[] {
	const {
		items,
		catalogRows,
		freezeToken,
		targetPlanDbItems,
		targetPlan,
		isPriceLockedFinal,
		isAdminOverrideVerified,
	} = params;

	return items.map((it, idx) => {
		const matchingCatalog = findCatalogRowByServiceOrCode(catalogRows, {
			serviceId: it.serviceId,
			code804n: it.code804n,
		});

		const itemServiceId = it.serviceId || it.analogueServiceId;
		const frozenItem = freezeToken?.frozenPrices?.find((fp) => {
			if (itemServiceId && fp.serviceId === itemServiceId) return true;
			if (it.nameRu && fp.title === it.nameRu) return true;
			if (it.code804n && fp.code804n === it.code804n) return true;
			return false;
		});

		const resolvedToothNumber =
			it.toothNumber !== undefined && it.toothNumber !== null
				? Number(it.toothNumber) || null
				: it.tooth_number !== undefined && it.tooth_number !== null
					? Number(it.tooth_number) || null
					: null;

		const matchingDbPlanItem = targetPlanDbItems.find((pi) => {
			const piTooth =
				pi.toothNumber !== undefined && pi.toothNumber !== null
					? Number(pi.toothNumber) || null
					: null;

			// Если у обоих указан зуб, и они не совпадают — это разные клинические позиции
			if (resolvedToothNumber !== null && piTooth !== null && resolvedToothNumber !== piTooth) {
				return false;
			}

			// 1. Прямое совпадение по ID позиции плана лечения
			if (it.itemId && pi.id === it.itemId) {
				return true;
			}

			// 2. Строгое совпадение по идентификатору услуги (serviceId / priceId)
			const candidateServiceId = it.serviceId || it.analogueServiceId;
			if (candidateServiceId && pi.priceId) {
				if (
					pi.priceId === candidateServiceId ||
					pi.priceId.startsWith(`${candidateServiceId}::`) ||
					pi.priceId.startsWith(`${candidateServiceId}:`) ||
					pi.priceId.startsWith(`${candidateServiceId}_`)
				) {
					return true;
				}
			}

			// 3. Совпадение по клиническому наименованию услуги
			if (it.nameRu && (pi.name === it.nameRu || pi.priceId?.includes(it.nameRu))) {
				return true;
			}

			return false;
		});

		const { planPriceRub, effectivePriceRub } = resolvePlanPrice({
			it,
			matchingCatalog,
			matchingDbPlanItem,
			freezeToken,
			frozenItem,
			isPriceLockedFinal,
			isAdminOverrideVerified,
		});

		const discountRub = resolvePlanDiscount({
			it,
			targetPlan,
			frozenItem,
			matchingDbPlanItem,
			effectivePriceRub,
		});

		return {
			itemId: it.itemId || it.serviceId || `item-${idx + 1}`,
			toothNumber: resolvedToothNumber,
			surfaces: it.surfaces || [],
			code804n: it.code804n?.trim() || matchingCatalog?.code?.trim() || "",
			nameRu: it.nameRu,
			categoryRu: it.categoryRu || matchingCatalog?.category || "Терапия",
			quantity: it.quantity,
			planUnitPriceKopecks: rublesToKopecks(planPriceRub),
			planDiscountKopecks: rublesToKopecks(discountRub),
			...(it.analogueServiceId || it.serviceId
				? { serviceId: it.analogueServiceId || it.serviceId }
				: {}),
		};
	});
}
