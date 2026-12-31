import { z } from "zod";
import { formatPlural } from "../../../../packages/shared/src/intl/pluralRules";

export const PARTNER_REGISTER_ENDPOINT = "/api/control-plane/partner/register";
export const PARTNER_DASHBOARD_ENDPOINT_BASE = "/api/control-plane/partner";
export const PARTNER_REQUEST_TIMEOUT_MS = 15_000;
export const PARTNER_ACCESS_STORAGE_KEY = "dente_partner_access_v1";

export const PARTNER_CODE_REGEX = /^[A-Z0-9_-]{3,32}$/;

export interface PartnerRegisterPayload {
	readonly partnerCode: string;
	readonly partnerName: string;
	readonly partnerInn: string;
}

const PartnerRecordSchema = z.object({
	id: z.string().min(1),
	partnerCode: z.string().min(1),
	partnerName: z.string().min(1),
	partnerInn: z.string().min(1),
	commissionBps: z.number().int().nonnegative(),
	totalAccruedKopecks: z.number().int().nonnegative(),
	totalPaidKopecks: z.number().int().nonnegative(),
	referredTenantsCount: z.number().int().nonnegative(),
	createdAt: z.string().min(1),
});

const PartnerPayoutSchema = z.object({
	id: z.string().min(1),
	partnerCode: z.string().min(1),
	amountKopecks: z.number().int().positive(),
	bankBik: z.string().min(1),
	accountMasked: z.string().min(1),
	status: z.enum(["requested", "paid", "rejected"]),
	createdAt: z.string().min(1),
	paidAt: z.string().nullable(),
});

const PartnerRegisterSuccessSchema = z.object({
	ok: z.literal(true),
	data: PartnerRecordSchema.extend({
		partnerAccessToken: z.string().min(1),
	}),
});

const PartnerDashboardSuccessSchema = z.object({
	ok: z.literal(true),
	data: z.object({
		partner: PartnerRecordSchema,
		availableBalanceKopecks: z.number().int(),
		payouts: z.array(PartnerPayoutSchema),
	}),
});

const PartnerErrorEnvelopeSchema = z.object({
	ok: z.literal(false),
	error: z.string().optional(),
	message: z.string().optional(),
});

export const SavedPartnerAccessSchema = z.object({
	partnerCode: z.string().regex(PARTNER_CODE_REGEX),
	partnerAccessToken: z.string().min(1).max(512),
});

export type PartnerRecordSnapshot = z.infer<typeof PartnerRecordSchema>;
export type PartnerPayoutSnapshot = z.infer<typeof PartnerPayoutSchema>;
export type PartnerDashboardSnapshot = z.infer<typeof PartnerDashboardSuccessSchema>["data"];
export type SavedPartnerAccess = z.infer<typeof SavedPartnerAccessSchema>;

export type PartnerRegisterResult =
	| {
			readonly ok: true;
			readonly partner: PartnerRecordSnapshot;
			readonly partnerAccessToken: string;
	  }
	| {
			readonly ok: false;
			readonly code: string;
			readonly message: string;
			readonly retryable: boolean;
	  };

export type PartnerDashboardResult =
	| {
			readonly ok: true;
			readonly dashboard: PartnerDashboardSnapshot;
	  }
	| {
			readonly ok: false;
			readonly code: string;
			readonly message: string;
			readonly retryable: boolean;
	  };

export function normalizePartnerCode(raw: string): string {
	return raw.trim().toUpperCase();
}

export function buildPartnerRegisterPayload(params: {
	readonly partnerCode: string;
	readonly partnerName: string;
	readonly partnerInn: string;
}): PartnerRegisterPayload {
	return {
		partnerCode: normalizePartnerCode(params.partnerCode),
		partnerName: params.partnerName.trim(),
		partnerInn: params.partnerInn.replace(/\D/g, ""),
	};
}

export function formatPartnerPayoutStatusRu(status: PartnerPayoutSnapshot["status"]): string {
	switch (status) {
		case "paid":
			return "Выплачена";
		case "requested":
			return "Запрошена";
		case "rejected":
			return "Отклонена";
	}
}

export function formatReferredClinicsRu(count: number): string {
	const safe = Number.isFinite(count) ? Math.max(0, Math.trunc(count)) : 0;
	return formatPlural("ru-RU", safe, {
		one: "{count} клиника",
		few: "{count} клиники",
		many: "{count} клиник",
		other: "{count} клиники",
	});
}

function getDefaultSessionStorage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> | null {
	try {
		return typeof sessionStorage !== "undefined" ? sessionStorage : null;
	} catch (err) {
		console.warn("[dente-website] sessionStorage unavailable for partner cabinet", err);
		return null;
	}
}

