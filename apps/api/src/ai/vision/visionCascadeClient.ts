/**
 * visionCascadeClient.ts — Vision Multi-Provider Network Cascade & Key Rotation
 */

import {
	fetchWithProviderTimeout,
	keyRetryLimit,
	recordProviderKeyFailure,
	recordProviderKeySuccess,
	selectProviderKey,
} from "../../speech/keyPool.js";
import {
	GEMINI_BASE_URL,
	GEMINI_PROVIDER_ID,
	GROQ_BASE_URL,
	GROQ_PROVIDER_ID,
	hasExcessiveForeignScriptVisionOutput,
	type ProviderSlot,
} from "./visionTypes.js";
import { combineAbortSignals } from "../../lib/outboundCircuitBreaker.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import {
	AiPrivacyBlockedError,
	AiQuotaExceededError,
	prepareAiOutboundGuard,
	recordAiUsage,
	resolveCurrentOrganizationId,
	stripImageDataUrlMetadata,
} from "../privacy/index.js";
import { recordModelCallOutcome } from "../modelManifestV2.js";
import {
	executeSealedGatewayRequest,
	isDirectProviderFallbackAllowed,
	isLocalOnlyTarget,
	isSealedGatewayUrl,
	resolveOutboundAiBaseUrl,
	splitGatewayUrlAndPath,
} from "../sealedGatewayTransport.js";
import {
	compressImageBatchForByteBudget,
	GROQ_VISION_MAX_TOTAL_RAW_BYTES,
	GROQ_VISION_PREFLIGHT_TIERS,
	VISION_413_RETRY_TIERS,
} from "./imagePreprocessor.js";

const logger = createApiLogger("aiVisionCascadeClient");

const VISION_REQUEST_ID_RE =
	/\b(?:req(?:uest)?[_-]?id|trace[_-]?id|call[_-]?id|id)\s*[:=]\s*[A-Za-z0-9_-]+/gi;
const VISION_HTTP_413_WORD_RE = /\b413\b/;

/**
 * Word-boundary HTTP 413 / Payload Too Large detector (`03_TRAPS` / `vision.py`):
 * strips request IDs and uses `\b413\b` so `"413000 tokens"` or `"id=14132"` NEVER false-positive.
 */
export function isVisionPayloadTooLargeError(
	errOrText: unknown,
	statusCode?: number | null,
): boolean {
	if (statusCode === 413) return true;
	if (errOrText instanceof VisionHttpError && errOrText.statusCode === 413) {
		return true;
	}
	const rawText =
		errOrText instanceof Error
			? errOrText.message
			: typeof errOrText === "string"
				? errOrText
				: String(errOrText ?? "");
	const cleaned = rawText.replace(VISION_REQUEST_ID_RE, " ").toLowerCase();
	return (
		VISION_HTTP_413_WORD_RE.test(cleaned) ||
		/payload too large|request entity too large|entity too large/i.test(cleaned)
	);
}

function isGroqTokenLimit413(provider: string, errorText: string): boolean {
	if (provider !== "groq") return false;
	const lower = errorText.toLowerCase();
	return (
		lower.includes("tokens") ||
		lower.includes("tpm") ||
		lower.includes("rate_limit_exceeded") ||
		lower.includes("request too large for model")
	);
}

/**
 * Pre-flight vision slot guard (`03_TRAPS` #5, #6):
 * - Skips `qwen3.8-27b` (`950 OTPM`) on multi-frame series (`imageCount > 1`).
 * - Skips `gemma-4-*` when any image is attached (Gemma 4 does not support `image_url`).
 */
export function shouldSkipVisionSlotForImages(
	slot: Pick<ProviderSlot, "provider" | "model">,
	imageCount: number,
): { readonly skip: boolean; readonly reason?: string | undefined } {
	const lowerModel = slot.model.trim().toLowerCase();
	if (imageCount > 0 && lowerModel.includes("gemma")) {
		return {
			skip: true,
			reason: `Model '${slot.model}' does not support multimodal image_url payloads`,
		};
	}
	if (
		imageCount > 1 &&
		(lowerModel.includes("qwen3.8-27b") || lowerModel.includes("qwen-3.8-27b"))
	) {
		return {
			skip: true,
			reason: `Skipping '${slot.model}' on ${imageCount}-image series (950 OTPM truncation risk)`,
		};
	}
	return { skip: false };
}

