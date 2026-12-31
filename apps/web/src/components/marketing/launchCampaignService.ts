/**
 * launchCampaignService.ts — Canonical Communications Campaign Launch Service.
 * Connects marketing promotions directly to real PostgreSQL 18 campaign routes.
 * Enforces 152-FZ / 38-FZ consent verification and audience deduplication.
 */

import { generateUuidV7 } from "@dental/shared";
import { addCalendarMonthsInClinicTz, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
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

/**
 * Computes the calendar cutoff exactly 6 calendar months prior in clinicTimezone
 * (e.g. 2025-08-31 -> 2025-02-28, 2024-08-31 -> 2024-02-29), replacing 180*86400s drift.
 */
export function computeSixMonthsAgoDate(
	now: Date | string | number = new Date(),
	clinicTimezone?: string | null,
): Date {
	const tz = resolveClinicTimeZone(clinicTimezone);
	const base = now instanceof Date ? now : new Date(now);
	const validBase = Number.isNaN(base.getTime()) ? new Date() : base;
	return addCalendarMonthsInClinicTz(validBase, -6, tz);
}

export async function launchMarketingCampaign(params: {
	readonly promo: MarketingPromo;
	readonly channel: MessageChannel;
	readonly segmentId: string;
	readonly consentOnly: boolean;
	readonly mutationHeaders: Record<string, string>;
	readonly idempotencyKeys?: LaunchCampaignIdempotencyKeys | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly now?: Date | string | number | undefined;
}): Promise<LaunchCampaignResult> {
	const {
		promo,
		channel,
		segmentId,
		consentOnly,
		mutationHeaders,
		idempotencyKeys,
		clinicTimezone,
		now,
	} = params;

	let criteria: Record<string, unknown> = { status: "active" };
	if (segmentId === "no_visit_6m" || segmentId === "missed_hygiene") {
		const sixMonthsAgo = computeSixMonthsAgoDate(now, clinicTimezone).toISOString();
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
