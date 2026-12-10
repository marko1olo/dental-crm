/**
 * @file apps/cloud-relay/src/services/rfPolicyRouter.ts
 * @description Physical 152-FZ rf_only enforcement router, 4-tier cost/quota guard
 * (MINE-02), and Zero-PHI anonymized billing ledger for Sealed AI Gateway Relay (W04).
 */

import { BoundedTtlMap } from "../boundedTtlMap.js";
import type { ClinicDataResidencyPolicy, ClinicLicensePlanTier, RegisteredAiGatewayLicense } from "./licenseAuthGuard.js";

export type AiGatewayUpstreamProvider =
	| "gemini"
	| "openai"
	| "groq"
	| "yandexgpt"
	| "gigachat"
	| "salutespeech";

export interface ResolvedUpstreamTarget {
	readonly provider: AiGatewayUpstreamProvider;
	readonly model: string;
	readonly endpointUrl: string;
	readonly rfCompliant: boolean;
	readonly authHeaderName: string;
	readonly authHeaderValue: string;
}

export interface UpstreamProviderKeys {
	readonly geminiApiKey?: string | undefined;
	readonly openaiApiKey?: string | undefined;
	readonly groqApiKey?: string | undefined;
	readonly yandexApiKey?: string | undefined;
	readonly gigachatApiKey?: string | undefined;
	readonly saluteSpeechApiKey?: string | undefined;
}

export interface UpstreamProviderBaseUrls {
	readonly geminiBaseUrl?: string | undefined;
	readonly openaiBaseUrl?: string | undefined;
	readonly groqBaseUrl?: string | undefined;
	readonly yandexBaseUrl?: string | undefined;
	readonly gigachatBaseUrl?: string | undefined;
	readonly saluteSpeechBaseUrl?: string | undefined;
}

export interface RfPolicyDecisionOk {
	readonly allowed: true;
	readonly target: ResolvedUpstreamTarget;
}

export interface RfPolicyDecisionBlocked {
	readonly allowed: false;
	readonly statusCode: 403;
	readonly code: "RF_ONLY_POLICY_VIOLATION";
	readonly message: string;
}

export type RfPolicyDecision = RfPolicyDecisionOk | RfPolicyDecisionBlocked;

export interface ZeroPhiBillingRecord {
	readonly licenseId: string;
	readonly modelId: string;
	readonly provider: AiGatewayUpstreamProvider;
	readonly promptTokens: number;
	readonly completionTokens: number;
	readonly audioSeconds: number;
	readonly costMicroUsd: number;
	readonly timestampUtc: string;
}

export interface AiGatewayCostGuardConfig {
	readonly maxTokensPerRequest?: number | undefined;
	readonly defaultDemoDailyCapMicroUsd?: number | undefined;
	readonly defaultProDailyCapMicroUsd?: number | undefined;
	readonly globalDailySpendCapMicroUsd?: number | undefined;
	readonly defaultRpmLimit?: number | undefined;
	readonly defaultTpmLimit?: number | undefined;
	readonly onGlobalCapAlert?: ((summary: { readonly dayKey: string; readonly totalMicroUsd: number; readonly capMicroUsd: number }) => void) | undefined;
	readonly nowFn?: (() => number) | undefined;
}

const RF_COMPLIANT_PROVIDERS = new Set<AiGatewayUpstreamProvider>([
	"yandexgpt",
	"gigachat",
	"salutespeech",
]);

const FOREIGN_HOST_PATTERNS: readonly RegExp[] = [
	/api\.openai\.com/i,
	/generativelanguage\.googleapis\.com/i,
	/api\.anthropic\.com/i,
	/api\.groq\.com/i,
	/openrouter\.ai/i,
];

