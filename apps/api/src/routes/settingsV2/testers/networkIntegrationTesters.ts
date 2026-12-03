import type { ConnectionTestResult } from "@dental/shared";
import { isPrivateBridgeHost } from "../../systemRoutes/systemHealthHandlers.js";
import {
	buildTesterResult,
	isBlockedMetadataOrLoopbackUrl,
	probeHttpEndpointWithTimeout,
	readStringSetting,
	type TesterExecutionContext,
} from "./testerUtils.js";

function resolveMessengerProbeTarget(ctx: TesterExecutionContext): {
	channel: string;
	token: string;
	smsProvider: string;
} | null {
	const raw = ctx.rawTarget.toLowerCase();
	const requestedChannel = ctx.overrides.channel?.toLowerCase();

	const tgToken = ctx.secrets.get("integrations.telegram.bot_token") ?? "";
	const vkToken = ctx.secrets.get("integrations.vk.confirmation_token") ?? "";
	const waToken = ctx.secrets.get("integrations.whatsapp.api_token") ?? "";
	const maxToken = ctx.secrets.get("integrations.max.bot_token") ?? "";
	const smsKey = ctx.secrets.get("integrations.sms.api_key") ?? "";
	const smsProvider = readStringSetting(ctx.settings, "integrations.sms.provider", "none");

	if (raw === "messenger_telegram" || requestedChannel === "telegram") {
		const token = ctx.overrides.apiKey || tgToken;
		return token ? { channel: "telegram", token, smsProvider } : null;
	}
	if (raw === "messenger_vk" || requestedChannel === "vk") {
		const token = ctx.overrides.apiKey || vkToken;
		return token ? { channel: "vk", token, smsProvider } : null;
	}
	if (raw === "messenger_whatsapp" || requestedChannel === "whatsapp") {
		const token = ctx.overrides.apiKey || waToken;
		return token ? { channel: "whatsapp", token, smsProvider } : null;
	}
	if (raw === "messenger_max" || requestedChannel === "max") {
		const token = ctx.overrides.apiKey || maxToken;
		return token ? { channel: "max", token, smsProvider } : null;
	}
	if (raw === "messenger_sms" || requestedChannel === "sms") {
		const token = ctx.overrides.apiKey || smsKey;
		return token ? { channel: "sms", token, smsProvider } : null;
	}

	if (tgToken) return { channel: "telegram", token: tgToken, smsProvider };
	if (maxToken) return { channel: "max", token: maxToken, smsProvider };
	if (vkToken) return { channel: "vk", token: vkToken, smsProvider };
	if (waToken) return { channel: "whatsapp", token: waToken, smsProvider };
	if (smsKey) return { channel: "sms", token: smsKey, smsProvider };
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

	if (target.channel === "telegram") {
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
		const ok = probe.statusCode >= 200 && probe.statusCode < 300;
		return buildTesterResult({
			ok,
			status: ok ? "ok" : "error",
			startedAtMs,
			code: ok ? "TELEGRAM_BOT_OK" : "TELEGRAM_BOT_UNAUTHORIZED",
			httpStatus: probe.statusCode,
			endpointRedacted: "https://api.telegram.org/bot***/getMe",
			summaryRu: ok
				? "Telegram-бот клиники отвечает и авторизован."
				: `Telegram отклонил токен бота (HTTP ${probe.statusCode}).`,
			remediationHintRu: ok ? undefined : "Проверьте токен бота у @BotFather и сохраните заново.",
		});
	}

	if (target.channel === "max") {
		const url = new URL("https://platform-api.max.ru/me");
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
				: `Шлюз MAX вернул ошибку (HTTP ${probe.statusCode}).`,
		});
	}

	if (target.channel === "sms") {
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
			summaryRu: `Канал ${target.channel.toUpperCase()} требует адрес шлюза для активной проверки.`,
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
			? `Канал ${target.channel.toUpperCase()} отвечает штатно.`
			: `Канал ${target.channel.toUpperCase()} ответил кодом ${probe.statusCode}.`,
	});
}

