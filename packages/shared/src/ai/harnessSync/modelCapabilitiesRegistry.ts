/**
 * @file packages/shared/src/ai/harnessSync/modelCapabilitiesRegistry.ts
 * @description SSOT Registry of late-2026 LLM capabilities, prefix caching economics,
 * RF 152-FZ residency compliance guard, and universal 4-format provider usage normalizer
 * (DeepSeek, OpenAI/OpenRouter, Gemini native, Anthropic).
 *
 * All costs are expressed in integer micro-USD per 1M tokens (1 USD = 1_000_000 micro-USD)
 * to eliminate floating-point drift in billing ledgers.
 */

export type ModelCapabilityProvider =
	| "deepseek"
	| "gemini"
	| "openrouter"
	| "groq"
	| "openai_compat"
	| "local_self_hosted"
	| "yandexgpt"
	| "gigachat";

export type PrefixCacheMode = "auto_disk" | "implicit_4k" | "explicit_ttl" | "none";

export type ReasoningFieldKind = "reasoning_content" | "thoughts" | null;

export type DataResidencyMode = "standard" | "rf_only";

export interface OffPeakPricingSpec {
	readonly enabled: boolean;
	readonly discountFactor: number;
	readonly windowsUtc: readonly string[];
	readonly weekendsAllDay: boolean;
}

export interface ModelCapabilitySpec {
	readonly provider: ModelCapabilityProvider;
	readonly model: string;
	readonly displayName: string;
	readonly prefixCacheMode: PrefixCacheMode;
	readonly minCacheTokens: number;
	readonly reasoningField: ReasoningFieldKind;
	readonly reasoningTokensIncludedInCompletion: boolean;
	readonly supportsStrictTools: boolean;
	readonly recommendedMaxTools: number;
	readonly contextLimitTokens: number;
	readonly maxOutputTokens: number;
	readonly rfCompliant: boolean;
	readonly offPeakPricing: OffPeakPricingSpec;
	/** Peak/standard input cache-miss rate in integer micro-USD per 1M tokens. */
	readonly costMissMicroUsdPerM: number;
	/** Peak/standard input cache-hit rate in integer micro-USD per 1M tokens. */
	readonly costHitMicroUsdPerM: number;
	/** Peak/standard output rate in integer micro-USD per 1M tokens. */
	readonly costOutMicroUsdPerM: number;
	readonly offPeakCostMissMicroUsdPerM?: number | undefined;
	readonly offPeakCostHitMicroUsdPerM?: number | undefined;
	readonly offPeakCostOutMicroUsdPerM?: number | undefined;
	/** Cache write multiplier relative to miss rate (e.g., Gemini 4 becomes 1.25 on 2027-01-12). */
	readonly costCacheWriteMultiplier: number;
	/** True when rate is a documented estimate pending live provider manifest sync. */
	readonly priceEstimated?: boolean | undefined;
	readonly pricingNote: string;
}

const NO_OFF_PEAK: OffPeakPricingSpec = Object.freeze({
	enabled: false,
	discountFactor: 1,
	windowsUtc: Object.freeze([]),
	weekendsAllDay: false,
});

const DEEPSEEK_OFF_PEAK: OffPeakPricingSpec = Object.freeze({
	enabled: true,
	discountFactor: 0.5,
	windowsUtc: Object.freeze(["01:00-04:00", "06:00-10:00"]),
	weekendsAllDay: true,
});

