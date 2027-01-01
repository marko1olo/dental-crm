import { isDemoOrganizationId, kopecksToRubles, SbpNotConfiguredError, SbpQrEngine, type SbpBankProvider } from "@dental/shared";
import { z } from "zod";
import type { SystemClock } from "../../di/types.js";
import { parseSafeHttpUrl } from "../../lib/publicOrigin.js";
import { outboundCircuitBreakerRegistry } from "../../lib/outboundCircuitBreaker.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { explicitProductionModeActive, isDemoShowcaseMode } from "../../security/bypass.js";
import {
	createSbpBankAdapter,
	parseSbpGatewayJsonText,
} from "../../services/sbp/sbpBankAdapters.js";
import { createTelegramQrSvg } from "../../telegramQr.js";
import type {
	GenerateQrResponse,
	GenerateSbpDynamicQrInput,
	VerifyPayloadResponse,
} from "./types.js";

const logger = createApiLogger("sbpQrService");

const safeHttpUrlSchema = z.string().url().refine((raw) => parseSafeHttpUrl(raw) !== null, {
	message: "Expected http(s) QR URL",
});

const providerQrResponseSchema = z.object({
	qrcId: z.string().min(1).optional(),
	qrc_id: z.string().min(1).optional(),
	order_id: z.string().min(1).optional(),
	payload: safeHttpUrlSchema.optional(),
	payloadUrl: safeHttpUrlSchema.optional(),
	qrUrl: safeHttpUrlSchema.optional(),
	order_form_url: safeHttpUrlSchema.optional(),
});

function isRecord(val: unknown): val is Record<string, unknown> {
	return Boolean(val) && typeof val === "object" && !Array.isArray(val);
}

/**
 * Unified JSON parser & envelope unwrapper for configured `qrcEndpoint` responses.
 * Handles flat `{ qrcId, payload }`, Tochka `{ Data: { qrcId, payload } }`,
 * `{ data: { ... } }`, and Sber QR v3 `{ order_id, order_form_url }`.
 */
export function parseSbpQrGatewayResponseText(
	rawText: string,
	status: number,
	fallbackOperationId: string,
): { readonly qrcId: string; readonly payloadUrl: string } {
	const jsonRes = parseSbpGatewayJsonText(rawText, "sbpQrService.qrcEndpoint", status);
	if (!jsonRes.ok) {
		throw new Error("Банковский шлюз СБП вернул некорректный JSON-ответ.");
	}
	const envelope = isRecord(jsonRes.data.Data)
		? { ...jsonRes.data, ...jsonRes.data.Data }
		: isRecord(jsonRes.data.data)
			? { ...jsonRes.data, ...jsonRes.data.data }
			: jsonRes.data;
	const parsedProvider = providerQrResponseSchema.safeParse(envelope);
	if (!parsedProvider.success) {
		logger.warn(
			{ status, issues: parsedProvider.error.issues },
			"[SbpQrService] Unexpected qrcEndpoint response shape",
		);
		throw new Error("Банковский шлюз СБП вернул ответ в неожиданном формате.");
	}
	const providerPayloadUrl =
		parsedProvider.data.payload ||
		parsedProvider.data.payloadUrl ||
		parsedProvider.data.qrUrl ||
		parsedProvider.data.order_form_url;
	if (!providerPayloadUrl) {
		throw new Error("Банковский шлюз СБП не вернул ссылку QR-оплаты.");
	}
	const qrcId =
		parsedProvider.data.qrcId ||
		parsedProvider.data.qrc_id ||
		parsedProvider.data.order_id ||
		fallbackOperationId;
	return { qrcId, payloadUrl: providerPayloadUrl };
}