export async function runTelephonyTester(
	ctx: TesterExecutionContext,
): Promise<ConnectionTestResult> {
	const startedAtMs = Date.now();
	const provider =
		ctx.overrides.provider ??
		readStringSetting(ctx.settings, "integrations.telephony.provider", "none");
	const apiKey =
		ctx.overrides.apiKey ??
		ctx.secrets.get("integrations.telephony.api_key") ??
		"";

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
	const sberSecret = ctx.secrets.get("finance.acquiring.sber_webhook_secret") ?? "";
	const sbpSecret = ctx.secrets.get("finance.acquiring.sbp_webhook_secret") ?? "";
	const posSecret = ctx.secrets.get("finance.acquiring.sber_pos_webhook_secret") ?? "";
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
		ctx.overrides.provider ??
		readStringSetting(ctx.settings, "ai.voice.stt_provider", "gemini_live");
	const geminiKey =
		ctx.overrides.apiKey ||
		ctx.secrets.get("ai.llm.gemini_api_key") ||
		process.env.GEMINI_API_KEY?.trim() ||
		"";
	const speechKitKey = ctx.secrets.get("ai.voice.speechkit_api_key") ?? "";
	const groqKey = ctx.secrets.get("ai.llm.groq_api_key") ?? "";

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
				summaryRu: probe.reason,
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

	if (sttProvider === "yandex_speechkit" || complianceMode === "rf_only") {
		if (!speechKitKey) {
			return buildTesterResult({
				ok: false,
				status: "not_configured",
				startedAtMs,
				code: "SPEECHKIT_KEY_MISSING",
				summaryRu: "Ключ российского сервиса распознавания речи не задан.",
				remediationHintRu: "Сохраните API-ключ SpeechKit в разделе ИИ и голосового ввода.",
			});
		}
		const probe = await probeHttpEndpointWithTimeout({
			circuitKey: `tester:${ctx.organizationId}:speechkit`,
			url: new URL("https://stt.api.cloud.yandex.net/stt/v3/recognizeFileAsync"),
			method: "POST",
			headers: { Authorization: `Api-Key ${speechKitKey}`, "Content-Type": "application/json" },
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
				summaryRu: probe.reason,
			});
		}
		const authError = probe.statusCode === 401 || probe.statusCode === 403;
		const ok = !authError && probe.statusCode < 500;
		return buildTesterResult({
			ok,
			status: ok ? "ok" : "error",
			startedAtMs,
			code: ok ? "SPEECHKIT_OK" : "SPEECHKIT_UNAUTHORIZED",
			httpStatus: probe.statusCode,
			endpointRedacted: probe.endpointRedacted,
			summaryRu: ok
				? "Сервис распознавания речи авторизован и отвечает."
				: "Сервис распознавания речи отклонил ключ доступа.",
		});
	}

	if (!geminiKey && !groqKey) {
		return buildTesterResult({
			ok: false,
			status: "not_configured",
			startedAtMs,
			code: "AI_KEY_NOT_CONFIGURED",
			summaryRu: "Ключ облачного ИИ и голосовой диктовки не настроен.",
			remediationHintRu: "Добавьте ключ доступа в настройках ИИ или серверном окружении.",
		});
	}

	const url = geminiKey
		? new URL(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(geminiKey)}`)
		: new URL("https://api.groq.com/openai/v1/models");
	const probe = await probeHttpEndpointWithTimeout({
		circuitKey: `tester:${ctx.organizationId}:ai_voice`,
		url,
		...(geminiKey ? {} : { headers: { Authorization: `Bearer ${groqKey}` } }),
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
			remediationHintRu: "Проверьте интернет-соединение и доступность облачного шлюза ИИ.",
		});
	}

	const ok = probe.statusCode >= 200 && probe.statusCode < 300;
	return buildTesterResult({
		ok,
		status: ok ? "ok" : "error",
		startedAtMs,
		code: ok ? "AI_VOICE_OK" : "AI_VOICE_UNAUTHORIZED",
		httpStatus: probe.statusCode,
		endpointRedacted: probe.endpointRedacted,
		summaryRu: ok
			? "Ассистент и потоковое распознавание речи готовы к работе."
			: `Провайдер ИИ отклонил запрос (HTTP ${probe.statusCode}).`,
		remediationHintRu: ok ? undefined : "Проверьте актуальность ключа ИИ и квоту аккаунта.",
	});
}

export async function runDadataTester(
	ctx: TesterExecutionContext,
): Promise<ConnectionTestResult> {
	const startedAtMs = Date.now();
	const token =
		ctx.overrides.apiKey ||
		ctx.secrets.get("integrations.dadata.api_key") ||
		ctx.secrets.get("dadata_api_key") ||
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
