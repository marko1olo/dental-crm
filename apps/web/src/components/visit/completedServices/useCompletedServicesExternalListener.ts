import React from "react";
import { formatCompletedServiceLine } from "../completedServicesPlan";
import { parseRubAmount } from "../completedServicesPricing";
import { onClinicEvent } from "../../../lib/clinicEventBus";

interface ExternalListenerParams {
	readonly planText: string;
	readonly planLines: string[];
	readonly updateVisitNoteField?: ((field: string, value: unknown) => void) | undefined;
}

export function useCompletedServicesExternalListener({
	planText,
	planLines,
	updateVisitNoteField,
}: ExternalListenerParams): void {
	React.useEffect(() => {
		return onClinicEvent("billing:add-services-to-invoice", (rawDetail) => {
			if (!rawDetail || typeof rawDetail !== "object" || !updateVisitNoteField) return;
			const detail = rawDetail as {
				source?: unknown;
				services?: unknown;
				items?: unknown;
				service?: unknown;
				toothCode?: unknown;
				toothNumber?: unknown;
			};
			const s = detail.source;
			if (
				s === "chairside_express" ||
				s === "chairside_catalog" ||
				s === "chairside_bundle" ||
				s === "chairside_checklist_all" ||
				s === "chairside_checklist_toggle" ||
				s === "chairside_tooth_tabs"
			) {
				return;
			}
			const rawList = Array.isArray(detail.services)
				? detail.services
				: Array.isArray(detail.items)
					? detail.items
					: detail.service
						? [detail.service]
						: [];
			if (rawList.length === 0) return;

			const newLines: string[] = [];
			for (const rawItem of rawList) {
				if (!rawItem || typeof rawItem !== "object") continue;
				const item = rawItem as {
					toothCode?: unknown;
					toothNumber?: unknown;
					code804n?: unknown;
					code?: unknown;
					title?: unknown;
					name?: unknown;
					nameRu?: unknown;
					priceRub?: unknown;
					unitPriceRub?: unknown;
					price?: unknown;
				};
				const tooth =
					item.toothCode ??
					item.toothNumber ??
					detail.toothCode ??
					detail.toothNumber;
				const rawPrice = item.priceRub ?? item.unitPriceRub ?? item.price;
				const parsedPrice = parseRubAmount(rawPrice);
				const formatted = formatCompletedServiceLine({
					code804n: String(item.code804n || item.code || "").trim(),
					title: String(item.title || item.name || item.nameRu || "Стоматологическая услуга"),
					priceRub: parsedPrice,
					toothCode: tooth ? String(tooth) : null,
				});
				if (!planLines.includes(formatted)) {
					newLines.push(formatted);
				}
			}
			if (newLines.length > 0) {
				const base = (planText ?? "").replace(/\s+$/, "");
				const updated = base ? `${base}\n${newLines.join("\n")}` : newLines.join("\n");
				updateVisitNoteField("treatmentPlan", updated);
			}
		});
	}, [planText, planLines, updateVisitNoteField]);
}
