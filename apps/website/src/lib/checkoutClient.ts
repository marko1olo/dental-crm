import { z } from "zod";
import { generateUuidV7 } from "../../../../packages/shared/src/sync/hashing";
import { DPA_VERSION } from "../data/legalDocuments";
import type { BillingPeriodMonths, DeploymentMode, TariffCode } from "../data/tariffsConfig";

export const CHECKOUT_ENDPOINT = "/api/control-plane/checkout";
export const CHECKOUT_TIMEOUT_MS = 15_000;
export const CHECKOUT_ORDER_STORAGE_KEY = "dente_last_checkout_order_v1";
const UNROUTED_PAYMENT_HOSTS: ReadonlySet<string> = new Set(["pay.dentecrm.ru"]);

export type ControlPlanePlanCode = "solo" | "clinic" | "network";
export type ControlPlanePaymentMethod = "sbp" | "invoice_inn";
export type ControlPlaneDeploymentMode = "cloud_saas" | "desktop_relay" | "air_gapped";
export type CheckoutAbVariant = "a" | "b" | "c" | "d" | "direct";

export interface CheckoutAttribution {
	readonly abVariant?: CheckoutAbVariant | undefined;
	readonly utmSource?: string | undefined;
	readonly utmMedium?: string | undefined;
	readonly utmCampaign?: string | undefined;
	readonly utmContent?: string | undefined;
	readonly utmTerm?: string | undefined;
}