const DEFAULT_PROVIDER_ENDPOINTS: Readonly<Record<AiGatewayUpstreamProvider, { readonly chat: string; readonly audio: string; readonly vision: string }>> = Object.freeze({
	gemini: {
		chat: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
		audio: "https://generativelanguage.googleapis.com/v1beta/openai/audio/transcriptions",
		vision: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
	},
	openai: {
		chat: "https://api.openai.com/v1/chat/completions",
		audio: "https://api.openai.com/v1/audio/transcriptions",
		vision: "https://api.openai.com/v1/chat/completions",
	},
	groq: {
		chat: "https://api.groq.com/openai/v1/chat/completions",
		audio: "https://api.groq.com/openai/v1/audio/transcriptions",
		vision: "https://api.groq.com/openai/v1/chat/completions",
	},
	yandexgpt: {
		chat: "https://llm.api.cloud.yandex.net/foundationModels/v1/completion",
		audio: "https://stt.api.cloud.yandex.net/speech/v1/stt:recognize",
		vision: "https://llm.api.cloud.yandex.net/foundationModels/v1/completion",
	},
	gigachat: {
		chat: "https://gigachat.devices.sberbank.ru/api/v1/chat/completions",
		audio: "https://smartspeech.sber.ru/rest/v1/speech:recognize",
		vision: "https://gigachat.devices.sberbank.ru/api/v1/chat/completions",
	},
	salutespeech: {
		chat: "https://gigachat.devices.sberbank.ru/api/v1/chat/completions",
		audio: "https://smartspeech.sber.ru/rest/v1/speech:recognize",
		vision: "https://gigachat.devices.sberbank.ru/api/v1/chat/completions",
	},
});

export function inferProviderFromModelAndHint(
	model: string,
	providerHint?: string | undefined,
): AiGatewayUpstreamProvider {
	const hint = (providerHint ?? "").trim().toLowerCase();
	const lowerModel = model.trim().toLowerCase();

	if (hint === "yandexgpt" || hint === "yandex" || lowerModel.includes("yandex")) {
		return "yandexgpt";
	}
	if (hint === "gigachat" || lowerModel.includes("gigachat")) {
		return "gigachat";
	}
	if (hint === "salutespeech" || hint === "sber" || lowerModel.includes("salute")) {
		return "salutespeech";
	}
	if (hint === "openai" || lowerModel.startsWith("gpt-") || lowerModel.startsWith("o1") || lowerModel.startsWith("o3")) {
		return "openai";
	}
	if (hint === "groq" || lowerModel.includes("llama") || lowerModel.includes("whisper-large")) {
		return "groq";
	}
	return "gemini";
}

export function isForeignUpstreamUrl(url: string): boolean {
	return FOREIGN_HOST_PATTERNS.some((rx) => rx.test(url));
}

