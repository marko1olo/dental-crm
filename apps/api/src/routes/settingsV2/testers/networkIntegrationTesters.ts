import type { ConnectionTestResult } from "@dental/shared";
import { getActiveModelManifestV2 } from "../../../ai/modelManifestV2.js";
import {
	AiPrivacyBlockedError,
	isRfOrLocalAiTarget,
	isRfOrLocalUrl,
} from "../../../ai/privacy/aiPrivacyFirewall.js";
import {
	isDirectProviderFallbackAllowed,
	resolveSealedGatewayBaseUrl,
	resolveSealedGatewayCredentials,
} from "../../../ai/sealedGatewayTransport.js";
import { isPlainRecord, parseJsonStringSafe } from "../../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import {
	buildSealedSpeechAuthHeaders,
	parseGatewayBaseUrl,
} from "../../../speech/speechGatewayResolver.js";
import { WHATSAPP_GRAPH_API_VERSION } from "../../../services/messaging/whatsappConnectionHub.js";
import { formatBotChannelLabel } from "../../../services/bots/channelLabels.js";
import {
	createRfVpbxAdapter,
	rfVpbxProviderSchema,
	type RfVpbxProviderCode,
	type RfVpbxSpecificConfig,
	type VpbxHttpTransportOptions,
} from "../../../services/telephony/providers/index.js";
import { isPrivateBridgeHost } from "../../systemRoutes/systemHealthHandlers.js";
import {
	buildTesterResult,
	isBlockedMetadataOrLoopbackUrl,
	probeHttpEndpointWithTimeout,
	readStringSetting,
	TESTER_TIMEOUT_MS,
	type TesterExecutionContext,
} from "./testerUtils.js";

const logger = createApiLogger("networkIntegrationTesters");

type MessengerProbeTarget =
	| { readonly kind: "unconfigured"; readonly code: string; readonly summaryRu: string; readonly remediationHintRu?: string | undefined }
	| { readonly kind: "error"; readonly code: string; readonly summaryRu: string; readonly remediationHintRu?: string | undefined }
	| { readonly kind: "telegram"; readonly token: string }
	| { readonly kind: "max"; readonly token: string; readonly legacyEndpoint?: boolean | undefined }
	| { readonly kind: "sms"; readonly token: string; readonly smsProvider: string }
	| { readonly kind: "vk_group"; readonly token: string; readonly groupId: string }
	| { readonly kind: "vk_account"; readonly token: string; readonly vkUserId?: string | null | undefined }
	| { readonly kind: "wa_green_api"; readonly instanceId: string; readonly token: string }
	| { readonly kind: "wa_waba"; readonly phoneNumberId: string; readonly token: string }
	| { readonly kind: "custom"; readonly channel: "vk" | "whatsapp"; readonly token: string };

function parseProbeJsonBody(bodyText: string, provider: string): Record<string, unknown> | null {
	if (!bodyText.trim()) return null;
	const parsed = parseJsonStringSafe(bodyText, { provider, operation: "connectionProbe" });
	return parsed.ok && isPlainRecord(parsed.data) ? parsed.data : null;
}

/**
 * Resolves the MAX Bot API profile probe endpoint.
 * Current domain per https://dev.max.ru/docs-api is `platform-api2.max.ru`;
 * `platform-api.max.ru` is deprecated and selected only when `legacyEndpoint` is explicitly true.
 */
export function resolveMaxProbeEndpoint(legacyEndpoint = false): string {
	return legacyEndpoint
		? "https://platform-api.max.ru/me"
		: "https://platform-api2.max.ru/me";
}

function resolveMessengerProbeTarget(ctx: TesterExecutionContext): MessengerProbeTarget | null {
	const raw = ctx.rawTarget.toLowerCase();
	const requestedChannel = ctx.overrides.channel?.toLowerCase();
	const fallback = ctx.messengerFallback;

	const tgToken = ctx.secrets.get("integrations.telegram.bot_token") ?? "";
	// Never treat integrations.vk.confirmation_token (public Callback API confirmation string) as a VK access token.
	const vkToken =
		ctx.secrets.get("integrations.vk.group_token") ||
		ctx.secrets.get("integrations.vk.community_token") ||
		"";
	const waToken = ctx.secrets.get("integrations.whatsapp.api_token") ?? "";
	const maxToken = ctx.secrets.get("integrations.max.bot_token") ?? "";
	const smsKey = ctx.secrets.get("integrations.sms.api_key") ?? "";
	const smsProvider = readStringSetting(ctx.settings, "integrations.sms.provider", "none");

	if (raw === "messenger_tg_account" || requestedChannel === "tg_account") {
		if (fallback?.telegramAccount) {
			return {
				kind: fallback.telegramAccount.kind,
				code:
					fallback.telegramAccount.kind === "unconfigured"
						? "TG_ACCOUNT_NOT_CONFIGURED"
						: "TG_ACCOUNT_MTPROTO_UNAVAILABLE",
				summaryRu: fallback.telegramAccount.reasonRu,
				remediationHintRu:
					"Для личного аккаунта Telegram настройте TELEGRAM_API_ID / TELEGRAM_API_HASH и MTProto-клиент.",
			};
		}
		return {
			kind: "unconfigured",
			code: "TG_ACCOUNT_NOT_CONFIGURED",
			summaryRu:
				"Личный аккаунт Telegram не подключен. Для MTProto-подключения требуются TELEGRAM_API_ID и TELEGRAM_API_HASH.",
		};
	}

	if (raw === "messenger_vk_account" || requestedChannel === "vk_account") {
		if (fallback?.vkAccount?.kind === "ok") {
			return {
				kind: "vk_account",
				token: fallback.vkAccount.token,
				vkUserId: fallback.vkAccount.vkUserId,
			};
		}
		if (fallback?.vkAccount?.kind === "error") {
			return {
				kind: "error",
				code: "VK_ACCOUNT_TOKEN_ERROR",
				summaryRu: fallback.vkAccount.reasonRu,
			};
		}
		if (ctx.overrides.apiKey) {
			return { kind: "vk_account", token: ctx.overrides.apiKey };
		}
		return {
			kind: "unconfigured",
			code: "VK_ACCOUNT_NOT_CONFIGURED",
			summaryRu:
				fallback?.vkAccount?.reasonRu ??
				"Канал VK Аккаунт ещё не настроен. Нажмите «Настроить», чтобы ввести токен или отсканировать QR.",
		};
	}

	if (raw === "messenger_telegram" || requestedChannel === "telegram" || requestedChannel === "tg_bot") {
		if (ctx.overrides.apiKey) return { kind: "telegram", token: ctx.overrides.apiKey };
		if (tgToken) return { kind: "telegram", token: tgToken };
		if (fallback?.telegramBot?.kind === "ok") {
			return { kind: "telegram", token: fallback.telegramBot.token };
		}
		if (fallback?.telegramBot?.kind === "error") {
			return {
				kind: "error",
				code: "TELEGRAM_BOT_TOKEN_ERROR",
				summaryRu: fallback.telegramBot.reasonRu,
			};
		}
		return null;
	}

	if (raw === "messenger_vk" || requestedChannel === "vk" || requestedChannel === "vk_group") {
		if (ctx.overrides.apiKey) return { kind: "custom", channel: "vk", token: ctx.overrides.apiKey };
		if (vkToken) return { kind: "custom", channel: "vk", token: vkToken };
		if (fallback?.vkGroup?.kind === "ok") {
			return {
				kind: "vk_group",
				token: fallback.vkGroup.token,
				groupId: fallback.vkGroup.groupId,
			};
		}
		if (fallback?.vkGroup?.kind === "error") {
			return {
				kind: "error",
				code: "VK_GROUP_TOKEN_ERROR",
				summaryRu: fallback.vkGroup.reasonRu,
			};
		}
		return null;
	}

	if (raw === "messenger_wa_phone" || requestedChannel === "wa_phone") {
		if (fallback?.whatsappPhone?.kind === "ok") {
			return {
				kind: "wa_green_api",
				instanceId: fallback.whatsappPhone.instanceId,
				token: fallback.whatsappPhone.token,
			};
		}
		if (fallback?.whatsappPhone?.kind === "error") {
			return {
				kind: "error",
				code: "WHATSAPP_GREEN_API_TOKEN_ERROR",
				summaryRu: fallback.whatsappPhone.reasonRu,
			};
		}
		return null;
	}

	if (raw === "messenger_wa_waba" || requestedChannel === "wa_waba") {
		if (fallback?.whatsappWaba?.kind === "ok") {
			return {
				kind: "wa_waba",
				phoneNumberId: fallback.whatsappWaba.phoneNumberId,
				token: fallback.whatsappWaba.token,
			};
		}
		if (fallback?.whatsappWaba?.kind === "error") {
			return {
				kind: "error",
				code: "WHATSAPP_WABA_TOKEN_ERROR",
				summaryRu: fallback.whatsappWaba.reasonRu,
			};
		}
		return null;
	}

	if (raw === "messenger_whatsapp" || requestedChannel === "whatsapp") {
		if (ctx.overrides.apiKey) {
			return { kind: "custom", channel: "whatsapp", token: ctx.overrides.apiKey };
		}
		if (waToken) return { kind: "custom", channel: "whatsapp", token: waToken };
		if (fallback?.whatsappWaba?.kind === "ok") {
			return {
				kind: "wa_waba",
				phoneNumberId: fallback.whatsappWaba.phoneNumberId,
				token: fallback.whatsappWaba.token,
			};
		}
		if (fallback?.whatsappPhone?.kind === "ok") {
			return {
				kind: "wa_green_api",
				instanceId: fallback.whatsappPhone.instanceId,
				token: fallback.whatsappPhone.token,
			};
		}
		const waErr =
			fallback?.whatsappWaba?.kind === "error"
				? fallback.whatsappWaba
				: fallback?.whatsappPhone?.kind === "error"
					? fallback.whatsappPhone
					: undefined;
		if (waErr) {
			return {
				kind: "error",
				code: "WHATSAPP_TOKEN_ERROR",
				summaryRu: waErr.reasonRu,
			};
		}
		return null;
	}

	if (raw === "messenger_max" || requestedChannel === "max" || requestedChannel === "max_bot") {
		if (ctx.overrides.apiKey) return { kind: "max", token: ctx.overrides.apiKey };
		if (maxToken) return { kind: "max", token: maxToken };
		if (fallback?.maxBot?.kind === "ok") {
			return { kind: "max", token: fallback.maxBot.token };
		}
		if (fallback?.maxBot?.kind === "error") {
			return {
				kind: "error",
				code: "MAX_BOT_TOKEN_ERROR",
				summaryRu: fallback.maxBot.reasonRu,
			};
		}
		return null;
	}

	if (raw === "messenger_sms" || requestedChannel === "sms") {
		const token = ctx.overrides.apiKey || smsKey;
		return token ? { kind: "sms", token, smsProvider } : null;
	}

	if (tgToken) return { kind: "telegram", token: tgToken };
	if (maxToken) return { kind: "max", token: maxToken };
	if (vkToken) return { kind: "custom", channel: "vk", token: vkToken };
	if (waToken) return { kind: "custom", channel: "whatsapp", token: waToken };
	if (smsKey) return { kind: "sms", token: smsKey, smsProvider };

	if (fallback?.telegramBot?.kind === "ok") return { kind: "telegram", token: fallback.telegramBot.token };
	if (fallback?.maxBot?.kind === "ok") return { kind: "max", token: fallback.maxBot.token };
	if (fallback?.vkGroup?.kind === "ok") {
		return { kind: "vk_group", token: fallback.vkGroup.token, groupId: fallback.vkGroup.groupId };
	}
	if (fallback?.whatsappWaba?.kind === "ok") {
		return {
			kind: "wa_waba",
			phoneNumberId: fallback.whatsappWaba.phoneNumberId,
			token: fallback.whatsappWaba.token,
		};
	}
	if (fallback?.whatsappPhone?.kind === "ok") {
		return {
			kind: "wa_green_api",
			instanceId: fallback.whatsappPhone.instanceId,
			token: fallback.whatsappPhone.token,
		};
	}

	const fallbackError =
		fallback?.telegramBot?.kind === "error"
			? fallback.telegramBot
			: fallback?.maxBot?.kind === "error"
				? fallback.maxBot
				: fallback?.vkGroup?.kind === "error"
					? fallback.vkGroup
					: fallback?.whatsappWaba?.kind === "error"
						? fallback.whatsappWaba
						: fallback?.whatsappPhone?.kind === "error"
							? fallback.whatsappPhone
							: undefined;
	if (fallbackError) {
		return {
			kind: "error",
			code: "MESSENGER_TOKEN_ERROR",
			summaryRu: fallbackError.reasonRu,
		};
	}
	return null;
}

