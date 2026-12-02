import assert from "node:assert/strict";
import { describe, test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { generateWaveformBars, useTelephonyStore } from "../../../store/telephonyStore.js";
import { CallAudioPlayer } from "../CallAudioPlayer.js";
import { CallAudioEmptyState } from "../audioPlayer/CallAudioEmptyState.js";
import { CallAudioPlaybackControls } from "../audioPlayer/CallAudioPlaybackControls.js";
import { CallAudioTranscriptView } from "../audioPlayer/CallAudioTranscriptView.js";
import { CallAudioWaveformBar } from "../audioPlayer/CallAudioWaveformBar.js";
import { CALL_AUDIO_PLAYBACK_SPEEDS } from "../audioPlayer/types.js";

describe("Telephony: STT Transcript & Audio Player Density", () => {
	test("preserves authentic server utterances when provided", () => {
		const authenticUtterances = [
			{
				speaker: "operator" as const,
				startTimeSeconds: 1,
				endTimeSeconds: 5,
				text: "Клиника DENTE, слушаю вас.",
				confidence: 0.98,
				sentiment: "positive" as const,
			},
			{
				speaker: "patient" as const,
				startTimeSeconds: 6,
				endTimeSeconds: 12,
				text: "Здравствуйте, хочу подтвердить запись на завтра.",
				confidence: 0.96,
				sentiment: "neutral" as const,
			},
		];

		useTelephonyStore.getState().triggerIncomingCall({
			callId: "call-with-real-stt",
			phone: "+79991112233",
			patientId: null,
			patientName: "Реальный Пациент",
			timestamp: new Date().toISOString(),
			transcript: authenticUtterances,
		});

		const active = useTelephonyStore.getState().activeCall;
		assert.ok(active);
		assert.equal(active.transcript?.length, 2);
		assert.equal(active.transcript?.[0]?.speaker, "operator");
		assert.equal(active.transcript?.[1]?.speaker, "patient");

		useTelephonyStore.getState().dismissCall();
	});

	test("CallAudioPlayer renders honest empty state, playback controls, waveform slider, and speaker transcript via SSR", () => {
		const emptyHtml = renderToStaticMarkup(
			React.createElement(CallAudioEmptyState, {
				transcriptUtterances: [],
				currentTime: 0,
				onSeekToUtterance: () => {},
				showTranscript: false,
				onToggleShowTranscript: () => {},
				copiedTranscript: false,
				onCopyTranscript: () => {},
			}),
		);
		assert.ok(emptyHtml.includes('data-testid="call-audio-player-empty"'));
		assert.ok(emptyHtml.includes("Запись звонка не подключена или недоступна"));

		const bars = generateWaveformBars("call-seed-42", 44);
		assert.equal(bars.length, 44);
		assert.deepEqual(CALL_AUDIO_PLAYBACK_SPEEDS, [1, 1.25, 1.5, 2]);

		const controlsHtml = renderToStaticMarkup(
			React.createElement(CallAudioPlaybackControls, {
				isPlaying: false,
				onTogglePlay: () => {},
				currentTime: 12,
				audioDuration: 60,
				onSkip: () => {},
				playbackSpeed: 1,
				onSetPlaybackSpeed: () => {},
				isMuted: false,
				onToggleMute: () => {},
				recordingUrl: "https://clinic.local/recording.mp3",
			}),
		);
		assert.ok(controlsHtml.includes("min-h-[44px]"));
		assert.ok(controlsHtml.includes("1x") && controlsHtml.includes("1.5x") && controlsHtml.includes("2x"));

		const waveformHtml = renderToStaticMarkup(
			React.createElement(CallAudioWaveformBar, {
				waveformBars: bars,
				progressPct: 25,
				currentTime: 15,
				audioDuration: 60,
				onSeek: () => {},
				onSkip: () => {},
			}),
		);
		assert.ok(waveformHtml.includes('role="slider"'));

		const transcriptHtml = renderToStaticMarkup(
			React.createElement(CallAudioTranscriptView, {
				transcriptUtterances: [
					{ speaker: "operator", startTimeSeconds: 0, endTimeSeconds: 4, text: "Добрый день" },
					{ speaker: "patient", startTimeSeconds: 5, endTimeSeconds: 9, text: "Запишите на завтра" },
				],
				currentTime: 2,
				onSeekToUtterance: () => {},
				showTranscript: true,
				onToggleShowTranscript: () => {},
				copiedTranscript: false,
				onCopyTranscript: () => {},
			}),
		);
		assert.ok(transcriptHtml.includes('data-testid="audio-transcript-toggle"'));
		assert.ok(transcriptHtml.includes("Оператор"));
		assert.ok(transcriptHtml.includes("Пациент"));

		const playerHtml = renderToStaticMarkup(
			React.createElement(CallAudioPlayer, {
				recordingUrl: null,
				durationSeconds: 0,
			}),
		);
		assert.ok(playerHtml.includes('data-testid="call-audio-player-empty"'));
	});
});
