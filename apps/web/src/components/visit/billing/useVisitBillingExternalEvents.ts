/**
 * apps/web/src/components/visit/billing/useVisitBillingExternalEvents.ts
 * Listeners for copilot, clinical protocol, and catalog billing events.
 * Compliant with Mandate 8b (<= 120 lines).
 */

import { useEffect } from "react";
import { showToast } from "../../GlobalToast.js";
import { formatMajorDisplayMoney } from "../../../i18n/formatDisplayMoney.js";
import { onClinicEvent } from "../../../lib/clinicEventBus.js";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import {
	type VisitBillingServiceItem,
	DEFAULT_CHAIRSIDE_SERVICES,
	syncBillingItemsToVisitStore,
} from "../visitBillingTypes.js";
import {
	hasExplicitBillingPrice,
	parseBillingServicesList,
	parseSingleBillingItem,
	type RawBillingEventItem,
} from "./billingEventItemParser.js";

export interface UseVisitBillingExternalEventsParams {
	setServices: React.Dispatch<React.SetStateAction<VisitBillingServiceItem[]>>;
	onServicesChange?: ((items: VisitBillingServiceItem[]) => void) | undefined;
	onAddBillingItem?: ((item: { code804n?: string | undefined; title: string; priceRub: number; toothNumber?: number | undefined; quantity?: number | undefined }) => void) | undefined;
}

export function formatAddedServicesToastMessage(params: {
	readonly count: number;
	readonly totalSum: number;
	readonly hasUnpricedItem: boolean;
}): { readonly message: string; readonly tone: "info" | "success" } {
	const formattedTotal = formatMajorDisplayMoney(params.totalSum, { trimWholeFraction: true });
	if (params.hasUnpricedItem && params.totalSum === 0) {
		return {
			message: `Услуги (${params.count}) добавлены в счёт — цена не указана`,
			tone: "info",
		};
	}
	if (params.hasUnpricedItem) {
		return {
			message: `Услуги (${params.count}) добавлены в счёт: ${formattedTotal}, часть позиций без цены`,
			tone: "info",
		};
	}
	return {
		message: `Услуги (${params.count}) на сумму ${formattedTotal} добавлены в счёт`,
		tone: "success",
	};
}