export interface SbpProviderGatewayConfig {
	readonly provider?: SbpBankProvider | undefined;
	readonly organizationId?: string | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly qrcEndpoint?: string | undefined;
	readonly apiToken?: string | undefined;
	readonly merchantId?: string | undefined;
	readonly terminalKey?: string | undefined;
	readonly secretPassword?: string | undefined;
	readonly accountId?: string | undefined;
	readonly bankCode?: string | undefined;
	readonly accountCode?: string | undefined;
	readonly bankMemberId?: string | undefined;
	readonly hasClinicMerchantConfig?: boolean | undefined;
	readonly allowUnconfiguredFallback?: boolean | undefined;
	readonly clock?: SystemClock | undefined;
}

function renderSvgSafely(payloadUrl: string, operationId: string): string | null {
	try {
		return createTelegramQrSvg(payloadUrl);
	} catch (err) {
		logger.warn(
			{ err: safeLogError(err), operationId },
			"[SbpQrService] Failed to render SVG QR for SBP payload",
		);
		return null;
	}
}

/**
 * Resolves dynamic SBP QR strictly:
 * 1. If a bank SBP API endpoint (`acquiring.sbp.qrc_endpoint` or `SBP_API_ENDPOINT`) is configured,
 *    calls the bank API to issue an authentic `qrcId` / `payloadUrl`.
 * 2. Otherwise, in production (`NODE_ENV=production`) without explicit demo mode (`isDemoShowcaseMode()`)
 *    and without configured clinic SBP merchant creds, throws `SbpNotConfiguredError` (501).
 */
export async function generateSbpDynamicQrAsyncService(
	input: GenerateSbpDynamicQrInput,
	providerConfig: SbpProviderGatewayConfig = {},
): Promise<GenerateQrResponse> {
	const endpoint = providerConfig.qrcEndpoint?.trim() || process.env.SBP_API_ENDPOINT?.trim();
	const token = providerConfig.apiToken?.trim() || process.env.SBP_API_TOKEN?.trim();
	const cleanBankMemberId =
		providerConfig.bankMemberId?.trim() ||
		(input.bankMemberId && input.bankMemberId !== "100000000111" ? input.bankMemberId : undefined);

	if (endpoint && providerConfig.provider && providerConfig.provider !== "stub_manual") {
		const adapter = createSbpBankAdapter({
			provider: providerConfig.provider,
			baseUrl: endpoint,
			terminalKey: providerConfig.terminalKey ?? process.env.TBANK_TERMINAL_KEY,
			secretPassword: providerConfig.secretPassword ?? process.env.TBANK_TERMINAL_PASSWORD,
			bearerToken: token,
			merchantId: providerConfig.merchantId ?? process.env.SBP_MERCHANT_ID,
			accountId: providerConfig.accountId ?? process.env.SBP_ACCOUNT_ID,
			bankCode: providerConfig.bankCode ?? process.env.TOCHKA_BANK_CODE,
			accountCode: providerConfig.accountCode ?? process.env.TOCHKA_ACCOUNT_CODE,
		});
		const issued = await adapter.createDynamicQr({
			organizationId: providerConfig.organizationId ?? "sbp",
			orderId: input.operationId,
			amountKopecks: input.amountKopecks,
			purpose: input.description ?? "Оплата стоматологических услуг",
			ttlSeconds: input.ttlSeconds,
			idempotencyKey: providerConfig.idempotencyKey ?? input.operationId,
		});
		const crc16 = SbpQrEngine.computeCrc16Ccitt(issued.qrPayload);
		return {
			success: true,
			payloadUrl: issued.qrPayload,
			operationId: issued.qrcId || issued.providerOrderId,
			crc16,
			amountKopecks: input.amountKopecks,
			amountRub: kopecksToRubles(input.amountKopecks),
			currency: input.currency,
			qrSvg: renderSvgSafely(issued.qrPayload, issued.qrcId || issued.providerOrderId),
			ttlSeconds: input.ttlSeconds,
			expiresAt: issued.expiresAt,
		};
	}

	if (endpoint) {
		const res = await outboundCircuitBreakerRegistry.fetchWithCircuit(
			"sbp_nspk",
			endpoint,
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					...(token ? { Authorization: `Bearer ${token}` } : {}),
				},
				body: JSON.stringify({
					orderId: input.operationId,
					amountKopecks: input.amountKopecks,
					currency: input.currency,
					merchantId: providerConfig.merchantId || process.env.SBP_MERCHANT_ID,
					ttlSeconds: input.ttlSeconds,
					purpose: input.description,
				}),
			},
			{ requestTimeoutMs: 12_000 },
		);

		if (!res.ok) {
			throw new Error(`Ошибка шлюза СБП при регистрации QR: HTTP ${res.status}`);
		}
		const rawText = await res.text();
		const { qrcId, payloadUrl: providerPayloadUrl } = parseSbpQrGatewayResponseText(
			rawText,
			res.status,
			input.operationId,
		);
		const crc16 = SbpQrEngine.computeCrc16Ccitt(providerPayloadUrl);
		return {
			success: true,
			payloadUrl: providerPayloadUrl,
			operationId: qrcId,
			crc16,
			amountKopecks: input.amountKopecks,
			amountRub: kopecksToRubles(input.amountKopecks),
			currency: input.currency,
			qrSvg: renderSvgSafely(providerPayloadUrl, qrcId),
			ttlSeconds: input.ttlSeconds,
			expiresAt: new Date((providerConfig.clock?.nowMs() ?? Date.now()) + input.ttlSeconds * 1000).toISOString(),
		};
	}

	const hasConfiguredClinicSbp = Boolean(
		providerConfig.hasClinicMerchantConfig ||
			providerConfig.merchantId ||
			process.env.SBP_MERCHANT_ID?.trim() ||
			cleanBankMemberId,
	);
	// В `sbpQrRouteHandlers.ts` `container.policies.allowUnconfiguredSbpQrFallback` приходит из DI
	// (`!isProdEnv` в createApiContainer); в демо-режиме fallback допустим строго для демо-организации.
	const isDemoOrg = isDemoOrganizationId(providerConfig.organizationId);
	const demoBlockedForRealOrg = isDemoShowcaseMode() && !isDemoOrg;
	const allowUnconfiguredFallback =
		providerConfig.allowUnconfiguredFallback !== undefined
			? providerConfig.allowUnconfiguredFallback
			: demoBlockedForRealOrg
				? false
				: !explicitProductionModeActive() || (isDemoShowcaseMode() && isDemoOrg);
	if (!allowUnconfiguredFallback && !hasConfiguredClinicSbp) {
		throw new SbpNotConfiguredError(
			"Платёжный шлюз СБП не настроен для клиники. Добавьте учётные данные эквайринга СБП в Vault.",
		);
	}

	return generateSbpDynamicQrService(input, providerConfig.clock);
}

