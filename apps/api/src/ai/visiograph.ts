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
import { resolveGeminiGroqManifestCascade } from "./router/manifestCascadeHelper.js";
import { getCloptimaApiKeyCandidates } from "./router/modelAdapters.js";
import { visiographSystemPrompt } from "./visiographPrompt.js";
import {
	AiPrivacyBlockedError,
	AiQuotaExceededError,
	getActiveAiPrivacyContext,
	prepareAiOutboundGuard,
	recordAiUsage,
	stripImageDataUrlMetadata,
} from "./privacy/index.js";

import {
	GEMINI_BASE_URL,
	GROQ_BASE_URL,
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
	fetchViaSealedGateway,
	isDirectProviderFallbackAllowed,
	resolveOutboundAiBaseUrl,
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

export interface AnalyzeVisiographOptions {
	readonly fetchFn?: typeof fetch | undefined;
	readonly isByok?: boolean | undefined;
	readonly prepareGuardFn?: typeof prepareAiOutboundGuard | undefined;
	readonly recordUsageFn?: typeof recordAiUsage | undefined;
}

export async function analyzeVisiographImage(
	imageBase64: string,
	options?: AnalyzeVisiographOptions,
): Promise<VisiographAiResult> {
	const warnings: string[] = [];
	const manifestSlots = resolveGeminiGroqManifestCascade([
		"clinical_vision",
		"flagship_vision_critic",
	]);
	const seenSlotKey = new Set<string>();
	const visionFallbackCascade: Array<{
		readonly provider: "google" | "cloptima" | "groq";
		readonly model: string;
		readonly baseUrl: string;
	}> = [];
	const pushCascadeSlot = (
		provider: "google" | "cloptima" | "groq",
		rawModel: string,
		baseUrl: string,
	): void => {
		const model = rawModel.trim();
		if (!model) return;
		const key = `${provider}:${model}`;
		if (seenSlotKey.has(key)) return;
		seenSlotKey.add(key);
		visionFallbackCascade.push({ provider, model, baseUrl });
	};
	const geminiEnvModel = process.env.GEMINI_VISION_MODEL?.trim() ?? "";
	const groqEnvModel = process.env.GROQ_VISION_MODEL?.trim() ?? "";
	for (const entry of manifestSlots) {
		if (entry.provider === "gemini") {
			pushCascadeSlot("google", entry.model, GEMINI_BASE_URL);
		}
	}
	if (geminiEnvModel) {
		pushCascadeSlot("google", geminiEnvModel, GEMINI_BASE_URL);
	}
	for (const entry of manifestSlots) {
		if (entry.provider === "groq") {
			pushCascadeSlot("groq", entry.model, GROQ_BASE_URL);
		}
	}
	if (groqEnvModel) {
		pushCascadeSlot("groq", groqEnvModel, GROQ_BASE_URL);
	}
	if (visionFallbackCascade.length === 0) {
		throw new Error(
			"Ошибка распознавания снимка: в серверном реестре не настроены активные модели анализа.",
		);
	}
	let lastError: unknown;
	let rawContent = "";

	const b64Data = imageBase64.includes(",") ? imageBase64.split(",")[1] : imageBase64;
	const mimeType = imageBase64.match(/data:(.*?);base64/)?.[1] || "image/jpeg";
	const rawDataUrl = `data:${mimeType};base64,${b64Data}`;
	const imagePayload = stripImageDataUrlMetadata(rawDataUrl);
	const timeoutMs = Number(process.env.DENTE_VISIOGRAPH_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS;
	let usedSession: Awaited<ReturnType<typeof prepareAiOutboundGuard>>["session"] | null = null;

	const activePrivacyMode = getActiveAiPrivacyContext()?.privacyMode;
	if (activePrivacyMode === "rf_only" || activePrivacyMode === "disabled") {
		throw new AiPrivacyBlockedError(
			activePrivacyMode === "disabled" ? "AI_PRIVACY_DISABLED" : "AI_PRIVACY_RF_ONLY_BLOCKED",
			activePrivacyMode === "disabled"
				? "Анализ снимков ИИ отключён политикой клиники."
				: "Зарубежные модели анализа визиограммы заблокированы в режиме 152-ФЗ rf_only.",
			activePrivacyMode,
		);
	}
	const directAllowed = options?.isByok === true || isDirectProviderFallbackAllowed();
	const guardFn = options?.prepareGuardFn ?? prepareAiOutboundGuard;
	const recordFn = options?.recordUsageFn ?? recordAiUsage;

	if (!directAllowed) {
		for (const slot of visionFallbackCascade) {
			try {
				const resolvedRoute = resolveOutboundAiBaseUrl({
					provider: slot.provider,
					requestedBaseUrl: slot.baseUrl,
					privacyMode: activePrivacyMode,
					isByok: false,
				});
				const guard = await guardFn({
					provider: slot.provider,
					model: slot.model,
					baseUrl: resolvedRoute.baseUrl,
					feature: "visiograph",
				});
				usedSession = guard.session;

				const requestBody = {
					model: slot.model,
					provider: slot.provider,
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
					response = await fetchViaSealedGateway(
						`${resolvedRoute.baseUrl}/chat/completions`,
						{
							method: "POST",
							body: JSON.stringify(requestBody),
							contentType: "application/json",
							privacyMode: guard.policy.privacyMode,
							signal: controller.signal,
							...(options?.fetchFn ? { fetchFn: options.fetchFn } : {}),
						},
					);
				} finally {
					clearTimeout(timer);
				}

				if (!response.ok) {
					const text = await response.text();
					throw new Error(`[${slot.model}] API Error ${response.status}: ${text}`);
				}

				const parsedData = await parseResponseJsonSafe(response, {
					logger,
					provider: guard.provider,
					model: slot.model,
					operation: "analyzeVisiographImage:sealed",
				});
				const dataRec = isPlainRecord(parsedData.data) ? parsedData.data : undefined;
				const firstChoice = Array.isArray(dataRec?.choices) ? dataRec.choices[0] : undefined;
				const firstMessage =
					isPlainRecord(firstChoice) && isPlainRecord(firstChoice.message)
						? firstChoice.message
						: undefined;
				rawContent = typeof firstMessage?.content === "string" ? firstMessage.content : "";
				if (!rawContent) throw new Error("Пустой ответ модели анализа визиограммы");

				await recordFn({
					organizationId: guard.organizationId,
					userId: guard.userId,
					provider: guard.provider,
					model: slot.model,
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
				logger.warn(
					{ provider: slot.provider, model: slot.model, err: err instanceof Error ? err.message : String(err) },
					"Visiograph sealed fallback slot failed; trying next vision model",
				);
			}
		}
	} else {
		for (const slot of visionFallbackCascade) {
			const poolProvider: SpeechGatewayProvider | null =
				slot.provider === "groq"
					? "groq_whisper"
					: slot.provider === "google"
						? "google_speech"
						: null;
			const cloptimaKeys = slot.provider === "cloptima" ? getCloptimaApiKeyCandidates() : [];
			const candidates = poolProvider ? getProviderKeyCandidates(poolProvider) : [];
			const keyCount = poolProvider ? candidates.length : cloptimaKeys.length;
			if (!keyCount) continue;

			if (poolProvider) {
				for (let i = candidates.length - 1; i > 0; i--) {
					const j = randomInt(0, i + 1);
					const itemI = candidates[i];
					const itemJ = candidates[j];
					if (itemI !== undefined && itemJ !== undefined) {
						candidates[i] = itemJ;
						candidates[j] = itemI;
					}
				}
			}

			const attemptList = poolProvider
				? candidates.map((c) => ({ value: c.value, poolRef: c }))
				: cloptimaKeys.map((k) => ({ value: k, poolRef: null }));

			for (const entry of attemptList) {
				try {
					const resolvedRoute = resolveOutboundAiBaseUrl({
						provider: slot.provider,
						requestedBaseUrl: slot.baseUrl,
						privacyMode: activePrivacyMode,
						isByok: options?.isByok,
					});
					const endpoint = `${resolvedRoute.baseUrl}/chat/completions`;

					const guard = await guardFn({
						provider: slot.provider,
						model: slot.model,
						baseUrl: resolvedRoute.baseUrl,
						feature: "visiograph",
					});
					usedSession = guard.session;

					const requestBody = {
						model: slot.model,
						temperature: 0,
						response_format: { type: "json_object" },
						messages: [
							{ role: "system", content: guard.session.sanitizeText(visiographSystemPrompt) },
							{ role: "user", content: [{ type: "text", text: "Проанализируй этот снимок." }, { type: "image_url", image_url: { url: imagePayload } }] },
						],
					};

					const response = resolvedRoute.usedSealedRelay
						? await fetchViaSealedGateway(endpoint, {
								method: "POST",
								body: JSON.stringify(requestBody),
								contentType: "application/json",
								privacyMode: guard.policy.privacyMode,
								...(options?.fetchFn ? { fetchFn: options.fetchFn } : {}),
							})
						: await fetchWithProviderTimeout(
								endpoint,
								{
									method: "POST",
									headers: {
										"Content-Type": "application/json",
										Authorization: `Bearer ${entry.value}`,
										...(slot.provider === "cloptima" ? { "User-Agent": "dente-crm/1.0" } : {}),
									},
									body: JSON.stringify(requestBody),
								},
								timeoutMs,
							);

					if (!response.ok) {
						const text = await response.text();
						throw new Error(`[${slot.model}] API Error ${response.status}: ${text}`);
					}

					const parsedData = await parseResponseJsonSafe(response, {
						logger,
						provider: guard.provider,
						model: slot.model,
						operation: "analyzeVisiographImage:direct",
					});
					const dataRec = isPlainRecord(parsedData.data) ? parsedData.data : undefined;
					const firstChoice = Array.isArray(dataRec?.choices) ? dataRec.choices[0] : undefined;
					const firstMessage =
						isPlainRecord(firstChoice) && isPlainRecord(firstChoice.message)
							? firstChoice.message
							: undefined;
					rawContent = typeof firstMessage?.content === "string" ? firstMessage.content : "";
					if (!rawContent) throw new Error("Пустой ответ модели анализа визиограммы");

					if (poolProvider && entry.poolRef) {
						recordProviderKeySuccess(poolProvider, entry.poolRef);
					}
					await recordFn({
						organizationId: guard.organizationId,
						userId: guard.userId,
						provider: guard.provider,
						model: slot.model,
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
					if (poolProvider && entry.poolRef) {
						recordProviderKeyFailure(poolProvider, entry.poolRef, err);
					}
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
	const directParsed = parseJsonStringSafe(rawContent.trim(), {
		logger,
		provider: usedSession?.privacyMode ?? "visiograph",
		operation: "analyzeVisiographImage:directJson",
	});
	if (directParsed.ok && isPlainRecord(directParsed.data)) {
		resultObj = directParsed.data;
	} else {
		const match = rawContent.match(/\{[\s\S]*\}/);
		const extractedParsed = match?.[0]
			? parseJsonStringSafe(match[0], {
					logger,
					provider: usedSession?.privacyMode ?? "visiograph",
					operation: "analyzeVisiographImage:extractedJson",
				})
			: undefined;
		if (extractedParsed?.ok && isPlainRecord(extractedParsed.data)) {
			resultObj = extractedParsed.data;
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
