/**
 * telegramApi.ts — Единый типизированный HTTP-клиент интеграции Telegram
 * (личный MTProto-аккаунт, биллинг, пресеты и онбординг бота, супервизор,
 * послеоперационные опросы, радар оттока и рассрочка планов лечения).
 *
 * Инварианты:
 * - Авторизация строго через `denteClinicalReadHeaders` / `denteClinicalMutationHeaders` (`staffToken || clinicToken`).
 * - Принудительное вырезание `x-dente-admin-secret` на чтении и мутациях.
 * - Каждая мутация (`POST`) несёт RFC 9562 UUIDv7 `Idempotency-Key`.
 * - Строгая проверка `res.ok` и Zod-валидация ответов без немых `.catch(() => null/[])`.
 * - 2FP-дубли `GET /api/settings/telegram` и `GET /api/telegram/status/:organizationId`
 *   сознательно НЕ подключаются (канонический SSOT: `GET /api/telegram/status`).
 */

import { z } from "zod";
import {
	denteTelegramBotStatusSchema,
	denteTelegramChatLinkListResponseSchema,
	denteTelegramFeatureSchema,
	denteTelegramLinkCodeCreatedSchema,
	denteTelegramLinkCodeListResponseSchema,
	denteTelegramMessagePreviewSchema,
	denteTelegramOutboxResponseSchema,
	denteTelegramOutboxSendDueResponseSchema,
	denteTelegramOutboxSendResponseSchema,
	generateUuidV7,
	type DenteTelegramBotStatus,
	type DenteTelegramChatLinkListResponse,
	type DenteTelegramLinkCodeCreated,
	type DenteTelegramLinkCodeListResponse,
	type DenteTelegramMessagePreview,
	type DenteTelegramOutboxResponse,
	type DenteTelegramOutboxSendDueResponse,
	type DenteTelegramOutboxSendRequestInput,
	type DenteTelegramOutboxSendResponse,
} from "@dental/shared";
import {
	HttpResponseError,
	isPlainRecord,
	parseJsonEnvelope,
	readApiErrorMessage,
	readApiErrorPayload,
	unwrapApiEnvelope,
} from "../lib/apiResponseHandler";
import { resolveApiUrl } from "../lib/resolveApiUrl";
import {
	buildCleanReadHeaders,
	buildClinicalMutationHeaders,
	buildOptionalQuerySuffix,
	buildStandardReadErrorMessage,
	readAndValidateJsonResponse,
	type ClinicalRequestOptions,
	type ReadApiRequestOptions,
} from "./emrApi";

function apiPath(path: string): string {
	return typeof window !== "undefined" ? resolveApiUrl(path) : path;
}

function validateNonEmptyParam(value: string, labelRu: string): string {
	const trimmed = value.trim();
	if (!trimmed) {
		throw new HttpResponseError(`Укажите ${labelRu}.`, 400);
	}
	return trimmed;
}

const genericRecordSchema = z.record(z.string(), z.unknown());

const okBooleanResponseSchema = z
	.object({
		ok: z.boolean(),
	})
	.passthrough();

// ─── Personal Telegram account (MTProto session / QR / phone / 2FA) ─────────

export async function fetchTelegramAccountStatusApi(
	phone?: string | undefined,
	options?: ReadApiRequestOptions,
): Promise<Record<string, unknown>> {
	const params = new URLSearchParams();
	if (phone?.trim()) params.set("phone", phone.trim());
	const suffix = buildOptionalQuerySuffix(params);
	const res = await fetch(apiPath(`/api/telegram/account/status${suffix}`), {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		genericRecordSchema,
		"telegramApi",
		"статуса аккаунта Telegram",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"статуса аккаунта Telegram",
				"Аккаунт Telegram не подключён.",
			),
	);
}

export async function disconnectTelegramAccountApi(
	payload?: { readonly phone?: string | null | undefined; readonly accountId?: string | null | undefined },
	options?: ClinicalRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch(apiPath("/api/telegram/account/disconnect"), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload ?? {}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		okBooleanResponseSchema,
		"telegramApi",
		"отключения аккаунта Telegram",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"отключения аккаунта Telegram",
				"Аккаунт Telegram не найден.",
			),
	);
}

