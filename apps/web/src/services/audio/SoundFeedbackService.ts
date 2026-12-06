/**
 * SoundFeedbackService.ts — Нативный синтезатор звуковых эффектов и тактильной отдачи (Haptics)
 * Чистый Web Audio API (AudioContext + OscillatorNode + BiquadFilterNode + GainNode). 0 KB ассетов.
 */
import {
	safeLocalStorageGetItem,
	safeLocalStorageSetItem,
} from "../../lib/safeLocalStorage";
import { clinicalProceduralAudio } from "./clinicalProceduralAudio.js";
import { getSharedAudioContext, resetSharedAudioContext } from "./sharedAudioContext.js";
import { logger } from "../../utils/logger.js";

interface WindowWithWebkitAudio {
	webkitAudioContext?: typeof AudioContext;
}

export type SoundEffectType =
	| "mic_start"
	| "mic_stop"
	| "speech_captured"
	| "action_success"
	| "warning_alert"
	| "online_booking_chime"
	| "slot_end_warning_chime"
	| "scanner_beep"
	| "cashier_kaching"
	| "autosave_whisper"
	| "somatic_danger_chord";

export interface SoundFeedbackConfig {
	enabled: boolean;
	volume: number; // 0.0 to 1.0
	hapticsEnabled: boolean;
}

export const SOUND_STORAGE_KEYS = {
	ENABLED: "dente_sound_feedback_enabled",
	VOLUME: "dente_sound_feedback_volume",
	HAPTICS: "dente_sound_feedback_haptics",
} as const;

// Канонические частоты мажорного медицинского трезвучия C6-E6-G6
export const CHORD_C6_HZ = 1046.5;
export const CHORD_E6_HZ = 1318.51;
export const CHORD_G6_HZ = 1567.98;

export class SoundFeedbackService {
	private static instance: SoundFeedbackService | null = null;

	private customAudioContext: AudioContext | null = null;
	private idleSuspendTimer: ReturnType<typeof setTimeout> | null = null;
	private readonly idleTimeoutMs = 5000;

	private enabled = true;
	private volume = 0.7;
	private hapticsEnabled = true;
	private isDisposed = false;
	private listeners = new Set<() => void>();

	public subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	private notifyListeners(): void {
		for (const listener of this.listeners) {
			try {
				listener();
			} catch (err: unknown) {
				logger.warn("[SoundFeedbackService] subscriber failed:", err);
			}
		}
	}

	constructor(customAudioContext?: AudioContext | null) {
		if (customAudioContext) {
			this.customAudioContext = customAudioContext;
		}
		this.loadSettings();
	}

	public static getInstance(): SoundFeedbackService {
		if (!SoundFeedbackService.instance) {
			SoundFeedbackService.instance = new SoundFeedbackService();
		}
		return SoundFeedbackService.instance;
	}

	/**
	 * Сброс синглтона (для изолированных unit-тестов)
	 */
	public static resetInstance(): void {
		if (SoundFeedbackService.instance) {
			SoundFeedbackService.instance.dispose();
			SoundFeedbackService.instance = null;
		}
		resetSharedAudioContext();
	}

	/**
	 * Загрузка сохраненных параметров громкости и доступности звуков
	 */
	private loadSettings(): void {
		const storedEnabled = safeLocalStorageGetItem(SOUND_STORAGE_KEYS.ENABLED);
		if (storedEnabled !== null) {
			this.enabled = storedEnabled === "true";
		}

		const storedVolume = safeLocalStorageGetItem(SOUND_STORAGE_KEYS.VOLUME);
		if (storedVolume !== null) {
			const parsed = Number.parseFloat(storedVolume);
			if (!Number.isNaN(parsed)) {
				this.volume = Math.max(0.0, Math.min(1.0, parsed));
			}
		}

		const storedHaptics = safeLocalStorageGetItem(SOUND_STORAGE_KEYS.HAPTICS);
		if (storedHaptics !== null) {
			this.hapticsEnabled = storedHaptics === "true";
		}
	}

	/**
	 * Получение или ленивая инициализация AudioContext (единого для всего приложения)
	 */
	public getAudioContext(): AudioContext | null {
		if (this.isDisposed) return null;
		if (this.customAudioContext) {
			return this.customAudioContext;
		}
		return getSharedAudioContext();
	}