/** Generates dynamic SBP QR code and vector SVG */
export function generateSbpDynamicQrService(
	input: GenerateSbpDynamicQrInput,
	clock?: SystemClock,
): GenerateQrResponse {
	const { payloadUrl, cleanOperationId, crc16 } =
		SbpQrEngine.buildNspkDynamicPayload({
			operationId: input.operationId,
			bankMemberId: input.bankMemberId,
			amountKopecks: input.amountKopecks,
			currency: input.currency,
		});

	const qrSvg = renderSvgSafely(payloadUrl, cleanOperationId);

	return {
		success: true,
		payloadUrl,
		operationId: cleanOperationId,
		crc16,
		amountKopecks: input.amountKopecks,
		amountRub: kopecksToRubles(input.amountKopecks),
		currency: input.currency,
		qrSvg,
		ttlSeconds: input.ttlSeconds,
		expiresAt: new Date((clock?.nowMs() ?? Date.now()) + input.ttlSeconds * 1000).toISOString(),
	};
}

/** Verifies payload URL and CRC16 checksum */
export function verifySbpPayloadService(
	payloadUrl: string,
): VerifyPayloadResponse {
	const verification = SbpQrEngine.verifyNspkPayload(payloadUrl);
	return {
		success: true,
		verification,
	};
}
