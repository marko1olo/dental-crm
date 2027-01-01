import { generateUuidV7, rublesToKopecks } from "@dental/shared";
import { formatCompactMinorDisplayMoney } from "../../../../i18n/formatDisplayMoney";
import { denteClinicalMutationHeaders } from "../../../../lib/denteRequestHeaders";
import { unwrapApiEnvelope } from "../../../../lib/apiResponseHandler";
import { readOptionalStringProp } from "../../../../utils/typeGuards";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { showToast } from "../../../GlobalToast";
import { copyToClinicClipboard } from "../../../ui/CopyableValue";
import type { DentalLabOrderData } from "../../labMath";
import { getMaterialMeta } from "../../dentalLabCatalogData";

export function copyLabPortalLink(token?: string): void {
	if (typeof window === "undefined") return;
	if (!token || !token.trim()) {
		showToast("Не удалось скопировать ссылку: у наряда отсутствует защищенный токен ЗТЛ", "error");
		return;
	}
	const url = `${window.location.origin}/#/portal/lab-order/${token.trim()}`;
	void copyToClinicClipboard(url).then((ok) => {
		if (ok) {
			showToast("Ссылка для техника скопирована в буфер обмена", "success");
		} else {
			showToast("Не удалось скопировать ссылку для техника", "warning");
		}
	});
}

export async function executeLabPayFromCashbox(
	order: DentalLabOrderData,
	fetchOrders: () => Promise<void>,
): Promise<void> {
	if (!order.id) return;
	// Финансовая честность (Мандаты 8e, 8n, 8bm): расчеты строго в копейках, без клиентского float-деления
	const materialKey = order.materialId || order.material || order.constructionType;
	const metaKopecks = materialKey ? getMaterialMeta(materialKey)?.baseLabCostKopecks : undefined;

	let costKopecks: number | undefined = undefined;
	if (typeof order.labCostKopecks === "number" && order.labCostKopecks > 0) {
		costKopecks = order.labCostKopecks;
	} else if (typeof order.costKopecks === "number" && order.costKopecks > 0) {
		costKopecks = order.costKopecks;
	} else if (typeof order.labCostRub === "number" && order.labCostRub > 0) {
		costKopecks = Number(rublesToKopecks(order.labCostRub));
	} else if (typeof order.costRub === "number" && order.costRub > 0) {
		costKopecks = Number(rublesToKopecks(order.costRub));
	} else if (typeof metaKopecks === "number" && metaKopecks > 0) {
		costKopecks = metaKopecks;
	}

	const paymentAmountKopecks = costKopecks !== undefined && costKopecks > 0 ? costKopecks : 0;

	if (paymentAmountKopecks <= 0) {
		const zeroLabel = formatCompactMinorDisplayMoney(0n);
		const errMsg = `Себестоимость наряда ЗТЛ не определена или равна ${zeroLabel}. Проверьте конструкцию перед оплатой технику.`;
		showToast(errMsg, "error");
		throw new Error(errMsg);
	}

	const res = await fetch(`/api/lab/orders/${order.id}/pay`, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
			...denteClinicalMutationHeaders(),
		},
		body: JSON.stringify({
			amountKopecks: paymentAmountKopecks,
			notes: `Оплата себестоимости ЗТЛ (зуб ${order.toothFdi || "—"})`,
		}),
	});
	if (!res.ok) {
		let parsedMessage: string | undefined;
		try {
			const rawErr: unknown = await res.json();
			parsedMessage = readOptionalStringProp(unwrapApiEnvelope(rawErr), "message") ?? readOptionalStringProp(rawErr, "message");
		} catch (parseErr) {
			clientLogger.warn("[labOrderActionHelpers] Pay error JSON parse failed", {
				orderId: order.id,
				status: res.status,
				error: String(parseErr),
			});
		}
		const errMsg = parsedMessage || "Ошибка оплаты наряда из кассы";
		showToast(errMsg, "error");
		throw new Error(errMsg);
	}
	const formattedCost = formatCompactMinorDisplayMoney(BigInt(paymentAmountKopecks));
	showToast(`Наряд ЗТЛ оплачен из кассы (${formattedCost})`, "success");
	void fetchOrders();
}