export interface VisionManifestRouteChain {
	readonly provider: string;
	readonly models: readonly string[];
	readonly baseUrl: string | undefined;
	readonly usedSealedRelay: boolean;
	readonly isByok: boolean;
	readonly manifestSeq: number;
}

export function ensureImageDataUrl(rawImage: string): string {
	const trimmed = rawImage.trim();
	if (trimmed.startsWith("data:")) return trimmed;
	if (trimmed.startsWith("/9j/")) return `data:image/jpeg;base64,${trimmed}`;
	if (trimmed.startsWith("UklGR")) return `data:image/webp;base64,${trimmed}`;
	return `data:image/png;base64,${trimmed}`;
}

export function buildVisionCascadeSlotsFromChain(input: {
	readonly chain: VisionManifestRouteChain;
	readonly privacyMode: "disabled" | "rf_only" | "anonymized_cloud";
	readonly imageCount: number;
	readonly organizationId?: string | null | undefined;
	readonly userId?: string | null | undefined;
}): ProviderSlot[] {
	const normalizedProvider = input.chain.provider.trim().toLowerCase();
	if (!normalizedProvider || input.chain.models.length === 0) {
		return [];
	}
	const slots: ProviderSlot[] = [];
	for (const rawModel of input.chain.models) {
		const model = rawModel.trim();
		if (!model) continue;
		const lower = model.toLowerCase();
		const transportProvider: ProviderSlot["provider"] =
			normalizedProvider === "groq" || lower.includes("llama") || lower.includes("qwen")
				? "groq"
				: "gemini";
		if (
			shouldSkipVisionSlotForImages({ provider: transportProvider, model }, input.imageCount).skip
		) {
			continue;
		}
		slots.push({
			provider: transportProvider,
			model,
			...(input.chain.baseUrl !== undefined ? { baseUrl: input.chain.baseUrl } : {}),
			...(input.organizationId !== undefined ? { organizationId: input.organizationId } : {}),
			...(input.userId !== undefined ? { userId: input.userId } : {}),
			isByok: input.chain.isByok,
			privacyMode: input.privacyMode,
		});
	}
	return slots;
}

/**
 * Sends a single or multi-frame OpenAI-compatible vision chat completion to an RF-compliant
 * or clinic-LAN endpoint (`ollama`, `gigachat`, `yandexgpt`, or sealed `/rf-gateway/v1`).
 * Does NOT hold a DB TX and does NOT record usage internally — caller accounts once.
 */
