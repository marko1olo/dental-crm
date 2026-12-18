import { z } from "zod";
import type { BillingPeriodMonths, TariffCode } from "../data/tariffsConfig";
import { DPA_VERSION } from "./siteConfig";

/**
 * Зеркало боевого контракта SaasCheckoutInputSchema (apps/control-plane,
 * источник истины — apps/control-plane/src/types/controlPlaneTypes.ts).
 * Схема .strict(), как и на бэке: неизвестные поля отбраковываются здесь,
 * а не 400-й ошибкой relay.
 */
export const CheckoutApiRequestSchema = z
	.object({
		clinicName: z.string().trim().min(2).max(160),
		inn: z.string().regex(/^\d{10}(\d{2})?$/, "ИНН должен содержать 10 или 12 цифр"),
		contactEmail: z.string().trim().email().max(160),
		contactPhone: z.string().trim().min(7).max(32),
		planCode: z.enum(["solo", "clinic", "network"]),
		chairsCount: z.number().int().min(1).max(200),
		months: z.number().int().min(1).max(36),
		paymentMethod: z.enum(["sbp", "invoice_inn"]),
		referralCode: z.string().regex(/^[A-Z0-9_-]{3,32}$/).optional(),
		dpaAccepted: z.literal(true),
		dpaVersion: z.string().min(1).max(32),
	})
	.strict();

export type CheckoutApiRequest = z.infer<typeof CheckoutApiRequestSchema>;

/** Классифицированный ответ релея на создание заказа. */
export type CheckoutOrderSummary = {
	readonly id: string;
	readonly status: string;
	readonly paymentUrl: string | null;
	readonly invoiceNumber: string | null;
	readonly netAmountKopecks: number;
};

interface CheckoutApiResponseShape {
	readonly ok?: unknown;
	readonly data?: {
		readonly order?: {
			readonly id?: unknown;
			readonly status?: unknown;
			readonly paymentUrl?: unknown;
			readonly invoiceNumber?: unknown;
			readonly netAmountKopecks?: unknown;
		};
	};
}

export type PaidTariffCode = Exclude<TariffCode, "start_free">;

export function mapTariffCodeToPlanCode(tariff: PaidTariffCode): "solo" | "clinic" | "network" {
	switch (tariff) {
		case "solo_1_3":
			return "solo";
		case "clinic_pro":
			return "clinic";
		case "network_enterprise":
			return "network";
	}
}

export function mapPaymentMethod(method: "sbp" | "invoice_b2b"): "sbp" | "invoice_inn" {
	return method === "invoice_b2b" ? "invoice_inn" : method;
}

export interface CheckoutOrderInput {
	readonly tariffCode: TariffCode;
	readonly chairsCount: number;
	readonly periodMonths: BillingPeriodMonths;
	readonly paymentMethod: "sbp" | "invoice_b2b";
	readonly clinicName: string;
	readonly inn: string;
	readonly contactEmail: string;
	readonly contactPhone: string;
	readonly partnerCode: string;
	readonly dpaAccepted: true;
}

/**
 * Чистый маппинг формы витрины в контракт control-plane c финальной проверкой
 * по зеркалу схемы. Бросает ошибку с сообщением для пользователя, если данные
 * не проходят контракт.
 */
export function buildCheckoutPayload(input: CheckoutOrderInput): CheckoutApiRequest {
	if (input.tariffCode === "start_free") {
		throw new Error("Тариф «Старт» бесплатен и не оформляется как заказ — активируйте программу без заявки.");
	}
	const normalizedPartner = input.partnerCode.trim().toUpperCase();
	let referralCode: string | undefined;
	if (normalizedPartner.length > 0) {
		if (!/^[A-Z0-9_-]{3,32}$/.test(normalizedPartner)) {
			throw new Error(
				"Код партнёра должен содержать 3–32 символа: латиница в верхнем регистре, цифры, дефис или подчёркивание.",
			);
		}
		referralCode = normalizedPartner;
	}
	const parsed = CheckoutApiRequestSchema.safeParse({
		clinicName: input.clinicName.trim(),
		inn: input.inn.trim(),
		contactEmail: input.contactEmail.trim(),
		contactPhone: input.contactPhone.trim(),
		planCode: mapTariffCodeToPlanCode(input.tariffCode),
		chairsCount: input.chairsCount,
		months: input.periodMonths,
		paymentMethod: mapPaymentMethod(input.paymentMethod),
		...(referralCode ? { referralCode } : {}),
		dpaAccepted: true,
		dpaVersion: DPA_VERSION,
	});
	if (!parsed.success) {
		throw new Error(parsed.error.issues[0]?.message ?? "Заявка не проходит проверку данных");
	}
	return parsed.data;
}

