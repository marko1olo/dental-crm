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
	type ProviderSlot,
} from "./visionTypes.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import {
	AiPrivacyBlockedError,
	AiQuotaExceededError,
	prepareAiOutboundGuard,
	recordAiUsage,
	stripImageDataUrlMetadata,
} from "../privacy/index.js";
import { recordModelCallOutcome } from "../modelManifestV2.js";

const logger = createApiLogger("aiVisionCascadeClient");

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
 * Call a single vision model attempt with provider timeout.
 */
export async function callVisionModel(
	slot: ProviderSlot,
	apiKey: string,
	prompt: string,
	imageBase64: string,
	extraUserText?: string,
	timeoutMs = 40_000,
): Promise<string> {
	const baseUrl =
		slot.baseUrl ?? (slot.provider === "groq" ? GROQ_BASE_URL : GEMINI_BASE_URL);
	const guard = await prepareAiOutboundGuard({
		provider: slot.provider === "groq" ? "groq" : "google",
		model: slot.model,
		baseUrl,
		feature: "vision_cascade",
	});
	const sanitizedPrompt = guard.session.sanitizeText(prompt);
	const sanitizedExtra = extraUserText
		? guard.session.sanitizeText(extraUserText)
		: undefined;
	const cleanImageBase64 = stripImageDataUrlMetadata(imageBase64);

	const userContent: VisionContentPart[] = [{ type: "text", text: sanitizedPrompt }];
	if (sanitizedExtra) {
		userContent.push({ type: "text", text: sanitizedExtra });
	}
	userContent.push({ type: "image_url", image_url: { url: cleanImageBase64 } });

	const body: VisionChatCompletionPayload = {
		model: slot.model,
		temperature: 0.1,
		...(slot.provider === "groq"
			? { response_format: { type: "json_object" } }
			: {}),
		messages: [{ role: "user", content: userContent }],
	};

	const resp = await fetchWithProviderTimeout(
		`${baseUrl}/chat/completions`,
		{
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${apiKey}`,
			},
			body: JSON.stringify(body),
		},
		timeoutMs,
	);

	if (!resp.ok) {
		const errText = await safeReadVisionErrorText(resp);
		throw new VisionHttpError(`${slot.provider.toUpperCase()} ${resp.status}: ${errText}`, resp.status);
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
	await recordAiUsage({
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
	return guard.session.restoreText(rawContent);
}

/**
 * Runs provider slots in cascade with key rotation.
 */
export async function runCascade(
	slots: ProviderSlot[],
	prompt: string,
	imageBase64: string,
	extraUserText?: string,
	minLength = 80,
): Promise<{ text: string; slotIdx: number } | null> {
	for (let slotIdx = 0; slotIdx < slots.length; slotIdx++) {
		const slot = slots[slotIdx];
		if (!slot) continue;
		const providerId =
			slot.provider === "groq" ? GROQ_PROVIDER_ID : GEMINI_PROVIDER_ID;
		const triedFingerprints = new Set<string>();
		const maxAttempts = Math.max(1, keyRetryLimit(providerId));

		for (let attempt = 0; attempt < maxAttempts; attempt++) {
			const candidate = selectProviderKey(providerId, triedFingerprints);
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
					recordProviderKeySuccess(providerId, candidate);
					recordModelCallOutcome({
						slot: "clinical_vision",
						modelId: slot.model,
						provider: slot.provider,
						ok: true,
						httpStatus: 200,
						endpointUrl: slot.baseUrl,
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
					});
					throw err;
				}
				const statusCode = err instanceof VisionHttpError ? err.statusCode : 0;
				const nextSlot = slots[slotIdx + 1];
				recordProviderKeyFailure(providerId, candidate, err);
				recordModelCallOutcome({
					slot: "clinical_vision",
					modelId: slot.model,
					provider: slot.provider,
					ok: false,
					httpStatus: statusCode || null,
					detail: err instanceof Error ? err.message : String(err),
					fallbackModelId: nextSlot?.model ?? null,
					endpointUrl: slot.baseUrl,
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
