import type {
	Dashboard,
	DenteTelegramBotStatus,
	DenteTelegramChatLinkListResponse,
	DenteTelegramLinkCodeListResponse,
	DenteTelegramOutboxResponse,
} from "@dental/shared";
import type { TelegramFeaturePlan } from "../../AppHelpers.js";
import {
	fetchTelegramChatLinksApi,
	fetchTelegramControlPlaneStatusApi,
	fetchTelegramFeaturePlanApi,
	fetchTelegramLinkCodesApi,
	fetchTelegramOutboxApi,
	updateTelegramSettingsApi,
} from "../../services/telegramApi.js";
import type {
	TelegramOutboxStatusFilter,
	TelegramOutboxTemplateFilter,
} from "../../utils/TelegramHelpers.js";

/**
 * Управление состоянием вебхуков, эндпоинтов и формированием параметров запросов.
 */
export function buildTelegramStatusEndpoint(
	dashboard: Dashboard | null | undefined,
	telegramModeDraft: string,
	telegramBotConfigId: string,
): string {
	const organizationId = dashboard?.clinicSettings?.profile?.organizationId?.trim();
	const botConfigId = telegramBotConfigId.trim();
	if (
		telegramModeDraft === "clinic_owned_bot" &&
		organizationId &&
		botConfigId
	) {
		return `/api/telegram/status/${encodeURIComponent(organizationId)}/${encodeURIComponent(botConfigId)}`;
	}

	return "/api/telegram/status";
}

export function appendTelegramRuntimeScopeParams(
	params: URLSearchParams,
	dashboard: Dashboard | null | undefined,
	telegramModeDraft: string,
	telegramBotConfigId: string,
): URLSearchParams {
	const organizationId = dashboard?.clinicSettings?.profile?.organizationId?.trim();
	const botConfigId = telegramBotConfigId.trim();
	if (
		telegramModeDraft === "clinic_owned_bot" &&
		organizationId &&
		botConfigId
	) {
		params.set("botConfigId", botConfigId);
		params.set("organizationId", organizationId);
	}
	return params;
}

export function buildTelegramOutboxRequestParams(
	statusFilter: TelegramOutboxStatusFilter,
	templateFilter: TelegramOutboxTemplateFilter,
	cursor: string | null | undefined,
	dashboard: Dashboard | null | undefined,
	telegramModeDraft: string,
	telegramBotConfigId: string,
): URLSearchParams {
	const params = new URLSearchParams();
	params.set("limit", "80");
	if (cursor) params.set("cursor", cursor);
	if (statusFilter !== "all") params.set("status", statusFilter);
	if (templateFilter !== "all") params.set("templateKind", templateFilter);
	appendTelegramRuntimeScopeParams(params, dashboard, telegramModeDraft, telegramBotConfigId);
	return params;
}

export function buildTelegramLinkCodeLedgerRequestParams(
	cursor: string | null | undefined,
	dashboard: Dashboard | null | undefined,
	telegramModeDraft: string,
	telegramBotConfigId: string,
): URLSearchParams {
	const params = new URLSearchParams();
	params.set("limit", "8");
	if (cursor) params.set("cursor", cursor);
	appendTelegramRuntimeScopeParams(params, dashboard, telegramModeDraft, telegramBotConfigId);
	return params;
}

export function buildTelegramChatLinkLedgerRequestParams(
	cursor: string | null | undefined,
	dashboard: Dashboard | null | undefined,
	telegramModeDraft: string,
	telegramBotConfigId: string,
): URLSearchParams {
	const params = new URLSearchParams();
	params.set("limit", "8");
	if (cursor) params.set("cursor", cursor);
	appendTelegramRuntimeScopeParams(params, dashboard, telegramModeDraft, telegramBotConfigId);
	return params;
}

export interface TelegramControlPlaneBundle {
	status: DenteTelegramBotStatus;
	featurePlan: TelegramFeaturePlan;
	outbox: DenteTelegramOutboxResponse;
	linkCodeLedger: DenteTelegramLinkCodeListResponse;
	chatLinkLedger: DenteTelegramChatLinkListResponse;
}

export async function fetchTelegramControlPlaneBundle(
	statusUrl: string,
	headers: Record<string, string>,
	outboxParams: URLSearchParams,
	linkCodeParams: URLSearchParams,
	chatLinkParams: URLSearchParams,
): Promise<TelegramControlPlaneBundle> {
	const [status, featurePlan, outbox, linkCodeLedger, chatLinkLedger] = await Promise.all([
		fetchTelegramControlPlaneStatusApi(statusUrl, headers),
		fetchTelegramFeaturePlanApi(headers),
		fetchTelegramOutboxApi(outboxParams, headers),
		fetchTelegramLinkCodesApi(linkCodeParams, headers),
		fetchTelegramChatLinksApi(chatLinkParams, headers),
	]);

	return {
		status,
		featurePlan,
		outbox,
		linkCodeLedger,
		chatLinkLedger,
	};
}

export async function putTelegramSettingsRequest(
	payload: unknown,
	headers: Record<string, string>,
): Promise<DenteTelegramBotStatus> {
	return updateTelegramSettingsApi(payload, headers);
}
