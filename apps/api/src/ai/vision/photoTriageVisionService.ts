/**
 * @file apps/api/src/ai/vision/photoTriageVisionService.ts
 * @description Background non-blocking photo triage pipeline (`photo_triage_vision`):
 * - Strips binary EXIF/XMP/PNG metadata before VLM call (0 PHI text sent)
 * - Runs completely off PG TX (never holds DB connections during VLM inference)
 * - Enforces confidence gates (>=0.85 auto-assign, 0.55..0.85 HITL confirmation, <0.55 silent / blur_reject)
 * - Persists triage decision + broadcasts via wsBroker without blocking clinician Save CTA (8e)
 */

import { eq, and, asc } from "drizzle-orm";
import sharp from "sharp";
import { z } from "zod";
import {
	mapPhotoTriageCategoryToProtocolSlot,
	photoTriageCategorySchema,
	resolvePhotoTriageDecision,
	type PhotoTriageResult,
} from "@dental/shared";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { auditEvents, patients, systemBackgroundJobs } from "../../db/schema.js";
import { combineAbortSignals } from "../../lib/outboundCircuitBreaker.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { wsBroker } from "../../services/websocketBroker.js";
import {
	getActiveModelManifestV2,
	isRecordedModelUnavailable,
	recordModelCallOutcome,
	resolveModelProviderFromManifest,
	resolveSealedAiGatewayRoute,
	SEED_MODEL_MANIFEST_V2,
} from "../modelManifestV2.js";
import {
	normalizeRfOrLocalChatProvider,
	type RfOrLocalChatProviderKind,
} from "../router/rfProviderAdapters.js";
import {
	AiPrivacyBlockedError,
	prepareAiOutboundGuard,
	recordAiUsage,
	resolveClinicAiPrivacyPolicy,
	stripBinaryPiiMetadata,
	type AiPrivacyMode,
} from "../privacy/index.js";
import { callVisionModel, extractJson, VisionHttpError } from "./visionCascadeClient.js";
import {
	GEMINI_BASE_URL,
	GEMINI_PROVIDER_ID,
	GROQ_BASE_URL,
	type ProviderSlot,
} from "./visionTypes.js";
import { selectProviderKey } from "../../speech/keyPool.js";
import {
	executeSealedGatewayRequest,
	isDirectProviderFallbackAllowed,
	isSealedGatewayUrl,
	resolveOutboundAiBaseUrl,
} from "../sealedGatewayTransport.js";

const logger = createApiLogger("photoTriageVisionService");
const PHOTO_BRIDGE_QUEUE = "photo_bridge_session";
const MAX_INPUT_PIXELS = 25_000_000;
const ALLOWED_IMAGE_MIME_TYPES = new Set([
	"image/jpeg",
	"image/png",
	"image/webp",
]);

export class UnsupportedImageMimeError extends Error {
	readonly code: "UNSUPPORTED_IMAGE_MIME" | "IMAGE_DIMENSIONS_EXCEEDED";
	readonly statusCode = 400;

	constructor(
		code: "UNSUPPORTED_IMAGE_MIME" | "IMAGE_DIMENSIONS_EXCEEDED",
		message: string,
	) {
		super(message);
		this.name = "UnsupportedImageMimeError";
		this.code = code;
	}
}

export class PhotoTriagePatientNotFoundError extends Error {
	readonly code = "PATIENT_NOT_FOUND";
	readonly statusCode = 404;

	constructor(message = "Пациент не найден в вашей клинике.") {
		super(message);
		this.name = "PhotoTriagePatientNotFoundError";
	}
}

function detectImageMimeFromMagicBytes(buf: Buffer): "image/jpeg" | "image/png" | "image/webp" | null {
	if (buf.length < 12) return null;
	// JPEG: FF D8 FF
	if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
		return "image/jpeg";
	}
	// PNG: 89 50 4E 47 0D 0A 1A 0A
	if (
		buf[0] === 0x89 &&
		buf[1] === 0x50 &&
		buf[2] === 0x4e &&
		buf[3] === 0x47 &&
		buf[4] === 0x0d &&
		buf[5] === 0x0a &&
		buf[6] === 0x1a &&
		buf[7] === 0x0a
	) {
		return "image/png";
	}
	// WebP: RIFF????WEBP
	if (
		buf.subarray(0, 4).toString("ascii") === "RIFF" &&
		buf.subarray(8, 12).toString("ascii") === "WEBP"
	) {
		return "image/webp";
	}
	return null;
}