export async function runMessengersTester(
	ctx: TesterExecutionContext,
): Promise<ConnectionTestResult> {
	const startedAtMs = Date.now();
	const target = resolveMessengerProbeTarget(ctx);
	if (!target) {
		return buildTesterResult({
			ok: false,
			status: "not_configured",
			startedAtMs,
			code: "MESSENGERS_NOT_CONFIGURED",
			summaryRu: "Токены мессенджеров и SMS-шлюза ещё не добавлены.",
			remediationHintRu:
				"Сохраните токен Telegram, MAX, ВКонтакте, WhatsApp или SMS-провайдера в настройках каналов.",
		});
	}

	if (target.kind === "unconfigured") {
		return buildTesterResult({
			ok: false,
			status: "not_configured",
			startedAtMs,
			code: target.code,
			summaryRu: target.summaryRu,
			remediationHintRu: target.remediationHintRu,
		});
	}

	if (target.kind === "error") {
		return buildTesterResult({
			ok: false,
			status: "error",
			startedAtMs,
			code: target.code,
			summaryRu: target.summaryRu,
			remediationHintRu: target.remediationHintRu,
		});
	}

	if (target.kind === "telegram") {
		const url = new URL(`https://api.telegram.org/bot${encodeURIComponent(target.token)}/getMe`);
		const probe = await probeHttpEndpointWithTimeout({
			circuitKey: `tester:${ctx.organizationId}:telegram`,
			url,
			fetchFn: ctx.fetchFn,
		});
		if (!probe.ok) {
			return buildTesterResult({
				ok: false,
				status: probe.status,
				startedAtMs,
				code: probe.code,
				endpointRedacted: "https://api.telegram.org/bot***/getMe",
				summaryRu: probe.reason,
				remediationHintRu: "Проверьте исходящий доступ к api.telegram.org.",
			});
		}
		const json = parseProbeJsonBody(probe.bodyText, "telegram_bot");
		const description = typeof json?.description === "string" ? json.description : undefined;
		const resultObj = isPlainRecord(json?.result) ? json.result : null;
		const username = typeof resultObj?.username === "string" ? resultObj.username : undefined;
		const httpOk = probe.statusCode >= 200 && probe.statusCode < 300;
		const ok = httpOk && json?.ok !== false;
		const botLabel = username ? ` (@${username})` : "";
		return buildTesterResult({
			ok,
			status: ok ? "ok" : "error",
			startedAtMs,
			code: ok ? "TELEGRAM_BOT_OK" : "TELEGRAM_BOT_UNAUTHORIZED",
			httpStatus: probe.statusCode,
			endpointRedacted: "https://api.telegram.org/bot***/getMe",
			summaryRu: ok
				? `Telegram-бот клиники${botLabel} отвечает и авторизован.`
				: description
					? `Telegram не принял ключ доступа: ${description}`
					: `Telegram не принял ключ доступа (код ответа ${probe.statusCode}).`,
			remediationHintRu: ok ? undefined : "Проверьте ключ бота в настройках канала и сохраните его заново.",
		});
	}

	if (target.kind === "vk_group") {
		const params = new URLSearchParams({
			group_id: target.groupId.replace(/^club|^public/, ""),
			access_token: target.token,
			v: "5.199",
		});
		const probe = await probeHttpEndpointWithTimeout({
			circuitKey: `tester:${ctx.organizationId}:vk_group`,
			url: new URL(`https://api.vk.com/method/groups.getById?${params.toString()}`),
			fetchFn: ctx.fetchFn,
		});
		if (!probe.ok) {
			return buildTesterResult({
				ok: false,
				status: probe.status,
				startedAtMs,
				code: probe.code,
				endpointRedacted: probe.endpointRedacted,
				summaryRu: probe.reason,
			});
		}
		const json = parseProbeJsonBody(probe.bodyText, "vk_group");
		const vkError = isPlainRecord(json?.error) ? json.error : null;
		const vkErrorMsg = typeof vkError?.error_msg === "string" ? vkError.error_msg : undefined;
		const ok = probe.statusCode >= 200 && probe.statusCode < 300 && !vkError && Boolean(json?.response);
		return buildTesterResult({
			ok,
			status: ok ? "ok" : "error",
			startedAtMs,
			code: ok ? "VK_GROUP_OK" : "VK_GROUP_ERROR",
			httpStatus: probe.statusCode,
			endpointRedacted: probe.endpointRedacted,
			summaryRu: ok
				? "Связь с сообществом ВКонтакте подтверждена."
				: `Проверка ВКонтакте не пройдена: ${vkErrorMsg || `HTTP ${probe.statusCode}`}`,
		});
	}

	if (target.kind === "vk_account") {
		const params = new URLSearchParams({
			access_token: target.token,
			v: "5.199",
		});
		if (target.vkUserId) {
			params.set("user_ids", target.vkUserId.replace(/^id/, ""));
		}
		const probe = await probeHttpEndpointWithTimeout({
			circuitKey: `tester:${ctx.organizationId}:vk_account`,
			url: new URL(`https://api.vk.com/method/users.get?${params.toString()}`),
			fetchFn: ctx.fetchFn,
		});
		if (!probe.ok) {
			return buildTesterResult({
				ok: false,
				status: probe.status,
				startedAtMs,
				code: probe.code,
				endpointRedacted: probe.endpointRedacted,
				summaryRu: probe.reason,
			});
		}
		const json = parseProbeJsonBody(probe.bodyText, "vk_account");
		const vkError = isPlainRecord(json?.error) ? json.error : null;
		const vkErrorMsg = typeof vkError?.error_msg === "string" ? vkError.error_msg : undefined;
		const ok =
			probe.statusCode >= 200 &&
			probe.statusCode < 300 &&
			!vkError &&
			Array.isArray(json?.response) &&
			json.response.length > 0;
		return buildTesterResult({
			ok,
			status: ok ? "ok" : "error",
			startedAtMs,
			code: ok ? "VK_ACCOUNT_OK" : "VK_ACCOUNT_ERROR",
			httpStatus: probe.statusCode,
			endpointRedacted: probe.endpointRedacted,
			summaryRu: ok
				? "Связь с личным аккаунтом ВКонтакте подтверждена."
				: `Проверка личного аккаунта ВКонтакте не пройдена: ${vkErrorMsg || `HTTP ${probe.statusCode}`}`,
		});
	}

	if (target.kind === "wa_green_api") {
		const url = new URL(
			`https://api.green-api.com/waInstance${encodeURIComponent(target.instanceId)}/getStateInstance/${encodeURIComponent(target.token)}`,
		);
		const probe = await probeHttpEndpointWithTimeout({
			circuitKey: `tester:${ctx.organizationId}:wa_green_api`,
			url,
			fetchFn: ctx.fetchFn,
		});
		const redacted = "https://api.green-api.com/waInstance***/getStateInstance/***";
		if (!probe.ok) {
			return buildTesterResult({
				ok: false,
				status: probe.status,
				startedAtMs,
				code: probe.code,
				endpointRedacted: redacted,
				summaryRu: probe.reason,
			});
		}
		const json = parseProbeJsonBody(probe.bodyText, "wa_green_api");
		const stateInstance = typeof json?.stateInstance === "string" ? json.stateInstance : undefined;
		const errMsg = typeof json?.message === "string" ? json.message : undefined;
		if (probe.statusCode < 200 || probe.statusCode >= 300) {
			return buildTesterResult({
				ok: false,
				status: "error",
				startedAtMs,
				code: "WHATSAPP_GREEN_API_HTTP_ERROR",
				httpStatus: probe.statusCode,
				endpointRedacted: redacted,
				summaryRu: errMsg || `Green-API вернул HTTP ${probe.statusCode}`,
			});
		}
		if (stateInstance && stateInstance !== "authorized") {
			return buildTesterResult({
				ok: false,
				status: "error",
				startedAtMs,
				code: "WHATSAPP_GREEN_API_UNAUTHORIZED",
				httpStatus: probe.statusCode,
				endpointRedacted: redacted,
				summaryRu: `Инстанс WhatsApp не авторизован (состояние: ${stateInstance}).`,
			});
		}
		return buildTesterResult({
			ok: true,
			status: "ok",
			startedAtMs,
			code: "WHATSAPP_GREEN_API_OK",
			httpStatus: probe.statusCode,
			endpointRedacted: redacted,
			summaryRu: "Связь с WhatsApp (Green-API) подтверждена.",
		});
	}

	if (target.kind === "wa_waba") {
		const url = new URL(
			`https://graph.facebook.com/${WHATSAPP_GRAPH_API_VERSION}/${encodeURIComponent(target.phoneNumberId)}?fields=id,display_phone_number`,
		);
		const probe = await probeHttpEndpointWithTimeout({
			circuitKey: `tester:${ctx.organizationId}:wa_waba`,
			url,
			headers: { Authorization: `Bearer ${target.token}` },
			fetchFn: ctx.fetchFn,
		});
		if (!probe.ok) {
			return buildTesterResult({
				ok: false,
				status: probe.status,
				startedAtMs,
				code: probe.code,
				endpointRedacted: probe.endpointRedacted,
				summaryRu: probe.reason,
			});
		}
		const json = parseProbeJsonBody(probe.bodyText, "wa_waba");
		const wabaError = isPlainRecord(json?.error) ? json.error : null;
		const wabaErrorMsg = typeof wabaError?.message === "string" ? wabaError.message : undefined;
		const wabaId = typeof json?.id === "string" ? json.id : undefined;
		const ok = probe.statusCode >= 200 && probe.statusCode < 300 && !wabaError && Boolean(wabaId);
		return buildTesterResult({
			ok,
			status: ok ? "ok" : "error",
			startedAtMs,
			code: ok ? "WHATSAPP_WABA_OK" : "WHATSAPP_WABA_ERROR",
			httpStatus: probe.statusCode,
			endpointRedacted: probe.endpointRedacted,
			summaryRu: ok
				? "Связь с WhatsApp Cloud API подтверждена."
				: `WhatsApp Cloud API вернул ошибку: ${wabaErrorMsg || `HTTP ${probe.statusCode}`}`,
		});
	}

	if (target.kind === "max") {
		const url = new URL(resolveMaxProbeEndpoint(target.legacyEndpoint === true));
		const probe = await probeHttpEndpointWithTimeout({
			circuitKey: `tester:${ctx.organizationId}:max`,
			url,
			headers: { Authorization: target.token },
			fetchFn: ctx.fetchFn,
		});
		if (!probe.ok) {
			return buildTesterResult({
				ok: false,
				status: probe.status,
				startedAtMs,
				code: probe.code,
				endpointRedacted: probe.endpointRedacted,
				summaryRu: probe.reason,
			});
		}
		const json = parseProbeJsonBody(probe.bodyText, "max_bot");
		const maxMsg = typeof json?.message === "string" ? json.message : undefined;
		const ok = probe.statusCode >= 200 && probe.statusCode < 300;
		return buildTesterResult({
			ok,
			status: ok ? "ok" : "error",
			startedAtMs,
			code: ok ? "MAX_BOT_OK" : "MAX_BOT_HTTP_ERROR",
			httpStatus: probe.statusCode,
			endpointRedacted: probe.endpointRedacted,
			summaryRu: ok
				? "Подключение к мессенджеру MAX подтверждено."
				: maxMsg
					? `MAX API отклонил запрос: ${maxMsg}`
					: `Шлюз MAX вернул ошибку (HTTP ${probe.statusCode}).`,
		});
	}

	if (target.kind === "sms") {
		const smsUrl =
			target.smsProvider === "smsc"
				? new URL(`https://smsc.ru/sys/balance.php?apikey=${encodeURIComponent(target.token)}&fmt=3`)
				: new URL(`https://sms.ru/my/balance?api_id=${encodeURIComponent(target.token)}&json=1`);
		const probe = await probeHttpEndpointWithTimeout({
			circuitKey: `tester:${ctx.organizationId}:sms`,
			url: smsUrl,
			fetchFn: ctx.fetchFn,
		});
		if (!probe.ok) {
			return buildTesterResult({
				ok: false,
				status: probe.status,
				startedAtMs,
				code: probe.code,
				endpointRedacted: probe.endpointRedacted,
				summaryRu: probe.reason,
			});
		}
		const ok = probe.statusCode >= 200 && probe.statusCode < 300;
		return buildTesterResult({
			ok,
			status: ok ? "ok" : "error",
			startedAtMs,
			code: ok ? "SMS_GATEWAY_OK" : "SMS_GATEWAY_HTTP_ERROR",
			httpStatus: probe.statusCode,
			endpointRedacted: probe.endpointRedacted,
			summaryRu: ok
				? "SMS-шлюз доступен и отвечает на проверку баланса."
				: `SMS-шлюз ответил кодом ${probe.statusCode}.`,
		});
	}

	const customEndpoint = ctx.overrides.endpointUrl;
	if (!customEndpoint) {
		return buildTesterResult({
			ok: false,
			status: "not_configured",
			startedAtMs,
			code: "MESSENGER_ENDPOINT_MISSING",
			summaryRu: `Канал ${formatBotChannelLabel(target.channel)} требует адрес шлюза для активной проверки.`,
			remediationHintRu: "Укажите публичный шлюз мессенджера или проверьте Telegram/MAX.",
		});
	}
	const urlCheck = isBlockedMetadataOrLoopbackUrl(customEndpoint);
	if (!urlCheck.valid || !urlCheck.url) {
		return buildTesterResult({
			ok: false,
			status: "error",
			startedAtMs,
			code: "MESSENGER_URL_INVALID",
			summaryRu: urlCheck.reasonRu ?? "Некорректный адрес мессенджера.",
		});
	}
	const probe = await probeHttpEndpointWithTimeout({
		circuitKey: `tester:${ctx.organizationId}:${target.channel}`,
		url: urlCheck.url,
		headers: { Authorization: `Bearer ${target.token}` },
		fetchFn: ctx.fetchFn,
	});
	if (!probe.ok) {
		return buildTesterResult({
			ok: false,
			status: probe.status,
			startedAtMs,
			code: probe.code,
			endpointRedacted: probe.endpointRedacted,
			summaryRu: probe.reason,
		});
	}
	const ok = probe.statusCode >= 200 && probe.statusCode < 300;
	return buildTesterResult({
		ok,
		status: ok ? "ok" : "error",
		startedAtMs,
		code: ok ? "MESSENGER_CHANNEL_OK" : "MESSENGER_CHANNEL_HTTP_ERROR",
		httpStatus: probe.statusCode,
		endpointRedacted: probe.endpointRedacted,
		summaryRu: ok
			? `Канал ${formatBotChannelLabel(target.channel)} отвечает штатно.`
			: `Канал ${formatBotChannelLabel(target.channel)} ответил кодом ${probe.statusCode}.`,
	});
}

