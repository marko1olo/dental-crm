import { logger } from "../../../utils/logger";
import { resolveActiveOfflineOrgScope } from "../../../lib/orgScope";
import { countPendingOfflineMutations } from "./syncStorageBridge";
import { onClinicEvent } from "../../../lib/clinicEventBus";

export interface SyncNetworkWatcherOptions {
	readonly debounceMs?: number | undefined;
	readonly baseBackoffMs?: number | undefined;
	readonly maxBackoffMs?: number | undefined;
	readonly stormWindowMs?: number | undefined;
	readonly jitterRatio?: number | undefined;
	readonly randomFn?: (() => number) | undefined;
	readonly nowFn?: (() => number) | undefined;
}

const DEFAULT_DEBOUNCE_MS = 150;
const DEFAULT_BASE_BACKOFF_MS = 500;
const DEFAULT_MAX_BACKOFF_MS = 30_000;
const DEFAULT_STORM_WINDOW_MS = 10_000;
const DEFAULT_JITTER_RATIO = 0.25;

function unrefTimer(timer: ReturnType<typeof setTimeout> | ReturnType<typeof setInterval>): void {
	if (typeof timer === "object" && timer !== null && "unref" in timer && typeof timer.unref === "function") {
		timer.unref();
	}
}

export class SyncNetworkWatcher {
	private autoDrainIntervalId: ReturnType<typeof setInterval> | null = null;
	private pendingTriggerTimer: ReturnType<typeof setTimeout> | null = null;
	private isListening = false;
	private cleanupFn: (() => void) | null = null;
	private backoffAttempt = 0;
	private lastEventMs = 0;
	private readonly debounceMs: number;
	private readonly baseBackoffMs: number;
	private readonly maxBackoffMs: number;
	private readonly stormWindowMs: number;
	private readonly jitterRatio: number;
	private readonly randomFn: () => number;
	private readonly nowFn: () => number;

	constructor(options: SyncNetworkWatcherOptions = {}) {
		this.debounceMs = Math.max(0, options.debounceMs ?? DEFAULT_DEBOUNCE_MS);
		this.baseBackoffMs = Math.max(10, options.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS);
		this.maxBackoffMs = Math.max(this.baseBackoffMs, options.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS);
		this.stormWindowMs = Math.max(100, options.stormWindowMs ?? DEFAULT_STORM_WINDOW_MS);
		this.jitterRatio = Math.min(0.5, Math.max(0, options.jitterRatio ?? DEFAULT_JITTER_RATIO));
		this.randomFn = options.randomFn ?? Math.random;
		this.nowFn = options.nowFn ?? Date.now;
	}

	private clearPendingTriggerTimer(): void {
		if (this.pendingTriggerTimer !== null) {
			clearTimeout(this.pendingTriggerTimer);
			this.pendingTriggerTimer = null;
		}
	}

	private computeTriggerDelayMs(): number {
		const now = this.nowFn();
		const withinStorm = this.lastEventMs > 0 && (now - this.lastEventMs) < this.stormWindowMs;
		this.lastEventMs = now;
		if (!withinStorm) {
			this.backoffAttempt = 0;
			return this.debounceMs;
		}
		this.backoffAttempt = Math.min(this.backoffAttempt + 1, 10);
		const expDelay = Math.min(this.maxBackoffMs, this.baseBackoffMs * Math.pow(2, this.backoffAttempt - 1));
		const jitterFactor = 1 + (this.randomFn() * 2 - 1) * this.jitterRatio;
		return Math.min(this.maxBackoffMs, Math.max(this.debounceMs, Math.round(expDelay * jitterFactor)));
	}

	public startHeartbeat(intervalMs: number, onDrain: () => Promise<void>, isDraining: () => boolean): void {
		if (typeof window === "undefined" || this.autoDrainIntervalId) return;
		this.autoDrainIntervalId = setInterval(() => {
			if (typeof navigator !== "undefined" && navigator.onLine === false) return;
			if (typeof document !== "undefined" && document.hidden) return;
			if (isDraining()) return;
			void (async () => {
				try {
					const pendingCount = await countPendingOfflineMutations({
						organizationId: resolveActiveOfflineOrgScope(),
					});
					if (pendingCount > 0 && !isDraining()) {
						logger.info(`[OfflineSyncService] Heartbeat auto-draining ${pendingCount} pending mutations`);
						await onDrain();
					}
				} catch (err) {
					logger.debug("[OfflineSyncService] Heartbeat auto-drain check encountered error:", err);
				}
			})();
		}, intervalMs);
		unrefTimer(this.autoDrainIntervalId);
	}

