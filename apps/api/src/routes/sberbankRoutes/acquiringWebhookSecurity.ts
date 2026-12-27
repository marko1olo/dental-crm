import { eq } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { namedDevelopmentModeActive } from "../../security/bypass.js";
import type { TenantDb } from "../../db/client.js";
import { withTenantReadCtx } from "../../db/rls.js";
import { organizations } from "../../db/schema.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../../observability/index.js";
import { resolveAcquiringWebhookCandidateOrgIds } from "../../security/publicTokenResolver.js";
import { resolveOperationalVaultSecret } from "../../services/settings/clinicSecretVaultService.js";
import { verifySbpWebhookSignature } from "../sbp/bankGatewaySecurity.js";
import { verifySberbankChecksum } from "./sberbankSecurityHelpers.js";

const logger = createApiLogger("acquiringWebhookSecurity");

export type AcquiringWebhookChannel = "sber_pos" | "sberbank" | "sbp";

export const ACQUIRING_WEBHOOK_SECRET_CANDIDATE_KEYS: Record<
	AcquiringWebhookChannel,
	readonly [string, string]
> = {
	sber_pos: [
		"acquiring.sber_pos.webhook_secret",
		"finance.acquiring.sber_pos_webhook_secret",
	],
	sberbank: [
		"acquiring.sberbank.webhook_secret",
		"finance.acquiring.sber_webhook_secret",
	],
	sbp: [
		"acquiring.sbp.webhook_secret",
		"finance.acquiring.sbp_webhook_secret",
	],
};

/**
 * Resolves acquiring webhook HMAC secret(s) with canonical `acquiring.*` priority
 * and read-only fallback to legacy `finance.acquiring.*_webhook_secret` vault keys.
 */
export async function resolveAcquiringWebhookVaultSecret(
	orgId: string,
	channel: AcquiringWebhookChannel,
	tx: TenantDb,
): Promise<readonly string[]> {
	const candidateKeys = ACQUIRING_WEBHOOK_SECRET_CANDIDATE_KEYS[channel];
	for (const vaultKey of candidateKeys) {
		try {
			const resolved = await resolveOperationalVaultSecret(orgId, vaultKey, {
				tx,
			});
			const plain = resolved?.plaintext?.trim();
			if (plain) {
				// Canonical acquiring.* key strictly overrides legacy finance.acquiring.*_webhook_secret
				// so rotating the canonical secret immediately revokes any old legacy value.
				return [plain];
			}
		} catch (err) {
			logger.warn(
				{ err: safeLogError(err), organizationId: orgId, vaultKey },
				"Failed to resolve acquiring webhook secret from vault; checking next fallback key",
			);
		}
	}
	return [];
}

const SIGNATURE_ONLY_KEYS = new Set([
	"checksum",
	"sign",
	"signature",
	"sign_alias",
	"crc",
]);