export async function callRfVisionBatchCompletion(input: {
	readonly models: readonly string[];
	readonly fallbackBaseUrl?: string | undefined;
	readonly prompt: string;
	readonly imageDataUrls: readonly string[];
	readonly extraUserText?: string | undefined;
	readonly timeoutMs?: number | undefined;
	readonly fetchFn?: typeof fetch | undefined;
}): Promise<{
	readonly text: string;
	readonly model: string;
	readonly provider: string;
	readonly isLocal: boolean;
	readonly promptTokens: number;
	readonly completionTokens: number;
} | null> {
	const timeoutMs = input.timeoutMs ?? 20_000;
	const cleanImages = input.imageDataUrls.map((img) => stripImageDataUrlMetadata(img));

	for (const rawModel of input.models) {
		const model = rawModel.trim();
		if (!model) continue;
		const lower = model.toLowerCase();
		const provider = lower.includes("qwen")
			? "ollama"
			: lower.includes("yandex")
				? "yandexgpt"
				: "gigachat";
		if (shouldSkipVisionSlotForImages({ provider: "groq", model }, cleanImages.length).skip) {
			continue;
		}
		const baseUrl =
			provider === "ollama"
				? process.env.OLLAMA_BASE_URL?.trim() || input.fallbackBaseUrl
				: input.fallbackBaseUrl;
		if (!baseUrl) continue;

		const userContent: VisionContentPart[] = [{ type: "text", text: input.prompt }];
		if (input.extraUserText) {
			userContent.push({ type: "text", text: input.extraUserText });
		}
		for (const imgUrl of cleanImages) {
			userContent.push({ type: "image_url", image_url: { url: imgUrl } });
		}
		const serializedBody = JSON.stringify({
			model,
			temperature: 0.1,
			messages: [{ role: "user", content: userContent }],
		});

		let cleanupAbort = (): void => {};
		try {
			let resp: Response;
			if (provider !== "ollama" && isSealedGatewayUrl(baseUrl)) {
				const combined = combineAbortSignals(timeoutMs);
				cleanupAbort = combined.cleanup;
				const sealedRes = await executeSealedGatewayRequest({
					gatewayBaseUrl: baseUrl,
					path: "/chat/completions",
					method: "POST",
					body: serializedBody,
					contentType: "application/json",
					privacyMode: "rf_only",
					dataResidency: "rf_only",
					...(input.fetchFn ? { fetchFn: input.fetchFn } : {}),
					signal: combined.signal,
				});
				resp = sealedRes.response;
			} else {
				const apiKey =
					provider === "ollama"
						? "ollama"
						: provider === "yandexgpt"
							? process.env.YANDEX_API_KEY?.trim() || ""
							: process.env.GIGACHAT_API_KEY?.trim() || "";
				if (provider !== "ollama" && !apiKey) continue;
				const authHeader =
					provider === "yandexgpt" ? `Api-Key ${apiKey}` : `Bearer ${apiKey}`;
				const endpoint = `${baseUrl.replace(/\/+$/, "")}/chat/completions`;
				const headers = {
					"Content-Type": "application/json",
					...(apiKey ? { Authorization: authHeader } : {}),
				};
				if (input.fetchFn) {
					const combined = combineAbortSignals(timeoutMs);
					cleanupAbort = combined.cleanup;
					resp = await input.fetchFn(endpoint, {
						method: "POST",
						headers,
						body: serializedBody,
						signal: combined.signal,
					});
				} else {
					resp = await fetchWithProviderTimeout(
						endpoint,
						{ method: "POST", headers, body: serializedBody },
						timeoutMs,
					);
				}
			}
			if (!resp.ok) {
				logger.warn(
					{ provider, model, status: resp.status },
					"RF/local vision batch attempt returned non-OK status",
				);
				continue;
			}
			const data: unknown = await resp.json();
			const content = extractChoiceContent(data);
			if (!content || content.length < 20) continue;
			const usageObj =
				isPlainRecord(data) && isPlainRecord(data.usage) ? data.usage : undefined;
			const promptTokens =
				usageObj && typeof usageObj.prompt_tokens === "number"
					? Math.max(0, Math.round(usageObj.prompt_tokens))
					: Math.ceil((input.prompt.length + (input.extraUserText?.length ?? 0)) / 4) +
						cleanImages.length * 256;
			const completionTokens =
				usageObj && typeof usageObj.completion_tokens === "number"
					? Math.max(0, Math.round(usageObj.completion_tokens))
					: Math.ceil(content.length / 4);
			return {
				text: content,
				model,
				provider,
				isLocal: provider === "ollama",
				promptTokens,
				completionTokens,
			};
		} catch (err: unknown) {
			logger.warn(
				{ err: safeLogError(err), provider, model },
				"RF/local vision batch attempt failed",
			);
		} finally {
			cleanupAbort();
		}
	}
	return null;
}

export type VisionContentPart =
	| { type: "text"; text: string }
	| { type: "image_url"; image_url: { url: string } };

export interface VisionChatCompletionPayload {
	model: string;
	temperature: number;
	response_format?: { type: string };
	messages: Array<{
		role: string;
		content: VisionContentPart[];
	}>;
}

export interface VisionChatCompletionResponse {
	choices?: Array<{
		message?: {
			content?: string | null;
		};
	}>;
}

export class VisionHttpError extends Error {
	readonly statusCode: number;

