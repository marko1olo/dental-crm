import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import { and, eq, gte, lt, sql } from "drizzle-orm";
import type { TenantDb } from "../../db/client.js";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import {
	getActiveModelManifestV2,
	SEED_MODEL_PRICING_KOPECKS_PER_1M,
} from "../modelManifestV2.js";
import {
	type AiPrivacyMode,
	AiPrivacySession,
	assertAiPrivacyAllowsOutbound,
	getActiveAiPrivacyContext,
	isValidPrivacyOrgUuid,
	type ResolvedAiPrivacyPolicy,
	resolveClinicAiPrivacyPolicyInTx,
	resolveCurrentOrganizationId,
} from "./aiPrivacyFirewall.js";

const logger = createApiLogger("aiQuotaService");

const DEFAULT_MONTHLY_TOKEN_BUDGET = 1_000_000;
export const AI_QUOTA_RESERVATION_TTL_MS = 10 * 60_000;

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

export class AiQuotaOrganizationRequiredError extends Error {
	readonly code = "AI_QUOTA_ORG_REQUIRED";
	readonly statusCode = 403;

	constructor(
		message = "Контекст клиники обязателен для проверки квоты ИИ (fail-closed).",
	) {
		super(message);
		this.name = "AiQuotaOrganizationRequiredError";
	}
}

export class AiByokKeyRequiredError extends Error {
	readonly code = "AI_BYOK_KEY_REQUIRED";
	readonly statusCode = 402;

	constructor(
		message = "Режим custom_byok требует настроенный ключ клиники (BYOK); откат на ключи платформы запрещён.",
	) {
		super(message);
		this.name = "AiByokKeyRequiredError";
	}
}

export interface AiQuotaCheckResult {
	readonly allowed: boolean;
	readonly isByok: boolean;
	readonly usedTokens: number;
	readonly budgetTokens: number;
	readonly remainingTokens: number | null;
	readonly reservationId?: string | undefined;
}

/**
 * Вычисляет начало текущего месяца в таймзоне клиники (IANA) без сдвигов UTC.
 */
function computeMonthStartUtcForTimeZone(timeZone: string): Date {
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
	} catch (tzErr) {
		logger.warn(
			{ timeZone, error: safeLogError(tzErr) },
			"Invalid clinic timeZone during AI billing month boundary calculation; falling back to UTC",
		);
		return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0));
	}
}

async function resolveClinicMonthStartUtcInTx(
	tx: TenantDb,
	organizationId: string,
): Promise<Date> {
	const { clinics } = await import("../../db/schema.js");
	const [row] = await tx
		.select({ timezone: clinics.timezone })
		.from(clinics)
		.where(eq(clinics.organizationId, organizationId))
		.limit(1);
	const timeZone = row?.timezone?.trim() || DEFAULT_CLINIC_TIMEZONE;
	return computeMonthStartUtcForTimeZone(timeZone);
}

/**
 * Deletes stale `__quota_reservation__` rows older than `ttlMs` within the active
 * advisory-locked tenant TX so crashed/aborted LLM or STT calls never permanently leak quota.
 */
export async function sweepStaleAiQuotaReservationsInTx(
	tx: TenantDb,
	organizationId: string,
	ttlMs: number = AI_QUOTA_RESERVATION_TTL_MS,
): Promise<number> {
	const { aiUsageLedger } = await import("../../db/schema.js");
	const cutoff = new Date(Date.now() - Math.max(1_000, ttlMs));
	const deleted = await tx
		.delete(aiUsageLedger)
		.where(
			and(
				eq(aiUsageLedger.organizationId, organizationId),
				eq(aiUsageLedger.feature, "__quota_reservation__"),
				lt(aiUsageLedger.createdAt, cutoff),
			),
		)
		.returning({ id: aiUsageLedger.id });
	return deleted.length;
}