function validateAndNormalizeImageMime(
	rawMime: string,
	imageBuffer: Buffer,
): "image/jpeg" | "image/png" | "image/webp" {
	const normalized = rawMime.trim().toLowerCase().split(";")[0]?.trim() ?? "";
	const canonical = normalized === "image/jpg" ? "image/jpeg" : normalized;
	if (!ALLOWED_IMAGE_MIME_TYPES.has(canonical)) {
		throw new UnsupportedImageMimeError(
			"UNSUPPORTED_IMAGE_MIME",
			"Поддерживаются только изображения JPEG, PNG и WebP.",
		);
	}
	const detected = detectImageMimeFromMagicBytes(imageBuffer);
	if (!detected || detected !== canonical) {
		throw new UnsupportedImageMimeError(
			"UNSUPPORTED_IMAGE_MIME",
			"Содержимое файла не соответствует заявленному формату изображения (JPEG/PNG/WebP).",
		);
	}
	return detected;
}

const rawVlmTriageJsonSchema = z.object({
	category: photoTriageCategorySchema.catch("unknown"),
	confidence: z.coerce.number().min(0).max(1).catch(0),
	isMirroredThroughMirror: z.boolean().catch(false),
	blurScore: z.number().min(0).max(1).nullable().optional(),
	suggestedCaption: z.string().max(240).nullable().optional(),
});

export interface PhotoTriageCallInput {
	readonly organizationId: string;
	readonly userId?: string | null | undefined;
	readonly attachmentId: string;
	readonly patientId?: string | null | undefined;
	readonly token?: string | null | undefined;
	readonly currentSlotId?: string | undefined;
	readonly mimeType: string;
	readonly imageBuffer: Buffer;
	readonly privacyModeOverride?: AiPrivacyMode | undefined;
	readonly visionTextFn?:
		| ((params: {
				readonly model: string;
				readonly provider: string;
				readonly baseUrl: string | undefined;
				readonly imageDataUrl: string;
				readonly prompt: string;
		  }) => Promise<string>)
		| undefined;
	readonly persistToDb?: boolean | undefined;
	readonly onSessionItemUpdated?:
		| ((triage: PhotoTriageResult) => void)
		| undefined;
}

const PHOTO_TRIAGE_SYSTEM_PROMPT = `Ты классификатор дентального фотопротокола. Определи ракурс снимка без персональных данных.
Верни СТРОГО JSON с полями:
{
  "category": "frontal_smile" | "upper_occlusal" | "lower_occlusal" | "lateral_left" | "lateral_right" | "portrait" | "periapical" | "opg" | "cbct_screen" | "blur_reject" | "unknown",
  "confidence": number (0..1),
  "isMirroredThroughMirror": boolean,
  "blurScore": number (0..1) | null,
  "suggestedCaption": string | null
}
Если фото смазано, пересвечено или неинформативно — верни category="blur_reject" и высокий confidence.`;

