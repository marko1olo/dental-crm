/**
 * patientContactThrottle.ts — Приоритетный троттлинг P0..P3, Anti-Cold-Spam Gate
 * и человеческий джиттер 4–14 сек для P2/P3.
 */

import { randomInt } from "node:crypto";
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import type { CommunicationPriorityTier } from "@dental/shared";
import type { TenantDb } from "../../../db/rls.js";
import { communicationOutbox } from "../../../db/schema.js";
import type { CommunicationConsentScope } from "../../communications/channelRouter.js";

export interface ThrottleEvaluationResult {
	readonly allowed: boolean;
	readonly reason?: string | undefined;
	readonly marketingSentLast7Days: number;
	readonly sentLast24Hours: number;
}

export function computeHumanJitterMs(
	priorityTier: CommunicationPriorityTier,
): number {
	if (priorityTier === "P0" || priorityTier === "P1") {
		return 0;
	}
	// 4 000 .. 14 000 ms
	return 4_000 + randomInt(10_001);
}

export async function evaluatePatientContactThrottle(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly patientId: string;
		readonly priorityTier: CommunicationPriorityTier;
		readonly scope: CommunicationConsentScope;
		readonly maxMarketingPerWeek: number;
		readonly dailyLimit: number;
		readonly now: Date;
	},
): Promise<ThrottleEvaluationResult> {
	// P0 (горящие слоты, экстренная пост-оп, ответ на СТОП/СТАРТ) не тормозятся квотами P2/P3
	if (params.priorityTier === "P0") {
		return {
			allowed: true,
			marketingSentLast7Days: 0,
			sentLast24Hours: 0,
		};
	}

	const since7Days = new Date(params.now.getTime() - 7 * 24 * 60 * 60 * 1000);
	const since24Hours = new Date(params.now.getTime() - 24 * 60 * 60 * 1000);

	const recentRows = await tx
		.select({
			scope: communicationOutbox.scope,
			priorityTier: communicationOutbox.priorityTier,
			createdAt: communicationOutbox.createdAt,
			status: communicationOutbox.status,
		})
		.from(communicationOutbox)
		.where(
			and(
				eq(communicationOutbox.organizationId, params.organizationId),
				eq(communicationOutbox.patientId, params.patientId),
				gte(communicationOutbox.createdAt, since7Days),
				inArray(communicationOutbox.status, ["queued", "sending", "sent", "delivered"]),
			),
		);

	const marketingSentLast7Days = recentRows.filter(
		(r) => r.scope === "marketing" || r.priorityTier === "P2" || r.priorityTier === "P3",
	).length;

	const sentLast24Hours = recentRows.filter(
		(r) => r.createdAt >= since24Hours && r.priorityTier !== "P0",
	).length;

	if (params.priorityTier === "P1") {
		const effectiveDailyCap = Math.max(1, params.dailyLimit);
		if (sentLast24Hours >= effectiveDailyCap) {
			return {
				allowed: false,
				reason: `Достигнут суточный лимит сообщений пациенту (${sentLast24Hours}/${effectiveDailyCap}).`,
				marketingSentLast7Days,
				sentLast24Hours,
			};
		}
		return { allowed: true, marketingSentLast7Days, sentLast24Hours };
	}

	// P2 / P3: строгий недельный анти-спам лимит маркетинга
	const weeklyCap = Math.max(0, params.maxMarketingPerWeek);
	if (marketingSentLast7Days >= weeklyCap) {
		return {
			allowed: false,
			reason: `Anti-Cold-Spam Gate: лимит маркетинговых касаний за 7 дней (${marketingSentLast7Days}/${weeklyCap}).`,
			marketingSentLast7Days,
			sentLast24Hours,
		};
	}

	// Не ставим второй маркетинг, если за последние 24ч уже было касание (P2/P3)
	const marketingLast24h = recentRows.filter(
		(r) =>
			r.createdAt >= since24Hours &&
			(r.scope === "marketing" || r.priorityTier === "P2" || r.priorityTier === "P3"),
	).length;
	if (marketingLast24h > 0) {
		return {
			allowed: false,
			reason: "Anti-Cold-Spam Gate: не более одного маркетингового касания в сутки.",
			marketingSentLast7Days,
			sentLast24Hours,
		};
	}

	return { allowed: true, marketingSentLast7Days, sentLast24Hours };
}
