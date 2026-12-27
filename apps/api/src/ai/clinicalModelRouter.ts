/**
 * @file clinicalModelRouter.ts
 * @description Intelligent dynamic task-based model router for DENTE Chairside AI Copilot.
 * Mandate 8b: <= 180 lines, zero hallucination, strict clinical tier classification.
 */

import {
	type AgentRouterChatMessage,
	DEFAULT_AGENTROUTER_MODEL,
	DEFAULT_ANTHROPIC_MODEL,
	DEFAULT_DEEPSEEK_MODEL,
	DEFAULT_GEMINI_MODEL,
	DEFAULT_GROQ_MODEL,
	DEFAULT_OPENAI_MODEL,
} from "./router/routerTypes.js";
import { isGroqModel } from "./router/modelAdapters.js";
import {
	type GoogleDecisionResultMode,
	type GoogleDecisionsClient,
	triageClinicalPromptWithDecisions,
} from "./router/googleDecisionsClient.js";
import { agentRouterClient } from "./agentRouterClient.js";
import {
	AiByokKeyRequiredError,
	AiPrivacyBlockedError,
	type AiPrivacyMode,
	getActiveAiPrivacyContext,
	isRfOrLocalAiTarget,
} from "./privacy/index.js";

import {
	getActiveModelManifestV2,
	isRecordedModelUnavailable,
	SEED_MODEL_MANIFEST_V2,
} from "./modelManifestV2.js";
import {
	isDirectProviderFallbackAllowed,
	resolveSealedGatewayBaseUrl,
} from "./sealedGatewayTransport.js";

export const SOTA_SMART_CASCADE: readonly string[] =
	SEED_MODEL_MANIFEST_V2.slots.clinical_reasoning.models;

export const SOTA_FAST_CASCADE: readonly string[] =
	SEED_MODEL_MANIFEST_V2.slots.chairside_fast.models;

function inferProviderForCascadeModel(
	candidate: string,
	slotProvider?: string | undefined,
): { readonly provider: string; readonly baseUrl?: string | undefined } {
	const lower = candidate.toLowerCase();
	if (isGroqModel(candidate) || lower.includes("gpt-oss")) {
		// F27/MP-3: no direct third-party endpoint — provider is kept for key-pool
		// resolution, but the endpoint base URL is decided by the manifest/relay layer.
		return { provider: "groq" };
	}
	if (
		lower.startsWith("deepseek/")
	) {
		// Relay automatically fails over dl_new (2 keys, KV-cache) -> modular (13 keys) for the same model.
		return { provider: "dl_new" };
	}
	if (
		lower.startsWith("minimaxai/") ||
		lower.startsWith("zai-org/") ||
		lower.startsWith("qwen/qwen3.8-")
	) {
		return { provider: "modular" };
	}
	if (
		lower.startsWith("vertex_ai/") ||
		lower === "gemini-4-argon" ||
		lower === "gemini-3.7-flash" ||
		lower === "gemini-3.1-pro-preview" ||
		lower === "gemini-2.5-flash-image" ||
		lower.startsWith("gemini-3.5-transcribe")
	) {
		return { provider: "cloptima" };
	}
	if (lower === "deepseek-v4.1-flash" || lower === "deepseek-v4.1-flash-1214") {
		return { provider: "agentrouter" };
	}
	if (lower.startsWith("gpt-")) {
		return { provider: slotProvider || "agentrouter" };
	}
	if (lower.startsWith("claude-")) {
		return { provider: slotProvider || "agentrouter" };
	}
	if (lower.startsWith("gemini-") || lower.startsWith("gemma-")) {
		// Do not let slotProvider="agentrouter" hijack Gemini reserve fallbacks away from Google.
		return { provider: slotProvider && slotProvider !== "agentrouter" ? slotProvider : "gemini" };
	}
	return { provider: slotProvider || "agentrouter" };
}