export function savePartnerAccess(
	access: SavedPartnerAccess,
	storage: Pick<Storage, "setItem"> | null = getDefaultSessionStorage(),
): boolean {
	if (!storage) return false;
	const parsed = SavedPartnerAccessSchema.safeParse({
		partnerCode: normalizePartnerCode(access.partnerCode),
		partnerAccessToken: access.partnerAccessToken.trim(),
	});
	if (!parsed.success) return false;
	try {
		storage.setItem(PARTNER_ACCESS_STORAGE_KEY, JSON.stringify(parsed.data));
		return true;
	} catch (err) {
		console.warn("[dente-website] failed to save partner access in sessionStorage", err);
		return false;
	}
}

export function readSavedPartnerAccess(
	storage: Pick<Storage, "getItem"> | null = getDefaultSessionStorage(),
): SavedPartnerAccess | null {
	if (!storage) return null;
	try {
		const raw = storage.getItem(PARTNER_ACCESS_STORAGE_KEY);
		if (!raw) return null;
		const parsedJson: unknown = JSON.parse(raw);
		const parsed = SavedPartnerAccessSchema.safeParse(parsedJson);
		return parsed.success ? parsed.data : null;
	} catch (err) {
		console.warn("[dente-website] failed to read partner access from sessionStorage", err);
		return null;
	}
}

export function clearSavedPartnerAccess(
	storage: Pick<Storage, "removeItem"> | null = getDefaultSessionStorage(),
): void {
	if (!storage) return;
	try {
		storage.removeItem(PARTNER_ACCESS_STORAGE_KEY);
	} catch (err) {
		console.warn("[dente-website] failed to clear partner access from sessionStorage", err);
	}
}

function resolvePartnerRegisterErrorMessage(
	status: number,
	code: string | undefined,
): string {
	if (code === "PARTNER_ALREADY_EXISTS" || status === 409) {
		return "Этот код партнёра уже занят. Выберите другой код — название и ИНН сохранены в форме.";
	}
	if (code === "RATE_LIMIT_EXCEEDED" || status === 429) {
		return "Слишком много попыток подряд. Подождите минуту — данные сохранены, затем нажмите «Повторить».";
	}
	if (code === "VALIDATION_ERROR" || status === 400) {
		return "Сервер не принял часть полей. Проверьте код партнёра, название и ИНН (10 или 12 цифр).";
	}
	if (code === "CONTROL_PLANE_DISABLED_ON_GATEWAY" || status === 404) {
		return "Регистрация партнёров на этом адресе временно недоступна. Попробуйте позже.";
	}
	return "Не удалось зарегистрировать партнёра. Данные формы сохранены — нажмите «Повторить».";
}

function resolvePartnerDashboardErrorMessage(
	status: number,
	code: string | undefined,
): string {
	if (code === "FORBIDDEN" || status === 403) {
		return "Код партнёра или ключ доступа не подошёл. Проверьте оба поля и повторите попытку.";
	}
	if (code === "PARTNER_NOT_FOUND" || status === 404) {
		return "Кабинет с таким кодом партнёра не найден. Проверьте написание кода.";
	}
	if (code === "RATE_LIMIT_EXCEEDED" || status === 429) {
		return "Слишком много проверок подряд. Подождите минуту и нажмите «Повторить».";
	}
	return "Не удалось загрузить кабинет партнёра. Нажмите «Повторить» через пару секунд.";
}

export async function registerPartnerAccount(params: {
	readonly payload: PartnerRegisterPayload;
	readonly fetchFn?: typeof fetch | undefined;
	readonly endpoint?: string | undefined;
}): Promise<PartnerRegisterResult> {
	const fetchImpl = params.fetchFn ?? fetch;
	const endpoint = params.endpoint ?? PARTNER_REGISTER_ENDPOINT;
	const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
	const timeoutId = controller
		? setTimeout(() => {
				controller.abort();
			}, PARTNER_REQUEST_TIMEOUT_MS)
		: null;

	try {
		const res = await fetchImpl(endpoint, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(params.payload),
			...(controller ? { signal: controller.signal } : {}),
		});

		const rawText = await res.text();
		let parsedJson: unknown = null;
		if (rawText.trim().length > 0) {
			try {
				parsedJson = JSON.parse(rawText);
			} catch (parseErr) {
				console.warn("[dente-website] partner register non-JSON response", {
					status: res.status,
					error: parseErr instanceof Error ? parseErr.message : String(parseErr),
				});
				return {
					ok: false,
					code: "INVALID_RESPONSE",
					message: "Сервер ответил в неожиданном формате. Данные формы сохранены — нажмите «Повторить» чуть позже.",
					retryable: true,
				};
			}
		}

		if (!res.ok) {
			const errorBody = PartnerErrorEnvelopeSchema.safeParse(parsedJson);
			const errCode = errorBody.success ? errorBody.data.error : undefined;
			return {
				ok: false,
				code: errCode ?? `HTTP_${res.status}`,
				message: resolvePartnerRegisterErrorMessage(res.status, errCode),
				retryable: res.status >= 500 || res.status === 429,
			};
		}

		const successBody = PartnerRegisterSuccessSchema.safeParse(parsedJson);
		if (!successBody.success) {
			console.warn("[dente-website] partner register envelope mismatch", successBody.error.issues);
			return {
				ok: false,
				code: "INVALID_ENVELOPE",
				message: "Ответ сервера не содержит ключ доступа партнёра. Попробуйте нажать «Повторить».",
				retryable: true,
			};
		}

		const { partnerAccessToken, ...partner } = successBody.data.data;
		return {
			ok: true,
			partner,
			partnerAccessToken,
		};
	} catch (networkErr) {
		const isAbort = networkErr instanceof Error && networkErr.name === "AbortError";
		console.warn("[dente-website] partner register request failed", {
			reason: networkErr instanceof Error ? networkErr.message : String(networkErr),
		});
		return {
			ok: false,
			code: isAbort ? "TIMEOUT" : "NETWORK_ERROR",
			message: isAbort
				? "Сервер не ответил вовремя. Данные сохранены в форме — нажмите «Повторить»."
				: "Нет связи с сервером регистрации. Данные сохранены в форме — проверьте интернет и нажмите «Повторить».",
			retryable: true,
		};
	} finally {
		if (timeoutId !== null) {
			clearTimeout(timeoutId);
		}
	}
}

