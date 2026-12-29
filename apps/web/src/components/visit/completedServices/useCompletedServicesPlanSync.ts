import { useState } from "react";
import { useVisitStore } from "../../../store/visitStore";
import { applyPlanItemsToVisitApi } from "../../../services/visitApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import {
	planLineQuantity,
	planLineTotalRub,
	type VisitPlanItemLike,
} from "../completedServicesPlan";
import { dispatchAddServicesToInvoice } from "./completedServicesEngine";
import { completedLineOf, serviceTitleOf } from "./serviceChecklistHelpers";
import { useCompletedServicesExternalListener } from "./useCompletedServicesExternalListener";

const UUID_PATTERN =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function resolveItemPlanId(
	item: VisitPlanItemLike,
	fallbackPlanId?: string | null | undefined,
): string | null {
	const direct =
		(typeof item.planId === "string" && item.planId) ||
		(typeof item.treatmentPlanId === "string" && item.treatmentPlanId) ||
		(typeof fallbackPlanId === "string" && fallbackPlanId) ||
		"";
	return UUID_PATTERN.test(direct) ? direct : null;
}

interface PlanSyncParams {
	readonly planText: string;
	readonly planLines: string[];
	readonly updateVisitNoteField?: ((field: string, value: unknown) => void) | undefined;
	readonly selectedTooth: string | null;
	readonly visitId?: string | null | undefined;
	readonly activeTreatmentPlanId?: string | null | undefined;
}

export function useCompletedServicesPlanSync({
	planText,
	planLines,
	updateVisitNoteField,
	selectedTooth,
	visitId,
	activeTreatmentPlanId,
}: PlanSyncParams) {
	useCompletedServicesExternalListener({ planText, planLines, updateVisitNoteField });
	const [isApplyingPlanBatch, setIsApplyingPlanBatch] = useState(false);

	const isMarked = (item: VisitPlanItemLike) => planLines.includes(completedLineOf(item));

	const togglePlanItem = (item: VisitPlanItemLike) => {
		if (!updateVisitNoteField) return;
		const line = completedLineOf(item);
		const tooth = item?.toothCode ?? item?.toothNumber ?? selectedTooth;

		if (isMarked(item)) {
			const kept = (planText ?? "")
				.split("\n")
				.filter((existing) => (existing ?? "").trim() !== line);
			updateVisitNoteField("treatmentPlan", kept.join("\n").replace(/\n+$/, ""));

			const currentList = useVisitStore.getState().completedServices;
			const targetTitle = serviceTitleOf(item);
			const removeIdx = currentList.findIndex((cs) => {
				const csTitle = cs.name || cs.title || "";
				return csTitle === targetTitle;
			});
			if (removeIdx !== -1) {
				useVisitStore.getState().removeCompletedService(removeIdx);
			}

			if (tooth) {
				const toothStr = String(tooth);
				const hasOther = kept.some(
					(l) => l.includes(`(зуб ${toothStr})`) || l.includes(`(зубы ${toothStr})`),
				);
				if (!hasOther) {
					useVisitStore.getState().setToothState(toothStr, "idle");
				}
			}
			return;
		}

		const base = (planText ?? "").replace(/\s+$/, "");
		updateVisitNoteField("treatmentPlan", base ? `${base}\n${line}` : line);

		const serviceCode = item?.serviceCode || item?.code804n || item?.code || "";
		const serviceTitle = serviceTitleOf(item);
		const toothNum = tooth ? Number(tooth) || undefined : undefined;

		useVisitStore.getState().addCompletedService({
			serviceId: item?.serviceId || item?.id || (serviceCode ? `plan-${serviceCode}` : `plan-${serviceTitle}`),
			code804n: serviceCode,
			name: serviceTitle,
			priceRub: planLineTotalRub(item) ?? 0,
			toothNumber: toothNum ? Number(toothNum) : undefined,
			toothCode: tooth ? String(tooth) : undefined,
			quantity: planLineQuantity(item) ?? 1,
		});

		const srvPayload = {
			toothNumber: tooth ? Number(tooth) || tooth : undefined,
			toothCode: tooth ? String(tooth) : undefined,
			services: [
				{
					code: serviceCode,
					code804n: serviceCode,
					title: serviceTitle,
					price: planLineTotalRub(item) ?? 0,
					priceRub: planLineTotalRub(item) ?? 0,
					unitPriceRub:
						typeof item?.unitPriceRub === "number"
							? item.unitPriceRub
							: Number(item?.unitPriceRub) || planLineTotalRub(item) || 0,
					quantity: planLineQuantity(item) ?? 1,
					toothCode: tooth ? String(tooth) : undefined,
				},
			],
			source: "chairside_checklist_toggle",
		};

		useVisitStore.getState().applyServicesToToothState(srvPayload);
		dispatchAddServicesToInvoice(srvPayload);

		const planId = resolveItemPlanId(item, activeTreatmentPlanId);
		const itemId = typeof item?.id === "string" && UUID_PATTERN.test(item.id) ? item.id : null;
		if (visitId && UUID_PATTERN.test(visitId) && planId && itemId) {
			void applyPlanItemsToVisitApi(visitId, {
				planId,
				itemIds: [itemId],
			}).catch((err) => {
				clientLogger.warn("Не удалось перенести позицию плана в наряд приёма", err, {
					module: "useCompletedServicesPlanSync",
					visitId,
					planId,
					itemId,
				});
				showToast(
					err instanceof Error && err.message
						? err.message
						: "Позиция отмечена в карте, но не синхронизирована с нарядом",
					"error",
					3500,
				);
			});
		}
	};

	const applyMarkedPlanItemsToVisit = async (planItems: readonly VisitPlanItemLike[]) => {
		if (!visitId || !UUID_PATTERN.test(visitId) || isApplyingPlanBatch) return;
		const groupedByPlan = new Map<string, string[]>();
		for (const item of planItems) {
			if (!isMarked(item)) continue;
			const planId = resolveItemPlanId(item, activeTreatmentPlanId);
			const itemId = typeof item.id === "string" && UUID_PATTERN.test(item.id) ? item.id : null;
			if (!planId || !itemId) continue;
			const existing = groupedByPlan.get(planId) ?? [];
			existing.push(itemId);
			groupedByPlan.set(planId, existing);
		}
		if (groupedByPlan.size === 0) return;

		setIsApplyingPlanBatch(true);
		try {
			let appliedTotal = 0;
			for (const [planId, itemIds] of groupedByPlan.entries()) {
				const res = await applyPlanItemsToVisitApi(visitId, { planId, itemIds });
				appliedTotal += res.items.length || itemIds.length;
			}
			showToast(`Перенесено в наряд приёма: ${appliedTotal} поз.`, "success", 2500);
		} catch (err) {
			clientLogger.warn("Не удалось пакетно перенести позиции плана в наряд", err, {
				module: "useCompletedServicesPlanSync",
				visitId,
			});
			showToast(
				err instanceof Error && err.message
					? err.message
					: "Не удалось перенести отмеченные позиции плана в наряд. Повторите попытку.",
				"error",
				3500,
			);
		} finally {
			setIsApplyingPlanBatch(false);
		}
	};

	return { isMarked, togglePlanItem, applyMarkedPlanItemsToVisit, isApplyingPlanBatch };
}
