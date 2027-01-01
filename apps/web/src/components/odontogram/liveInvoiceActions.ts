import { showToast } from "../GlobalToast";
import { generateUuidV7, kopecksToRubles, rublesToKopecks } from "@dental/shared";
import { formatMajorDisplayMoney, formatMinorDisplayMoney } from "../../i18n/formatDisplayMoney";
import { clientLogger } from "../../services/logging/clientLogger";
import { createLiveInvoiceApi } from "./liveInvoiceApi";
import type {
	ClinicServiceCatalogEntry,
	LiveInvoiceCashierExport,
	LiveInvoiceItem,
} from "./odontogramLiveInvoiceCalculations";
import type { ToothData } from "./ToothChart";

export interface UseLiveInvoiceStateParams {
	readonly teethData: readonly ToothData[];
	readonly clinicServiceCatalog?: readonly ClinicServiceCatalogEntry[] | undefined;
	readonly patientId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly onGenerateTreatmentPlan?:
		| ((items: LiveInvoiceItem[]) => void)
		| undefined;
	readonly onCreateInvoice?:
		| ((invoice: LiveInvoiceCashierExport) => boolean | void | Promise<boolean | void>)
		| undefined;
}

export interface LiveInvoiceExportParams {
	readonly baseItems: readonly LiveInvoiceItem[];
	readonly netTotalPrice: number;
	readonly grossTotalPrice: number;
	readonly totalDiscountRub: number;
	readonly discountPercent: number;
	readonly patientId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly onGenerateTreatmentPlan?:
		| ((items: LiveInvoiceItem[]) => void)
		| undefined;
	readonly onCreateInvoice?:
		| ((invoice: LiveInvoiceCashierExport) => boolean | void | Promise<boolean | void>)
		| undefined;
}

export function exportLiveInvoiceToPlan({
	baseItems,
	netTotalPrice,
	onGenerateTreatmentPlan,
}: Pick<
	LiveInvoiceExportParams,
	"baseItems" | "netTotalPrice" | "onGenerateTreatmentPlan"
>): void {
	if (baseItems.length === 0) {
		showToast("Смета пуста: нет позиций для экспорта", "warning", 3000);
		return;
	}
	onGenerateTreatmentPlan?.([...baseItems]);
	showToast(
		`Смета экспортирована в план: ${baseItems.length} поз. на ${formatMajorDisplayMoney(netTotalPrice, { trimWholeFraction: true })}`,
		"success",
		4000,
	);
}