async function runRfVpbxHealthTester(
	ctx: TesterExecutionContext,
	provider: RfVpbxProviderCode,
	startedAtMs: number,
): Promise<ConnectionTestResult> {
	const existingConfig =
		ctx.vpbxContext?.providerCode === provider
			? ctx.vpbxContext.providerConfig
			: undefined;
	const overrideKey = ctx.overrides.apiKey?.trim() || "";
	const overrideUrl = ctx.overrides.endpointUrl?.trim() || "";
	const transport: VpbxHttpTransportOptions = {
		fetchFn: ctx.fetchFn,
		timeoutMs: TESTER_TIMEOUT_MS,
		...(ctx.vpbxTransport ?? {}),
	};

	let config: RfVpbxSpecificConfig | null = null;
	let missingMessageRu = "";
	const secretsToRedact: string[] = [overrideKey];

	if (provider === "megafon") {
		const base = existingConfig?.providerCode === "megafon" ? existingConfig : undefined;
		const crmToken =
			overrideKey ||
			base?.crmToken ||
			ctx.secrets.get("telephony.megafon.crm_token") ||
			ctx.secrets.get("integrations.telephony.api_key") ||
			"";
		const apiUrl =
			overrideUrl ||
			base?.apiUrl ||
			readStringSetting(ctx.settings, "integrations.telephony.megafon.api_url");
		if (crmToken) secretsToRedact.push(crmToken);
		if (!crmToken) {
			missingMessageRu = "Токен МегаФон ВАТС не задан в настройках клиники.";
		} else if (!apiUrl) {
			missingMessageRu = "Укажите персональный адрес МегаФон ВАТС (megapbx.ru) в настройках телефонии.";
		} else {
			config = {
				providerCode: "megafon",
				crmToken,
				apiUrl,
				...(base?.defaultExtension ? { defaultExtension: base.defaultExtension } : {}),
				transport,
			};
		}
	} else if (provider === "beeline") {
		const base = existingConfig?.providerCode === "beeline" ? existingConfig : undefined;
		const apiToken =
			overrideKey ||
			base?.apiToken ||
			ctx.secrets.get("telephony.beeline.api_token") ||
			ctx.secrets.get("integrations.telephony.api_key") ||
			"";
		const baseUrl =
			overrideUrl ||
			base?.baseUrl ||
			readStringSetting(ctx.settings, "integrations.telephony.beeline.base_url") ||
			undefined;
		if (apiToken) secretsToRedact.push(apiToken);
		if (!apiToken) {
			missingMessageRu = "Ключ доступа Билайн ОАТС не задан в настройках клиники.";
		} else {
			config = {
				providerCode: "beeline",
				apiToken,
				...(baseUrl ? { baseUrl } : {}),
				...(base?.defaultAbonentId ? { defaultAbonentId: base.defaultAbonentId } : {}),
				transport,
			};
		}
	} else if (provider === "mts_exolve") {
		const base = existingConfig?.providerCode === "mts_exolve" ? existingConfig : undefined;
		const apiKey =
			overrideKey ||
			base?.apiKey ||
			ctx.secrets.get("telephony.mts_exolve.api_key") ||
			ctx.secrets.get("integrations.telephony.api_key") ||
			"";
		const baseUrl =
			overrideUrl ||
			base?.baseUrl ||
			readStringSetting(ctx.settings, "integrations.telephony.mts_exolve.base_url") ||
			undefined;
		if (apiKey) secretsToRedact.push(apiKey);
		if (base?.webhookSecret) secretsToRedact.push(base.webhookSecret);
		if (!apiKey) {
			missingMessageRu = "Ключ доступа МТС Exolve не задан в настройках клиники.";
		} else {
			config = {
				providerCode: "mts_exolve",
				apiKey,
				...(base?.webhookSecret ? { webhookSecret: base.webhookSecret } : {}),
				...(baseUrl ? { baseUrl } : {}),
				...(base?.defaultSourceNumber ? { defaultSourceNumber: base.defaultSourceNumber } : {}),
				transport,
			};
		}
	} else if (provider === "sipuni") {
		const base = existingConfig?.providerCode === "sipuni" ? existingConfig : undefined;
		const userId =
			base?.userId ||
			readStringSetting(ctx.settings, "integrations.telephony.sipuni.user_id") ||
			ctx.secrets.get("telephony.sipuni.user") ||
			"";
		const secretKey =
			overrideKey ||
			base?.secretKey ||
			ctx.secrets.get("telephony.sipuni.secret") ||
			ctx.secrets.get("integrations.telephony.api_key") ||
			"";
		const baseUrl =
			overrideUrl ||
			base?.baseUrl ||
			readStringSetting(ctx.settings, "integrations.telephony.sipuni.base_url") ||
			undefined;
		if (secretKey) secretsToRedact.push(secretKey);
		if (!secretKey || !userId) {
			missingMessageRu = "Для проверки Sipuni нужны идентификатор пользователя и секретный ключ.";
		} else {
			config = {
				providerCode: "sipuni",
				userId,
				secretKey,
				...(baseUrl ? { baseUrl } : {}),
				...(base?.defaultSipNumber ? { defaultSipNumber: base.defaultSipNumber } : {}),
				transport,
			};
		}
	} else {
		const base = existingConfig?.providerCode === "rostelecom" ? existingConfig : undefined;
		const clientId =
			base?.clientId ||
			readStringSetting(ctx.settings, "integrations.telephony.rostelecom.client_id") ||
			ctx.secrets.get("telephony.rostelecom.client_id") ||
			"";
		const clientSignKey =
			overrideKey ||
			base?.clientSignKey ||
			ctx.secrets.get("telephony.rostelecom.client_sign_key") ||
			ctx.secrets.get("integrations.telephony.api_key") ||
			"";
		const domain =
			base?.domain ||
			readStringSetting(ctx.settings, "integrations.telephony.rostelecom.domain") ||
			undefined;
		const defaultPin =
			base?.defaultPin ||
			readStringSetting(ctx.settings, "integrations.telephony.rostelecom.default_pin") ||
			undefined;
		const baseUrl =
			overrideUrl ||
			base?.baseUrl ||
			readStringSetting(ctx.settings, "integrations.telephony.rostelecom.base_url") ||
			undefined;
		if (clientSignKey) secretsToRedact.push(clientSignKey);
		if (!clientId || !clientSignKey) {
			missingMessageRu = "Для проверки Ростелеком ВАТС нужны идентификатор клиента и ключ подписи.";
		} else if (!domain && !(defaultPin && defaultPin.includes("@"))) {
			missingMessageRu = "Укажите домен Ростелеком ВАТС в настройках телефонии для проверки связи.";
		} else {
			config = {
				providerCode: "rostelecom",
				clientId,
				clientSignKey,
				...(domain ? { domain } : {}),
				...(defaultPin ? { defaultPin } : {}),
				...(baseUrl ? { baseUrl } : {}),
				transport,
			};
		}
	}

	if (!config) {
		return buildTesterResult({
			ok: false,
			status: "not_configured",
			startedAtMs,
			code: "TELEPHONY_NOT_CONFIGURED",
			summaryRu: missingMessageRu,
			remediationHintRu: "Заполните параметры облачной АТС в разделе «Связь и интеграции».",
		});
	}

	const probe = await createRfVpbxAdapter(config, transport).healthProbe();
	const safeSummary = redactSecretsInText(probe.humanMessageRu, secretsToRedact);
	const rawCode = probe.errorCode ? redactSecretsInText(probe.errorCode, secretsToRedact) : "";

	if (probe.ok) {
		return buildTesterResult({
			ok: true,
			status: "ok",
			startedAtMs,
			code: "TELEPHONY_OK",
			summaryRu: safeSummary,
		});
	}

	const httpMatch = /^HTTP_(\d{3})$/.exec(rawCode);
	const httpStatus = httpMatch?.[1] ? Number.parseInt(httpMatch[1], 10) : undefined;
	const isAuthDenied = httpStatus === 401 || httpStatus === 403;
	const isTimeout = /timeout|abort|timed out/i.test(safeSummary);
	const isOffline =
		isTimeout ||
		/ECONNREFUSED|ENOTFOUND|EAI_AGAIN|fetch failed|circuit/i.test(safeSummary);
	const isNotConfigured =
		rawCode === "VPBX_DOMAIN_REQUIRED" || rawCode === "VPBX_CONFIG_ERROR";

	return buildTesterResult({
		ok: false,
		status: isNotConfigured ? "not_configured" : isOffline ? "offline" : "error",
		startedAtMs,
		code: isNotConfigured
			? rawCode
			: isAuthDenied
				? "TELEPHONY_UNAUTHORIZED"
				: isTimeout
					? "TIMEOUT_5S"
					: isOffline
						? "NETWORK_UNREACHABLE"
						: rawCode || "TELEPHONY_HTTP_ERROR",
		...(httpStatus !== undefined ? { httpStatus } : {}),
		summaryRu: isTimeout
			? "Сервер облачной АТС не ответил в течение 5 секунд."
			: isAuthDenied
				? "Сервер АТС отклонил ключ авторизации."
				: safeSummary,
		remediationHintRu: isAuthDenied
			? "Проверьте ключ АТС и права доступа в личном кабинете."
			: isOffline
				? "Проверьте подключение к интернету и доступность АТС."
				: "Проверьте настройки выбранного оператора ВАТС.",
	});
}