async function evaluateAndReserveQuotaInTx(
	tx: TenantDb,
	resolvedOrgId: string,
	params: {
		readonly isByok: boolean;
		readonly hasByokKey?: boolean | undefined;
		readonly provider?: string | undefined;
		readonly privacyMode?: AiPrivacyMode | undefined;
		readonly rawBudget: unknown;
		readonly estimatedRequestedTokens?: number | undefined;
		readonly reserve?: boolean | undefined;
		readonly reservationTtlMs?: number | undefined;
	},
): Promise<AiQuotaCheckResult> {
	const { aiUsageLedger } = await import("../../db/schema.js");
	const normalizedProvider = (params.provider ?? "").trim().toLowerCase();
	const isKeylessLocal =
		normalizedProvider === "ollama" ||
		normalizedProvider === "local_ollama" ||
		normalizedProvider === "on_device_stt";

	if (params.isByok && !params.hasByokKey && !isKeylessLocal) {
		throw new AiByokKeyRequiredError();
	}

	const budgetTokens =
		typeof params.rawBudget === "number" &&
		Number.isFinite(params.rawBudget) &&
		params.rawBudget >= 0
			? Math.trunc(params.rawBudget)
			: DEFAULT_MONTHLY_TOKEN_BUDGET;

	const monthStart = await resolveClinicMonthStartUtcInTx(tx, resolvedOrgId);

	if (params.isByok) {
		const [agg] = await tx
			.select({
				totalTokens: sql<number>`COALESCE(SUM(GREATEST(0, ${aiUsageLedger.promptTokens} - COALESCE(${aiUsageLedger.cachedPromptTokens}, 0)) + CEIL(COALESCE(${aiUsageLedger.cachedPromptTokens}, 0) * 0.15) + ${aiUsageLedger.completionTokens}), 0)::bigint`,
			})
			.from(aiUsageLedger)
			.where(
				and(
					eq(aiUsageLedger.organizationId, resolvedOrgId),
					gte(aiUsageLedger.createdAt, monthStart),
					eq(aiUsageLedger.isByok, false),
				),
			);
		return {
			allowed: true,
			isByok: true,
			usedTokens: Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Number(agg?.totalTokens ?? 0))),
			budgetTokens,
			remainingTokens: null,
		};
	}

	const requested = Math.max(0, Math.trunc(params.estimatedRequestedTokens ?? 0));
	// Serialize per-org stale-reservation sweep + quota check + reservation to eliminate TOCTOU races.
	await tx.execute(
		sql`SELECT pg_advisory_xact_lock(hashtext('ai_quota:' || ${resolvedOrgId}))`,
	);

	await sweepStaleAiQuotaReservationsInTx(
		tx,
		resolvedOrgId,
		params.reservationTtlMs ?? AI_QUOTA_RESERVATION_TTL_MS,
	);

	const [agg] = await tx
		.select({
			totalTokens: sql<number>`COALESCE(SUM(GREATEST(0, ${aiUsageLedger.promptTokens} - COALESCE(${aiUsageLedger.cachedPromptTokens}, 0)) + CEIL(COALESCE(${aiUsageLedger.cachedPromptTokens}, 0) * 0.15) + ${aiUsageLedger.completionTokens}), 0)::bigint`,
		})
		.from(aiUsageLedger)
		.where(
			and(
				eq(aiUsageLedger.organizationId, resolvedOrgId),
				gte(aiUsageLedger.createdAt, monthStart),
				eq(aiUsageLedger.isByok, false),
			),
		);
	const usedTokens = Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Number(agg?.totalTokens ?? 0)));

	if (
		budgetTokens <= 0 ||
		usedTokens >= budgetTokens ||
		(requested > 0 && usedTokens + requested > budgetTokens)
	) {
		throw new AiQuotaExceededError(resolvedOrgId, usedTokens, budgetTokens);
	}

	let reservationId: string | undefined;
	if (params.reserve === true && requested > 0) {
		const [reserved] = await tx
			.insert(aiUsageLedger)
			.values({
				organizationId: resolvedOrgId,
				userId: null,
				provider: normalizedProvider || "pending",
				model: "pending",
				feature: "__quota_reservation__",
				privacyMode: params.privacyMode ?? "anonymized_cloud",
				isByok: false,
				promptTokens: requested,
				completionTokens: 0,
				audioSeconds: 0,
				estimatedCostKopecks: 0n,
			})
			.returning({ id: aiUsageLedger.id });
		reservationId = reserved?.id;
	}

	return {
		allowed: true,
		isByok: false,
		usedTokens,
		budgetTokens,
		remainingTokens: Math.max(0, budgetTokens - usedTokens - requested),
		...(reservationId ? { reservationId } : {}),
	};
}