export const MODEL_CAPABILITIES_LIST: readonly ModelCapabilitySpec[] = Object.freeze([
	Object.freeze({
		provider: "deepseek",
		model: "deepseek-flash",
		displayName: "DeepSeek V4.1-Flash",
		prefixCacheMode: "auto_disk",
		minCacheTokens: 0,
		reasoningField: "reasoning_content",
		reasoningTokensIncludedInCompletion: true,
		supportsStrictTools: true,
		recommendedMaxTools: 14,
		contextLimitTokens: 1_000_000,
		maxOutputTokens: 384_000,
		rfCompliant: false,
		offPeakPricing: DEEPSEEK_OFF_PEAK,
		costMissMicroUsdPerM: 300_000,
		costHitMicroUsdPerM: 6_000,
		costOutMicroUsdPerM: 1_200_000,
		offPeakCostMissMicroUsdPerM: 150_000,
		offPeakCostHitMicroUsdPerM: 3_000,
		offPeakCostOutMicroUsdPerM: 600_000,
		costCacheWriteMultiplier: 1.0,
		pricingNote: "DeepSeek API late-2026: Peak $0.30/$0.006/$1.20; Off-peak $0.15/$0.003/$0.60.",
	}),
	Object.freeze({
		provider: "deepseek",
		model: "deepseek-v4.1-flash",
		displayName: "DeepSeek V4.1-Flash (Manifest V2)",
		prefixCacheMode: "auto_disk",
		minCacheTokens: 0,
		reasoningField: "reasoning_content",
		reasoningTokensIncludedInCompletion: true,
		supportsStrictTools: true,
		recommendedMaxTools: 14,
		contextLimitTokens: 1_000_000,
		maxOutputTokens: 384_000,
		rfCompliant: false,
		offPeakPricing: DEEPSEEK_OFF_PEAK,
		costMissMicroUsdPerM: 300_000,
		costHitMicroUsdPerM: 6_000,
		costOutMicroUsdPerM: 1_200_000,
		offPeakCostMissMicroUsdPerM: 150_000,
		offPeakCostHitMicroUsdPerM: 3_000,
		offPeakCostOutMicroUsdPerM: 600_000,
		costCacheWriteMultiplier: 1.0,
		pricingNote: "DeepSeek API late-2026 alias matching ModelManifestV2 slot ID deepseek-v4.1-flash.",
	}),
	Object.freeze({
		provider: "deepseek",
		model: "deepseek/deepseek-v4.1-flash-1214",
		displayName: "DeepSeek V4.1-Flash 1214 (Relay)",
		prefixCacheMode: "auto_disk",
		minCacheTokens: 0,
		reasoningField: "reasoning_content",
		reasoningTokensIncludedInCompletion: true,
		supportsStrictTools: true,
		recommendedMaxTools: 14,
		contextLimitTokens: 1_000_000,
		maxOutputTokens: 384_000,
		rfCompliant: false,
		offPeakPricing: DEEPSEEK_OFF_PEAK,
		costMissMicroUsdPerM: 300_000,
		costHitMicroUsdPerM: 6_000,
		costOutMicroUsdPerM: 1_200_000,
		offPeakCostMissMicroUsdPerM: 150_000,
		offPeakCostHitMicroUsdPerM: 3_000,
		offPeakCostOutMicroUsdPerM: 600_000,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: "Manifest V2 dl_new/modular relay snapshot of DeepSeek V4.1-Flash; estimate pending live sync.",
	}),
	Object.freeze({
		provider: "groq",
		model: "openai/gpt-oss-120b",
		displayName: "GPT-OSS 120B (Groq)",
		prefixCacheMode: "none",
		minCacheTokens: 0,
		reasoningField: "reasoning_content",
		reasoningTokensIncludedInCompletion: true,
		supportsStrictTools: false,
		recommendedMaxTools: 10,
		contextLimitTokens: 131_072,
		maxOutputTokens: 8_192,
		rfCompliant: false,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 150_000,
		costHitMicroUsdPerM: 150_000,
		costOutMicroUsdPerM: 600_000,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: "Manifest V2 Groq chairside_fast/clinical_reasoning fallback estimate (8K TPM cap).",
	}),
	Object.freeze({
		provider: "openrouter",
		model: "qwen/qwen3.8-27b",
		displayName: "Qwen 3.8 27B (Modular/OpenRouter)",
		prefixCacheMode: "implicit_4k",
		minCacheTokens: 1_024,
		reasoningField: "reasoning_content",
		reasoningTokensIncludedInCompletion: true,
		supportsStrictTools: true,
		recommendedMaxTools: 12,
		contextLimitTokens: 131_072,
		maxOutputTokens: 8_192,
		rfCompliant: false,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 180_000,
		costHitMicroUsdPerM: 18_000,
		costOutMicroUsdPerM: 720_000,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: "Manifest V2 modular Qwen 3.8 27B estimate pending live provider manifest sync.",
	}),
	Object.freeze({
		provider: "deepseek",
		model: "deepseek-v4-pro",
		displayName: "DeepSeek V4 Pro",
		prefixCacheMode: "auto_disk",
		minCacheTokens: 0,
		reasoningField: "reasoning_content",
		reasoningTokensIncludedInCompletion: true,
		supportsStrictTools: true,
		recommendedMaxTools: 14,
		contextLimitTokens: 1_000_000,
		maxOutputTokens: 384_000,
		rfCompliant: false,
		offPeakPricing: DEEPSEEK_OFF_PEAK,
		costMissMicroUsdPerM: 1_320_000,
		costHitMicroUsdPerM: 44_000,
		costOutMicroUsdPerM: 3_960_000,
		offPeakCostMissMicroUsdPerM: 660_000,
		offPeakCostHitMicroUsdPerM: 22_000,
		offPeakCostOutMicroUsdPerM: 1_980_000,
		costCacheWriteMultiplier: 1.0,
		pricingNote: "DeepSeek API late-2026: Peak $1.32/$0.044/$3.96; Off-peak $0.66/$0.022/$1.98.",
	}),
	Object.freeze({
		provider: "gemini",
		model: "gemini-4-hydrogen",
		displayName: "Gemini 4 Hydrogen",
		prefixCacheMode: "implicit_4k",
		minCacheTokens: 4_096,
		reasoningField: "thoughts",
		reasoningTokensIncludedInCompletion: false,
		supportsStrictTools: true,
		recommendedMaxTools: 16,
		contextLimitTokens: 1_000_000,
		maxOutputTokens: 65_536,
		rfCompliant: false,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 1_500_000,
		costHitMicroUsdPerM: 75_000,
		costOutMicroUsdPerM: 7_500_000,
		costCacheWriteMultiplier: 1.0,
		pricingNote: "Google AI Studio Dec 2026: $1.50/$0.075/$7.50 (cache write 1.25x from 2027-01-12).",
	}),
	Object.freeze({
		provider: "gemini",
		model: "gemini-4-neon",
		displayName: "Gemini 4 Neon",
		prefixCacheMode: "implicit_4k",
		minCacheTokens: 4_096,
		reasoningField: "thoughts",
		reasoningTokensIncludedInCompletion: false,
		supportsStrictTools: true,
		recommendedMaxTools: 16,
		contextLimitTokens: 1_000_000,
		maxOutputTokens: 65_536,
		rfCompliant: false,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 3_000_000,
		costHitMicroUsdPerM: 150_000,
		costOutMicroUsdPerM: 15_000_000,
		costCacheWriteMultiplier: 1.0,
		pricingNote: "Google AI Studio Dec 2026: $3.00/$0.15/$15.00 (cache write 1.25x from 2027-01-12).",
	}),
	Object.freeze({
		provider: "gemini",
		model: "gemini-4-carbon",
		displayName: "Gemini 4 Carbon",
		prefixCacheMode: "implicit_4k",
		minCacheTokens: 4_096,
		reasoningField: "thoughts",
		reasoningTokensIncludedInCompletion: false,
		supportsStrictTools: true,
		recommendedMaxTools: 16,
		contextLimitTokens: 1_000_000,
		maxOutputTokens: 65_536,
		rfCompliant: false,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 4_000_000,
		costHitMicroUsdPerM: 200_000,
		costOutMicroUsdPerM: 20_000_000,
		costCacheWriteMultiplier: 1.0,
		pricingNote: "Google AI Studio Dec 2026: $4.00/$0.20/$20.00 (cache write 1.25x from 2027-01-12).",
	}),
	Object.freeze({
		provider: "gemini",
		model: "gemini-4-argon",
		displayName: "Gemini 4 Argon",
		prefixCacheMode: "implicit_4k",
		minCacheTokens: 4_096,
		reasoningField: "thoughts",
		reasoningTokensIncludedInCompletion: false,
		supportsStrictTools: true,
		recommendedMaxTools: 16,
		contextLimitTokens: 1_000_000,
		maxOutputTokens: 65_536,
		rfCompliant: false,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 4_000_000,
		costHitMicroUsdPerM: 200_000,
		costOutMicroUsdPerM: 20_000_000,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: "Manifest V2 flagship_vision_critic estimate pending live provider manifest sync.",
	}),
	Object.freeze({
		provider: "gemini",
		model: "gemini-3.6-flash",
		displayName: "Gemini 3.6 Flash",
		prefixCacheMode: "implicit_4k",
		minCacheTokens: 4_096,
		reasoningField: "thoughts",
		reasoningTokensIncludedInCompletion: false,
		supportsStrictTools: true,
		recommendedMaxTools: 16,
		contextLimitTokens: 1_000_000,
		maxOutputTokens: 65_536,
		rfCompliant: false,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 1_000_000,
		costHitMicroUsdPerM: 50_000,
		costOutMicroUsdPerM: 5_000_000,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: "Manifest V2 active Gemini 3.6 Flash estimate pending live provider manifest sync.",
	}),
	Object.freeze({
		provider: "gemini",
		model: "gemini-3.7-flash",
		displayName: "Gemini 3.7 Flash",
		prefixCacheMode: "implicit_4k",
		minCacheTokens: 4_096,
		reasoningField: "thoughts",
		reasoningTokensIncludedInCompletion: false,
		supportsStrictTools: true,
		recommendedMaxTools: 16,
		contextLimitTokens: 1_000_000,
		maxOutputTokens: 65_536,
		rfCompliant: false,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 1_200_000,
		costHitMicroUsdPerM: 60_000,
		costOutMicroUsdPerM: 6_000_000,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: "Manifest V2 active Gemini 3.7 Flash estimate pending live provider manifest sync.",
	}),
	Object.freeze({
		provider: "gemini",
		model: "gemini-3.8-flash",
		displayName: "Gemini 3.8 Flash",
		prefixCacheMode: "implicit_4k",
		minCacheTokens: 4_096,
		reasoningField: "thoughts",
		reasoningTokensIncludedInCompletion: false,
		supportsStrictTools: true,
		recommendedMaxTools: 16,
		contextLimitTokens: 1_000_000,
		maxOutputTokens: 65_536,
		rfCompliant: false,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 1_500_000,
		costHitMicroUsdPerM: 75_000,
		costOutMicroUsdPerM: 7_500_000,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: "Manifest V2 active Gemini 3.8 Flash estimate pending live provider manifest sync.",
	}),
	Object.freeze({
		provider: "gemini",
		model: "gemini-3.5-flash",
		displayName: "Gemini 3.5 Flash",
		prefixCacheMode: "implicit_4k",
		minCacheTokens: 4_096,
		reasoningField: "thoughts",
		reasoningTokensIncludedInCompletion: false,
		supportsStrictTools: true,
		recommendedMaxTools: 14,
		contextLimitTokens: 1_000_000,
		maxOutputTokens: 65_536,
		rfCompliant: false,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 750_000,
		costHitMicroUsdPerM: 37_500,
		costOutMicroUsdPerM: 3_750_000,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: "Manifest V2 active Gemini 3.5 Flash estimate pending live provider manifest sync.",
	}),
	Object.freeze({
		provider: "gemini",
		model: "gemini-3.5-flash-lite",
		displayName: "Gemini 3.5 Flash-Lite",
		prefixCacheMode: "implicit_4k",
		minCacheTokens: 4_096,
		reasoningField: "thoughts",
		reasoningTokensIncludedInCompletion: false,
		supportsStrictTools: true,
		recommendedMaxTools: 14,
		contextLimitTokens: 1_000_000,
		maxOutputTokens: 65_536,
		rfCompliant: false,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 250_000,
		costHitMicroUsdPerM: 25_000,
		costOutMicroUsdPerM: 1_000_000,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: "Manifest V2 active Gemini 3.5 Flash-Lite estimate pending live provider manifest sync.",
	}),
	Object.freeze({
		provider: "gemini",
		model: "vertex_ai/gemini-3.5-flash-lite",
		displayName: "Gemini 3.5 Flash-Lite (Vertex Relay)",
		prefixCacheMode: "implicit_4k",
		minCacheTokens: 4_096,
		reasoningField: "thoughts",
		reasoningTokensIncludedInCompletion: false,
		supportsStrictTools: true,
		recommendedMaxTools: 14,
		contextLimitTokens: 1_000_000,
		maxOutputTokens: 65_536,
		rfCompliant: false,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 250_000,
		costHitMicroUsdPerM: 25_000,
		costOutMicroUsdPerM: 1_000_000,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: "Manifest V2 cloptima Vertex AI relay alias for Gemini 3.5 Flash-Lite.",
	}),
	Object.freeze({
		provider: "gemini",
		model: "gemini-3.1-flash-lite",
		displayName: "Gemini 3.1 Flash-Lite",
		prefixCacheMode: "implicit_4k",
		minCacheTokens: 4_096,
		reasoningField: "thoughts",
		reasoningTokensIncludedInCompletion: false,
		supportsStrictTools: true,
		recommendedMaxTools: 14,
		contextLimitTokens: 1_000_000,
		maxOutputTokens: 65_536,
		rfCompliant: false,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 200_000,
		costHitMicroUsdPerM: 20_000,
		costOutMicroUsdPerM: 800_000,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: "Manifest V2 active Gemini 3.1 Flash-Lite fallback estimate pending live sync.",
	}),
	Object.freeze({
		provider: "gemini",
		model: "gemini-3.1-pro-preview",
		displayName: "Gemini 3.1 Pro Preview",
		prefixCacheMode: "implicit_4k",
		minCacheTokens: 4_096,
		reasoningField: "thoughts",
		reasoningTokensIncludedInCompletion: false,
		supportsStrictTools: true,
		recommendedMaxTools: 16,
		contextLimitTokens: 1_000_000,
		maxOutputTokens: 65_536,
		rfCompliant: false,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 2_000_000,
		costHitMicroUsdPerM: 200_000,
		costOutMicroUsdPerM: 12_000_000,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: "Manifest V2 flagship_vision_critic Gemini 3.1 Pro Preview estimate pending live sync.",
	}),
	Object.freeze({
		provider: "gemini",
		model: "gemini-2.5-pro",
		displayName: "Gemini 2.5 Pro",
		prefixCacheMode: "implicit_4k",
		minCacheTokens: 4_096,
		reasoningField: "thoughts",
		reasoningTokensIncludedInCompletion: false,
		supportsStrictTools: true,
		recommendedMaxTools: 16,
		contextLimitTokens: 1_000_000,
		maxOutputTokens: 65_536,
		rfCompliant: false,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 1_250_000,
		costHitMicroUsdPerM: 125_000,
		costOutMicroUsdPerM: 10_000_000,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: "Manifest V2 flagship_vision_critic fallback estimate pending live sync.",
	}),
	Object.freeze({
		provider: "gemini",
		model: "gemini-2.5-flash",
		displayName: "Gemini 2.5 Flash",
		prefixCacheMode: "implicit_4k",
		minCacheTokens: 4_096,
		reasoningField: "thoughts",
		reasoningTokensIncludedInCompletion: false,
		supportsStrictTools: true,
		recommendedMaxTools: 14,
		contextLimitTokens: 1_000_000,
		maxOutputTokens: 65_536,
		rfCompliant: false,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 300_000,
		costHitMicroUsdPerM: 30_000,
		costOutMicroUsdPerM: 2_500_000,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: "Manifest V2 Gemini 2.5 Flash fallback estimate pending live sync.",
	}),
	Object.freeze({
		provider: "gemini",
		model: "gemini-2.5-flash-image",
		displayName: "Gemini 2.5 Flash Image",
		prefixCacheMode: "none",
		minCacheTokens: 0,
		reasoningField: null,
		reasoningTokensIncludedInCompletion: true,
		supportsStrictTools: false,
		recommendedMaxTools: 8,
		contextLimitTokens: 1_000_000,
		maxOutputTokens: 8_192,
		rfCompliant: false,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 300_000,
		costHitMicroUsdPerM: 300_000,
		costOutMicroUsdPerM: 2_500_000,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: "Manifest V2 photo_triage_vision image model estimate pending live sync.",
	}),
	Object.freeze({
		provider: "gemini",
		model: "gemini-transcribe-live-1",
		displayName: "Gemini Transcribe Live 1",
		prefixCacheMode: "none",
		minCacheTokens: 0,
		reasoningField: null,
		reasoningTokensIncludedInCompletion: true,
		supportsStrictTools: false,
		recommendedMaxTools: 0,
		contextLimitTokens: 128_000,
		maxOutputTokens: 8_192,
		rfCompliant: false,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 500_000,
		costHitMicroUsdPerM: 500_000,
		costOutMicroUsdPerM: 2_000_000,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: "Manifest V2 stt_cloud_live primary streaming transcription (50K TPM Unlimited).",
	}),
	Object.freeze({
		provider: "gemini",
		model: "gemini-transcribe-1",
		displayName: "Gemini Transcribe 1",
		prefixCacheMode: "none",
		minCacheTokens: 0,
		reasoningField: null,
		reasoningTokensIncludedInCompletion: true,
		supportsStrictTools: false,
		recommendedMaxTools: 0,
		contextLimitTokens: 128_000,
		maxOutputTokens: 8_192,
		rfCompliant: false,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 400_000,
		costHitMicroUsdPerM: 400_000,
		costOutMicroUsdPerM: 1_600_000,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: "Manifest V2 stt_cloud_live primary batch transcription (390 RPM / 3900 RPD x13).",
	}),
	Object.freeze({
		provider: "gemini",
		model: "gemini-3.5-transcribe-live",
		displayName: "Gemini 3.5 Transcribe Live",
		prefixCacheMode: "none",
		minCacheTokens: 0,
		reasoningField: null,
		reasoningTokensIncludedInCompletion: true,
		supportsStrictTools: false,
		recommendedMaxTools: 0,
		contextLimitTokens: 128_000,
		maxOutputTokens: 8_192,
		rfCompliant: false,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 500_000,
		costHitMicroUsdPerM: 500_000,
		costOutMicroUsdPerM: 2_000_000,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: "Manifest V2 stt_cloud_live streaming transcription estimate pending live sync.",
	}),
	Object.freeze({
		provider: "gemini",
		model: "gemini-3.5-transcribe",
		displayName: "Gemini 3.5 Transcribe",
		prefixCacheMode: "none",
		minCacheTokens: 0,
		reasoningField: null,
		reasoningTokensIncludedInCompletion: true,
		supportsStrictTools: false,
		recommendedMaxTools: 0,
		contextLimitTokens: 128_000,
		maxOutputTokens: 8_192,
		rfCompliant: false,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 400_000,
		costHitMicroUsdPerM: 400_000,
		costOutMicroUsdPerM: 1_600_000,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: "Manifest V2 stt_cloud_live batch transcription estimate pending live sync.",
	}),
	Object.freeze({
		provider: "gemini",
		model: "gemini-3.8-flash-tts",
		displayName: "Gemini 3.8 Flash TTS",
		prefixCacheMode: "none",
		minCacheTokens: 0,
		reasoningField: null,
		reasoningTokensIncludedInCompletion: true,
		supportsStrictTools: false,
		recommendedMaxTools: 0,
		contextLimitTokens: 32_000,
		maxOutputTokens: 8_192,
		rfCompliant: false,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 500_000,
		costHitMicroUsdPerM: 500_000,
		costOutMicroUsdPerM: 10_000_000,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: "Manifest V2 tts_cloud primary speech synthesis estimate pending live sync.",
	}),
	Object.freeze({
		provider: "gemini",
		model: "gemini-3.8-flash-lite-tts",
		displayName: "Gemini 3.8 Flash-Lite TTS",
		prefixCacheMode: "none",
		minCacheTokens: 0,
		reasoningField: null,
		reasoningTokensIncludedInCompletion: true,
		supportsStrictTools: false,
		recommendedMaxTools: 0,
		contextLimitTokens: 32_000,
		maxOutputTokens: 8_192,
		rfCompliant: false,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 250_000,
		costHitMicroUsdPerM: 250_000,
		costOutMicroUsdPerM: 5_000_000,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: "Manifest V2 tts_cloud lite speech synthesis estimate pending live sync.",
	}),
	Object.freeze({
		provider: "gemini",
		model: "gemini-3.1-flash-tts-preview",
		displayName: "Gemini 3.1 Flash TTS Preview",
		prefixCacheMode: "none",
		minCacheTokens: 0,
		reasoningField: null,
		reasoningTokensIncludedInCompletion: true,
		supportsStrictTools: false,
		recommendedMaxTools: 0,
		contextLimitTokens: 32_000,
		maxOutputTokens: 8_192,
		rfCompliant: false,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 500_000,
		costHitMicroUsdPerM: 500_000,
		costOutMicroUsdPerM: 10_000_000,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: "Manifest V2 tts_cloud preview fallback estimate pending live sync.",
	}),
	Object.freeze({
		provider: "gemini",
		model: "gemini-2.5-flash-preview-tts",
		displayName: "Gemini 2.5 Flash Preview TTS",
		prefixCacheMode: "none",
		minCacheTokens: 0,
		reasoningField: null,
		reasoningTokensIncludedInCompletion: true,
		supportsStrictTools: false,
		recommendedMaxTools: 0,
		contextLimitTokens: 32_000,
		maxOutputTokens: 8_192,
		rfCompliant: false,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 500_000,
		costHitMicroUsdPerM: 500_000,
		costOutMicroUsdPerM: 10_000_000,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: "Manifest V2 tts_cloud legacy preview fallback estimate pending live sync.",
	}),
	Object.freeze({
		provider: "gemini",
		model: "gemini-3.5-live-translate-preview",
		displayName: "Gemini 3.5 Live Translate Preview",
		prefixCacheMode: "none",
		minCacheTokens: 0,
		reasoningField: null,
		reasoningTokensIncludedInCompletion: true,
		supportsStrictTools: false,
		recommendedMaxTools: 0,
		contextLimitTokens: 128_000,
		maxOutputTokens: 8_192,
		rfCompliant: false,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 500_000,
		costHitMicroUsdPerM: 500_000,
		costOutMicroUsdPerM: 2_000_000,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: "Manifest V2 stt_live_translate bidirectional translation estimate pending live sync.",
	}),
	Object.freeze({
		provider: "openai_compat",
		model: "gpt-6.2-sol",
		displayName: "GPT-6.2 Sol",
		prefixCacheMode: "implicit_4k",
		minCacheTokens: 1_024,
		reasoningField: "reasoning_content",
		reasoningTokensIncludedInCompletion: true,
		supportsStrictTools: true,
		recommendedMaxTools: 16,
		contextLimitTokens: 1_000_000,
		maxOutputTokens: 65_536,
		rfCompliant: false,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 3_000_000,
		costHitMicroUsdPerM: 300_000,
		costOutMicroUsdPerM: 15_000_000,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: "Manifest V2 active vision/critic model estimate pending live provider manifest sync.",
	}),
	Object.freeze({
		provider: "openrouter",
		model: "qwen/qwen3.5-flash",
		displayName: "Qwen 3.5 Flash",
		prefixCacheMode: "implicit_4k",
		minCacheTokens: 1_024,
		reasoningField: "reasoning_content",
		reasoningTokensIncludedInCompletion: true,
		supportsStrictTools: true,
		recommendedMaxTools: 14,
		contextLimitTokens: 1_000_000,
		maxOutputTokens: 65_536,
		rfCompliant: false,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 65_000,
		costHitMicroUsdPerM: 7_000,
		costOutMicroUsdPerM: 260_000,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: "OpenRouter baseline estimate (~$0.065/$0.007/$0.26); verify against live manifest.",
	}),
	Object.freeze({
		provider: "openrouter",
		model: "qwen/qwen3.6-plus",
		displayName: "Qwen 3.6 Plus",
		prefixCacheMode: "implicit_4k",
		minCacheTokens: 1_024,
		reasoningField: "reasoning_content",
		reasoningTokensIncludedInCompletion: true,
		supportsStrictTools: true,
		recommendedMaxTools: 14,
		contextLimitTokens: 1_000_000,
		maxOutputTokens: 65_536,
		rfCompliant: false,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 325_000,
		costHitMicroUsdPerM: 32_500,
		costOutMicroUsdPerM: 1_950_000,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: "OpenRouter Dec 2026: $0.325 in / $1.95 out; hit rate estimated at ~10% of miss.",
	}),
	Object.freeze({
		provider: "openrouter",
		model: "z-ai/glm-5",
		displayName: "GLM-5",
		prefixCacheMode: "implicit_4k",
		minCacheTokens: 1_024,
		reasoningField: "reasoning_content",
		reasoningTokensIncludedInCompletion: true,
		supportsStrictTools: true,
		recommendedMaxTools: 12,
		contextLimitTokens: 205_000,
		maxOutputTokens: 65_536,
		rfCompliant: false,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 600_000,
		costHitMicroUsdPerM: 60_000,
		costOutMicroUsdPerM: 1_920_000,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: "OpenRouter Dec 2026 host-dependent (~$0.415-$0.60 in / $1.92 out); conservative upper bound.",
	}),
	Object.freeze({
		provider: "openrouter",
		model: "moonshotai/kimi-k2",
		displayName: "Kimi K2",
		prefixCacheMode: "implicit_4k",
		minCacheTokens: 1_024,
		reasoningField: "reasoning_content",
		reasoningTokensIncludedInCompletion: true,
		supportsStrictTools: true,
		recommendedMaxTools: 12,
		contextLimitTokens: 262_000,
		maxOutputTokens: 65_536,
		rfCompliant: false,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 570_000,
		costHitMicroUsdPerM: 57_000,
		costOutMicroUsdPerM: 2_400_000,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: "OpenRouter Dec 2026 K2/K2.6 baseline: $0.57 in / $2.40 out; hit rate estimated at ~10%.",
	}),
	Object.freeze({
		provider: "yandexgpt",
		model: "yandexgpt",
		displayName: "YandexGPT",
		prefixCacheMode: "none",
		minCacheTokens: 0,
		reasoningField: null,
		reasoningTokensIncludedInCompletion: true,
		supportsStrictTools: false,
		recommendedMaxTools: 8,
		contextLimitTokens: 32_000,
		maxOutputTokens: 8_000,
		rfCompliant: true,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 2_110_000,
		costHitMicroUsdPerM: 2_110_000,
		costOutMicroUsdPerM: 2_110_000,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: "Yandex Cloud AI Studio: ~200 RUB/1M (Lite) to ~800 RUB/1M (Pro) at 95 RUB/USD.",
	}),
	Object.freeze({
		provider: "yandexgpt",
		model: "yandexgpt-lite",
		displayName: "YandexGPT Lite",
		prefixCacheMode: "none",
		minCacheTokens: 0,
		reasoningField: null,
		reasoningTokensIncludedInCompletion: true,
		supportsStrictTools: false,
		recommendedMaxTools: 8,
		contextLimitTokens: 32_000,
		maxOutputTokens: 8_000,
		rfCompliant: true,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 2_110_000,
		costHitMicroUsdPerM: 2_110_000,
		costOutMicroUsdPerM: 2_110_000,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: "Manifest V2 rf_chairside_fast Yandex Cloud AI Studio Lite (~200 RUB/1M at 95 RUB/USD).",
	}),
	Object.freeze({
		provider: "gigachat",
		model: "gigachat",
		displayName: "GigaChat",
		prefixCacheMode: "none",
		minCacheTokens: 0,
		reasoningField: null,
		reasoningTokensIncludedInCompletion: true,
		supportsStrictTools: false,
		recommendedMaxTools: 8,
		contextLimitTokens: 128_000,
		maxOutputTokens: 16_000,
		rfCompliant: true,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 1_050_000,
		costHitMicroUsdPerM: 1_050_000,
		costOutMicroUsdPerM: 1_050_000,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: "Sber / Cloud.ru: ~25-100 RUB/1M package-dependent (upper bound at 95 RUB/USD).",
	}),
	Object.freeze({
		provider: "gigachat",
		model: "GigaChat-2",
		displayName: "GigaChat 2",
		prefixCacheMode: "none",
		minCacheTokens: 0,
		reasoningField: null,
		reasoningTokensIncludedInCompletion: true,
		supportsStrictTools: false,
		recommendedMaxTools: 8,
		contextLimitTokens: 128_000,
		maxOutputTokens: 16_000,
		rfCompliant: true,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 1_050_000,
		costHitMicroUsdPerM: 1_050_000,
		costOutMicroUsdPerM: 1_050_000,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: "Manifest V2 rf_chairside_fast Sber GigaChat-2 estimate (~25-100 RUB/1M at 95 RUB/USD).",
	}),
	Object.freeze({
		provider: "gigachat",
		model: "GigaChat-2-Max",
		displayName: "GigaChat 2 Max",
		prefixCacheMode: "none",
		minCacheTokens: 0,
		reasoningField: null,
		reasoningTokensIncludedInCompletion: true,
		supportsStrictTools: false,
		recommendedMaxTools: 8,
		contextLimitTokens: 128_000,
		maxOutputTokens: 16_000,
		rfCompliant: true,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 3_160_000,
		costHitMicroUsdPerM: 3_160_000,
		costOutMicroUsdPerM: 3_160_000,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: "Manifest V2 rf_clinical_vision Sber GigaChat-2-Max estimate pending live sync.",
	}),
	Object.freeze({
		provider: "local_self_hosted",
		model: "qwen2.5-vl:7b",
		displayName: "Qwen 2.5 VL 7B (Self-Hosted)",
		prefixCacheMode: "none",
		minCacheTokens: 0,
		reasoningField: null,
		reasoningTokensIncludedInCompletion: true,
		supportsStrictTools: false,
		recommendedMaxTools: 6,
		contextLimitTokens: 32_000,
		maxOutputTokens: 4_096,
		// Fail-closed in static registry: remote Ollama endpoints must NOT bypass rf_only without localSelfHostedConfirmedRf: true.
		rfCompliant: false,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 0,
		costHitMicroUsdPerM: 0,
		costOutMicroUsdPerM: 0,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: "Self-hosted vision model; confirm clinic-LAN RF deployment explicitly before allowing under rf_only.",
	}),
	Object.freeze({
		provider: "local_self_hosted",
		model: "silero-vad-v5",
		displayName: "Silero VAD v5 (On-Device)",
		prefixCacheMode: "none",
		minCacheTokens: 0,
		reasoningField: null,
		reasoningTokensIncludedInCompletion: true,
		supportsStrictTools: false,
		recommendedMaxTools: 0,
		contextLimitTokens: 0,
		maxOutputTokens: 0,
		rfCompliant: true,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 0,
		costHitMicroUsdPerM: 0,
		costOutMicroUsdPerM: 0,
		costCacheWriteMultiplier: 1.0,
		pricingNote: "On-device MIT ONNX voice activity detector; zero cloud egress.",
	}),
	Object.freeze({
		provider: "local_self_hosted",
		model: "gigaam-v3-e2e-ctc-int8",
		displayName: "GigaAM v3 E2E CTC INT8 (On-Device)",
		prefixCacheMode: "none",
		minCacheTokens: 0,
		reasoningField: null,
		reasoningTokensIncludedInCompletion: true,
		supportsStrictTools: false,
		recommendedMaxTools: 0,
		contextLimitTokens: 0,
		maxOutputTokens: 2_048,
		rfCompliant: true,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 0,
		costHitMicroUsdPerM: 0,
		costOutMicroUsdPerM: 0,
		costCacheWriteMultiplier: 1.0,
		pricingNote: "On-device MIT ONNX Russian/CIS speech recognition; zero cloud egress.",
	}),
	Object.freeze({
		provider: "local_self_hosted",
		model: "gigaam-v4-zapformer-int8",
		displayName: "GigaAM v4 Zapformer INT8 (On-Device)",
		prefixCacheMode: "none",
		minCacheTokens: 0,
		reasoningField: null,
		reasoningTokensIncludedInCompletion: true,
		supportsStrictTools: false,
		recommendedMaxTools: 0,
		contextLimitTokens: 0,
		maxOutputTokens: 2_048,
		rfCompliant: true,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 0,
		costHitMicroUsdPerM: 0,
		costOutMicroUsdPerM: 0,
		costCacheWriteMultiplier: 1.0,
		pricingNote: "On-device MIT ONNX streaming Russian/CIS speech recognition; zero cloud egress.",
	}),
	Object.freeze({
		provider: "local_self_hosted",
		model: "moonshine-v2-intl-int8",
		displayName: "Moonshine v2 Intl INT8 (On-Device)",
		prefixCacheMode: "none",
		minCacheTokens: 0,
		reasoningField: null,
		reasoningTokensIncludedInCompletion: true,
		supportsStrictTools: false,
		recommendedMaxTools: 0,
		contextLimitTokens: 0,
		maxOutputTokens: 2_048,
		rfCompliant: true,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 0,
		costHitMicroUsdPerM: 0,
		costOutMicroUsdPerM: 0,
		costCacheWriteMultiplier: 1.0,
		pricingNote: "On-device MIT ONNX multilingual speech recognition; zero cloud egress.",
	}),
	Object.freeze({
		provider: "local_self_hosted",
		model: "sensevoice-small-int8",
		displayName: "SenseVoice Small INT8 (On-Device)",
		prefixCacheMode: "none",
		minCacheTokens: 0,
		reasoningField: null,
		reasoningTokensIncludedInCompletion: true,
		supportsStrictTools: false,
		recommendedMaxTools: 0,
		contextLimitTokens: 0,
		maxOutputTokens: 2_048,
		rfCompliant: true,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 0,
		costHitMicroUsdPerM: 0,
		costOutMicroUsdPerM: 0,
		costCacheWriteMultiplier: 1.0,
		pricingNote: "On-device Apache-2.0 ONNX speech recognition; zero cloud egress.",
	}),
	Object.freeze({
		provider: "local_self_hosted",
		model: "nvidia-parakeet-tdt-v3-int8",
		displayName: "NVIDIA Parakeet TDT v3 INT8 (On-Device)",
		prefixCacheMode: "none",
		minCacheTokens: 0,
		reasoningField: null,
		reasoningTokensIncludedInCompletion: true,
		supportsStrictTools: false,
		recommendedMaxTools: 0,
		contextLimitTokens: 0,
		maxOutputTokens: 2_048,
		rfCompliant: true,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 0,
		costHitMicroUsdPerM: 0,
		costOutMicroUsdPerM: 0,
		costCacheWriteMultiplier: 1.0,
		pricingNote: "On-device Apache-2.0 ONNX speech recognition; zero cloud egress.",
	}),
	Object.freeze({
		provider: "local_self_hosted",
		model: "whisper-large-v3-turbo-int8",
		displayName: "Whisper Large v3 Turbo INT8 (On-Device)",
		prefixCacheMode: "none",
		minCacheTokens: 0,
		reasoningField: null,
		reasoningTokensIncludedInCompletion: true,
		supportsStrictTools: false,
		recommendedMaxTools: 0,
		contextLimitTokens: 0,
		maxOutputTokens: 2_048,
		rfCompliant: true,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 0,
		costHitMicroUsdPerM: 0,
		costOutMicroUsdPerM: 0,
		costCacheWriteMultiplier: 1.0,
		pricingNote: "On-device ONNX Whisper speech recognition; zero cloud egress.",
	}),
]);