async function inspectImageBlurHeuristic(
	imageBuffer: Buffer,
): Promise<{ readonly blurScore: number | null; readonly rejectedByHeuristic: boolean }> {
	try {
		const meta = await sharp(imageBuffer, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
		const width = meta.width ?? 0;
		const height = meta.height ?? 0;
		if (width * height > MAX_INPUT_PIXELS) {
			throw new UnsupportedImageMimeError(
				"IMAGE_DIMENSIONS_EXCEEDED",
				"Размер изображения превышает допустимый лимит (25 мегапикселей).",
			);
		}
		if (width > 0 && height > 0 && (width < 120 || height < 120)) {
			return { blurScore: 0.92, rejectedByHeuristic: true };
		}
		const stats = await sharp(imageBuffer, { limitInputPixels: MAX_INPUT_PIXELS })
			.greyscale()
			.stats();
		const stdev = stats.channels[0]?.stdev ?? null;
		if (stdev !== null && stdev < 4.5 && width >= 120 && height >= 120) {
			// Extremely flat/uniform frame -> likely blank or solid blur
			return { blurScore: 0.88, rejectedByHeuristic: false };
		}
		return {
			blurScore: stdev !== null ? Math.max(0, Math.min(1, Number((1 - Math.min(stdev, 64) / 64).toFixed(2)))) : null,
			rejectedByHeuristic: false,
		};
	} catch (err: unknown) {
		if (err instanceof UnsupportedImageMimeError) {
			throw err;
		}
		const errMsg = err instanceof Error ? err.message : String(err);
		if (/pixel limit|Input image exceeds pixel limit/i.test(errMsg)) {
			throw new UnsupportedImageMimeError(
				"IMAGE_DIMENSIONS_EXCEEDED",
				"Размер изображения превышает допустимый лимит (25 мегапикселей).",
			);
		}
		logger.debug(
			{ err: safeLogError(err) },
			"[photoTriage] Blur heuristic skipped on non-raster or minimal buffer",
		);
		return { blurScore: null, rejectedByHeuristic: false };
	}
}

interface TriageVisionCandidateSlot {
	readonly provider: "groq" | "gemini" | "gigachat" | "yandexgpt" | "ollama";
	readonly model: string;
	readonly baseUrl: string | undefined;
}

function canonicalizeRfTriageProvider(
	raw: string | null | undefined,
): RfOrLocalChatProviderKind | null {
	const norm = (raw ?? "").trim().toLowerCase();
	if (!norm) return null;
	if (norm === "salutespeech" || norm === "salute_speech") return "gigachat";
	if (norm === "yandex_speechkit") return "yandexgpt";
	return normalizeRfOrLocalChatProvider(norm);
}

function resolveRfVisionProvider(
	model: string,
	decisionProvider: string | undefined,
	slotProvider: string | undefined,
	manifest: ReturnType<typeof getActiveModelManifestV2>,
	slotLeadModel: string | undefined,
): RfOrLocalChatProviderKind {
	// 1. Explicit per-model override declared in manifest.modelProviders wins first.
	const modelDeclaredProvider = canonicalizeRfTriageProvider(
		resolveModelProviderFromManifest(model, manifest),
	);
	if (modelDeclaredProvider) {
		return modelDeclaredProvider;
	}

	const lower = model.trim().toLowerCase();
	// 2. Unambiguous model prefixes / vendor families keep mixed-vendor slots safe
	//    (e.g. `rf_vision = { provider: "gigachat", models: ["GigaChat-2-Max", "yandexgpt"] }`).
	if (/^(?:ollama|local|vllm|lmstudio|llamacpp)\//.test(lower)) {
		return "ollama";
	}
	if (lower.startsWith("gpt://") || lower.includes("yandexgpt")) {
		return "yandexgpt";
	}
	if (lower.includes("gigachat")) {
		return "gigachat";
	}

	// 3. Explicit slot/decision provider wins over ambiguous substrings (e.g. cloud Qwen
	//    hosted on YandexGPT/GigaChat must NOT fall back to 127.0.0.1 Ollama).
	//    Preserve seed fallback for secondary local Ollama tags like `qwen2.5-vl:7b`.
	const isSecondarySlotEntry =
		slotLeadModel !== undefined && model.trim() !== slotLeadModel.trim();
	const looksLikeOllamaTag =
		lower.includes("ollama") || (lower.includes("qwen") && /:\d+(?:\.\d+)?b\b/.test(lower));
	if (isSecondarySlotEntry && looksLikeOllamaTag) {
		return "ollama";
	}

	const explicitSlotOrDecision = canonicalizeRfTriageProvider(
		decisionProvider || slotProvider,
	);
	if (explicitSlotOrDecision) {
		return explicitSlotOrDecision;
	}

	// 4. Last-resort heuristic only when manifest/decision supplied no provider.
	if (lower.includes("qwen")) return "ollama";
	if (lower.includes("yandex")) return "yandexgpt";
	return "gigachat";
}

function buildVisionCandidateSlots(input: {
	readonly privacyMode: AiPrivacyMode;
	readonly routingMode: "server_managed" | "custom_byok";
	readonly byokProvider?: string | undefined;
	readonly byokApiKey?: string | undefined;
	readonly byokModel?: string | undefined;
	readonly byokBaseUrl?: string | undefined;
}): {
	readonly slots: TriageVisionCandidateSlot[];
	readonly primaryProvider: string;
	readonly primaryModel: string;
} {
	const decision = resolveSealedAiGatewayRoute({
		slot: "photo_triage_vision",
		privacyMode: input.privacyMode,
		routingMode: input.routingMode,
		byokProvider: input.byokProvider,
		byokApiKey: input.byokApiKey,
		byokModel: input.byokModel,
		byokBaseUrl: input.byokBaseUrl,
	});

	const manifest = getActiveModelManifestV2();
	const rfSlotKey: "rf_clinical_vision" = "rf_clinical_vision";
	const slotKey = input.privacyMode === "rf_only" ? rfSlotKey : "photo_triage_vision";
	const slotDef =
		input.privacyMode === "rf_only"
			? manifest.slots.rf_clinical_vision
			: manifest.slots.photo_triage_vision ?? SEED_MODEL_MANIFEST_V2.slots.photo_triage_vision;
	const deprecatedSet = new Set(slotDef?.deprecatedModels ?? []);

	const activeSlotModels = (slotDef?.models ?? []).filter(
		(m) => !deprecatedSet.has(m) && !isRecordedModelUnavailable(slotKey, m),
	);
	const candidateModels =
		activeSlotModels.length > 0
			? activeSlotModels
			: decision.model
				? [decision.model]
				: [];
	const slots: TriageVisionCandidateSlot[] = [];

	for (const model of candidateModels) {
		const lower = model.toLowerCase();
		if (input.privacyMode === "rf_only") {
			const rfProvider = resolveRfVisionProvider(
				model,
				decision.provider,
				slotDef?.provider,
				manifest,
				slotDef?.models[0],
			);
			const rfBaseUrl =
				rfProvider === "ollama"
					? process.env.OLLAMA_BASE_URL?.trim() || "http://127.0.0.1:11434/v1"
					: decision.baseUrl;
			slots.push({
				provider: rfProvider,
				model,
				baseUrl: rfBaseUrl,
			});
			continue;
		}
		const isGroq = lower.includes("llama") || lower.includes("qwen");
		const provider: TriageVisionCandidateSlot["provider"] =
			decision.provider === "groq" || isGroq ? "groq" : "gemini";
		const resolvedBase = resolveOutboundAiBaseUrl({
			provider,
			requestedBaseUrl:
				decision.baseUrl ??
				(provider === "groq" ? GROQ_BASE_URL : GEMINI_BASE_URL),
			privacyMode: input.privacyMode,
			isByok: input.routingMode === "custom_byok",
		});
		slots.push({
			provider,
			model,
			baseUrl: resolvedBase.baseUrl,
		});
	}

	if (slots.length === 0 && decision.model) {
		const fallbackProvider =
			input.privacyMode === "rf_only"
				? resolveRfVisionProvider(
						decision.model,
						decision.provider,
						slotDef?.provider,
						manifest,
						slotDef?.models[0],
					)
				: "gemini";
		const resolvedFallback =
			fallbackProvider === "ollama"
				? {
						baseUrl:
							process.env.OLLAMA_BASE_URL?.trim() || "http://127.0.0.1:11434/v1",
					}
				: resolveOutboundAiBaseUrl({
						provider: fallbackProvider,
						requestedBaseUrl:
							input.privacyMode === "rf_only"
								? decision.baseUrl
								: decision.baseUrl ?? GEMINI_BASE_URL,
						privacyMode: input.privacyMode,
						isByok: input.routingMode === "custom_byok",
					});
		slots.push({
			provider: fallbackProvider,
			model: decision.model,
			baseUrl: resolvedFallback.baseUrl,
		});
	}

	return {
		slots,
		primaryProvider: decision.provider,
		primaryModel: decision.model,
	};
}

async function callRfVisionChatEndpoint(input: {
	readonly slot: TriageVisionCandidateSlot;
	readonly imageDataUrl: string;
	readonly organizationId: string;
	readonly userId?: string | null | undefined;
}): Promise<string> {
	const { slot, imageDataUrl, organizationId, userId } = input;
	if (!slot.baseUrl) {
		throw new Error(`RF endpoint baseUrl is not configured for ${slot.model}`);
	}
	await prepareAiOutboundGuard({
		organizationId,
		...(userId ? { userId } : {}),
		provider: slot.provider,
		model: slot.model,
		baseUrl: slot.baseUrl,
		feature: "photo_triage_vision",
		privacyModeOverride: "rf_only",
	});
	const serializedBody = JSON.stringify({
		model: slot.model,
		temperature: 0.1,
		messages: [
			{
				role: "user",
				content: [
					{ type: "text", text: PHOTO_TRIAGE_SYSTEM_PROMPT },
					{ type: "image_url", image_url: { url: imageDataUrl } },
				],
			},
		],
	});
	const { signal, cleanup: cleanupAbort } = combineAbortSignals(12_000);
	let json: unknown;
	try {
		let resp: Response;
		if (slot.provider !== "ollama" && isSealedGatewayUrl(slot.baseUrl)) {
			const sealedRes = await executeSealedGatewayRequest({
				gatewayBaseUrl: slot.baseUrl,
				path: "/vision/triage",
				method: "POST",
				body: serializedBody,
				contentType: "application/json",
				privacyMode: "rf_only",
				dataResidency: "rf_only",
				signal,
			});
			resp = sealedRes.response;
		} else {
			const apiKey =
				slot.provider === "ollama"
					? "ollama"
					: slot.provider === "yandexgpt"
						? process.env.YANDEX_API_KEY?.trim() || ""
						: process.env.GIGACHAT_API_KEY?.trim() || "";
			if (slot.provider !== "ollama" && !apiKey) {
				throw new Error(`RF vision key not configured for ${slot.provider}`);
			}
			const authHeaderValue =
				slot.provider === "yandexgpt"
					? `Api-Key ${apiKey}`
					: `Bearer ${apiKey}`;
			const endpoint = `${slot.baseUrl.replace(/\/+$/, "")}/chat/completions`;
			resp = await fetch(endpoint, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					...(apiKey ? { Authorization: authHeaderValue } : {}),
				},
				body: serializedBody,
				signal,
			});
		}
		if (!resp.ok) {
			throw new VisionHttpError(`RF Vision HTTP ${resp.status}`, resp.status);
		}
		json = await resp.json();
	} finally {
		cleanupAbort();
	}
	const choices =
		json && typeof json === "object" ? Reflect.get(json, "choices") : undefined;
	const first = Array.isArray(choices) ? choices[0] : undefined;
	const msg = first && typeof first === "object" ? Reflect.get(first, "message") : undefined;
	const content = msg && typeof msg === "object" ? Reflect.get(msg, "content") : undefined;
	return typeof content === "string" ? content : "";
}