export async function assertAiQuotaAvailable(
	organizationId?: string | null | undefined,
	options?:
		| {
				readonly isByok?: boolean | undefined;
				readonly hasByokKey?: boolean | undefined;
				readonly provider?: string | undefined;
				readonly estimatedRequestedTokens?: number | undefined;
				readonly reserve?: boolean | undefined;
				readonly reservationTtlMs?: number | undefined;
		  }
		| undefined,
): Promise<AiQuotaCheckResult> {
	const resolvedOrgId = resolveCurrentOrganizationId(organizationId);
	if (!resolvedOrgId || !isValidPrivacyOrgUuid(resolvedOrgId)) {
		throw new AiQuotaOrganizationRequiredError();
	}

	const { withTenantWriteCtx } = await import("../../db/rls.js");
	return withTenantWriteCtx(resolvedOrgId, async (tx) => {
		const policyWithBudget = await resolveClinicAiPrivacyPolicyInTx(tx, resolvedOrgId);
		const isByok =
			options?.isByok === true || policyWithBudget.routingMode === "custom_byok";

		return evaluateAndReserveQuotaInTx(tx, resolvedOrgId, {
			isByok,
			hasByokKey: options?.hasByokKey,
			provider: options?.provider,
			privacyMode: policyWithBudget.privacyMode,
			rawBudget: policyWithBudget.monthlyTokenBudgetRaw,
			estimatedRequestedTokens: options?.estimatedRequestedTokens,
			reserve: options?.reserve,
			reservationTtlMs: options?.reservationTtlMs,
		});
	});
}

export interface ModelPricingKopecks {
	readonly inputPer1M: number;
	readonly cachedInputPer1M: number;
	readonly outputPer1M: number;
}

const UNKNOWN_MODEL_FALLBACK_PRICING: ModelPricingKopecks = Object.freeze({
	inputPer1M: 2000,
	cachedInputPer1M: 200,
	outputPer1M: 6000,
});

const unknownModelPricingWarnCache = new BoundedTtlMap<string, number>({
	maxEntries: 128,
	ttlMs: 60 * 60_000,
});

export function resetUnknownModelPricingWarnCacheForTest(): void {
	unknownModelPricingWarnCache.clear();
}

function matchesModelPricingNeedle(
	modelLower: string,
	providerLower: string,
	needle: string,
): boolean {
	if (needle.length <= 2) {
		return (
			modelLower === needle ||
			modelLower.startsWith(`${needle}-`) ||
			modelLower.endsWith(`/${needle}`) ||
			modelLower.includes(`/${needle}-`)
		);
	}
	return modelLower.includes(needle) || providerLower.includes(needle);
}

function lookupPricingInTable(
	table: Readonly<Record<string, ModelPricingKopecks>>,
	modelLower: string,
	strippedLower: string,
	providerLower: string,
	options?: { readonly preserveFlashLitePriority?: boolean | undefined },
): ModelPricingKopecks | null {
	const entries: Array<[string, ModelPricingKopecks]> = [];
	for (const [rawKey, pricing] of Object.entries(table)) {
		const normKey = rawKey.trim().toLowerCase();
		if (normKey) entries.push([normKey, pricing]);
	}

	// 1. Exact full or vendor-stripped model ID match wins unconditionally.
	if (modelLower) {
		const exact = entries.find(([k]) => k === modelLower || k === strippedLower);
		if (exact) return exact[1];
	}

	// 2. Preserve flash-lite discount ahead of broader family keys (e.g. gemini-3.5-flash).
	if (options?.preserveFlashLitePriority && modelLower.includes("flash-lite")) {
		const liteEntry = entries.find(([k]) => k === "flash-lite");
		if (liteEntry) return liteEntry[1];
	}

	// 3. Longest/most-specific needle match regardless of JSON key ordering.
	entries.sort((a, b) => b[0].length - a[0].length);
	for (const [needle, pricing] of entries) {
		if (matchesModelPricingNeedle(modelLower, providerLower, needle)) {
			return pricing;
		}
	}
	return null;
}

/**
 * Resolves token pricing in kopecks per 1M tokens:
 * 1) Active server `ModelManifestV2.pricingKopecksPer1M` (hot-updated at runtime)
 * 2) Canonical `SEED_MODEL_PRICING_KOPECKS_PER_1M` fallback table
 * 3) Conservative default with throttled warning so unknown models never silently skew billing
 */