const MODEL_CAPABILITIES_MAP: ReadonlyMap<string, ModelCapabilitySpec> = new Map(
	MODEL_CAPABILITIES_LIST.map((spec) => [spec.model.toLowerCase(), spec]),
);

/**
 * Exact lookup after safe canonical normalization for known non-RF vendor prefixes
 * (`deepseek/`, `google/`, `openai/`, `anthropic/`).
 * Security: arbitrary prefixes like `openrouter/yandexgpt` or `proxy/gigachat` are NOT
 * stripped, so unknown/spoofed aliases always return `null` and fail closed under `rf_only`.
 */
const FOREIGN_CANONICAL_PREFIXES = new Set(["deepseek", "google", "openai", "anthropic"]);

export function getModelCapabilities(modelId: string | null | undefined): ModelCapabilitySpec | null {
	if (typeof modelId !== "string") return null;
	const key = modelId.trim().toLowerCase();
	if (!key) return null;
	const direct = MODEL_CAPABILITIES_MAP.get(key);
	if (direct) return direct;

	const slashIdx = key.indexOf("/");
	if (slashIdx > 0 && slashIdx < key.length - 1) {
		const prefix = key.slice(0, slashIdx);
		const suffix = key.slice(slashIdx + 1);
		if (FOREIGN_CANONICAL_PREFIXES.has(prefix)) {
			const canonical = MODEL_CAPABILITIES_MAP.get(suffix);
			// Only map when canonical model is itself foreign (never elevate prefix to rfCompliant).
			if (canonical && !canonical.rfCompliant) {
				return canonical;
			}
		}
	}
	return null;
}

