import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
	denteTelegramWebhookResponseSchema,
	denteTelegramWebhookUpdateSchema,
} from "@dental/shared";
import { defineWebhookRoute } from "../../core/routeFactories.js";
import { withTenantReadCtx } from "../../db/rls.js";
import { getApiContainerForFastify, getApiContainerForRequest } from "../../di/createApiContainer.js";
import type { DenteApiContainer, SystemClock } from "../../di/types.js";
import {
	parseHttpBaseUrl,
	parseHttpOrigin,
	parseSafeHttpUrl,
} from "../../lib/publicOrigin.js";
import { namedDevelopmentModeActive } from "../../security/bypass.js";
import { safeLogError } from "../../observability/logger.js";
import {
	inMemoryDomainState,
	type DomainState,
} from "./telegramCanonicalStore.js";
import {
	claimDenteTelegramWebhookUpdate,
	hasDenteTelegramWebhookUpdate,
	recordDenteTelegramWebhookEvent,
} from "../../services/telegram/telegramWebhookEventsService.js";
import {
	sendTelegramPhotoMessage,
	sendTelegramTextMessage,
} from "../../telegramTransport.js";
import { timingSafeSecretEqual } from "../../utils/timingSafeSecretEqual.js";
import { telegramMultiTenantSupervisor } from "../../services/telegram/TelegramMultiTenantSupervisor.js";
import {
	isDbConnectionError,
	TelegramReferralLoyaltyService,
} from "../../services/telegram/TelegramReferralLoyaltyService.js";
import { TelegramStaffCockpitService } from "../../services/telegram/TelegramStaffCockpitService.js";
import {
	isTelegramInMemoryMode,
	type TelegramDbSyncOptions,
} from "./telegramDbSync.js";
import type {
	TelegramRuntimeContext,
	TelegramWebhookReplyPackage,
} from "./types.js";
import {
	isRecord,
	readableTelegramPayload,
	readableTelegramText,
	parseTelegramRouteBody,
	telegramPhotoFallbackWarning,
	telegramWebhookReplyFailureWarning,
	stringFromUnknown,
} from "./telegramUtils.js";
import { repairMojibakeText } from "../../text/repairMojibake.js";
import {
	configuredSendTimeoutMs,
	hydrateTelegramDomainState,
	resolveTelegramRuntimeContextWithDb,
	telegramSecretHeader,
} from "./telegramRuntimeContext.js";
import {
	chatFingerprint,
	detectUpdateKind,
	extractCallbackData,
	extractCallbackQueryId,
	extractChatInfo,
	extractCommand,
	extractMessageText,
	extractSafeCallbackAction,
	normalizeCommand,
} from "./webhookUpdateParser.js";
import { handleWebhookSpecializedCallbacks } from "./webhookCallbackHandlers.js";
import { handleWebhookMediaAndEmergency } from "./webhookMediaAndEmergency.js";
import {
	dispatchWebhookMessage,
	type WebhookAppointmentCallbackResult,
} from "./webhookMessageDispatch.js";

export async function sendWebhookSuggestedReply(
	chatId: string | null,
	suggestedReply: TelegramWebhookReplyPackage,
	botToken: string | null,
): Promise<string | null> {
	if (!chatId || !suggestedReply.text?.trim()) return null;
	if (!botToken) return "Ответ Telegram не отправлен: токен бота не настроен.";
	const text = repairMojibakeText(suggestedReply.text);
	const replyMarkup = readableTelegramPayload(suggestedReply.replyMarkup);
	const photoUrl = suggestedReply.photoUrl?.trim();

	if (photoUrl) {
		const photoResult = await sendTelegramPhotoMessage({
			botToken,
			chatId,
			photoUrl,
			caption: text,
			replyMarkup,
			timeoutMs: Math.min(configuredSendTimeoutMs(), 5000),
		});

		if (photoResult.ok) return null;
	}

	const result = await sendTelegramTextMessage({
		botToken,
		chatId,
		text,
		replyMarkup,
		timeoutMs: Math.min(configuredSendTimeoutMs(), 5000),
	});

	if (result.ok) return null;
	return telegramWebhookReplyFailureWarning(result);
}

