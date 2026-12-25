/**
 * @file apps/web/src/features/settings-onboarding/sections/ai/__tests__/OfflineVoiceSettingsCard.test.tsx
 * @description 6G UI test for W05 OfflineVoiceSettingsCard:
 * - Renders actual React component via renderToStaticMarkup
 * - Enforces Mandate 8zg: ZERO engineering jargon (ONNX, INT8, sherpa, GigaAM, Moonshine, Silero, WER, BiDi, WebSocket, RAM, <150мс)
 * - Verifies all 3 clinical pack tiers, download progress + cancel state, ready + delete disk-space button, and mic test button
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	DEFAULT_OFFLINE_VOICE_PACKS,
	MIC_ANALYSER_UNAVAILABLE_MESSAGE,
	MIC_NO_SIGNAL_MESSAGE,
	MIC_SIGNAL_CONFIRMED_NO_STT_MESSAGE,
	MIC_UNAVAILABLE_MESSAGE,
	OfflineVoiceSettingsCard,
	probeBrowserMicrophoneSignal,
	type MicProbeAnalyserLike,
	type MicProbeAudioSession,
	type MicProbeMediaStreamLike,
	type OfflineVoicePackUiItem,
} from "../OfflineVoiceSettingsCard";

function createFakeAudioHarness(sampleByteValue: number) {
	let stoppedTracks = 0;
	let closeCalls = 0;
	const stream: MicProbeMediaStreamLike = {
		getTracks: () => [
			{
				stop: () => {
					stoppedTracks += 1;
				},
			},
			{
				stop: () => {
					stoppedTracks += 1;
				},
			},
		],
	};

	const createAudioSession = (): MicProbeAudioSession => {
		const analyser: MicProbeAnalyserLike = {
			fftSize: 256,
			frequencyBinCount: 64,
			getByteTimeDomainData: (buf: Uint8Array<ArrayBuffer>) => {
				for (let i = 0; i < buf.length; i++) {
					buf[i] = i % 2 === 0 ? sampleByteValue : 128;
				}
			},
		};
		return {
			state: "running",
			resume: () => Promise.resolve(),
			analyser,
			close: () => {
				closeCalls += 1;
				return Promise.resolve();
			},
		};
	};

	return {
		stream,
		createAudioSession,
		getStoppedTracks: () => stoppedTracks,
		getCloseCalls: () => closeCalls,
	};
}

const FORBIDDEN_DEV_JARGON = [
	"onnx",
	"int8",
	"sherpa",
	"gigaam",
	"moonshine",
	"silero",
	"parakeet",
	"whisper",
	"sensevoice",
	"wer",
	"bidi",
	"websocket",
	"ram",
	"<150",
	"llm",
	"api",
	"indexeddb",
];

function assertZeroDevJargon(renderedHtml: string, contextLabel: string): void {
	// Strip HTML tags/attributes so we inspect only user-visible clinical copy
	const visibleText = renderedHtml
		.replace(/<[^>]+>/g, " ")
		.replace(/\s+/g, " ")
		.toLowerCase();
	for (const term of FORBIDDEN_DEV_JARGON) {
		const wordBoundary = new RegExp(`(^|[^a-zа-яё0-9])${term}([^a-zа-яё0-9]|$)`, "i");
		assert.equal(
			wordBoundary.test(visibleText),
			false,
			`[${contextLabel}] Forbidden dev-jargon "${term}" leaked into clinician UI: "${visibleText}"`,
		);
	}
}

describe("W05 — OfflineVoiceSettingsCard UI (Mandate 8zg & Telegram-style UX)", () => {
	it("1. Renders default offline voice fallback card with 0 dev-jargon and clear online-primary explanation", () => {
		const html = renderToStaticMarkup(
			React.createElement(OfflineVoiceSettingsCard, {
				initialPacks: DEFAULT_OFFLINE_VOICE_PACKS,
			}),
		);

		assert.ok(html.includes("Голосовой ввод без интернета"));
		assert.ok(html.includes("подключается автоматически, если пропадёт интернет"));
		assert.ok(html.includes("Русский и СНГ — Точный"));
		assert.ok(html.includes("Скачать (~230 МБ)"));
		assert.ok(html.includes("Проверить микрофон"));
		assert.ok(
			html.includes('data-testid="offline-voice-pack-select"'),
			"DenteSelect trigger button must render data-testid=\"offline-voice-pack-select\" in DOM via testId prop",
		);
		assert.match(
			html,
			/<button[^>]*data-testid="offline-voice-pack-select"[^>]*aria-haspopup="listbox"/,
			"Pack selector data-testid must be attached to the accessible listbox trigger button",
		);
		assertZeroDevJargon(html, "default-state");
	});

	it("2. Renders downloading progress bar with percentage and Cancel button", () => {
		const downloadingPacks: OfflineVoicePackUiItem[] = DEFAULT_OFFLINE_VOICE_PACKS.map((p) =>
			p.id === "gigaam-v3-e2e-ctc-int8"
				? { ...p, status: "downloading", progressPct: 47 }
				: p,
		);
		const html = renderToStaticMarkup(
			React.createElement(OfflineVoiceSettingsCard, {
				initialPacks: downloadingPacks,
				selectedPackId: "gigaam-v3-e2e-ctc-int8",
			}),
		);

		assert.ok(html.includes('role="progressbar"'));
		assert.ok(html.includes('aria-valuenow="47"'));
		assert.ok(html.includes("47%"));
		assert.ok(html.includes("Отмена"));
		assertZeroDevJargon(html, "downloading-state");
	});

	it("3. Renders ready state with Delete from disk button showing freed MB", () => {
		const readyPacks: OfflineVoicePackUiItem[] = DEFAULT_OFFLINE_VOICE_PACKS.map((p) =>
			p.id === "moonshine-v2-intl-int8"
				? { ...p, status: "ready", progressPct: 100 }
				: p,
		);
		const html = renderToStaticMarkup(
			React.createElement(OfflineVoiceSettingsCard, {
				initialPacks: readyPacks,
				selectedPackId: "moonshine-v2-intl-int8",
			}),
		);

		assert.ok(html.includes("Готов к работе"));
		assert.ok(html.includes("Удалить с диска (освободит ~210 МБ)"));
		assertZeroDevJargon(html, "ready-state");
	});

	it("4. Renders error banner without hardcoded hex fallback and zero ASCII ellipsis", () => {
		const errorPacks: OfflineVoicePackUiItem[] = DEFAULT_OFFLINE_VOICE_PACKS.map((p) =>
			p.id === "gigaam-v3-e2e-ctc-int8"
				? { ...p, status: "error", progressPct: 0, errorMessage: "Не удалось загрузить пакет." }
				: p,
		);
		const html = renderToStaticMarkup(
			React.createElement(OfflineVoiceSettingsCard, {
				initialPacks: errorPacks,
				selectedPackId: "gigaam-v3-e2e-ctc-int8",
			}),
		);

		assert.ok(html.includes("Требуется повтор"));
		assert.ok(html.includes("var(--warn-fg)"));
		assert.equal(html.includes("#d97706"), false);
		assert.equal(html.includes("..."), false);
		assert.equal(html.includes("Зуб 36"), false);
		assertZeroDevJargon(html, "error-state");
	});
});

describe("W05 — Honest Microphone Probe (no fake transcript, guaranteed resource cleanup)", () => {
	it("1. Pure silence reports no_signal with 0%, zero fake phrase, stops all tracks and closes AudioContext", async () => {
		const harness = createFakeAudioHarness(128);
		const observedLevels: number[] = [];

		const result = await probeBrowserMicrophoneSignal({
			durationMs: 25,
			sampleIntervalMs: 10,
			onLevelPct: (lvl) => observedLevels.push(lvl),
			mediaDevices: {
				getUserMedia: async () => harness.stream,
			},
			createAudioSession: harness.createAudioSession,
		});

		assert.equal(result.status, "no_signal");
		assert.equal(result.peakLevelPct, 0);
		assert.equal(result.message, MIC_NO_SIGNAL_MESSAGE);
		assert.equal(result.message?.includes("Зуб 36"), false);
		assert.ok(observedLevels.length > 0);
		assert.equal(harness.getStoppedTracks(), 2);
		assert.equal(harness.getCloseCalls(), 1);
	});

	it("2. Audible signal confirms microphone works honestly without fabricating transcript and cleans up resources", async () => {
		const harness = createFakeAudioHarness(156);

		const result = await probeBrowserMicrophoneSignal({
			durationMs: 25,
			sampleIntervalMs: 10,
			mediaDevices: {
				getUserMedia: async () => harness.stream,
			},
			createAudioSession: harness.createAudioSession,
		});

		assert.equal(result.status, "signal_detected");
		assert.ok(result.peakLevelPct >= 6);
		assert.equal(result.message, MIC_SIGNAL_CONFIRMED_NO_STT_MESSAGE);
		assert.equal(result.message?.includes("Зуб 36"), false);
		assert.equal(harness.getStoppedTracks(), 2);
		assert.equal(harness.getCloseCalls(), 1);
	});

	it("3. Handles denied permission, missing device, unavailable mediaDevices, and missing AudioContext cleanly", async () => {
		const deniedErr = new Error("Permission denied");
		deniedErr.name = "NotAllowedError";
		const deniedRes = await probeBrowserMicrophoneSignal({
			mediaDevices: { getUserMedia: async () => Promise.reject(deniedErr) },
		});
		assert.equal(deniedRes.status, "error");
		assert.equal(deniedRes.peakLevelPct, 0);
		assert.ok(deniedRes.message?.includes("Нет доступа к микрофону"));

		const notFoundErr = new Error("No mic");
		notFoundErr.name = "NotFoundError";
		const notFoundRes = await probeBrowserMicrophoneSignal({
			mediaDevices: { getUserMedia: async () => Promise.reject(notFoundErr) },
		});
		assert.equal(notFoundRes.status, "error");
		assert.ok(notFoundRes.message?.includes("Микрофон не найден"));

		const unavailRes = await probeBrowserMicrophoneSignal({
			mediaDevices: {} as Pick<MediaDevices, "getUserMedia">,
		});
		assert.equal(unavailRes.status, "unavailable");
		assert.equal(unavailRes.message, MIC_UNAVAILABLE_MESSAGE);

		const noCtxHarness = createFakeAudioHarness(150);
		const noCtxRes = await probeBrowserMicrophoneSignal({
			durationMs: 15,
			mediaDevices: { getUserMedia: async () => noCtxHarness.stream },
			createAudioSession: () => null,
		});
		assert.equal(noCtxRes.status, "analyser_unavailable");
		assert.equal(noCtxRes.message, MIC_ANALYSER_UNAVAILABLE_MESSAGE);
		assert.equal(noCtxHarness.getStoppedTracks(), 2);
	});

	it("4. Aborting mid-probe stops all tracks and closes AudioContext immediately", async () => {
		const harness = createFakeAudioHarness(148);
		const controller = new AbortController();

		const promise = probeBrowserMicrophoneSignal({
			durationMs: 5_000,
			sampleIntervalMs: 15,
			signal: controller.signal,
			mediaDevices: { getUserMedia: async () => harness.stream },
			createAudioSession: harness.createAudioSession,
		});

		await new Promise<void>((resolve) => setTimeout(resolve, 20));
		controller.abort();
		const result = await promise;

		assert.equal(result.status, "aborted");
		assert.equal(harness.getStoppedTracks(), 2);
		assert.equal(harness.getCloseCalls(), 1);
	});
});