/**
 * Returns `true` strictly for known models explicitly approved for `rf_only` residency.
 * Unknown models and foreign vendor-prefixed aliases always return `false` (fail-closed).
 */
export function isModelRfCompliant(modelId: string | null | undefined): boolean {
	const spec = getModelCapabilities(modelId);
	return spec !== null && spec.rfCompliant === true;
}

export interface ResolveModelCapabilitiesOptions {
	/**
	 * Explicit administrator confirmation that a self-hosted Ollama / vLLM / SGLang endpoint
	 * runs strictly inside the clinic LAN / RF contour. Never inferred from model name alone.
	 */
	readonly localSelfHostedConfirmedRf?: boolean | undefined;
}

function normalizeGenericProviderHint(
	rawProvider: string | null | undefined,
	normalizedModel: string,
): Exclude<ModelCapabilityProvider, "deepseek" | "gemini" | "yandexgpt" | "gigachat"> {
	const hint = (rawProvider ?? "").trim().toLowerCase();
	if (hint === "local_self_hosted" || hint === "ollama" || hint === "vllm" || hint === "sglang") {
		return "local_self_hosted";
	}
	if (hint === "groq") {
		return "groq";
	}
	if (hint === "openrouter" || normalizedModel.includes("/")) {
		return "openrouter";
	}
	return "openai_compat";
}