	public stopHeartbeat(): void {
		if (this.autoDrainIntervalId) {
			clearInterval(this.autoDrainIntervalId);
			this.autoDrainIntervalId = null;
		}
	}

	public initLifecycle(onDrain: () => Promise<void>, isDraining: () => boolean): () => void {
		if (this.isListening || typeof window === "undefined") return () => {};
		this.isListening = true;

		const runTrigger = () => {
			if (typeof navigator !== "undefined" && navigator.onLine === false) return;
			if (isDraining()) return;
			void (async () => {
				try {
					const pendingCount = await countPendingOfflineMutations({
						organizationId: resolveActiveOfflineOrgScope(),
					});
					if (pendingCount > 0 && !isDraining()) {
						logger.info(`[OfflineSyncService] Auto-draining ${pendingCount} pending mutations on restore`);
						await onDrain();
						this.backoffAttempt = 0;
					}
				} catch (err) {
					logger.warn("[OfflineSyncService] Auto-drain on visibility restore failed", err);
				}
			})();
		};

		const scheduleTrigger = () => {
			if (typeof navigator !== "undefined" && navigator.onLine === false) return;
			if (isDraining()) return;
			if (this.pendingTriggerTimer !== null) {
				// Coalesce burst/flapping events into the single scheduled timer instead of spawning duplicates.
				return;
			}
			const delayMs = this.computeTriggerDelayMs();
			this.pendingTriggerTimer = setTimeout(() => {
				this.pendingTriggerTimer = null;
				runTrigger();
			}, delayMs);
			unrefTimer(this.pendingTriggerTimer);
		};

		const onOffline = () => {
			this.clearPendingTriggerTimer();
			const now = this.nowFn();
			if (this.lastEventMs > 0 && (now - this.lastEventMs) < this.stormWindowMs) {
				this.backoffAttempt = Math.min(this.backoffAttempt + 1, 10);
			}
			this.lastEventMs = now;
		};

		const onVis = () => { if (typeof document !== "undefined" && document.visibilityState === "visible") scheduleTrigger(); };
		if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
			document.addEventListener("visibilitychange", onVis);
		}
		if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
			window.addEventListener("focus", scheduleTrigger);
			window.addEventListener("online", scheduleTrigger);
			window.addEventListener("offline", onOffline);
		}
		const unsubNetworkOnline = onClinicEvent("desktop:network-online", scheduleTrigger);
		const onSwMessage = (event: MessageEvent) => {
			const data: unknown = event.data;
			if (
				typeof data === "object" &&
				data !== null &&
				Reflect.get(data, "type") === "DENTE_BACKGROUND_SYNC_TRIGGER"
			) {
				const tag = Reflect.get(data, "tag");
				if (tag === "dente-offline-sync" || tag === "dente-outbox-sync") {
					scheduleTrigger();
				}
			}
		};
		const swContainer =
			typeof navigator !== "undefined" && "serviceWorker" in navigator
				? navigator.serviceWorker
				: null;
		if (swContainer && typeof swContainer.addEventListener === "function") {
			swContainer.addEventListener("message", onSwMessage);
		}
		this.startHeartbeat(15000, onDrain, isDraining);

		this.cleanupFn = () => {
			this.isListening = false;
			this.clearPendingTriggerTimer();
			this.backoffAttempt = 0;
			this.lastEventMs = 0;
			this.stopHeartbeat();
			if (typeof document !== "undefined" && typeof document.removeEventListener === "function") {
				document.removeEventListener("visibilitychange", onVis);
			}
			if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
				window.removeEventListener("focus", scheduleTrigger);
				window.removeEventListener("online", scheduleTrigger);
				window.removeEventListener("offline", onOffline);
			}
			if (swContainer && typeof swContainer.removeEventListener === "function") {
				swContainer.removeEventListener("message", onSwMessage);
			}
			unsubNetworkOnline();
		};
		return this.cleanupFn;
	}

	public cleanup(): void {
		if (this.cleanupFn) { this.cleanupFn(); this.cleanupFn = null; }
	}

	public async isBatterySaver(): Promise<boolean> {
		if (typeof navigator === "undefined") return false;
		const nav: Navigator & {
			getBattery?: () => Promise<{ level?: number; charging?: boolean }>;
		} = navigator;
		if (typeof nav.getBattery !== "function") return false;
		try {
			const b = await nav.getBattery();
			return !b?.charging && (b?.level ?? 1.0) <= 0.15;
		} catch (batteryErr) {
			logger.debug("[OfflineSyncService] Battery inspection unavailable:", batteryErr);
			return false;
		}
	}
}
