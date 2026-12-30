/**
 * batch159TimelessAdaptersAndChannelLabels6G.test.ts
 *
 * 6G regression & mutation-killing suite for Batch159:
 * 1. `isCloptimaModel` resolves via live `ModelManifestV2.modelProviders` (falling back
 *    to `SEED_MODEL_MANIFEST_V2.modelProviders` only when `modelProviders` is omitted)
 *    plus version-free `vertex_ai/` prefix, without duplicated model-version literals.
 * 2. `modelForbidsTemperature` & `resolveModelForbidsTemperatureFromManifest` honor
 *    manifest `modelCapabilities[id].forbidsTemperature` (exact match beats suffix match
 *    regardless of key order), plus version-agnostic reasoning family patterns, and
 *    propagate into `buildChatPayload`.
 * 3. `modelManifestV2Schema` validates `modelCapabilities` strictly (rejecting unknown keys
 *    and non-boolean values) while keeping legacy manifests without it valid.
 * 4. `aiVoice` settings registry: `ai.llm.model_name` defaults to `""` (server auto-select)
 *    and accepts `""`; `ai.llm.provider` & `ai.voice.stt_provider` accept future providers
 *    (`deepseek`, `anthropic`, `openrouter`, `custom`, `deepgram_streaming`, `salutespeech`)
 *    and reject traversal/whitespace/injection strings (`../`, `a..b`, quotes, spaces, UPPER).
 * 5. `channelLabels` SSOT (`@dental/shared`), API re-export, and `OperatorHandoverService`
 *    stay 1:1 unified (`maxibot`/`max` -> `"MAX"`, `vk` -> `"ВКонтакте"`, `telegram`, `whatsapp`,
 *    `sms`, `email`, placeholder & legacy sentinel detection).
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	formatBotChannelLabel,
	formatBotChannelPlaceholderName,
	getSettingDefinition,
	isBotChannelPlaceholderName,
	OperatorHandoverService,
	type BotDialogContext,
} from "@dental/shared";
import {
	applyModelManifestV2,
	modelManifestV2Schema,
	resetModelManifestV2Cache,
	resolveModelForbidsTemperatureFromManifest,
	SEED_MODEL_MANIFEST_V2,
} from "../../ai/modelManifestV2.js";
import {
	buildChatPayload,
	isCloptimaModel,
	modelForbidsTemperature,
} from "../../ai/router/modelAdapters.js";
import {
	formatBotChannelLabel as apiFormatBotChannelLabel,
	formatBotChannelPlaceholderName as apiFormatBotChannelPlaceholderName,
} from "../../services/bots/channelLabels.js";

function makeDialogContext(channel: BotDialogContext["channel"]): BotDialogContext {
	const now = Date.now();
	return {
		dialogId: `dlg-b159-${channel}`,
		organizationId: "00000000-0000-4000-8000-00000000b159",
		patientPhone: "+79990001590",
		patientName: "Тестовый Пациент",
		channel,
		currentState: "idle",
		history: [{ role: "patient", text: "Нужна консультация", timestamp: now - 5_000 }],
		handoverActive: false,
		createdAt: now - 5_000,
		updatedAt: now - 5_000,
		sessionExpiresAt: now + 60_000,
	};
}

describe("Batch159 — Timeless Model Adapters, aiVoice Registry & channelLabels SSOT (6G)", () => {
	beforeEach(() => {
		resetModelManifestV2Cache();
	});

	afterEach(() => {
		resetModelManifestV2Cache();
	});

	it("1. isCloptimaModel prefers live manifest.modelProviders, supports vertex_ai/, and falls back to seed only when omitted", () => {
		// Default seed manifest routes known Cloptima entries via SEED_MODEL_MANIFEST_V2.modelProviders
		assert.equal(isCloptimaModel("gemini-4-argon"), true);
		assert.equal(isCloptimaModel("gemini-3.7-flash"), true);
		assert.equal(isCloptimaModel("vertex_ai/future-gemini-99"), true);
		assert.equal(isCloptimaModel("gpt-6.2-sol"), false);
		assert.equal(isCloptimaModel(""), false);
		assert.equal(isCloptimaModel(null), false);

		// Legacy manifest omitting modelProviders falls back to SEED_MODEL_MANIFEST_V2.modelProviders
		const { modelProviders: _omitted, ...legacyManifest } = SEED_MODEL_MANIFEST_V2;
		assert.equal(isCloptimaModel("gemini-4-argon", legacyManifest), true);
		assert.equal(isCloptimaModel("gemini-3.7-flash", legacyManifest), true);
		assert.equal(isCloptimaModel("vertex_ai/any-model", legacyManifest), true);
		assert.equal(isCloptimaModel("qwen/qwen3.8-27b", legacyManifest), false);

		// Live manifest declaring modelProviders overrides seed cleanly without restart
		applyModelManifestV2({
			...SEED_MODEL_MANIFEST_V2,
			manifestSeq: 1591,
			modelProviders: {
				"future-gateway-model-z": "cloptima",
				"gemini-4-argon": "gemini",
			},
		});
		assert.equal(isCloptimaModel("future-gateway-model-z"), true);
		assert.equal(isCloptimaModel("gemini-4-argon"), false);
		// Model omitted from an explicit live modelProviders table is NOT silently forced back to Cloptima
		assert.equal(isCloptimaModel("gemini-3.7-flash"), false);
		// Version-free gateway namespace prefix remains recognized
		assert.equal(isCloptimaModel("vertex_ai/gemini-99-flash"), true);
	});

	it("2. modelForbidsTemperature honors manifest modelCapabilities (exact > suffix) and version-agnostic reasoning patterns", () => {
		// Reasoning families (version-agnostic regex fallback)
		for (const reasoningModel of [
			"o1",
			"o1-mini",
			"o3",
			"o3-mini",
			"o4-mini",
			"o12-pro",
			"openai/o9-preview",
			"gpt-5",
			"gpt-5-mini",
			"gpt-5.3-codex",
			"deepseek-reasoner",
			"deepseek/deepseek-r1",
			"deepseek-r1-0528",
			"acme/dental-r1.5",
			"acme/custom-reasoner-v2",
		]) {
			assert.equal(
				modelForbidsTemperature(reasoningModel),
				true,
				`Expected forbidsTemperature=true for ${reasoningModel}`,
			);
		}

		// Non-reasoning models must keep temperature
		for (const normalModel of [
			"deepseek-flash",
			"deepseek-v4.1-flash",
			"gemini-3.6-flash",
			"gpt-4o",
			"gpt-50",
			"gpt-6.2-sol",
			"o0-test",
			"ollama/llama3.1:8b",
			"acme/year1-chat",
			"acme/ocr-engine",
			"",
			null,
		]) {
			assert.equal(
				modelForbidsTemperature(normalModel),
				false,
				`Expected forbidsTemperature=false for ${String(normalModel)}`,
			);
		}

		// Manifest modelCapabilities overrides both ways; exact match beats suffix match regardless of key order
		applyModelManifestV2({
			...SEED_MODEL_MANIFEST_V2,
			manifestSeq: 1592,
			modelCapabilities: {
				"custom-x": { forbidsTemperature: true },
				"vendor/custom-x": { forbidsTemperature: false },
				"gpt-5-chat": { forbidsTemperature: false },
				"future-think-9000": { forbidsTemperature: true },
				"empty-caps-entry": {},
			},
		});

		assert.equal(resolveModelForbidsTemperatureFromManifest("future-think-9000"), true);
		assert.equal(resolveModelForbidsTemperatureFromManifest("empty-caps-entry"), null);
		assert.equal(resolveModelForbidsTemperatureFromManifest("other/custom-x"), true);
		assert.equal(resolveModelForbidsTemperatureFromManifest("vendor/custom-x"), false);
		assert.equal(resolveModelForbidsTemperatureFromManifest("unknown-model"), null);
		assert.equal(modelForbidsTemperature("future-think-9000"), true);
		assert.equal(modelForbidsTemperature("gpt-5-chat"), false);
		assert.equal(modelForbidsTemperature("other/custom-x"), true);
		assert.equal(modelForbidsTemperature("vendor/custom-x"), false);

		// buildChatPayload propagates active manifest modelCapabilities dynamically
		const thinkPayload = buildChatPayload(
			{
				model: "future-think-9000",
				temperature: 0.4,
				messages: [{ role: "user", content: "Проверка" }],
			},
			"gemini-3.6-flash",
			false,
		);
		assert.equal("temperature" in thinkPayload, false);

		const chatOverridePayload = buildChatPayload(
			{
				model: "gpt-5-chat",
				temperature: 0.3,
				messages: [{ role: "user", content: "Проверка" }],
			},
			"gemini-3.6-flash",
			false,
		);
		assert.equal(chatOverridePayload.temperature, 0.3);

		// Strict Zod validation on modelCapabilities
		assert.equal(
			modelManifestV2Schema.safeParse({
				...SEED_MODEL_MANIFEST_V2,
				manifestSeq: 1593,
				modelCapabilities: {
					"bad-extra": { forbidsTemperature: true, extra: 1 },
				},
			}).success,
			false,
		);
		assert.equal(
			modelManifestV2Schema.safeParse({
				...SEED_MODEL_MANIFEST_V2,
				manifestSeq: 1593,
				modelCapabilities: {
					"bad-type": { forbidsTemperature: "yes" },
				},
			}).success,
			false,
		);
		assert.equal(
			modelManifestV2Schema.safeParse({
				...SEED_MODEL_MANIFEST_V2,
				manifestSeq: 1593,
			}).success,
			true,
		);
	});

	it("3. aiVoice registry defaults ai.llm.model_name to '' and validates future provider IDs safely", () => {
		const modelNameDef = getSettingDefinition("ai.llm.model_name");
		assert.ok(modelNameDef);
		assert.equal(modelNameDef.defaultValue, "");
		assert.equal(modelNameDef.schema.safeParse("").success, true);
		assert.equal(modelNameDef.schema.safeParse("  ").success, true);
		assert.equal(modelNameDef.schema.safeParse("acme/future-model-9").success, true);
		assert.equal(modelNameDef.schema.safeParse("m".repeat(161)).success, false);

		// Empty model string in buildChatPayload falls back to server defaultModel (never sends model: "")
		const emptyModelPayload = buildChatPayload(
			{
				model: "",
				messages: [{ role: "user", content: "Автовыбор" }],
			},
			"server-manifest-default",
			false,
		);
		assert.equal(emptyModelPayload.model, "server-manifest-default");

		for (const key of ["ai.llm.provider", "ai.voice.stt_provider"] as const) {
			const def = getSettingDefinition(key);
			assert.ok(def, `Missing setting definition: ${key}`);
			for (const valid of [
				"gemini",
				"deepseek",
				"anthropic",
				"openrouter",
				"yandexgpt",
				"gigachat",
				"ollama",
				"custom",
				"dl.new",
				"gemini_live",
				"yandex_speechkit",
				"whisper_local",
				"browser_fallback",
				"deepgram_streaming",
				"salutespeech-v2",
			]) {
				assert.equal(
					def.schema.safeParse(valid).success,
					true,
					`Expected ${key} to accept "${valid}"`,
				);
			}
			for (const invalid of [
				"",
				"   ",
				"../evil",
				"foo..bar",
				".leadingdot",
				"has space",
				"openai' OR 1=1",
				"UPPER",
				"https://evil.test",
				"a".repeat(65),
			]) {
				assert.equal(
					def.schema.safeParse(invalid).success,
					false,
					`Expected ${key} to reject "${invalid}"`,
				);
			}
		}
	});

	it("4. channelLabels SSOT, API re-export, and OperatorHandoverService produce identical labels", () => {
		assert.equal(apiFormatBotChannelLabel, formatBotChannelLabel);
		assert.equal(apiFormatBotChannelPlaceholderName, formatBotChannelPlaceholderName);

		const pairs: readonly (readonly [string, string])[] = [
			["whatsapp", "WhatsApp"],
			[" WHATSAPP ", "WhatsApp"],
			["telegram", "Telegram"],
			["vk", "ВКонтакте"],
			["max", "MAX"],
			["maxibot", "MAX"],
			["sms", "SMS"],
			["email", "Email"],
			["custom_bus", "custom_bus"],
			["", ""],
		];
		for (const [input, expected] of pairs) {
			assert.equal(formatBotChannelLabel(input), expected);
			assert.equal(formatBotChannelPlaceholderName(input), `${expected} Пациент`);
		}

		assert.equal(isBotChannelPlaceholderName("ВКонтакте Пациент", "vk"), true);
		assert.equal(isBotChannelPlaceholderName("VK Пациент", "vk"), true);
		assert.equal(isBotChannelPlaceholderName("MAX Пациент", "maxibot"), true);
		assert.equal(isBotChannelPlaceholderName("MAXIBOT Пациент", "maxibot"), true);
		assert.equal(isBotChannelPlaceholderName("Иван Тестов", "vk"), false);
		assert.equal(isBotChannelPlaceholderName("", "telegram"), true);
		assert.equal(isBotChannelPlaceholderName(null, "whatsapp"), true);

		const maxRes = OperatorHandoverService.createHandoverRequest(
			makeDialogContext("maxibot"),
			"explicit_request",
			"Позовите администратора",
		);
		assert.equal(maxRes.notificationPayload.title, "Высокий приоритет — обращение в MAX");

		const vkRes = OperatorHandoverService.createHandoverRequest(
			makeDialogContext("vk"),
			"unrecognized_intent",
			"Помогите",
		);
		assert.equal(vkRes.notificationPayload.title, "Обычное обращение — обращение в ВКонтакте");
	});
});
