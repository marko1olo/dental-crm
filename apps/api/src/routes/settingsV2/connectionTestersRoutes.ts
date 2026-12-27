import type { ConnectionTestResult } from "@dental/shared";
import { and, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineStreamRoute, defineTenantQuery } from "../../core/routeFactories.js";
import { clinicEncryptedSecrets, clinicSettingsV2 } from "../../db/schema/settingsV2.js";
import {
	denteMaxBotConfigs,
	denteTelegramAccountConfigs,
	denteTelegramBotConfigs,
	denteVkBotConfigs,
	denteVkUserAccounts,
	denteWhatsappBotConfigs,
} from "../../db/schema.js";
import type { TenantDb } from "../../db/client.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { OmnichannelTokenVault } from "../../services/bots/OmnichannelTokenVault.js";
import { resolveOperationalVaultSecret } from "../../services/settings/clinicSecretVaultService.js";
import {
	loadRfVpbxClinicContextInTx,
	RfVpbxConfigError,
	rfVpbxProviderSchema,
	type ResolvedClinicRfVpbxContext,
	type VpbxHttpTransportOptions,
} from "../../services/telephony/providers/index.js";
import {
	runBackupStorageTester,
	runCloudRelayTester,
	runKktTester,
	runPrinterTester,
	runRadiologyBridgeTester,
} from "./testers/hardwareAndStorageTesters.js";
import {
	runAcquiringTester,
	runAiVoiceTester,
	runDadataTester,
	runMessengersTester,
	runTelephonyTester,
} from "./testers/networkIntegrationTesters.js";
import {
	resolveTesterDescriptor,
	TESTER_DESCRIPTORS,
	type CanonicalTesterTarget,
	type MessengerFallbackConfig,
	type TesterCandidateOverrides,
	type TesterExecutionContext,
} from "./testers/testerUtils.js";

const logger = createApiLogger("connectionTestersRoutes");

function safeResolveOmnichannelToken(
	raw: string | null | undefined,
	organizationId: string,
	channelLabel: string,
): { ok: true; token: string | null } | { ok: false; reasonRu: string } {
	if (!raw || !raw.trim()) {
		return { ok: true, token: null };
	}
	try {
		return { ok: true, token: OmnichannelTokenVault.resolveToken(raw, organizationId) };
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err), organizationId, channelLabel },
			"[connectionTestersRoutes] Token decryption failed during messenger probe",
		);
		return {
			ok: false,
			reasonRu: `Не удалось расшифровать токен канала ${channelLabel}. Пересохраните токен в настройках.`,
		};
	}
}

