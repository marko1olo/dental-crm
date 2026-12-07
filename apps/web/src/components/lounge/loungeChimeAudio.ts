/**
 * loungeChimeAudio.ts — Звуковой сигнализатор вызова (Web Audio API)
 * Воспроизводит мягкий двухтональный сигнал вызова (D5 -> A5)
 * с автоматическим приглушением фоновой музыки и освобождением AudioContext.
 */

import { beginDucking } from "../../services/audio/ambientAudioDuckingBus";
import { logger } from "../../utils/logger";

declare global {
	interface Window {
		webkitAudioContext?: typeof AudioContext;
	}
}

export function playCallingChime(): void {
	if (typeof window === "undefined") return;

	let releaseDucking: (() => void) | null = null;
	try {
		const AudioCtx = window.AudioContext || window.webkitAudioContext;
		if (!AudioCtx) return;

		releaseDucking = beginDucking("chime", 0.2, 2500);
		const ctx = new AudioCtx();
		const now = ctx.currentTime;

		// Первый тон (D5: 587.33 Гц)
		const osc1 = ctx.createOscillator();
		const gain1 = ctx.createGain();
		osc1.type = "sine";
		osc1.frequency.setValueAtTime(587.33, now);
		gain1.gain.setValueAtTime(0.08, now);
		gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
		osc1.connect(gain1);
		gain1.connect(ctx.destination);
		osc1.start(now);
		osc1.stop(now + 0.45);

		// Второй гармоничный тон (A5: 880 Гц)
		const osc2 = ctx.createOscillator();
		const gain2 = ctx.createGain();
		osc2.type = "sine";
		osc2.frequency.setValueAtTime(880, now + 0.22);
		gain2.gain.setValueAtTime(0.08, now + 0.22);
		gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.8);
		osc2.connect(gain2);
		gain2.connect(ctx.destination);
		osc2.start(now + 0.22);
		osc2.stop(now + 0.8);

		// Автоматически закрываем AudioContext и снимаем дакинг после звучания
		setTimeout(() => {
			try {
				if (ctx.state !== "closed") {
					void ctx.close();
				}
			} catch (closeErr: unknown) {
				logger.debug("[loungeChimeAudio] AudioContext already closed:", closeErr);
			} finally {
				releaseDucking?.();
			}
		}, 1200);
	} catch (err: unknown) {
		releaseDucking?.();
		// AudioContext заблокирован браузером до первого жеста пользователя
		logger.warn("[loungeChimeAudio] playCallingChime failed:", err);
	}
}