export function resolveRfPolicyUpstreamRoute(input: {
	readonly kind: "chat" | "audio" | "vision";
	readonly model: string;
	readonly providerHint?: string | undefined;
	readonly licenseDataResidency: ClinicDataResidencyPolicy;
	readonly headerDataResidency?: string | null | undefined;
	readonly providerKeys?: UpstreamProviderKeys | undefined;
	readonly baseUrls?: UpstreamProviderBaseUrls | undefined;
}): RfPolicyDecision {
	const enforceRfOnly =
		input.licenseDataResidency === "rf_only" ||
		(input.headerDataResidency ?? "").trim().toLowerCase() === "rf_only";

	const provider = inferProviderFromModelAndHint(input.model, input.providerHint);
	const rfCompliant = RF_COMPLIANT_PROVIDERS.has(provider);

	const customBaseMap: Record<AiGatewayUpstreamProvider, string | undefined> = {
		gemini: input.baseUrls?.geminiBaseUrl,
		openai: input.baseUrls?.openaiBaseUrl,
		groq: input.baseUrls?.groqBaseUrl,
		yandexgpt: input.baseUrls?.yandexBaseUrl,
		gigachat: input.baseUrls?.gigachatBaseUrl,
		salutespeech: input.baseUrls?.saluteSpeechBaseUrl,
	};

	const customBase = customBaseMap[provider]?.trim();
	const endpointUrl = customBase
		? `${customBase.replace(/\/+$/, "")}/${input.kind === "audio" ? "audio/transcriptions" : "chat/completions"}`
		: DEFAULT_PROVIDER_ENDPOINTS[provider][input.kind];

	if (enforceRfOnly && (!rfCompliant || isForeignUpstreamUrl(endpointUrl))) {
		return {
			allowed: false,
			statusCode: 403,
			code: "RF_ONLY_POLICY_VIOLATION",
			message: `Model "${input.model}" (${provider}) is physically blocked under 152-FZ rf_only residency policy. Allowed RF providers: YandexGPT, GigaChat, SaluteSpeech.`,
		};
	}

	const keys = input.providerKeys ?? {};
	const keyByProvider: Record<AiGatewayUpstreamProvider, string> = {
		gemini: keys.geminiApiKey ?? process.env.GEMINI_API_KEY ?? "",
		openai: keys.openaiApiKey ?? process.env.OPENAI_API_KEY ?? "",
		groq: keys.groqApiKey ?? process.env.GROQ_API_KEY ?? "",
		yandexgpt: keys.yandexApiKey ?? process.env.YANDEX_API_KEY ?? "",
		gigachat: keys.gigachatApiKey ?? process.env.GIGACHAT_API_KEY ?? "",
		salutespeech: keys.saluteSpeechApiKey ?? process.env.SALUTESPEECH_API_KEY ?? "",
	};

	const rawKey = keyByProvider[provider].trim();
	const authHeaderName = provider === "yandexgpt" ? "Authorization" : "Authorization";
	const authHeaderValue =
		provider === "yandexgpt"
			? (rawKey ? `Api-Key ${rawKey}` : "")
			: (rawKey ? `Bearer ${rawKey}` : "");

	return {
		allowed: true,
		target: {
			provider,
			model: input.model,
			endpointUrl,
			rfCompliant,
			authHeaderName,
			authHeaderValue,
		},
	};
}

export function estimateCostMicroUsd(input: {
	readonly provider: AiGatewayUpstreamProvider;
	readonly promptTokens: number;
	readonly completionTokens: number;
	readonly audioSeconds?: number | undefined;
}): number {
	// Conservative per-1M-token micro-USD pricing approximation for quota enforcement
	const inputRatePerMillion =
		input.provider === "openai" ? 2_500_000 : input.provider === "yandexgpt" || input.provider === "gigachat" ? 600_000 : 350_000;
	const outputRatePerMillion =
		input.provider === "openai" ? 10_000_000 : input.provider === "yandexgpt" || input.provider === "gigachat" ? 1_200_000 : 1_050_000;
	const audioMicroPerSecond = 250; // ~$0.015/min

	const promptCost = Math.ceil((Math.max(0, input.promptTokens) * inputRatePerMillion) / 1_000_000);
	const completionCost = Math.ceil((Math.max(0, input.completionTokens) * outputRatePerMillion) / 1_000_000);
	const audioCost = Math.ceil(Math.max(0, input.audioSeconds ?? 0) * audioMicroPerSecond);
	return Math.max(1, promptCost + completionCost + audioCost);
}

export class AiGatewayCostGuard {
	private readonly maxTokensPerRequest: number;
	private readonly defaultDemoDailyCapMicroUsd: number;
	private readonly defaultProDailyCapMicroUsd: number;
	private readonly globalDailySpendCapMicroUsd: number;
	private readonly defaultRpmLimit: number;
	private readonly defaultTpmLimit: number;
	private readonly onGlobalCapAlert: AiGatewayCostGuardConfig["onGlobalCapAlert"];
	private readonly nowFn: () => number;

	private readonly minuteBuckets = new BoundedTtlMap<
		string,
		{ requests: number; tokens: number }
	>({
		maxEntries: 50_000,
		ttlMs: 65_000,
	});
	private readonly dailyLicenseSpend = new BoundedTtlMap<string, number>({
		maxEntries: 50_000,
		ttlMs: 36 * 60 * 60_000,
	});
	private readonly dailyGlobalSpend = new BoundedTtlMap<string, number>({
		maxEntries: 16,
		ttlMs: 36 * 60 * 60_000,
	});
	private readonly billingLedger: ZeroPhiBillingRecord[] = [];
	private readonly maxLedgerEntries = 5_000;
	private globalAlertSentForDay = new Set<string>();