/**
 * Provider-agnostic capability resolver supporting ANY arbitrary, free, cheap, or self-hosted model
 * (Groq free, OpenRouter `:free`, Ollama, vLLM, SGLang, generic OpenAI-compatible relays).
 *
 * Security invariant: unknown/arbitrary models fail safe with `prefixCacheMode: "none"`,
 * `supportsStrictTools: false`, `reasoningField: null`, and `rfCompliant: false`
 * (unless the caller explicitly sets `provider: "local_self_hosted"` AND
 * `localSelfHostedConfirmedRf: true` for verified clinic-LAN deployments).
 */
export function resolveModelCapabilities(
	rawModelId: string,
	rawProvider?: string | null,
	options?: ResolveModelCapabilitiesOptions,
): ModelCapabilitySpec {
	const exact = getModelCapabilities(rawModelId);
	if (exact) return exact;

	const cleanModel = typeof rawModelId === "string" ? rawModelId.trim() : "";
	const normalizedModel = cleanModel.toLowerCase();
	const provider = normalizeGenericProviderHint(rawProvider, normalizedModel);
	const isLocalConfirmedRf =
		provider === "local_self_hosted" && options?.localSelfHostedConfirmedRf === true;
	const isLikelyFree =
		normalizedModel.endsWith(":free") || normalizedModel.includes(":free/");

	return Object.freeze({
		provider,
		model: cleanModel || "unknown-model",
		displayName: cleanModel || "Custom OpenAI-compatible model",
		prefixCacheMode: "none",
		minCacheTokens: 0,
		reasoningField: null,
		reasoningTokensIncludedInCompletion: true,
		supportsStrictTools: false,
		recommendedMaxTools: 10,
		contextLimitTokens: 32_000,
		maxOutputTokens: 8_192,
		rfCompliant: isLocalConfirmedRf,
		offPeakPricing: NO_OFF_PEAK,
		costMissMicroUsdPerM: 0,
		costHitMicroUsdPerM: 0,
		costOutMicroUsdPerM: 0,
		costCacheWriteMultiplier: 1.0,
		priceEstimated: true,
		pricingNote: isLocalConfirmedRf
			? "Clinic-LAN self-hosted model (Ollama/vLLM/SGLang); confirmed local RF contour, zero cloud cost."
			: isLikelyFree
				? "Unregistered free-tier model; conservative defaults (no strict tools, no cache assumptions, blocked under rf_only)."
				: "Unregistered arbitrary model; conservative defaults (no strict tools, no cache assumptions, blocked under rf_only).",
	});
}

