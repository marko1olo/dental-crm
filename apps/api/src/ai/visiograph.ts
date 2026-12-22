/**
 * visiograph.ts — Быстрый асинхронный ИИ-анализ прицельных 2D-снимков визиографа.
 * Уничтожен 45-секундный синхронный таймаут (теперь быстрый таймаут 8с). Мандат 8b (<=120 строк).
 */

import { randomInt } from "node:crypto";
import type { SpeechGatewayProvider } from "@dental/shared";
import {
	fetchWithProviderTimeout,
	getProviderKeyCandidates,
	recordProviderKeyFailure,
	recordProviderKeySuccess,
} from "../speech/keyPool.js";
import { visiographSystemPrompt } from "./visiographPrompt.js";
import {
	AiPrivacyBlockedError,
	AiQuotaExceededError,
	prepareAiOutboundGuard,
	recordAiUsage,
	stripImageDataUrlMetadata,
} from "./privacy/index.js";

import {
	GEMINI_VISION_MODEL,
	GROQ_VISION_MODEL,
	type ToothFindingUpdate,
	type VisionAttentionZone,
	normalizeVisionBox,
	sanitizeVisionClinicalText,
} from "./vision/visionTypes.js";
import { createApiLogger } from "../observability/logger.js";
import {
	isPlainRecord,
	parseJsonStringSafe,
	parseResponseJsonSafe,
} from "../lib/safeHttpJson.js";
import {
	executeSealedGatewayRequest,
	isDirectProviderFallbackAllowed,
	resolveSealedGatewayBaseUrl,
} from "./sealedGatewayTransport.js";

const logger = createApiLogger("aiVisiograph");

export interface VisiographAiResult {
	report: string;
	toothStates: Record<string, string>;
	warnings: string[];
	toothUpdates?: ToothFindingUpdate[] | undefined;
	attentionZones?: VisionAttentionZone[] | undefined;
}

const DEFAULT_TIMEOUT_MS = 8_000;