	/**
	 * Проверка поддержки Web Audio API в текущей среде
	 */
	public isAudioSupported(): boolean {
		if (this.customAudioContext) return true;
		if (typeof window === "undefined") return false;
		return Boolean(
			window.AudioContext ||
			(window as Window & WindowWithWebkitAudio).webkitAudioContext,
		);
	}

	public isEnabled(): boolean {
		return this.enabled;
	}

	public setEnabled(enabled: boolean): void {
		this.enabled = enabled;
		safeLocalStorageSetItem(SOUND_STORAGE_KEYS.ENABLED, enabled ? "true" : "false", true);
		clinicalProceduralAudio.setEnabled(enabled);
		this.notifyListeners();
	}

	public getVolume(): number {
		return this.volume;
	}

	public setVolume(volume: number): void {
		const clamped = Math.max(0.0, Math.min(1.0, volume));
		this.volume = clamped;
		safeLocalStorageSetItem(SOUND_STORAGE_KEYS.VOLUME, clamped.toString(), true);
		clinicalProceduralAudio.setVolume(clamped);
		this.notifyListeners();
	}

	public isHapticsEnabled(): boolean {
		return this.hapticsEnabled;
	}

	public setHapticsEnabled(enabled: boolean): void {
		this.hapticsEnabled = enabled;
		safeLocalStorageSetItem(SOUND_STORAGE_KEYS.HAPTICS, enabled ? "true" : "false", true);
		clinicalProceduralAudio.setHapticsEnabled(enabled);
		this.notifyListeners();
	}

	/**
	 * Тактильная вибрация (Haptics)
	 */
	private triggerHaptic(pattern: number | number[]): void {
		if (!this.hapticsEnabled) return;
		if (typeof window !== "undefined" && typeof navigator !== "undefined" && "vibrate" in navigator) {
			try {
				navigator.vibrate(pattern);
			} catch (err: unknown) {
				logger.warn("[SoundFeedbackService] navigator.vibrate failed:", err);
			}
		}
	}

	/**
	 * Пробуждение аудиоконтекста и сброс таймера засыпания
	 */
	private async ensureContextActive(): Promise<AudioContext | null> {
		const ctx = this.getAudioContext();
		if (!ctx) return null;

		if (this.idleSuspendTimer) {
			clearTimeout(this.idleSuspendTimer);
			this.idleSuspendTimer = null;
		}

		if (ctx.state === "suspended") {
			try {
				await ctx.resume();
			} catch (err) {
				logger.warn("[SoundFeedbackService] AudioContext resume blocked:", err);
			}
		}

		return ctx;
	}

	/**
	 * Планирование перевода AudioContext в режим сна (suspend) для экономии заряда
	 */
	private scheduleIdleSuspend(): void {
		if (this.idleSuspendTimer) {
			clearTimeout(this.idleSuspendTimer);
		}

		this.idleSuspendTimer = setTimeout(() => {
			const ctx = this.getAudioContext();
			if (ctx && ctx.state === "running") {
				ctx.suspend().catch((err: unknown) => {
					logger.debug("[SoundFeedbackService] AudioContext suspend skipped:", err);
				});
			}
			this.idleSuspendTimer = null;
		}, this.idleTimeoutMs);
		if (this.idleSuspendTimer && typeof (this.idleSuspendTimer as { unref?: () => void }).unref === "function") {
			(this.idleSuspendTimer as { unref: () => void }).unref();
		}
	}

	/**
	 * 1. playMicStart(): мягкий высокий тон (880Hz -> 1760Hz, 80ms, sine, fade-out)
	 * Подтверждение включения микрофона ДЕНТЫ.
	 */
	public async playMicStart(): Promise<void> {
		if (!this.enabled || this.volume <= 0) return;
		this.triggerHaptic(30);

		const ctx = await this.ensureContextActive();
		if (!ctx) return;

		try {
			const now = ctx.currentTime;
			const duration = 0.08; // 80ms

			const osc = ctx.createOscillator();
			const gain = ctx.createGain();

			osc.type = "sine";
			osc.frequency.setValueAtTime(880, now);
			osc.frequency.exponentialRampToValueAtTime(1760, now + duration);

			const peakGain = this.volume * 0.35;
			gain.gain.setValueAtTime(0.0001, now);
			gain.gain.linearRampToValueAtTime(peakGain, now + 0.008);
			gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

			osc.connect(gain);
			gain.connect(ctx.destination);

			osc.start(now);
			osc.stop(now + duration + 0.01);
		} catch (err) {
			logger.warn("[SoundFeedbackService] playMicStart error:", err);
		} finally {
			this.scheduleIdleSuspend();
		}
	}