export async function fetchPartnerDashboard(params: {
	readonly partnerCode: string;
	readonly partnerAccessToken: string;
	readonly fetchFn?: typeof fetch | undefined;
	readonly endpointBase?: string | undefined;
}): Promise<PartnerDashboardResult> {
	const code = normalizePartnerCode(params.partnerCode);
	const accessKey = params.partnerAccessToken.trim();
	if (!PARTNER_CODE_REGEX.test(code)) {
		return {
			ok: false,
			code: "INVALID_PARTNER_CODE",
			message: "Код партнёра должен содержать от 3 до 32 символов: латиницу, цифры, «-» или «_».",
			retryable: false,
		};
	}
	if (!accessKey) {
		return {
			ok: false,
			code: "MISSING_ACCESS",
			message: "Укажите ключ доступа, который вы получили при регистрации.",
			retryable: false,
		};
	}

	const fetchImpl = params.fetchFn ?? fetch;
	const base = (params.endpointBase ?? PARTNER_DASHBOARD_ENDPOINT_BASE).replace(/\/+$/, "");
	const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
	const timeoutId = controller
		? setTimeout(() => {
				controller.abort();
			}, PARTNER_REQUEST_TIMEOUT_MS)
		: null;

	try {
		const res = await fetchImpl(`${base}/${encodeURIComponent(code)}`, {
			method: "GET",
			headers: {
				"x-control-plane-access-token": accessKey,
			},
			...(controller ? { signal: controller.signal } : {}),
		});

		const rawText = await res.text();
		let parsedJson: unknown = null;
		if (rawText.trim().length > 0) {
			try {
				parsedJson = JSON.parse(rawText);
			} catch (parseErr) {
				console.warn("[dente-website] partner dashboard non-JSON response", {
					status: res.status,
					error: parseErr instanceof Error ? parseErr.message : String(parseErr),
				});
				return {
					ok: false,
					code: "INVALID_RESPONSE",
					message: "Сервер ответил в неожиданном формате. Попробуйте нажать «Повторить» чуть позже.",
					retryable: true,
				};
			}
		}

		if (!res.ok) {
			const errorBody = PartnerErrorEnvelopeSchema.safeParse(parsedJson);
			const errCode = errorBody.success ? errorBody.data.error : undefined;
			return {
				ok: false,
				code: errCode ?? `HTTP_${res.status}`,
				message: resolvePartnerDashboardErrorMessage(res.status, errCode),
				retryable: res.status >= 500 || res.status === 429,
			};
		}

		const successBody = PartnerDashboardSuccessSchema.safeParse(parsedJson);
		if (!successBody.success) {
			console.warn("[dente-website] partner dashboard envelope mismatch", successBody.error.issues);
			return {
				ok: false,
				code: "INVALID_ENVELOPE",
				message: "Ответ сервера не содержит данные кабинета. Попробуйте нажать «Повторить».",
				retryable: true,
			};
		}

		return {
			ok: true,
			dashboard: successBody.data.data,
		};
	} catch (networkErr) {
		const isAbort = networkErr instanceof Error && networkErr.name === "AbortError";
		console.warn("[dente-website] partner dashboard request failed", {
			reason: networkErr instanceof Error ? networkErr.message : String(networkErr),
		});
		return {
			ok: false,
			code: isAbort ? "TIMEOUT" : "NETWORK_ERROR",
			message: isAbort
				? "Сервер не ответил вовремя. Нажмите «Повторить», чтобы проверить кабинет снова."
				: "Нет связи с сервером. Проверьте интернет и нажмите «Повторить».",
			retryable: true,
		};
	} finally {
		if (timeoutId !== null) {
			clearTimeout(timeoutId);
		}
	}
}
