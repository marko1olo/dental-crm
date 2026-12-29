import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { afterEach, describe, it } from "node:test";
import {
	SEED_MODEL_MANIFEST_V2,
	applyModelManifestV2,
	resetModelManifestV2Cache,
	type ModelManifestV2,
} from "./modelManifestV2.js";
import { AiPrivacySession, type PreparedAiOutboundGuard } from "./privacy/index.js";
import { analyzeVisiographImage } from "./visiograph.js";

const { privateKey } = generateKeyPairSync("ed25519");
const SYNTHETIC_PRIVATE_KEY_PEM = privateKey
	.export({ format: "pem", type: "pkcs8" })
	.toString();

function makeSyntheticGuard(): PreparedAiOutboundGuard {
	return {
		organizationId: "00000000-0000-4000-8000-000000000099",
		userId: null,
		feature: "visiograph",
		provider: "google",
		policy: {
			privacyMode: "anonymized_cloud",
			maskPatientPhi: false,
			routingMode: "server_managed",
			preferredSttProvider: "gemini_live",
		},
		quota: {
			allowed: true,
			isByok: false,
			usedTokens: 0,
			budgetTokens: 1_000_000,
			remainingTokens: 1_000_000,
		},
		isByok: false,
		session: new AiPrivacySession("anonymized_cloud", false),
		releaseReservation: async () => {},
	};
}

function makeManifest(
	seqOffset: number,
	clinicalVisionModels: string[],
	criticModels: string[],
): ModelManifestV2 {
	return {
		...SEED_MODEL_MANIFEST_V2,
		manifestSeq: SEED_MODEL_MANIFEST_V2.manifestSeq + seqOffset,
		sealedRelayBaseUrl: "http://127.0.0.1:49999/ai-gateway/v1",
		modelProviders: {
			...SEED_MODEL_MANIFEST_V2.modelProviders,
			"gemini-manifest-primary": "gemini",
			"gemini-manifest-secondary": "gemini",
			"llama-manifest-groq": "groq",
			"deepseek-non-vision-only": "deepseek",
		},
		slots: {
			...SEED_MODEL_MANIFEST_V2.slots,
			clinical_vision: {
				...SEED_MODEL_MANIFEST_V2.slots.clinical_vision,
				models: clinicalVisionModels,
			},
			flagship_vision_critic: {
				...SEED_MODEL_MANIFEST_V2.slots.flagship_vision_critic,
				models: criticModels,
			},
		},
	};
}

function decodeBodyModelAndProvider(init: RequestInit | undefined): {
	model: string;
	provider: string;
} {
	const raw = init?.body;
	const text =
		typeof raw === "string"
			? raw
			: raw instanceof Uint8Array
				? Buffer.from(raw).toString("utf8")
				: raw instanceof ArrayBuffer
					? Buffer.from(raw).toString("utf8")
					: "";
	if (!text) return { model: "", provider: "" };
	const parsed: unknown = JSON.parse(text);
	if (parsed && typeof parsed === "object") {
		const model =
			"model" in parsed && typeof parsed.model === "string" ? parsed.model : "";
		const provider =
			"provider" in parsed && typeof parsed.provider === "string"
				? parsed.provider
				: "";
		return { model, provider };
	}
	return { model: "", provider: "" };
}

async function withEnv<T>(
	patch: Record<string, string | undefined>,
	fn: () => Promise<T>,
): Promise<T> {
	const prev = new Map<string, string | undefined>();
	for (const [k, v] of Object.entries(patch)) {
		prev.set(k, process.env[k]);
		if (v === undefined) delete process.env[k];
		else process.env[k] = v;
	}
	try {
		return await fn();
	} finally {
		for (const [k, v] of prev.entries()) {
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
		}
	}
}

