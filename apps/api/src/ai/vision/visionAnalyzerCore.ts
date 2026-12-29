/**
 * visionAnalyzerCore.ts — Two-Pass Radiograph Vision Analysis Orchestrator
 */

import { getProviderKeyCandidates } from "../../speech/keyPool.js";
import { resolveGeminiGroqManifestCascade } from "../router/manifestCascadeHelper.js";
import { getCloptimaApiKeyCandidates } from "../router/modelAdapters.js";
import { isDirectProviderFallbackAllowed } from "../sealedGatewayTransport.js";
import {
	enhanceVisioGraphImage,
	bufferToDataUrl,
} from "./imagePreprocessor.js";
import { PASS1_PROMPT, PASS2_PROMPT } from "./visionPrompts.js";
import {
	callVisionModel,
	extractJson,
	runCascade,
} from "./visionCascadeClient.js";
import {
	GEMINI_PROVIDER_ID,
	GEMINI_VISION_MODEL,
	GROQ_PROVIDER_ID,
	GROQ_VISION_MODEL,
	type ProviderSlot,
	type RadiographAnalysisOptions,
	type RadiographAnalysisResult,
	type ToothFindingUpdate,
	type VisionAttentionZone,
	normalizeVisionBox,
	sanitizeVisionClinicalText,
} from "./visionTypes.js";
import { createApiLogger } from "../../observability/logger.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import {
	AiQuotaOrganizationRequiredError,
	getActiveAiPrivacyContext,
	isValidPrivacyOrgUuid,
	prepareAiOutboundGuard,
	resolveCurrentOrganizationId,
	stripBinaryPiiMetadata,
} from "../privacy/index.js";

const logger = createApiLogger("aiVisionAnalyzerCore");

/**
 * Analyzes dental radiograph/study from base64 data URL using 2-pass vision cascade.
 */