export async function exportLiveInvoiceToCashier({
	baseItems,
	grossTotalPrice,
	totalDiscountRub,
	netTotalPrice,
	discountPercent,
	patientId,
	patientName,
	onCreateInvoice,
}: LiveInvoiceExportParams): Promise<void> {
	if (baseItems.length === 0) {
		showToast("Смета пуста: отметьте зубы на формуле", "warning", 3000);
		return;
	}
	const invoiceData: LiveInvoiceCashierExport = {
		...(patientId ? { patientId } : {}),
		...(patientName ? { patientName } : {}),
		items: [...baseItems],
		grossTotalRub: grossTotalPrice,
		discountRub: totalDiscountRub,
		netTotalRub: netTotalPrice,
		grossTotalKopecks: rublesToKopecks(grossTotalPrice),
		discountKopecks: rublesToKopecks(totalDiscountRub),
		netTotalKopecks: rublesToKopecks(netTotalPrice),
		discountPercent,
		createdAtIso: new Date().toISOString(),
	};

	if (onCreateInvoice) {
		try {
			const res = await onCreateInvoice(invoiceData);
			if (res === false) {
				showToast("Не удалось выставить счёт. Проверьте данные и повторите попытку.", "error", 5000);
				return;
			}
			showToast(
				`Счёт на ${formatMajorDisplayMoney(netTotalPrice, { trimWholeFraction: true })} выставлен кассиру`,
				"success",
				5000,
			);
		} catch (err) {
			clientLogger.warn("[liveInvoiceActions] onCreateInvoice failed", err, {
				module: "Odontogram",
			});
			const errMsg = err instanceof Error ? err.message : String(err);
			showToast(`Не удалось выставить счёт: ${errMsg}`, "error", 5000);
		}
		return;
	}

	if (patientId) {
		try {
			const unpricedItem = baseItems.find(
				(item) =>
					item.priceMissing === true ||
					typeof item.price !== "number" ||
					!Number.isFinite(item.price) ||
					item.price < 0,
			);
			if (unpricedItem) {
				showToast(
					`Не указана цена для услуги «${unpricedItem.title}». Укажите цену в прейскуранте и повторите попытку.`,
					"warning",
					5000,
				);
				return;
			}

			const mutationId = generateUuidV7();
			const preparedItems = baseItems.map((item) => {
				const qty = Math.max(1, Math.round(item.quantity));
				const unitRub = typeof item.price === "number" && Number.isFinite(item.price) ? item.price : -1;
				if (unitRub < 0) {
					throw new Error(`Некорректная цена услуги «${item.title}»`);
				}
				const unitKop = rublesToKopecks(unitRub);
				const grossKop =
					typeof item.grossAmountKopecks === "number" && Number.isSafeInteger(item.grossAmountKopecks)
						? item.grossAmountKopecks
						: unitKop * qty;
				const discKop =
					typeof item.discountKopecks === "number" && Number.isSafeInteger(item.discountKopecks)
						? item.discountKopecks
						: rublesToKopecks(item.discountRub ?? 0);
				const netKop =
					typeof item.amountKopecks === "number" && Number.isSafeInteger(item.amountKopecks)
						? item.amountKopecks
						: Math.max(0, grossKop - discKop);
				return {
					nameRu: item.title,
					title: item.title,
					code804n: item.code,
					toothNumber: item.toothNumber,
					toothCode: String(item.toothNumber),
					// createInvoiceHandler трактует priceKopecks как цену ЗА ЕДИНИЦУ до скидки,
					// умножает на quantity и вычитает ровно одну скидку (discountRub без дублирования discountPercent).
					priceKopecks: unitKop,
					priceRub: unitRub,
					unitPriceRub: unitRub,
					quantity: qty,
					discountRub: kopecksToRubles(discKop),
					totalRub: kopecksToRubles(netKop),
					_netKop: netKop,
					_discKop: discKop,
				};
			});

			const computedNetKop = preparedItems.reduce((sum, it) => sum + it._netKop, 0);
			const computedDiscKop = preparedItems.reduce((sum, it) => sum + it._discKop, 0);
			const invoicePayload = {
				patientId,
				totalAmountRub: kopecksToRubles(computedNetKop),
				totalAmountKopecks: computedNetKop,
				discountRub: kopecksToRubles(computedDiscKop),
				discountPercent,
				clientMutationId: mutationId,
				items: preparedItems.map(({ _netKop: _n, _discKop: _d, ...rest }) => rest),
				notes: `Живая смета одонтограммы (${baseItems.length} поз.)`,
			};

			await createLiveInvoiceApi(invoicePayload, mutationId);

			showToast(
				`Счёт на ${formatMinorDisplayMoney(computedNetKop, { trimWholeFraction: true })} выставлен в кассу и сохранён в базе`,
				"success",
				5000,
			);
			return;
		} catch (err) {
			clientLogger.warn("[liveInvoiceActions] Failed to create invoice", err, {
				module: "Odontogram",
			});
			const errMsg = err instanceof Error ? err.message : String(err);
			showToast(`Не удалось создать счёт: ${errMsg}`, "error", 5000);
			return;
		}
	}

	showToast(
		`Счёт на ${formatMajorDisplayMoney(netTotalPrice, { trimWholeFraction: true })} сформирован (пациент не выбран)`,
		"info",
		4000,
	);
}