function defaultSuggestedCaption(
	category: PhotoTriageResult["category"],
	isMirrored: boolean,
): string | null {
	const mirrorNote = isMirrored ? " (в зеркале)" : "";
	switch (category) {
		case "frontal_smile":
			return `Фронтальный снимок улыбки${mirrorNote}`;
		case "upper_occlusal":
			return `Окклюзионный снимок верхней челюсти${mirrorNote}`;
		case "lower_occlusal":
			return `Окклюзионный снимок нижней челюсти${mirrorNote}`;
		case "lateral_left":
			return `Боковая окклюзия слева${mirrorNote}`;
		case "lateral_right":
			return `Боковая окклюзия справа${mirrorNote}`;
		case "portrait":
			return "Портретный снимок";
		case "periapical":
			return "Прицельный снимок";
		case "opg":
			return "Обзорный панорамный снимок";
		case "cbct_screen":
			return "Срез трёхмерной томографии";
		case "blur_reject":
			return "Снимок нечёткий или засвечен — рекомендуется переснять";
		case "unknown":
		default:
			return null;
	}
}

function shouldAutoReplaceSlotId(currentSlotId: string | undefined): boolean {
	if (!currentSlotId) return true;
	const norm = currentSlotId.trim().toLowerCase();
	return (
		norm === "" ||
		norm === "extra" ||
		norm === "auto" ||
		norm === "unknown" ||
		norm === "unassigned" ||
		norm === "barcode"
	);
}

