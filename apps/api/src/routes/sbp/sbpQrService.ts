import {
	kopecksToNumericString,
	SbpNotConfiguredError,
	SbpQrEngine,
} from "@dental/shared";
import { z } from "zod";
import type { SystemClock } from "../../di/types.js";
import { outboundCircuitBreakerRegistry } from "../../lib/outboundCircuitBreaker.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { explicitProductionModeActive, isDemoShowcaseMode } from "../../security/bypass.js";
import { createTelegramQrSvg } from "../../telegramQr.js";
import type {
	GenerateQrResponse,
	GenerateSbpDynamicQrInput,
	VerifyPayloadResponse,
} from "./types.js";

const logger = createApiLogger("sbpQrService");

const providerQrResponseSchema = z.object({
	qrcId: z.string().min(1).optional(),
	payload: z.string().url().optional(),
	payloadUrl: z.string().url().optional(),
	qrUrl: z.string().url().optional(),
});

export interface SbpProviderGatewayConfig {
	readonly qrcEndpoint?: string | undefined;
	readonly apiToken?: string | undefined;
	readonly merchantId?: string | undefined;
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
		const rawJson: unknown = await res.json();
		const parsedProvider = providerQrResponseSchema.parse(rawJson);
		const providerPayloadUrl =
			parsedProvider.payload || parsedProvider.payloadUrl || parsedProvider.qrUrl;
		if (!providerPayloadUrl) {
			throw new Error("Банковский шлюз СБП не вернул ссылку QR-оплаты (payloadUrl / payload).");
		}
		const qrcId = parsedProvider.qrcId || input.operationId;
		const crc16 = SbpQrEngine.computeCrc16Ccitt(providerPayloadUrl);
		return {
			success: true,
			payloadUrl: providerPayloadUrl,
			operationId: qrcId,
			crc16,
			amountKopecks: input.amountKopecks,
			amountRub: Number(kopecksToNumericString(input.amountKopecks)),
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
	const allowUnconfiguredFallback =
		providerConfig.allowUnconfiguredFallback ??
		(!explicitProductionModeActive() || isDemoShowcaseMode());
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
		amountRub: Number(kopecksToNumericString(input.amountKopecks)),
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
