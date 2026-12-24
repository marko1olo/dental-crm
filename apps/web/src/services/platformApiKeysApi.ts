/**
 * platformApiKeysApi.ts — Единый типизированный HTTP-клиент ключей интеграции клиники (Open Platform SSOT).
 *
 * Инварианты:
 * - Авторизация через `buildCleanReadHeaders` / `buildClinicalMutationHeaders` (`staffToken || clinicToken`).
 * - Мутации (`POST` / `DELETE`) отправляют RFC 9562 UUIDv7 `Idempotency-Key`.
 * - Строгая проверка `res.ok`, `unwrapApiEnvelope` и Zod-валидация (0 тихих `catch`, 0 `as T`).
 */

import {
	organizationApiKeyDtoSchema,
	type CreateOrganizationApiKeyInput,
	type OrganizationApiKeyDto,
} from "@dental/shared";
import { z } from "zod";
import { HttpResponseError } from "../lib/apiResponseHandler";
import {
	buildCleanReadHeaders,
	buildClinicalMutationHeaders,
	buildStandardReadErrorMessage,
	readAndValidateJsonResponse,
	type ClinicalRequestOptions,
	type ReadApiRequestOptions,
} from "./emrApi";

const listPlatformApiKeysResponseSchema = z
	.object({
		apiKeys: z.array(organizationApiKeyDtoSchema),
	})
	.passthrough();

export const createPlatformApiKeyResponseSchema = z
	.object({
		apiKey: organizationApiKeyDtoSchema,
		plainTextKey: z.string().min(1),
	})
	.passthrough();

export type CreatePlatformApiKeyResponse = z.infer<
	typeof createPlatformApiKeyResponseSchema
>;

const revokePlatformApiKeyResponseSchema = z
	.object({
		apiKey: organizationApiKeyDtoSchema,
	})
	.passthrough();

export async function fetchPlatformApiKeysApi(
	options?: ReadApiRequestOptions,
): Promise<OrganizationApiKeyDto[]> {
	const res = await fetch("/api/platform/api-keys", {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const parsed = await readAndValidateJsonResponse(
		res,
		listPlatformApiKeysResponseSchema,
		"platformApiKeysApi",
		"списка ключей доступа",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"списка ключей доступа",
				"Ключи доступа не найдены.",
			),
	);
	return parsed.apiKeys;
}

export async function createPlatformApiKeyApi(
	payload: CreateOrganizationApiKeyInput,
	options?: ClinicalRequestOptions,
): Promise<CreatePlatformApiKeyResponse> {
	const res = await fetch("/api/platform/api-keys", {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		createPlatformApiKeyResponseSchema,
		"platformApiKeysApi",
		"создания ключа доступа",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"создания ключа доступа",
				"Не удалось выпустить ключ доступа.",
			),
	);
}

export async function revokePlatformApiKeyApi(
	keyId: string,
	options?: ClinicalRequestOptions,
): Promise<OrganizationApiKeyDto> {
	const trimmed = keyId.trim();
	if (!trimmed) {
		throw new HttpResponseError("Укажите ключ доступа для отзыва.", 400);
	}
	const res = await fetch(`/api/platform/api-keys/${encodeURIComponent(trimmed)}`, {
		method: "DELETE",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey, {
			omitJsonContentType: true,
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const parsed = await readAndValidateJsonResponse(
		res,
		revokePlatformApiKeyResponseSchema,
		"platformApiKeysApi",
		"отзыва ключа доступа",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"отзыва ключа доступа",
				"Ключ доступа не найден.",
			),
	);
	return parsed.apiKey;
}