	constructor(message: string, statusCode: number) {
		super(message);
		this.name = "VisionHttpError";
		this.statusCode = statusCode;
	}
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function safeReadVisionErrorText(resp: Response): Promise<string> {
	try {
		return await resp.text();
	} catch (err: unknown) {
		logger.debug({ err: safeLogError(err), status: resp.status }, "Failed to read vision error response text");
		return resp.statusText;
	}
}

function extractChoiceContent(data: unknown): string {
	if (!isPlainRecord(data) || !Array.isArray(data.choices)) return "";
	const firstChoice = data.choices[0];
	if (!isPlainRecord(firstChoice) || !isPlainRecord(firstChoice.message)) return "";
	return typeof firstChoice.message.content === "string" ? firstChoice.message.content : "";
}

/**
 * Call a single vision model attempt with provider timeout, pre-flight Groq <= 220 KB compression,
 * and step-down 413 retry tiers (560 -> 420 -> 300px) without degrading Gemini full-res payloads.
 */
export async function callVisionModel(
	slot: ProviderSlot,
	apiKey: string,
	prompt: string,
	imageBase64: string | readonly string[],
	extraUserText?: string,
	timeoutMs = 40_000,
): Promise<string> {
	const rawImages = Array.isArray(imageBase64) ? [...imageBase64] : [imageBase64];
	const skipDecision = shouldSkipVisionSlotForImages(slot, rawImages.length);
	if (skipDecision.skip) {
		throw new VisionHttpError(skipDecision.reason ?? "Vision slot skipped", 422);
	}

	const requestedBaseUrl =
		slot.baseUrl ?? (slot.provider === "groq" ? GROQ_BASE_URL : GEMINI_BASE_URL);
	const guardFn = slot.prepareGuardFn ?? prepareAiOutboundGuard;
	const recordFn = slot.recordUsageFn ?? recordAiUsage;
	const guard = await guardFn({
		...(slot.organizationId !== undefined ? { organizationId: slot.organizationId } : {}),
		...(slot.userId !== undefined ? { userId: slot.userId } : {}),
		provider: slot.provider === "groq" ? "groq" : "google",
		model: slot.model,
		baseUrl: requestedBaseUrl,
		feature: "vision_cascade",
		privacyModeOverride: slot.privacyMode,
		isByok: slot.isByok,
		hasByokKey: Boolean(slot.isByok && apiKey.trim().length > 0),
	});
	const resolvedRoute = resolveOutboundAiBaseUrl({
		provider: slot.provider,
		requestedBaseUrl,
		privacyMode: guard.policy.privacyMode,
		isByok: guard.isByok,
	});
	const baseUrl = resolvedRoute.baseUrl;
	const sanitizedPrompt = guard.session.sanitizeText(prompt);
	const sanitizedExtra = extraUserText
		? guard.session.sanitizeText(extraUserText)
		: undefined;

	let workingImages = rawImages.map((img) => stripImageDataUrlMetadata(img));
	if (slot.provider === "groq") {
		const preflightCompressed = await compressImageBatchForByteBudget(
			workingImages,
			GROQ_VISION_MAX_TOTAL_RAW_BYTES,
			GROQ_VISION_PREFLIGHT_TIERS,
		);
		workingImages = preflightCompressed.dataUrls;
		if (preflightCompressed.compressed) {
			logger.info(
				{
					model: slot.model,
					imageCount: workingImages.length,
					totalBytes: preflightCompressed.totalBytes,
				},
				"Pre-flight compressed images to <= 220 KB for Groq Vision",
			);
		}
	}

	const targetEndpointUrl = `${baseUrl}/chat/completions`;
	const sendOnce = async (imagesForAttempt: readonly string[]): Promise<Response> => {
		const userContent: VisionContentPart[] = [{ type: "text", text: sanitizedPrompt }];
		if (sanitizedExtra) {
			userContent.push({ type: "text", text: sanitizedExtra });
		}
		for (const imgUrl of imagesForAttempt) {
			userContent.push({ type: "image_url", image_url: { url: imgUrl } });
		}

		const body: VisionChatCompletionPayload = {
			model: slot.model,
			temperature: 0.1,
			...(slot.provider === "groq"
				? { response_format: { type: "json_object" } }
				: {}),
			messages: [{ role: "user", content: userContent }],
		};
		const serializedBody = JSON.stringify(body);

		if (resolvedRoute.usedSealedRelay) {
			const controller = new AbortController();
			const timer = setTimeout(() => controller.abort(), timeoutMs);
			timer.unref?.();
			try {
				const { gatewayBaseUrl, path } = splitGatewayUrlAndPath(targetEndpointUrl);
				const sealedRes = await executeSealedGatewayRequest({
					gatewayBaseUrl,
					path,
					method: "POST",
					body: serializedBody,
					contentType: "application/json",
					privacyMode: guard.policy.privacyMode,
					...(slot.fetchFn ? { fetchFn: slot.fetchFn } : {}),
					signal: controller.signal,
				});
				return sealedRes.response;
			} finally {
				clearTimeout(timer);
			}
		}

		if (slot.fetchFn) {
			const controller = new AbortController();
			const timer = setTimeout(() => controller.abort(), timeoutMs);
			timer.unref?.();
			try {
				return await slot.fetchFn(targetEndpointUrl, {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
					},
					body: serializedBody,
					signal: controller.signal,
				});
			} finally {
				clearTimeout(timer);
			}
		}

		return fetchWithProviderTimeout(
			targetEndpointUrl,
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
				},
				body: serializedBody,
			},
			timeoutMs,
		);
	};

	let resp = await sendOnce(workingImages);
	if (!resp.ok) {
		let errText = await safeReadVisionErrorText(resp);
		if (
			isVisionPayloadTooLargeError(errText, resp.status) &&
			!isGroqTokenLimit413(slot.provider, errText)
		) {
			for (const tier of VISION_413_RETRY_TIERS) {
				const shrunk = await compressImageBatchForByteBudget(
					workingImages,
					Math.floor(GROQ_VISION_MAX_TOTAL_RAW_BYTES * 0.75),
					[tier],
					true,
				);
				if (!shrunk.compressed) break;
				workingImages = shrunk.dataUrls;
				logger.warn(
					{
						provider: slot.provider,
						model: slot.model,
						retryTierMaxDim: tier[0],
						retryTierQuality: tier[1],
						totalBytes: shrunk.totalBytes,
					},
					"Vision 413 Payload Too Large; retrying with tighter step-down tier",
				);
				resp = await sendOnce(workingImages);
				if (resp.ok) break;
				errText = await safeReadVisionErrorText(resp);
				if (!isVisionPayloadTooLargeError(errText, resp.status)) break;
			}
		}
		if (!resp.ok) {
			throw new VisionHttpError(`${slot.provider.toUpperCase()} ${resp.status}: ${errText}`, resp.status);
		}
	}

	const data: unknown = await resp.json();
	const rawContent = extractChoiceContent(data);
	const usageObj =
		isPlainRecord(data) && isPlainRecord(data.usage) ? data.usage : undefined;
	const reportedPromptTokens =
		usageObj && typeof usageObj.prompt_tokens === "number"
			? Math.max(0, Math.round(usageObj.prompt_tokens))
			: Math.ceil((sanitizedPrompt.length + (sanitizedExtra?.length ?? 0)) / 4) + 500;
	const reportedCompletionTokens =
		usageObj && typeof usageObj.completion_tokens === "number"
			? Math.max(0, Math.round(usageObj.completion_tokens))
			: Math.ceil(rawContent.length / 4);

	// Account tokens even if the VLM returns short/malformed text.
	await recordFn({
		organizationId: guard.organizationId,
		userId: guard.userId,
		provider: guard.provider,
		model: slot.model,
		feature: "vision_cascade",
		privacyMode: guard.policy.privacyMode,
		isByok: guard.isByok,
		promptTokens: reportedPromptTokens,
		completionTokens: reportedCompletionTokens,
		costBucket: "vision_critic",
	});
	if (!rawContent || rawContent.length < 20) {
		throw new Error(`${slot.provider.toUpperCase()} returned empty content`);
	}
	const restored = guard.session.restoreText(rawContent);
	if (hasExcessiveForeignScriptVisionOutput(restored)) {
		throw new Error(
			`${slot.provider.toUpperCase()} returned garbled foreign-script vision output`,
		);
	}
	return restored;
}

