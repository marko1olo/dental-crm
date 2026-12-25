import { z } from "zod";
import { generateUuidV7 } from "../../../../packages/shared/src/sync/hashing";
import { DPA_VERSION } from "../data/legalDocuments";
import type { BillingPeriodMonths, TariffCode } from "../data/tariffsConfig";

export const CHECKOUT_ENDPOINT = "/api/control-plane/checkout";
export const CHECKOUT_TIMEOUT_MS = 15_000;

export type ControlPlanePlanCode = "solo" | "clinic" | "network";
export type ControlPlanePaymentMethod = "sbp" | "invoice_inn";

export interface ControlPlaneCheckoutPayload {
	readonly clinicName: string;
	readonly inn: string;
	readonly contactEmail: string;
	readonly contactPhone: string;
	readonly planCode: ControlPlanePlanCode;
	readonly chairsCount: number;
	readonly months: BillingPeriodMonths;
	readonly paymentMethod: ControlPlanePaymentMethod;
	readonly referralCode?: string | undefined;
	readonly tradeInSourceCrm?: string | undefined;
	readonly tradeInProofRef?: string | undefined;
	readonly dpaAccepted: true;
	readonly dpaVersion: string;
}

const ServerOrderSchema = z.object({
	id: z.string().min(1),
	planCode: z.enum(["solo", "clinic", "network"]),
	chairsCount: z.number().int().positive(),
	months: z.number().int().positive(),
	paymentMethod: z.enum(["sbp", "yookassa", "invoice_inn", "trade_in"]),
	grossAmountKopecks: z.number().int().nonnegative(),
	tradeInDiscountKopecks: z.number().int().nonnegative(),
	netAmountKopecks: z.number().int().nonnegative(),
	status: z.enum(["pending_payment", "paid", "failed", "refunded"]),
	paymentUrl: z.string().nullable(),
	invoiceNumber: z.string().nullable(),
});

const CheckoutSuccessEnvelopeSchema = z.object({
	ok: z.literal(true),
	data: z.object({
		order: ServerOrderSchema,
		orderAccessToken: z.string(),
		idempotentReplay: z.boolean().optional(),
	}),
});

const CheckoutErrorEnvelopeSchema = z.object({
	ok: z.literal(false),
	error: z.string().optional(),
	message: z.string().optional(),
});

export type ConfirmedCheckoutOrder = z.infer<typeof ServerOrderSchema>;

export type CheckoutSubmitResult =
	| {
			readonly ok: true;
			readonly order: ConfirmedCheckoutOrder;
			readonly safePaymentUrl: string | null;
			readonly idempotentReplay: boolean;
			readonly idempotencyKey: string;
	  }
	| {
			readonly ok: false;
			readonly code: string;
			readonly message: string;
			readonly retryable: boolean;
			readonly idempotencyKey: string;
	  };

export function mapTariffToControlPlanePlan(code: TariffCode): ControlPlanePlanCode | null {
	if (code === "solo_1_3") return "solo";
	if (code === "clinic_pro") return "clinic";
	if (code === "network_enterprise") return "network";
	return null;
}

export function mapPaymentMethodToControlPlane(
	method: "sbp" | "invoice_b2b",
): ControlPlanePaymentMethod {
	return method === "invoice_b2b" ? "invoice_inn" : "sbp";
}