export async function runTelephonyTester(
	ctx: TesterExecutionContext,
): Promise<ConnectionTestResult> {
	const startedAtMs = Date.now();
	const provider = (
		ctx.overrides.provider ??
		readStringSetting(ctx.settings, "integrations.telephony.provider", "none")
	)
		.trim()
		.toLowerCase();
	const apiKey =
		ctx.overrides.apiKey ??
		ctx.secrets.get("integrations.telephony.api_key") ??
		"";

	const parsedVpbx = rfVpbxProviderSchema.safeParse(provider);
	if (parsedVpbx.success) {
		return runRfVpbxHealthTester(ctx, parsedVpbx.data, startedAtMs);
	}

	if (provider === "none" || (!apiKey && !ctx.overrides.endpointUrl)) {
		return buildTesterResult({
			ok: false,
			status: "not_configured",
			startedAtMs,
			code: "TELEPHONY_NOT_CONFIGURED",
			summaryRu: "Облачная или офисная АТС не подключена.",
			remediationHintRu:
				"Выберите провайдера телефонии (UIS, Mango, Zadarma или Asterisk) и укажите ключ АТС.",
		});
	}

	const defaultEndpoint =
		provider === "uis"
			? "https://dataapi.uiscom.ru/v2.0"
			: provider === "mango"
				? "https://app.mango-office.ru/vpbx/stats/request"
				: provider === "zadarma"
					? "https://api.zadarma.com/v1/info/balance/"
					: "";
	const targetUrl = ctx.overrides.endpointUrl || defaultEndpoint;
	if (!targetUrl) {
		return buildTesterResult({
			ok: false,
			status: "not_configured",
			startedAtMs,
			code: "TELEPHONY_ENDPOINT_MISSING",
			summaryRu: "Для локальной АТС не указан сетевой адрес сервера.",
			remediationHintRu: "Укажите адрес сервера телефонии в локальной сети.",
		});
	}

	const urlCheck = isBlockedMetadataOrLoopbackUrl(targetUrl);
	if (!urlCheck.valid || !urlCheck.url) {
		return buildTesterResult({
			ok: false,
			status: "error",
			startedAtMs,
			code: "TELEPHONY_URL_INVALID",
			summaryRu: urlCheck.reasonRu ?? "Некорректный адрес сервера телефонии.",
		});
	}

	const probe = await probeHttpEndpointWithTimeout({
		circuitKey: `tester:${ctx.organizationId}:telephony_${provider}`,
		url: urlCheck.url,
		method: provider === "uis" || provider === "mango" ? "POST" : "GET",
		headers: {
			"Content-Type": "application/json",
			...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
		},
		...(provider === "uis"
			? {
					body: JSON.stringify({
						jsonrpc: "2.0",
						id: "probe",
						method: "get.account",
						params: { access_token: apiKey },
					}),
				}
			: {}),
		fetchFn: ctx.fetchFn,
	});
	if (!probe.ok) {
		return buildTesterResult({
			ok: false,
			status: probe.status,
			startedAtMs,
			code: probe.code,
			endpointRedacted: probe.endpointRedacted,
			summaryRu: probe.reason,
			remediationHintRu: "Проверьте подключение к интернету и доступность АТС.",
		});
	}

	const authDenied = probe.statusCode === 401 || probe.statusCode === 403;
	const ok = probe.statusCode >= 200 && probe.statusCode < 400;
	return buildTesterResult({
		ok,
		status: ok ? "ok" : "error",
		startedAtMs,
		code: ok
			? "TELEPHONY_OK"
			: authDenied
				? "TELEPHONY_UNAUTHORIZED"
				: "TELEPHONY_HTTP_ERROR",
		httpStatus: probe.statusCode,
		endpointRedacted: probe.endpointRedacted,
		summaryRu: ok
			? `Соединение с АТС (${provider.toUpperCase()}) подтверждено.`
			: authDenied
				? "Сервер АТС отклонил ключ авторизации."
				: `Сервер АТС ответил кодом ${probe.statusCode}.`,
		remediationHintRu: ok ? undefined : "Проверьте ключ АТС и права доступа в личном кабинете.",
	});
}