function resolveCascadeModel(
	cascade: readonly string[],
	isModelBannedFn?: (m: string) => boolean,
	slotProvider?: string | undefined,
): { model: string; provider: string; baseUrl?: string; isFallback: boolean } {
	const checkBanned =
		isModelBannedFn ?? ((m: string) => agentRouterClient.isModelBanned(m));

	for (let i = 0; i < cascade.length; i++) {
		const candidate = cascade[i];
		if (!candidate) continue;
		if (!checkBanned(candidate)) {
			const resolved = inferProviderForCascadeModel(candidate, slotProvider);
			return {
				model: candidate,
				provider: resolved.provider,
				...(resolved.baseUrl ? { baseUrl: resolved.baseUrl } : {}),
				isFallback: i > 0,
			};
		}
	}

	const fallback = cascade[cascade.length - 1] || "openai/gpt-oss-120b";
	const resolved = inferProviderForCascadeModel(fallback, slotProvider);
	return {
		model: fallback,
		provider: resolved.provider,
		...(resolved.baseUrl ? { baseUrl: resolved.baseUrl } : {}),
		isFallback: true,
	};
}

export type ClinicalTaskTier =
	| "chairside_fast"
	| "clinical_reasoning"
	| "clinical_vision"
	| "custom_byok";

/**
 * F27/MP-1: every server-managed (non-BYOK, non-RF) chat decision is routed
 * through the Sealed Relay declared by the active ModelManifestV2 — never to
 * a direct provider endpoint (agentrouter.org / Google / Groq).
 */
function resolveManifestRelayBaseUrl(manifest: ReturnType<typeof getActiveModelManifestV2>): string {
	const configured = process.env.DENTE_AI_GATEWAY_URL?.trim();
	const relay = configured || manifest.sealedRelayBaseUrl?.trim();
	if (!relay) {
		return resolveSealedGatewayBaseUrl();
	}
	return relay.replace(/\/+$/, "");
}

export interface ClinicalRoutingDecision {
	model: string;
	tier: ClinicalTaskTier;
	rationale: string;
	provider: string;
	apiKey?: string | undefined;
	baseUrl?: string | undefined;
}

export interface ClinicalRoutingParams {
	messages: AgentRouterChatMessage[];
	speedMode?: "turbo" | "deep_reasoning" | undefined;
	doctorSpecialization?: string | undefined;
	modelRoutingMode?: "server_managed" | "custom_byok" | undefined;
	byokProvider?: string | undefined;
	byokApiKey?: string | undefined;
	byokModel?: string | undefined;
	byokBaseUrl?: string | undefined;
	isModelBanned?: ((model: string) => boolean) | undefined;
	privacyMode?: AiPrivacyMode | undefined;
	organizationId?: string | null | undefined;
	rfProvider?: string | undefined;
	rfModel?: string | undefined;
	rfBaseUrl?: string | undefined;
}

const VISION_KEYWORDS = [
	"рентген", "кнкт", "клкт", "снимок", "визиограф",
	"ортопантомограмма", "прицельный", "оптг", "панорамный",
	"radiograph", "cbct", "xray", "dicom", "image",
];

const REASONING_KEYWORDS = [
	"протокол операции", "синус-лифтинг", "остеоинтеграция",
	"имплантация", "план лечения", "дифференциальн", "осложнени",
	"взаимодействи", "аллерги", "смета", "касса", "фискальн",
	"surgery", "osteointegration", "differential", "treatment plan",
];

function isClinicallyComplexQuery(
	text: string,
	messages: AgentRouterChatMessage[],
): boolean {
	if (REASONING_KEYWORDS.some((kw) => text.includes(kw))) {
		return true;
	}
	const fdiMatches = text.match(/\b[1-8][1-8]\b/g);
	if (fdiMatches && new Set(fdiMatches).size >= 2) {
		return true;
	}
	if (/k0[0-8]\.\d/i.test(text)) {
		return true;
	}
	const toolTurns = messages.filter((m) => m.role === "tool").length;
	if (toolTurns >= 2) {
		return true;
	}
	const clauses = text
		.split(/[.;?!\n]+/)
		.filter((part) => part.trim().length > 12);
	return (
		clauses.length >= 3 &&
		/(зуб|канал|коронк|имплант|анестез|кариес|пульпит|периодонт|протокол|жалоб|статус)/i.test(
			text,
		)
	);
}

/**
 * Classifies clinical dialogue and returns optimal model, tier and endpoint config.
 */
