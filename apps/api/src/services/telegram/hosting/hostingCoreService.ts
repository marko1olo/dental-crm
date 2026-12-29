import { randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { type TenantDb, withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import { denteTelegramBotConfigs } from "../../../db/schema.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import { TelegramBotPresetsEngine } from "../TelegramBotPresets.js";
import { TelegramTokenCrypto } from "./tokenCrypto.js";
import { TelegramWebhookLifecycle, TELEGRAM_WEBHOOK_SECRET_TOKEN_RE } from "./webhookLifecycle.js";
import { TelegramBotInstancePool } from "./botInstancePool.js";
import {
	CLINICAL_CARE_INSTRUCTIONS,
	getClinicalCareInstruction,
} from "./clinicalCareInstructions.js";
import { TelegramStaffScheduleFormatter } from "./staffScheduleFormatter.js";
import { TelegramIntercomStaffNotifier } from "./intercomStaffNotifier.js";

const logger = createApiLogger("telegramHostingCore");
import {
	DEFAULT_PATIENT_BOT_COMMANDS,
	type ApplyPresetParams,
	type ApplyPresetResult,
	type BuildScheduleParams,
	type BuildScheduleResult,
	type ClinicalCareInstruction,
	type ConnectBotParams,
	type ConnectBotResult,
	type DisconnectBotParams,
	type DisconnectBotResult,
	type DispatchIntercomParams,
	type DispatchIntercomResult,
	type GetBotStatusParams,
	type GetBotStatusResult,
	type HandleIntercomAckParams,
	type HandleIntercomAckResult,
	type SetupWebhookParams,
	type SetupWebhookResult,
	type TelegramBotCommandItem,
	type TelegramBotMeResult,
	type TelegramWebhookInfoResult,
	type TestBotConnectionParams,
	type TestBotConnectionResult,
} from "./types.js";

/**
 * Основное ядро хостинга и управления Telegram-ботами клиники DENTE (Layer 3).
 * Координирует работу с БД, вебхуками, пресетами и рантайм-пулом ботов.
 */
export class TelegramHostingCoreService {
	/**
	 * Валидация токена бота через Telegram Bot API (getMe).
	 */
	static async verifyBotToken(
		botToken: string,
		timeoutMs = 7000,
	): Promise<TelegramBotMeResult> {
		return TelegramWebhookLifecycle.verifyBotToken(botToken, timeoutMs);
	}

	/**
	 * Регистрация Webhook в Telegram Bot API (setWebhook).
	 */
	static async setupWebhook(
		params: SetupWebhookParams,
	): Promise<SetupWebhookResult> {
		return TelegramWebhookLifecycle.setupWebhook(params);
	}

	/**
	 * Получение текущего состояния Webhook (getWebhookInfo).
	 */
	static async getWebhookInfo(
		botToken: string,
		timeoutMs = 7000,
	): Promise<TelegramWebhookInfoResult> {
		return TelegramWebhookLifecycle.getWebhookInfo(botToken, timeoutMs);
	}

	/**
	 * Настройка стандартного меню команд в интерфейсе Telegram (setMyCommands).
	 */
	static async setBotCommands(
		botToken: string,
		commands: TelegramBotCommandItem[] = DEFAULT_PATIENT_BOT_COMMANDS,
		timeoutMs = 7000,
	): Promise<boolean> {
		return TelegramWebhookLifecycle.setBotCommands(botToken, commands, timeoutMs);
	}

	/**
	 * Настройка описания бота в Telegram (setMyDescription).
	 */
	static async setBotDescription(
		botToken: string,
		description: string,
		timeoutMs = 7000,
	): Promise<boolean> {
		return TelegramWebhookLifecycle.setBotDescription(botToken, description, timeoutMs);
	}

	/**
	 * Настройка краткого описания бота в Telegram (setMyShortDescription).
	 */
	static async setBotShortDescription(
		botToken: string,
		shortDescription: string,
		timeoutMs = 7000,
	): Promise<boolean> {
		return TelegramWebhookLifecycle.setBotShortDescription(botToken, shortDescription, timeoutMs);
	}

	/**
	 * ДВИЖОК ОНБОРДИНГА И ПРИМЕНЕНИЯ ПРЕСЕТА КЛИНИКИ
	 */
	static async applyPresetToBot(
		params: ApplyPresetParams,
	): Promise<ApplyPresetResult> {
		const preset = TelegramBotPresetsEngine.getPreset(params.presetId);
		const verifyResult = await this.verifyBotToken(params.botToken);
		if (!verifyResult.ok) {
			return {
				ok: false,
				preset,
				commandsConfigured: false,
				descriptionConfigured: false,
				shortDescriptionConfigured: false,
				webhookConfigured: false,
				error: verifyResult.error || "Не удалось проверить ключ бота в Telegram.",
			};
		}

		// Применяем команды и описания
		const commandsConfigured = await this.setBotCommands(params.botToken, preset.commands);
		const descriptionConfigured = await this.setBotDescription(params.botToken, preset.description);
		const shortDescriptionConfigured = await this.setBotShortDescription(params.botToken, preset.shortDescription);

		let webhookConfigured = false;
		if (params.webhookUrl?.trim()) {
			const webhookResult = await this.setupWebhook({
				botToken: params.botToken,
				webhookUrl: params.webhookUrl.trim(),
				secretToken: params.secretToken?.trim() || null,
			});
			webhookConfigured = webhookResult.ok;
		}

		return {
			ok: true,
			botUsername: verifyResult.username,
			preset,
			commandsConfigured,
			descriptionConfigured,
			shortDescriptionConfigured,
			webhookConfigured,
		};
	}

	/**
	 * МГНОВЕННЫЙ ПУШ ИНТЕРКОМА В TELEGRAM ПЕРСОНАЛА
	 */
	static async dispatchIntercomPingToTelegramStaff(
		params: DispatchIntercomParams,
	): Promise<DispatchIntercomResult> {
		return TelegramIntercomStaffNotifier.dispatchIntercomPingToTelegramStaff(params);
	}

	/**
	 * ОБРАБОТКА ПОДТВЕРЖДЕНИЯ ИНТЕРКОМ-ВЫЗОВА ИЗ TELEGRAM
	 */
	static async handleIntercomAckCallback(
		params: HandleIntercomAckParams,
	): Promise<HandleIntercomAckResult> {
		return TelegramIntercomStaffNotifier.handleIntercomAckCallback(params);
	}

	/**
	 * ФОРМИРОВАНИЕ РАСПИСАНИЯ ВРАЧА НА СЕГОДНЯ / ЗАВТРА (БЕЗ ПДн)
	 */
	static async buildStaffScheduleReply(
		params: BuildScheduleParams,
	): Promise<BuildScheduleResult> {
		return TelegramStaffScheduleFormatter.buildStaffScheduleReply(params);
	}

	/**
	 * КАТАЛОГ КЛИНИЧЕСКИХ ПАМЯТОК ПОСЛЕ ЛЕЧЕНИЯ ДЛЯ ПАЦИЕНТОВ
	 */
	static getClinicalCareInstruction(
		topic: string,
		clinicName?: string | null,
	): ClinicalCareInstruction {
		return getClinicalCareInstruction(topic, clinicName);
	}

	/**
	 * Подключение и верификация Telegram-бота клиники.
	 */
	static async connectBot(params: ConnectBotParams): Promise<ConnectBotResult> {
		const trimmedToken = params.botToken.trim();
		if (!trimmedToken) {
			return { ok: false, error: "Укажите ключ подключения Telegram-бота." };
		}

		// 1. Верификация токена через getMe
		const verifyResult = await this.verifyBotToken(trimmedToken);
		if (!verifyResult.ok || !verifyResult.username) {
			return {
				ok: false,
				error: verifyResult.error || "Не удалось проверить ключ подключения в Telegram. Проверьте значение и попробуйте снова.",
			};
		}

		// 2. Шифрование токена с tenant AAD
		const encryptedToken = TelegramTokenCrypto.encryptToken(
			trimmedToken,
			params.organizationId,
		);

		const botConfigId = params.botConfigId || "default";
		const now = new Date();
		let webhookReady = false;

		// 3. Настройка команд бота (внешний HTTP-вызов Telegram API строго вне PG TX)
		try {
			await this.setBotCommands(trimmedToken, DEFAULT_PATIENT_BOT_COMMANDS);
		} catch (cmdErr: unknown) {
			logger.warn({ err: safeLogError(cmdErr), organizationId: params.organizationId }, "Non-blocking setBotCommands failure during bot connect");
		}

		// 4. Формирование webhook URL с /:organizationId/:botConfigId и подготовка secretToken.
		// Секрет сохраняется в PG ДО вызова setWebhook, чтобы первый входящий вебхук Telegram не получил 401.
		const webhookUrl = params.webhookBaseUrl?.trim()
			? `${params.webhookBaseUrl.trim().replace(/\/+$/, "")}/api/telegram/webhook/${encodeURIComponent(params.organizationId)}/${encodeURIComponent(botConfigId)}`
			: null;

		const existingRow = await withTenantReadCtx(params.organizationId, async (tx) => {
			const [row] = await tx
				.select()
				.from(denteTelegramBotConfigs)
				.where(
					and(
						eq(denteTelegramBotConfigs.organizationId, params.organizationId),
						eq(denteTelegramBotConfigs.botConfigId, botConfigId),
					),
				)
				.limit(1);
			return row ?? null;
		});

		let activeWebhookSecret: string | null = null;
		if (existingRow?.webhookSecretRef) {
			try {
				const decrypted = TelegramTokenCrypto.resolveOperationalToken(
					existingRow.webhookSecretRef,
					params.organizationId,
				);
				if (decrypted && TELEGRAM_WEBHOOK_SECRET_TOKEN_RE.test(decrypted)) {
					activeWebhookSecret = decrypted;
				}
			} catch (secretErr: unknown) {
				logger.warn(
					{ err: safeLogError(secretErr), organizationId: params.organizationId, botConfigId },
					"Existing Telegram webhook secret could not be decrypted; rotating secret",
				);
			}
		}
		if (!activeWebhookSecret) {
			activeWebhookSecret = randomBytes(32).toString("base64url");
		}
		const encryptedWebhookSecret = TelegramTokenCrypto.encryptToken(
			activeWebhookSecret,
			params.organizationId,
		);

		// 5. Атомарное сохранение токена и webhookSecretRef в PG TX ДО вызова setWebhook
		await withTenantWriteCtx(params.organizationId, async (tx) => {
			await tx.execute(
				sql`SELECT pg_advisory_xact_lock(hashtext(concat_ws(':', 'telegram_bot_config', ${params.organizationId}::text, ${botConfigId}::text)))`,
			);

			const [existing] = await tx
				.select()
				.from(denteTelegramBotConfigs)
				.where(
					and(
						eq(denteTelegramBotConfigs.organizationId, params.organizationId),
						eq(denteTelegramBotConfigs.botConfigId, botConfigId),
					),
				)
				.limit(1);

			if (existing) {
				await tx
					.update(denteTelegramBotConfigs)
					.set({
						clinicId: params.clinicId ?? existing.clinicId,
						mode: "clinic_owned_bot",
						botUsername: verifyResult.username,
						ownBotUsername: verifyResult.username,
						tokenSecretRef: encryptedToken,
						webhookSecretRef: encryptedWebhookSecret,
						isActive: true,
						updatedAt: now,
					})
					.where(eq(denteTelegramBotConfigs.id, existing.id));
			} else {
				await tx.insert(denteTelegramBotConfigs).values({
					organizationId: params.organizationId,
					clinicId: params.clinicId ?? null,
					botConfigId,
					mode: "clinic_owned_bot",
					botUsername: verifyResult.username,
					ownBotUsername: verifyResult.username,
					tokenSecretRef: encryptedToken,
					webhookSecretRef: encryptedWebhookSecret,
					webhookBaseUrl: null,
					isActive: true,
					updatedAt: now,
					createdAt: now,
				});
			}
		});

		// 6. Регистрация вебхука строго вне PG TX (секрет уже в БД — гонки 401 нет)
		if (webhookUrl) {
			const webhookRes = await this.setupWebhook({
				botToken: trimmedToken,
				webhookUrl,
				secretToken: activeWebhookSecret,
			});
			webhookReady = webhookRes.ok;

			if (webhookReady) {
				await withTenantWriteCtx(params.organizationId, async (tx) => {
					await tx
						.update(denteTelegramBotConfigs)
						.set({
							webhookBaseUrl: webhookUrl,
							updatedAt: new Date(),
						})
						.where(
							and(
								eq(denteTelegramBotConfigs.organizationId, params.organizationId),
								eq(denteTelegramBotConfigs.botConfigId, botConfigId),
							),
						);
				});
			} else {
				logger.warn(
					{ organizationId: params.organizationId, botConfigId, description: webhookRes.description },
					"Telegram setWebhook failed during connectBot; webhookBaseUrl not marked ready",
				);
			}
		}

		// 6. Регистрация в пуле инстансов
		TelegramBotInstancePool.registerInstance({
			organizationId: params.organizationId,
			clinicId: params.clinicId ?? null,
			botConfigId,
			botToken: trimmedToken,
			botUsername: verifyResult.username,
			mode: "clinic_owned_bot",
			status: webhookReady ? "webhook" : "running",
			webhookUrl,
			lastHealthCheck: now,
			startedAt: now,
		});

		return {
			ok: true,
			bot: {
				username: verifyResult.username,
				firstName: verifyResult.firstName || "Telegram Bot",
				maskedToken: TelegramTokenCrypto.maskToken(trimmedToken),
				mode: "clinic_owned_bot",
				webhookReady,
			},
		};
	}

	/**
	 * Получение статуса бота клиники.
	 */
	static async getBotStatus(
		params: GetBotStatusParams,
		externalTx?: TenantDb,
	): Promise<GetBotStatusResult> {
		const botConfigId = params.botConfigId || "default";

		const loadConfig = async (tx: TenantDb) =>
			tx
				.select()
				.from(denteTelegramBotConfigs)
				.where(
					and(
						eq(denteTelegramBotConfigs.organizationId, params.organizationId),
						eq(denteTelegramBotConfigs.botConfigId, botConfigId),
						eq(denteTelegramBotConfigs.isActive, true),
					),
				)
				.limit(1);
		const [config] = externalTx
			? await loadConfig(externalTx)
			: await withTenantReadCtx(params.organizationId, loadConfig);

		if (!config || config.mode === "disabled" || !config.tokenSecretRef) {
			return {
				ok: true,
				connected: false,
				bot: null,
			};
		}

		let maskedToken: string | null = null;
		try {
			const rawToken = TelegramTokenCrypto.resolveOperationalToken(
				config.tokenSecretRef,
				params.organizationId,
			);
			maskedToken = TelegramTokenCrypto.maskToken(rawToken);
		} catch (decryptErr: unknown) {
			logger.debug({ err: safeLogError(decryptErr), organizationId: params.organizationId }, "Fallback to masked tokenSecretRef in getBotStatus");
			maskedToken = TelegramTokenCrypto.maskToken(config.tokenSecretRef);
		}

		return {
			ok: true,
			connected: true,
			bot: {
				username: config.botUsername || config.ownBotUsername || null,
				firstName: "Telegram Bot",
				maskedToken,
				mode: config.mode,
				webhookReady: Boolean(config.webhookBaseUrl),
			},
		};
	}

	/**
	 * Отключение Telegram-бота клиники.
	 */
	static async disconnectBot(
		params: DisconnectBotParams,
		externalTx?: TenantDb,
	): Promise<DisconnectBotResult> {
		const botConfigId = params.botConfigId || "default";

		const runDisconnect = async (tx: TenantDb) =>
			tx
				.update(denteTelegramBotConfigs)
				.set({
					mode: "disabled",
					isActive: false,
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(denteTelegramBotConfigs.organizationId, params.organizationId),
						eq(denteTelegramBotConfigs.botConfigId, botConfigId),
					),
				);
		if (externalTx) {
			await runDisconnect(externalTx);
		} else {
			await withTenantWriteCtx(params.organizationId, runDisconnect);
		}

		TelegramBotInstancePool.unregisterInstance(params.organizationId, botConfigId);

		return { ok: true };
	}

	/**
	 * Тестирование подключения Telegram-бота.
	 */
	static async testBotConnection(
		params: TestBotConnectionParams,
	): Promise<TestBotConnectionResult> {
		let token = params.botToken ? params.botToken.trim() : "";

		if (!token) {
			const botConfigId = params.botConfigId || "default";
			const [config] = await withTenantReadCtx(params.organizationId, async (tx) =>
				tx
					.select({ tokenSecretRef: denteTelegramBotConfigs.tokenSecretRef })
					.from(denteTelegramBotConfigs)
					.where(
						and(
							eq(denteTelegramBotConfigs.organizationId, params.organizationId),
							eq(denteTelegramBotConfigs.botConfigId, botConfigId),
						),
					)
					.limit(1),
			);

			if (!config?.tokenSecretRef) {
				return {
					ok: false,
					error: "Ключ подключения Telegram-бота не задан. Укажите его в настройках канала.",
				};
			}

			const resolved = TelegramTokenCrypto.resolveOperationalToken(
				config.tokenSecretRef,
				params.organizationId,
			);
			token = resolved || "";
		}

		if (!token) {
			return { ok: false, error: "Не удалось расшифровать ключ подключения Telegram-бота." };
		}

		const botMe = await this.verifyBotToken(token);
		if (!botMe.ok) {
			return {
				ok: false,
				bot: botMe,
				error: botMe.error || "Не удалось проверить статус бота в Telegram.",
			};
		}

		const webhookInfo = await this.getWebhookInfo(token);

		return {
			ok: true,
			bot: botMe,
			webhook: webhookInfo,
		};
	}
}