export async function runAcquiringTester(
	ctx: TesterExecutionContext,
): Promise<ConnectionTestResult> {
	const startedAtMs = Date.now();
	const sberSecret =
		ctx.secrets.get("acquiring.sberbank.webhook_secret") ||
		ctx.secrets.get("finance.acquiring.sber_webhook_secret") ||
		"";
	const sbpSecret =
		ctx.secrets.get("acquiring.sbp.webhook_secret") ||
		ctx.secrets.get("finance.acquiring.sbp_webhook_secret") ||
		"";
	const posSecret =
		ctx.secrets.get("acquiring.sber_pos.webhook_secret") ||
		ctx.secrets.get("finance.acquiring.sber_pos_webhook_secret") ||
		"";
	const hasAnySecret = Boolean(ctx.overrides.apiKey || sberSecret || sbpSecret || posSecret);

	const rawEndpoint =
		ctx.overrides.endpointUrl ??
		(ctx.rawTarget === "acquiring_sbp"
			? process.env.SBP_API_URL?.trim() || ""
			: process.env.SBER_ACQUIRING_API_URL?.trim() || "");

	if (!hasAnySecret && !rawEndpoint) {
		return buildTesterResult({
			ok: false,
			status: "not_configured",
			startedAtMs,
			code: "ACQUIRING_NOT_CONFIGURED",
			summaryRu: "Секреты эквайринга, терминала и СБП не настроены.",
			remediationHintRu:
				"Укажите секретный ключ вебхука Сбербанка, СБП или локального банковского терминала.",
		});
	}

	if (!rawEndpoint) {
		return buildTesterResult({
			ok: false,
			status: "error",
			startedAtMs,
			code: "ACQUIRING_GATEWAY_URL_MISSING",
			summaryRu:
				"Секрет эквайринга сохранён, но адрес шлюза банка для живой проверки не задан.",
			remediationHintRu:
				"Укажите адрес платёжного шлюза банка для проверки доступности.",
		});
	}

	const urlCheck = isBlockedMetadataOrLoopbackUrl(rawEndpoint);
	if (!urlCheck.valid || !urlCheck.url) {
		return buildTesterResult({
			ok: false,
			status: "error",
			startedAtMs,
			code: "ACQUIRING_URL_INVALID",
			summaryRu: urlCheck.reasonRu ?? "Некорректный URL шлюза эквайринга.",
		});
	}

	const probe = await probeHttpEndpointWithTimeout({
		circuitKey: `tester:${ctx.organizationId}:acquiring`,
		url: urlCheck.url,
		fetchFn: ctx.fetchFn,
	});
	if (!probe.ok) {
		return buildTesterResult({
			ok: false,
			status: probe.status,
			startedAtMs,
			code: probe.code,
			endpointRedacted: probe.endpointRedacted,
			summaryRu: probe.reason,
			remediationHintRu: "Проверьте соединение с банковским шлюзом или терминалом.",
		});
	}

	const ok = probe.statusCode >= 200 && probe.statusCode < 400;
	return buildTesterResult({
		ok,
		status: ok ? "ok" : "error",
		startedAtMs,
		code: ok ? "ACQUIRING_GATEWAY_OK" : "ACQUIRING_HTTP_ERROR",
		httpStatus: probe.statusCode,
		endpointRedacted: probe.endpointRedacted,
		summaryRu: ok
			? "Банковский шлюз эквайринга и СБП доступен."
			: `Банковский шлюз ответил кодом ${probe.statusCode}.`,
	});
}