	constructor(config: AiGatewayCostGuardConfig = {}) {
		this.maxTokensPerRequest = Math.max(256, config.maxTokensPerRequest ?? 16_384);
		// $0.50/day = 500_000 micro-USD hard cap for demo tier (W04 / MINE-02)
		this.defaultDemoDailyCapMicroUsd = Math.max(
			1_000,
			config.defaultDemoDailyCapMicroUsd ?? 500_000,
		);
		this.defaultProDailyCapMicroUsd = Math.max(
			100_000,
			config.defaultProDailyCapMicroUsd ?? 25_000_000,
		);
		this.globalDailySpendCapMicroUsd = Math.max(
			100_000,
			config.globalDailySpendCapMicroUsd ??
				Number(process.env.GLOBAL_DAILY_SPEND_CAP_MICRO_USD || 500_000_000),
		);
		this.defaultRpmLimit = Math.max(1, config.defaultRpmLimit ?? 60);
		this.defaultTpmLimit = Math.max(1_000, config.defaultTpmLimit ?? 120_000);
		this.onGlobalCapAlert = config.onGlobalCapAlert;
		this.nowFn = config.nowFn ?? Date.now;
	}

	private utcDayKey(): string {
		return new Date(this.nowFn()).toISOString().slice(0, 10);
	}

	private resolveDailyCapMicroUsd(license: RegisteredAiGatewayLicense): number {
		if (typeof license.dailyCapMicroUsd === "number" && license.dailyCapMicroUsd > 0) {
			return license.dailyCapMicroUsd;
		}
		const tierCaps: Record<ClinicLicensePlanTier, number> = {
			demo: this.defaultDemoDailyCapMicroUsd,
			solo: 5_000_000,
			clinic_pro: this.defaultProDailyCapMicroUsd,
			enterprise: 150_000_000,
		};
		return tierCaps[license.planTier];
	}

	public checkPreRequest(input: {
		readonly license: RegisteredAiGatewayLicense;
		readonly requestedMaxTokens?: number | undefined;
		readonly estimatedPromptTokens?: number | undefined;
	}):
		| { readonly allowed: true; readonly clampedMaxTokens: number }
		| {
				readonly allowed: false;
				readonly statusCode: 429 | 503;
				readonly code: "RATE_LIMIT_EXCEEDED" | "LICENSE_QUOTA_EXCEEDED" | "GLOBAL_SPEND_CAP_EXCEEDED";
				readonly message: string;
		  } {
		const nowMs = this.nowFn();
		const dayKey = this.utcDayKey();
		const minuteSlot = Math.floor(nowMs / 60_000);

		// Tier 4: Global emergency platform cap
		const globalUsed = this.dailyGlobalSpend.get(dayKey) ?? 0;
		if (globalUsed >= this.globalDailySpendCapMicroUsd) {
			if (!this.globalAlertSentForDay.has(dayKey)) {
				this.globalAlertSentForDay.add(dayKey);
				this.onGlobalCapAlert?.({
					dayKey,
					totalMicroUsd: globalUsed,
					capMicroUsd: this.globalDailySpendCapMicroUsd,
				});
			}
			return {
				allowed: false,
				statusCode: 503,
				code: "GLOBAL_SPEND_CAP_EXCEEDED",
				message: "Platform daily AI spend safety fuse reached.",
			};
		}

		// Tier 3: Daily per-license cost cap (hard $0.50/day for demo)
		const licenseDayKey = `${input.license.licenseId}:${dayKey}`;
		const licenseUsed = this.dailyLicenseSpend.get(licenseDayKey) ?? 0;
		const licenseCap = this.resolveDailyCapMicroUsd(input.license);
		if (licenseUsed >= licenseCap) {
			return {
				allowed: false,
				statusCode: 429,
				code: "LICENSE_QUOTA_EXCEEDED",
				message: `Daily AI quota exceeded for license plan "${input.license.planTier}".`,
			};
		}

		// Tier 2: Per-minute RPM / TPM bucket
		const rpmLimit = input.license.rpmLimit ?? (input.license.planTier === "demo" ? 15 : this.defaultRpmLimit);
		const tpmLimit = input.license.tpmLimit ?? (input.license.planTier === "demo" ? 20_000 : this.defaultTpmLimit);
		const bucketKey = `${input.license.licenseId}:${minuteSlot}`;
		const bucket = this.minuteBuckets.get(bucketKey) ?? { requests: 0, tokens: 0 };
		const estTokens = Math.max(0, input.estimatedPromptTokens ?? 0);
		if (bucket.requests + 1 > rpmLimit || bucket.tokens + estTokens > tpmLimit) {
			return {
				allowed: false,
				statusCode: 429,
				code: "RATE_LIMIT_EXCEEDED",
				message: "Per-minute AI gateway rate limit exceeded.",
			};
		}
		this.minuteBuckets.set(bucketKey, {
			requests: bucket.requests + 1,
			tokens: bucket.tokens + estTokens,
		});

		// Tier 1: Per-request max tokens clamping
		const requested =
			typeof input.requestedMaxTokens === "number" && input.requestedMaxTokens > 0
				? Math.trunc(input.requestedMaxTokens)
				: 4096;
		const clampedMaxTokens = Math.min(this.maxTokensPerRequest, requested);

		return { allowed: true, clampedMaxTokens };
	}

