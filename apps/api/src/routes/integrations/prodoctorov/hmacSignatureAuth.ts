/**
 * routes/integrations/prodoctorov/hmacSignatureAuth.ts
 * Layer 1: Проверка цифровой подписи HMAC-SHA256 и авторизации входящих вебхуков.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { verifyWebhookSecret } from "../../../security/webhookAuth.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";

const hmacSignatureAuthLog = createApiLogger("hmacSignatureAuth");
const capturedRawBodies = new WeakMap<FastifyRequest, Buffer>();

export function setProdoctorovRawBody(req: FastifyRequest, rawBody: Buffer): void {
	capturedRawBodies.set(req, rawBody);
}

/**
 * Валидация криптографической подписи HMAC-SHA256 для вебхуков агрегаторов ПроДокторов / МедФлекс.
 */
export function verifyHmacSha256Signature(
	secret: string,
	rawPayload: string | Buffer,
	signatureHex: string,
): boolean {
	if (!secret || !signatureHex) return false;
	try {
		const computed = createHmac("sha256", secret)
			.update(typeof rawPayload === "string" ? Buffer.from(rawPayload, "utf-8") : rawPayload)
			.digest("hex");

		const computedBuf = Buffer.from(computed, "hex");
		const providedBuf = Buffer.from(signatureHex.replace(/^sha256=/i, ""), "hex");

		if (computedBuf.length !== providedBuf.length) {
			return false;
		}

		return timingSafeEqual(computedBuf, providedBuf);
	} catch (err: unknown) {
		hmacSignatureAuthLog.warn(
			{ err: safeLogError(err) },
			"Failed to verify ProDoctorov/MedFlex HMAC-SHA256 signature",
		);
		return false;
	}
}

/**
 * Проверка секрета и цифровой подписи входящего вебхука ПроДокторов / МедФлекс.
 * Проверяет переменные окружения PRODOCTOROV_WEBHOOK_SECRET, MEDFLEX_WEBHOOK_SECRET, DENTE_WEBHOOK_SECRET
 * и заголовки x-prodoctorov-signature, x-medflex-signature, x-medflex-secret.
 */
export function verifyProdoctorovWebhookAuth(
	req: FastifyRequest,
	reply: FastifyReply,
): boolean {
	return verifyWebhookSecret(req, reply, {
		channel: "prodoctorov",
		secretEnvNames: [
			"PRODOCTOROV_WEBHOOK_SECRET",
			"MEDFLEX_WEBHOOK_SECRET",
			"DENTE_WEBHOOK_SECRET",
		],
		extraHeaderNames: [
			"x-prodoctorov-signature",
			"x-medflex-signature",
			"x-medflex-secret",
		],
	});
}

/**
 * Валидация криптографической подписи HMAC-SHA256 входящего вебхука МедФлекс
 * по секрету интеграции конкретной клиники (Мандат 8e, изоляция тенантов).
 */
export function verifyClinicMedflexSignature(
	req: FastifyRequest,
	webhookSecret: string,
): boolean {
	if (!webhookSecret || !webhookSecret.trim()) {
		return false;
	}

	const headers = req.headers;
	const signature = (
		headers["x-medflex-signature"] ||
		headers["x-prodoctorov-signature"] ||
		headers["x-hub-signature-256"] ||
		headers["x-signature"]
	);

	const directSecret = (
		headers["x-medflex-secret"] ||
		headers["x-webhook-secret"]
	);

	const captured = capturedRawBodies.get(req);
	const reqWithRaw = req as FastifyRequest & { rawBody?: string | Buffer };
	let rawPayload: string | Buffer | null = null;
	if (captured !== undefined) {
		rawPayload = captured;
	} else if (reqWithRaw.rawBody !== undefined && reqWithRaw.rawBody !== null) {
		rawPayload = reqWithRaw.rawBody;
	} else if (typeof req.body === "string" || Buffer.isBuffer(req.body)) {
		rawPayload = req.body;
	}

	if (typeof signature === "string" && signature.trim()) {
		if (rawPayload === null) {
			hmacSignatureAuthLog.warn(
				"Rejected MedFlex/ProDoctorov HMAC verification: rawBody is unavailable (refusing JSON.stringify fallback)",
			);
			return false;
		}
		return verifyHmacSha256Signature(webhookSecret, rawPayload, signature.trim());
	}

	if (typeof directSecret === "string" && directSecret.trim()) {
		try {
			const expected = Buffer.from(webhookSecret.trim());
			const actual = Buffer.from(directSecret.trim());
			if (expected.length === actual.length && timingSafeEqual(expected, actual)) {
				return true;
			}
		} catch (err: unknown) {
			hmacSignatureAuthLog.warn(
				{ err: safeLogError(err) },
				"Failed to compare MedFlex direct webhook secret",
			);
			return false;
		}
	}

	return false;
}