export function useVisitBillingExternalEvents({
	setServices,
	onServicesChange,
	onAddBillingItem,
}: UseVisitBillingExternalEventsParams) {
	useEffect(() => {
		const handleAddServicesToInvoice = (rawDetail: unknown) => {
			if (!rawDetail || typeof rawDetail !== "object") return;
			const detailObj = rawDetail as {
				services?: RawBillingEventItem[];
				items?: RawBillingEventItem[];
				service?: RawBillingEventItem;
				replaceExisting?: boolean;
				toothCode?: unknown;
				toothNumber?: unknown;
			};
			const detail = {
				...detailObj,
				toothCode:
					typeof detailObj.toothCode === "string" || typeof detailObj.toothCode === "number"
						? detailObj.toothCode
						: undefined,
				toothNumber:
					typeof detailObj.toothNumber === "string" || typeof detailObj.toothNumber === "number"
						? detailObj.toothNumber
						: undefined,
			};
			const rawList: RawBillingEventItem[] = Array.isArray(rawDetail)
				? (rawDetail as RawBillingEventItem[])
				: Array.isArray(detail.services)
					? detail.services
					: Array.isArray(detail.items)
						? detail.items
						: detail.service
							? [detail.service]
							: [];
			if (rawList.length === 0) return;

			const newItems = parseBillingServicesList(rawList, detail);

			setServices((prev) => {
				const isPlaceholder =
					prev.length === 0 ||
					(prev.length === DEFAULT_CHAIRSIDE_SERVICES.length &&
						prev.every((item, idx) => item.id === DEFAULT_CHAIRSIDE_SERVICES[idx]?.id));
				const shouldReplace = Boolean(detail.replaceExisting) || isPlaceholder;
				const next = shouldReplace ? newItems : [...prev, ...newItems];
				queueMicrotask(() => {
					syncBillingItemsToVisitStore(next);
					onServicesChange?.(next);
				});
				return next;
			});

			if (onAddBillingItem) {
				newItems.forEach((it) => {
					try {
						const toothNum = it.toothCode ? Number(it.toothCode) || undefined : undefined;
						onAddBillingItem({
							code804n: it.code804n, title: it.title, priceRub: it.unitPriceRub, quantity: it.quantity,
							...(toothNum !== undefined ? { toothNumber: toothNum } : {}),
						});
					} catch (cbErr) {
						clientLogger.warn("Error in onAddBillingItem", cbErr, { module: "VisitServiceBillingWidget" });
					}
				});
			}
			const hasUnpricedItem = rawList.some((raw) => !hasExplicitBillingPrice(raw));
			const totalSum = newItems.reduce((acc, it) => acc + it.unitPriceRub * it.quantity, 0);
			const toast = formatAddedServicesToastMessage({
				count: newItems.length,
				totalSum,
				hasUnpricedItem,
			});
			showToast(toast.message, toast.tone, 3000);
		};

		const handleAddBillingEvent = (rawDetail: unknown) => {
			if (!rawDetail || typeof rawDetail !== "object") return;
			const item = (
				"item" in rawDetail && rawDetail.item && typeof rawDetail.item === "object"
					? rawDetail.item
					: rawDetail
			) as RawBillingEventItem;
			const newItem = parseSingleBillingItem(item);
			setServices((prev) => {
				const isPlaceholder = prev.length === 0 || (prev.length === DEFAULT_CHAIRSIDE_SERVICES.length && prev.every((p, i) => p.id === DEFAULT_CHAIRSIDE_SERVICES[i]?.id));
				const exists = !isPlaceholder && prev.some((s) => String(s.toothCode || "") === String(newItem.toothCode || "") && ((s.code804n && newItem.code804n && s.code804n === newItem.code804n) || (s.title && newItem.title && s.title.trim().toLowerCase() === newItem.title.trim().toLowerCase())));
				if (exists) return prev;
				const next = isPlaceholder ? [newItem] : [...prev, newItem];
				queueMicrotask(() => {
					syncBillingItemsToVisitStore(next);
					onServicesChange?.(next);
				});
				return next;
			});
			if (onAddBillingItem) {
				const toothNum = newItem.toothCode ? Number(newItem.toothCode) || undefined : undefined;
				onAddBillingItem({
					code804n: newItem.code804n,
					title: newItem.title,
					priceRub: newItem.unitPriceRub,
					quantity: newItem.quantity,
					...(toothNum !== undefined ? { toothNumber: toothNum } : {}),
				});
			}
		};

		const handleRemoveBillingEvent = (rawDetail: unknown) => {
			if (!rawDetail || typeof rawDetail !== "object") return;
			const detail = rawDetail as { items?: Array<RawBillingEventItem | string>; item?: RawBillingEventItem | string };
			const targets: Array<RawBillingEventItem | string> = detail.items || [detail.item || (rawDetail as RawBillingEventItem)];
			setServices((prev) => {
				const next = prev.filter((s) => !targets.some((t) => typeof t === "string" ? s.code804n === t || s.title === t : (t.code804n && s.code804n === t.code804n) || (t.title && s.title === t.title)));
				queueMicrotask(() => {
					syncBillingItemsToVisitStore(next);
					onServicesChange?.(next);
				});
				return next;
			});
		};

		const unsubInvoiceServices = onClinicEvent("billing:add-services-to-invoice", handleAddServicesToInvoice);
		const unsubAddItem = onClinicEvent("billing:add-item", handleAddBillingEvent);
		const unsubRemoveItems = onClinicEvent("billing:remove-items", handleRemoveBillingEvent);
		return () => {
			unsubInvoiceServices();
			unsubAddItem();
			unsubRemoveItems();
		};
	}, [setServices, onServicesChange, onAddBillingItem]);
}
