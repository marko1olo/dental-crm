import { readApiErrorMessage } from "../../lib/apiResponseHandler";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders";

export interface LiveInvoiceCreateItemPayload {
	readonly nameRu: string;
	readonly title: string;
	readonly code804n: string;
	readonly toothNumber: number;
	readonly toothCode: string;
	readonly priceKopecks: number;
	readonly priceRub: number;
	readonly unitPriceRub: number;
	readonly quantity: number;
	readonly discountRub: number;
	readonly totalRub: number;
}

export interface LiveInvoiceCreatePayload {
	readonly patientId: string;
	readonly totalAmountRub: number;
	readonly totalAmountKopecks: number;
	readonly discountRub: number;
	readonly discountPercent: number;
	readonly clientMutationId: string;
	readonly items: readonly LiveInvoiceCreateItemPayload[];
	readonly notes: string;
}

export async function createLiveInvoiceApi(
	payload: LiveInvoiceCreatePayload,
	idempotencyKey: string,
): Promise<void> {
	const response = await fetch("/api/invoices", {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			"Idempotency-Key": idempotencyKey,
		}),
		body: JSON.stringify(payload),
	});

	if (!response.ok) {
		const errorMessage = await readApiErrorMessage(
			response,
			`Ошибка сервера: ${response.status}`,
		);
		throw new Error(errorMessage);
	}
}