/**
 * Runs provider slots in cascade with key rotation.
 */
export async function runCascade(
	slots: ProviderSlot[],
	prompt: string,
	imageBase64: string | readonly string[],
	extraUserText?: string,
	minLength = 80,
): Promise<{ text: string; slotIdx: number } | null> {
	const imageCount = Array.isArray(imageBase64) ? imageBase64.length : 1;
	for (let slotIdx = 0; slotIdx < slots.length; slotIdx++) {
		const slot = slots[slotIdx];
		if (!slot) continue;
		const skipCheck = shouldSkipVisionSlotForImages(slot, imageCount);
		if (skipCheck.skip) {
			logger.info(
				{ slotIdx, provider: slot.provider, model: slot.model, imageCount, reason: skipCheck.reason },
				"Pre-flight skipping vision cascade slot",
			);
			continue;
		}
		if (slot.fetchFn) {
			try {
				const text = await callVisionModel(
					slot,
					"",
					prompt,
					imageBase64,
					extraUserText,
				);
				if (text.length >= minLength) {
					return { text, slotIdx };
				}
			} catch (err: unknown) {
				if (
					err instanceof AiPrivacyBlockedError ||
					err instanceof AiQuotaExceededError
				) {
					throw err;
				}
				logger.warn(
					{ err: safeLogError(err), provider: slot.provider, model: slot.model },
					"Vision DI fetch attempt failed",
				);
			}
			continue;
		}
		const useSealedDefault =
			!slot.isByok &&
			!isDirectProviderFallbackAllowed() &&
			!isLocalOnlyTarget(slot.provider, slot.baseUrl);
		if (useSealedDefault) {
			try {
				logger.info(
					{ slotIdx, provider: slot.provider, model: slot.model },
					"Vision analysis pass attempt via sealed gateway",
				);
				const text = await callVisionModel(
					slot,
					"",
					prompt,
					imageBase64,
					extraUserText,
				);
				if (text.length >= minLength) {
					recordModelCallOutcome({
						slot: "clinical_vision",
						modelId: slot.model,
						provider: slot.provider,
						ok: true,
						httpStatus: 200,
						endpointUrl: slot.baseUrl,
						orgScope: slot.organizationId,
						isByok: Boolean(slot.isByok),
					});
					return { text, slotIdx };
				}
				logger.warn(
					{ textLength: text.length, minLength },
					"Response too short, trying next provider slot",
				);
			} catch (err: unknown) {
				const statusCode = err instanceof VisionHttpError ? err.statusCode : 0;
				const nextSlot = slots[slotIdx + 1];
				recordModelCallOutcome({
					slot: "clinical_vision",
					modelId: slot.model,
					provider: slot.provider,
					ok: false,
					httpStatus:
						err instanceof AiQuotaExceededError
							? 402
							: err instanceof AiPrivacyBlockedError
								? 403
								: statusCode || null,
					reason:
						err instanceof AiPrivacyBlockedError
							? "rf_only_blocked"
							: err instanceof AiQuotaExceededError
								? "quota_exhausted_402"
								: undefined,
					detail: err instanceof Error ? err.message : String(err),
					fallbackModelId: statusCode === 429 ? null : nextSlot?.model ?? null,
					endpointUrl: slot.baseUrl,
					orgScope: slot.organizationId,
					isByok: Boolean(slot.isByok),
				});
				if (
					err instanceof AiPrivacyBlockedError ||
					err instanceof AiQuotaExceededError ||
					statusCode === 429
				) {
					throw err;
				}
				logger.warn(
					{ err: safeLogError(err), provider: slot.provider, model: slot.model },
					"Vision sealed gateway attempt failed",
				);
			}
			continue;
		}
		const providerId =
			slot.provider === "groq" ? GROQ_PROVIDER_ID : GEMINI_PROVIDER_ID;
		const keyScopeOptions = {
			model: slot.model,
			orgScope: resolveCurrentOrganizationId(slot.organizationId),
		};
		const triedFingerprints = new Set<string>();
		const maxAttempts = Math.max(1, keyRetryLimit(providerId));

		for (let attempt = 0; attempt < maxAttempts; attempt++) {
			const candidate = selectProviderKey(
				providerId,
				triedFingerprints,
				"round_robin",
				keyScopeOptions,
			);
			if (!candidate) break;

			const apiKey = candidate.value || "";
			if (!apiKey) {
				triedFingerprints.add(candidate.fingerprint);
				continue;
			}

			try {
				logger.info(
					{ slotIdx, provider: slot.provider, model: slot.model, keyFingerprint: candidate.fingerprint },
					"Vision analysis pass attempt",
				);
				const text = await callVisionModel(
					slot,
					apiKey,
					prompt,
					imageBase64,
					extraUserText,
				);

				if (text.length >= minLength) {
					recordProviderKeySuccess(providerId, candidate, keyScopeOptions);
					recordModelCallOutcome({
						slot: "clinical_vision",
						modelId: slot.model,
						provider: slot.provider,
						ok: true,
						httpStatus: 200,
						endpointUrl: slot.baseUrl,
						orgScope: slot.organizationId,
						isByok: Boolean(slot.isByok),
					});
					return { text, slotIdx };
				}
				logger.warn(
					{ textLength: text.length, minLength },
					"Response too short, trying next provider slot",
				);
			} catch (err: unknown) {
				if (
					err instanceof AiPrivacyBlockedError ||
					err instanceof AiQuotaExceededError
				) {
					recordModelCallOutcome({
						slot: "clinical_vision",
						modelId: slot.model,
						provider: slot.provider,
						ok: false,
						httpStatus: err instanceof AiQuotaExceededError ? 402 : 403,
						reason:
							err instanceof AiPrivacyBlockedError
								? "rf_only_blocked"
								: "quota_exhausted_402",
						detail: err.message,
						endpointUrl: slot.baseUrl,
						orgScope: slot.organizationId,
						isByok: Boolean(slot.isByok),
					});
					throw err;
				}
				const statusCode = err instanceof VisionHttpError ? err.statusCode : 0;
				const nextSlot = slots[slotIdx + 1];
				recordProviderKeyFailure(providerId, candidate, err, keyScopeOptions);
				recordModelCallOutcome({
					slot: "clinical_vision",
					modelId: slot.model,
					provider: slot.provider,
					ok: false,
					httpStatus: statusCode || null,
					detail: err instanceof Error ? err.message : String(err),
					fallbackModelId: nextSlot?.model ?? null,
					endpointUrl: slot.baseUrl,
					orgScope: slot.organizationId,
					isByok: Boolean(slot.isByok),
				});
				triedFingerprints.add(candidate.fingerprint);

				logger.warn(
					{ err: safeLogError(err), provider: slot.provider, keyFingerprint: candidate.fingerprint },
					"Vision provider attempt failed",
				);

				if (statusCode === 429 || statusCode === 401 || statusCode === 403) {
					continue;
				}
				if (!statusCode || statusCode >= 500) {
					continue;
				}
				break;
			}
		}
	}
	return null;
}

/**
 * Extracts JSON from model response text, stripping reasoning tags and markdown fences.
 */
export function extractJson(text: string): Record<string, unknown> {
	const cleaned = text.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, "").trim();

	try {
		const parsed: unknown = JSON.parse(cleaned);
		if (isPlainRecord(parsed)) return parsed;
	} catch (err: unknown) {
		logger.debug({ err: safeLogError(err) }, "Direct JSON parse of vision response failed; scanning for object block");
	}

	const match = cleaned.match(/\{[\s\S]*\}/);
	if (match) {
		try {
			const parsed: unknown = JSON.parse(match[0]);
			if (isPlainRecord(parsed)) return parsed;
		} catch (err: unknown) {
			logger.debug({ err: safeLogError(err) }, "Extracted JSON block parse failed");
		}
	}

	throw new Error("Не удалось извлечь JSON из ответа модели");
}
