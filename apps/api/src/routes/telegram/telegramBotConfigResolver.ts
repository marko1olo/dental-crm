import { resolveSingleOrganizationId } from "../../security/publicTokenResolver.js";
import type { DenteTelegramBotSettings } from "@dental/shared";
import { clinicBotEnvConfigFor, clinicBotEnvConfigForOrganization } from "./telegramEnvConfigParsers.js";
import {
	normalizedTelegramBotUsername,
	trimmedEnv,
} from "./telegramEnvUtils.js";

export interface ResolveBotTokenOptions {
	readonly allowGlobalEnvFallback?: boolean | undefined;
}

/**
 * Resolves a tenant-pinned Telegram bot token from `DENTE_TELEGRAM_CLINIC_BOTS_JSON`
 * (strictly matched by `organizationId` / `clinicId`). Never reads global env tokens.
 */
export function resolvePerOrgEnvBotToken(
	organizationId: string,
	clinicId: string | null = null,
): string | null {
	const trimmedOrgId = organizationId.trim();
	if (!trimmedOrgId) return null;
	return clinicBotEnvConfigForOrganization(trimmedOrgId, clinicId)?.botToken ?? null;
}

/**
 * Resolves a global Telegram bot token env variable ONLY when the deployment
 * is confirmed to contain exactly one organization matching `organizationId`.
 * Must be called OUTSIDE any open DB transaction (`resolveSingleOrganizationId`
 * reads `public_route_index` in its own transaction).
 */
export async function resolveSingleOrgTelegramEnvBotToken(
	organizationId: string,
	env: NodeJS.ProcessEnv = process.env,
): Promise<string | null> {
	const trimmedOrgId = organizationId.trim();
	if (!trimmedOrgId) return null;
	const envToken =
		env.DENTE_TELEGRAM_BOT_TOKEN?.trim() ||
		env.TELEGRAM_BOT_TOKEN?.trim() ||
		null;
	if (!envToken) return null;
	const singleOrg = await resolveSingleOrganizationId();
	if (singleOrg.status === "found" && singleOrg.organizationId === trimmedOrgId) {
		return envToken;
	}
	return null;
}

export function isExplicitlyPinnedTelegramEnvOrg(
	organizationId: string | null | undefined,
	env: NodeJS.ProcessEnv = process.env,
): boolean {
	const trimmedOrgId = organizationId?.trim() ?? "";
	const pinnedOrgId = env.DENTE_TELEGRAM_ORGANIZATION_ID?.trim() ?? "";
	return Boolean(trimmedOrgId && pinnedOrgId && pinnedOrgId === trimmedOrgId);
}

export function configuredSharedBotUsername(settings: DenteTelegramBotSettings): string | null {
	return normalizedTelegramBotUsername(trimmedEnv("DENTE_TELEGRAM_BOT_USERNAME") || settings.botUsername || null);
}

export function configuredClinicOwnedBotUsername(settings: DenteTelegramBotSettings): string | null {
	return normalizedTelegramBotUsername(
		clinicBotEnvConfigFor(settings)?.botUsername ||
		trimmedEnv("DENTE_TELEGRAM_OWN_BOT_USERNAME") ||
		trimmedEnv("DENTE_TELEGRAM_CLINIC_BOT_USERNAME") ||
		settings.ownBotUsername ||
		null,
	);
}

export function configuredBotUsername(settings: DenteTelegramBotSettings): string | null {
	return settings.mode === "clinic_owned_bot"
		? configuredClinicOwnedBotUsername(settings)
		: configuredSharedBotUsername(settings);
}

export function configuredSharedBotToken(
	options?: ResolveBotTokenOptions,
): string | null {
	if (!options?.allowGlobalEnvFallback) return null;
	return trimmedEnv("DENTE_TELEGRAM_BOT_TOKEN") || trimmedEnv("TELEGRAM_BOT_TOKEN");
}

export function configuredClinicOwnedBotToken(
	settings: DenteTelegramBotSettings,
	options?: ResolveBotTokenOptions,
): string | null {
	const perOrgToken = clinicBotEnvConfigFor(settings)?.botToken;
	if (perOrgToken) return perOrgToken;
	if (!options?.allowGlobalEnvFallback) return null;
	return (
		trimmedEnv("DENTE_TELEGRAM_OWN_BOT_TOKEN") ||
		trimmedEnv("DENTE_TELEGRAM_CLINIC_BOT_TOKEN")
	);
}

export function configuredBotToken(
	settings: DenteTelegramBotSettings,
	options?: ResolveBotTokenOptions,
): string | null {
	return settings.mode === "clinic_owned_bot"
		? configuredClinicOwnedBotToken(settings, options)
		: configuredSharedBotToken(options);
}

export function configuredWebhookSecret(settings: DenteTelegramBotSettings): string | null {
	if (settings.mode === "clinic_owned_bot") {
		return (
			clinicBotEnvConfigFor(settings)?.webhookSecret ||
			trimmedEnv("DENTE_TELEGRAM_OWN_WEBHOOK_SECRET") ||
			trimmedEnv("DENTE_TELEGRAM_CLINIC_WEBHOOK_SECRET") ||
			trimmedEnv("DENTE_TELEGRAM_WEBHOOK_SECRET")
		);
	}
	return trimmedEnv("DENTE_TELEGRAM_WEBHOOK_SECRET");
}

export function telegramBotConfigId(settings: DenteTelegramBotSettings, botUsername: string | null): string {
	if (settings.mode === "clinic_owned_bot") {
		return `clinic_owned_bot:${settings.organizationId}:${(botUsername ?? "unconfigured").toLowerCase()}`;
	}
	if (settings.mode === "disabled") return `disabled:${settings.organizationId}`;
	return `shared_dente_bot:${settings.organizationId}`;
}