	/**
	 * 2. playMicStop(): нисходящий тон (1760Hz -> 440Hz, 80ms, sine)
	 * Микрофон выключен.
	 */
	public async playMicStop(): Promise<void> {
		if (!this.enabled || this.volume <= 0) return;
		this.triggerHaptic(20);

		const ctx = await this.ensureContextActive();
		if (!ctx) return;

		try {
			const now = ctx.currentTime;
			const duration = 0.08; // 80ms

			const osc = ctx.createOscillator();
			const gain = ctx.createGain();

			osc.type = "sine";
			osc.frequency.setValueAtTime(1760, now);
			osc.frequency.exponentialRampToValueAtTime(440, now + duration);

			const peakGain = this.volume * 0.3;
			gain.gain.setValueAtTime(0.0001, now);
			gain.gain.linearRampToValueAtTime(peakGain, now + 0.006);
			gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

			osc.connect(gain);
			gain.connect(ctx.destination);

			osc.start(now);
			osc.stop(now + duration + 0.01);
		} catch (err) {
			logger.warn("[SoundFeedbackService] playMicStop error:", err);
		} finally {
			this.scheduleIdleSuspend();
		}
	}

	/**
	 * 3. playSpeechCaptured(): короткий мягкий клик (1200Hz, 40ms, soft exponential decay)
	 * Фраза принята VAD / промежуточный речевой токен зафиксирован.
	 */
	public async playSpeechCaptured(): Promise<void> {
		if (!this.enabled || this.volume <= 0) return;
		this.triggerHaptic(15);

		const ctx = await this.ensureContextActive();
		if (!ctx) return;

		try {
			const now = ctx.currentTime;
			const duration = 0.04; // 40ms

			const osc = ctx.createOscillator();
			const gain = ctx.createGain();

			osc.type = "sine";
			osc.frequency.setValueAtTime(1200, now);

			const peakGain = this.volume * 0.2;
			gain.gain.setValueAtTime(0.0001, now);
			gain.gain.linearRampToValueAtTime(peakGain, now + 0.004);
			gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

			osc.connect(gain);
			gain.connect(ctx.destination);

			osc.start(now);
			osc.stop(now + duration + 0.005);
		} catch (err) {
			logger.warn("[SoundFeedbackService] playSpeechCaptured error:", err);
		} finally {
			this.scheduleIdleSuspend();
		}
	}

	/**
	 * 4. playActionSuccess(): красивый мажорный медицинский аккорд (C6-E6-G6, 120ms)
	 * Действие применено / статус зуба сохранен / команда выполнена.
	 */
	public async playActionSuccess(): Promise<void> {
		if (!this.enabled || this.volume <= 0) return;
		this.triggerHaptic([40, 30, 40]);

		const ctx = await this.ensureContextActive();
		if (!ctx) return;

		try {
			const now = ctx.currentTime;
			const duration = 0.12; // 120ms
			const frequencies = [CHORD_C6_HZ, CHORD_E6_HZ, CHORD_G6_HZ];

			const masterGain = ctx.createGain();
			const peakMaster = this.volume * 0.4;
			masterGain.gain.setValueAtTime(0.0001, now);
			masterGain.gain.linearRampToValueAtTime(peakMaster, now + 0.01);
			masterGain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
			masterGain.connect(ctx.destination);

			for (let i = 0; i < frequencies.length; i++) {
				const freq = frequencies[i] ?? CHORD_C6_HZ;
				const osc = ctx.createOscillator();
				const noteGain = ctx.createGain();

				osc.type = "sine";
				osc.frequency.setValueAtTime(freq, now);

				// Небольшое арпеджио-смещение на 15мс для кристальной прозрачности
				const noteOffset = i * 0.015;
				const voiceGain = 0.33;

				noteGain.gain.setValueAtTime(0.0001, now);
				noteGain.gain.setValueAtTime(0.0001, now + noteOffset);
				noteGain.gain.linearRampToValueAtTime(voiceGain, now + noteOffset + 0.006);
				noteGain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

				osc.connect(noteGain);
				noteGain.connect(masterGain);

				osc.start(now + noteOffset);
				osc.stop(now + duration + 0.01);
			}
		} catch (err) {
			logger.warn("[SoundFeedbackService] playActionSuccess error:", err);
		} finally {
			this.scheduleIdleSuspend();
		}
	}