const webhookParamsSchema = z.object({
	organizationId: z.string().optional(),
	botConfigId: z.string().optional(),
	botTokenHash: z.string().optional(),
});

export interface TelegramWebhookRouteOptions extends TelegramDbSyncOptions {
	readonly container?: DenteApiContainer | undefined;
	readonly allowMissingWebhookSecret?: boolean | undefined;
	readonly clock?: SystemClock | undefined;
}

const TELEGRAM_PUBLIC_ORIGIN_ENV_KEYS = [
	"DENTE_PUBLIC_ORIGIN",
	"PUBLIC_APP_ORIGIN",
] as const;
const TELEGRAM_PUBLIC_BASE_URL_ENV_KEYS = [
	"PUBLIC_APP_URL",
	"APP_URL",
] as const;

function resolveTelegramPortalBaseUrl(
	explicitBaseUrl: string | null | undefined,
	logger: FastifyRequest["log"],
): string {
	const explicitRaw = explicitBaseUrl?.trim();
	if (explicitRaw) {
		const parsed = parseHttpBaseUrl(explicitRaw);
		if (parsed) return parsed.baseUrl;
		logger.warn(
			{ source: "patientPortalBaseUrl" },
			"[Telegram Webhook] Invalid or unsafe patientPortalBaseUrl ignored",
		);
	}
	for (const envKey of TELEGRAM_PUBLIC_ORIGIN_ENV_KEYS) {
		const rawVal = process.env[envKey]?.trim();
		if (!rawVal) continue;
		const parsedOrigin = parseHttpOrigin(rawVal, { requireNoPath: true });
		if (parsedOrigin) return parsedOrigin;
		logger.warn(
			{ envKey },
			"[Telegram Webhook] Invalid or unsafe public origin env value ignored",
		);
	}
	for (const envKey of TELEGRAM_PUBLIC_BASE_URL_ENV_KEYS) {
		const rawVal = process.env[envKey]?.trim();
		if (!rawVal) continue;
		const parsedBase = parseHttpBaseUrl(rawVal);
		if (parsedBase) return parsedBase.baseUrl;
		logger.warn(
			{ envKey },
			"[Telegram Webhook] Invalid or unsafe public app URL env value ignored",
		);
	}
	return "";
}

