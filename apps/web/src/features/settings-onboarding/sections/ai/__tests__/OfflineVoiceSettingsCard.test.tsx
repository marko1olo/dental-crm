/**
 * @file apps/web/src/features/settings-onboarding/sections/ai/__tests__/OfflineVoiceSettingsCard.test.tsx
 * @description 6G UI & behavior tests for server-first Microphone Check card (OfflineVoiceSettingsCard):
 * - Renders clean card with ZERO fake offline model packs, ZERO dead Download/Delete buttons, ZERO dev-jargon (Mandate 8zg, Part 20)
 * - Verifies honest browser microphone probe: silence, audible signal (server dictation message), permission/device errors, missing AudioContext, abort cleanup
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	DEFAULT_OFFLINE_VOICE_PACKS,
	MIC_ANALYSER_UNAVAILABLE_MESSAGE,
	MIC_NO_SIGNAL_MESSAGE,
	MIC_SIGNAL_CONFIRMED_MESSAGE,
	MIC_SIGNAL_CONFIRMED_NO_STT_MESSAGE,
	MIC_UNAVAILABLE_MESSAGE,
	OfflineVoiceSettingsCard,
	probeBrowserMicrophoneSignal,
	type MicProbeAnalyserLike,
	type MicProbeAudioSession,
	type MicProbeMediaStreamLike,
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

describe("Voice Settings — Server-first Microphone Check Card (Mandate 8zg & Part 20)", () => {
	it("1. Renders honest microphone check card with zero fake offline packs, zero Download button, zero dev-jargon, and mobile 44px target", () => {
		const html = renderToStaticMarkup(React.createElement(OfflineVoiceSettingsCard));

		assert.deepEqual(DEFAULT_OFFLINE_VOICE_PACKS, []);
		assert.ok(html.includes("Проверка микрофона для диктовки"));
		assert.ok(html.includes("Диктовка работает через сервер клиники"));
		assert.ok(html.includes("Проверить микрофон"));
		assert.ok(html.includes('data-testid="offline-voice-mic-test-btn"'));
		assert.ok(html.includes("max-[769px]:min-h-[44px]"));
		assert.ok(html.includes("min-h-[36px]"));

		// Must NOT expose fake downloadable offline packs, progress bars, or dead switches
		assert.equal(html.includes("offline-voice-download-btn"), false);
		assert.equal(html.includes("offline-voice-delete-btn"), false);
		assert.equal(html.includes("offline-voice-pack-select"), false);
		assert.equal(html.includes("offline-voice-enabled-switch"), false);
		assert.equal(html.includes("Скачать"), false);
		assert.equal(html.includes("Офлайн-резерв"), false);
		assert.equal(html.includes("..."), false);
		assert.equal(html.includes("disabled="), false);
		assertZeroDevJargon(html, "mic-check-default");
	});

	it("2. Uses Secondary button variant so settings screen never gains an extra Primary CTA", () => {
		const html = renderToStaticMarkup(React.createElement(OfflineVoiceSettingsCard));
		assert.equal(html.includes("dente-btn-primary"), false);
		assert.equal(html.includes("bg-[var(--primary)] text-white"), false);
	});
});

describe("Voice Settings — Honest Microphone Probe (no fake transcript, guaranteed resource cleanup)", () => {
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

	it("2. Audible signal confirms server-backed dictation honestly without mentioning offline STT packs", async () => {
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
		assert.equal(result.message, MIC_SIGNAL_CONFIRMED_MESSAGE);
		assert.equal(MIC_SIGNAL_CONFIRMED_NO_STT_MESSAGE, MIC_SIGNAL_CONFIRMED_MESSAGE);
		assert.ok(result.message?.includes("сервер клиники"));
		assert.equal(result.message?.includes("Офлайн-распознавание"), false);
		assert.equal(result.message?.includes("Зуб 36"), false);
		assert.equal(harness.getStoppedTracks(), 2);
		assert.equal(harness.getCloseCalls(), 1);
	});

	it("3. Handles denied permission, missing device, busy device, unavailable mediaDevices, and missing AudioContext cleanly", async () => {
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

		const busyErr = new Error("Busy");
		busyErr.name = "NotReadableError";
		const busyRes = await probeBrowserMicrophoneSignal({
			mediaDevices: { getUserMedia: async () => Promise.reject(busyErr) },
		});
		assert.equal(busyRes.status, "error");
		assert.ok(busyRes.message?.includes("занят другой программой"));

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