export type ModelResidencyCheckResult =
	| { readonly allowed: true; readonly spec: ModelCapabilitySpec }
	| {
			readonly allowed: false;
			readonly code: "UNKNOWN_MODEL" | "RF_ONLY_POLICY_VIOLATION";
			readonly reason: string;
	  };

/**
 * Fail-closed 152-FZ residency check. Under `rf_only`, unknown and foreign models are strictly blocked.
 */
export function checkModelResidencyPolicy(
	modelId: string,
	residency: DataResidencyMode,
): ModelResidencyCheckResult {
	const spec = getModelCapabilities(modelId);
	if (!spec) {
		return {
			allowed: false,
			code: "UNKNOWN_MODEL",
			reason: `Model "${modelId}" is not registered in MODEL_CAPABILITIES_REGISTRY.`,
		};
	}
	if (residency === "rf_only" && !spec.rfCompliant) {
		return {
			allowed: false,
			code: "RF_ONLY_POLICY_VIOLATION",
			reason: `Model "${spec.model}" (${spec.provider}) is blocked under rf_only residency policy. Allowed RF models: yandexgpt, yandexgpt-lite, gigachat, GigaChat-2, GigaChat-2-Max, and verified on-device STT weights.`,
		};
	}
	return { allowed: true, spec };
}