export type CheckoutSubmitResult =
	| { readonly ok: true; readonly order: CheckoutOrderSummary }
	| {
			readonly ok: false;
			readonly kind: "validation" | "server" | "network";
			readonly message: string;
	  };

export interface CheckoutSubmitDeps {
	readonly endpoint: string;
	readonly fetchImpl: typeof fetch;
	readonly newIdempotencyKey: () => string;
}

function readOrderSummary(raw: CheckoutApiResponseShape): CheckoutOrderSummary | null {
	const order = raw.data?.order;
	if (!order || typeof order.id !== "string" || order.id.length === 0) {
		return null;
	}
	return {
		id: order.id,
		status: typeof order.status === "string" ? order.status : "unknown",
		paymentUrl: typeof order.paymentUrl === "string" ? order.paymentUrl : null,
		invoiceNumber: typeof order.invoiceNumber === "string" ? order.invoiceNumber : null,
		netAmountKopecks: typeof order.netAmountKopecks === "number" ? order.netAmountKopecks : 0,
	};
}

/**
 * Боевой POST чекаута с UUID-ключом идемпотентности.
 * Ошибки классифицируются и выдаются наверх с сообщением для пользователя —
 * ничего не проглатывается и не имитируется.
 */
export async function submitCheckoutOrder(
	input: CheckoutOrderInput,
	deps: CheckoutSubmitDeps,
): Promise<CheckoutSubmitResult> {
	let payload: CheckoutApiRequest;
	try {
		payload = buildCheckoutPayload(input);
	} catch (err) {
		return {
			ok: false,
			kind: "validation",
			message: err instanceof Error ? err.message : "Проверьте заполнение формы",
		};
	}

	let response: Response;
	try {
		response = await deps.fetchImpl(deps.endpoint, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"Idempotency-Key": deps.newIdempotencyKey(),
			},
			body: JSON.stringify(payload),
		});
	} catch (err) {
		console.warn("[DENTE Website] Checkout submit network failure:", err);
		return {
			ok: false,
			kind: "network",
			message: "Сервис оплаты недоступен. Проверьте связь и попробуйте ещё раз — форма сохранена.",
		};
	}

	if (response.status === 201) {
		const raw: unknown = await response.json();
		const order = readOrderSummary(raw as CheckoutApiResponseShape);
		if (!order) {
			return {
				ok: false,
				kind: "server",
				message: "Сервис оплаты вернул некорректный ответ. Заявка зафиксирована, но номер заказа не получен — попробуйте обновить страницу.",
			};
		}
		return { ok: true, order };
	}

	if (response.status === 400 || response.status === 422) {
		const raw: unknown = await response.json().catch(() => null);
		const issues = (raw as { issues?: Array<{ message?: unknown }> } | null)?.issues;
		const first: unknown = issues?.find((i) => typeof i?.message === "string")?.message;
		return {
			ok: false,
			kind: "validation",
			message: typeof first === "string" ? first : "Сервис оплаты отклонил данные заявки. Проверьте поля и попробуйте ещё раз.",
		};
	}

	if (response.status === 429) {
		return {
			ok: false,
			kind: "server",
			message: "Слишком много заявок подряд. Подождите минуту и попробуйте ещё раз.",
		};
	}

	return {
		ok: false,
		kind: "server",
		message: "Сервис оплаты временно недоступен. Попробуйте ещё раз позже — данные формы сохранены.",
	};
}