function redactSecretsInText(text: string, secrets: readonly string[]): string {
	let result = text;
	for (const raw of secrets) {
		const trimmed = raw.trim();
		if (trimmed.length >= 4) {
			result = result.split(trimmed).join("[redacted]");
			const encoded = encodeURIComponent(trimmed);
			if (encoded !== trimmed) {
				result = result.split(encoded).join("[redacted]");
			}
		}
	}
	return result.replace(/([?&](?:key|token|api[_-]?key)=)[^&\s]+/gi, "$1[redacted]");
}

async function probeSealedGatewayHealth(params: {
	readonly ctx: TesterExecutionContext;
	readonly startedAtMs: number;
	readonly privacyMode: "anonymized_cloud" | "rf_only";
	readonly secretsToRedact: readonly string[];
}): Promise<ConnectionTestResult> {
	const { ctx, startedAtMs, privacyMode, secretsToRedact } = params;
	const isRfOnly = privacyMode === "rf_only";
	let gatewayBaseUrl: string;
	try {
		gatewayBaseUrl = resolveSealedGatewayBaseUrl({
			privacyMode,
			overrideUrl: ctx.overrides.endpointUrl,
		});
	} catch (err: unknown) {
		if (err instanceof AiPrivacyBlockedError) {
			return buildTesterResult({
				ok: false,
				status: "error",
				startedAtMs,
				code: err.code,
				summaryRu: redactSecretsInText(err.message, secretsToRedact),
				remediationHintRu: isRfOnly
					? "В режиме хранения данных в РФ используйте защищённый шлюз РФ или локальный голосовой сервис."
					: "Проверьте политику приватности и адрес защищённого шлюза.",
			});
		}
		return buildTesterResult({
			ok: false,
			status: "not_configured",
			startedAtMs,
			code: isRfOnly ? "AI_GATEWAY_RF_NOT_CONFIGURED" : "AI_GATEWAY_NOT_CONFIGURED",
			summaryRu: isRfOnly
				? "Адрес защищённого шлюза РФ для ИИ и речи не настроен."
				: "Адрес защищённого шлюза ИИ не настроен.",
			remediationHintRu: isRfOnly
				? "Настройте DENTE_RF_AI_GATEWAY_URL или добавьте ключ SpeechKit."
				: "Настройте DENTE_AI_GATEWAY_URL в серверном окружении.",
		});
	}

	const urlCheck = isBlockedMetadataOrLoopbackUrl(gatewayBaseUrl);
	if (!urlCheck.valid || !urlCheck.url) {
		return buildTesterResult({
			ok: false,
			status: "error",
			startedAtMs,
			code: "AI_GATEWAY_URL_INVALID",
			summaryRu: redactSecretsInText(
				urlCheck.reasonRu ?? "Некорректный адрес защищённого шлюза ИИ.",
				secretsToRedact,
			),
		});
	}

	let origin: string;
	let prefix: string;
	try {
		const parsed = parseGatewayBaseUrl(urlCheck.url.toString());
		origin = parsed.origin;
		prefix = parsed.prefix;
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err), organizationId: ctx.organizationId },
			"[networkIntegrationTesters] Failed to parse Sealed AI Gateway URL",
		);
		return buildTesterResult({
			ok: false,
			status: "error",
			startedAtMs,
			code: "AI_GATEWAY_URL_INVALID",
			summaryRu: "Некорректный адрес защищённого шлюза ИИ.",
		});
	}

	const readyUrl = new URL(`${origin}${prefix}/ready`);
	const routeMode = isRfOnly ? "rf_gateway" : "sealed_gateway";
	const headers = buildSealedSpeechAuthHeaders({
		url: readyUrl.toString(),
		mode: routeMode,
		usesSealedGateway: true,
		allowsQueryApiKey: false,
		providerHost: readyUrl.hostname.toLowerCase(),
	});
	const circuitKey = `tester:${ctx.organizationId}:${isRfOnly ? "ai_gateway_rf" : "ai_gateway"}`;

	let probe = await probeHttpEndpointWithTimeout({
		circuitKey,
		url: readyUrl,
		headers,
		fetchFn: ctx.fetchFn,
	});
	if (probe.ok && probe.statusCode === 404) {
		const manifestUrl = new URL(`${origin}${prefix}/v1/manifest`);
		probe = await probeHttpEndpointWithTimeout({
			circuitKey,
			url: manifestUrl,
			headers,
			fetchFn: ctx.fetchFn,
		});
	}

	if (!probe.ok) {
		return buildTesterResult({
			ok: false,
			status: probe.status,
			startedAtMs,
			code: probe.code,
			endpointRedacted: probe.endpointRedacted,
			summaryRu: redactSecretsInText(probe.reason, secretsToRedact),
			remediationHintRu: isRfOnly
				? "Проверьте доступность защищённого шлюза РФ и подключение клиники."
				: "Проверьте интернет-соединение и доступность защищённого шлюза DENTE.",
		});
	}

	const authError = probe.statusCode === 401 || probe.statusCode === 403;
	const rateLimited = probe.statusCode === 429;
	const ok = probe.statusCode >= 200 && probe.statusCode < 300;
	return buildTesterResult({
		ok,
		status: ok ? "ok" : "error",
		startedAtMs,
		code: ok
			? isRfOnly
				? "AI_GATEWAY_RF_OK"
				: "AI_GATEWAY_OK"
			: authError
				? "AI_GATEWAY_UNAUTHORIZED"
				: rateLimited
					? "AI_GATEWAY_RATE_LIMITED"
					: "AI_GATEWAY_HTTP_ERROR",
		httpStatus: probe.statusCode,
		endpointRedacted: probe.endpointRedacted,
		summaryRu: ok
			? isRfOnly
				? "Защищённый шлюз РФ доступен и готов к работе."
				: "Защищённый шлюз ИИ и голосовой диктовки доступен."
			: rateLimited
				? "Превышен лимит запросов к шлюзу ИИ — повторите попытку позже."
				: authError
					? "Шлюз ИИ отклонил учётные данные клиники."
					: `Шлюз ИИ ответил кодом ${probe.statusCode}.`,
		remediationHintRu: ok
			? undefined
			: rateLimited
				? "Подождите минуту и повторите проверку."
				: "Проверьте настройки защищённого шлюза DENTE.",
	});
}

const NATIVE_AI_VOICE_PROBE_PROVIDERS = new Set<string>([
	"whisper_local",
	"yandex_speechkit",
	"gemini_live",
	"gemini",
	"groq",
	"openai",
	"deepseek",
	"openrouter",
]);

function isManifestConfirmedSttProvider(
	sttProvider: string,
	privacyMode: "anonymized_cloud" | "rf_only",
): boolean {
	const routes = getActiveModelManifestV2().llmRoutes;
	if (!routes || routes.length === 0) return false;
	return routes.some(
		(route) =>
			route.role === "stt_live" &&
			route.enabled &&
			route.provider.trim().toLowerCase() === sttProvider &&
			(privacyMode !== "rf_only" || route.rfCompliant),
	);
}