async function persistPhotoTriageResult(input: {
	readonly triage: PhotoTriageResult;
	readonly token?: string | null | undefined;
	readonly currentSlotId?: string | undefined;
}): Promise<void> {
	const { triage, token, currentSlotId } = input;
	await withTenantWriteCtx(triage.organizationId, async (tx) => {
		if (token) {
			const jobRows = await tx
				.select({
					id: systemBackgroundJobs.id,
					payload: systemBackgroundJobs.payload,
				})
				.from(systemBackgroundJobs)
				.where(
					and(
						eq(systemBackgroundJobs.organizationId, triage.organizationId),
						eq(systemBackgroundJobs.queueName, PHOTO_BRIDGE_QUEUE),
						eq(systemBackgroundJobs.taskName, token),
					),
				)
				.orderBy(asc(systemBackgroundJobs.id))
				.for("update")
				.limit(1);

			const row = jobRows[0];
			if (row && row.payload && typeof row.payload === "object") {
				const rawPhotos = Reflect.get(row.payload, "photos");
				if (Array.isArray(rawPhotos)) {
					const updatedPhotos = rawPhotos.map((item: unknown) => {
						if (!item || typeof item !== "object") return item;
						const id = Reflect.get(item, "id");
						if (id !== triage.attachmentId) return item;
						const nextSlotId =
							triage.decision === "auto_assigned" &&
							triage.protocolSlotId &&
							shouldAutoReplaceSlotId(currentSlotId)
								? triage.protocolSlotId
								: Reflect.get(item, "slotId");
						return {
							...item,
							slotId: nextSlotId,
							triage,
						};
					});
					await tx
						.update(systemBackgroundJobs)
						.set({
							payload: {
								...row.payload,
								photos: updatedPhotos,
							},
						})
						.where(eq(systemBackgroundJobs.id, row.id));
				}
			}
		}

		await tx.insert(auditEvents).values({
			organizationId: triage.organizationId,
			entityType: "attachment",
			entityId: triage.attachmentId,
			action: "photo_triage_vision",
			reason: JSON.stringify({
				category: triage.category,
				protocolSlotId: triage.protocolSlotId,
				confidence: triage.confidence,
				decision: triage.decision,
				isMirroredThroughMirror: triage.isMirroredThroughMirror,
				blurScore: triage.blurScore,
				modelUsed: triage.modelUsed,
			}),
		});
	});
}