export async function requestTelegramAccountQrApi(
	payload?: { readonly clinicId?: string | null | undefined; readonly userId?: string | null | undefined },
	options?: ClinicalRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch(apiPath("/api/telegram/account/request-qr"), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload ?? {}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		okBooleanResponseSchema,
		"telegramApi",
		"запроса кода входа Telegram",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"запроса кода входа Telegram",
				"Сервис авторизации Telegram недоступен.",
			),
	);
}

export async function confirmTelegramAccountQrApi(
	payload: {
		readonly token: string;
		readonly phone?: string | null | undefined;
		readonly clinicId?: string | null | undefined;
		readonly userId?: string | null | undefined;
	},
	options?: ClinicalRequestOptions,
): Promise<Record<string, unknown>> {
	const token = validateNonEmptyParam(payload.token, "токен подтверждения входа");
	const res = await fetch(apiPath("/api/telegram/account/confirm-qr"), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify({
			token,
			...(payload.phone !== undefined ? { phone: payload.phone } : {}),
			...(payload.clinicId !== undefined ? { clinicId: payload.clinicId } : {}),
			...(payload.userId !== undefined ? { userId: payload.userId } : {}),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		okBooleanResponseSchema,
		"telegramApi",
		"подтверждения входа Telegram по QR",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"подтверждения входа Telegram по QR",
				"Запрос входа по QR истёк или не найден.",
			),
	);
}

export async function requestTelegramAccountCodeApi(
	phone: string,
	options?: ClinicalRequestOptions,
): Promise<Record<string, unknown>> {
	const trimmedPhone = validateNonEmptyParam(phone, "номер телефона");
	const res = await fetch(apiPath("/api/telegram/account/request-code"), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify({ phone: trimmedPhone }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		okBooleanResponseSchema,
		"telegramApi",
		"отправки кода подтверждения Telegram",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"отправки кода подтверждения Telegram",
				"Сервис отправки кода Telegram недоступен.",
			),
	);
}

export async function verifyTelegramAccountCodeApi(
	payload: {
		readonly phone: string;
		readonly phoneCodeHash: string;
		readonly code: string;
	},
	options?: ClinicalRequestOptions,
): Promise<Record<string, unknown>> {
	const phone = validateNonEmptyParam(payload.phone, "номер телефона");
	const phoneCodeHash = validateNonEmptyParam(payload.phoneCodeHash, "идентификатор запроса кода");
	const code = validateNonEmptyParam(payload.code, "код из Telegram");
	const res = await fetch(apiPath("/api/telegram/account/verify-code"), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify({ phone, phoneCodeHash, code }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		okBooleanResponseSchema,
		"telegramApi",
		"проверки кода Telegram",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"проверки кода Telegram",
				"Запрос кода не найден или устарел.",
			),
	);
}

export async function verifyTelegramAccount2faApi(
	payload: { readonly phone: string; readonly password: string },
	options?: ClinicalRequestOptions,
): Promise<Record<string, unknown>> {
	const phone = validateNonEmptyParam(payload.phone, "номер телефона");
	const password = validateNonEmptyParam(payload.password, "облачный пароль Telegram");
	const res = await fetch(apiPath("/api/telegram/account/verify-2fa"), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify({ phone, password }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		okBooleanResponseSchema,
		"telegramApi",
		"проверки облачного пароля Telegram",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"проверки облачного пароля Telegram",
				"Аккаунт Telegram не найден.",
			),
	);
}

// ─── Telegram SaaS billing ──────────────────────────────────────────────────

const telegramBillingPlansResponseSchema = z
	.object({
		plans: z.array(z.record(z.string(), z.unknown())),
		tiers: z.record(z.string(), z.unknown()),
		defaultPlanId: z.string(),
		currency: z.string(),
	})
	.passthrough();

export async function fetchTelegramBillingPlansApi(
	options?: ReadApiRequestOptions,
): Promise<z.infer<typeof telegramBillingPlansResponseSchema>> {
	const res = await fetch(apiPath("/api/telegram/billing/plans"), {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		telegramBillingPlansResponseSchema,
		"telegramApi",
		"тарифов Telegram-бота",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"тарифов Telegram-бота",
				"Каталог тарифов Telegram-бота не найден.",
			),
	);
}

export async function fetchTelegramBillingUsageApi(
	organizationId?: string | undefined,
	options?: ReadApiRequestOptions,
): Promise<Record<string, unknown>> {
	const params = new URLSearchParams();
	if (organizationId?.trim()) params.set("organizationId", organizationId.trim());
	const suffix = buildOptionalQuerySuffix(params);
	const res = await fetch(apiPath(`/api/telegram/billing/usage${suffix}`), {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		genericRecordSchema,
		"telegramApi",
		"статистики сообщений Telegram",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"статистики сообщений Telegram",
				"Данные об использовании квоты Telegram не найдены.",
			),
	);
}

const telegramBillingChangePlanResponseSchema = z
	.object({
		success: z.literal(true),
		message: z.string(),
		usage: z.record(z.string(), z.unknown()),
	})
	.passthrough();

export async function changeTelegramBillingPlanApi(
	payload: {
		readonly planId: "free" | "pro" | "enterprise" | string;
		readonly organizationId?: string | undefined;
	},
	options?: ClinicalRequestOptions,
): Promise<z.infer<typeof telegramBillingChangePlanResponseSchema>> {
	const planId = validateNonEmptyParam(payload.planId, "тарифный план");
	const res = await fetch(apiPath("/api/telegram/billing/change-plan"), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify({
			planId,
			...(payload.organizationId?.trim()
				? { organizationId: payload.organizationId.trim() }
				: {}),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		telegramBillingChangePlanResponseSchema,
		"telegramApi",
		"смены тарифа Telegram-бота",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"смены тарифа Telegram-бота",
				"Указанный тарифный план не найден.",
			),
	);
}

// ─── Presets, onboarding guide, webhook & supervisor ────────────────────────

const telegramOnboardingGuideResponseSchema = z
	.object({
		ok: z.literal(true),
		presetId: z.string(),
		guideMarkdown: z.string(),
	})
	.passthrough();

export async function fetchTelegramOnboardingGuideApi(
	presetId?: string | undefined,
	options?: ReadApiRequestOptions,
): Promise<z.infer<typeof telegramOnboardingGuideResponseSchema>> {
	const params = new URLSearchParams();
	if (presetId?.trim()) params.set("presetId", presetId.trim());
	const suffix = buildOptionalQuerySuffix(params);
	const res = await fetch(apiPath(`/api/telegram/onboarding-guide${suffix}`), {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		telegramOnboardingGuideResponseSchema,
		"telegramApi",
		"инструкции подключения Telegram-бота",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"инструкции подключения Telegram-бота",
				"Инструкция подключения не найдена.",
			),
	);
}

const telegramPresetsListResponseSchema = z
	.object({
		ok: z.literal(true),
		presets: z.array(z.record(z.string(), z.unknown())),
	})
	.passthrough();

export async function fetchTelegramBotPresetsApi(
	options?: ReadApiRequestOptions,
): Promise<Array<Record<string, unknown>>> {
	const res = await fetch(apiPath("/api/telegram/presets"), {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const parsed = await readAndValidateJsonResponse(
		res,
		telegramPresetsListResponseSchema,
		"telegramApi",
		"шаблонов Telegram-ботов",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"шаблонов Telegram-ботов",
				"Шаблоны Telegram-ботов не найдены.",
			),
	);
	return parsed.presets;
}

const telegramSinglePresetResponseSchema = z
	.object({
		ok: z.literal(true),
		preset: z.record(z.string(), z.unknown()),
	})
	.passthrough();

export async function fetchTelegramBotPresetByIdApi(
	presetId: string,
	options?: ReadApiRequestOptions,
): Promise<Record<string, unknown>> {
	const trimmedId = validateNonEmptyParam(presetId, "идентификатор шаблона бота");
	const res = await fetch(
		apiPath(`/api/telegram/presets/${encodeURIComponent(trimmedId)}`),
		{
			method: "GET",
			headers: buildCleanReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const parsed = await readAndValidateJsonResponse(
		res,
		telegramSinglePresetResponseSchema,
		"telegramApi",
		"шаблона Telegram-бота",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"шаблона Telegram-бота",
				"Выбранный шаблон Telegram-бота не найден.",
			),
	);
	return parsed.preset;
}

export async function applyTelegramBotPresetApi(
	payload: {
		readonly presetId: string;
		readonly botToken: string;
		readonly organizationId?: string | undefined;
		readonly webhookUrl?: string | undefined;
		readonly secretToken?: string | undefined;
	},
	options?: ClinicalRequestOptions,
): Promise<Record<string, unknown>> {
	const presetId = validateNonEmptyParam(payload.presetId, "шаблон бота");
	const botToken = validateNonEmptyParam(payload.botToken, "токен бота");
	const res = await fetch(apiPath("/api/telegram/bot/apply-preset"), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify({
			presetId,
			botToken,
			...(payload.organizationId?.trim()
				? { organizationId: payload.organizationId.trim() }
				: {}),
			...(payload.webhookUrl?.trim() ? { webhookUrl: payload.webhookUrl.trim() } : {}),
			...(payload.secretToken?.trim() ? { secretToken: payload.secretToken.trim() } : {}),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		okBooleanResponseSchema,
		"telegramApi",
		"применения шаблона Telegram-бота",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"применения шаблона Telegram-бота",
				"Шаблон или бот не найден.",
			),
	);
}

const verifyBotTokenResponseSchema = z
	.object({
		ok: z.literal(true),
		id: z.number().optional(),
		username: z.string().optional(),
		firstName: z.string().optional(),
		first_name: z.string().optional(),
		canJoinGroups: z.boolean().optional(),
		canReadAllGroupMessages: z.boolean().optional(),
		supportsInlineQueries: z.boolean().optional(),
		bot: z
			.object({
				id: z.number().optional(),
				username: z.string().optional(),
				firstName: z.string().optional(),
				first_name: z.string().optional(),
			})
			.passthrough()
			.optional(),
	})
	.passthrough();

export interface TelegramBotVerifyResult {
	readonly ok: true;
	readonly id?: number | undefined;
	readonly username?: string | undefined;
	readonly firstName?: string | undefined;
}

export async function verifyTelegramBotTokenApi(
	token: string,
	options?: ClinicalRequestOptions,
): Promise<TelegramBotVerifyResult> {
	const trimmedToken = validateNonEmptyParam(token, "ключ Telegram-бота");
	const res = await fetch(apiPath("/api/telegram/bot/verify"), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify({ token: trimmedToken }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const errPayload = await readApiErrorPayload(res);
		const rawServerMsg =
			isPlainRecord(errPayload) && typeof errPayload.message === "string" && errPayload.message.trim()
				? errPayload.message.trim()
				: isPlainRecord(errPayload) && typeof errPayload.error === "string" && errPayload.error.trim()
					? errPayload.error.trim()
					: null;
		const fallbackMsg =
			res.status === 400
				? "Не удалось подтвердить ключ Telegram-бота. Проверьте правильность ключа и повторите."
				: buildStandardReadErrorMessage(
						res.status,
						"проверки ключа Telegram-бота",
						"Сервис проверки ключа Telegram не найден.",
					);
		throw new HttpResponseError(rawServerMsg || fallbackMsg, res.status);
	}
	let rawBody: unknown;
	try {
		rawBody = await res.json();
	} catch (parseErr: unknown) {
		throw new HttpResponseError(
			`Не удалось проверить ключ Telegram-бота: сервер вернул повреждённый ответ (${parseErr instanceof Error ? parseErr.message : "ошибка разбора"}).`,
			res.status || 502,
		);
	}
	const unwrapped = unwrapApiEnvelope(rawBody);
	if (isPlainRecord(unwrapped) && unwrapped.ok === false) {
		const errMsg =
			typeof unwrapped.message === "string" && unwrapped.message.trim()
				? unwrapped.message.trim()
				: typeof unwrapped.error === "string" && unwrapped.error.trim()
					? unwrapped.error.trim()
					: "Не удалось подтвердить ключ Telegram-бота. Проверьте правильность ключа и повторите.";
		throw new HttpResponseError(errMsg, 400);
	}
	const validated = verifyBotTokenResponseSchema.safeParse(unwrapped);
	if (!validated.success) {
		throw new HttpResponseError(
			"Не удалось проверить ключ Telegram-бота: сервер вернул неожиданный ответ.",
			502,
		);
	}
	const parsed = validated.data;
	const resolvedUsername = parsed.username?.trim() || parsed.bot?.username?.trim() || undefined;
	const resolvedFirstName =
		parsed.firstName?.trim() ||
		parsed.first_name?.trim() ||
		parsed.bot?.firstName?.trim() ||
		parsed.bot?.first_name?.trim() ||
		undefined;
	const resolvedId = typeof parsed.id === "number" ? parsed.id : parsed.bot?.id;
	return {
		ok: true,
		...(resolvedId !== undefined ? { id: resolvedId } : {}),
		...(resolvedUsername !== undefined ? { username: resolvedUsername } : {}),
		...(resolvedFirstName !== undefined ? { firstName: resolvedFirstName } : {}),
	};
}

export async function setupTelegramBotWebhookApi(
	payload: {
		readonly token: string;
		readonly webhookUrl: string;
		readonly secretToken?: string | undefined;
	},
	options?: ClinicalRequestOptions,
): Promise<Record<string, unknown>> {
	const token = validateNonEmptyParam(payload.token, "токен бота");
	const webhookUrl = validateNonEmptyParam(payload.webhookUrl, "адрес приёма обновлений");
	const res = await fetch(apiPath("/api/telegram/bot/setup-webhook"), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify({
			token,
			webhookUrl,
			...(payload.secretToken?.trim() ? { secretToken: payload.secretToken.trim() } : {}),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		okBooleanResponseSchema,
		"telegramApi",
		"настройки адреса приёма обновлений Telegram",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"настройки адреса приёма обновлений Telegram",
				"Не удалось подключить адрес приёма обновлений Telegram.",
			),
	);
}

const telegramSupervisorStatusSchema = z
	.object({
		ok: z.literal(true),
		supervisor: z.record(z.string(), z.unknown()),
	})
	.passthrough();

export async function fetchTelegramSupervisorStatusApi(
	options?: ReadApiRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch(apiPath("/api/telegram/supervisor/status"), {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const parsed = await readAndValidateJsonResponse(
		res,
		telegramSupervisorStatusSchema,
		"telegramApi",
		"сводки работы Telegram-ботов",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"сводки работы Telegram-ботов",
				"Данные мониторинга Telegram-ботов не найдены.",
			),
	);
	return parsed.supervisor;
}

const telegramSupervisorBotHealthSchema = z
	.object({
		ok: z.literal(true),
		health: z.record(z.string(), z.unknown()),
	})
	.passthrough();

export async function fetchTelegramSupervisorBotHealthApi(
	botId: string,
	options?: ReadApiRequestOptions,
): Promise<Record<string, unknown>> {
	const trimmedBotId = validateNonEmptyParam(botId, "идентификатор бота");
	const res = await fetch(
		apiPath(`/api/telegram/supervisor/bots/${encodeURIComponent(trimmedBotId)}/health`),
		{
			method: "GET",
			headers: buildCleanReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const parsed = await readAndValidateJsonResponse(
		res,
		telegramSupervisorBotHealthSchema,
		"telegramApi",
		"состояния Telegram-бота",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"состояния Telegram-бота",
				"Указанный Telegram-бот не найден.",
			),
	);
	return parsed.health;
}

const telegramSupervisorReloadSchema = z
	.object({
		ok: z.literal(true),
		bot: z.record(z.string(), z.unknown()),
	})
	.passthrough();

export async function reloadTelegramSupervisorBotApi(
	botId: string,
	options?: ClinicalRequestOptions,
): Promise<Record<string, unknown>> {
	const trimmedBotId = validateNonEmptyParam(botId, "идентификатор бота");
	const res = await fetch(
		apiPath(`/api/telegram/supervisor/bots/${encodeURIComponent(trimmedBotId)}/reload`),
		{
			method: "POST",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify({}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const parsed = await readAndValidateJsonResponse(
		res,
		telegramSupervisorReloadSchema,
		"telegramApi",
		"перезапуска Telegram-бота",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"перезапуска Telegram-бота",
				"Указанный Telegram-бот не найден.",
			),
	);
	return parsed.bot;
}

// ─── Post-op surveys, retention radar & treatment-plan closer ───────────────

const telegramSurveyEvaluationSchema = z
	.object({
		ok: z.literal(true),
		survey: z.record(z.string(), z.unknown()),
		evaluation: z.record(z.string(), z.unknown()),
	})
	.passthrough();

export async function evaluateTelegramPostOpSurveyApi(
	payload: {
		readonly day: 1 | 3;
		readonly painScore: number;
		readonly hasFever?: boolean | undefined;
		readonly hasHeavyBleeding?: boolean | undefined;
		readonly hasSevereSwelling?: boolean | undefined;
		readonly patientId?: string | undefined;
		readonly organizationId?: string | undefined;
	},
	options?: ClinicalRequestOptions,
): Promise<z.infer<typeof telegramSurveyEvaluationSchema>> {
	const res = await fetch(apiPath("/api/telegram/surveys/evaluate-post-op"), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify({
			day: payload.day,
			painScore: payload.painScore,
			...(payload.hasFever !== undefined ? { hasFever: payload.hasFever } : {}),
			...(payload.hasHeavyBleeding !== undefined
				? { hasHeavyBleeding: payload.hasHeavyBleeding }
				: {}),
			...(payload.hasSevereSwelling !== undefined
				? { hasSevereSwelling: payload.hasSevereSwelling }
				: {}),
			...(payload.patientId?.trim() ? { patientId: payload.patientId.trim() } : {}),
			...(payload.organizationId?.trim()
				? { organizationId: payload.organizationId.trim() }
				: {}),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		telegramSurveyEvaluationSchema,
		"telegramApi",
		"оценки анкеты самочувствия",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"оценки анкеты самочувствия",
				"Не удалось оценить ответы анкеты пациента.",
			),
	);
}

const telegramRetentionRadarSchema = z
	.object({
		success: z.literal(true),
		count: z.number().int().nonnegative(),
		candidates: z.array(z.record(z.string(), z.unknown())),
	})
	.passthrough();

export async function fetchTelegramRetentionRadarApi(
	params?: { readonly minMonths?: number | undefined; readonly limit?: number | undefined },
	options?: ReadApiRequestOptions,
): Promise<z.infer<typeof telegramRetentionRadarSchema>> {
	const query = new URLSearchParams();
	if (params?.minMonths !== undefined) query.set("minMonths", String(params.minMonths));
	if (params?.limit !== undefined) query.set("limit", String(params.limit));
	const suffix = buildOptionalQuerySuffix(query);
	const res = await fetch(apiPath(`/api/telegram/loyalty/retention-radar${suffix}`), {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		telegramRetentionRadarSchema,
		"telegramApi",
		"списка пациентов для возврата",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"списка пациентов для возврата",
				"Пациенты для повторного приглашения не найдены.",
			),
	);
}

const pendingTelegramPlansSchema = z
	.object({
		ok: z.literal(true),
		patientId: z.string(),
		plans: z.array(z.record(z.string(), z.unknown())),
	})
	.passthrough();

export async function fetchPendingTelegramTreatmentPlansApi(
	patientId: string,
	options?: ReadApiRequestOptions,
): Promise<z.infer<typeof pendingTelegramPlansSchema>> {
	const trimmedPatientId = validateNonEmptyParam(patientId, "идентификатор пациента");
	const res = await fetch(
		apiPath(`/api/telegram/treatment-plans/pending/${encodeURIComponent(trimmedPatientId)}`),
		{
			method: "GET",
			headers: buildCleanReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		pendingTelegramPlansSchema,
		"telegramApi",
		"несогласованных планов лечения",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"несогласованных планов лечения",
				"У пациента нет ожидающих планов лечения.",
			),
	);
}

const telegramInstallmentCalcSchema = z
	.object({
		ok: z.literal(true),
		planId: z.string(),
		monthsCount: z.number().int().positive(),
	})
	.passthrough();

export async function calculateTelegramInstallmentApi(
	planId: string,
	payload?: {
		readonly monthsCount?: 3 | 6 | 12 | 24 | undefined;
		readonly downPaymentRub?: number | undefined;
		readonly bankProvider?: "tinkoff" | "sberbank" | "otp" | "clinic_internal" | undefined;
	},
	options?: ClinicalRequestOptions,
): Promise<z.infer<typeof telegramInstallmentCalcSchema>> {
	const trimmedPlanId = validateNonEmptyParam(planId, "идентификатор плана лечения");
	const res = await fetch(
		apiPath(`/api/telegram/treatment-plans/${encodeURIComponent(trimmedPlanId)}/installment-calc`),
		{
			method: "POST",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify({
				...(payload?.monthsCount !== undefined ? { monthsCount: payload.monthsCount } : {}),
				...(payload?.downPaymentRub !== undefined
					? { downPaymentRub: payload.downPaymentRub }
					: {}),
				...(payload?.bankProvider !== undefined ? { bankProvider: payload.bankProvider } : {}),
			}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		telegramInstallmentCalcSchema,
		"telegramApi",
		"расчёта рассрочки по плану лечения",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"расчёта рассрочки по плану лечения",
				"План лечения не найден.",
			),
	);
}

// ─── Control plane (status, feature plan, settings, outbox, links, preview) ─

function hasHeaderCaseInsensitive(headers: Record<string, string>, name: string): boolean {
	const target = name.toLowerCase();
	return Object.keys(headers).some((key) => key.toLowerCase() === target);
}

function buildControlPlaneMutationHeaders(
	headers: Record<string, string>,
	includeJsonContentType: boolean,
): Record<string, string> {
	const next: Record<string, string> = {};
	for (const [key, value] of Object.entries(headers)) {
		const lower = key.toLowerCase();
		if (lower === "x-dente-admin-secret" || lower === "x-admin-secret") {
			continue;
		}
		next[key] = value;
	}
	if (includeJsonContentType && !hasHeaderCaseInsensitive(next, "content-type")) {
		next["Content-Type"] = "application/json";
	}
	if (!hasHeaderCaseInsensitive(next, "idempotency-key")) {
		next["Idempotency-Key"] = generateUuidV7();
	}
	return next;
}

export const telegramFeaturePlanSchema = z.object({
	productName: z.string(),
	botUsername: z.string().nullable(),
	modes: z.array(z.string()),
	enabledFeatures: z.array(denteTelegramFeatureSchema),
	patientSafeActions: z.array(z.string()),
	staffSafeActions: z.array(z.string()),
	blockedByDefault: z.array(z.string()),
});

export type TelegramControlPlaneFeaturePlan = z.infer<typeof telegramFeaturePlanSchema>;

const SCOPED_STATUS_URL_RE = /^\/api\/telegram\/status\/([^/?#]+)\/([^/?#]+)$/;

export async function fetchTelegramControlPlaneStatusApi(
	statusUrl: string,
	headers: Record<string, string>,
	options?: { readonly signal?: AbortSignal | undefined },
): Promise<DenteTelegramBotStatus> {
	const trimmedUrl = validateNonEmptyParam(statusUrl, "адрес статуса Telegram");
	const scopedMatch = SCOPED_STATUS_URL_RE.exec(trimmedUrl);
	const requestInit: RequestInit = {
		cache: "no-store",
		headers,
		...(options?.signal ? { signal: options.signal } : {}),
	};
	let response: Response;
	if (scopedMatch && scopedMatch[1] && scopedMatch[2]) {
		let orgSegment: string;
		let botSegment: string;
		try {
			orgSegment = decodeURIComponent(scopedMatch[1]);
			botSegment = decodeURIComponent(scopedMatch[2]);
		} catch {
			throw new HttpResponseError("Недопустимый адрес статуса Telegram.", 400);
		}
		response = await fetch(
			apiPath(`/api/telegram/status/${encodeURIComponent(orgSegment)}/${encodeURIComponent(botSegment)}`),
			requestInit,
		);
	} else if (trimmedUrl === "/api/telegram/status") {
		response = await fetch(apiPath("/api/telegram/status"), requestInit);
	} else {
		throw new HttpResponseError("Недопустимый адрес статуса Telegram.", 400);
	}
	return parseJsonEnvelope(response, denteTelegramBotStatusSchema, "Статус Telegram");
}

export async function fetchTelegramFeaturePlanApi(
	headers: Record<string, string>,
	options?: { readonly signal?: AbortSignal | undefined },
): Promise<TelegramControlPlaneFeaturePlan> {
	const response = await fetch(apiPath("/api/telegram/feature-plan"), {
		cache: "no-store",
		headers,
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseJsonEnvelope(response, telegramFeaturePlanSchema, "План Telegram");
}

export async function fetchTelegramOutboxApi(
	params: URLSearchParams,
	headers: Record<string, string>,
	options?: { readonly signal?: AbortSignal | undefined },
): Promise<DenteTelegramOutboxResponse> {
	const suffix = buildOptionalQuerySuffix(params);
	const response = await fetch(apiPath(`/api/telegram/outbox${suffix}`), {
		cache: "no-store",
		headers,
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseJsonEnvelope(response, denteTelegramOutboxResponseSchema, "Очередь Telegram");
}

export async function sendTelegramOutboxItemApi(
	itemId: string,
	queryString: string,
	payload: DenteTelegramOutboxSendRequestInput,
	headers: Record<string, string>,
	options?: { readonly signal?: AbortSignal | undefined },
): Promise<DenteTelegramOutboxSendResponse> {
	const trimmedItemId = validateNonEmptyParam(itemId, "идентификатор сообщения Telegram");
	const response = await fetch(
		apiPath(`/api/telegram/outbox/${encodeURIComponent(trimmedItemId)}/send${queryString}`),
		{
			method: "POST",
			headers: buildControlPlaneMutationHeaders(headers, true),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return parseJsonEnvelope(
		response,
		denteTelegramOutboxSendResponseSchema,
		"Сообщение Telegram не отправлено",
	);
}

export async function sendDueTelegramOutboxApi(
	queryString: string,
	payload: { readonly dryRun: boolean; readonly limit: number },
	headers: Record<string, string>,
	options?: { readonly signal?: AbortSignal | undefined },
): Promise<DenteTelegramOutboxSendDueResponse> {
	const response = await fetch(apiPath(`/api/telegram/outbox/send-due${queryString}`), {
		method: "POST",
		headers: buildControlPlaneMutationHeaders(headers, true),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseJsonEnvelope(
		response,
		denteTelegramOutboxSendDueResponseSchema,
		"Готовые Telegram-сообщения не отправлены",
	);
}

export async function fetchTelegramLinkCodesApi(
	params: URLSearchParams,
	headers: Record<string, string>,
	options?: { readonly signal?: AbortSignal | undefined },
): Promise<DenteTelegramLinkCodeListResponse> {
	const suffix = buildOptionalQuerySuffix(params);
	const response = await fetch(apiPath(`/api/telegram/link-codes${suffix}`), {
		cache: "no-store",
		headers,
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseJsonEnvelope(response, denteTelegramLinkCodeListResponseSchema, "Коды Telegram");
}

export async function createTelegramLinkCodeApi(
	payload: Record<string, unknown>,
	headers: Record<string, string>,
	options?: { readonly signal?: AbortSignal | undefined },
): Promise<DenteTelegramLinkCodeCreated> {
	const response = await fetch(apiPath("/api/telegram/link-codes"), {
		method: "POST",
		headers: buildControlPlaneMutationHeaders(headers, true),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseJsonEnvelope(response, denteTelegramLinkCodeCreatedSchema, "Telegram-код не создан");
}

export async function fetchTelegramChatLinksApi(
	params: URLSearchParams,
	headers: Record<string, string>,
	options?: { readonly signal?: AbortSignal | undefined },
): Promise<DenteTelegramChatLinkListResponse> {
	const suffix = buildOptionalQuerySuffix(params);
	const response = await fetch(apiPath(`/api/telegram/chat-links${suffix}`), {
		cache: "no-store",
		headers,
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseJsonEnvelope(
		response,
		denteTelegramChatLinkListResponseSchema,
		"Связанные Telegram-чаты",
	);
}

export async function revokeTelegramChatLinkApi(
	linkId: string,
	queryString: string,
	headers: Record<string, string>,
	options?: { readonly signal?: AbortSignal | undefined },
): Promise<void> {
	const trimmedLinkId = validateNonEmptyParam(linkId, "идентификатор связки Telegram");
	const response = await fetch(
		apiPath(`/api/telegram/chat-links/${encodeURIComponent(trimmedLinkId)}/revoke${queryString}`),
		{
			method: "POST",
			headers: buildControlPlaneMutationHeaders(headers, false),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!response.ok) {
		const message = await readApiErrorMessage(response, "Связка Telegram не отозвана");
		throw new HttpResponseError(message, response.status);
	}
}

export async function previewTelegramMessageApi(
	queryString: string,
	payload: Record<string, unknown>,
	headers: Record<string, string>,
	options?: { readonly signal?: AbortSignal | undefined },
): Promise<DenteTelegramMessagePreview> {
	const response = await fetch(apiPath(`/api/telegram/messages/preview${queryString}`), {
		method: "POST",
		headers: buildControlPlaneMutationHeaders(headers, true),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseJsonEnvelope(
		response,
		denteTelegramMessagePreviewSchema,
		"Предпросмотр Telegram не создан",
	);
}

export async function updateTelegramSettingsApi(
	payload: unknown,
	headers: Record<string, string>,
	options?: { readonly signal?: AbortSignal | undefined },
): Promise<DenteTelegramBotStatus> {
	const response = await fetch(apiPath("/api/settings/telegram"), {
		method: "PUT",
		headers: buildControlPlaneMutationHeaders(headers, true),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseJsonEnvelope(
		response,
		denteTelegramBotStatusSchema,
		"Настройки Telegram не сохранены",
	);
}