	public recordUsage(input: {
		readonly licenseId: string;
		readonly modelId: string;
		readonly provider: AiGatewayUpstreamProvider;
		readonly promptTokens: number;
		readonly completionTokens: number;
		readonly audioSeconds?: number | undefined;
		readonly explicitCostMicroUsd?: number | undefined;
	}): ZeroPhiBillingRecord {
		const nowMs = this.nowFn();
		const dayKey = this.utcDayKey();
		const costMicroUsd =
			typeof input.explicitCostMicroUsd === "number" && input.explicitCostMicroUsd >= 0
				? Math.trunc(input.explicitCostMicroUsd)
				: estimateCostMicroUsd({
						provider: input.provider,
						promptTokens: input.promptTokens,
						completionTokens: input.completionTokens,
						audioSeconds: input.audioSeconds,
					});

		const licenseDayKey = `${input.licenseId}:${dayKey}`;
		this.dailyLicenseSpend.set(
			licenseDayKey,
			(this.dailyLicenseSpend.get(licenseDayKey) ?? 0) + costMicroUsd,
		);
		const nextGlobal = (this.dailyGlobalSpend.get(dayKey) ?? 0) + costMicroUsd;
		this.dailyGlobalSpend.set(dayKey, nextGlobal);
		if (nextGlobal >= this.globalDailySpendCapMicroUsd && !this.globalAlertSentForDay.has(dayKey)) {
			this.globalAlertSentForDay.add(dayKey);
			this.onGlobalCapAlert?.({
				dayKey,
				totalMicroUsd: nextGlobal,
				capMicroUsd: this.globalDailySpendCapMicroUsd,
			});
		}

		const record: ZeroPhiBillingRecord = {
			licenseId: input.licenseId,
			modelId: input.modelId,
			provider: input.provider,
			promptTokens: Math.max(0, Math.trunc(input.promptTokens)),
			completionTokens: Math.max(0, Math.trunc(input.completionTokens)),
			audioSeconds: Math.max(0, input.audioSeconds ?? 0),
			costMicroUsd,
			timestampUtc: new Date(nowMs).toISOString(),
		};

		this.billingLedger.push(record);
		if (this.billingLedger.length > this.maxLedgerEntries) {
			this.billingLedger.splice(0, this.billingLedger.length - this.maxLedgerEntries);
		}
		return record;
	}

	public getBillingLedger(): readonly ZeroPhiBillingRecord[] {
		return this.billingLedger;
	}

	public getLicenseDailySpendMicroUsd(licenseId: string): number {
		return this.dailyLicenseSpend.get(`${licenseId}:${this.utcDayKey()}`) ?? 0;
	}
}