describe("visiograph manifestSlots priority over legacy env models", () => {
	afterEach(() => {
		resetModelManifestV2Cache();
	});

	it("tries active manifest gemini & groq slots before GEMINI_VISION_MODEL / GROQ_VISION_MODEL env fallbacks", async () => {
		await withEnv(
			{
				DENTE_AI_ALLOW_DIRECT_FALLBACK: "0",
				DENTE_AI_GATEWAY_URL: "http://127.0.0.1:49999/ai-gateway/v1",
				DENTE_AI_GATEWAY_LICENSE_ID: "lic-visio-priority-test",
				DENTE_AI_GATEWAY_PRIVATE_KEY_PEM: SYNTHETIC_PRIVATE_KEY_PEM,
				GEMINI_VISION_MODEL: "gemini-legacy-env-fallback",
				GROQ_VISION_MODEL: "llama-legacy-env-fallback",
			},
			async () => {
				applyModelManifestV2(
					makeManifest(
						1,
						["gemini-manifest-primary", "llama-manifest-groq"],
						["gemini-manifest-secondary"],
					),
				);
				const attempted: Array<{ model: string; provider: string }> = [];
				const guard = makeSyntheticGuard();

				const result = await analyzeVisiographImage(
					"data:image/jpeg;base64,/9j/4AAQSkZJRg==",
					{
						isByok: false,
						prepareGuardFn: async () => guard,
						recordUsageFn: async () => {},
						fetchFn: async (_url, init) => {
							const entry = decodeBodyModelAndProvider(init);
							attempted.push(entry);
							if (entry.model === "llama-legacy-env-fallback") {
								return new Response(
									JSON.stringify({
										choices: [
											{
												message: {
													content: JSON.stringify({
														toothStates: { "36": "watch" },
														attentionZones: [],
													}),
												},
											},
										],
									}),
									{ status: 200, headers: { "content-type": "application/json" } },
								);
							}
							return new Response("upstream unavailable", { status: 500 });
						},
					},
				);

				assert.equal(result.toothStates["36"], "watch");
				assert.deepEqual(attempted, [
					{ provider: "google", model: "gemini-manifest-primary" },
					{ provider: "google", model: "gemini-manifest-secondary" },
					{ provider: "google", model: "gemini-legacy-env-fallback" },
					{ provider: "groq", model: "llama-manifest-groq" },
					{ provider: "groq", model: "llama-legacy-env-fallback" },
				]);
			},
		);
	});

	it("deduplicates GEMINI_VISION_MODEL and GROQ_VISION_MODEL without promoting env entries ahead of manifestSlots", async () => {
		await withEnv(
			{
				DENTE_AI_ALLOW_DIRECT_FALLBACK: "0",
				DENTE_AI_GATEWAY_URL: "http://127.0.0.1:49999/ai-gateway/v1",
				DENTE_AI_GATEWAY_LICENSE_ID: "lic-visio-dedup-test",
				DENTE_AI_GATEWAY_PRIVATE_KEY_PEM: SYNTHETIC_PRIVATE_KEY_PEM,
				GEMINI_VISION_MODEL: "gemini-manifest-secondary",
				GROQ_VISION_MODEL: "llama-manifest-groq",
			},
			async () => {
				applyModelManifestV2(
					makeManifest(
						2,
						["gemini-manifest-primary", "llama-manifest-groq"],
						["gemini-manifest-secondary"],
					),
				);
				const attempted: Array<{ model: string; provider: string }> = [];
				const guard = makeSyntheticGuard();

				const result = await analyzeVisiographImage(
					"data:image/jpeg;base64,/9j/4AAQSkZJRg==",
					{
						isByok: false,
						prepareGuardFn: async () => guard,
						recordUsageFn: async () => {},
						fetchFn: async (_url, init) => {
							const entry = decodeBodyModelAndProvider(init);
							attempted.push(entry);
							if (entry.model === "llama-manifest-groq") {
								return new Response(
									JSON.stringify({
										choices: [
											{
												message: {
													content: JSON.stringify({
														toothStates: { "11": "healthy" },
														attentionZones: [],
													}),
												},
											},
										],
									}),
									{ status: 200, headers: { "content-type": "application/json" } },
								);
							}
							return new Response("upstream unavailable", { status: 500 });
						},
					},
				);

				assert.equal(result.toothStates["11"], "healthy");
				assert.deepEqual(attempted, [
					{ provider: "google", model: "gemini-manifest-primary" },
					{ provider: "google", model: "gemini-manifest-secondary" },
					{ provider: "groq", model: "llama-manifest-groq" },
				]);
			},
		);
	});

	it("throws clear configuration error when active manifest has no gemini/groq vision models and env fallbacks are empty", async () => {
		await withEnv(
			{
				DENTE_AI_ALLOW_DIRECT_FALLBACK: "0",
				GEMINI_VISION_MODEL: "",
				GROQ_VISION_MODEL: "",
			},
			async () => {
				applyModelManifestV2(
					makeManifest(
						3,
						["deepseek-non-vision-only"],
						["deepseek-non-vision-only"],
					),
				);
				let fetchCalls = 0;
				await assert.rejects(
					() =>
						analyzeVisiographImage("data:image/jpeg;base64,/9j/4AAQSkZJRg==", {
							isByok: false,
							fetchFn: async () => {
								fetchCalls += 1;
								return new Response("should not call", { status: 500 });
							},
						}),
					/в серверном реестре не настроены активные модели анализа/,
				);
				assert.equal(fetchCalls, 0);
			},
		);
	});
});