function stringField(record: Record<string, unknown>, key: string): string | undefined {
	const value = record[key];
	return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function headerValue(request: FastifyRequest, name: string): string | undefined {
	const raw = request.headers[name];
	const value = Array.isArray(raw) ? raw[0] : raw;
	return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function resolveEnvWebhookSecret(channel: AcquiringWebhookChannel): string | null {
	if (channel === "sber_pos") {
		return (
			process.env.SBERBANK_POS_WEBHOOK_SECRET?.trim() ||
			process.env.SBERBANK_WEBHOOK_SECRET?.trim() ||
			process.env.DENTE_WEBHOOK_SECRET?.trim() ||
			process.env.SBERBANK_SECRET_KEY?.trim() ||
			null
		);
	}
	if (channel === "sberbank") {
		return (
			process.env.SBERBANK_WEBHOOK_SECRET?.trim() ||
			process.env.DENTE_WEBHOOK_SECRET?.trim() ||
			process.env.SBERBANK_SECRET_KEY?.trim() ||
			null
		);
	}
	return (
		process.env.SBP_WEBHOOK_SECRET?.trim() ||
		process.env.DENTE_WEBHOOK_SECRET?.trim() ||
		process.env.SBERBANK_WEBHOOK_SECRET?.trim() ||
		process.env.SBERBANK_SECRET_KEY?.trim() ||
		null
	);
}

function devFallbackSecret(channel: AcquiringWebhookChannel): string | null {
	if (!namedDevelopmentModeActive()) {
		return null;
	}
	if (channel === "sber_pos") return "dev-sberbank-pos-secret";
	if (channel === "sberbank") return "dev-sberbank-secret";
	return "dev-sbp-secret";
}

async function resolvePerClinicWebhookSecrets(
	channel: AcquiringWebhookChannel,
	orderId: string,
	payloadOrgId: string | undefined,
): Promise<readonly string[]> {
	const candidateOrgIds = await resolveAcquiringWebhookCandidateOrgIds(
		channel,
		orderId,
		payloadOrgId,
	);
	if (candidateOrgIds.length === 0) {
		return [];
	}

	const collectedSecrets: string[] = [];

	for (const orgId of candidateOrgIds) {
		await withTenantReadCtx(orgId, async (tx) => {
			const vaultSecrets = await resolveAcquiringWebhookVaultSecret(orgId, channel, tx);
			collectedSecrets.push(...vaultSecrets);

			const secretColumn =
				channel === "sber_pos"
					? organizations.sberPosWebhookSecret
					: channel === "sberbank"
						? organizations.sberbankWebhookSecret
						: organizations.sbpWebhookSecret;

			const [orgRow] = await tx
				.select({ secret: secretColumn })
				.from(organizations)
				.where(eq(organizations.id, orgId))
				.limit(1);
			const legacy = orgRow?.secret?.trim() ?? "";
			if (legacy.length > 0) {
				collectedSecrets.push(legacy);
			}
		});
	}

	return Array.from(new Set(collectedSecrets));
}

function buildValidatedPayload(
	bodyRecord: Record<string, unknown>,
	queryRecord: Record<string, unknown>,
): { ok: true; payload: Record<string, unknown> } | { ok: false } {
	for (const key of Object.keys(queryRecord)) {
		if (SIGNATURE_ONLY_KEYS.has(key)) continue;
		const qVal = queryRecord[key];
		const bVal = bodyRecord[key];
		if (qVal !== undefined && qVal !== null && bVal !== undefined && bVal !== null) {
			if (String(qVal) !== String(bVal)) {
				return { ok: false };
			}
		}
	}
	// Body keys override only signature keys if present; non-conflicting business keys are combined
	// so every supplied parameter is covered by cryptographic verification.
	return { ok: true, payload: { ...queryRecord, ...bodyRecord } };
}

export interface VerifiedAcquiringWebhook {
	readonly ok: true;
	readonly orderId: string;
	readonly payload: Record<string, unknown>;
}

export async function verifyAndResolveAcquiringWebhook(
	request: FastifyRequest,
	reply: FastifyReply,
	channel: AcquiringWebhookChannel,
): Promise<VerifiedAcquiringWebhook | { readonly ok: false }> {
	const rawBody: unknown = request.body;
	if (rawBody !== undefined && rawBody !== null && !isPlainRecord(rawBody)) {
		logger.warn(
			{ channel, bodyType: Array.isArray(rawBody) ? "array" : typeof rawBody },
			"Rejected acquiring webhook with non-object body",
		);
		await reply.status(400).send({
			error: "InvalidWebhookBody",
			message: "Тело вебхука должно быть JSON-объектом.",
		});
		return { ok: false };
	}
	const rawQuery: unknown = request.query;
	if (rawQuery !== undefined && rawQuery !== null && !isPlainRecord(rawQuery)) {
		logger.warn(
			{ channel, queryType: Array.isArray(rawQuery) ? "array" : typeof rawQuery },
			"Rejected acquiring webhook with non-object query",
		);
		await reply.status(400).send({
			error: "InvalidWebhookQuery",
			message: "Параметры запроса вебхука имеют некорректный формат.",
		});
		return { ok: false };
	}
	const bodyRecord: Record<string, unknown> = isPlainRecord(rawBody) ? rawBody : {};
	const queryRecord: Record<string, unknown> = isPlainRecord(rawQuery) ? rawQuery : {};
	const validatedPayload = buildValidatedPayload(bodyRecord, queryRecord);
	if (!validatedPayload.ok) {
		await reply.status(400).send({
			error: "AmbiguousWebhookPayload",
			message: "Конфликт параметров между query и телом вебхука.",
		});
		return { ok: false };
	}

	const payload = validatedPayload.payload;
	const incomingSignature =
		(channel === "sbp"
			? stringField(bodyRecord, "signature") ||
				stringField(queryRecord, "signature") ||
				stringField(bodyRecord, "sign") ||
				stringField(queryRecord, "sign") ||
				stringField(bodyRecord, "checksum") ||
				stringField(queryRecord, "checksum") ||
				headerValue(request, "x-sbp-signature") ||
				headerValue(request, "x-signature") ||
				headerValue(request, "x-dente-webhook-secret") ||
				headerValue(request, "x-webhook-secret")
			: stringField(bodyRecord, "checksum") ||
				stringField(queryRecord, "checksum") ||
				stringField(bodyRecord, "sign") ||
				stringField(queryRecord, "sign") ||
				stringField(bodyRecord, "signature") ||
				stringField(queryRecord, "signature") ||
				headerValue(request, "x-sberbank-signature") ||
				headerValue(request, "x-dente-webhook-secret"));

	if (!incomingSignature) {
		await reply.status(400).send(
			channel === "sbp"
				? {
						error: "MissingSignature",
						message: "Параметр подписи/контрольной суммы (signature) отсутствует.",
					}
				: {
						error: "MissingChecksum",
						message:
							channel === "sber_pos"
								? "Параметр подписи/контрольной суммы (checksum) отсутствует в теле вебхука."
								: "Параметр подписи/контрольной суммы (checksum) отсутствует.",
					},
		);
		return { ok: false };
	}

	const orderId =
		channel === "sbp"
			? stringField(payload, "operationId") ||
				stringField(payload, "orderId") ||
				stringField(payload, "mdOrder") ||
				stringField(payload, "trxId") ||
				stringField(payload, "paymentId") ||
				stringField(payload, "clientMutationId")
			: channel === "sber_pos"
				? stringField(payload, "orderId") ||
					stringField(payload, "mdOrder") ||
					stringField(payload, "orderNumber") ||
					stringField(payload, "terminalTxId")
				: stringField(payload, "orderId") ||
					stringField(payload, "mdOrder") ||
					stringField(payload, "orderNumber");

	if (!orderId) {
		await reply.status(400).send(
			channel === "sbp"
				? {
						error: "MissingOperationId",
						message: "Идентификатор операции (operationId) отсутствует в запросе.",
					}
				: {
						error: "MissingOrderId",
						message: "Параметр orderId отсутствует в запросе.",
					},
		);
		return { ok: false };
	}

	const payloadOrgId = stringField(payload, "organizationId");
	const perClinicSecrets = await resolvePerClinicWebhookSecrets(
		channel,
		orderId,
		payloadOrgId,
	);

	// Per-clinic secret exclusively isolates that clinic: never accept global env fallback when org secret is set.
	const envOrDevSecret = resolveEnvWebhookSecret(channel) || devFallbackSecret(channel);
	const candidateSecrets =
		perClinicSecrets.length > 0
			? perClinicSecrets
			: envOrDevSecret
				? [envOrDevSecret]
				: [];

	if (candidateSecrets.length === 0) {
		await reply.status(503).send({
			error: "WebhookSecretNotConfigured",
			message:
				channel === "sber_pos"
					? "Приём уведомлений от POS-терминалов Сбербанка временно недоступен: защищенный ключ не настроен."
					: channel === "sbp"
						? "Приём уведомлений от СБП временно недоступен: клиника не подключила защищённую интеграцию."
						: "Приём уведомлений от банка временно недоступен: клиника не подключила защищённую интеграцию. Обратитесь к администратору клиники.",
		});
		return { ok: false };
	}

	const isValidSignature = candidateSecrets.some((secret) =>
		channel === "sbp"
			? verifySbpWebhookSignature(payload, secret, incomingSignature)
			: verifySberbankChecksum(payload, secret, incomingSignature),
	);

	if (!isValidSignature) {
		await reply.status(401).send(
			channel === "sbp"
				? {
						error: "InvalidSignature",
						message: "Неверная подпись/контрольная сумма вебхука СБП.",
					}
				: {
						error: "InvalidChecksum",
						message:
							channel === "sber_pos"
								? "Неверная криптографическая подпись вебхука Сбербанк POS."
								: "Неверная подпись/контрольная сумма вебхука.",
					},
		);
		return { ok: false };
	}

	return { ok: true, orderId, payload };
}