async function loadMessengerFallbackConfig(
	tx: TenantDb,
	organizationId: string,
	rawTarget: string,
	requestedChannel: string | undefined,
): Promise<MessengerFallbackConfig> {
	const raw = rawTarget.trim().toLowerCase();
	const channel = requestedChannel?.trim().toLowerCase();
	const isAll = raw === "messengers" && !channel;
	const wantTgBot = isAll || raw === "messenger_telegram" || channel === "telegram" || channel === "tg_bot";
	const wantTgAccount = raw === "messenger_tg_account" || channel === "tg_account";
	const wantVkGroup = isAll || raw === "messenger_vk" || channel === "vk" || channel === "vk_group";
	const wantVkAccount = raw === "messenger_vk_account" || channel === "vk_account";
	const wantWaPhone = isAll || raw === "messenger_wa_phone" || raw === "messenger_whatsapp" || channel === "wa_phone" || channel === "whatsapp";
	const wantWaWaba = isAll || raw === "messenger_wa_waba" || raw === "messenger_whatsapp" || channel === "wa_waba" || channel === "whatsapp";
	const wantMax = isAll || raw === "messenger_max" || channel === "max" || channel === "max_bot";

	const out: {
		telegramBot?: MessengerFallbackConfig["telegramBot"];
		telegramAccount?: MessengerFallbackConfig["telegramAccount"];
		vkGroup?: MessengerFallbackConfig["vkGroup"];
		vkAccount?: MessengerFallbackConfig["vkAccount"];
		whatsappPhone?: MessengerFallbackConfig["whatsappPhone"];
		whatsappWaba?: MessengerFallbackConfig["whatsappWaba"];
		maxBot?: MessengerFallbackConfig["maxBot"];
	} = {};

	if (wantTgBot) {
		const rows = await tx
			.select()
			.from(denteTelegramBotConfigs)
			.where(eq(denteTelegramBotConfigs.organizationId, organizationId));
		const cfg = rows.find((c) => c.botConfigId !== "tg_account" && c.botConfigId !== "account") ?? rows[0];
		if (cfg && cfg.mode !== "disabled" && cfg.tokenSecretRef) {
			const resolved = safeResolveOmnichannelToken(cfg.tokenSecretRef, organizationId, "Telegram");
			if (!resolved.ok) {
				out.telegramBot = { kind: "error", reasonRu: resolved.reasonRu };
			} else if (resolved.token) {
				out.telegramBot = { kind: "ok", token: resolved.token };
			}
		}
	}

	if (wantTgAccount) {
		const [acc] = await tx
			.select()
			.from(denteTelegramAccountConfigs)
			.where(eq(denteTelegramAccountConfigs.organizationId, organizationId))
			.limit(1);
		if (!acc || !acc.isActive || !acc.sessionStringEncrypted) {
			out.telegramAccount = {
				kind: "unconfigured",
				reasonRu:
					"Личный аккаунт Telegram не подключен. Для MTProto-подключения требуются TELEGRAM_API_ID и TELEGRAM_API_HASH.",
			};
		} else if (!process.env.TELEGRAM_API_ID?.trim() || !process.env.TELEGRAM_API_HASH?.trim()) {
			out.telegramAccount = {
				kind: "error",
				reasonRu:
					"MTProto-шлюз не настроен на сервере (отсутствуют TELEGRAM_API_ID / TELEGRAM_API_HASH).",
			};
		} else {
			out.telegramAccount = {
				kind: "error",
				reasonRu: "Живая проверка MTProto-сессии недоступна без активного MTProto-клиента.",
			};
		}
	}

	if (wantVkGroup) {
		const rows = await tx
			.select()
			.from(denteVkBotConfigs)
			.where(eq(denteVkBotConfigs.organizationId, organizationId));
		const cfg = rows.find((c) => c.botConfigId !== "vk_account" && c.botConfigId !== "account") ?? rows[0];
		if (cfg && cfg.groupId && (cfg.tokenSecretRef || cfg.groupToken)) {
			const resolved = safeResolveOmnichannelToken(
				cfg.tokenSecretRef || cfg.groupToken,
				organizationId,
				"ВКонтакте",
			);
			if (!resolved.ok) {
				out.vkGroup = { kind: "error", reasonRu: resolved.reasonRu };
			} else if (resolved.token) {
				out.vkGroup = { kind: "ok", token: resolved.token, groupId: cfg.groupId };
			}
		}
	}

	if (wantVkAccount) {
		const [acc] = await tx
			.select()
			.from(denteVkUserAccounts)
			.where(eq(denteVkUserAccounts.organizationId, organizationId))
			.limit(1);
		if (!acc || !acc.isActive || (!acc.accessToken && !acc.tokenSecretRef)) {
			out.vkAccount = {
				kind: "unconfigured",
				reasonRu:
					"Канал VK Аккаунт еще не настроен. Нажмите «Настроить», чтобы ввести токен или отсканировать QR.",
			};
		} else {
			const resolved = safeResolveOmnichannelToken(
				acc.tokenSecretRef || acc.accessToken,
				organizationId,
				"VK Аккаунт",
			);
			if (!resolved.ok) {
				out.vkAccount = { kind: "error", reasonRu: resolved.reasonRu };
			} else if (!resolved.token) {
				out.vkAccount = {
					kind: "unconfigured",
					reasonRu: "Токен личного аккаунта ВКонтакте не задан.",
				};
			} else {
				out.vkAccount = { kind: "ok", token: resolved.token, vkUserId: acc.vkUserId };
			}
		}
	}

	if (wantWaPhone || wantWaWaba) {
		const rows = await tx
			.select()
			.from(denteWhatsappBotConfigs)
			.where(eq(denteWhatsappBotConfigs.organizationId, organizationId));
		if (wantWaPhone) {
			const waPhone = rows.find((c) => c.provider === "green_api" || Boolean(c.greenApiInstanceId));
			if (waPhone && waPhone.greenApiInstanceId && (waPhone.greenApiToken || waPhone.tokenSecretRef)) {
				const resolved = safeResolveOmnichannelToken(
					waPhone.greenApiToken || waPhone.tokenSecretRef,
					organizationId,
					"WhatsApp",
				);
				if (!resolved.ok) {
					out.whatsappPhone = { kind: "error", reasonRu: resolved.reasonRu };
				} else if (resolved.token) {
					out.whatsappPhone = {
						kind: "ok",
						instanceId: waPhone.greenApiInstanceId,
						token: resolved.token,
					};
				}
			}
		}
		if (wantWaWaba) {
			const waWaba =
				rows.find((c) => c.provider === "cloud_api" || (!c.greenApiInstanceId && Boolean(c.phoneNumberId))) ??
				rows[0];
			if (
				waWaba &&
				waWaba.provider !== "green_api" &&
				waWaba.phoneNumberId &&
				(waWaba.accessToken || waWaba.tokenSecretRef)
			) {
				const resolved = safeResolveOmnichannelToken(
					waWaba.accessToken || waWaba.tokenSecretRef,
					organizationId,
					"WhatsApp",
				);
				if (!resolved.ok) {
					out.whatsappWaba = { kind: "error", reasonRu: resolved.reasonRu };
				} else if (resolved.token) {
					out.whatsappWaba = {
						kind: "ok",
						phoneNumberId: waWaba.phoneNumberId,
						token: resolved.token,
					};
				}
			}
		}
	}

	if (wantMax) {
		const [cfg] = await tx
			.select()
			.from(denteMaxBotConfigs)
			.where(eq(denteMaxBotConfigs.organizationId, organizationId))
			.limit(1);
		if (cfg && (cfg.maxBotToken || cfg.tokenSecretRef)) {
			const resolved = safeResolveOmnichannelToken(
				cfg.maxBotToken || cfg.tokenSecretRef,
				organizationId,
				"MAX",
			);
			if (!resolved.ok) {
				out.maxBot = { kind: "error", reasonRu: resolved.reasonRu };
			} else if (resolved.token) {
				out.maxBot = { kind: "ok", token: resolved.token };
			}
		}
	}

	return out;
}

