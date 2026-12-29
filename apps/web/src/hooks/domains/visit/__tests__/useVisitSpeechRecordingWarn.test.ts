import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { UnifiedAudioClient } from "../../../../services/voice/UnifiedAudioClient";
import { useAppStore } from "../../../../store/appStore";
import { useVisitStore } from "../../../../store/visitStore";
import { useVisitSpeechRecording } from "../useVisitSpeechRecording";

function captureHook<T>(hookFn: () => T): T {
	let result!: T;
	const Probe: React.FC = () => {
		result = hookFn();
		return null;
	};
	renderToStaticMarkup(React.createElement(Probe));
	return result;
}

describe("useVisitSpeechRecording start failure logging", () => {
	const originalStart = UnifiedAudioClient.prototype.start;

	beforeEach(() => {
		clientLogger.clearLogs();
		useVisitStore.setState({ isVisitDictating: false });
		useAppStore.setState({ isImportDictating: false });
	});

	afterEach(() => {
		UnifiedAudioClient.prototype.start = originalStart;
		useVisitStore.setState({ isVisitDictating: false });
		useAppStore.setState({ isImportDictating: false });
		clientLogger.clearLogs();
	});

	it("logs visit and import dictation microphone start rejections via clientLogger.warn", async () => {
		const errors: Array<string | null> = [];
		UnifiedAudioClient.prototype.start = async () => {
			throw new Error("Mic permission denied");
		};

		const hook = captureHook(() =>
			useVisitSpeechRecording({
				dashboard: null,
				activeOrganizationId: "org-test-1",
				isOnline: true,
				selectedSpecialty: "therapy",
				speechGatewayStatus: null,
				setError: (msg) => { errors.push(msg); },
				setSpeechStatusNote: () => {},
				appendVisitDictationText: () => {},
				submitSpeechChunk: async () => {
					throw new Error("not used");
				},
				applySpeechTranscription: () => {},
				refreshPendingSpeechChunkState: async () => {},
			}),
		);

		try {
			hook.startVisitDictation();
			await new Promise((resolve) => setTimeout(resolve, 15));
			assert.ok(
				clientLogger.getLogs().some(
					(l) => l.level === "WARN" && l.message.includes("Failed to start visit dictation"),
				),
				"Expected visit dictation start rejection to log via clientLogger.warn",
			);
			assert.equal(useVisitStore.getState().isVisitDictating, false);
			assert.ok(errors.some((e) => typeof e === "string" && e.includes("Не удалось запустить микрофон.")));

			clientLogger.clearLogs();
			hook.startImportDictation();
			await new Promise((resolve) => setTimeout(resolve, 15));
			assert.ok(
				clientLogger.getLogs().some(
					(l) => l.level === "WARN" && l.message.includes("Failed to start import dictation"),
				),
				"Expected import dictation start rejection to log via clientLogger.warn",
			);
			assert.equal(useAppStore.getState().isImportDictating, false);
			assert.ok(errors.some((e) => typeof e === "string" && e.includes("импорта")));
		} finally {
			hook.stopVisitDictation();
		}
	});
});
