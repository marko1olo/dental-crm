import assert from "node:assert/strict";
import { describe, test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	CALL_AUDIO_PLAYBACK_SPEEDS,
	CallAudioEmptyState,
	CallAudioPlaybackControls,
	CallAudioPlayer,
	CallAudioTranscriptView,
	CallAudioWaveformBar,
	useCallAudioPlayerState,
} from "../CallAudioPlayer";
import { clientLogger } from "../../../services/logging/clientLogger";

describe("CallAudioPlayer Red Team Invariant Verification", () => {
	test("CallAudioPlayer architecture: exports canonical component and decomposed submodules", () => {
		assert.equal(typeof CallAudioPlayer, "function");
		assert.equal(typeof CallAudioPlaybackControls, "function");
		assert.equal(typeof CallAudioWaveformBar, "function");
		assert.equal(typeof CallAudioTranscriptView, "function");
		assert.equal(typeof CallAudioEmptyState, "function");
		assert.equal(typeof useCallAudioPlayerState, "function");
		assert.ok(CALL_AUDIO_PLAYBACK_SPEEDS.includes(1));
	});

	test("Mandate 8ap: Zero competitor brand names in rendered CallAudioPlayer views", () => {
		const forbiddenBrands = ["StomX", "DentalPRO", "IDENT", "iStom", "stomx", "dentalpro", "istom"];
		const htmlEmpty = renderToStaticMarkup(React.createElement(CallAudioPlayer, { durationSeconds: 0 }));
		const htmlActive = renderToStaticMarkup(
			React.createElement(CallAudioPlayer, {
				recordingUrl: "https://clinic.local/audio/call-1.mp3",
				durationSeconds: 30,
				transcript: [{ speaker: "operator", startTimeSeconds: 0, endTimeSeconds: 5, text: "Здравствуйте" }],
			}),
		);
		for (const brand of forbiddenBrands) {
			assert.equal(htmlEmpty.includes(brand), false);
			assert.equal(htmlActive.includes(brand), false);
		}
	});

	test("Mandate 8x & 8ap: Zero bureaucratic legalese and statute numbers in UI labels", () => {
		const forbiddenStatutes = ["54-ФЗ", "54ФЗ", "152-ФЗ", "152ФЗ", "804н", "043/у", "043у"];
		const htmlEmpty = renderToStaticMarkup(React.createElement(CallAudioPlayer, { durationSeconds: 0 }));
		const htmlActive = renderToStaticMarkup(
			React.createElement(CallAudioPlayer, {
				recordingUrl: "https://clinic.local/audio/call-1.mp3",
				durationSeconds: 30,
			}),
		);
		for (const statute of forbiddenStatutes) {
			assert.equal(htmlEmpty.includes(statute), false);
			assert.equal(htmlActive.includes(statute), false);
		}
	});

	test("Apple HIG & Ergonomics: Single Primary CTA, Touch Targets >= 44x44px and Speed chips", () => {
		const html = renderToStaticMarkup(
			React.createElement(CallAudioPlaybackControls, {
				isPlaying: false,
				onTogglePlay: () => {},
				currentTime: 5,
				audioDuration: 30,
				onSkip: () => {},
				playbackSpeed: 1,
				onSetPlaybackSpeed: () => {},
				isMuted: false,
				onToggleMute: () => {},
				recordingUrl: "https://clinic.local/audio/call-1.mp3",
			}),
		);

		assert.ok(html.includes("bg-[var(--primary)]") || html.includes("bg-[var(--teal,#0d9488)]"));
		assert.ok(html.includes('data-testid="call-audio-player-toggle"'));
		assert.ok(html.includes("min-h-[44px]") && html.includes("min-w-[44px]"));
		assert.ok(html.includes("touch-manipulation"));
		assert.ok(html.includes("1x") || html.includes("1.5x"));
	});

	test("Transcript View: Symmetrical speaker labels and empty fallback", () => {
		const htmlEmpty = renderToStaticMarkup(React.createElement(CallAudioPlayer, { durationSeconds: 0 }));
		assert.ok(htmlEmpty.includes('data-testid="call-audio-player-empty"'));
		assert.ok(htmlEmpty.includes("Запись звонка не подключена или недоступна"));

		const htmlTranscript = renderToStaticMarkup(
			React.createElement(CallAudioTranscriptView, {
				transcriptUtterances: [
					{ speaker: "operator", startTimeSeconds: 0, endTimeSeconds: 4, text: "Добрый день" },
					{ speaker: "patient", startTimeSeconds: 5, endTimeSeconds: 9, text: "Запишите меня" },
				],
				currentTime: 0,
				onSeekToUtterance: () => {},
				showTranscript: true,
				onToggleShowTranscript: () => {},
				copiedTranscript: false,
				onCopyTranscript: () => {},
			}),
		);
		assert.ok(htmlTranscript.includes('data-testid="audio-transcript-toggle"'));
		assert.ok(htmlTranscript.includes("Оператор") && htmlTranscript.includes("Пациент"));
	});

	test("useCallAudioPlayerState logs non-abort playback failures via clientLogger.warn on utterance seek", async () => {
		clientLogger.clearLogs();
		let hook!: ReturnType<typeof useCallAudioPlayerState>;
		const Probe: React.FC = () => {
			hook = useCallAudioPlayerState("https://clinic.local/audio/call-err.mp3", 30);
			return null;
		};
		renderToStaticMarkup(React.createElement(Probe));

		hook.audioRef.current = {
			currentTime: 0,
			pause: () => {},
			play: () => Promise.reject(new Error("Autoplay blocked")),
		} as HTMLAudioElement;
		hook.handleSeekToUtterance(5);
		await new Promise((resolve) => setTimeout(resolve, 10));
		assert.ok(
			clientLogger.getLogs().some(
				(l) => l.level === "WARN" && l.message.includes("Utterance audio playback failed"),
			),
			"Expected non-AbortError playback failure to be logged via clientLogger.warn",
		);

		clientLogger.clearLogs();
		const abortErr = new Error("Aborted");
		abortErr.name = "AbortError";
		hook.audioRef.current = {
			currentTime: 0,
			pause: () => {},
			play: () => Promise.reject(abortErr),
		} as HTMLAudioElement;
		hook.handleSeekToUtterance(8);
		await new Promise((resolve) => setTimeout(resolve, 10));
		assert.equal(
			clientLogger.getLogs().some((l) => l.level === "WARN"),
			false,
			"AbortError from rapid seeking must not emit spurious warning",
		);
	});
});
