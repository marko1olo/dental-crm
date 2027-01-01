/**
 * DENTE CRM — Haptics & Clinical Web Audio Feedback (Layer 1)
 *
 * Provides tactile vibration feedback and synthesized soft acoustic tones for clinical operatory.
 */

import {
	safeLocalStorageGetItem,
	safeLocalStorageSetItem,
} from "../../lib/safeLocalStorage";
import type {
	HapticFeedbackType,
	ClinicalAudioFeedbackType,
} from "./types";
import { getMobileNativeApi, isNativePlatform } from "./platform";
import { loadCapacitorHaptics } from "./capacitorPlugins";
import { logger } from "../../utils/logger";

export function hasUserActivationForVibrate(): boolean {
	if (typeof navigator === "undefined") return false;
	if (!("userActivation" in navigator)) return true;
	const activation: unknown = navigator.userActivation;
	if (typeof activation !== "object" || activation === null) return false;
	return "hasBeenActive" in activation && activation.hasBeenActive === true;
}

export function triggerSafeWebVibrate(pattern: number | number[]): boolean {
	if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") {
		return false;
	}
	if (!hasUserActivationForVibrate()) {
		return false;
	}
	try {
		return navigator.vibrate(pattern);
	} catch (err: unknown) {
		logger.warn("[mobileBridge] navigator.vibrate failed:", err);
		return false;
	}
}

/**
 * Safe haptic feedback trigger for touch-first clinical operations.
 * - `light` / `selection`: 15ms tap for tooth formula clicks, status toggles, keypad entries.
 * - `medium`: 35ms pulse for modal transitions, tab switching.
 * - `heavy`: 60ms pulse for destructive confirmations.
 * - `success`: [30ms, 50ms, 30ms] double-tick for DataMatrix/Passport scan, payment confirmation.
 * - `warning`: [40ms, 60ms, 40ms] warning buzz for allergy alerts, unsaved drafts.
 * - `error`: [80ms, 50ms, 80ms, 50ms, 100ms] triple vibration for lockout, wrong PIN, validation failure.
 */
export function triggerHaptic(type: HapticFeedbackType = "light"): void {
	if (typeof window === "undefined") return;

	const api = getMobileNativeApi();
	if (api?.hapticFeedback) {
		try {
			api.hapticFeedback(type);
			return;
		} catch (err: unknown) {
			logger.warn("[mobileBridge] native hapticFeedback failed, falling back:", err);
			// Fall through to Capacitor / Web Vibration API
		}
	}

	if (isNativePlatform()) {
		void loadCapacitorHaptics()
			.then(async (mod) => {
				if (!mod) return;
				const { Haptics, ImpactStyle, NotificationType } = mod;
				try {
					switch (type) {
						case "selection":
							await Haptics.selectionChanged();
							break;
						case "light":
							await Haptics.impact({ style: ImpactStyle.Light });
							break;
						case "medium":
						case "impact":
							await Haptics.impact({ style: ImpactStyle.Medium });
							break;
						case "heavy":
							await Haptics.impact({ style: ImpactStyle.Heavy });
							break;
						case "success":
							await Haptics.notification({ type: NotificationType.Success });
							break;
						case "warning":
							await Haptics.notification({ type: NotificationType.Warning });
							break;
						case "error":
							await Haptics.notification({ type: NotificationType.Error });
							break;
						default:
							await Haptics.impact({ style: ImpactStyle.Light });
					}
				} catch (err: unknown) {
					logger.debug("[mobileBridge] @capacitor/haptics failed:", err);
				}
			})
			.catch((err: unknown) => {
				logger.debug("[mobileBridge] @capacitor/haptics import failed:", err);
			});
		return;
	}

	// Web Vibration API fallback
	switch (type) {
		case "light":
		case "selection":
			triggerSafeWebVibrate(15);
			break;
		case "medium":
		case "impact":
			triggerSafeWebVibrate(35);
			break;
		case "heavy":
			triggerSafeWebVibrate(60);
			break;
		case "success":
			triggerSafeWebVibrate([30, 50, 30]);
			break;
		case "warning":
			triggerSafeWebVibrate([40, 60, 40]);
			break;
		case "error":
			triggerSafeWebVibrate([80, 50, 80, 50, 100]);
			break;
		default:
			triggerSafeWebVibrate(20);
	}
}

let isAudioMutedState = false;
let audioContextInstance: AudioContext | null = null;

const MUTE_STORAGE_KEY = "dente_clinical_audio_muted";

/**
 * Gets or sets the global clinical audio mute state.
 */