const targetParamsSchema = z
	.object({
		target: z.string().trim().min(1).max(64),
	})
	.strict();

const testerOverrideBodySchema = z
	.object({
		host: z.string().trim().max(160).optional(),
		port: z.number().int().min(1).max(65535).optional(),
		endpointUrl: z.string().trim().max(500).optional(),
		path: z.string().trim().max(500).optional(),
		provider: z.string().trim().max(64).optional(),
		transport: z.string().trim().max(32).optional(),
		apiKey: z.string().max(500).optional(),
		channel: z.string().trim().max(32).optional(),
		deviceName: z.string().trim().max(200).optional(),
	})
	.strict()
	.optional();

const RELEVANT_SETTING_KEYS = [
	"hardware.kkt.driver_vendor",
	"hardware.kkt.connection_transport",
	"hardware.kkt.endpoint_address",
	"hardware.printer.a4_device_name",
	"hardware.imaging.rvg_hot_folder_path",
	"integrations.sms.provider",
	"integrations.telephony.provider",
	"integrations.telephony.megafon.api_url",
	"integrations.telephony.megafon.default_extension",
	"integrations.telephony.beeline.base_url",
	"integrations.telephony.beeline.default_abonent_id",
	"integrations.telephony.mts_exolve.base_url",
	"integrations.telephony.mts_exolve.default_source",
	"integrations.telephony.sipuni.user_id",
	"integrations.telephony.sipuni.base_url",
	"integrations.telephony.sipuni.default_sip_number",
	"integrations.telephony.rostelecom.client_id",
	"integrations.telephony.rostelecom.domain",
	"integrations.telephony.rostelecom.base_url",
	"integrations.telephony.rostelecom.default_pin",
	"ai.privacy.compliance_mode",
	"ai.llm.provider",
	"ai.voice.stt_provider",
	"data.backup.local_vault_directory",
	"data.backup.cloud_target",
	"data.backup.s3_endpoint_url",
	"data.backup.s3_bucket",
	"system.it.cloud_relay_enabled",
] as const;

export interface ConnectionTestersRouteDeps {
	readonly fetchFn?: typeof fetch | undefined;
	readonly vpbxTransport?: VpbxHttpTransportOptions | undefined;
}

