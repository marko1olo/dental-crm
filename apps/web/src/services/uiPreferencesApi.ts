/**
 * uiPreferencesApi.ts — Единый SSOT HTTP-клиент пользовательских настроек интерфейса (/api/settings/preferences).
 *
 * Инварианты (Мандаты 8be, 8bi, 8bo, H-57C):
 * - Авторизация строго через `denteClinicalReadHeaders` / `denteClinicalMutationHeaders` (`staffToken || clinicToken`).
 * - Мутации (`PUT`) несут RFC 9562 UUIDv7 `Idempotency-Key`.
 * - Нулевая утечка `x-dente-admin-secret`.
 * - Строгая проверка `res.ok`, безопасный JSON-разбор, `unwrapApiEnvelope` + Zod/type-guard валидация.
 */

import { generateUuidV7, uiPreferencesSchema } from "@dental/shared";
import {
	HttpResponseError,
	isPlainRecord,
	readApiErrorMessage,
	unwrapApiEnvelope,
} from "../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../lib/denteRequestHeaders";
import {
	defaultUiPreferences,
	type UiPreferences,
} from "../utils/preferencesUtils";
import { clientLogger } from "./logging/clientLogger";

export const uiPreferencesServerPath = "/api/settings/preferences";

export interface UiPreferencesRequestOptions {
	readonly headers?: Readonly<Record<string, string>> | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly normalizer?: ((raw: unknown) => UiPreferences | null) | undefined;
}

function parseServerUiPreferencesPayload(raw: unknown): UiPreferences | null {
	if (raw === null || raw === undefined) {
		return null;
	}
	if (!isPlainRecord(raw)) {
		return null;
	}

	const soundNotificationsMuted =
		typeof raw.soundNotificationsMuted === "boolean"
			? raw.soundNotificationsMuted
			: defaultUiPreferences.soundNotificationsMuted;

	const { soundNotificationsMuted: _ignoredSoundFlag, ...schemaCandidate } = raw;
	const parsed = uiPreferencesSchema.safeParse(schemaCandidate);
	if (parsed.success) {
		return {
			...defaultUiPreferences,
			...parsed.data,
			soundNotificationsMuted,
		};
	}

	return null;
}

function extractPreferencesCandidate(rawBody: unknown): unknown {
	const unwrapped = unwrapApiEnvelope(rawBody);
	if (isPlainRecord(unwrapped) && "preferences" in unwrapped) {
		return unwrapped.preferences;
	}
	if (isPlainRecord(rawBody) && "preferences" in rawBody) {
		return rawBody.preferences;
	}
	return unwrapped;
}

async function readJsonPayloadStrict(
	res: Response,
	fallbackMessage: string,
): Promise<unknown> {
	const text = await res.text();
	if (!text.trim()) {
		return null;
	}
	try {
		return JSON.parse(text);
	} catch (err: unknown) {
		clientLogger.warn("[uiPreferencesApi] Invalid JSON response", err, {
			status: res.status,
		});
		throw new HttpResponseError(
			`${fallbackMessage}: некорректный JSON-ответ сервера`,
			res.status,
		);
	}
}

export async function loadServerUiPreferencesApi(
	options?: UiPreferencesRequestOptions,
): Promise<UiPreferences | null> {
	const res = await fetch(uiPreferencesServerPath, {
		method: "GET",
		headers: denteClinicalReadHeaders({
			Accept: "application/json",
			...(options?.headers ?? {}),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});

	if (!res.ok) {
		const message = await readApiErrorMessage(
			res,
			"Не удалось загрузить настройки интерфейса",
		);
		throw new HttpResponseError(message, res.status);
	}

	const rawBody = await readJsonPayloadStrict(
		res,
		"Не удалось загрузить настройки интерфейса",
	);
	const candidate = extractPreferencesCandidate(rawBody);
	if (candidate === null || candidate === undefined) {
		return null;
	}

	return options?.normalizer
		? options.normalizer(candidate)
		: parseServerUiPreferencesPayload(candidate);
}

export async function saveServerUiPreferencesApi(
	preferences: UiPreferences,
	options?: UiPreferencesRequestOptions,
): Promise<UiPreferences | null> {
	const idempotencyKey = options?.idempotencyKey?.trim() || generateUuidV7();
	const res = await fetch(uiPreferencesServerPath, {
		method: "PUT",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Content-Type": "application/json",
			...(options?.headers ?? {}),
			"Idempotency-Key": idempotencyKey,
		}),
		body: JSON.stringify(preferences),
		...(options?.signal ? { signal: options.signal } : {}),
	});

	if (!res.ok) {
		const message = await readApiErrorMessage(
			res,
			"Настройки интерфейса не сохранены",
		);
		throw new HttpResponseError(message, res.status);
	}

	const rawBody = await readJsonPayloadStrict(
		res,
		"Настройки интерфейса не сохранены",
	);
	const candidate = extractPreferencesCandidate(rawBody);
	if (candidate === null || candidate === undefined) {
		return null;
	}

	return options?.normalizer
		? options.normalizer(candidate)
		: parseServerUiPreferencesPayload(candidate);
}

export async function loadServerUiPreferences(
	_adminSecret?: string,
	normalizer?: (raw: unknown) => UiPreferences | null,
): Promise<UiPreferences | null> {
	return loadServerUiPreferencesApi(normalizer ? { normalizer } : undefined);
}

export async function saveServerUiPreferences(
	preferences: UiPreferences,
	_adminSecret?: string,
): Promise<void> {
	await saveServerUiPreferencesApi(preferences);
}