export async function analyzeVisiographImage(imageBase64: string): Promise<VisiographAiResult> {
	const warnings: string[] = [];
	const providers: readonly SpeechGatewayProvider[] = [
		"google_speech",
		"groq_whisper",
	];
	let lastError: unknown;
	let rawContent = "";

	const b64Data = imageBase64.includes(",") ? imageBase64.split(",")[1] : imageBase64;
	const mimeType = imageBase64.match(/data:(.*?);base64/)?.[1] || "image/jpeg";
	const rawDataUrl = `data:${mimeType};base64,${b64Data}`;
	const imagePayload = stripImageDataUrlMetadata(rawDataUrl);
	const timeoutMs = Number(process.env.DENTE_VISIOGRAPH_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS;
	let usedSession: Awaited<ReturnType<typeof prepareAiOutboundGuard>>["session"] | null = null;

	if (!isDirectProviderFallbackAllowed()) {
		const model = GEMINI_VISION_MODEL;
		const gatewayBaseUrl = resolveSealedGatewayBaseUrl();
		const guard = await prepareAiOutboundGuard({
			provider: "google",
			model,
			baseUrl: gatewayBaseUrl,
			feature: "visiograph",
		});
		usedSession = guard.session;

		const requestBody = {
			model,
			temperature: 0,
			response_format: { type: "json_object" },
			messages: [
				{ role: "system", content: guard.session.sanitizeText(visiographSystemPrompt) },
				{
					role: "user",
					content: [
						{ type: "text", text: "Проанализируй этот снимок." },
						{ type: "image_url", image_url: { url: imagePayload } },
					],
				},
			],
		};

		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), timeoutMs);
		timer.unref?.();
		let response: Response;
		try {
			const sealedRes = await executeSealedGatewayRequest({
				gatewayBaseUrl,
				path: "/chat/completions",
				method: "POST",
				body: JSON.stringify(requestBody),
				contentType: "application/json",
				privacyMode: guard.policy.privacyMode,
				signal: controller.signal,
			});
			response = sealedRes.response;
		} finally {
			clearTimeout(timer);
		}

		if (!response.ok) {
			const text = await response.text();
			throw new Error(`[${model}] API Error ${response.status}: ${text}`);
		}

		const parsedData = await parseResponseJsonSafe(response);
		const dataRec = isPlainRecord(parsedData) ? parsedData : undefined;
		const firstChoice = Array.isArray(dataRec?.choices) ? dataRec.choices[0] : undefined;
		const firstMessage =
			isPlainRecord(firstChoice) && isPlainRecord(firstChoice.message)
				? firstChoice.message
				: undefined;
		rawContent = typeof firstMessage?.content === "string" ? firstMessage.content : "";
		if (!rawContent) throw new Error("Пустой ответ модели анализа визиограммы");

		await recordAiUsage({
			organizationId: guard.organizationId,
			userId: guard.userId,
			provider: guard.provider,
			model,
			feature: "visiograph",
			privacyMode: guard.policy.privacyMode,
			isByok: guard.isByok,
			promptTokens: 500,
			completionTokens: Math.ceil(rawContent.length / 4),
		});
	} else {
		for (const provider of providers) {
		const candidates = getProviderKeyCandidates(provider);
		if (!candidates.length) continue;

		for (let i = candidates.length - 1; i > 0; i--) {
			const j = randomInt(0, i + 1);
			const itemI = candidates[i];
			const itemJ = candidates[j];
			if (itemI !== undefined && itemJ !== undefined) {
				candidates[i] = itemJ;
				candidates[j] = itemI;
			}
		}

		for (const candidate of candidates) {
			try {
				const isGroq = provider === "groq_whisper";
				const endpoint = isGroq ? "https://api.groq.com/openai/v1/chat/completions" : "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
				const model = isGroq ? GROQ_VISION_MODEL : GEMINI_VISION_MODEL;

				const guard = await prepareAiOutboundGuard({
					provider: isGroq ? "groq" : "google",
					model,
					baseUrl: endpoint,
					feature: "visiograph",
				});
				usedSession = guard.session;

				const requestBody = {
					model,
					temperature: 0,
					response_format: { type: "json_object" },
					messages: [
						{ role: "system", content: guard.session.sanitizeText(visiographSystemPrompt) },
						{ role: "user", content: [{ type: "text", text: "Проанализируй этот снимок." }, { type: "image_url", image_url: { url: imagePayload } }] },
					],
				};

				const response = await fetchWithProviderTimeout(
					endpoint,
					{ method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${candidate.value}` }, body: JSON.stringify(requestBody) },
					timeoutMs,
				);

				if (!response.ok) {
					const text = await response.text();
					throw new Error(`[${model}] API Error ${response.status}: ${text}`);
				}

				const parsedData = await parseResponseJsonSafe(response);
				const dataRec = isPlainRecord(parsedData) ? parsedData : undefined;
				const firstChoice = Array.isArray(dataRec?.choices) ? dataRec.choices[0] : undefined;
				const firstMessage =
					isPlainRecord(firstChoice) && isPlainRecord(firstChoice.message)
						? firstChoice.message
						: undefined;
				rawContent = typeof firstMessage?.content === "string" ? firstMessage.content : "";
				if (!rawContent) throw new Error("Пустой ответ модели анализа визиограммы");

				recordProviderKeySuccess(provider, candidate);
				await recordAiUsage({
					organizationId: guard.organizationId,
					userId: guard.userId,
					provider: guard.provider,
					model,
					feature: "visiograph",
					privacyMode: guard.policy.privacyMode,
					isByok: guard.isByok,
					promptTokens: 500,
					completionTokens: Math.ceil(rawContent.length / 4),
				});
				break;
			} catch (err) {
				if (
					err instanceof AiPrivacyBlockedError ||
					err instanceof AiQuotaExceededError
				) {
					throw err;
				}
				lastError = err;
				recordProviderKeyFailure(provider, candidate, err);
			}
		}
		if (rawContent) break;
	}
	}

	if (!rawContent) {
		const errDetail = lastError instanceof Error ? lastError.message : "Unknown error";
		throw new Error(`Ошибка распознавания снимка: AI-провайдер недоступен. Детали: ${errDetail}`);
	}

	let resultObj: Record<string, unknown> = {};
	const directParsed = parseJsonStringSafe(rawContent.trim());
	if (isPlainRecord(directParsed)) {
		resultObj = directParsed;
	} else {
		const match = rawContent.match(/\{[\s\S]*\}/);
		const extractedParsed = match?.[0] ? parseJsonStringSafe(match[0]) : undefined;
		if (isPlainRecord(extractedParsed)) {
			resultObj = extractedParsed;
		} else {
			logger.warn(
				{ contentPreview: rawContent.slice(0, 120) },
				"Failed to parse structured JSON from visiograph response",
			);
			warnings.push("Не удалось распарсить JSON-структуру ответа, возвращен сырой текст ответа.");
		}
	}

	let toothStates: Record<string, string> = {};
	if (isPlainRecord(resultObj.toothStates)) {
		toothStates = Object.fromEntries(
			Object.entries(resultObj.toothStates).map(
				([key, val]) => [key, String(val ?? "")],
			),
		);
	}

	const attentionZones: VisionAttentionZone[] = [];
	const toothUpdates: ToothFindingUpdate[] = [];
	if (Array.isArray(resultObj.attentionZones)) {
		for (const item of resultObj.attentionZones) {
			if (!isPlainRecord(item)) continue;
			const box = normalizeVisionBox(item.bbox ?? item.zoneBox ?? item.box);
			if (!box) continue;
			const toothCode = String(item.toothCode ?? item.code ?? "unknown");
			const state = String(item.state ?? toothStates[toothCode] ?? "watch");
			const label = sanitizeVisionClinicalText(
				String(item.label ?? item.visualRegionNote ?? item.diagnosisOrFinding ?? `Зуб ${toothCode}`),
			);
			attentionZones.push({ toothCode, state, label, box });
			toothUpdates.push({
				code: toothCode,
				state,
				visualRegionNote: label,
				bbox: box,
				zoneBox: box,
			});
			if (!(toothCode in toothStates)) {
				toothStates[toothCode] = state;
			}
		}
	}

	let report = rawContent;
	if (report.includes("```json")) {
		report = report.split("```json")[0]?.trim() || report;
	} else if (report.includes("{") && report.includes("toothStates")) {
		report = report.substring(0, report.indexOf("{")).trim();
	}
	report = sanitizeVisionClinicalText(report);

	const payload: VisiographAiResult = {
		report,
		toothStates,
		warnings,
		...(toothUpdates.length > 0 ? { toothUpdates } : {}),
		...(attentionZones.length > 0 ? { attentionZones } : {}),
	};

	if (usedSession) {
		return usedSession.restoreUnknownValue(payload);
	}
	return payload;
}