	/**
	 * 5. playWarningAlert(): низкий двойной предупреждающий тон (220Hz + 180Hz, 150ms, sawtooth filtered)
	 * Аллергия в анамнезе / DDI конфликт препаратов / блокирующее правило.
	 */
	public async playWarningAlert(): Promise<void> {
		if (!this.enabled || this.volume <= 0) return;
		this.triggerHaptic([60, 40, 60]);

		const ctx = await this.ensureContextActive();
		if (!ctx) return;

		try {
			const now = ctx.currentTime;
			const duration = 0.15; // 150ms

			// Low-pass фильтр для сглаживания резкости пилы (медицинский строгий тембр)
			const filter = ctx.createBiquadFilter();
			filter.type = "lowpass";
			filter.frequency.setValueAtTime(650, now);
			filter.Q.setValueAtTime(1.5, now);

			const masterGain = ctx.createGain();
			const peakMaster = this.volume * 0.45;

			// Двойной пульсирующий конверт (2 предупреждающих импульса)
			masterGain.gain.setValueAtTime(0.0001, now);
			// Импульс 1: 0..60ms
			masterGain.gain.linearRampToValueAtTime(peakMaster, now + 0.01);
			masterGain.gain.exponentialRampToValueAtTime(0.01, now + 0.06);
			// Пауза 60..75ms
			masterGain.gain.setValueAtTime(0.0001, now + 0.075);
			// Импульс 2: 75..150ms
			masterGain.gain.linearRampToValueAtTime(peakMaster, now + 0.085);
			masterGain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

			filter.connect(masterGain);
			masterGain.connect(ctx.destination);

			// Два взаимоусиливающих осциллятора (220Hz и 180Hz)
			const freqs = [220, 180];
			for (const freq of freqs) {
				const osc = ctx.createOscillator();
				osc.type = "sawtooth";
				osc.frequency.setValueAtTime(freq, now);
				osc.connect(filter);
				osc.start(now);
				osc.stop(now + duration + 0.01);
			}
		} catch (err) {
			logger.warn("[SoundFeedbackService] playWarningAlert error:", err);
		} finally {
			this.scheduleIdleSuspend();
		}
	}

	/**
	 * 6. playOnlineBookingChime(): двойной восходящий аккорд (440Hz -> 660Hz, sine)
	 * Уведомление администратора о новой онлайн-записи.
	 */
	public async playOnlineBookingChime(): Promise<void> {
		if (!this.enabled || this.volume <= 0) return;
		this.triggerHaptic([30, 20, 40]);

		const ctx = await this.ensureContextActive();
		if (!ctx) return;

		try {
			const now = ctx.currentTime;
			const masterGain = ctx.createGain();
			const peak = this.volume * 0.35;
			masterGain.connect(ctx.destination);

			// Тон 1: 440 Гц, 180мс
			const osc1 = ctx.createOscillator();
			const gain1 = ctx.createGain();
			osc1.type = "sine";
			osc1.frequency.setValueAtTime(440, now);
			gain1.gain.setValueAtTime(0.0001, now);
			gain1.gain.linearRampToValueAtTime(peak, now + 0.01);
			gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
			osc1.connect(gain1);
			gain1.connect(masterGain);
			osc1.start(now);
			osc1.stop(now + 0.2);

			// Тон 2: 660 Гц, 280мс, старт через 200мс
			const osc2 = ctx.createOscillator();
			const gain2 = ctx.createGain();
			osc2.type = "sine";
			osc2.frequency.setValueAtTime(660, now + 0.2);
			gain2.gain.setValueAtTime(0.0001, now + 0.2);
			gain2.gain.linearRampToValueAtTime(peak, now + 0.21);
			gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
			osc2.connect(gain2);
			gain2.connect(masterGain);
			osc2.start(now + 0.2);
			osc2.stop(now + 0.5);
		} catch (err) {
			logger.warn("[SoundFeedbackService] playOnlineBookingChime error:", err);
		} finally {
			this.scheduleIdleSuspend();
		}
	}

