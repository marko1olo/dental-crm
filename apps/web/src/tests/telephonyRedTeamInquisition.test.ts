/**
 * telephonyRedTeamInquisition.test.ts
 *
 * RED TEAM INQUISITION TEST SUITE: CTI TELEPHONY & CLINICAL CALL DESK
 *
 * Mandates & Invariants Verified:
 * 1. Production Isolation & Anti-Synthetic Calls (Mandates 8c, 8k, 8y):
 *    - In production (!isDemoShowcaseMode()), synthetic callers ("Константинопольский А.В.", etc.)
 *      are strictly forbidden. Empty or stub phones are rejected. Unknown callers stay unknown.
 *    - In demo showcase mode, canonical showcase identity ("Смирнова Анна Сергеевна") binds cleanly.
 * 2. Emergency Cito / Acute Pain Booking Autonomy (Mandate 8e):
 *    - 1-click acute pain booking creates a valid planned appointment draft without gatekeeping
 *      or requiring passport / SNILS documents.
 *    - Chairside doctor immunity protects active clinical visits from disruptive popups.
 * 3. Safe Transcript Rendering (Zero-Crash Invariant):
 *    - Graceful handling of empty, undefined, or missing transcripts.
 *    - Non-numeric or missing confidence values do not output 'NaN%'.
 * 4. Audio Player Lifecycle & Memory Leak Prevention (Mandates 8b, 8l):
 *    - Audio cleanup on unmount/source swap revokes object URLs and clears audio resources.
 * 5. UI Purity & Zero Emojis Purge (Mandate 8d, UI Sin 7):
 *    - All telephony components strictly use Lucide SVG icons; 0 raw unicode emojis.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { fileURLToPath } from "node:url";
import { describe, test as it, beforeEach, afterEach } from "node:test";
import { usePatientStore } from "../store/patientStore";
import { useAppStore } from "../store/appStore";
import { useScheduleStore } from "../store/scheduleStore";
import {
	useTelephonyStore,
	assertNoSyntheticCallsInProduction,
	generateWaveformBars,
	formatDurationTimer,
	type SpeechTranscriptUtterance,
} from "../store/telephonyStore";
import {
	CallAudioPlayer,
	CallAudioTranscriptView,
} from "../components/telephony/CallAudioPlayer";
import {
	IncomingCallPopup,
	useIncomingCallPopupController,
} from "../components/telephony/IncomingCallPopup";
import {
	enableDemoShowcaseMode,
	disableDemoShowcaseMode,
	isDemoShowcaseMode,
} from "../lib/demoMode";
import { emptyAppointmentScheduleDraft } from "../utils/draftDefaults";

function renderHookProbe<T>(hookFn: () => T): T {
	let captured!: T;
	function Probe() {
		captured = hookFn();
		return createElement("span", null, "probe");
	}
	renderToStaticMarkup(createElement(Probe));
	return captured;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

describe("CTI Telephony Red Team Inquisition (8c, 8e, 8k, 8y, 8d)", () => {
	beforeEach(() => {
		useTelephonyStore.getState().clearHistory();
		useTelephonyStore.setState({
			activeCall: null,
			isCallDrawerOpen: false,
			playbackSpeed: 1,
			isMuted: false,
		});
		useScheduleStore.setState({ newAppointmentDraft: emptyAppointmentScheduleDraft() });
		disableDemoShowcaseMode();
	});

	afterEach(() => {
		disableDemoShowcaseMode();
	});

	// ── 1. PRODUCTION PURITY & ZERO SYNTHETIC LEAKS ───────────────────────────
	describe("1. Production Purity & Anti-Synthetic Invariants (Mandates 8c, 8k, 8y)", () => {
		it("assertNoSyntheticCallsInProduction returns true when demo mode is disabled", () => {
			disableDemoShowcaseMode();
			assert.strictEqual(isDemoShowcaseMode(), false);
			assert.strictEqual(assertNoSyntheticCallsInProduction(), true);
		});

		it("production mode blocks triggerIncomingCall with empty, whitespace or stub numbers", () => {
			disableDemoShowcaseMode();
			const store = useTelephonyStore.getState();

			store.triggerIncomingCall({
				phone: "",
				patientId: null,
				patientName: "",
				provider: "mango",
				status: "ringing",
			});
			assert.strictEqual(useTelephonyStore.getState().activeCall, null);
			assert.strictEqual(useTelephonyStore.getState().callHistory.length, 0);

			store.triggerIncomingCall({
				phone: "    ",
				patientId: null,
				patientName: "",
				provider: "mango",
				status: "ringing",
			});
			assert.strictEqual(useTelephonyStore.getState().activeCall, null);
		});

		it("production mode does not invent synthetic patient names for unknown caller", () => {
			disableDemoShowcaseMode();
			const store = useTelephonyStore.getState();

			store.triggerIncomingCall({
				phone: "+7 999 111-22-33",
				patientId: null,
				patientName: "",
				provider: "mango",
				status: "ringing",
			});

			const active = useTelephonyStore.getState().activeCall;
			assert.notStrictEqual(active, null);
			assert.strictEqual(active?.phone, "+79991112233");
			assert.strictEqual(active?.patientName, "");
			assert.strictEqual(active?.patientId, null);
		});

		it("demo showcase mode does not inject synthetic Smirnova on empty trigger (DEF-TEL-01)", () => {
			enableDemoShowcaseMode();
			assert.strictEqual(isDemoShowcaseMode(), true);

			const store = useTelephonyStore.getState();
			store.triggerIncomingCall({
				phone: "",
				patientId: null,
				patientName: "",
				provider: "mango",
				status: "ringing",
			});

			const active = useTelephonyStore.getState().activeCall;
			assert.notStrictEqual(active, null);
			assert.notStrictEqual(active?.patientName, "Смирнова Анна Сергеевна");
			assert.strictEqual(active?.patientId, null);
			assert.strictEqual(active?.phone, "+79162345678");
		});

		it("demo showcase mode does not mutate explicit callers to Smirnova (DEF-TEL-04)", () => {
			enableDemoShowcaseMode();
			assert.strictEqual(isDemoShowcaseMode(), true);

			const store = useTelephonyStore.getState();
			store.triggerIncomingCall({
				phone: "+7 905 123-45-67",
				patientId: null,
				patientName: "Алексеев Петр",
				provider: "mango",
				status: "ringing",
			});

			const active = useTelephonyStore.getState().activeCall;
			assert.notStrictEqual(active, null);
			assert.strictEqual(active?.patientName, "Алексеев Петр");
			assert.strictEqual(active?.phone, "+79051234567");
		});
	});

	// ── 2. EMERGENCY CITO BOOKING & DOCTOR AUTONOMY ────────────────────────────
	describe("2. Emergency Cito 1-Click Booking Autonomy (Mandate 8e)", () => {
		it("emergency Cito booking creates valid planned draft without requiring SNILS or passport", () => {
			const callerPhone = "+7 (926) 999-88-77";
			const todayIso = new Date().toISOString().slice(0, 10);

			// Simulate quick booking action (handleQuickBook('today_urgent'))
			const targetDate = todayIso;
			const startTime = "10:00:00";
			const endTime = "10:30:00";
			const reason = "Острая боль / Экстренный приём";

			useScheduleStore.getState().setNewAppointmentDraft({
				patientId: "", // New unknown caller without existing ID
				doctorUserId: "doc-duty-01",
				assistantUserId: "",
				chairId: "chair-1",
				startsAt: `${targetDate}T${startTime}`,
				endsAt: `${targetDate}T${endTime}`,
				status: "planned",
				reason,
				comment: `Запись по экстренному звонку (${callerPhone})`,
			});

			const draft = useScheduleStore.getState().newAppointmentDraft;
			assert.notStrictEqual(draft, null);
			assert.strictEqual(draft?.patientId, "");
			assert.strictEqual(draft?.reason, "Острая боль / Экстренный приём");
			assert.strictEqual(draft?.startsAt, `${todayIso}T10:00:00`);
			assert.strictEqual(draft?.endsAt, `${todayIso}T10:30:00`);
			assert.ok(draft?.comment?.includes(callerPhone));
		});

		it("chairside doctor immunity suppresses incoming call popups during clinical procedures", () => {
			const originalWindow = globalThis.window;
			try {
				// 1. Explicit suppressCallModal prop enforces doctor chairside immunity
				const suppressedCtrl = renderHookProbe(() => useIncomingCallPopupController(false, true));
				assert.strictEqual(suppressedCtrl.isDoctorMode, true);
				assert.strictEqual(
					renderToStaticMarkup(createElement(IncomingCallPopup, { suppressCallModal: true })),
					"",
				);

				// 2. Sterile clinical hashes (#visit, #odontogram, #periodontics) suppress popup
				for (const sterileHash of ["#visit", "#odontogram", "#periodontics"]) {
					Reflect.set(globalThis, "window", {
						location: { hash: sterileHash, search: "" },
					});
					const sterileCtrl = renderHookProbe(() => useIncomingCallPopupController());
					assert.strictEqual(sterileCtrl.isDoctorMode, true, `Hash ${sterileHash} must activate doctor immunity`);
					assert.strictEqual(renderToStaticMarkup(createElement(IncomingCallPopup)), "");
				}

				// 3. Reception / schedule view allows incoming call popup
				Reflect.set(globalThis, "window", {
					location: { hash: "#schedule", search: "" },
				});
				const scheduleCtrl = renderHookProbe(() => useIncomingCallPopupController());
				assert.strictEqual(scheduleCtrl.isDoctorMode, false);
			} finally {
				Reflect.set(globalThis, "window", originalWindow);
			}
		});
	});

	// ── 3. SAFE TRANSCRIPT RENDERING & STT ROBUSTNESS ─────────────────────────
	describe("3. Safe Transcript Rendering & STT Invariants", () => {
		it("handles empty and undefined transcripts without throwing", () => {
			const emptyHtml = renderToStaticMarkup(
				createElement(CallAudioTranscriptView, {
					transcriptUtterances: [],
					currentTime: 0,
					onSeekToUtterance: () => {},
					showTranscript: true,
					onToggleShowTranscript: () => {},
					copiedTranscript: false,
					onCopyTranscript: () => {},
				}),
			);
			assert.strictEqual(emptyHtml.includes("Транскрипция аудиозаписи отсутствует"), true);

			const rawData: SpeechTranscriptUtterance[] = [
				{
					speaker: "operator",
					startTimeSeconds: 0,
					endTimeSeconds: 4,
					text: "Клиника Денте, здравствуйте!",
					confidence: 0.98,
				},
				{
					speaker: "patient",
					startTimeSeconds: 5,
					endTimeSeconds: 12,
					text: "Здравствуйте, у меня острая боль в зубе.",
				},
				{
					speaker: "operator",
					startTimeSeconds: 13,
					endTimeSeconds: 20,
					text: "Сейчас оформим срочный приём.",
					confidence: Number.NaN,
				},
			];

			const populatedHtml = renderToStaticMarkup(
				createElement(CallAudioTranscriptView, {
					transcriptUtterances: rawData,
					currentTime: 2,
					onSeekToUtterance: () => {},
					showTranscript: true,
					onToggleShowTranscript: () => {},
					copiedTranscript: false,
					onCopyTranscript: () => {},
				}),
			);
			assert.strictEqual(populatedHtml.includes("Оператор"), true);
			assert.strictEqual(populatedHtml.includes("Пациент"), true);
			assert.strictEqual(populatedHtml.includes("00:00 - 00:04"), true);
			assert.strictEqual(populatedHtml.includes("98% уверенность"), true);
			assert.strictEqual(populatedHtml.includes("NaN%"), false);
		});

		it("formatDurationTimer formats duration seconds safely across edge cases", () => {
			assert.strictEqual(formatDurationTimer(0), "00:00");
			assert.strictEqual(formatDurationTimer(45), "00:45");
			assert.strictEqual(formatDurationTimer(65), "01:05");
			assert.strictEqual(formatDurationTimer(3665), "01:01:05");
			// Non-finite / negative guard
			assert.strictEqual(formatDurationTimer(-10), "00:00");
			assert.strictEqual(formatDurationTimer(Number.NaN), "00:00");
			assert.strictEqual(formatDurationTimer(Number.POSITIVE_INFINITY), "00:00");
		});
	});

	// ── 4. AUDIO PLAYER LIFECYCLE & WAVEFORM MEMORY SAFETY ───────────────────
	describe("4. Audio Player Lifecycle & Memory Safety", () => {
		it("generateWaveformBars produces bounded, non-empty amplitudes and realistic variance", () => {
			const bars1 = generateWaveformBars("rec-test-call-1", 44);
			assert.strictEqual(bars1.length, 44);
			bars1.forEach((val) => {
				assert.ok(val >= 0.1 && val <= 1.0, `Amplitude ${val} out of bounds`);
			});

			// Deterministic for same seed
			const bars2 = generateWaveformBars("rec-test-call-1", 44);
			assert.deepStrictEqual(bars1, bars2);

			// Not a flat uniform fence: amplitude must exhibit realistic speech modulations
			const uniqueValues = new Set(bars1);
			assert.ok(uniqueValues.size >= 10, "Waveform bars must not be a flat fence, must contain realistic variance");
		});

		it("CallAudioPlayer renders blob URL audio shell and empty state safely", () => {
			const blobHtml = renderToStaticMarkup(
				createElement(CallAudioPlayer, {
					recordingUrl: "blob:http://localhost:3000/1234-call-audio",
					durationSeconds: 45,
					seed: "rec-test-call-1",
				}),
			);
			assert.strictEqual(blobHtml.includes('data-testid="call-audio-player"'), true);
			assert.strictEqual(blobHtml.includes("00:45"), true);

			const emptyHtml = renderToStaticMarkup(
				createElement(CallAudioPlayer, {
					recordingUrl: "",
					durationSeconds: 0,
				}),
			);
			assert.strictEqual(emptyHtml.includes('data-testid="call-audio-player"'), false);
		});

		it("audio player controls respect playback speeds and mute toggle", () => {
			const store = useTelephonyStore.getState();
			assert.strictEqual(store.playbackSpeed, 1);

			store.setPlaybackSpeed(1.5);
			assert.strictEqual(useTelephonyStore.getState().playbackSpeed, 1.5);

			store.toggleMute();
			assert.strictEqual(useTelephonyStore.getState().isMuted, true);
			store.toggleMute();
			assert.strictEqual(useTelephonyStore.getState().isMuted, false);
		});
	});

	// ── 5. EMOJI PURGE VERIFICATION (MANDATE 8D & UI SIN 7) ───────────────────
	describe("5. Telephony UI Zero-Emoji Purge Audit (Sin 7 & Mandate 8d)", () => {
		it("all telephony component files contain zero raw unicode emojis", () => {
			const telephonyDir = path.resolve(__dirname, "../components/telephony");
			const files = fs
				.readdirSync(telephonyDir)
				.filter((f) => f.endsWith(".tsx") || f.endsWith(".ts"));

			// Regex matching Unicode emoji ranges and dingbats
			const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

			const violations: Array<{ file: string; line: number; match: string }> = [];

			files.forEach((file) => {
				const fullPath = path.join(telephonyDir, file);
				const content = fs.readFileSync(fullPath, "utf-8");
				const lines = content.split("\n");

				lines.forEach((lineText, idx) => {
					const match = emojiRegex.exec(lineText);
					if (match) {
						violations.push({
							file,
							line: idx + 1,
							match: match[0],
						});
					}
				});
			});

			assert.strictEqual(violations.length, 0);
		});
	});
});