export async function analyzeImagingStudy(
	imageBase64: string,
	options?: RadiographAnalysisOptions,
): Promise<RadiographAnalysisResult> {
	const resolvedOrgId = resolveCurrentOrganizationId(options?.organizationId);
	if (!resolvedOrgId || !isValidPrivacyOrgUuid(resolvedOrgId)) {
		throw new AiQuotaOrganizationRequiredError();
	}
	const resolvedUserId =
		options?.userId ?? getActiveAiPrivacyContext()?.userId ?? null;

	const groqKeys = getProviderKeyCandidates(GROQ_PROVIDER_ID);
	const geminiKeys = getProviderKeyCandidates(GEMINI_PROVIDER_ID);
	const cloptimaKeys = getCloptimaApiKeyCandidates();

	if (
		isDirectProviderFallbackAllowed() &&
		!groqKeys.length &&
		!geminiKeys.length &&
		!cloptimaKeys.length
	) {
		throw new Error("Нет доступных ключей для AI-анализа (Google, Cloptima или Groq Vision)");
	}

	const guard = await prepareAiOutboundGuard({
		organizationId: resolvedOrgId,
		...(resolvedUserId ? { userId: resolvedUserId } : {}),
		feature: "vision_radiograph_analysis",
	});

	// 1. PRE-PROCESSING: CLAHE & Unsharp Mask (metadata-stripped inside enhanceVisioGraphImage)
	const processedBase64 = await enhanceVisioGraphImage(imageBase64);

	// Clinical context lines for prompt injection
	const contextLines: string[] = [];
	if (options?.toothCode) {
		contextLines.push(`Зуб / область интереса (FDI): ${options.toothCode}`);
	}
	if (options?.clinicalQuestion) {
		contextLines.push(
			`Клинический вопрос врача: ${guard.session.sanitizeText(options.clinicalQuestion)}`,
		);
	}
	const pass1ExtraText =
		contextLines.length > 0
			? `Контекст клинического запроса:\n${contextLines.join("\n")}`
			: undefined;

	// 2. PASS 1: Primary analysis from active server ModelManifestV2 (optional env overrides as fallback only)
	const manifestSlots = resolveGeminiGroqManifestCascade([
		"clinical_vision",
		"flagship_vision_critic",
	]);
	const seenSlotKey = new Set<string>();
	const pass1Slots: ProviderSlot[] = [];
	const pushUniqueSlot = (slot: ProviderSlot): void => {
		const model = slot.model.trim();
		if (!model) return;
		const key = `${slot.provider}:${model}`;
		if (seenSlotKey.has(key)) return;
		seenSlotKey.add(key);
		pass1Slots.push({
			provider: slot.provider,
			model,
			organizationId: resolvedOrgId,
			...(resolvedUserId ? { userId: resolvedUserId } : {}),
		});
	};
	for (const entry of manifestSlots) {
		if (entry.provider === "gemini") {
			pushUniqueSlot(entry);
		}
	}
	if (GEMINI_VISION_MODEL) {
		pushUniqueSlot({ provider: "gemini", model: GEMINI_VISION_MODEL });
	}
	for (const entry of manifestSlots) {
		if (entry.provider === "groq") {
			pushUniqueSlot(entry);
		}
	}
	if (GROQ_VISION_MODEL) {
		pushUniqueSlot({ provider: "groq", model: GROQ_VISION_MODEL });
	}
	if (pass1Slots.length === 0) {
		throw new Error(
			"Анализ не выполнен: в серверном реестре не настроены активные модели анализа снимков",
		);
	}

	const pass1 = await runCascade(
		pass1Slots,
		PASS1_PROMPT,
		processedBase64,
		pass1ExtraText,
		80,
	);
	if (!pass1) {
		throw new Error(
			"Анализ не выполнен: все AI-провайдеры недоступны или вернули пустой ответ",
		);
	}

	let pass1Parsed: Record<string, unknown>;
	try {
		pass1Parsed = extractJson(pass1.text);
	} catch {
		const pass1ModelName = pass1Slots[pass1.slotIdx]?.model ?? "unknown";
		logger.warn(
			{ pass1Model: pass1ModelName },
			"Pass 1 JSON parse failed, returning sanitized raw text fallback",
		);
		const restoredRaw = guard.session.restoreText(pass1.text);
		return guard.session.restoreUnknownValue({
			summary: sanitizeVisionClinicalText(restoredRaw).slice(0, 2000),
			toothUpdates: [],
			_meta: {
				pass1Model: pass1ModelName,
				pass2Model: null,
			},
		});
	}

	const pass1ModelName = pass1Slots[pass1.slotIdx]?.model;

	// 3. PASS 2: Critic pass
	const pass2Slots: ProviderSlot[] = [
		...pass1Slots.slice(pass1.slotIdx + 1),
		...pass1Slots.slice(0, pass1.slotIdx + 1),
	];

	const pass1Summary =
		typeof pass1Parsed.summary === "string"
			? pass1Parsed.summary
			: JSON.stringify(pass1Parsed);
	const pass2ExtraText = [
		`Вот первичный анализ, который нужно критически проверить и улучшить:\n\n${pass1Summary}`,
		contextLines.length > 0
			? `\n\nКонтекст клинического запроса:\n${contextLines.join("\n")}`
			: "",
	].join("");

	const pass2 = await runCascade(
		pass2Slots,
		PASS2_PROMPT,
		processedBase64,
		pass2ExtraText,
		100,
	);

	let finalResult: Record<string, unknown> = pass1Parsed;
	let pass2ModelName: string | null = null;

	if (pass2) {
		try {
			const pass2Parsed = extractJson(pass2.text);
			const pass2ToothUpdates = Array.isArray(pass2Parsed.toothUpdates)
				? pass2Parsed.toothUpdates
				: [];
			const pass1ToothUpdates = Array.isArray(pass1Parsed.toothUpdates)
				? pass1Parsed.toothUpdates
				: [];
			const pass2Summary =
				typeof pass2Parsed.summary === "string" ? pass2Parsed.summary : "";
			const pass1SummaryStr =
				typeof pass1Parsed.summary === "string" ? pass1Parsed.summary : "";

			if (
				pass2ToothUpdates.length >= pass1ToothUpdates.length &&
				pass2Summary.length >= pass1SummaryStr.length * 0.7
			) {
				finalResult = pass2Parsed;
			}
			pass2ModelName = pass2Slots[pass2.slotIdx]?.model ?? null;
		} catch {
			logger.warn(
				"Pass 2 JSON parse failed, using Pass 1 result",
			);
		}
	}

	// 4. Normalise output & attention zone bounding boxes
	const rawToothUpdates = Array.isArray(finalResult.toothUpdates)
		? finalResult.toothUpdates
		: [];
	const attentionZones: VisionAttentionZone[] = [];
	const toothUpdates: ToothFindingUpdate[] = rawToothUpdates.map(
		(item: unknown) => {
			const u = isPlainRecord(item) ? item : {};
			const code = String(u.code ?? "unknown");
			const state = String(u.state ?? "watch");
			const visualRegionNote = sanitizeVisionClinicalText(
				String(u.visualRegionNote ?? u.diagnosisOrFinding ?? ""),
			);
			const box = normalizeVisionBox(u.bbox ?? u.zoneBox ?? u.box);
			const finding: ToothFindingUpdate = {
				code,
				state,
				visualRegionNote,
				...(box ? { bbox: box, zoneBox: box } : {}),
			};
			if (typeof u.notes === "string" && u.notes.trim()) {
				finding.notes = sanitizeVisionClinicalText(u.notes.trim());
			}
			if (box) {
				attentionZones.push({
					toothCode: code,
					state,
					label: visualRegionNote || `Зуб ${code}`,
					box,
				});
			}
			return finding;
		},
	);

	const rawSummary =
		typeof finalResult.summary === "string"
			? finalResult.summary
			: JSON.stringify(finalResult);

	return guard.session.restoreUnknownValue({
		summary: sanitizeVisionClinicalText(rawSummary),
		toothUpdates,
		...(attentionZones.length > 0 ? { attentionZones } : {}),
		_meta: {
			pass1Model: pass1ModelName ?? "unknown",
			pass2Model: pass2ModelName,
		},
	});
}

/**
 * Analyzes dental radiograph from binary Buffer.
 */
export async function analyzeRadiographBuffer(
	buffer: Buffer,
	mimeType = "image/png",
	options?: RadiographAnalysisOptions,
): Promise<RadiographAnalysisResult> {
	const scrubbed = stripBinaryPiiMetadata(buffer);
	const dataUrl = bufferToDataUrl(scrubbed.buffer, mimeType);
	return analyzeImagingStudy(dataUrl, options);
}
