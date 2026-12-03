import { and, eq, gte, sql } from "drizzle-orm";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import {
	type AiPrivacyMode,
	AiPrivacySession,
	assertAiPrivacyAllowsOutbound,
	getActiveAiPrivacyContext,
	type ResolvedAiPrivacyPolicy,
	resolveClinicAiPrivacyPolicy,
	resolveCurrentOrganizationId,
} from "./aiPrivacyFirewall.js";

const logger = createApiLogger("aiQuotaService");

const DEFAULT_MONTHLY_TOKEN_BUDGET = 1_000_000;

export class AiQuotaExceededError extends Error {
	readonly code = "AI_QUOTA_EXCEEDED";
	readonly statusCode = 429;
	readonly organizationId: string;
	readonly usedTokens: number;
	readonly budgetTokens: number;

	constructor(
		organizationId: string,
		usedTokens: number,
		budgetTokens: number,
	) {
		super(
			`Исчерпана месячная квота токенов ИИ клиники (${usedTokens.toLocaleString("ru-RU")} / ${budgetTokens.toLocaleString("ru-RU")}). Подключите собственный API-ключ (BYOK) в настройках ИИ или увеличьте лимит.`,
		);
		this.name = "AiQuotaExceededError";
		this.organizationId = organizationId;
		this.usedTokens = usedTokens;
		this.budgetTokens = budgetTokens;
	}
}

export interface AiQuotaCheckResult {
	readonly allowed: boolean;
	readonly isByok: boolean;
	readonly usedTokens: number;
	readonly budgetTokens: number;
	readonly remainingTokens: number | null;
}

/**
 * Вычисляет начало текущего месяца в таймзоне клиники (IANA) без сдвигов UTC.
 */
async function resolveClinicMonthStartUtc(organizationId: string): Promise<Date> {
	const [{ withTenantReadCtx }, { clinics }] = await Promise.all([
		import("../../db/rls.js"),
		import("../../db/schema.js"),
	]);
	const timeZone = await withTenantReadCtx(organizationId, async (tx) => {
		const [row] = await tx
			.select({ timezone: clinics.timezone })
			.from(clinics)
			.where(eq(clinics.organizationId, organizationId))
			.limit(1);
		return row?.timezone?.trim() || "Europe/Moscow";
	});

	const now = new Date();
	try {
		const parts = new Intl.DateTimeFormat("en-CA", {
			timeZone,
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
			hour: "2-digit",
			minute: "2-digit",
			second: "2-digit",
			hourCycle: "h23",
		}).formatToParts(now);
		const getNum = (type: string, fallback: number): number => {
			const val = parts.find((p) => p.type === type)?.value;
			const parsed = val ? Number.parseInt(val, 10) : fallback;
			return Number.isFinite(parsed) ? parsed : fallback;
		};
		const year = getNum("year", now.getUTCFullYear());
		const month = getNum("month", now.getUTCMonth() + 1);
		const day = getNum("day", 1);
		const hour = getNum("hour", 0);
		const minute = getNum("minute", 0);
		const second = getNum("second", 0);

		const clinicWallNowMs = Date.UTC(year, month - 1, day, hour, minute, second);
		const tzOffsetMs = clinicWallNowMs - now.getTime();
		const monthStartWallMs = Date.UTC(year, month - 1, 1, 0, 0, 0);
		return new Date(monthStartWallMs - tzOffsetMs);
	} catch {
		return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0));
	}
}

