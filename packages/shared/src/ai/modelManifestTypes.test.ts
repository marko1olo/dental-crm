import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	DEFAULT_STT_PACKAGES_2026,
	ModelManifestV2Schema,
	PENDING_RELEASE_SHA256,
	SttPackageManifestEntrySchema,
	isPendingReleaseSha256,
} from "./modelManifestTypes.js";
import { modelRouteSlotKindSchema } from "./modelManifestContracts.js";

describe("modelManifestTypes — STT SHA-256 release honesty contract", () => {
	it("defines PENDING_RELEASE_SHA256 as 64 zeroes and rejects non-placeholder hashes", () => {
		assert.equal(PENDING_RELEASE_SHA256.length, 64);
		assert.match(PENDING_RELEASE_SHA256, /^0{64}$/);
		assert.equal(isPendingReleaseSha256(PENDING_RELEASE_SHA256), true);
		assert.equal(isPendingReleaseSha256(`  ${PENDING_RELEASE_SHA256}  `), true);
		assert.equal(isPendingReleaseSha256("a".repeat(64)), false);
		assert.equal(isPendingReleaseSha256("0".repeat(63)), false);
		assert.equal(isPendingReleaseSha256("0".repeat(65)), false);
		assert.equal(isPendingReleaseSha256(""), false);
	});

	it("marks every entry in DEFAULT_STT_PACKAGES_2026 with PENDING_RELEASE_SHA256 and satisfies schema", () => {
		assert.ok(DEFAULT_STT_PACKAGES_2026.length >= 6);
		for (const pkg of DEFAULT_STT_PACKAGES_2026) {
			const parsed = SttPackageManifestEntrySchema.safeParse(pkg);
			assert.equal(parsed.success, true, `Invalid STT package entry: ${pkg.id}`);
			assert.equal(pkg.sha256, PENDING_RELEASE_SHA256, `Synthetic hash left in ${pkg.id}`);
			assert.equal(isPendingReleaseSha256(pkg.sha256), true, `Expected pending marker for ${pkg.id}`);
		}
	});

	it("supports tts_cloud, stt_live_translate, thirdPartyStt, and providerDefaults while keeping .strict() and legacy compat", () => {
		assert.equal(modelRouteSlotKindSchema.safeParse("tts_cloud").success, true);
		assert.equal(modelRouteSlotKindSchema.safeParse("stt_live_translate").success, true);

		const legacyManifest = {
			manifestVersion: 2 as const,
			manifestSeq: 1,
			issuedAtIso: "2026-12-01T00:00:00.000Z",
			slots: {
				chairside_fast: { models: ["m1"], provider: "agentrouter" },
				clinical_reasoning: { models: ["m1"], provider: "agentrouter" },
				clinical_vision: { models: ["m1"], provider: "gemini" },
				flagship_vision_critic: { models: ["m1"], provider: "gemini" },
				rf_chairside_fast: { models: ["yandexgpt-lite"], provider: "yandexgpt" },
				rf_clinical_vision: { models: ["GigaChat-2-Max"], provider: "gigachat" },
			},
		};
		assert.equal(ModelManifestV2Schema.safeParse(legacyManifest).success, true);

		const extendedManifest = {
			...legacyManifest,
			thirdPartyStt: {
				groq_whisper: "whisper-v9-turbo",
				openai_transcribe: "gpt-9-transcribe",
				deepgram_streaming: "nova-9",
				cloudflare_whisper: "@cf/openai/whisper-v9",
			},
			providerDefaults: {
				anthropic: "claude-9-sonnet",
				openrouter: "qwen/qwen9-flash",
			},
			slots: {
				...legacyManifest.slots,
				tts_cloud: { models: ["gemini-9-tts"], provider: "gemini" },
				stt_live_translate: { models: ["gemini-9-translate"], provider: "gemini" },
			},
		};
		assert.equal(ModelManifestV2Schema.safeParse(extendedManifest).success, true);

		// .strict() must reject unknown fields in all new sections
		assert.equal(
			ModelManifestV2Schema.safeParse({
				...extendedManifest,
				thirdPartyStt: { ...extendedManifest.thirdPartyStt, unknown_stt: "x" },
			}).success,
			false,
		);
		assert.equal(
			ModelManifestV2Schema.safeParse({
				...extendedManifest,
				providerDefaults: { ...extendedManifest.providerDefaults, unknown_vendor: "x" },
			}).success,
			false,
		);
		assert.equal(
			ModelManifestV2Schema.safeParse({
				...extendedManifest,
				slots: {
					...extendedManifest.slots,
					tts_cloud: { models: ["gemini-9-tts"], provider: "gemini", extra: true },
				},
			}).success,
			false,
		);
		assert.equal(
			ModelManifestV2Schema.safeParse({
				...extendedManifest,
				slots: {
					...extendedManifest.slots,
					stt_live_translate: { models: ["gemini-9-translate"], provider: "gemini", extra: true },
				},
			}).success,
			false,
		);
	});
});
