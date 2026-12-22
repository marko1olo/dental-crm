import { eq } from "drizzle-orm";
import { withTenantReadCtx } from "../../db/rls.js";
import { denteMaxBotConfigs } from "../../db/schema.js";
import { omnichannelBotEngine } from "../../services/bots/OmnichannelBotEngine.js";
import type { BotInboundMessage } from "../../services/bots/types.js";
import {
	isValidWebhookOrganizationId,
	resolveDecryptedWebhookSecret,
} from "../../services/bots/webhookSecretAndReplay.js";
import { timingSafeSecretEqual } from "../../utils/timingSafeSecretEqual.js";

/**
 * Обработка входящих событий корпоративного мессенджера MAX (VK Max) — Национальный корпоративный мессенджер.
 * Защищена обязательной проверкой токена/секрета с расшифровкой enc:v1:... и timingSafeSecretEqual.
 */
export async function handleMaxWebhook(
	body: Record<string, unknown>,
	organizationId: string,
	incomingSecret?: string | null,
): Promise<{ ok: boolean; error?: string; statusCode?: number }> {
	if (!isValidWebhookOrganizationId(organizationId)) {
		return {
			ok: false,
			statusCode: 400,
			error: "Bad Request: invalid organizationId UUID",
		};
	}

	const secretFromPayload = typeof body.secret === "string" ? body.secret : null;
	const candidateSecret = incomingSecret ?? secretFromPayload;

	const [cfg] = await withTenantReadCtx(organizationId, async (tx) =>
		tx
			.select({
				tokenSecretRef: denteMaxBotConfigs.tokenSecretRef,
			})
			.from(denteMaxBotConfigs)
			.where(eq(denteMaxBotConfigs.organizationId, organizationId))
			.limit(1),
	);

	const configuredSecret = resolveDecryptedWebhookSecret(cfg?.tokenSecretRef, organizationId);

	if (!configuredSecret || !candidateSecret || !timingSafeSecretEqual(candidateSecret, configuredSecret)) {
		return {
			ok: false,
			statusCode: 403,
			error: "Forbidden: invalid or missing MAX webhook secret",
		};
	}

	const senderId = String(body.user_id || body.chat_id || body.sender_id || "").trim();
	if (!senderId) {
		return {
			ok: false,
			statusCode: 400,
			error: "Bad Request: missing senderId",
		};
	}

	const inbound: BotInboundMessage = {
		channel: "max",
		organizationId,
		botConfigId: "default",
		senderId,
		senderName: typeof body.user_name === "string" ? body.user_name : null,
		messageId: typeof body.message_id === "string" ? body.message_id : null,
		text: typeof body.text === "string" ? body.text : "",
		payload: typeof body.payload === "string" ? body.payload : null,
		timestamp: Date.now(),
		rawEvent: body,
	};

	await omnichannelBotEngine.dispatchInboundMessage(inbound);
	return { ok: true, statusCode: 200 };
}