	/**
	 * 7. playSlotEndWarningChime(): одиночный мягкий нисходящий сигнал (880Hz -> 660Hz)
	 * Уведомление врача за 5 минут до конца слота приёма.
	 */
	public async playSlotEndWarningChime(): Promise<void> {
		if (!this.enabled || this.volume <= 0) return;
		this.triggerHaptic([40, 30]);

		const ctx = await this.ensureContextActive();
		if (!ctx) return;

		try {
			const now = ctx.currentTime;
			const masterGain = ctx.createGain();
			const peak = this.volume * 0.3;
			masterGain.connect(ctx.destination);

			// Тон 1: 880 Гц, 150мс
			const osc1 = ctx.createOscillator();
			const gain1 = ctx.createGain();
			osc1.type = "sine";
			osc1.frequency.setValueAtTime(880, now);
			gain1.gain.setValueAtTime(0.0001, now);
			gain1.gain.linearRampToValueAtTime(peak, now + 0.01);
			gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
			osc1.connect(gain1);
			gain1.connect(masterGain);
			osc1.start(now);
			osc1.stop(now + 0.17);

			// Тон 2: 660 Гц, 350мс, старт через 170мс
			const osc2 = ctx.createOscillator();
			const gain2 = ctx.createGain();
			osc2.type = "sine";
			osc2.frequency.setValueAtTime(660, now + 0.17);
			gain2.gain.setValueAtTime(0.0001, now + 0.17);
			gain2.gain.linearRampToValueAtTime(peak, now + 0.18);
			gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.52);
			osc2.connect(gain2);
			gain2.connect(masterGain);
			osc2.start(now + 0.17);
			osc2.stop(now + 0.55);
		} catch (err) {
			logger.warn("[SoundFeedbackService] playSlotEndWarningChime error:", err);
		} finally {
			this.scheduleIdleSuspend();
		}
	}

	public playScannerBeep(): Promise<void> {
		return clinicalProceduralAudio.playScannerBeep();
	}

	public playCashierKaching(): Promise<void> {
		return clinicalProceduralAudio.playCashierKaching();
	}

	public playAutosaveWhisper(): Promise<void> {
		return clinicalProceduralAudio.playAutosaveWhisper();
	}

	public playSomaticDangerChord(): Promise<void> {
		return clinicalProceduralAudio.playSomaticDangerChord();
	}

	/**
	 * Универсальный вызов звука по его типу
	 */
	public async playSound(type: SoundEffectType): Promise<void> {
		switch (type) {
			case "mic_start": return this.playMicStart();
			case "mic_stop": return this.playMicStop();
			case "speech_captured": return this.playSpeechCaptured();
			case "action_success": return this.playActionSuccess();
			case "warning_alert": return this.playWarningAlert();
			case "online_booking_chime": return this.playOnlineBookingChime();
			case "slot_end_warning_chime": return this.playSlotEndWarningChime();
			case "scanner_beep": return this.playScannerBeep();
			case "cashier_kaching": return this.playCashierKaching();
			case "autosave_whisper": return this.playAutosaveWhisper();
			case "somatic_danger_chord": return this.playSomaticDangerChord();
		}
	}

	/**
	 * Очистка ресурсов и остановка таймеров
	 */
	public dispose(): void {
		this.isDisposed = true;
		if (this.idleSuspendTimer) {
			clearTimeout(this.idleSuspendTimer);
			this.idleSuspendTimer = null;
		}
		if (this.customAudioContext) {
			try {
				if (typeof this.customAudioContext.close === "function") {
					this.customAudioContext.close().catch((err: unknown) => {
						logger.warn("[SoundFeedbackService] AudioContext close async rejection:", err);
					});
				}
			} catch (err: unknown) {
				logger.warn("[SoundFeedbackService] AudioContext close failed:", err);
			}
			this.customAudioContext = null;
		}
	}
}

export const soundFeedback = SoundFeedbackService.getInstance();