export function resolveModelPricingKopecks(
	model?: string | undefined,
	provider?: string | undefined,
): ModelPricingKopecks {
	const modelLower = (model ?? "").trim().toLowerCase();
	const strippedLower = modelLower.includes("/")
		? (modelLower.split("/").pop() ?? modelLower)
		: modelLower;
	const providerLower = (provider ?? "").trim().toLowerCase();
	if (providerLower === "ollama" || providerLower === "local_ollama") {
		return { inputPer1M: 0, cachedInputPer1M: 0, outputPer1M: 0 };
	}

	const activeManifest = getActiveModelManifestV2();
	if (activeManifest.pricingKopecksPer1M) {
		const fromManifest = lookupPricingInTable(
			activeManifest.pricingKopecksPer1M,
			modelLower,
			strippedLower,
			providerLower,
			{ preserveFlashLitePriority: true },
		);
		if (fromManifest) return fromManifest;
	}

	if (activeManifest.pricingKopecksPer1M !== SEED_MODEL_PRICING_KOPECKS_PER_1M) {
		const fromSeed = lookupPricingInTable(
			SEED_MODEL_PRICING_KOPECKS_PER_1M,
			modelLower,
			strippedLower,
			providerLower,
			{ preserveFlashLitePriority: true },
		);
		if (fromSeed) return fromSeed;
	}

	if (modelLower || providerLower) {
		const warnKey = `${providerLower}::${modelLower}`;
		if (!unknownModelPricingWarnCache.has(warnKey)) {
			unknownModelPricingWarnCache.set(warnKey, Date.now());
			logger.warn(
				{
					model: modelLower || null,
					provider: providerLower || null,
					manifestSeq: activeManifest.manifestSeq,
					fallbackPricing: UNKNOWN_MODEL_FALLBACK_PRICING,
				},
				"[aiQuotaService] Unknown model pricing; using conservative fallback until manifest is updated",
			);
		}
	}

	return UNKNOWN_MODEL_FALLBACK_PRICING;
}

export function estimateAiCostKopecks(params: {
	readonly promptTokens: number;
	readonly completionTokens: number;
	readonly cachedPromptTokens?: number | undefined;
	readonly audioSeconds?: number | undefined;
	readonly model?: string | undefined;
	readonly provider?: string | undefined;
}): number {
	const pricing = resolveModelPricingKopecks(params.model, params.provider);
	const promptTokens = Math.max(0, Math.trunc(params.promptTokens));
	const cachedTokens = Math.min(
		promptTokens,
		Math.max(0, Math.trunc(params.cachedPromptTokens ?? 0)),
	);
	const uncachedPromptTokens = Math.max(0, promptTokens - cachedTokens);
	const uncachedPromptCost = (uncachedPromptTokens * pricing.inputPer1M) / 1_000_000;
	const cachedPromptCost = (cachedTokens * pricing.cachedInputPer1M) / 1_000_000;
	const completionCost = (Math.max(0, params.completionTokens) * pricing.outputPer1M) / 1_000_000;
	const audioCost = Math.max(0, params.audioSeconds ?? 0) * 1; // ~1 коп / сек STT
	return Math.max(0, Math.round(uncachedPromptCost + cachedPromptCost + completionCost + audioCost));
}

/**
 * Pure mirror of the PostgreSQL cache-discounted quota accounting formula
 * (`GREATEST(0, prompt - COALESCE(cached, 0)) + CEIL(COALESCE(cached, 0) * 0.15) + completion`),
 * used by unit/mutation tests and telemetry without duplicating math.
 */
export function computeCacheDiscountedQuotaTokens(params: {
	readonly promptTokens: number;
	readonly completionTokens: number;
	readonly cachedPromptTokens?: number | null | undefined;
}): number {
	const prompt = Math.max(0, Math.trunc(params.promptTokens));
	const cached = Math.min(prompt, Math.max(0, Math.trunc(params.cachedPromptTokens ?? 0)));
	const completion = Math.max(0, Math.trunc(params.completionTokens));
	return Math.max(0, prompt - cached) + Math.ceil(cached * 0.15) + completion;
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
	readonly cachedPromptTokens?: number | undefined;
	readonly latencyMs?: number | undefined;
	readonly routingTier?: string | undefined;
	readonly costBucket?:
		| "clinical_copilot"
		| "ambient_scribe"
		| "vision_critic"
		| "voice_stt"
		| "chairside_clinical"
		| "configurator_manual"
		| "scheduled_automation"
		| "vision_implant_critic"
		| "subagent_offload"
		| undefined;
	readonly isLocal?: boolean | undefined;
	readonly visitId?: string | null | undefined;
	readonly reservationId?: string | undefined;
}

