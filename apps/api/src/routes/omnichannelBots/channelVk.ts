import { eq } from "drizzle-orm";
import { withTenantReadCtx } from "../../db/rls.js";
import { denteVkBotConfigs } from "../../db/schema.js";
import { omnichannelBotEngine } from "../../services/bots/OmnichannelBotEngine.js";
import type { BotInboundMessage } from "../../services/bots/types.js";
import {
	isValidWebhookOrganizationId,
	resolveDecryptedWebhookSecret,
} from "../../services/bots/webhookSecretAndReplay.js";
import { getVkConfirmationCode } from "../../security/webhookAuth.js";
import { timingSafeSecretEqual } from "../../utils/timingSafeSecretEqual.js";

/**
 * Обработка входящих событий VK Callback API (confirmation, message_new).
 * Требует обязательной проверки секретного ключа (Secret Key Callback API)
 * с расшифровкой enc:v1:... через OmnichannelTokenVault и timingSafeSecretEqual.
 */
export async function handleVkWebhook(
	body: Record<string, unknown>,
	organizationId: string,
	incomingSecret?: string | null,
): Promise<{ statusCode: number; payload: string }> {
	if (!isValidWebhookOrganizationId(organizationId)) {
		return {
			statusCode: 400,
			payload: "Bad Request: invalid organizationId UUID",
		};
	}

	const secretFromPayload = typeof body.secret === "string" ? body.secret : null;
	const candidateSecret = incomingSecret ?? secretFromPayload;

	const [cfg] = await withTenantReadCtx(organizationId, async (tx) =>
		tx
			.select({ secretKey: denteVkBotConfigs.secretKey })
			.from(denteVkBotConfigs)
			.where(eq(denteVkBotConfigs.organizationId, organizationId))
			.limit(1),
	);

	const configuredSecret = resolveDecryptedWebhookSecret(cfg?.secretKey, organizationId);

	if (!configuredSecret || !candidateSecret || !timingSafeSecretEqual(candidateSecret, configuredSecret)) {
		return {
			statusCode: 403,
			payload: "Forbidden: invalid or missing VK Callback API secret",
		};
	}

	if (body.type === "confirmation") {
		const confirmationCode = await getVkConfirmationCode(organizationId);
		if (!confirmationCode) {
			return {
				statusCode: 503,
				payload: "Service Unavailable: VK confirmation code is not configured",
			};
		}
		return {
			statusCode: 200,
			payload: confirmationCode,
		};
	}

	if (body.type === "message_new") {
		const rawObject = body.object;
		const rawMsg =
			typeof rawObject === "object" && rawObject !== null
				? Reflect.get(rawObject, "message")
				: undefined;
		const msgObj =
			typeof rawMsg === "object" && rawMsg !== null && !Array.isArray(rawMsg)
				? rawMsg
				: null;
		if (msgObj) {
			const rawFromId = Reflect.get(msgObj, "from_id");
			const senderId = String(rawFromId ?? "").trim();
			if (!senderId) {
				return {
					statusCode: 400,
					payload: "Bad Request: missing senderId",
				};
			}
			const rawId = Reflect.get(msgObj, "id");
			const rawText = Reflect.get(msgObj, "text");
			const rawPayload = Reflect.get(msgObj, "payload");
			const inbound: BotInboundMessage = {
				channel: "vk",
				organizationId,
				botConfigId: "default",
				senderId,
				messageId: String(rawId || body.event_id || ""),
				text: String(rawText || ""),
				payload: typeof rawPayload === "string" ? rawPayload : null,
				timestamp: Date.now(),
				rawEvent: body,
			};
			await omnichannelBotEngine.dispatchInboundMessage(inbound);
		}
		return { statusCode: 200, payload: "ok" };
	}

	return { statusCode: 200, payload: "ok" };
}

