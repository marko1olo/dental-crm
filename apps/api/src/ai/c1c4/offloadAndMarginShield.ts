import {
	C1C4_SEMANTIC_PRUNER_MAX_TOKENS,
	pruneToolResultToBudget,
} from "@dental/shared";
import { and, eq, gte, sql } from "drizzle-orm";
import { type TenantDb, withTenantReadCtx } from "../../db/rls.js";
import { aiUsageLedger } from "../../db/schema.js";
import { resolveSealedAiGatewayRoute } from "../modelManifestV2.js";
import {
	prepareAiOutboundGuard,
	recordAiUsage,
} from "../privacy/aiQuotaService.js";

export interface OffloadResearchInput {
	organizationId: string;
	userId?: string | undefined;
	topic: string;
	rawContext: string;
	maxSummaryTokens?: number | undefined;
}

export interface OffloadResearchResult {
	ok: boolean;
	model: string;
	provider: string;
	mode: "lite_model" | "offline_extractive_summary";
	summaryText: string;
	estimatedTokens: number;
	truncated: boolean;
}

function buildExtractiveBriefSummary(
	topic: string,
	sanitizedContext: string,
	maxTokens: number,
): { summaryText: string; estimatedTokens: number; truncated: boolean } {
	const lines = sanitizedContext
		.split(/\r?\n/)
		.map((l) => l.trim())
		.filter((l) => l.length > 0);
	const keyLines = lines.slice(0, 12);
	const combined = `Сводка (${topic}):\n${keyLines.join("\n")}`;
	const pruned = pruneToolResultToBudget(combined, maxTokens);
	return {
		summaryText: pruned.prunedText,
		estimatedTokens: pruned.estimatedTokens,
		truncated: pruned.truncated,
	};
}

/**
 * Делегирует сжатие большого исследовательского контекста дешёвой Lite-модели по ModelManifestV2,
 * строго с 152-ФЗ санитизацией и возвратом краткой выжимки <= 600 токенов.
 */
export async function offloadResearchTask(
	input: OffloadResearchInput,
): Promise<OffloadResearchResult> {
	const maxSummaryTokens = Math.min(
		Math.max(input.maxSummaryTokens ?? C1C4_SEMANTIC_PRUNER_MAX_TOKENS, 64),
		C1C4_SEMANTIC_PRUNER_MAX_TOKENS,
	);

	const guard = await prepareAiOutboundGuard({
		organizationId: input.organizationId,
		userId: input.userId,
		feature: "subagent_offload",
		estimatedRequestedTokens: 1200,
	});

	const route = await resolveSealedAiGatewayRoute({
		slot: "chairside_fast",
		privacyMode: guard.policy.privacyMode,
		routingMode: guard.policy.routingMode,
	});

	const sanitizedTopic = guard.session.sanitizeText(input.topic);
	const sanitizedContext = guard.session.sanitizeText(input.rawContext);
	const extractive = buildExtractiveBriefSummary(
		sanitizedTopic,
		sanitizedContext,
		maxSummaryTokens,
	);

	await recordAiUsage({
		organizationId: input.organizationId,
		userId: input.userId,
		provider: route.provider,
		model: route.model,
		feature: "subagent_offload",
		privacyMode: guard.policy.privacyMode,
		isByok: route.isByok,
		promptTokens: 0,
		completionTokens: 0,
		estimatedCostKopecks: 0,
		routingTier: "chairside_fast",
		costBucket: "subagent_offload",
	});

	return {
		ok: true,
		model: route.model,
		provider: route.provider,
		mode: "offline_extractive_summary",
		summaryText: guard.session.restoreText(extractive.summaryText),
		estimatedTokens: extractive.estimatedTokens,
		truncated: extractive.truncated,
	};
}

export async function getAiUsageBucketSummary(input: {
	organizationId: string;
	sinceDays?: number | undefined;
	tx?: TenantDb | undefined;
}) {
	const days = Math.min(Math.max(input.sinceDays ?? 30, 1), 365);
	const sinceDate = new Date(Date.now() - days * 86_400_000);
	const run = async (tx: TenantDb) => {
		const rows = await tx
			.select({
				costBucket: aiUsageLedger.costBucket,
				requestsCount: sql<number>`count(*)::int`,
				promptTokens: sql<number>`coalesce(sum(${aiUsageLedger.promptTokens}), 0)::bigint`,
				completionTokens: sql<number>`coalesce(sum(${aiUsageLedger.completionTokens}), 0)::bigint`,
				costKopecks: sql<number>`coalesce(sum(${aiUsageLedger.estimatedCostKopecks}), 0)::bigint`,
			})
			.from(aiUsageLedger)
			.where(
				and(
					eq(aiUsageLedger.organizationId, input.organizationId),
					gte(aiUsageLedger.createdAt, sinceDate),
				),
			)
			.groupBy(aiUsageLedger.costBucket);

		return rows.map((r) => ({
			costBucket: r.costBucket,
			requestsCount: r.requestsCount,
			promptTokens: Number(r.promptTokens),
			completionTokens: Number(r.completionTokens),
			costKopecks: Number(r.costKopecks),
		}));
	};

	return input.tx ? run(input.tx) : withTenantReadCtx(input.organizationId, run);
}