export function routeClinicalTask(params: ClinicalRoutingParams): ClinicalRoutingDecision {
	const {
		messages,
		speedMode,
		modelRoutingMode = "server_managed",
		byokProvider,
		byokApiKey,
		byokModel,
		byokBaseUrl,
	} = params;

	const effectivePrivacyMode =
		params.privacyMode ?? getActiveAiPrivacyContext()?.privacyMode;
	if (effectivePrivacyMode === "disabled") {
		throw new AiPrivacyBlockedError(
			"AI_PRIVACY_DISABLED",
			"Маршрутизация клинического ИИ заблокирована политикой клиники (disabled).",
			"disabled",
		);
	}

	// 1. Custom BYOK Routing (Advanced doctor mode) — fail-closed 402 without platform fallback (MINE-08)
	const normalizedByokProvider = (byokProvider || "gemini").toLowerCase();
	const isKeylessLocalByok =
		normalizedByokProvider === "ollama" || normalizedByokProvider === "local_ollama";
	const hasByokKey = Boolean(byokApiKey && byokApiKey.trim().length > 0);
	if (modelRoutingMode === "custom_byok" && !hasByokKey && !isKeylessLocalByok) {
		throw new AiByokKeyRequiredError();
	}
	if (modelRoutingMode === "custom_byok" && (hasByokKey || isKeylessLocalByok)) {
		const activeManifest = getActiveModelManifestV2();
		const provider = normalizedByokProvider;
		let effectiveModel =
			byokModel ||
			activeManifest.slots.clinical_vision.models[0] ||
			activeManifest.slots.chairside_fast.models[0] ||
			"";
		let effectiveBaseUrl = byokBaseUrl;

		if (provider === "anthropic") {
			effectiveModel = byokModel || DEFAULT_ANTHROPIC_MODEL;
		} else if (provider === "openai") {
			effectiveModel =
				byokModel ||
				activeManifest.slots.flagship_vision_critic.models[0] ||
				DEFAULT_OPENAI_MODEL;
			effectiveBaseUrl = byokBaseUrl || "https://api.openai.com/v1";
		} else if (provider === "groq") {
			effectiveModel = byokModel || DEFAULT_GROQ_MODEL;
			effectiveBaseUrl = byokBaseUrl || "https://api.groq.com/openai/v1";
		} else if (provider === "deepseek") {
			effectiveModel =
				byokModel ||
				activeManifest.slots.clinical_reasoning.models[0] ||
				DEFAULT_DEEPSEEK_MODEL;
			effectiveBaseUrl = byokBaseUrl || "https://api.deepseek.com/v1";
		} else if (provider === "yandex" || provider === "yandexgpt") {
			effectiveModel = byokModel || "yandexgpt";
			effectiveBaseUrl = byokBaseUrl || "https://llm.api.cloud.yandex.net/foundationModels/v1";
		} else if (provider === "gigachat") {
			effectiveModel = byokModel || "GigaChat-Pro";
			effectiveBaseUrl = byokBaseUrl || "https://gigachat.devices.sberbank.ru/api/v1";
		} else if (provider === "ollama" || provider === "local_ollama") {
			effectiveModel = byokModel || process.env.LOCAL_LLM_MODEL?.trim() || "llama3.1:8b";
			effectiveBaseUrl =
				byokBaseUrl || process.env.LOCAL_LLM_BASE_URL?.trim() || "http://127.0.0.1:11434/v1";
		} else if (provider === "gemini") {
			effectiveModel =
				byokModel ||
				activeManifest.slots.clinical_vision.models[0] ||
				DEFAULT_GEMINI_MODEL;
		}

		if (
			effectivePrivacyMode === "rf_only" &&
			!isRfOrLocalAiTarget(provider, effectiveBaseUrl)
		) {
			throw new AiPrivacyBlockedError(
				"AI_PRIVACY_RF_ONLY_BLOCKED",
				`BYOK-провайдер "${provider}" недоступен в режиме 152-ФЗ "rf_only".`,
				"rf_only",
				provider,
			);
		}

		return {
			model: effectiveModel,
			tier: "custom_byok",
			provider,
			...(hasByokKey ? { apiKey: byokApiKey?.trim() } : {}),
			baseUrl: effectiveBaseUrl,
			rationale: `Пользовательский ключ (${provider}: ${effectiveModel})`,
		};
	}

	// 1.5. RF-Only Local / Sovereign Provider Cascade
	if (effectivePrivacyMode === "rf_only") {
		const localBaseUrl = process.env.LOCAL_LLM_BASE_URL?.trim();
		const byokRfProvider =
			byokProvider && isRfOrLocalAiTarget(byokProvider, byokBaseUrl)
				? byokProvider.toLowerCase()
				: undefined;
		const rfProvider =
			params.rfProvider ??
			byokRfProvider ??
			(localBaseUrl ? "ollama" : process.env.GIGACHAT_API_KEY?.trim() ? "gigachat" : "yandexgpt");
		const rfModel =
			params.rfModel ??
			(byokRfProvider && byokModel ? byokModel : undefined) ??
			(rfProvider === "ollama" || rfProvider === "local_ollama"
				? process.env.LOCAL_LLM_MODEL?.trim() || "llama3.1:8b"
				: rfProvider === "gigachat"
					? process.env.GIGACHAT_MODEL?.trim() || "GigaChat-Pro"
					: process.env.YANDEX_GPT_MODEL?.trim() || "yandexgpt");
		const isLocalRf = rfProvider === "ollama" || rfProvider === "local_ollama";
		const directRfAllowed = isDirectProviderFallbackAllowed() || Boolean(byokRfProvider);
		const rfBaseUrl =
			params.rfBaseUrl ??
			(byokRfProvider && byokBaseUrl ? byokBaseUrl : undefined) ??
			(isLocalRf
				? localBaseUrl || "http://127.0.0.1:11434/v1"
				: directRfAllowed
					? rfProvider === "gigachat"
						? "https://gigachat.devices.sberbank.ru/api/v1"
						: "https://llm.api.cloud.yandex.net/foundationModels/v1"
					: resolveSealedGatewayBaseUrl({ privacyMode: "rf_only" }));
		return {
			model: rfModel,
			tier: speedMode === "deep_reasoning" ? "clinical_reasoning" : "chairside_fast",
			provider: rfProvider,
			baseUrl: rfBaseUrl,
			rationale: `Локальный или российский контур (${rfProvider}: ${rfModel})`,
		};
	}

	// 2. Server-Managed Routing: Task classification (dvachbot/stomchat SOTA cascade)
	const lastUserMessage = [...messages].reverse().find((m) => m.role === "user");
	const text = (lastUserMessage?.content || "").toLowerCase();

	// Tier A: Multimodal Vision
	const activeManifest = getActiveModelManifestV2();
	const isVisionTask = VISION_KEYWORDS.some((kw) => text.includes(kw));
	if (isVisionTask) {
		const isBannedOrUnavailable = (m: string): boolean =>
			Boolean(params.isModelBanned?.(m)) ||
			isRecordedModelUnavailable("clinical_vision", m) ||
			(activeManifest.slots.clinical_vision.deprecatedModels?.includes(m) ?? false);
		const selected = resolveCascadeModel(
			activeManifest.slots.clinical_vision.models,
			isBannedOrUnavailable,
			activeManifest.slots.clinical_vision.provider,
		);
		return {
			model: selected.model,
			tier: "clinical_vision",
			provider: selected.provider,
			// F27/MP-1: relay-enforced endpoint for server-managed chat.
			baseUrl: resolveManifestRelayBaseUrl(activeManifest),
			rationale: selected.isFallback
				? `Автопереключение на резервную модель ${selected.model}`
				: "Мультимодальный анализ рентгенологических данных и фотопротокола",
		};
	}

	// Tier B: Clinical Deep Reasoning
	const isReasoningTask =
		speedMode === "deep_reasoning" || isClinicallyComplexQuery(text, messages);

	if (isReasoningTask) {
		const isBannedOrUnavailable = (m: string): boolean =>
			Boolean(params.isModelBanned?.(m)) ||
			isRecordedModelUnavailable("clinical_reasoning", m) ||
			(activeManifest.slots.clinical_reasoning.deprecatedModels?.includes(m) ?? false);
		const selected = resolveCascadeModel(
			activeManifest.slots.clinical_reasoning.models,
			isBannedOrUnavailable,
			activeManifest.slots.clinical_reasoning.provider,
		);
		return {
			model: selected.model,
			tier: "clinical_reasoning",
			provider: selected.provider,
			// F27/MP-1: relay-enforced endpoint for server-managed chat.
			baseUrl: resolveManifestRelayBaseUrl(activeManifest),
			rationale: selected.isFallback
				? `Автопереключение на резервную модель ${selected.model}`
				: "Глубокое клиническое мышление, хирургические протоколы и расчёты",
		};
	}

	// Tier C: Fast Chairside
	const isBannedOrUnavailable = (m: string): boolean =>
		Boolean(params.isModelBanned?.(m)) ||
		isRecordedModelUnavailable("chairside_fast", m) ||
		(activeManifest.slots.chairside_fast.deprecatedModels?.includes(m) ?? false);
	const selected = resolveCascadeModel(
		activeManifest.slots.chairside_fast.models,
		isBannedOrUnavailable,
		activeManifest.slots.chairside_fast.provider,
	);
	return {
		model: selected.model,
		tier: "chairside_fast",
		provider: selected.provider,
		// F27/MP-1: relay-enforced endpoint for server-managed chat.
		baseUrl: resolveManifestRelayBaseUrl(activeManifest),
		rationale: selected.isFallback
			? `Автопереключение на резервную модель ${selected.model}`
			: "Быстрый отклик у кресла",
	};
}