export async function runAiVoiceTester(
	ctx: TesterExecutionContext,
): Promise<ConnectionTestResult> {
	const startedAtMs = Date.now();
	const complianceMode = readStringSetting(
		ctx.settings,
		"ai.privacy.compliance_mode",
		"anonymized_cloud",
	);
	if (complianceMode === "disabled") {
		return buildTesterResult({
			ok: false,
			status: "not_configured",
			startedAtMs,
			code: "AI_DISABLED_BY_POLICY",
			summaryRu: "Использование ИИ-ассистента отключено политикой клиники.",
			remediationHintRu:
				"Включите режим обработки с обезличиванием или локальный контур в разделе ИИ.",
		});
	}

	const sttProvider =
		ctx.overrides.provider?.trim().toLowerCase() ||
		readStringSetting(ctx.settings, "ai.voice.stt_provider", "gemini_live").toLowerCase();
	const explicitByokKey = ctx.overrides.apiKey?.trim() || "";
	const directFallbackAllowed = isDirectProviderFallbackAllowed();
	const speechKitKey = ctx.secrets.get("ai.voice.speechkit_api_key") ?? "";
	const groqVaultKey = ctx.secrets.get("ai.llm.groq_api_key") ?? "";
	const geminiVaultKey = ctx.secrets.get("ai.llm.gemini_api_key") ?? "";
	const gatewayToken =
		process.env.DENTE_AI_GATEWAY_TOKEN?.trim() ||
		process.env.DENTE_SEALED_GATEWAY_TOKEN?.trim() ||
		"";
	const secretsToRedact = [
		explicitByokKey,
		speechKitKey,
		groqVaultKey,
		geminiVaultKey,
		process.env.GEMINI_API_KEY?.trim() || "",
		process.env.GROQ_API_KEY?.trim() || "",
		gatewayToken,
	];

	if (sttProvider === "whisper_local") {
		const whisperUrl =
			ctx.overrides.endpointUrl ||
			process.env.LOCAL_WHISPER_BRIDGE_URL?.trim() ||
			process.env.WHISPER_BRIDGE_URL?.trim() ||
			"";
		if (!whisperUrl) {
			return buildTesterResult({
				ok: false,
				status: "not_configured",
				startedAtMs,
				code: "WHISPER_BRIDGE_NOT_CONFIGURED",
				summaryRu: "Локальный сервер распознавания речи не настроен.",
				remediationHintRu: "Запустите локальный голосовой модуль или выберите облачный режим.",
			});
		}
		const urlCheck = isBlockedMetadataOrLoopbackUrl(whisperUrl);
		if (!urlCheck.valid || !urlCheck.url || !isPrivateBridgeHost(urlCheck.url.hostname)) {
			return buildTesterResult({
				ok: false,
				status: "error",
				startedAtMs,
				code: "WHISPER_URL_BLOCKED",
				summaryRu: "Локальный голосовой сервис разрешён только в приватной сети клиники.",
			});
		}
		const probe = await probeHttpEndpointWithTimeout({
			circuitKey: `tester:${ctx.organizationId}:whisper`,
			url: urlCheck.url,
			fetchFn: ctx.fetchFn,
		});
		if (!probe.ok) {
			return buildTesterResult({
				ok: false,
				status: probe.status,
				startedAtMs,
				code: probe.code,
				endpointRedacted: probe.endpointRedacted,
				summaryRu: redactSecretsInText(probe.reason, secretsToRedact),
			});
		}
		const ok = probe.statusCode >= 200 && probe.statusCode < 300;
		return buildTesterResult({
			ok,
			status: ok ? "ok" : "error",
			startedAtMs,
			code: ok ? "VOICE_LOCAL_OK" : "VOICE_LOCAL_HTTP_ERROR",
			httpStatus: probe.statusCode,
			endpointRedacted: probe.endpointRedacted,
			summaryRu: ok
				? "Локальная служба распознавания речи готова к диктовке."
				: `Локальный голосовой сервер ответил кодом ${probe.statusCode}.`,
		});
	}

	if (complianceMode === "rf_only") {
		const requestedProvider = ctx.overrides.provider?.trim().toLowerCase() || "";
		if (
			requestedProvider &&
			!isRfOrLocalAiTarget(requestedProvider, ctx.overrides.endpointUrl)
		) {
			return buildTesterResult({
				ok: false,
				status: "error",
				startedAtMs,
				code: "AI_PRIVACY_RF_ONLY_BLOCKED",
				summaryRu:
					"В режиме хранения данных в РФ проверка зарубежного провайдера заблокирована.",
				remediationHintRu:
					"Выберите российский сервис распознавания речи, шлюз РФ или локальный модуль.",
			});
		}
		if (ctx.overrides.endpointUrl?.trim() && !isRfOrLocalUrl(ctx.overrides.endpointUrl)) {
			return buildTesterResult({
				ok: false,
				status: "error",
				startedAtMs,
				code: "AI_PRIVACY_RF_ONLY_BLOCKED",
				summaryRu:
					"В режиме хранения данных в РФ разрешён только маршрут /rf-gateway/v1 или локальный адрес клиники.",
			});
		}
	}

	const hasExplicitRfGatewayConfig = Boolean(
		ctx.overrides.endpointUrl?.trim() ||
			process.env.DENTE_RF_AI_GATEWAY_URL?.trim() ||
			process.env.DENTE_RF_GATEWAY_URL?.trim() ||
			resolveSealedGatewayCredentials(),
	);
	const hasExplicitGatewayConfig = Boolean(
		ctx.overrides.endpointUrl?.trim() ||
			process.env.DENTE_AI_GATEWAY_URL?.trim() ||
			gatewayToken ||
			resolveSealedGatewayCredentials(),
	);

	const explicitSettingsSttProvider = readStringSetting(
		ctx.settings,
		"ai.voice.stt_provider",
		"",
	).toLowerCase();
	if (
		complianceMode === "rf_only" &&
		!ctx.overrides.provider?.trim() &&
		explicitSettingsSttProvider &&
		explicitSettingsSttProvider !== "gemini_live" &&
		!isRfOrLocalAiTarget(explicitSettingsSttProvider, ctx.overrides.endpointUrl)
	) {
		return buildTesterResult({
			ok: false,
			status: "error",
			startedAtMs,
			code: "AI_PRIVACY_RF_ONLY_BLOCKED",
			summaryRu:
				"В режиме хранения данных в РФ проверка зарубежного провайдера заблокирована.",
			remediationHintRu:
				"Выберите российский сервис распознавания речи, шлюз РФ или локальный модуль.",
		});
	}

	if (!NATIVE_AI_VOICE_PROBE_PROVIDERS.has(sttProvider)) {
		const effectivePrivacyMode =
			complianceMode === "rf_only" ? "rf_only" : "anonymized_cloud";
		const manifestConfirmed = isManifestConfirmedSttProvider(
			sttProvider,
			effectivePrivacyMode,
		);
		if (
			effectivePrivacyMode === "rf_only" &&
			manifestConfirmed &&
			!explicitByokKey &&
			hasExplicitRfGatewayConfig
		) {
			return probeSealedGatewayHealth({
				ctx,
				startedAtMs,
				privacyMode: "rf_only",
				secretsToRedact,
			});
		}
		if (
			effectivePrivacyMode === "anonymized_cloud" &&
			manifestConfirmed &&
			!explicitByokKey &&
			!directFallbackAllowed &&
			hasExplicitGatewayConfig
		) {
			return probeSealedGatewayHealth({
				ctx,
				startedAtMs,
				privacyMode: "anonymized_cloud",
				secretsToRedact,
			});
		}
		return buildTesterResult({
			ok: false,
			status: "not_configured",
			startedAtMs,
			code: "AI_VOICE_PROBE_UNSUPPORTED",
			summaryRu: "Автопроверка для выбранного сервиса диктовки недоступна.",
			remediationHintRu:
				"Проверьте распознавание речи в открытом приёме или выберите другой сервис диктовки.",
			metadata: { probeSupported: false },
		});
	}

	if (sttProvider === "yandex_speechkit" || complianceMode === "rf_only") {
		const effectiveSpeechKitKey = explicitByokKey || speechKitKey;
		if (complianceMode === "rf_only" && !explicitByokKey && hasExplicitRfGatewayConfig) {
			return probeSealedGatewayHealth({
				ctx,
				startedAtMs,
				privacyMode: "rf_only",
				secretsToRedact,
			});
		}
		if (!effectiveSpeechKitKey) {
			return buildTesterResult({
				ok: false,
				status: "not_configured",
				startedAtMs,
				code: "SPEECHKIT_KEY_MISSING",
				summaryRu: "Ключ российского сервиса распознавания речи не задан.",
				remediationHintRu: "Сохраните ключ SpeechKit в разделе ИИ и голосового ввода.",
			});
		}
		const probe = await probeHttpEndpointWithTimeout({
			circuitKey: `tester:${ctx.organizationId}:speechkit`,
			url: new URL("https://stt.api.cloud.yandex.net/stt/v3/recognizeFileAsync"),
			method: "POST",
			headers: {
				Authorization: `Api-Key ${effectiveSpeechKitKey}`,
				"Content-Type": "application/json",
			},
			body: "{}",
			fetchFn: ctx.fetchFn,
		});
		if (!probe.ok) {
			return buildTesterResult({
				ok: false,
				status: probe.status,
				startedAtMs,
				code: probe.code,
				endpointRedacted: probe.endpointRedacted,
				summaryRu: redactSecretsInText(probe.reason, secretsToRedact),
			});
		}
		const authError = probe.statusCode === 401 || probe.statusCode === 403;
		const rateLimited = probe.statusCode === 429;
		const ok = !authError && !rateLimited && probe.statusCode < 500;
		return buildTesterResult({
			ok,
			status: ok ? "ok" : "error",
			startedAtMs,
			code: ok
				? "SPEECHKIT_OK"
				: rateLimited
					? "SPEECHKIT_RATE_LIMITED"
					: authError
						? "SPEECHKIT_UNAUTHORIZED"
						: "SPEECHKIT_HTTP_ERROR",
			httpStatus: probe.statusCode,
			endpointRedacted: probe.endpointRedacted,
			summaryRu: ok
				? "Сервис распознавания речи авторизован и отвечает."
				: rateLimited
					? "Превышен лимит запросов к сервису распознавания речи — повторите позже."
					: authError
						? "Сервис распознавания речи отклонил ключ доступа."
						: `Сервис распознавания речи ответил кодом ${probe.statusCode}.`,
		});
	}

	// Server-managed path routes strictly through the Sealed VPS Gateway unless direct fallback is explicitly enabled.
	if (!explicitByokKey && !directFallbackAllowed) {
		if (!hasExplicitGatewayConfig) {
			return buildTesterResult({
				ok: false,
				status: "not_configured",
				startedAtMs,
				code: "AI_KEY_NOT_CONFIGURED",
				summaryRu: "Защищённый шлюз ИИ и голосовой диктовки не настроен.",
				remediationHintRu:
					"Укажите адрес шлюза DENTE_AI_GATEWAY_URL или добавьте собственный ключ доступа в разделе ИИ.",
			});
		}
		return probeSealedGatewayHealth({
			ctx,
			startedAtMs,
			privacyMode: "anonymized_cloud",
			secretsToRedact,
		});
	}

	const requestedDirectProvider = sttProvider;
	const directOpenAiCompatProbe = (() => {
		if (!explicitByokKey) return null;
		if (requestedDirectProvider === "deepseek") {
			return {
				url: new URL("https://api.deepseek.com/models"),
				headers: { Authorization: `Bearer ${explicitByokKey}` },
			};
		}
		if (requestedDirectProvider === "openrouter") {
			return {
				url: new URL("https://openrouter.ai/api/v1/models"),
				headers: { Authorization: `Bearer ${explicitByokKey}` },
			};
		}
		if (requestedDirectProvider === "openai") {
			return {
				url: new URL("https://api.openai.com/v1/models"),
				headers: { Authorization: `Bearer ${explicitByokKey}` },
			};
		}
		return null;
	})();
	const geminiKey =
		directOpenAiCompatProbe || requestedDirectProvider === "groq"
			? ""
			: explicitByokKey ||
				geminiVaultKey ||
				(directFallbackAllowed ? process.env.GEMINI_API_KEY?.trim() || "" : "");
	const groqKey =
		directOpenAiCompatProbe
			? ""
			: requestedDirectProvider === "groq"
				? explicitByokKey ||
					groqVaultKey ||
					(directFallbackAllowed ? process.env.GROQ_API_KEY?.trim() || "" : "")
				: groqVaultKey || (directFallbackAllowed ? process.env.GROQ_API_KEY?.trim() || "" : "");

	if (!directOpenAiCompatProbe && !geminiKey && !groqKey) {
		if (hasExplicitGatewayConfig) {
			return probeSealedGatewayHealth({
				ctx,
				startedAtMs,
				privacyMode: "anonymized_cloud",
				secretsToRedact,
			});
		}
		return buildTesterResult({
			ok: false,
			status: "not_configured",
			startedAtMs,
			code: "AI_KEY_NOT_CONFIGURED",
			summaryRu: "Ключ облачного ИИ и голосовой диктовки не настроен.",
			remediationHintRu: "Добавьте ключ доступа в настройках ИИ или серверном окружении.",
		});
	}

	const url = directOpenAiCompatProbe
		? directOpenAiCompatProbe.url
		: geminiKey
			? new URL("https://generativelanguage.googleapis.com/v1beta/models")
			: new URL("https://api.groq.com/openai/v1/models");
	const probe = await probeHttpEndpointWithTimeout({
		circuitKey: `tester:${ctx.organizationId}:ai_voice`,
		url,
		headers: directOpenAiCompatProbe
			? directOpenAiCompatProbe.headers
			: geminiKey
				? { "x-goog-api-key": geminiKey }
				: { Authorization: `Bearer ${groqKey}` },
		fetchFn: ctx.fetchFn,
	});
	if (!probe.ok) {
		return buildTesterResult({
			ok: false,
			status: probe.status,
			startedAtMs,
			code: probe.code,
			endpointRedacted: probe.endpointRedacted,
			summaryRu: redactSecretsInText(probe.reason, secretsToRedact),
			remediationHintRu: "Проверьте интернет-соединение и доступность провайдера ИИ.",
		});
	}

	const authError = probe.statusCode === 401 || probe.statusCode === 403;
	const rateLimited = probe.statusCode === 429;
	const ok = probe.statusCode >= 200 && probe.statusCode < 300;
	return buildTesterResult({
		ok,
		status: ok ? "ok" : "error",
		startedAtMs,
		code: ok
			? "AI_VOICE_OK"
			: rateLimited
				? "AI_VOICE_RATE_LIMITED"
				: authError
					? "AI_VOICE_UNAUTHORIZED"
					: "AI_VOICE_HTTP_ERROR",
		httpStatus: probe.statusCode,
		endpointRedacted: probe.endpointRedacted,
		summaryRu: ok
			? "Ассистент и потоковое распознавание речи готовы к работе."
			: rateLimited
				? "Превышен лимит запросов к провайдеру ИИ — повторите попытку позже."
				: authError
					? `Провайдер ИИ отклонил ключ доступа (HTTP ${probe.statusCode}).`
					: `Провайдер ИИ ответил кодом ${probe.statusCode}.`,
		remediationHintRu: ok
			? undefined
			: rateLimited
				? "Подождите минуту и повторите проверку."
				: "Проверьте актуальность ключа ИИ и квоту аккаунта.",
	});
}