export async function handleWebhook(
	request: FastifyRequest,
	reply: FastifyReply,
	routeOptions?: TelegramWebhookRouteOptions,
) {
	const container = routeOptions?.container ?? getApiContainerForRequest(request);
	const effectiveSyncOptions: TelegramDbSyncOptions = {
		inMemoryFallback:
			routeOptions?.inMemoryFallback ?? container?.policies.allowTelegramInMemoryFallback,
	};
	const allowMissingWebhookSecret =
		routeOptions?.allowMissingWebhookSecret ??
		container?.policies.allowMissingTelegramWebhookSecret ??
		namedDevelopmentModeActive();
	const activeClock = routeOptions?.clock ?? container?.clock;
	const parsedParams = webhookParamsSchema.safeParse(request.params ?? {});
	const routeParams = parsedParams.success ? parsedParams.data : {};
	let targetOrgId = routeParams.organizationId ?? null;
	let targetBotConfigId = routeParams.botConfigId ?? null;

	const botTokenHash = routeParams.botTokenHash;
	if (botTokenHash) {
		const supervisorBot = telegramMultiTenantSupervisor.getBotByTokenHash(botTokenHash);
		if (!supervisorBot) {
			return reply.code(404).send({
				ok: false,
				error: "TelegramTenantNotFound",
				message: "Бот не найден в реестре Multi-Tenant Supervisor по token hash.",
			});
		}
		targetOrgId = supervisorBot.organizationId;
		targetBotConfigId = supervisorBot.botConfigId;
	}

	const runtimeResult = await resolveTelegramRuntimeContextWithDb(
		targetOrgId,
		targetBotConfigId,
	);
	if (!runtimeResult.ok) {
		return reply.code(runtimeResult.statusCode).send({
			ok: false,
			error: runtimeResult.error,
			message: runtimeResult.message,
		});
	}
	const runtime = runtimeResult.context;
	const settings = runtime.settings;
	const expectedSecret = runtime.webhookSecret;
	const providedSecret =
		stringFromUnknown(request.headers[telegramSecretHeader]) ?? null;

	// Webhook — единственный маршрут Telegram, открытый в интернет без охраны
	// (`registerTelegramWebhookRoutes`, отдельно от панели управления). Секрет
	// `x-telegram-bot-api-secret-token` — ЕДИНСТВЕННОЕ доказательство, что update
	// пришёл от Telegram, а не от постороннего: без него кто угодно может прислать
	// фальшивое сообщение от имени пациента, израсходовать код привязки чата и
	// привязать СВОЙ чат к чужой карте — то есть начать получать напоминания о
	// приёмах чужого человека.
	//
	// БЫЛО: `!expectedSecret && process.env.NODE_ENV === "production"` — требование
	// секрета включалось ТОЛЬКО в явном production. Тот же промах, что в остальных
	// четырёх местах, но с обратной стороны: `apps/api/package.json` объявляет
	// `"start": "node dist/server.js"` и NODE_ENV не задаёт, поэтому у заказчика
	// условие ЛОЖНО, проверка молчала, и незаданный DENTE_TELEGRAM_WEBHOOK_SECRET
	// не вызывал ни отказа, ни жалобы: `expectedSecret` пуст → сравнение ниже
	// пропускается целиком → update принимался от кого угодно.
	//
	// СТАЛО: отсутствие секрета допустимо только в НАЗВАННОМ режиме разработки
	// (`development`/`test`). Пустой или незнакомый NODE_ENV теперь трактуется как
	// бой и требует секрет. Разработку это не ломает: локальный прогон и тесты
	// задают NODE_ENV=development/test, а `telegramChatLinkPersists.test.ts` вдобавок
	// выставляет DENTE_TELEGRAM_WEBHOOK_SECRET.
	//
	// ВЕРНУТЬ «КАК БЫЛО» — значит снова принимать анонимные update у заказчика.
	// Правильный способ поднять webhook в бою — задать DENTE_TELEGRAM_WEBHOOK_SECRET
	// и тот же секрет отдать Telegram при setWebhook.
	if (!expectedSecret && !allowMissingWebhookSecret) {
		return reply.code(503).send({
			ok: false,
			error: "TelegramWebhookSecretRequired",
		});
	}

	if (
		expectedSecret &&
		!timingSafeSecretEqual(providedSecret, expectedSecret)
	) {
		return reply.code(401).send({
			ok: false,
			error: "TelegramWebhookSecretMismatch",
		});
	}

	// Если бот отслеживается в TelegramMultiTenantSupervisor, проверяем Rate Limiter (Token Bucket flood protection)
	const supervisorBot = botTokenHash
		? telegramMultiTenantSupervisor.getBotByTokenHash(botTokenHash)
		: telegramMultiTenantSupervisor.getBotByOrg(runtime.organizationId, runtime.botConfigId);
	if (supervisorBot) {
		if (!supervisorBot.rateLimiter.tryConsume(1)) {
			supervisorBot.metrics.rateLimitedUpdates++;
			return reply.code(429).send({
				ok: false,
				error: "TelegramRateLimitExceeded",
				message: "Превышен лимит запросов к боту клиники (Flood Protection).",
			});
		}
		supervisorBot.lastActiveAt = activeClock ? activeClock.now() : new Date();
		supervisorBot.slidingRps.record();
	}

	// Ответы бота («когда мой приём», подтверждение записи) строятся по
	// расписанию клиники. Без этой загрузки пациент получал бы ответ по
	// демонстрационным данным. Загрузка идёт ПОСЛЕ проверки секрета, чтобы
	// посторонний запрос не мог заставить сервер читать базу.

	const executeWebhook = async (domainState: DomainState) => {
		if (settings.mode === "disabled") {
			return denteTelegramWebhookResponseSchema.parse(
				readableTelegramPayload({
					ok: true,
					duplicate: false,
					action: "ignored_telegram_disabled",
					suggestedReply: null,
					warnings: [
						"Telegram отключен в настройках клиники; update не обработан, код привязки не использован.",
					],
				}),
			);
		}

		const parsedUpdate = parseTelegramRouteBody(
			denteTelegramWebhookUpdateSchema,
			request.body,
		);
		if (!parsedUpdate.ok) {
			return reply.code(400).send({
				ok: false,
				error: "TelegramWebhookValidationFailed",
				message: parsedUpdate.message,
			});
		}
		const parsedRawUpdate = parsedUpdate.value;
		if (!isRecord(parsedRawUpdate) || typeof parsedRawUpdate.update_id !== "number") {
			return reply.code(400).send({
				ok: false,
				error: "TelegramWebhookValidationFailed",
				message: "Некорректный формат update_id в обновлении Telegram.",
			});
		}
		const update = parsedRawUpdate;
		const updateId = parsedRawUpdate.update_id;
		const isDuplicate = await hasDenteTelegramWebhookUpdate(
			updateId,
			runtime.organizationId,
			runtime.botConfigId,
		);
		if (isDuplicate) {
			return denteTelegramWebhookResponseSchema.parse({
				ok: true,
				duplicate: true,
				action: "ignored_duplicate_update",
				suggestedReply: null,
				warnings: [],
				event: null,
			});
		}

		const updateKind = detectUpdateKind(update);
		const callbackData = extractCallbackData(update);
		const callbackAction = extractSafeCallbackAction(update);
		const callbackQueryId = extractCallbackQueryId(update);
		const command =
			extractCommand(update) ??
			(callbackData?.startsWith("d1.")
				? "/callback:appointment"
				: callbackAction
					? `/callback:${callbackAction.replace("dente:", "")}`
					: null);
		const chatInfo = extractChatInfo(update);
		const chatId = chatInfo?.id ?? null;
		const chatType = chatInfo?.type ?? null;
		const messageText = extractMessageText(update);
		const suppressPublicChatReply = Boolean(chatType && chatType !== "private");
		const chatHash = chatFingerprint(chatId, runtime.organizationId);
		const webhookClaim = await claimDenteTelegramWebhookUpdate({
			updateId: update.update_id,
			organizationId: runtime.organizationId,
			clinicId: runtime.clinicId,
			botConfigId: runtime.botConfigId,
			chatFingerprint: chatHash,
			updateKind,
			command,
		});
		if (!webhookClaim.claimed) {
			return denteTelegramWebhookResponseSchema.parse({
				ok: true,
				duplicate: true,
				action: "ignored_duplicate_update",
				suggestedReply: null,
				warnings: [],
				event: null,
			});
		}
		const appointmentCallbackResult: WebhookAppointmentCallbackResult = {
			handled: false,
			ok: false,
			action: "appointment_not_handled",
			appointmentId: null,
			taskId: null,
			eventId: null,
			suggestedReply: null,
			callbackAnswerText: "",
			warnings: [],
		};

		// Приём рефералов / друзей по deep link: /start ref_...
		if (
			messageText &&
			/^\/start\s+ref_/i.test(messageText.trim()) &&
			chatId
		) {
			const startPayload = messageText.trim().replace(/^\/start\s+/i, "");
			const fromUser =
				isRecord(update.message) && isRecord(update.message.from)
					? update.message.from
					: undefined;
			const refereeProfile = fromUser
				? {
						fullName: [fromUser.first_name, fromUser.last_name]
							.filter(Boolean)
							.map(String)
							.join(" "),
						username:
							typeof fromUser.username === "string"
								? fromUser.username
								: undefined,
					}
				: undefined;

			const referralResult =
				await TelegramReferralLoyaltyService.processReferralStart(
					runtime.organizationId,
					chatId,
					startPayload,
					refereeProfile,
				);

			const event = await recordDenteTelegramWebhookEvent({
				updateId: update.update_id,
				organizationId: runtime.organizationId,
				clinicId: runtime.clinicId,
				botConfigId: runtime.botConfigId,
				chatFingerprint: chatHash,
				updateKind,
				command: "/start",
				status: referralResult.success ? "processed" : "rejected",
				action: "telegram_referral_start_handled",
				warnings: referralResult.errorMessage ? [referralResult.errorMessage] : [],
			});

			const configuredPortalBase = resolveTelegramPortalBaseUrl(
				runtime.settings.patientPortalBaseUrl,
				request.log,
			);
			const rawReferralWebAppUrl = referralResult.webAppUrl?.trim();
			const firstHashIndex = rawReferralWebAppUrl ? rawReferralWebAppUrl.indexOf("#") : -1;
			const lastHashIndex = rawReferralWebAppUrl ? rawReferralWebAppUrl.lastIndexOf("#") : -1;
			const hasAtMostOneHash = firstHashIndex === lastHashIndex;
			const referralBaseBeforeHash = rawReferralWebAppUrl
				? firstHashIndex >= 0
					? rawReferralWebAppUrl.slice(0, firstHashIndex)
					: rawReferralWebAppUrl
				: undefined;
			const referralWebAppUrl =
				rawReferralWebAppUrl &&
				hasAtMostOneHash &&
				referralBaseBeforeHash &&
				parseHttpBaseUrl(referralBaseBeforeHash) !== null
					? parseSafeHttpUrl(rawReferralWebAppUrl)
					: null;
			if (rawReferralWebAppUrl && !referralWebAppUrl) {
				request.log.warn(
					{ organizationId: runtime.organizationId },
					"[Telegram Webhook] Unsafe referral webAppUrl rejected",
				);
			}
			const webAppUrl =
				referralWebAppUrl ??
				(configuredPortalBase
					? `${configuredPortalBase}/#/portal/tgapp/${encodeURIComponent(runtime.organizationId)}?patientId=${encodeURIComponent(referralResult.refereePatientId || "")}`
					: "");

			const inlineKeyboard: Array<
				Array<{ text: string; web_app?: { url: string }; callback_data?: string }>
			> = [];
			if (webAppUrl) {
				inlineKeyboard.push([
					{
						text: "📱 Открыть Карманную клинику",
						web_app: { url: webAppUrl },
					},
				]);
			}
			inlineKeyboard.push([
				{
					text: "📅 Записаться на приём со скидкой",
					callback_data: "dente:schedule",
				},
			]);
			const replyMarkup = {
				inline_keyboard: inlineKeyboard,
			};

			if (chatId && runtime.botToken) {
				await sendTelegramTextMessage({
					botToken: runtime.botToken,
					chatId,
					text: referralResult.welcomeMessage,
					replyMarkup,
				}).catch((err) => {
					request.log.warn(
						{ err: safeLogError(err), organizationId: runtime.organizationId, chatId },
						"Failed to send Telegram referral welcome message",
					);
				});
			}

			return denteTelegramWebhookResponseSchema.parse(
				readableTelegramPayload({
					ok: true,
					duplicate: false,
					action: "telegram_referral_start_handled",
					suggestedReply: readableTelegramText(referralResult.welcomeMessage),
					suggestedReplyMarkup: readableTelegramPayload(replyMarkup),
					suggestedPhotoUrl: null,
					warnings: referralResult.errorMessage ? [referralResult.errorMessage] : [],
					event,
				}),
			);
		}

		// Шлюз авторизации персонала клиники по одноразовому QR / deep link: /start staff_auth_...
		if (
			messageText &&
			/^\/start\s+staff_auth_/i.test(messageText.trim()) &&
			chatId
		) {
			const startPayload = messageText.trim().replace(/^\/start\s+/i, "");
			const fromUser =
				isRecord(update.message) && isRecord(update.message.from)
					? update.message.from
					: undefined;
			const telegramUser = fromUser
				? {
						id: typeof fromUser.id === "number" ? fromUser.id : 0,
						firstName: String(fromUser.first_name || ""),
						lastName: typeof fromUser.last_name === "string" ? fromUser.last_name : undefined,
						username: typeof fromUser.username === "string" ? fromUser.username : undefined,
					}
				: undefined;

			const staffAuthResult =
				await TelegramStaffCockpitService.handleStaffAuthStart({
					organizationId: runtime.organizationId,
					clinicId: runtime.clinicId,
					botConfigId: runtime.botConfigId,
					chatId,
					chatFingerprint: chatHash || "",
					startPayload,
					telegramUser,
					crmBaseUrl: runtime.settings.patientPortalBaseUrl ?? undefined,
				});

			const event = await recordDenteTelegramWebhookEvent({
				updateId: update.update_id,
				organizationId: runtime.organizationId,
				clinicId: runtime.clinicId,
				botConfigId: runtime.botConfigId,
				chatFingerprint: chatHash,
				updateKind,
				command: "/start",
				status: staffAuthResult.success ? "processed" : "rejected",
				action: "telegram_staff_auth_handled",
				warnings: staffAuthResult.errorMessage ? [staffAuthResult.errorMessage] : [],
			});

			if (chatId && runtime.botToken) {
				await sendTelegramTextMessage({
					botToken: runtime.botToken,
					chatId,
					text: staffAuthResult.message,
					replyMarkup: staffAuthResult.replyMarkup,
					timeoutMs: 3000,
				}).catch((err) => {
					request.log.warn(
						{ err: safeLogError(err), organizationId: runtime.organizationId, chatId },
						"Failed to send Telegram staff auth reply",
					);
				});
			}

			return denteTelegramWebhookResponseSchema.parse(
				readableTelegramPayload({
					ok: true,
					duplicate: false,
					action: "telegram_staff_auth_handled",
					suggestedReply: readableTelegramText(staffAuthResult.message),
					suggestedReplyMarkup: readableTelegramPayload(staffAuthResult.replyMarkup),
					suggestedPhotoUrl: null,
					warnings: staffAuthResult.errorMessage ? [staffAuthResult.errorMessage] : [],
					event,
				}),
			);
		}
		const warnings: string[] = [
			...webhookClaim.event.warnings,
			...appointmentCallbackResult.warnings,
			...(expectedSecret
				? []
				: [
						"Webhook secret не настроен; update принимается только для локальной разработки.",
					]),
		];

		// Specialized callbacks (nps, intercom_ack, cockpit, preset_nav, postop, triage, closer)
		const specializedCallbackResponse = await handleWebhookSpecializedCallbacks({
			request,
			runtime,
			settings,
			callbackData,
			callbackQueryId,
			chatHash,
			chatId,
			update,
			updateKind,
			warnings,
		});
		if (specializedCallbackResponse) {
			return specializedCallbackResponse;
		}

		// Media intake & emergency detection
		const mediaOrEmergencyResponse = await handleWebhookMediaAndEmergency({
			runtime,
			update,
			updateKind,
			messageText,
			command,
			chatHash,
			chatId,
			warnings,
		});
		if (mediaOrEmergencyResponse) {
			return mediaOrEmergencyResponse;
		}

		// General command, link code, and dispatch flow
		return await dispatchWebhookMessage({
			request,
			runtime,
			settings,
			update,
			updateKind,
			messageText,
			command,
			callbackAction,
			callbackQueryId,
			chatHash,
			chatId,
			chatType,
			suppressPublicChatReply,
			supervisorBot,
			appointmentCallbackResult,
			webhookClaim,
		domainState,
		expectedSecret,
		sendWebhookSuggestedReply,
		});
	};

	let domainState: DomainState;
	try {
		domainState = await withTenantReadCtx(runtime.organizationId, async () =>
			hydrateTelegramDomainState(request, runtime.organizationId, effectiveSyncOptions),
		);
	} catch (err) {
		if (isDbConnectionError(err) && isTelegramInMemoryMode(effectiveSyncOptions.inMemoryFallback)) {
			request.log.warn(
				{ err, organizationId: runtime.organizationId },
				"[Telegram Webhook] DB unavailable in in-memory mode; falling back to inMemoryDomainState",
			);
			domainState = inMemoryDomainState;
		} else {
			throw err;
		}
	}

	// Выполнение вебхука идёт вне долгой PG-транзакции (каждая мутация БД берёт короткий withTenantWriteCtx)
	return await executeWebhook(domainState);
}