export interface ControlPlaneCheckoutPayload {
	readonly clinicName: string;
	readonly inn: string;
	readonly contactEmail: string;
	readonly contactPhone: string;
	readonly planCode: ControlPlanePlanCode;
	readonly chairsCount: number;
	readonly months: BillingPeriodMonths;
	readonly paymentMethod: ControlPlanePaymentMethod;
	readonly deploymentMode?: ControlPlaneDeploymentMode | undefined;
	readonly referralCode?: string | undefined;
	readonly tradeInSourceCrm?: string | undefined;
	readonly tradeInProofRef?: string | undefined;
	readonly abVariant?: CheckoutAbVariant | undefined;
	readonly utmSource?: string | undefined;
	readonly utmMedium?: string | undefined;
	readonly utmCampaign?: string | undefined;
	readonly utmContent?: string | undefined;
	readonly utmTerm?: string | undefined;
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

export const SavedCheckoutOrderAccessSchema = z.object({
	orderId: z.string().min(1).max(128),
	orderAccessToken: z.string().min(1).max(512),
	invoiceNumber: z.string().min(1).max(128).nullable().optional(),
});

export type SavedCheckoutOrderAccess = z.infer<typeof SavedCheckoutOrderAccessSchema>;

const OrderStatusSuccessEnvelopeSchema = z.object({
	ok: z.literal(true),
	data: ServerOrderSchema.extend({
		paidAt: z.string().nullable().optional(),
	}),
});

export type CheckoutOrderStatusSnapshot = z.infer<typeof OrderStatusSuccessEnvelopeSchema>["data"];

export type CheckoutOrderStatusResult =
	| {
			readonly ok: true;
			readonly order: CheckoutOrderStatusSnapshot;
			readonly safePaymentUrl: string | null;
	  }
	| {
			readonly ok: false;
			readonly code: string;
			readonly message: string;
			readonly retryable: boolean;
	  };

export type CheckoutSubmitResult =
	| {
			readonly ok: true;
			readonly order: ConfirmedCheckoutOrder;
			readonly orderAccessToken: string | null;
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

export function mapDeploymentModeToControlPlane(
	mode: DeploymentMode | "local_lan" | "solo_local",
): ControlPlaneDeploymentMode {
	if (mode === "cloud_saas") return "cloud_saas";
	if (mode === "desktop_local" || mode === "solo_local") return "air_gapped";
	return "desktop_relay";
}

function normalizeAttributionValue(raw: unknown, maxLen: number): string | undefined {
	if (typeof raw !== "string") return undefined;
	const trimmed = raw.trim();
	if (!trimmed) return undefined;
	return trimmed.slice(0, maxLen);
}

function normalizeAbVariant(raw: unknown): CheckoutAbVariant | undefined {
	if (typeof raw !== "string") return undefined;
	const lower = raw.trim().toLowerCase();
	if (lower === "a" || lower === "b" || lower === "c" || lower === "d" || lower === "direct") {
		return lower;
	}
	return undefined;
}

/**
 * Безопасно читает UTM-метки и A/B-вариант из URL и `sessionStorage("dente_attribution")`
 * для проброса в чекаут без нарушения `.strict()` контракта control-plane.
 */
export function readStoredCheckoutAttribution(
	search = typeof window !== "undefined" ? window.location.search : "",
	storage: Pick<Storage, "getItem"> | null = typeof sessionStorage !== "undefined"
		? sessionStorage
		: null,
): CheckoutAttribution {
	const merged: Record<string, string> = {};
	if (storage) {
		try {
			const raw = storage.getItem("dente_attribution");
			if (raw) {
				const parsed: unknown = JSON.parse(raw);
				if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
					for (const [k, v] of Object.entries(parsed)) {
						if (typeof v === "string" && v.trim()) {
							merged[k] = v.trim();
						}
					}
				}
			}
		} catch (err) {
			console.warn("[dente-website] attribution storage parse skipped", err);
		}
	}
	if (search) {
		const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
		for (const key of [
			"utm_source",
			"utm_medium",
			"utm_campaign",
			"utm_content",
			"utm_term",
			"ab_variant",
			"ab",
			"variant",
		]) {
			const val = params.get(key)?.trim();
			if (val) merged[key] = val;
		}
	}

	const abVariant = normalizeAbVariant(merged.ab_variant ?? merged.ab ?? merged.variant);
	const utmSource = normalizeAttributionValue(merged.utm_source, 80);
	const utmMedium = normalizeAttributionValue(merged.utm_medium, 80);
	const utmCampaign = normalizeAttributionValue(merged.utm_campaign, 120);
	const utmContent = normalizeAttributionValue(merged.utm_content, 120);
	const utmTerm = normalizeAttributionValue(merged.utm_term, 120);

	return {
		...(abVariant ? { abVariant } : {}),
		...(utmSource ? { utmSource } : {}),
		...(utmMedium ? { utmMedium } : {}),
		...(utmCampaign ? { utmCampaign } : {}),
		...(utmContent ? { utmContent } : {}),
		...(utmTerm ? { utmTerm } : {}),
	};
}

export function toSafeHttpsUrl(raw: string | null): string | null {
	if (!raw) return null;
	const trimmed = raw.trim();
	if (!/^https:\/\//i.test(trimmed)) return null;
	try {
		const parsed = new URL(trimmed);
		if (parsed.protocol !== "https:") return null;
		if (parsed.username || parsed.password) return null;
		return parsed.toString();
	} catch (urlErr) {
		console.warn("[dente-website] rejected invalid paymentUrl from server", {
			reason: urlErr instanceof Error ? urlErr.message : String(urlErr),
		});
		return null;
	}
}

/**
 * Returns an HTTPS payment URL safe to expose as a live CTA button,
 * suppressing unrouted placeholder hosts until acquiring is live in Caddy.
 */
export function toDisplayablePaymentUrl(raw: string | null): string | null {
	const safe = toSafeHttpsUrl(raw);
	if (!safe) return null;
	try {
		const host = new URL(safe).hostname.toLowerCase();
		if (UNROUTED_PAYMENT_HOSTS.has(host)) {
			return null;
		}
		return safe;
	} catch (urlErr) {
		console.warn("[dente-website] rejected paymentUrl host check", {
			reason: urlErr instanceof Error ? urlErr.message : String(urlErr),
		});
		return null;
	}
}

export function formatCheckoutOrderStatusRu(
	status: ConfirmedCheckoutOrder["status"],
): string {
	switch (status) {
		case "paid":
			return "Оплачено";
		case "pending_payment":
			return "Ожидает оплату";
		case "failed":
			return "Не оплачено";
		case "refunded":
			return "Возврат";
	}
}

function getDefaultSessionStorage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> | null {
	try {
		return typeof sessionStorage !== "undefined" ? sessionStorage : null;
	} catch (storageErr) {
		console.warn("[dente-website] sessionStorage unavailable", storageErr);
		return null;
	}
}

export function saveCheckoutOrderAccess(
	access: SavedCheckoutOrderAccess,
	storage: Pick<Storage, "setItem"> | null = getDefaultSessionStorage(),
): boolean {
	if (!storage) return false;
	const parsed = SavedCheckoutOrderAccessSchema.safeParse(access);
	if (!parsed.success) return false;
	try {
		storage.setItem(CHECKOUT_ORDER_STORAGE_KEY, JSON.stringify(parsed.data));
		return true;
	} catch (err) {
		console.warn("[dente-website] failed to persist checkout order access in sessionStorage", err);
		return false;
	}
}

export function readSavedCheckoutOrderAccess(
	storage: Pick<Storage, "getItem"> | null = getDefaultSessionStorage(),
): SavedCheckoutOrderAccess | null {
	if (!storage) return null;
	try {
		const raw = storage.getItem(CHECKOUT_ORDER_STORAGE_KEY);
		if (!raw) return null;
		const parsedJson: unknown = JSON.parse(raw);
		const parsed = SavedCheckoutOrderAccessSchema.safeParse(parsedJson);
		return parsed.success ? parsed.data : null;
	} catch (err) {
		console.warn("[dente-website] failed to read checkout order access from sessionStorage", err);
		return null;
	}
}

export function clearSavedCheckoutOrderAccess(
	storage: Pick<Storage, "removeItem"> | null = getDefaultSessionStorage(),
): void {
	if (!storage) return;
	try {
		storage.removeItem(CHECKOUT_ORDER_STORAGE_KEY);
	} catch (err) {
		console.warn("[dente-website] failed to clear checkout order access from sessionStorage", err);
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
	readonly deploymentMode?: DeploymentMode | ControlPlaneDeploymentMode | "local_lan" | "solo_local" | undefined;
	readonly referralCode?: string | undefined;
	readonly tradeInSourceCrm?: string | undefined;
	readonly tradeInProofRef?: string | undefined;
	readonly abVariant?: CheckoutAbVariant | undefined;
	readonly utmSource?: string | undefined;
	readonly utmMedium?: string | undefined;
	readonly utmCampaign?: string | undefined;
	readonly utmContent?: string | undefined;
	readonly utmTerm?: string | undefined;
}): ControlPlaneCheckoutPayload {
	const normalizedReferral = params.referralCode?.trim().toUpperCase();
	const normalizedTradeInCrm = params.tradeInSourceCrm?.trim();
	const normalizedTradeInProof = params.tradeInProofRef?.trim();
	const includeTradeIn = Boolean(
		normalizedTradeInCrm && normalizedTradeInCrm !== "none" && normalizedTradeInProof,
	);
	const resolvedDeploymentMode: ControlPlaneDeploymentMode | undefined =
		params.deploymentMode === undefined
			? undefined
			: params.deploymentMode === "cloud_saas" ||
				params.deploymentMode === "desktop_relay" ||
				params.deploymentMode === "air_gapped"
			? params.deploymentMode
			: mapDeploymentModeToControlPlane(params.deploymentMode);
	const abVariant = normalizeAbVariant(params.abVariant);
	const utmSource = normalizeAttributionValue(params.utmSource, 80);
	const utmMedium = normalizeAttributionValue(params.utmMedium, 80);
	const utmCampaign = normalizeAttributionValue(params.utmCampaign, 120);
	const utmContent = normalizeAttributionValue(params.utmContent, 120);
	const utmTerm = normalizeAttributionValue(params.utmTerm, 120);

	return {
		clinicName: params.clinicName.trim(),
		inn: params.inn.trim(),
		contactEmail: params.contactEmail.trim(),
		contactPhone: params.contactPhone.trim(),
		planCode: params.planCode,
		chairsCount: params.chairsCount,
		months: params.months,
		paymentMethod: params.paymentMethod,
		...(resolvedDeploymentMode ? { deploymentMode: resolvedDeploymentMode } : {}),
		...(normalizedReferral ? { referralCode: normalizedReferral } : {}),
		...(includeTradeIn && normalizedTradeInCrm && normalizedTradeInProof
			? {
					tradeInSourceCrm: normalizedTradeInCrm,
					tradeInProofRef: normalizedTradeInProof,
				}
			: {}),
		...(abVariant ? { abVariant } : {}),
		...(utmSource ? { utmSource } : {}),
		...(utmMedium ? { utmMedium } : {}),
		...(utmCampaign ? { utmCampaign } : {}),
		...(utmContent ? { utmContent } : {}),
		...(utmTerm ? { utmTerm } : {}),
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
		payload.deploymentMode ?? "",
		payload.referralCode ?? "",
		payload.tradeInSourceCrm ?? "",
		payload.tradeInProofRef ?? "",
		payload.abVariant ?? "",
		payload.utmSource ?? "",
		payload.utmMedium ?? "",
		payload.utmCampaign ?? "",
		payload.utmContent ?? "",
		payload.utmTerm ?? "",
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

		const rawToken = successBody.data.data.orderAccessToken.trim();
		return {
			ok: true,
			order: successBody.data.data.order,
			orderAccessToken: rawToken.length > 0 ? rawToken : null,
			safePaymentUrl: toDisplayablePaymentUrl(successBody.data.data.order.paymentUrl),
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

export async function fetchControlPlaneOrderStatus(params: {
	readonly orderId: string;
	readonly orderAccessToken: string;
	readonly fetchFn?: typeof fetch | undefined;
	readonly endpointBase?: string | undefined;
}): Promise<CheckoutOrderStatusResult> {
	const orderId = params.orderId.trim();
	const token = params.orderAccessToken.trim();
	if (!orderId || !token) {
		return {
			ok: false,
			code: "MISSING_ACCESS",
			message: "Недостаточно данных, чтобы проверить статус заказа. Оформите заказ заново или проверьте почту.",
			retryable: false,
		};
	}

	const fetchImpl = params.fetchFn ?? fetch;
	const base = (params.endpointBase ?? CHECKOUT_ENDPOINT).replace(/\/+$/, "");
	const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
	const timeoutId = controller
		? setTimeout(() => {
				controller.abort();
			}, CHECKOUT_TIMEOUT_MS)
		: null;

	try {
		const res = await fetchImpl(`${base}/${encodeURIComponent(orderId)}`, {
			method: "GET",
			headers: {
				"x-control-plane-access-token": token,
			},
			...(controller ? { signal: controller.signal } : {}),
		});

		const rawText = await res.text();
		let parsedJson: unknown = null;
		if (rawText.trim().length > 0) {
			try {
				parsedJson = JSON.parse(rawText);
			} catch (parseErr) {
				console.warn("[dente-website] order status non-JSON response", {
					status: res.status,
					error: parseErr instanceof Error ? parseErr.message : String(parseErr),
				});
				return {
					ok: false,
					code: "INVALID_RESPONSE",
					message: "Сервер ответил в неожиданном формате. Статус не обновился — нажмите «Повторить» чуть позже.",
					retryable: true,
				};
			}
		}

		if (!res.ok) {
			const errorBody = CheckoutErrorEnvelopeSchema.safeParse(parsedJson);
			const errCode = errorBody.success ? errorBody.data.error : undefined;
			if (res.status === 403) {
				return {
					ok: false,
					code: errCode ?? "FORBIDDEN",
					message: "Не удалось подтвердить доступ к этому заказу. Проверьте письмо со счётом или оформите новый заказ.",
					retryable: false,
				};
			}
			if (res.status === 404) {
				return {
					ok: false,
					code: errCode ?? "ORDER_NOT_FOUND",
					message: "Заказ не найден на сервере. Возможно, ссылка устарела — проверьте почту или оформите заказ заново.",
					retryable: false,
				};
			}
			if (res.status === 429) {
				return {
					ok: false,
					code: errCode ?? "RATE_LIMIT_EXCEEDED",
					message: "Слишком много проверок подряд. Подождите минуту и нажмите «Повторить».",
					retryable: true,
				};
			}
			return {
				ok: false,
				code: errCode ?? `HTTP_${res.status}`,
				message: "Не удалось получить статус заказа. Нажмите «Повторить» через пару секунд.",
				retryable: true,
			};
		}

		const statusBody = OrderStatusSuccessEnvelopeSchema.safeParse(parsedJson);
		if (!statusBody.success) {
			console.warn("[dente-website] order status envelope mismatch", statusBody.error.issues);
			return {
				ok: false,
				code: "INVALID_ENVELOPE",
				message: "Ответ сервера не содержит статус заказа. Попробуйте проверить позже.",
				retryable: true,
			};
		}

		return {
			ok: true,
			order: statusBody.data.data,
			safePaymentUrl: toDisplayablePaymentUrl(statusBody.data.data.paymentUrl),
		};
	} catch (networkErr) {
		const isAbort = networkErr instanceof Error && networkErr.name === "AbortError";
		console.warn("[dente-website] order status check failed", {
			reason: networkErr instanceof Error ? networkErr.message : String(networkErr),
		});
		return {
			ok: false,
			code: isAbort ? "TIMEOUT" : "NETWORK_ERROR",
			message: isAbort
				? "Сервер не ответил вовремя. Нажмите «Повторить», чтобы проверить статус снова."
				: "Нет связи с сервером. Проверьте интернет и нажмите «Повторить».",
			retryable: true,
		};
	} finally {
		if (timeoutId !== null) {
			clearTimeout(timeoutId);
		}
	}
}