export async function assertAiQuotaAvailable(
	organizationId?: string | null | undefined,
	options?:
		| {
				readonly isByok?: boolean | undefined;
				readonly estimatedRequestedTokens?: number | undefined;
		  }
		| undefined,
): Promise<AiQuotaCheckResult> {
	const resolvedOrgId = resolveCurrentOrganizationId(organizationId);
	if (!resolvedOrgId) {
		return {
			allowed: true,
			isByok: Boolean(options?.isByok),
			usedTokens: 0,
			budgetTokens: 0,
			remainingTokens: null,
		};
	}

	const [{ resolveEffectiveSettings }, { withTenantReadCtx }, { aiUsageLedger }] =
		await Promise.all([
			import("../../services/settings/clinicSettingsEngine.js"),
			import("../../db/rls.js"),
			import("../../db/schema.js"),
		]);

	const settings = await resolveEffectiveSettings(resolvedOrgId, {
		keys: ["ai.llm.routing_mode", "ai.llm.monthly_token_budget"],
	});

	const isByok =
		options?.isByok === true ||
		settings["ai.llm.routing_mode"]?.value === "custom_byok";

	const rawBudget = settings["ai.llm.monthly_token_budget"]?.value;
	const budgetTokens =
		typeof rawBudget === "number" && Number.isFinite(rawBudget) && rawBudget >= 0
			? Math.trunc(rawBudget)
			: DEFAULT_MONTHLY_TOKEN_BUDGET;

	const monthStart = await resolveClinicMonthStartUtc(resolvedOrgId);
	const usedTokens = await withTenantReadCtx(resolvedOrgId, async (tx) => {
		const [agg] = await tx
			.select({
				totalTokens: sql<number>`COALESCE(SUM(${aiUsageLedger.promptTokens} + ${aiUsageLedger.completionTokens}), 0)::int`,
			})
			.from(aiUsageLedger)
			.where(
				and(
					eq(aiUsageLedger.organizationId, resolvedOrgId),
					gte(aiUsageLedger.createdAt, monthStart),
					eq(aiUsageLedger.isByok, false),
				),
			);
		return agg?.totalTokens ?? 0;
	});

	if (isByok) {
		return {
			allowed: true,
			isByok: true,
			usedTokens,
			budgetTokens,
			remainingTokens: null,
		};
	}

	if (budgetTokens > 0) {
		const requested = Math.max(0, options?.estimatedRequestedTokens ?? 0);
		if (usedTokens >= budgetTokens || (requested > 0 && usedTokens + requested > budgetTokens)) {
			throw new AiQuotaExceededError(resolvedOrgId, usedTokens, budgetTokens);
		}
	}

	return {
		allowed: true,
		isByok: false,
		usedTokens,
		budgetTokens,
		remainingTokens: budgetTokens > 0 ? Math.max(0, budgetTokens - usedTokens) : null,
	};
}

export function estimateAiCostKopecks(params: {
	readonly promptTokens: number;
	readonly completionTokens: number;
	readonly audioSeconds?: number | undefined;
}): number {
	const promptCost = (Math.max(0, params.promptTokens) * 2) / 1000; // ~2 коп / 1k input tokens
	const completionCost = (Math.max(0, params.completionTokens) * 6) / 1000; // ~6 коп / 1k output tokens
	const audioCost = Math.max(0, params.audioSeconds ?? 0) * 1; // ~1 коп / сек STT
	return Math.max(0, Math.round(promptCost + completionCost + audioCost));
}

export interface RecordAiUsageInput {
	readonly organizationId?: string | null | undefined;
	readonly userId?: string | null | undefined;
	readonly provider: string;
	readonly model: string;
	readonly feature: string;
	readonly privacyMode: AiPrivacyMode;
	readonly isByok: boolean;
	readonly promptTokens?: number | undefined;
	readonly completionTokens?: number | undefined;
	readonly audioSeconds?: number | undefined;
	readonly estimatedCostKopecks?: number | undefined;
}

export async function recordAiUsage(input: RecordAiUsageInput): Promise<void> {
	const resolvedOrgId = resolveCurrentOrganizationId(input.organizationId);
	if (!resolvedOrgId) return;

	const promptTokens = Math.max(0, Math.trunc(input.promptTokens ?? 0));
	const completionTokens = Math.max(0, Math.trunc(input.completionTokens ?? 0));
	const audioSeconds = Math.max(0, Math.trunc(input.audioSeconds ?? 0));
	const estimatedCostKopecks =
		input.estimatedCostKopecks !== undefined
			? Math.max(0, Math.trunc(input.estimatedCostKopecks))
			: estimateAiCostKopecks({
					promptTokens,
					completionTokens,
					audioSeconds,
				});

	try {
		const [{ withTenantWriteCtx }, { aiUsageLedger }] = await Promise.all([
			import("../../db/rls.js"),
			import("../../db/schema.js"),
		]);
		await withTenantWriteCtx(resolvedOrgId, async (tx) => {
			await tx.insert(aiUsageLedger).values({
				organizationId: resolvedOrgId,
				userId: input.userId ?? null,
				provider: input.provider,
				model: input.model,
				feature: input.feature,
				privacyMode: input.privacyMode,
				isByok: input.isByok,
				promptTokens,
				completionTokens,
				audioSeconds,
				estimatedCostKopecks,
			});
		});
	} catch (err: unknown) {
		logger.warn(
			{
				err: safeLogError(err),
				organizationId: resolvedOrgId,
				provider: input.provider,
				model: input.model,
				feature: input.feature,
			},
			"[aiQuotaService] Failed to record ai_usage_ledger row",
		);
	}
}

