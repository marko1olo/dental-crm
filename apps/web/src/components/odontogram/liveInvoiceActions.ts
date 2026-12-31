import { showToast } from "../GlobalToast";
import { generateUuidV7, kopecksToRubles, rublesToKopecks } from "@dental/shared";
import { readApiErrorMessage } from "../../lib/apiResponseHandler";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders";
import { clientLogger } from "../../services/logging/clientLogger";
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
		| ((invoice: LiveInvoiceCashierExport) => void)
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
		| ((invoice: LiveInvoiceCashierExport) => void)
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
		`Смета экспортирована в план: ${baseItems.length} поз. на ${netTotalPrice.toLocaleString("ru-RU")} ₽`,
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
		onCreateInvoice(invoiceData);
		showToast(
			`Счет на ${netTotalPrice.toLocaleString("ru-RU")} ₽ выставлен кассиру!`,
			"success",
			5000,
		);
		return;
	}

	if (patientId) {
		try {
			const mutationId = generateUuidV7();
			const invoicePayload = {
				patientId,
				totalAmountRub: netTotalPrice,
				totalAmountKopecks: rublesToKopecks(netTotalPrice),
				discountRub: totalDiscountRub,
				discountPercent,
				clientMutationId: mutationId,
				items: baseItems.map((item) => {
					const unitRub = typeof item.price === "number" && Number.isFinite(item.price) ? item.price : 0;
					const grossKop =
						typeof item.grossAmountKopecks === "number" && Number.isSafeInteger(item.grossAmountKopecks)
							? item.grossAmountKopecks
							: rublesToKopecks(unitRub) * Math.max(1, Math.round(item.quantity));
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
						priceKopecks: netKop,
						priceRub: unitRub,
						unitPriceRub: unitRub,
						quantity: item.quantity,
						discountRub: kopecksToRubles(discKop),
						discountPercent,
						totalRub: kopecksToRubles(netKop),
					};
				}),
				notes: `Живая смета одонтограммы (${baseItems.length} поз.)`,
			};

			const response = await fetch("/api/invoices", {
				method: "POST",
				headers: denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": mutationId,
				}),
				body: JSON.stringify(invoicePayload),
			});

			if (!response.ok) {
				const errorMessage = await readApiErrorMessage(
					response,
					`Ошибка сервера: ${response.status}`,
				);
				throw new Error(errorMessage);
			}

			showToast(
				`Счет на ${netTotalPrice.toLocaleString("ru-RU")} ₽ выставлен в кассу и сохранен в базе!`,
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
		`Счет на ${netTotalPrice.toLocaleString("ru-RU")} ₽ сформирован (пациент не выбран)`,
		"info",
		4000,
	);
}