export async function runDadataTester(
	ctx: TesterExecutionContext,
): Promise<ConnectionTestResult> {
	const startedAtMs = Date.now();
	const token =
		ctx.overrides.apiKey ||
		ctx.secrets.get("integrations.dadata.api_key") ||
		ctx.secrets.get("integrations.gov.dadata_api_key") ||
		ctx.secrets.get("dadata_api_key") ||
		process.env.DENTAL_DADATA_API_KEY?.trim() ||
		process.env.DADATA_API_KEY?.trim() ||
		"";

	if (!token) {
		return buildTesterResult({
			ok: false,
			status: "not_configured",
			startedAtMs,
			code: "DADATA_NOT_CONFIGURED",
			summaryRu: "Ключ сервиса автозаполнения реквизитов (DaData) не настроен.",
			remediationHintRu: "Добавьте API-токен DaData для поиска организаций по ИНН и адресов.",
		});
	}

	const probe = await probeHttpEndpointWithTimeout({
		circuitKey: `tester:${ctx.organizationId}:dadata`,
		url: new URL("https://suggestions.dadata.ru/suggestions/api/4_1/rs/findById/party"),
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Accept: "application/json",
			Authorization: `Token ${token}`,
		},
		body: JSON.stringify({ query: "7707083893" }),
		fetchFn: ctx.fetchFn,
	});
	if (!probe.ok) {
		return buildTesterResult({
			ok: false,
			status: probe.status,
			startedAtMs,
			code: probe.code,
			endpointRedacted: probe.endpointRedacted,
			summaryRu: probe.reason,
			remediationHintRu: "Проверьте исходящее подключение к suggestions.dadata.ru.",
		});
	}

	const ok = probe.statusCode >= 200 && probe.statusCode < 300;
	return buildTesterResult({
		ok,
		status: ok ? "ok" : "error",
		startedAtMs,
		code: ok ? "DADATA_OK" : "DADATA_AUTH_FAILED",
		httpStatus: probe.statusCode,
		endpointRedacted: probe.endpointRedacted,
		summaryRu: ok
			? "Сервис поиска по ИНН и адресам (DaData) отвечает штатно."
			: `DaData отклонила ключ или вернула ошибку (HTTP ${probe.statusCode}).`,
		remediationHintRu: ok ? undefined : "Проверьте корректность API-ключа в кабинете DaData.",
	});
}