export interface ClinicalDecisionsPreGateParams extends ClinicalRoutingParams {
	readonly decisionsClient?: GoogleDecisionsClient | undefined;
	readonly enableDecisionsPreGate?: boolean | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly decisionsTimeoutMs?: number | undefined;
}

export interface ClinicalRoutingDecisionWithPreGate extends ClinicalRoutingDecision {
	readonly decisionsPreGateMode?: GoogleDecisionResultMode | undefined;
	readonly promptInjectionSuspected?: boolean | undefined;
	readonly promptInjectionScore?: number | undefined;
}

const DECISIONS_COMPLEXITY_UPGRADE_THRESHOLD = 0.78;

/**
 * Async clinical routing with 0-output-token Google Decisions API pre-gate (`Wave LLM-2`).
 * Strictly fail-open: under `rf_only`/`disabled`, missing keys, or any network/parse error,
 * returns the synchronous deterministic `routeClinicalTask` result with zero doctor disruption.
 */
export async function routeClinicalTaskWithDecisionsPreGate(
	params: ClinicalDecisionsPreGateParams,
): Promise<ClinicalRoutingDecisionWithPreGate> {
	const baseDecision = routeClinicalTask(params);

	if (
		params.enableDecisionsPreGate === false ||
		process.env.DENTE_AI_DECISIONS_PREGATE?.trim().toLowerCase() === "off" ||
		baseDecision.tier !== "chairside_fast" ||
		params.speedMode !== undefined ||
		params.modelRoutingMode === "custom_byok"
	) {
		return baseDecision;
	}

	const effectivePrivacyMode =
		params.privacyMode ?? getActiveAiPrivacyContext()?.privacyMode;
	const lastUserMessage = [...params.messages].reverse().find((m) => m.role === "user");
	const promptText =
		typeof lastUserMessage?.content === "string"
			? lastUserMessage.content.trim()
			: "";
	if (promptText.length < 12) {
		return baseDecision;
	}

	const triage = await triageClinicalPromptWithDecisions(promptText, {
		...(params.decisionsClient ? { client: params.decisionsClient } : {}),
		...(effectivePrivacyMode ? { privacyMode: effectivePrivacyMode } : {}),
		...(params.signal ? { signal: params.signal } : {}),
		timeoutMs: params.decisionsTimeoutMs ?? 2_500,
	});

	if (!triage.ok || triage.fallbackToDeterministic) {
		return {
			...baseDecision,
			decisionsPreGateMode: triage.mode,
		};
	}

	if (
		triage.recommendedTier === "clinical_reasoning" &&
		triage.tierConfidence >= DECISIONS_COMPLEXITY_UPGRADE_THRESHOLD
	) {
		const upgraded = routeClinicalTask({
			...params,
			speedMode: "deep_reasoning",
		});
		return {
			...upgraded,
			rationale: `${upgraded.rationale} (pre-gate ${triage.modelUsed ?? "decisions"})`,
			decisionsPreGateMode: triage.mode,
			promptInjectionSuspected: triage.promptInjectionSuspected,
			promptInjectionScore: triage.promptInjectionScore,
		};
	}

	return {
		...baseDecision,
		decisionsPreGateMode: triage.mode,
		promptInjectionSuspected: triage.promptInjectionSuspected,
		promptInjectionScore: triage.promptInjectionScore,
	};
}