const telegramPollingDispatchResponseSchema = z.object({
	ok: z.boolean().optional(),
	action: z.string().optional(),
});

export async function registerTelegramWebhookRoutes(
	app: FastifyInstance,
	routeOptions?: TelegramWebhookRouteOptions,
) {
	const resolvedRouteOptions: TelegramWebhookRouteOptions | undefined = routeOptions?.container
		? routeOptions
		: getApiContainerForFastify(app)
			? { ...routeOptions, container: getApiContainerForFastify(app) }
			: routeOptions;
	telegramMultiTenantSupervisor.setDefaultPollingHandler(async ({
		organizationId,
		botConfigId,
		webhookSecret,
		update,
	}) => {
		const res = await app.inject({
			method: "POST",
			url: `/api/telegram/webhook/${encodeURIComponent(organizationId)}/${encodeURIComponent(botConfigId)}`,
			headers: webhookSecret ? { [telegramSecretHeader]: webhookSecret } : {},
			payload: isRecord(update) ? update : {},
		});
		let resolved: { ok?: boolean | undefined; action?: string | undefined } | null = null;
		try {
			const parsedRes = telegramPollingDispatchResponseSchema.safeParse(res.json());
			if (parsedRes.success) {
				resolved = parsedRes.data;
			} else {
				app.log.warn(
					{ organizationId, botConfigId, issue: parsedRes.error.issues[0]?.message ?? "invalid_schema" },
					"[Telegram Polling] Unexpected response shape from webhook inject handler",
				);
			}
		} catch (err) {
			app.log.warn(
				{ err, organizationId, botConfigId },
				"[Telegram Polling] Failed to parse webhook inject response JSON",
			);
			resolved = null;
		}
		return {
			ok: resolved?.ok ?? res.statusCode < 400,
			...(resolved?.action ? { action: resolved.action } : {}),
		};
	});

	const registerWebhookPost = (path: string): void => {
		defineWebhookRoute(app, {
			method: "POST",
			path,
			// Нативный лимит Fastify защищает и от chunked Transfer-Encoding без Content-Length
			bodyLimit: 256 * 1024,
			verifySignature: async (request, reply) => {
				const contentLength = Number(request.headers["content-length"] ?? 0);
				if (Number.isFinite(contentLength) && contentLength > 256 * 1024) {
					reply.code(413).send({
						error: "PayloadTooLarge",
						message: "Размер тела Telegram webhook превышает 256 КБ.",
					});
					return false;
				}
				return true;
			},
			handler: ({ request, reply }) => handleWebhook(request, reply, resolvedRouteOptions),
		});
	};
	registerWebhookPost("/api/telegram/webhook");
	registerWebhookPost("/api/telegram/webhook/:organizationId/:botConfigId");
	registerWebhookPost("/api/telegram/webhook/:organizationId");
	registerWebhookPost("/api/telegram/webhook/token/:botTokenHash");
}