export function isClinicalAudioMuted(): boolean {
	const stored = safeLocalStorageGetItem(MUTE_STORAGE_KEY);
	if (stored !== null) {
		return stored === "true";
	}
	return isAudioMutedState;
}

export function setClinicalAudioMuted(muted: boolean): void {
	isAudioMutedState = muted;
	safeLocalStorageSetItem(MUTE_STORAGE_KEY, String(muted));
}

declare global {
	interface Window {
		webkitAudioContext?: typeof AudioContext;
	}
}

function getOrCreateAudioContext(): AudioContext | null {
	if (typeof window === "undefined") return null;
	const AudioContextClass = window.AudioContext || window.webkitAudioContext;
	if (!AudioContextClass) return null;

	if (!audioContextInstance || audioContextInstance.state === "closed") {
		try {
			audioContextInstance = new AudioContextClass();
		} catch (err: unknown) {
			logger.warn("[mobileBridge] AudioContext instantiation failed:", err);
			return null;
		}
	}
	const activeCtx = audioContextInstance;
	if (!activeCtx) return null;
	if (activeCtx.state === "suspended") {
		activeCtx.resume().catch((err: unknown) => {
			logger.warn("[mobileBridge] audioContextInstance.resume failed:", err);
		});
	}
	return activeCtx;
}

/**
 * Synthesizes soft clinical audio cues using pure Web Audio API without external asset requests.
 */
export function playClinicalAudioFeedback(
	type: ClinicalAudioFeedbackType = "scan_success",
): boolean {
	if (isClinicalAudioMuted()) {
		return false;
	}

	const ctx = getOrCreateAudioContext();
	if (!ctx) {
		return false;
	}

	try {
		const now = ctx.currentTime;

		if (type === "scan_success") {
			// 880 Hz (A5), 80ms gentle scan confirmation
			const osc = ctx.createOscillator();
			const gain = ctx.createGain();
			osc.type = "sine";
			osc.frequency.setValueAtTime(880, now);

			gain.gain.setValueAtTime(0.001, now);
			gain.gain.exponentialRampToValueAtTime(0.18, now + 0.01);
			gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);

			osc.connect(gain);
			gain.connect(ctx.destination);

			osc.start(now);
			osc.stop(now + 0.08);
			return true;
		}

		if (type === "save_success" || type === "pay_success") {
			// Two-tone rising major third chord (C5 523Hz -> E5 659Hz)
			const osc1 = ctx.createOscillator();
			const osc2 = ctx.createOscillator();
			const gain = ctx.createGain();

			osc1.type = "sine";
			osc2.type = "sine";
			osc1.frequency.setValueAtTime(523.25, now);
			osc2.frequency.setValueAtTime(659.25, now + 0.08);

			gain.gain.setValueAtTime(0.001, now);
			gain.gain.exponentialRampToValueAtTime(0.15, now + 0.02);
			gain.gain.exponentialRampToValueAtTime(0.15, now + 0.12);
			gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

			osc1.connect(gain);
			osc2.connect(gain);
			gain.connect(ctx.destination);

			osc1.start(now);
			osc1.stop(now + 0.1);
			osc2.start(now + 0.08);
			osc2.stop(now + 0.22);
			return true;
		}

		if (type === "warning" || type === "error") {
			// Double descending warning pulse (330 Hz -> 220 Hz)
			const osc = ctx.createOscillator();
			const gain = ctx.createGain();

			osc.type = "triangle";
			osc.frequency.setValueAtTime(330, now);
			osc.frequency.setValueAtTime(220, now + 0.09);

			gain.gain.setValueAtTime(0.001, now);
			gain.gain.exponentialRampToValueAtTime(0.2, now + 0.01);
			gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
			gain.gain.setValueAtTime(0.001, now + 0.08);
			gain.gain.exponentialRampToValueAtTime(0.2, now + 0.09);
			gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

			osc.connect(gain);
			gain.connect(ctx.destination);

			osc.start(now);
			osc.stop(now + 0.16);
			return true;
		}

		if (type === "click") {
			// 1046 Hz micro-tap, 25ms
			const osc = ctx.createOscillator();
			const gain = ctx.createGain();
			osc.type = "sine";
			osc.frequency.setValueAtTime(1046, now);

			gain.gain.setValueAtTime(0.001, now);
			gain.gain.exponentialRampToValueAtTime(0.1, now + 0.005);
			gain.gain.exponentialRampToValueAtTime(0.001, now + 0.025);

			osc.connect(gain);
			gain.connect(ctx.destination);

			osc.start(now);
			osc.stop(now + 0.025);
			return true;
		}

		return false;
	} catch (err: unknown) {
		logger.warn("[mobileBridge] playClinicalAudioFeedback synthesis failed:", err);
		return false;
	}
}