export function toSafeHttpsUrl(raw: string | null): string | null {
	if (!raw) return null;
	const trimmed = raw.trim();
	if (!/^https:\/\//i.test(trimmed)) return null;
	try {
		const parsed = new URL(trimmed);
		if (parsed.protocol !== "https:") return null;
		return parsed.toString();
	} catch (urlErr) {
		console.warn("[dente-website] rejected invalid paymentUrl from server", {
			reason: urlErr instanceof Error ? urlErr.message : String(urlErr),
		});
		return null;
	}
}

export function buildControlPlaneCheckoutPayload(params: {
	readonly clinicName: string;
	readonly inn: string;
	readonly contactEmail: string;
	readonly contactPhone: string;
	readonly planCode: ControlPlanePlanCode;
	readonly chairsCount: number;
	readonly months: BillingPeriodMonths;
	readonly paymentMethod: ControlPlanePaymentMethod;
	readonly referralCode?: string | undefined;
	readonly tradeInSourceCrm?: string | undefined;
	readonly tradeInProofRef?: string | undefined;
}): ControlPlaneCheckoutPayload {
	const normalizedReferral = params.referralCode?.trim().toUpperCase();
	const normalizedTradeInCrm = params.tradeInSourceCrm?.trim();
	const normalizedTradeInProof = params.tradeInProofRef?.trim();
	const includeTradeIn = Boolean(
		normalizedTradeInCrm && normalizedTradeInCrm !== "none" && normalizedTradeInProof,
	);

	return {
		clinicName: params.clinicName.trim(),
		inn: params.inn.trim(),
		contactEmail: params.contactEmail.trim(),
		contactPhone: params.contactPhone.trim(),
		planCode: params.planCode,
		chairsCount: params.chairsCount,
		months: params.months,
		paymentMethod: params.paymentMethod,
		...(normalizedReferral ? { referralCode: normalizedReferral } : {}),
		...(includeTradeIn && normalizedTradeInCrm && normalizedTradeInProof
			? {
					tradeInSourceCrm: normalizedTradeInCrm,
					tradeInProofRef: normalizedTradeInProof,
				}
			: {}),
		dpaAccepted: true,
		dpaVersion: DPA_VERSION,
	};
}

export function buildCheckoutPayloadSignature(payload: ControlPlaneCheckoutPayload): string {
	return JSON.stringify([
		payload.clinicName,
		payload.inn,
		payload.contactEmail,
		payload.contactPhone,
		payload.planCode,
		payload.chairsCount,
		payload.months,
		payload.paymentMethod,
		payload.referralCode ?? "",
		payload.tradeInSourceCrm ?? "",
		payload.tradeInProofRef ?? "",
		payload.dpaVersion,
	]);
}

export function resolveCheckoutErrorMessage(
	status: number,
	code: string | undefined,
	serverMessage: string | undefined,
): string {
	if (code === "RATE_LIMIT_EXCEEDED" || status === 429) {
		return "Слишком много запросов с вашего адреса. Подождите минуту — данные формы сохранены, затем нажмите «Повторить».";
	}
	if (code === "REFERRAL_PARTNER_NOT_FOUND") {
		return "Код партнёра не найден. Проверьте написание или очистите поле «Код партнёра» и повторите отправку.";
	}
	if (code === "TRADE_IN_PROOF_REQUIRED") {
		return "Для зачёта старой подписки укажите название программы и номер договора или счёта.";
	}
	if (code === "VALIDATION_ERROR" || status === 400) {
		return "Сервер не принял часть полей заказа. Проверьте название клиники, ИНН (10 или 12 цифр), телефон и почту — форма не сброшена.";
	}
	if (code === "CONTROL_PLANE_DISABLED_ON_GATEWAY" || status === 404) {
		return "Сервис оформления заказов на этом адресе сейчас недоступен. Попробуйте позже или откройте бесплатную песочницу.";
	}
	if (serverMessage && serverMessage.trim().length > 0 && !/error|exception|failed/i.test(serverMessage)) {
		return `${serverMessage.trim()} Данные формы сохранены в окне.`;
	}
	return "Не удалось оформить заказ на сервере. Деньги не списаны, данные формы сохранены — попробуйте ещё раз.";
}

export function createCheckoutIdempotencyKey(): string {
	return generateUuidV7();
}

export async function submitControlPlaneCheckout(params: {
	readonly payload: ControlPlaneCheckoutPayload;
	readonly idempotencyKey?: string | undefined;
	readonly fetchFn?: typeof fetch | undefined;
	readonly endpoint?: string | undefined;
}): Promise<CheckoutSubmitResult> {
	const idempotencyKey = params.idempotencyKey ?? createCheckoutIdempotencyKey();
	const fetchImpl = params.fetchFn ?? fetch;
	const endpoint = params.endpoint ?? CHECKOUT_ENDPOINT;

	const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
	const timeoutId = controller
		? setTimeout(() => {
				controller.abort();
			}, CHECKOUT_TIMEOUT_MS)
		: null;

	try {
		const res = await fetchImpl(endpoint, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"Idempotency-Key": idempotencyKey,
			},
			body: JSON.stringify(params.payload),
			...(controller ? { signal: controller.signal } : {}),
		});

		const rawText = await res.text();
		let parsedJson: unknown = null;
		if (rawText.trim().length > 0) {
			try {
				parsedJson = JSON.parse(rawText);
			} catch (parseErr) {
				console.warn("[dente-website] checkout non-JSON response", {
					status: res.status,
					error: parseErr instanceof Error ? parseErr.message : String(parseErr),
				});
				return {
					ok: false,
					code: "INVALID_RESPONSE",
					message:
						"Сервер ответил в неожиданном формате. Заказ не подтверждён, данные формы сохранены — нажмите «Повторить» чуть позже.",
					retryable: true,
					idempotencyKey,
				};
			}
		}

		if (!res.ok) {
			const errorBody = CheckoutErrorEnvelopeSchema.safeParse(parsedJson);
			const errCode = errorBody.success ? errorBody.data.error : undefined;
			const errMsg = errorBody.success ? errorBody.data.message : undefined;
			return {
				ok: false,
				code: errCode ?? `HTTP_${res.status}`,
				message: resolveCheckoutErrorMessage(res.status, errCode, errMsg),
				retryable: res.status >= 500 || res.status === 429,
				idempotencyKey,
			};
		}

		const successBody = CheckoutSuccessEnvelopeSchema.safeParse(parsedJson);
		if (!successBody.success) {
			console.warn("[dente-website] checkout envelope mismatch", successBody.error.issues);
			return {
				ok: false,
				code: "INVALID_ENVELOPE",
				message:
					"Ответ сервера не содержит данных заказа. Мы не показываем подтверждение без номера счёта — данные сохранены, нажмите «Повторить».",
				retryable: true,
				idempotencyKey,
			};
		}

		return {
			ok: true,
			order: successBody.data.data.order,
			safePaymentUrl: toSafeHttpsUrl(successBody.data.data.order.paymentUrl),
			idempotentReplay: Boolean(successBody.data.data.idempotentReplay),
			idempotencyKey,
		};
	} catch (networkErr) {
		const isAbort = networkErr instanceof Error && networkErr.name === "AbortError";
		console.warn("[dente-website] checkout request failed", {
			reason: networkErr instanceof Error ? networkErr.message : String(networkErr),
		});
		return {
			ok: false,
			code: isAbort ? "TIMEOUT" : "NETWORK_ERROR",
			message: isAbort
				? "Сервер не ответил вовремя. Заявка могла не дойти — данные сохранены в окне, нажмите «Повторить» (повторный заказ с тем же ключом не создастся)."
				: "Нет связи с сервером оформления заказов. Деньги не списаны, данные формы сохранены — проверьте интернет и нажмите «Повторить».",
			retryable: true,
			idempotencyKey,
		};
	} finally {
		if (timeoutId !== null) {
			clearTimeout(timeoutId);
		}
	}
}
