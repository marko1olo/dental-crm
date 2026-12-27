/**
 * manifestCascadeHelper.ts — Shared pure helper resolving live Gemini/Groq fallback
 * cascades directly from the active ModelManifestV2 (Timeless Server-Driven Runtime).
 */

import {
	getActiveModelManifestV2,
	isRecordedModelUnavailable,
	type ModelManifestSlotKey,
	type ModelManifestV2,
} from "../modelManifestV2.js";

export interface ManifestCascadeModelEntry {
	readonly provider: "gemini" | "groq";
	readonly model: string;
}

const EXCLUDED_GEMINI_MODEL_RE = /(?:transcribe|image|live|embed|tts)/i;

export function classifyDirectCascadeProvider(
	model: string,
): "gemini" | "groq" | null {
	const lower = model.trim().toLowerCase();
	if (!lower) return null;
	if (lower.startsWith("gemini-") && !EXCLUDED_GEMINI_MODEL_RE.test(lower)) {
		return "gemini";
	}
	if (
		lower.startsWith("openai/gpt-oss") ||
		lower.startsWith("qwen/qwen3.8-") ||
		lower.startsWith("llama-")
	) {
		return "groq";
	}
	return null;
}

export function resolveGeminiGroqManifestCascade(
	slotKeys: readonly ModelManifestSlotKey[],
	options?: {
		readonly manifest?: ModelManifestV2 | undefined;
		readonly skipUnavailable?: boolean | undefined;
	},
): ManifestCascadeModelEntry[] {
	const manifest = options?.manifest ?? getActiveModelManifestV2();
	const skipUnavailable = options?.skipUnavailable ?? true;
	const seen = new Set<string>();
	const geminiEntries: ManifestCascadeModelEntry[] = [];
	const groqEntries: ManifestCascadeModelEntry[] = [];

	for (const slotKey of slotKeys) {
		const slot = manifest.slots[slotKey];
		if (!slot) continue;
		const deprecated = new Set(slot.deprecatedModels ?? []);
		for (const rawModel of slot.models) {
			const model = rawModel.trim();
			if (!model || seen.has(model) || deprecated.has(model)) continue;
			if (skipUnavailable && isRecordedModelUnavailable(slotKey, model)) continue;
			const provider = classifyDirectCascadeProvider(model);
			if (!provider) continue;
			seen.add(model);
			if (provider === "gemini") {
				geminiEntries.push({ provider, model });
			} else {
				groqEntries.push({ provider, model });
			}
		}
	}

	return [...geminiEntries, ...groqEntries];
}

export function resolvePreferredManifestModel(
	slotKeys: readonly ModelManifestSlotKey[],
	provider: "gemini" | "groq",
): string | null {
	const entries = resolveGeminiGroqManifestCascade(slotKeys);
	return entries.find((entry) => entry.provider === provider)?.model ?? null;
}
