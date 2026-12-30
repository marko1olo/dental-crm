/**
 * launchCampaignService.ts — Canonical Communications Campaign Launch Service.
 * Connects marketing promotions directly to real PostgreSQL 18 campaign routes.
 * Enforces 152-FZ / 38-FZ consent verification and audience deduplication.
 */

import { generateUuidV7 } from "@dental/shared";
import { formatBotChannelLabel } from "../../lib/channelLabels";
import { clientLogger } from "../../services/logging/clientLogger";
import {
	createMarketingCampaignApi,
	createMarketingTemplateApi,
	fetchMarketingTemplatesApi,
	launchMarketingCampaignApi,
} from "../../services/marketingApi";
import type { MarketingPromo, MessageChannel } from "./marketingTypes";

export interface LaunchCampaignResult {
	readonly ok: boolean;
	readonly queued: number;
	readonly alreadyQueued: number;
	readonly matched: number;
	readonly message: string;
}

export interface LaunchCampaignIdempotencyKeys {
	readonly createTemplateKey?: string | undefined;
	readonly createCampaignKey?: string | undefined;
	readonly launchKey?: string | undefined;
}

export async function launchMarketingCampaign(params: {
	readonly promo: MarketingPromo;
	readonly channel: MessageChannel;
	readonly segmentId: string;
	readonly consentOnly: boolean;
	readonly mutationHeaders: Record<string, string>;
	readonly idempotencyKeys?: LaunchCampaignIdempotencyKeys | undefined;
}): Promise<LaunchCampaignResult> {
	const { promo, channel, segmentId, consentOnly, mutationHeaders, idempotencyKeys } = params;

	let criteria: Record<string, unknown> = { status: "active" };
	if (segmentId === "no_visit_6m" || segmentId === "missed_hygiene") {
		const sixMonthsAgo = new Date(Date.now() - 180 * 24 * 60 * 60 * 1000).toISOString();
		criteria = { status: "active", lastVisitBefore: sixMonthsAgo };
	}

	// 1. Resolve or create communication template for this channel
	let templateId: string | undefined;
	const existingTemplates = await fetchMarketingTemplatesApi({ extraHeaders: mutationHeaders });
	if (existingTemplates) {
		const existing = existingTemplates.find(
			(t) => t.title === promo.title && t.channel === channel,
		);
		if (existing) {
			templateId = existing.id;
		}
	} else {
		clientLogger.warn(
			"[launchMarketingCampaign] Не удалось получить список шаблонов, создаём новый",
			undefined,
			{ module: "Marketing" },
		);
	}

	if (!templateId) {
		const body =
			channel === "whatsapp"
				? promo.templates.whatsapp
				: channel === "telegram"
					? promo.templates.telegram
					: promo.templates.sms;

		templateId = await createMarketingTemplateApi(
			{
				title: promo.title,
				channel,
				intent: "general",
				body,
				isActive: true,
			},
			{
				extraHeaders: mutationHeaders,
				idempotencyKey: idempotencyKeys?.createTemplateKey ?? generateUuidV7(),
			},
		);
	}

	// 2. Create communication campaign record
	const campaignId = await createMarketingCampaignApi(
		{
			title: `${promo.title} · ${formatBotChannelLabel(channel)}`,
			templateId,
			scope: "marketing",
			criteria: {
				...criteria,
				consentOnly,
			},
		},
		{
			extraHeaders: mutationHeaders,
			idempotencyKey: idempotencyKeys?.createCampaignKey ?? generateUuidV7(),
		},
	);

	// 3. Launch campaign via canonical route
	const launchResult = await launchMarketingCampaignApi(campaignId, {
		extraHeaders: mutationHeaders,
		idempotencyKey: idempotencyKeys?.launchKey ?? generateUuidV7(),
	});

	return {
		ok: true,
		queued: launchResult.queued ?? 0,
		alreadyQueued: launchResult.alreadyQueued ?? 0,
		matched: launchResult.matched ?? 0,
		message: launchResult.message ?? "",
	};
}