function parseUtcHourWindow(windowStr: string): readonly [number, number] | null {
	const match = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/.exec(windowStr.trim());
	if (!match?.[1] || !match[2] || !match[3] || !match[4]) return null;
	const startMin = Number.parseInt(match[1], 10) * 60 + Number.parseInt(match[2], 10);
	const endMin = Number.parseInt(match[3], 10) * 60 + Number.parseInt(match[4], 10);
	if (startMin < 0 || endMin > 1440 || startMin >= endMin) return null;
	return [startMin, endMin];
}

export function isModelOffPeakUtc(
	spec: ModelCapabilitySpec,
	timestampMs: number,
): boolean {
	if (!spec.offPeakPricing.enabled || !Number.isFinite(timestampMs)) {
		return false;
	}
	const date = new Date(timestampMs);
	const day = date.getUTCDay();
	if (spec.offPeakPricing.weekendsAllDay && (day === 0 || day === 6)) {
		return true;
	}
	const minuteOfDay = date.getUTCHours() * 60 + date.getUTCMinutes();
	for (const w of spec.offPeakPricing.windowsUtc) {
		const bounds = parseUtcHourWindow(w);
		if (bounds && minuteOfDay >= bounds[0] && minuteOfDay < bounds[1]) {
			return true;
		}
	}
	return false;
}

export interface EstimateModelCostInput {
	readonly modelId: string;
	readonly promptTokens: number;
	readonly cachedPromptTokens?: number | undefined;
	readonly cacheWriteTokens?: number | undefined;
	readonly completionTokens: number;
	readonly reasoningTokens?: number | undefined;
	readonly reasoningIncludedInCompletion?: boolean | undefined;
	readonly timestampMs?: number | undefined;
	readonly offPeak?: boolean | undefined;
}

function toSafeNonNegInt(value: unknown): number {
	if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
	return Math.min(Number.MAX_SAFE_INTEGER, Math.trunc(value));
}

/**
 * Estimates integer micro-USD cost for a call using registry rates.
 * Returns `null` if `modelId` is not registered (fail-explicit, zero fake defaults).
 */
export function estimateModelCostMicroUsd(input: EstimateModelCostInput): number | null {
	const spec = getModelCapabilities(input.modelId);
	if (!spec) return null;

	const offPeak =
		input.offPeak ??
		(input.timestampMs !== undefined
			? isModelOffPeakUtc(spec, input.timestampMs)
			: false);

	const missRate =
		offPeak && spec.offPeakCostMissMicroUsdPerM !== undefined
			? spec.offPeakCostMissMicroUsdPerM
			: spec.costMissMicroUsdPerM;
	const hitRate =
		offPeak && spec.offPeakCostHitMicroUsdPerM !== undefined
			? spec.offPeakCostHitMicroUsdPerM
			: spec.costHitMicroUsdPerM;
	const outRate =
		offPeak && spec.offPeakCostOutMicroUsdPerM !== undefined
			? spec.offPeakCostOutMicroUsdPerM
			: spec.costOutMicroUsdPerM;

	const promptTokens = toSafeNonNegInt(input.promptTokens);
	const cachedPromptTokens = Math.min(promptTokens, toSafeNonNegInt(input.cachedPromptTokens));
	const maxCacheWrite = Math.max(0, promptTokens - cachedPromptTokens);
	const cacheWriteTokens = Math.min(maxCacheWrite, toSafeNonNegInt(input.cacheWriteTokens));
	const plainMissTokens = Math.max(0, promptTokens - cachedPromptTokens - cacheWriteTokens);

	const completionTokens = toSafeNonNegInt(input.completionTokens);
	const reasoningTokens = toSafeNonNegInt(input.reasoningTokens);
	const reasoningIncluded =
		input.reasoningIncludedInCompletion ?? spec.reasoningTokensIncludedInCompletion;
	const billableOutputTokens = reasoningIncluded
		? completionTokens
		: completionTokens + reasoningTokens;

	const writeRate = Math.ceil(missRate * spec.costCacheWriteMultiplier);
	const promptCost = Math.ceil(
		(plainMissTokens * missRate +
			cacheWriteTokens * writeRate +
			cachedPromptTokens * hitRate) /
			1_000_000,
	);
	const outputCost = Math.ceil((billableOutputTokens * outRate) / 1_000_000);
	return promptCost + outputCost;
}

// ─────────────────────────────────────────────────────────────────────────────
// Universal Provider Usage Normalizer (DeepSeek / OpenAI / Gemini / Anthropic)
// ─────────────────────────────────────────────────────────────────────────────

export type UsageWireFormat = "deepseek" | "openai" | "gemini" | "anthropic" | "unknown";