async function executeTargetTester(
	canonical: CanonicalTesterTarget,
	ctx: TesterExecutionContext,
): Promise<ConnectionTestResult> {
	switch (canonical) {
		case "kkt":
			return runKktTester(ctx);
		case "printer":
			return runPrinterTester(ctx);
		case "radiology_bridge":
			return runRadiologyBridgeTester(ctx);
		case "messengers":
			return runMessengersTester(ctx);
		case "telephony":
			return runTelephonyTester(ctx);
		case "acquiring":
			return runAcquiringTester(ctx);
		case "ai_voice":
			return runAiVoiceTester(ctx);
		case "dadata":
			return runDadataTester(ctx);
		case "backup_storage":
			return runBackupStorageTester(ctx);
		case "cloud_relay":
			return runCloudRelayTester(ctx);
	}
}

export function createConnectionTestersRoutes(
	deps: ConnectionTestersRouteDeps = {},
): (app: FastifyInstance) => void {
	const fetchFn = deps.fetchFn ?? globalThis.fetch;

	return function registerRoutes(app: FastifyInstance): void {
		defineTenantQuery(app, {
			method: "GET",
			path: "/api/settings/v2/test-connection",
			permission: {
				anyOf: ["settings.read", "workstation.read", "system.it_admin"],
			},
			authOptions: {
				allowClinicTokenWithoutStaff: true,
			},
			handler: async ({ tx, organizationId }) => {
				const secretStatusRows = await tx
					.select({
						secretKey: clinicEncryptedSecrets.secretKey,
						lastVerifiedAt: clinicEncryptedSecrets.lastVerifiedAt,
						lastVerifyOk: clinicEncryptedSecrets.lastVerifyOk,
						lastVerifyMessage: clinicEncryptedSecrets.lastVerifyMessage,
					})
					.from(clinicEncryptedSecrets)
					.where(eq(clinicEncryptedSecrets.organizationId, organizationId));

				const statusByKey = new Map(
					secretStatusRows.map((row) => [row.secretKey, row] as const),
				);

				const targets = TESTER_DESCRIPTORS.map((desc) => {
					const matchedStatuses = desc.secretKeys
						.map((key) => statusByKey.get(key))
						.filter((row): row is NonNullable<typeof row> => Boolean(row));
					const latestVerified = matchedStatuses
						.filter((row) => row.lastVerifiedAt !== null)
						.sort(
							(a, b) =>
								(b.lastVerifiedAt?.getTime() ?? 0) -
								(a.lastVerifiedAt?.getTime() ?? 0),
						)[0];

					return {
						target: desc.target,
						titleRu: desc.titleRu,
						aliases: desc.aliases,
						hasStoredSecrets: matchedStatuses.length > 0,
						lastVerifiedAt: latestVerified?.lastVerifiedAt
							? latestVerified.lastVerifiedAt.toISOString()
							: null,
						lastVerifyOk: latestVerified?.lastVerifyOk ?? null,
						lastVerifyMessage: latestVerified?.lastVerifyMessage ?? null,
					};
				});

				return { ok: true, targets };
			},
		});

		defineStreamRoute(app, {
			method: "POST",
			path: "/api/settings/v2/test-connection/:target",
			permission: {
				anyOf: ["settings.write", "workstation.write", "system.it_admin"],
			},
			authOptions: {
				allowClinicTokenWithoutStaff: true,
			},
			handler: async ({
				organizationId,
				runReadTx,
				runWriteTx,
				request,
				reply,
			}) => {
				if (!organizationId) {
					return reply.code(401).send({
						ok: false,
						error: "AuthRequired",
						message: "Требуется авторизация клиники.",
					});
				}

				const parsedParams = targetParamsSchema.safeParse(request.params ?? {});
				if (!parsedParams.success) {
					return reply.code(400).send({
						ok: false,
						error: "ValidationError",
						message: "Некорректный идентификатор проверяемой интеграции.",
					});
				}

				const descriptor = resolveTesterDescriptor(parsedParams.data.target);
				if (!descriptor) {
					return reply.code(404).send({
						ok: false,
						error: "UnknownTesterTarget",
						message: `Тестер подключения «${parsedParams.data.target}» не зарегистрирован.`,
						availableTargets: TESTER_DESCRIPTORS.map((d) => d.target),
					});
				}

				const rawBody =
					typeof request.body === "object" &&
					request.body !== null &&
					!Array.isArray(request.body) &&
					Object.keys(request.body).length > 0
						? request.body
						: undefined;
				const parsedBody = testerOverrideBodySchema.safeParse(rawBody);
				if (!parsedBody.success) {
					return reply.code(400).send({
						ok: false,
						error: "ValidationError",
						message: "Некорректные параметры проверки подключения.",
						issues: parsedBody.error.issues,
					});
				}
				const overrides: TesterCandidateOverrides = parsedBody.data ?? {};

				// 1. Short READ ONLY TX: resolve settings & vault secrets before external I/O
				const { settingsMap, secretsMap, messengerFallback, vpbxContext } = await runReadTx(async (tx) => {
					const sRows = await tx
						.select({
							scopeType: clinicSettingsV2.scopeType,
							settingKey: clinicSettingsV2.settingKey,
							valueJson: clinicSettingsV2.valueJson,
						})
						.from(clinicSettingsV2)
						.where(
							and(
								eq(clinicSettingsV2.organizationId, organizationId),
								inArray(clinicSettingsV2.settingKey, [...RELEVANT_SETTING_KEYS]),
							),
						);

					const sMap = new Map<string, unknown>();
					for (const scope of ["org", "branch", "workstation", "user"] as const) {
						for (const row of sRows) {
							if (row.scopeType === scope) {
								sMap.set(row.settingKey, row.valueJson);
							}
						}
					}

					const secMap = new Map<string, string>();
					for (const key of descriptor.secretKeys) {
						const resolved = await resolveOperationalVaultSecret(
							organizationId,
							key,
							{ tx },
						);
						if (resolved?.plaintext) {
							secMap.set(key, resolved.plaintext);
						}
					}

					const fallback =
						descriptor.target === "messengers"
							? await loadMessengerFallbackConfig(
									tx,
									organizationId,
									parsedParams.data.target,
									overrides.channel,
								)
							: undefined;

					let loadedVpbx: ResolvedClinicRfVpbxContext | undefined;
					if (descriptor.target === "telephony") {
						const effectiveProvider = (
							overrides.provider ??
							(typeof sMap.get("integrations.telephony.provider") === "string"
								? String(sMap.get("integrations.telephony.provider"))
								: "")
						)
							.trim()
							.toLowerCase();
						const parsedVpbx = rfVpbxProviderSchema.safeParse(effectiveProvider);
						if (parsedVpbx.success) {
							try {
								loadedVpbx = await loadRfVpbxClinicContextInTx(
									tx,
									organizationId,
									parsedVpbx.data,
									{
										transport: deps.vpbxTransport,
										allowEnvSecretFallback: false,
									},
								);
							} catch (err: unknown) {
								if (!(err instanceof RfVpbxConfigError)) {
									throw err;
								}
								logger.debug(
									{ organizationId, provider: parsedVpbx.data, err: safeLogError(err) },
									"[connectionTestersRoutes] VPBX context incomplete; deferring to tester override/not_configured check",
								);
							}
						}
					}

					return {
						settingsMap: sMap,
						secretsMap: secMap,
						messengerFallback: fallback,
						vpbxContext: loadedVpbx,
					};
				});

				// 2. External I/O strictly OUTSIDE open PG transactions (AbortSignal.timeout(5000))
				const result = await executeTargetTester(descriptor.target, {
					organizationId,
					canonicalTarget: descriptor.target,
					rawTarget: parsedParams.data.target,
					settings: settingsMap,
					secrets: secretsMap,
					overrides,
					fetchFn,
					...(messengerFallback !== undefined ? { messengerFallback } : {}),
					...(vpbxContext !== undefined ? { vpbxContext } : {}),
					...(deps.vpbxTransport !== undefined ? { vpbxTransport: deps.vpbxTransport } : {}),
				});

				// 3. Short WRITE TX: stamp lastVerifiedAt on vault secrets for this target if stored
				if (descriptor.secretKeys.length > 0) {
					await runWriteTx(async (tx) => {
						await tx
							.update(clinicEncryptedSecrets)
							.set({
								lastVerifiedAt: new Date(result.checkedAt),
								lastVerifyOk: result.ok,
								lastVerifyMessage: result.summaryRu.slice(0, 300),
								updatedAt: new Date(),
							})
							.where(
								and(
									eq(clinicEncryptedSecrets.organizationId, organizationId),
									inArray(
										clinicEncryptedSecrets.secretKey,
										[...descriptor.secretKeys],
									),
								),
							);
					});
				}

				return reply.code(200).send(result);
			},
		});
	};
}

export const registerConnectionTestersRoutes = createConnectionTestersRoutes();
