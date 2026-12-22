/**
 * CPR 30:2 Metronome Audio Click Engine (Layer 2)
 * Synthesis for cardiac resuscitation compression rhythm (100–120 bpm / default 110 bpm).
 */

import { getSharedAudioContext } from "../../../services/audio/sharedAudioContext";
import { logger } from "../../../utils/logger";

class CprMetronomeAudio {
	private initContext(): AudioContext | null {
		const ctx = getSharedAudioContext();
		if (ctx && ctx.state === "suspended") {
			void ctx.resume().catch((err: unknown) => {
				logger.warn("[CprMetronomeAudio] AudioContext resume failed:", err);
			});
		}
		return ctx;
	}

	public playClick(isBreathBeep = false): void {
		try {
			const ctx = this.initContext();
			if (!ctx) return;

			const osc = ctx.createOscillator();
			const gain = ctx.createGain();

			osc.type = isBreathBeep ? "sine" : "triangle";
			osc.frequency.setValueAtTime(isBreathBeep ? 880 : 520, ctx.currentTime);

			gain.gain.setValueAtTime(0.3, ctx.currentTime);
			gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + (isBreathBeep ? 0.15 : 0.05));

			osc.connect(gain);
			gain.connect(ctx.destination);

			osc.start();
			osc.stop(ctx.currentTime + (isBreathBeep ? 0.16 : 0.06));
		} catch (err: unknown) {
			// AudioContext autoplay restrictions or mock environment safety
			logger.warn("[CprMetronomeAudio] playClick failed:", err);
		}
	}
}

export const cprMetronomeAudio = new CprMetronomeAudio();