export interface NormalizedProviderUsage {
	readonly ok: boolean;
	readonly format: UsageWireFormat;
	/** Total prompt tokens including cached reads and cache writes (unified across all providers). */
	readonly totalPromptTokens: number;
	/** Alias equal to `totalPromptTokens` for compatibility with `TokenUsageMeta`. */
	readonly promptTokens: number;
	readonly cachedPromptTokens: number;
	readonly cacheWriteTokens: number;
	/** Uncached billable prompt tokens (`totalPromptTokens - cachedPromptTokens - cacheWriteTokens`). */
	readonly uncachedPromptTokens: number;
	readonly completionTokens: number;
	readonly reasoningTokens: number;
	readonly totalTokens: number;
	readonly reasoningIncludedInCompletion: boolean;
	readonly hadMalformedFields: boolean;
	readonly warnings: readonly string[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readTokenField(
	obj: Record<string, unknown>,
	key: string,
	warnings: string[],
): { readonly present: boolean; readonly value: number } {
	if (!(key in obj)) {
		return { present: false, value: 0 };
	}
	const raw = Reflect.get(obj, key);
	if (raw === undefined || raw === null) {
		return { present: false, value: 0 };
	}
	if (typeof raw !== "number" || !Number.isFinite(raw)) {
		warnings.push(`Malformed non-numeric token field "${key}"`);
		return { present: true, value: 0 };
	}
	if (raw < 0) {
		warnings.push(`Negative token field "${key}" clamped to 0`);
		return { present: true, value: 0 };
	}
	if (!Number.isInteger(raw)) {
		warnings.push(`Fractional token field "${key}" truncated to integer`);
	}
	return { present: true, value: Math.min(Number.MAX_SAFE_INTEGER, Math.trunc(raw)) };
}

function buildEmptyUsage(warning: string): NormalizedProviderUsage {
	return {
		ok: false,
		format: "unknown",
		totalPromptTokens: 0,
		promptTokens: 0,
		cachedPromptTokens: 0,
		cacheWriteTokens: 0,
		uncachedPromptTokens: 0,
		completionTokens: 0,
		reasoningTokens: 0,
		totalTokens: 0,
		reasoningIncludedInCompletion: true,
		hadMalformedFields: true,
		warnings: [warning],
	};
}

/**
 * Normalizes raw usage payloads from DeepSeek, OpenAI/OpenRouter, Gemini native,
 * and Anthropic into a single non-negative integer contract.
 * Never returns `NaN`, `Infinity`, negative values, or `cachedPromptTokens > promptTokens`.
 */
export function normalizeProviderUsage(rawPayload: unknown): NormalizedProviderUsage {
	if (!isPlainObject(rawPayload)) {
		return buildEmptyUsage("Usage payload is not a plain object");
	}

	const warnings: string[] = [];
	const usageObj = isPlainObject(Reflect.get(rawPayload, "usage"))
		? Reflect.get(rawPayload, "usage")
		: isPlainObject(Reflect.get(rawPayload, "usageMetadata"))
			? Reflect.get(rawPayload, "usageMetadata")
			: rawPayload;

	if (!isPlainObject(usageObj)) {
		return buildEmptyUsage("Nested usage object is invalid");
	}

	// 1. Gemini native (`usageMetadata`: promptTokenCount / cachedContentTokenCount / candidatesTokenCount / thoughtsTokenCount)
	if (
		"promptTokenCount" in usageObj ||
		"candidatesTokenCount" in usageObj ||
		"cachedContentTokenCount" in usageObj ||
		"thoughtsTokenCount" in usageObj
	) {
		const prompt = readTokenField(usageObj, "promptTokenCount", warnings);
		const cached = readTokenField(usageObj, "cachedContentTokenCount", warnings);
		const candidates = readTokenField(usageObj, "candidatesTokenCount", warnings);
		const thoughts = readTokenField(usageObj, "thoughtsTokenCount", warnings);
		const totalRaw = readTokenField(usageObj, "totalTokenCount", warnings);

		const clampedCached = Math.min(prompt.value, cached.value);
		if (cached.value > prompt.value) {
			warnings.push("cachedContentTokenCount exceeded promptTokenCount; clamped");
		}
		const uncachedPromptTokens = Math.max(0, prompt.value - clampedCached);
		const computedTotal = prompt.value + candidates.value + thoughts.value;
		return {
			ok: true,
			format: "gemini",
			totalPromptTokens: prompt.value,
			promptTokens: prompt.value,
			cachedPromptTokens: clampedCached,
			cacheWriteTokens: 0,
			uncachedPromptTokens,
			completionTokens: candidates.value,
			reasoningTokens: thoughts.value,
			totalTokens: totalRaw.value > 0 ? Math.max(totalRaw.value, computedTotal) : computedTotal,
			reasoningIncludedInCompletion: false,
			hadMalformedFields: warnings.length > 0,
			warnings,
		};
	}

	// 2. Anthropic (`input_tokens` excludes cache read and cache creation tokens).
	if (
		"input_tokens" in usageObj ||
		"output_tokens" in usageObj ||
		"cache_read_input_tokens" in usageObj ||
		"cache_creation_input_tokens" in usageObj
	) {
		const uncachedInput = readTokenField(usageObj, "input_tokens", warnings);
		const cacheRead = readTokenField(usageObj, "cache_read_input_tokens", warnings);
		const cacheWrite = readTokenField(usageObj, "cache_creation_input_tokens", warnings);
		const output = readTokenField(usageObj, "output_tokens", warnings);

		const promptTokens = uncachedInput.value + cacheRead.value + cacheWrite.value;
		const totalTokens = promptTokens + output.value;
		return {
			ok: true,
			format: "anthropic",
			totalPromptTokens: promptTokens,
			promptTokens,
			cachedPromptTokens: cacheRead.value,
			cacheWriteTokens: cacheWrite.value,
			uncachedPromptTokens: uncachedInput.value,
			completionTokens: output.value,
			reasoningTokens: 0,
			totalTokens,
			reasoningIncludedInCompletion: true,
			hadMalformedFields: warnings.length > 0,
			warnings,
		};
	}

	// 3. DeepSeek / OpenAI / OpenRouter
	if (
		"prompt_tokens" in usageObj ||
		"completion_tokens" in usageObj ||
		"prompt_cache_hit_tokens" in usageObj ||
		"prompt_cache_miss_tokens" in usageObj
	) {
		const isDeepSeek =
			"prompt_cache_hit_tokens" in usageObj || "prompt_cache_miss_tokens" in usageObj;
		const promptRaw = readTokenField(usageObj, "prompt_tokens", warnings);
		const dsHit = readTokenField(usageObj, "prompt_cache_hit_tokens", warnings);
		const dsMiss = readTokenField(usageObj, "prompt_cache_miss_tokens", warnings);
		const completion = readTokenField(usageObj, "completion_tokens", warnings);
		const totalRaw = readTokenField(usageObj, "total_tokens", warnings);

		const promptDetailsRaw = Reflect.get(usageObj, "prompt_tokens_details");
		const promptDetails = isPlainObject(promptDetailsRaw) ? promptDetailsRaw : null;
		const oaCached = promptDetails
			? readTokenField(promptDetails, "cached_tokens", warnings)
			: { present: false, value: 0 };

		const completionDetailsRaw = Reflect.get(usageObj, "completion_tokens_details");
		const completionDetails = isPlainObject(completionDetailsRaw)
			? completionDetailsRaw
			: null;
		const detailsReasoning = completionDetails
			? readTokenField(completionDetails, "reasoning_tokens", warnings)
			: { present: false, value: 0 };
		const topReasoning = readTokenField(usageObj, "reasoning_tokens", warnings);

		const promptTokens =
			promptRaw.present && promptRaw.value > 0
				? promptRaw.value
				: dsHit.value + dsMiss.value;
		const rawCached = dsHit.present ? dsHit.value : oaCached.value;
		const clampedCached = Math.min(promptTokens, rawCached);
		if (rawCached > promptTokens) {
			warnings.push("Cached prompt tokens exceeded prompt_tokens; clamped");
		}
		const uncachedPromptTokens = Math.max(0, promptTokens - clampedCached);
		const reasoningTokens = detailsReasoning.present
			? detailsReasoning.value
			: topReasoning.value;
		const computedTotal = promptTokens + completion.value;
		return {
			ok: true,
			format: isDeepSeek ? "deepseek" : "openai",
			totalPromptTokens: promptTokens,
			promptTokens,
			cachedPromptTokens: clampedCached,
			cacheWriteTokens: 0,
			uncachedPromptTokens,
			completionTokens: completion.value,
			reasoningTokens,
			totalTokens: totalRaw.value > 0 ? Math.max(totalRaw.value, computedTotal) : computedTotal,
			reasoningIncludedInCompletion: true,
			hadMalformedFields: warnings.length > 0,
			warnings,
		};
	}

	return buildEmptyUsage("No recognized provider usage fields found");
}
