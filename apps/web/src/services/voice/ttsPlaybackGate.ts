/**
 * ttsPlaybackGate.ts — Global Mic-Lock & tail-guard gate for Chairside Assistant TTS.
 *
 * Prevents acoustic feedback loops when the assistant speaks over cabinet speakers
 * while voice dictation is open:
 *   - While `isAssistantSpeaking()` is true: outbound STT PCM frames are dropped (WebSocket stays alive!).
 *   - After natural playback end: holds `isMicLocked()` true for `250 ms` tail-guard to absorb room reverb.
 *   - On explicit Barge-In / manual Stop (`release(true)`): unlocks immediately (< 30 ms).
 */

import { logger } from "../../utils/logger";

export const DEFAULT_TTS_TAIL_GUARD_MS = 250;

export interface TtsPlaybackGateSnapshot {
	readonly isAssistantSpeaking: boolean;
	readonly isMicLocked: boolean;
	readonly tailGuardUntilMs: number;
}

export type TtsPlaybackGateListener = (snapshot: TtsPlaybackGateSnapshot) => void;

export interface TtsPlaybackGateOptions {
	readonly tailGuardMs?: number | undefined;
	readonly nowFn?: (() => number) | undefined;
}

function unrefTimerIfSupported(timer: ReturnType<typeof setTimeout>): void {
	if (
		typeof timer === "object" &&
		timer !== null &&
		"unref" in timer &&
		typeof timer.unref === "function"
	) {
		timer.unref();
	}
}

export class TtsPlaybackGateController {
	private readonly tailGuardMs: number;
	private readonly nowFn: () => number;
	private readonly listeners = new Set<TtsPlaybackGateListener>();
	private activePlaybackCount = 0;
	private tailGuardUntilMs = 0;
	private tailTimer: ReturnType<typeof setTimeout> | null = null;
	private snapshot: TtsPlaybackGateSnapshot = {
		isAssistantSpeaking: false,
		isMicLocked: false,
		tailGuardUntilMs: 0,
	};

	constructor(options: TtsPlaybackGateOptions = {}) {
		this.tailGuardMs =
			typeof options.tailGuardMs === "number" && Number.isFinite(options.tailGuardMs)
				? Math.max(0, Math.floor(options.tailGuardMs))
				: DEFAULT_TTS_TAIL_GUARD_MS;
		this.nowFn = options.nowFn ?? (() => Date.now());
	}

	private clearTailTimer(): void {
		if (this.tailTimer !== null) {
			clearTimeout(this.tailTimer);
			this.tailTimer = null;
		}
	}

	private computeSnapshot(): TtsPlaybackGateSnapshot {
		const speaking = this.activePlaybackCount > 0;
		const locked = speaking || this.nowFn() < this.tailGuardUntilMs;
		return {
			isAssistantSpeaking: speaking,
			isMicLocked: locked,
			tailGuardUntilMs: locked && !speaking ? this.tailGuardUntilMs : 0,
		};
	}

	private emitIfChanged(): void {
		const next = this.computeSnapshot();
		if (
			next.isAssistantSpeaking === this.snapshot.isAssistantSpeaking &&
			next.isMicLocked === this.snapshot.isMicLocked &&
			next.tailGuardUntilMs === this.snapshot.tailGuardUntilMs
		) {
			return;
		}
		this.snapshot = next;
		for (const listener of this.listeners) {
			try {
				listener(next);
			} catch (err: unknown) {
				logger.warn("[ttsPlaybackGate] Listener threw error:", err);
			}
		}
	}

	/**
	 * Engages Mic-Lock when assistant speech begins.
	 * Returns a release function (idempotent) for convenient `try/finally` usage.
	 */
	engage(): (immediate?: boolean) => void {
		this.clearTailTimer();
		this.activePlaybackCount += 1;
		this.tailGuardUntilMs = 0;
		this.emitIfChanged();

		let released = false;
		return (immediate = false) => {
			if (released) return;
			released = true;
			this.release(immediate);
		};
	}

	/**
	 * Releases Mic-Lock after playback ends.
	 * When `immediate === false` (natural end), keeps mic locked for `tailGuardMs` (250 ms).
	 * When `immediate === true` (Barge-In / manual Stop), unlocks immediately.
	 */
	release(immediate = false): void {
		if (this.activePlaybackCount > 0) {
			this.activePlaybackCount -= 1;
		}
		if (this.activePlaybackCount > 0) {
			this.emitIfChanged();
			return;
		}

		this.clearTailTimer();
		if (immediate || this.tailGuardMs <= 0) {
			this.tailGuardUntilMs = 0;
			this.emitIfChanged();
			return;
		}

		const expiresAt = this.nowFn() + this.tailGuardMs;
		this.tailGuardUntilMs = expiresAt;
		this.emitIfChanged();

		this.tailTimer = setTimeout(() => {
			this.tailTimer = null;
			if (this.activePlaybackCount === 0 && this.nowFn() >= this.tailGuardUntilMs) {
				this.tailGuardUntilMs = 0;
			}
			this.emitIfChanged();
		}, this.tailGuardMs);
		unrefTimerIfSupported(this.tailTimer);
	}

	forceUnlock(): void {
		this.activePlaybackCount = 0;
		this.tailGuardUntilMs = 0;
		this.clearTailTimer();
		this.emitIfChanged();
	}

	isAssistantSpeaking(): boolean {
		return this.activePlaybackCount > 0;
	}

	isMicLocked(): boolean {
		if (this.activePlaybackCount > 0) return true;
		if (this.tailGuardUntilMs > 0 && this.nowFn() < this.tailGuardUntilMs) {
			return true;
		}
		if (this.tailGuardUntilMs > 0) {
			this.tailGuardUntilMs = 0;
			this.emitIfChanged();
		}
		return false;
	}

	getSnapshot = (): TtsPlaybackGateSnapshot => {
		if (
			this.activePlaybackCount === 0 &&
			this.tailGuardUntilMs > 0 &&
			this.nowFn() >= this.tailGuardUntilMs
		) {
			this.tailGuardUntilMs = 0;
			this.snapshot = {
				isAssistantSpeaking: false,
				isMicLocked: false,
				tailGuardUntilMs: 0,
			};
		}
		return this.snapshot;
	};

	subscribe = (listener: TtsPlaybackGateListener): (() => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};

	reset(): void {
		this.activePlaybackCount = 0;
		this.tailGuardUntilMs = 0;
		this.clearTailTimer();
		this.snapshot = {
			isAssistantSpeaking: false,
			isMicLocked: false,
			tailGuardUntilMs: 0,
		};
		this.emitIfChanged();
	}
}

export const ttsPlaybackGate = new TtsPlaybackGateController();

export const TtsPlaybackGate = {
	engage: () => ttsPlaybackGate.engage(),
	release: (immediate = false) => ttsPlaybackGate.release(immediate),
	forceUnlock: () => ttsPlaybackGate.forceUnlock(),
	isAssistantSpeaking: () => ttsPlaybackGate.isAssistantSpeaking(),
	isMicLocked: () => ttsPlaybackGate.isMicLocked(),
	getSnapshot: () => ttsPlaybackGate.getSnapshot(),
	subscribe: (listener: TtsPlaybackGateListener) => ttsPlaybackGate.subscribe(listener),
	reset: () => ttsPlaybackGate.reset(),
} as const;

export function isAssistantSpeaking(): boolean {
	return ttsPlaybackGate.isAssistantSpeaking();
}

export function isTtsMicLocked(): boolean {
	return ttsPlaybackGate.isMicLocked();
}