export async function releaseAiQuotaReservation(
	organizationId?: string | null | undefined,
	reservationId?: string | undefined,
): Promise<void> {
	if (!reservationId) return;
	const resolvedOrgId = resolveCurrentOrganizationId(organizationId);
	if (!resolvedOrgId) return;
	try {
		const [{ withTenantWriteCtx }, { aiUsageLedger }] = await Promise.all([
			import("../../db/rls.js"),
			import("../../db/schema.js"),
		]);
		await withTenantWriteCtx(resolvedOrgId, async (tx) => {
			await tx
				.delete(aiUsageLedger)
				.where(
					and(
						eq(aiUsageLedger.id, reservationId),
						eq(aiUsageLedger.organizationId, resolvedOrgId),
						eq(aiUsageLedger.feature, "__quota_reservation__"),
					),
				);
		});
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err), organizationId: resolvedOrgId, reservationId },
			"[aiQuotaService] Failed to release quota reservation",
		);
	}
}

export async function recordAiUsage(input: RecordAiUsageInput): Promise<void> {
	const resolvedOrgId = resolveCurrentOrganizationId(input.organizationId);
	if (!resolvedOrgId) return;

	const promptTokens = Math.max(0, Math.trunc(input.promptTokens ?? 0));
	const completionTokens = Math.max(0, Math.trunc(input.completionTokens ?? 0));
	const cachedPromptTokens = Math.min(
		promptTokens,
		Math.max(0, Math.round(input.cachedPromptTokens ?? 0)),
	);
	const audioSeconds = Math.max(0, Math.trunc(input.audioSeconds ?? 0));
	const estimatedCostKopecks =
		input.estimatedCostKopecks !== undefined
			? Math.max(0, Math.trunc(input.estimatedCostKopecks))
			: estimateAiCostKopecks({
					promptTokens,
					completionTokens,
					cachedPromptTokens,
					audioSeconds,
					model: input.model,
					provider: input.provider,
				});

	try {
		const [{ withTenantWriteCtx }, { aiUsageLedger }] = await Promise.all([
			import("../../db/rls.js"),
			import("../../db/schema.js"),
		]);
		await withTenantWriteCtx(resolvedOrgId, async (tx) => {
			const latencyMs = Math.max(0, Math.round(input.latencyMs ?? 0));
			const routingTier = input.routingTier ?? "chairside_fast";
			const costBucket = input.costBucket ?? "clinical_copilot";
			const isLocal = input.isLocal ?? false;
			const visitId = input.visitId ?? null;

			if (input.reservationId && !input.isByok) {
				const updated = await tx
					.update(aiUsageLedger)
					.set({
						userId: input.userId ?? null,
						provider: input.provider,
						model: input.model,
						feature: input.feature,
						privacyMode: input.privacyMode,
						isByok: input.isByok,
						promptTokens,
						completionTokens,
						audioSeconds,
						estimatedCostKopecks: BigInt(estimatedCostKopecks),
						cachedPromptTokens,
						latencyMs,
						routingTier,
						costBucket,
						isLocal,
						visitId,
					})
					.where(
						and(
							eq(aiUsageLedger.id, input.reservationId),
							eq(aiUsageLedger.organizationId, resolvedOrgId),
						),
					)
					.returning({ id: aiUsageLedger.id });
				if (updated.length > 0) {
					return;
				}
			}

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
				estimatedCostKopecks: BigInt(estimatedCostKopecks),
				cachedPromptTokens,
				latencyMs,
				routingTier,
				costBucket,
				isLocal,
				visitId,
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
	if (lowerBase.includes("api.modular.com")) return "modular";
	if (lowerBase.includes("api.cloptima.ai")) return "cloptima";
	if (lowerBase.includes("api.dl.new")) return "dl_new";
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
	/** Idempotent cleanup releasing any pending `__quota_reservation__` on error/abort. */
	readonly releaseReservation: () => Promise<void>;
}

export interface PrepareAiOutboundGuardInput {
	readonly organizationId?: string | null | undefined;
	readonly userId?: string | null | undefined;
	readonly provider?: string | undefined;
	readonly model?: string | undefined;
	readonly baseUrl?: string | undefined;
	readonly feature?: string | undefined;
	readonly privacyModeOverride?: AiPrivacyMode | undefined;
	readonly isByok?: boolean | undefined;
	readonly hasByokKey?: boolean | undefined;
	readonly estimatedRequestedTokens?: number | undefined;
	readonly reserve?: boolean | undefined;
	readonly reservationTtlMs?: number | undefined;
	readonly knownPiiNames?: readonly (string | null | undefined)[] | undefined;
}

export async function prepareAiOutboundGuard(
	input: PrepareAiOutboundGuardInput,
): Promise<PreparedAiOutboundGuard> {
	const ctx = getActiveAiPrivacyContext();
	const organizationId = resolveCurrentOrganizationId(input.organizationId);
	const userId = input.userId ?? ctx?.userId ?? null;
	const feature = input.feature ?? ctx?.feature ?? "clinical_ai";
	const provider = inferProviderTargetForPrivacy(
		input.model,
		input.baseUrl,
		input.provider,
	);

	if (!organizationId || !isValidPrivacyOrgUuid(organizationId)) {
		throw new AiQuotaOrganizationRequiredError();
	}

	const { withTenantWriteCtx } = await import("../../db/rls.js");

	// Single short PG TX (replaces 3-5 separate pre-flight TXs); closed strictly BEFORE any network LLM/STT I/O.
	const { policy, quota } = await withTenantWriteCtx(organizationId, async (tx) => {
		const policyWithBudget = await resolveClinicAiPrivacyPolicyInTx(
			tx,
			organizationId,
			input.privacyModeOverride,
		);
		const resolvedPolicy: ResolvedAiPrivacyPolicy = {
			privacyMode: policyWithBudget.privacyMode,
			maskPatientPhi: policyWithBudget.maskPatientPhi,
			routingMode: policyWithBudget.routingMode,
			preferredSttProvider: policyWithBudget.preferredSttProvider,
		};

		assertAiPrivacyAllowsOutbound(
			resolvedPolicy.privacyMode,
			provider,
			input.baseUrl,
		);

		const effectiveIsByok =
			input.isByok === true ||
			ctx?.isByok === true ||
			resolvedPolicy.routingMode === "custom_byok";

		const resolvedQuota = await evaluateAndReserveQuotaInTx(tx, organizationId, {
			isByok: effectiveIsByok,
			hasByokKey: input.hasByokKey,
			provider,
			privacyMode: resolvedPolicy.privacyMode,
			rawBudget: policyWithBudget.monthlyTokenBudgetRaw,
			estimatedRequestedTokens: input.estimatedRequestedTokens,
			reserve: input.reserve,
			reservationTtlMs: input.reservationTtlMs,
		});

		return { policy: resolvedPolicy, quota: resolvedQuota };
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

	let reservationReleased = false;
	const releaseReservation = async (): Promise<void> => {
		if (reservationReleased || !quota.reservationId) return;
		reservationReleased = true;
		await releaseAiQuotaReservation(organizationId, quota.reservationId);
	};

	return {
		organizationId,
		userId,
		feature,
		provider,
		policy,
		quota,
		isByok: quota.isByok,
		session,
		releaseReservation,
	};
}

/**
 * Wraps an outbound AI/STT call with `prepareAiOutboundGuard` and guarantees that any
 * `__quota_reservation__` row is released in `finally` if the call fails or aborts.
 */
export async function withAiOutboundGuard<T>(
	input: PrepareAiOutboundGuardInput,
	fn: (guard: PreparedAiOutboundGuard) => Promise<T>,
): Promise<T> {
	const guard = await prepareAiOutboundGuard(input);
	let succeeded = false;
	try {
		const result = await fn(guard);
		succeeded = true;
		return result;
	} finally {
		if (!succeeded) {
			await guard.releaseReservation();
		}
	}
}