export function inferProviderTargetForPrivacy(
	model?: string | undefined,
	baseUrl?: string | undefined,
	explicitProvider?: string | undefined,
): string {
	if (explicitProvider?.trim()) return explicitProvider.trim().toLowerCase();
	const lowerBase = (baseUrl ?? "").toLowerCase();
	if (lowerBase.includes("yandex")) return "yandexgpt";
	if (lowerBase.includes("sberbank") || lowerBase.includes("gigachat")) return "gigachat";
	if (lowerBase.includes("salute") || lowerBase.includes("smartspeech")) return "salute_speech";
	if (lowerBase.includes("googleapis.com")) return "google";
	if (lowerBase.includes("api.groq.com")) return "groq";
	if (lowerBase.includes("api.openai.com")) return "openai";
	if (lowerBase.includes("api.anthropic.com")) return "anthropic";
	if (lowerBase.includes("api.deepseek.com")) return "deepseek";
	if (lowerBase.includes("agentrouter.org")) return "agentrouter";
	const lowerModel = (model ?? "").toLowerCase();
	if (lowerModel.includes("yandex")) return "yandexgpt";
	if (lowerModel.includes("gigachat")) return "gigachat";
	if (
		lowerModel.includes("ollama") ||
		lowerModel.startsWith("local/") ||
		lowerModel.startsWith("llama3") ||
		lowerModel.startsWith("qwen3:") ||
		lowerModel.startsWith("mistral")
	) {
		return "ollama";
	}
	if (lowerModel.includes("gemini")) return "google";
	if (lowerModel.includes("llama") || lowerModel.includes("qwen")) return "groq";
	if (lowerModel.includes("claude")) return "anthropic";
	if (lowerModel.includes("deepseek")) return "deepseek";
	return "openai_compatible";
}

export interface PreparedAiOutboundGuard {
	readonly organizationId: string | null;
	readonly userId: string | null;
	readonly feature: string;
	readonly provider: string;
	readonly policy: ResolvedAiPrivacyPolicy;
	readonly quota: AiQuotaCheckResult;
	readonly isByok: boolean;
	readonly session: AiPrivacySession;
}

export async function prepareAiOutboundGuard(input: {
	readonly organizationId?: string | null | undefined;
	readonly userId?: string | null | undefined;
	readonly provider?: string | undefined;
	readonly model?: string | undefined;
	readonly baseUrl?: string | undefined;
	readonly feature?: string | undefined;
	readonly privacyModeOverride?: AiPrivacyMode | undefined;
	readonly isByok?: boolean | undefined;
	readonly estimatedRequestedTokens?: number | undefined;
	readonly knownPiiNames?: readonly (string | null | undefined)[] | undefined;
}): Promise<PreparedAiOutboundGuard> {
	const ctx = getActiveAiPrivacyContext();
	const organizationId = resolveCurrentOrganizationId(input.organizationId);
	const userId = input.userId ?? ctx?.userId ?? null;
	const feature = input.feature ?? ctx?.feature ?? "clinical_ai";
	const provider = inferProviderTargetForPrivacy(
		input.model,
		input.baseUrl,
		input.provider,
	);

	const policy = await resolveClinicAiPrivacyPolicy(
		organizationId,
		input.privacyModeOverride,
	);
	assertAiPrivacyAllowsOutbound(policy.privacyMode, provider, input.baseUrl);

	const effectiveIsByok =
		input.isByok === true ||
		ctx?.isByok === true ||
		policy.routingMode === "custom_byok";

	const quota = await assertAiQuotaAvailable(organizationId, {
		isByok: effectiveIsByok,
		estimatedRequestedTokens: input.estimatedRequestedTokens,
	});

	const maskEnabled =
		policy.privacyMode === "anonymized_cloud" && policy.maskPatientPhi;
	const session = new AiPrivacySession(policy.privacyMode, maskEnabled);
	if (maskEnabled) {
		const mergedKnownNames = [
			...(ctx?.knownPiiNames ?? []),
			...(input.knownPiiNames ?? []),
		];
		if (mergedKnownNames.length > 0) {
			session.registerKnownNames(mergedKnownNames);
		}
	}

	return {
		organizationId,
		userId,
		feature,
		provider,
		policy,
		quota,
		isByok: quota.isByok,
		session,
	};
}