export async function runPhotoTriageVision(
	input: PhotoTriageCallInput,
): Promise<PhotoTriageResult> {
	const safeMime = validateAndNormalizeImageMime(input.mimeType, input.imageBuffer);
	if (input.persistToDb !== false && input.patientId) {
		const targetPatientId = input.patientId;
		const [patientRow] = await withTenantReadCtx(input.organizationId, (tx) =>
			tx
				.select({ id: patients.id })
				.from(patients)
				.where(
					and(
						eq(patients.id, targetPatientId),
						eq(patients.organizationId, input.organizationId),
					),
				)
				.limit(1),
		);
		if (!patientRow) {
			throw new PhotoTriagePatientNotFoundError();
		}
	}
	const nowIso = new Date().toISOString();
	const stripped = stripBinaryPiiMetadata(input.imageBuffer);
	const base64Image = stripped.buffer.toString("base64");
	const imageDataUrl = `data:${safeMime};base64,${base64Image}`;

	const heuristic = await inspectImageBlurHeuristic(stripped.buffer);
	if (heuristic.rejectedByHeuristic) {
		const rejectedResult: PhotoTriageResult = {
			attachmentId: input.attachmentId,
			organizationId: input.organizationId,
			patientId: input.patientId ?? null,
			category: "blur_reject",
			protocolSlotId: null,
			confidence: 0.9,
			decision: "rejected_quality",
			isMirroredThroughMirror: false,
			blurScore: heuristic.blurScore,
			suggestedCaption: "Снимок слишком малого разрешения — рекомендуется переснять",
			modelUsed: null,
			providerUsed: "local_quality_gate",
			processedAt: nowIso,
			warnings: ["Низкое разрешение снимка; сохранение остаётся доступным."],
		};
		if (input.persistToDb !== false) {
			await persistPhotoTriageResult({
				triage: rejectedResult,
				token: input.token,
				currentSlotId: input.currentSlotId,
			}).catch((err: unknown) => {
				logger.warn(
					{ err: safeLogError(err), attachmentId: input.attachmentId },
					"[photoTriage] Failed to persist heuristic reject triage",
				);
			});
		}
		input.onSessionItemUpdated?.(rejectedResult);
		wsBroker.broadcastToOrganization(input.organizationId, {
			type: "photo_bridge:triage_completed",
			payload: {
				attachmentId: input.attachmentId,
				token: input.token ?? null,
				triage: rejectedResult,
			},
		});
		return rejectedResult;
	}

	const policy = await resolveClinicAiPrivacyPolicy(
		input.organizationId,
		input.privacyModeOverride,
	);

	if (policy.privacyMode === "disabled") {
		const skippedResult: PhotoTriageResult = {
			attachmentId: input.attachmentId,
			organizationId: input.organizationId,
			patientId: input.patientId ?? null,
			category: "unknown",
			protocolSlotId: null,
			confidence: 0,
			decision: "untagged_silent",
			isMirroredThroughMirror: false,
			blurScore: heuristic.blurScore,
			suggestedCaption: null,
			modelUsed: null,
			providerUsed: null,
			processedAt: nowIso,
			warnings: ["Автоклассификация отключена политикой клиники."],
		};
		return skippedResult;
	}

	let candidateBundle: ReturnType<typeof buildVisionCandidateSlots>;
	try {
		candidateBundle = buildVisionCandidateSlots({
			privacyMode: policy.privacyMode,
			routingMode: policy.routingMode,
		});
	} catch (err: unknown) {
		if (err instanceof AiPrivacyBlockedError) {
			recordModelCallOutcome({
				slot: "photo_triage_vision",
				modelId: "photo_triage_vision",
				provider: "gemini",
				ok: false,
				httpStatus: 403,
				reason: "rf_only_blocked",
				detail: err.message,
				orgScope: input.organizationId,
				isByok: policy.routingMode === "custom_byok",
			});
		}
		return {
			attachmentId: input.attachmentId,
			organizationId: input.organizationId,
			patientId: input.patientId ?? null,
			category: "unknown",
			protocolSlotId: null,
			confidence: 0,
			decision: "untagged_silent",
			isMirroredThroughMirror: false,
			blurScore: heuristic.blurScore,
			suggestedCaption: null,
			modelUsed: null,
			providerUsed: null,
			processedAt: nowIso,
			warnings: [
				err instanceof Error ? err.message : "Автоклассификация недоступна при текущих настройках.",
			],
		};
	}

	let rawVlmText: string | null = null;
	let modelUsed: string | null = null;
	let providerUsed: string | null = null;
	let usageAlreadyRecorded = false;
	const warnings: string[] = [];

	for (let idx = 0; idx < candidateBundle.slots.length; idx++) {
		const slot = candidateBundle.slots[idx];
		if (!slot) continue;
		const nextSlot = candidateBundle.slots[idx + 1];
		try {
			if (input.visionTextFn) {
				rawVlmText = await input.visionTextFn({
					model: slot.model,
					provider: slot.provider,
					baseUrl: slot.baseUrl,
					imageDataUrl,
					prompt: PHOTO_TRIAGE_SYSTEM_PROMPT,
				});
			} else if (
				slot.provider === "gigachat" ||
				slot.provider === "yandexgpt" ||
				slot.provider === "ollama"
			) {
				rawVlmText = await callRfVisionChatEndpoint({
					slot,
					imageDataUrl,
					organizationId: input.organizationId,
					...(input.userId ? { userId: input.userId } : {}),
				});
			} else {
				const isByok = policy.routingMode === "custom_byok";
				const useSealedDefault =
					!isByok &&
					!isDirectProviderFallbackAllowed() &&
					(slot.baseUrl ? isSealedGatewayUrl(slot.baseUrl) : true);
				const visionSlot: ProviderSlot = {
					provider: slot.provider,
					model: slot.model,
					baseUrl: slot.baseUrl,
					isByok,
					privacyMode: policy.privacyMode,
					organizationId: input.organizationId,
					...(input.userId ? { userId: input.userId } : {}),
				};
				let keyCandidate = "";
				if (!useSealedDefault) {
					const explicitGroqKey =
						slot.provider === "groq" ? process.env.GROQ_API_KEY?.trim() : undefined;
					keyCandidate =
						explicitGroqKey ||
						selectProviderKey(
							slot.provider === "groq" ? "groq_whisper" : GEMINI_PROVIDER_ID,
						)?.value ||
						"";
					if (!keyCandidate) {
						continue;
					}
				}
				rawVlmText = await callVisionModel(
					visionSlot,
					keyCandidate,
					PHOTO_TRIAGE_SYSTEM_PROMPT,
					imageDataUrl,
					undefined,
					12_000,
				);
				usageAlreadyRecorded = true;
			}
			modelUsed = slot.model;
			providerUsed = slot.provider;
			recordModelCallOutcome({
				slot: "photo_triage_vision",
				modelId: slot.model,
				provider: slot.provider,
				ok: true,
				httpStatus: 200,
				endpointUrl: slot.baseUrl,
				orgScope: input.organizationId,
				isByok: policy.routingMode === "custom_byok",
			});
			break;
		} catch (err: unknown) {
			const statusCode = err instanceof VisionHttpError ? err.statusCode : 0;
			recordModelCallOutcome({
				slot: "photo_triage_vision",
				modelId: slot.model,
				provider: slot.provider,
				ok: false,
				httpStatus: statusCode || null,
				detail: err instanceof Error ? err.message : String(err),
				fallbackModelId: nextSlot?.model ?? null,
				endpointUrl: slot.baseUrl,
				orgScope: input.organizationId,
				isByok: policy.routingMode === "custom_byok",
			});
			warnings.push(
				`Модель ${slot.model} не ответила при сортировке фото`,
			);
			if (statusCode === 429) {
				break;
			}
		}
	}

	let category: PhotoTriageResult["category"] = "unknown";
	let confidence = 0;
	let isMirroredThroughMirror = false;
	let blurScore = heuristic.blurScore;
	let suggestedCaption: string | null = null;

	if (rawVlmText) {
		try {
			const extracted = extractJson(rawVlmText);
			const parsed = rawVlmTriageJsonSchema.safeParse(extracted);
			if (parsed.success) {
				category = parsed.data.category;
				confidence = Number(parsed.data.confidence.toFixed(3));
				isMirroredThroughMirror = parsed.data.isMirroredThroughMirror;
				blurScore = parsed.data.blurScore ?? heuristic.blurScore;
				suggestedCaption =
					parsed.data.suggestedCaption?.trim() ||
					defaultSuggestedCaption(category, isMirroredThroughMirror);
			}
		} catch (parseErr: unknown) {
			logger.warn(
				{ err: safeLogError(parseErr), attachmentId: input.attachmentId },
				"[photoTriage] Failed to parse VLM JSON; degrading silently",
			);
			warnings.push("Не удалось разобрать ответ классификации фото.");
		}
	}

	const protocolSlotId = mapPhotoTriageCategoryToProtocolSlot(category);
	const decision = resolvePhotoTriageDecision(category, confidence);

	const result: PhotoTriageResult = {
		attachmentId: input.attachmentId,
		organizationId: input.organizationId,
		patientId: input.patientId ?? null,
		category,
		protocolSlotId,
		confidence,
		decision,
		isMirroredThroughMirror,
		blurScore,
		suggestedCaption,
		modelUsed,
		providerUsed,
		processedAt: nowIso,
		warnings,
	};

	if (modelUsed && providerUsed && !usageAlreadyRecorded) {
		await recordAiUsage({
			organizationId: input.organizationId,
			...(input.userId ? { userId: input.userId } : {}),
			provider: providerUsed,
			model: modelUsed,
			feature: "photo_triage_vision",
			routingTier: "photo_triage_vision",
			privacyMode: policy.privacyMode,
			isByok: policy.routingMode === "custom_byok",
		});
	}

	if (input.persistToDb !== false) {
		await persistPhotoTriageResult({
			triage: result,
			token: input.token,
			currentSlotId: input.currentSlotId,
		}).catch((err: unknown) => {
			logger.warn(
				{ err: safeLogError(err), attachmentId: input.attachmentId },
				"[photoTriage] Failed to persist photo triage audit/session state",
			);
		});
	}

	input.onSessionItemUpdated?.(result);
	wsBroker.broadcastToOrganization(input.organizationId, {
		type: "photo_bridge:triage_completed",
		payload: {
			attachmentId: input.attachmentId,
			token: input.token ?? null,
			triage: result,
		},
	});

	return result;
}

export function scheduleBackgroundPhotoTriage(
	input: PhotoTriageCallInput,
): void {
	setImmediate(() => {
		runPhotoTriageVision(input).catch((err: unknown) => {
			logger.warn(
				{ err: safeLogError(err), attachmentId: input.attachmentId },
				"[photoTriage] Background triage task failed safely without blocking save",
			);
		});
	});
}
