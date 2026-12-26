import { logger } from "../../utils/logger";

export type AmbientDuckingSource = "chime" | "phone_call" | "assistant_tts";
export type AmbientMicLockSource = "dictation" | "manual";

export interface AmbientDuckingEntry {
	readonly source: AmbientDuckingSource;
	readonly factor: number;
	readonly startedAtMs: number;
	readonly expiresAtMs: number | null;
}

export interface AmbientDuckingSnapshot {
	readonly effectiveDuckFactor: number;
	readonly activeDuckings: readonly AmbientDuckingEntry[];
	readonly isMicLocked: boolean;
	readonly micLockSources: readonly AmbientMicLockSource[];
}

export type AmbientDuckingListener = (snapshot: AmbientDuckingSnapshot) => void;

interface StoredDuckingRecord {
	entry: AmbientDuckingEntry;
	timer: ReturnType<typeof setTimeout> | null;
}

const activeDuckings = new Map<AmbientDuckingSource, StoredDuckingRecord>();
const micLockSources = new Set<AmbientMicLockSource>();
const listeners = new Set<AmbientDuckingListener>();

let currentSnapshot: AmbientDuckingSnapshot = {
	effectiveDuckFactor: 1,
	activeDuckings: [],
	isMicLocked: false,
	micLockSources: [],
};

function clampDuckFactor(factor: number): number {
	if (!Number.isFinite(factor)) return 0.2;
	return Math.min(1, Math.max(0.02, factor));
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

function rebuildSnapshot(): AmbientDuckingSnapshot {
	const entries = Array.from(activeDuckings.values(), (record) => record.entry);
	let effectiveDuckFactor = 1;
	for (const entry of entries) {
		if (entry.factor < effectiveDuckFactor) {
			effectiveDuckFactor = entry.factor;
		}
	}
	const locks = Array.from(micLockSources.values());
	currentSnapshot = {
		effectiveDuckFactor,
		activeDuckings: entries,
		isMicLocked: locks.length > 0,
		micLockSources: locks,
	};
	return currentSnapshot;
}

function emitSnapshot(): void {
	const snapshot = rebuildSnapshot();
	for (const listener of listeners) {
		try {
			listener(snapshot);
		} catch (err: unknown) {
			logger.warn("[ambientAudioDuckingBus] Listener threw error:", err);
		}
	}
}

export function getAmbientDuckingSnapshot(): AmbientDuckingSnapshot {
	return currentSnapshot;
}

export function subscribeAmbientDucking(listener: AmbientDuckingListener): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

/**
 * Temporarily reduces ambient music volume for a priority clinic audio cue
 * (`chime`, `phone_call`, or `assistant_tts`) and guarantees recovery via TTL safety timer.
 */
export function beginDucking(
	source: AmbientDuckingSource,
	factor = 0.2,
	ttlMs = 4000,
): () => void {
	const existing = activeDuckings.get(source);
	if (existing?.timer !== null && existing?.timer !== undefined) {
		clearTimeout(existing.timer);
	}

	const clampedFactor = clampDuckFactor(factor);
	const nowMs = Date.now();
	const hasValidTtl = Number.isFinite(ttlMs) && ttlMs > 0;
	const expiresAtMs = hasValidTtl ? nowMs + ttlMs : null;

	const entry: AmbientDuckingEntry = {
		source,
		factor: clampedFactor,
		startedAtMs: nowMs,
		expiresAtMs,
	};

	const timer = hasValidTtl
		? setTimeout(() => {
				const current = activeDuckings.get(source);
				if (current && current.entry.startedAtMs === nowMs) {
					activeDuckings.delete(source);
					emitSnapshot();
				}
			}, ttlMs)
		: null;

	if (timer !== null) {
		unrefTimerIfSupported(timer);
	}

	activeDuckings.set(source, { entry, timer });
	emitSnapshot();

	return () => {
		const current = activeDuckings.get(source);
		if (current && current.entry.startedAtMs === nowMs) {
			endDucking(source);
		}
	};
}

export function notifyAmbientAudioDucking(
	source: AmbientDuckingSource,
	factor = 0.2,
	ttlMs = 2500,
): () => void {
	return beginDucking(source, factor, ttlMs);
}

export function endDucking(source: AmbientDuckingSource): void {
	const existing = activeDuckings.get(source);
	if (!existing) return;
	if (existing.timer !== null) {
		clearTimeout(existing.timer);
	}
	activeDuckings.delete(source);
	emitSnapshot();
}

/**
 * Engages or releases immediate mute/pause lock when clinician dictation mic is active.
 */
export function setMicMuteLock(source: AmbientMicLockSource, locked: boolean): void {
	const hadLock = micLockSources.has(source);
	if (locked && !hadLock) {
		micLockSources.add(source);
		emitSnapshot();
	} else if (!locked && hadLock) {
		micLockSources.delete(source);
		emitSnapshot();
	}
}

export function resetAmbientDuckingBus(): void {
	for (const record of activeDuckings.values()) {
		if (record.timer !== null) {
			clearTimeout(record.timer);
		}
	}
	activeDuckings.clear();
	micLockSources.clear();
	emitSnapshot();
}
