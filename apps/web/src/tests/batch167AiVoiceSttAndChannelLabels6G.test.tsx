/**
 * batch167AiVoiceSttAndChannelLabels6G.test.tsx
 *
 * 6G regression & mutation-killing suite for Batch167 (Parts B-UI & C):
 * 1. `extractManifestSttProviderOptions` + `parseLiveModelManifestResponse` extract
 *    `thirdPartyStt` keys (including unseen future providers) and non-default
 *    `slots.stt_cloud_live.provider`, while filtering invalid IDs, `"gemini"`, `"custom"`,
 *    VAD detectors, and Electron-only ONNX packages.
 * 2. `AiAndVoiceSection` preserves configured custom/future `ai.voice.stt_provider` IDs,
 *    merges live manifest STT options, and renders the calm `rf_only`/`disabled` downgrade
 *    hint without `"152-ФЗ"` or banned 8zg jargon.
 * 3. Consolidates the last 3 `"Телеграм"` duplicates into `@dental/shared`
 *    `formatBotChannelLabel` SSOT (`campaignPanel/types.ts`, `deliveryConsole/constants.ts`,
 *    `workspaceUiLabels.ts`).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { formatBotChannelLabel } from "@dental/shared";
import { channelLabels as campaignChannelLabels } from "../components/communications/campaignPanel/types.js";
import { channelLabels as deliveryChannelLabels } from "../components/communications/deliveryConsole/constants.js";
import { AppLogicProvider } from "../contexts/AppLogicContext.js";
import {
	AiAndVoiceSection,
	BASE_STT_PROVIDER_OPTIONS,
	buildSttProviderOptions,
	isRfOrLocalSttChoice,
	parseSttPriority,
} from "../features/settings-onboarding/sections/ai/AiAndVoiceSection.js";
import {
	extractManifestSttProviderOptions,
	parseLiveModelManifestResponse,
} from "../services/ai/modelManifestClient.js";
import { communicationChannelLabels } from "../workspaceUiLabels.js";

const BANNED_UI_TERMS = [
	"152-ФЗ",
	"UUID",
	"LLM",
	"RAG",
	"ReAct",
	"BiDi",
	"WebSocket",
	"indexeddb",
	"1 клик",
	"<300мс",
	"<50мс",
	"Google Cloud",
	"Google Gemini",
];

function renderAiSection(props: {
	readonly privacyMode: "disabled" | "rf_only" | "anonymized_cloud";
	readonly sttProvider: string;
	readonly initialSttProviders?: readonly { readonly id: string; readonly label: string }[];
}): string {
	const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	return renderToStaticMarkup(
		React.createElement(
			QueryClientProvider,
			{ client: qc },
			React.createElement(
				AppLogicProvider,
				{
					value: {
						auth: {
							denteClinicalReadHeaders: () => ({ Accept: "application/json" }),
							denteClinicalMutationHeaders: () => ({ "Content-Type": "application/json" }),
						},
					} as Parameters<typeof AppLogicProvider>[0]["value"],
				},
				React.createElement(AiAndVoiceSection, {
					resolvedSubTab: "assistant",
					skipManifestFetch: true,
					initialSttProviders: props.initialSttProviders,
					getEffectiveSettingValue: (key) => {
						if (key === "ai.privacy.compliance_mode") return props.privacyMode;
						if (key === "ai.voice.stt_provider") return props.sttProvider;
						return undefined;
					},
					onChangeRegistryValue: () => {},
					renderRegistryList: () => null,
				}),
			),
		),
	);
}

describe("Batch167 — Dynamic STT Provider Options & channelLabels SSOT (6G)", () => {
	it("1. extractManifestSttProviderOptions pulls future thirdPartyStt keys & slot providers while skipping VAD/ONNX/invalid IDs", () => {
		assert.deepEqual(extractManifestSttProviderOptions(null), []);
		assert.deepEqual(extractManifestSttProviderOptions(undefined), []);

		const manifest = {
			manifestVersion: 2,
			manifestSeq: 42,
			thirdPartyStt: {
				groq_whisper: "whisper-v9-turbo",
				deepgram_streaming: "nova-4",
				acme_speech_v3: "acme-asr-3",
				"../evil": "bad",
				"bad..id": "bad",
			},
			sttPackages: [
				{ id: "silero-vad-v5", engine: "silero_vad_v5", displayNameRu: "Фильтр шума" },
				{ id: "gigaam-v3-e2e-ctc-int8", engine: "gigaam_v3_ctc_int8", displayNameRu: "Русский" },
			],
			slots: {
				stt_cloud_live: { provider: "future_live_gw", models: ["future-live-1"] },
				clinical_vision: { provider: "gemini", models: ["gemini-x"] },
			},
		};

		const extracted = extractManifestSttProviderOptions(manifest);
		assert.deepEqual(
			extracted.map((item) => item.id),
			["groq_whisper", "deepgram_streaming", "acme_speech_v3", "future_live_gw"],
		);
		assert.equal(extracted.find((i) => i.id === "acme_speech_v3")?.label, "Серверный профиль (acme_speech_v3)");
		assert.equal(extracted.some((i) => i.id === "silero-vad-v5"), false);
		assert.equal(extracted.some((i) => i.id === "gigaam-v3-e2e-ctc-int8"), false);
		assert.equal(extracted.some((i) => i.id === "../evil"), false);

		// Default "gemini" cloud slot provider is skipped (already represented by base gemini_live)
		const defaultSlotOnly = extractManifestSttProviderOptions({
			slots: { stt_cloud_live: { provider: "gemini", models: ["m1"] } },
		});
		assert.deepEqual(defaultSlotOnly, []);

		const parsed = parseLiveModelManifestResponse({
			ok: true,
			manifest,
		});
		assert.equal(parsed.ok, true);
		assert.equal(parsed.sttProviders.length, 4);

		// Malformed thirdPartyStt logs a warning instead of failing silently
		const origWarn = console.warn;
		const warnings: unknown[][] = [];
		console.warn = (...args: unknown[]) => {
			warnings.push(args);
		};
		try {
			const malformedExtracted = extractManifestSttProviderOptions({
				thirdPartyStt: "not-an-object",
			});
			assert.deepEqual(malformedExtracted, []);
			assert.ok(
				warnings.some((entry) =>
					entry.map(String).join(" ").includes("Invalid manifest shape while extracting STT providers"),
				),
				"Malformed thirdPartyStt must emit a warning log",
			);
		} finally {
			console.warn = origWarn;
		}
	});

	it("2. parseSttPriority, buildSttProviderOptions, and isRfOrLocalSttChoice handle future & custom STT IDs safely", () => {
		assert.equal(parseSttPriority("  SaluteSpeech-V2  "), "salutespeech-v2");
		assert.equal(parseSttPriority("deepgram_streaming"), "deepgram_streaming");
		assert.equal(parseSttPriority("../evil"), "gemini_live");
		assert.equal(parseSttPriority(""), "gemini_live");
		assert.equal(parseSttPriority(null), "gemini_live");

		const options = buildSttProviderOptions(
			[
				{ id: "gemini_live", label: "duplicate-must-be-skipped" },
				{ id: "deepgram_streaming", label: "Потоковое распознавание речи (Deepgram)" },
			],
			"salutespeech-v2",
		);
		assert.equal(options.length, BASE_STT_PROVIDER_OPTIONS.length + 2);
		assert.equal(options.filter((o) => o.value === "gemini_live").length, 1);
		assert.equal(
			options.find((o) => o.value === "deepgram_streaming")?.label,
			"Потоковое распознавание речи (Deepgram)",
		);
		assert.equal(
			options.find((o) => o.value === "salutespeech-v2")?.label,
			"Сохранённый сервис (salutespeech-v2)",
		);

		assert.equal(isRfOrLocalSttChoice("yandex_speechkit"), true);
		assert.equal(isRfOrLocalSttChoice("salutespeech-v2"), true);
		assert.equal(isRfOrLocalSttChoice("whisper_local"), true);
		assert.equal(isRfOrLocalSttChoice("browser_fallback"), true);
		assert.equal(isRfOrLocalSttChoice("gemini_live"), false);
		assert.equal(isRfOrLocalSttChoice("deepgram_streaming"), false);
		assert.equal(isRfOrLocalSttChoice("salute_gemini"), false);
		assert.equal(isRfOrLocalSttChoice("future_unknown_v9"), false);
		assert.equal(isRfOrLocalSttChoice(""), false);
	});

	it("3. AiAndVoiceSection keeps custom STT ID visible and displays safe rf_only/disabled hint without banned jargon", () => {
		// Sovereign custom ID under rf_only: preserved in UI, zero fallback hint noise
		const rfSaluteHtml = renderAiSection({
			privacyMode: "rf_only",
			sttProvider: "salutespeech-v2",
		});
		assert.ok(rfSaluteHtml.includes("Сохранённый сервис (salutespeech-v2)"));
		assert.equal(rfSaluteHtml.includes('data-testid="ai-stt-rf-fallback-hint"'), false);

		// Foreign manifest STT ID under rf_only: shown with calm downgrade hint
		const rfDeepgramHtml = renderAiSection({
			privacyMode: "rf_only",
			sttProvider: "deepgram_streaming",
			initialSttProviders: [
				{ id: "deepgram_streaming", label: "Потоковое распознавание речи (Deepgram)" },
			],
		});
		assert.ok(rfDeepgramHtml.includes("Потоковое распознавание речи (Deepgram)"));
		assert.ok(rfDeepgramHtml.includes('data-testid="ai-stt-rf-fallback-hint"'));
		assert.ok(rfDeepgramHtml.includes("свой сервер распознавания"));

		// Unknown custom ID under rf_only: preserved AND fails closed with hint
		const rfUnknownHtml = renderAiSection({
			privacyMode: "rf_only",
			sttProvider: "future_unknown_v9",
		});
		assert.ok(rfUnknownHtml.includes("Сохранённый сервис (future_unknown_v9)"));
		assert.ok(rfUnknownHtml.includes('data-testid="ai-stt-rf-fallback-hint"'));

		// Same foreign provider under anonymized_cloud: no fallback warning noise
		const cloudDeepgramHtml = renderAiSection({
			privacyMode: "anonymized_cloud",
			sttProvider: "deepgram_streaming",
			initialSttProviders: [
				{ id: "deepgram_streaming", label: "Потоковое распознавание речи (Deepgram)" },
			],
		});
		assert.ok(cloudDeepgramHtml.includes("Потоковое распознавание речи (Deepgram)"));
		assert.equal(cloudDeepgramHtml.includes('data-testid="ai-stt-rf-fallback-hint"'), false);

		// Disabled mode with cloud STT displays disabled hint
		const disabledHtml = renderAiSection({
			privacyMode: "disabled",
			sttProvider: "gemini_live",
		});
		assert.ok(disabledHtml.includes('data-testid="ai-stt-rf-fallback-hint"'));
		assert.ok(disabledHtml.includes("Когда ассистент отключён"));

		for (const html of [rfSaluteHtml, rfDeepgramHtml, rfUnknownHtml, cloudDeepgramHtml, disabledHtml]) {
			for (const banned of BANNED_UI_TERMS) {
				assert.equal(html.includes(banned), false, `AiAndVoiceSection leaked banned term: ${banned}`);
			}
		}
	});

	it("4. campaignPanel, deliveryConsole, and workspaceUiLabels all reuse formatBotChannelLabel SSOT (0 'Телеграм' duplicates)", () => {
		const expectedTelegram = formatBotChannelLabel("telegram");
		assert.equal(expectedTelegram, "Telegram");

		assert.equal(campaignChannelLabels.telegram, expectedTelegram);
		assert.equal(campaignChannelLabels.whatsapp, formatBotChannelLabel("whatsapp"));
		assert.equal(campaignChannelLabels.sms, formatBotChannelLabel("sms"));
		assert.equal(campaignChannelLabels.email, "Почта");

		assert.equal(deliveryChannelLabels.telegram, expectedTelegram);
		assert.equal(deliveryChannelLabels.whatsapp, formatBotChannelLabel("whatsapp"));
		assert.equal(deliveryChannelLabels.sms, formatBotChannelLabel("sms"));
		assert.equal(deliveryChannelLabels.vk, formatBotChannelLabel("vk"));
		assert.equal(deliveryChannelLabels.max, formatBotChannelLabel("max"));
		assert.equal(deliveryChannelLabels.email, "Почта");
		assert.equal(deliveryChannelLabels.phone, "Звонок");
		assert.equal(deliveryChannelLabels.in_person, "В кабинете");

		assert.equal(communicationChannelLabels.telegram, expectedTelegram);
		assert.equal(communicationChannelLabels.whatsapp, formatBotChannelLabel("whatsapp"));
		assert.equal(communicationChannelLabels.sms, formatBotChannelLabel("sms"));
		assert.equal(communicationChannelLabels.email, formatBotChannelLabel("email"));
		assert.equal(communicationChannelLabels.vk, formatBotChannelLabel("vk"));
		assert.equal(communicationChannelLabels.max, formatBotChannelLabel("max"));
		assert.equal(communicationChannelLabels.phone, "Звонок");
		assert.equal(communicationChannelLabels.in_person, "В кабинете");

		for (const map of [campaignChannelLabels, deliveryChannelLabels, communicationChannelLabels]) {
			assert.equal(Object.values(map).includes("Телеграм"), false);
		}
	});
});
