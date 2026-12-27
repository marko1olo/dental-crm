/**
 * dictationTabLock.ts — Single-owner microphone arbitration across BOTH:
 *   1. Multiple voice surfaces in the same tab (HUD / Drawer / AmbientVisitBar / Stenographer)
 *   2. Multiple browser tabs (including tabs opened AFTER recording already started!)
 *      via `localStorage` lease + heartbeat + TTL + `storage` events + `BroadcastChannel`
 *      + `pagehide`/`beforeunload` release.
 *
 * Semantics (clinical safety — zero dual-mic echo into Gemini Live BiDi):
 *   - While Tab A holds an active non-expired lease (TTL = 15s, heartbeat every 5s),
 *     a newly opened Tab B sees the live lease immediately and CANNOT hijack or double-stream.
 *   - If Tab A dies/crashes/reloads without calling release(), once `now >= expiresAt`,
 *     Tab B takes over cleanly.
 *   - Same-tab widgets switch ownership smoothly (previous widget yields `"same_tab"`).
 */

import { logger } from "../../../utils/logger";

export const DICTATION_LOCK_CHANNEL_NAME = "dente_voice_dictation_lock_v1";
export const DICTATION_LOCK_STORAGE_KEY = "dente_voice_dictation_lease_v1";
export const DEFAULT_DICTATION_LEASE_TTL_MS = 15_000;
export const DEFAULT_DICTATION_HEARTBEAT_MS = 5_000;

export interface DictationLockLease {
	readonly tabId: string;
	readonly ownerId: string;
	readonly claimedAtMs: number;
	readonly expiresAtMs: number;
}

export interface DictationLockMessage {
	readonly type: "claim" | "release";
	readonly tabId: string;
	readonly ownerId: string;
	readonly ts: number;
}

export interface BroadcastChannelLike {
	onmessage: ((event: { readonly data: unknown }) => void) | null;
	postMessage(message: unknown): void;
	close(): void;
}

export interface StorageLike {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
}

export type DictationYieldReason = "other_tab" | "same_tab";

export interface DictationClaimResult {
	readonly acquired: boolean;
	readonly reason?: "other_tab_active" | undefined;
	readonly holderTabId?: string | undefined;
}

interface ActiveLocalOwner {
	readonly ownerId: string;
	readonly onYield: (reason: DictationYieldReason) => void;
}

function isLockMessage(value: unknown): value is DictationLockMessage {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	const msgType = Reflect.get(value, "type");
	const tabId = Reflect.get(value, "tabId");
	const ownerId = Reflect.get(value, "ownerId");
	return (
		(msgType === "claim" || msgType === "release") &&
		typeof tabId === "string" &&
		typeof ownerId === "string"
	);
}

function parseLease(raw: string | null): DictationLockLease | null {
	if (!raw) return null;
	try {
		const parsed: unknown = JSON.parse(raw);
		if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
		const tabId = Reflect.get(parsed, "tabId");
		const ownerId = Reflect.get(parsed, "ownerId");
		const claimedAtMs = Reflect.get(parsed, "claimedAtMs");
		const expiresAtMs = Reflect.get(parsed, "expiresAtMs");
		if (
			typeof tabId !== "string" ||
			typeof ownerId !== "string" ||
			typeof claimedAtMs !== "number" ||
			!Number.isFinite(claimedAtMs) ||
			typeof expiresAtMs !== "number" ||
			!Number.isFinite(expiresAtMs)
		) {
			return null;
		}
		return { tabId, ownerId, claimedAtMs, expiresAtMs };
	} catch (err: unknown) {
		logger.debug("[DictationTabLock] Ignoring malformed lease entry:", err);
		return null;
	}
}

function getDefaultStorage(): StorageLike | null {
	try {
		if (typeof window !== "undefined" && window.localStorage) {
			return window.localStorage;
		}
		if (typeof globalThis !== "undefined" && "localStorage" in globalThis && globalThis.localStorage) {
			return globalThis.localStorage;
		}
	} catch (err: unknown) {
		logger.debug("[DictationTabLock] localStorage unavailable:", err);
	}
	return null;
}

function unrefTimerIfSupported(timer: ReturnType<typeof setInterval>): void {
	if (
		typeof timer === "object" &&
		timer !== null &&
		"unref" in timer &&
		typeof timer.unref === "function"
	) {
		timer.unref();
	}
}

export class DictationTabLockCoordinator {
	private readonly channelName: string;
	private readonly storageKey: string;
	private readonly tabId: string;
	private readonly leaseTtlMs: number;
	private readonly heartbeatMs: number;
	private readonly nowFn: () => number;
	private readonly getStorage: () => StorageLike | null;
	private readonly createChannel: ((name: string) => BroadcastChannelLike | null) | undefined;
	private channel: BroadcastChannelLike | null = null;
	private activeOwner: ActiveLocalOwner | null = null;
	private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
	private unloadHooksRegistered = false;

	constructor(options?: {
		readonly channelName?: string | undefined;
		readonly storageKey?: string | undefined;
		readonly tabId?: string | undefined;
		readonly leaseTtlMs?: number | undefined;
		readonly heartbeatMs?: number | undefined;
		readonly nowFn?: (() => number) | undefined;
		readonly storage?: StorageLike | null | undefined;
		readonly createChannel?: ((name: string) => BroadcastChannelLike | null) | undefined;
	}) {
		this.channelName = options?.channelName ?? DICTATION_LOCK_CHANNEL_NAME;
		this.storageKey = options?.storageKey ?? DICTATION_LOCK_STORAGE_KEY;
		this.tabId =
			options?.tabId ??
			(typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
				? crypto.randomUUID()
				: `tab_${Date.now()}_${Math.floor(Math.random() * 1_000_000)}`);
		this.leaseTtlMs = options?.leaseTtlMs ?? DEFAULT_DICTATION_LEASE_TTL_MS;
		this.heartbeatMs = options?.heartbeatMs ?? DEFAULT_DICTATION_HEARTBEAT_MS;
		this.nowFn = options?.nowFn ?? (() => Date.now());
		this.getStorage =
			options?.storage !== undefined ? () => options.storage ?? null : getDefaultStorage;
		this.createChannel = options?.createChannel;
	}

	private readonly handleUnload = (): void => {
		if (this.activeOwner) {
			this.release(this.activeOwner.ownerId);
		}
		this.cleanupIdleResources();
	};

	private readonly handleStorageEvent = (event: StorageEvent): void => {
		if (event.key !== this.storageKey) return;
		if (!this.activeOwner) return;
		const lease = parseLease(event.newValue);
		if (!lease) return;
		if (lease.tabId !== this.tabId && lease.expiresAtMs > this.nowFn()) {
			const previous = this.activeOwner;
			this.activeOwner = null;
			this.stopHeartbeat();
			this.cleanupIdleResources();
			try {
				previous.onYield("other_tab");
			} catch (err: unknown) {
				logger.warn("[DictationTabLock] Yield handler failed on storage event:", err);
			}
		}
	};

	private readCurrentLease(): DictationLockLease | null {
		const storage = this.getStorage();
		if (!storage) return null;
		try {
			return parseLease(storage.getItem(this.storageKey));
		} catch (err: unknown) {
			logger.debug("[DictationTabLock] Failed reading lease:", err);
			return null;
		}
	}

	private writeLease(ownerId: string): void {
		const storage = this.getStorage();
		if (!storage) return;
		const now = this.nowFn();
		const lease: DictationLockLease = {
			tabId: this.tabId,
			ownerId,
			claimedAtMs: now,
			expiresAtMs: now + this.leaseTtlMs,
		};
		try {
			storage.setItem(this.storageKey, JSON.stringify(lease));
		} catch (err: unknown) {
			logger.warn("[DictationTabLock] Failed writing lease:", err);
		}
	}

	private removeLeaseIfOwnedByMe(ownerId: string): void {
		const storage = this.getStorage();
		if (!storage) return;
		const existing = this.readCurrentLease();
		if (!existing || existing.tabId !== this.tabId || existing.ownerId !== ownerId) return;
		try {
			storage.removeItem(this.storageKey);
		} catch (err: unknown) {
			logger.debug("[DictationTabLock] Failed removing lease:", err);
		}
	}

	private startHeartbeat(): void {
		this.stopHeartbeat();
		if (this.heartbeatMs <= 0) return;
		this.heartbeatTimer = setInterval(() => {
			if (!this.activeOwner) {
				this.stopHeartbeat();
				return;
			}
			const existing = this.readCurrentLease();
			if (existing && existing.tabId !== this.tabId && existing.expiresAtMs > this.nowFn()) {
				const previous = this.activeOwner;
				this.activeOwner = null;
				this.stopHeartbeat();
				this.cleanupIdleResources();
				try {
					previous.onYield("other_tab");
				} catch (err: unknown) {
					logger.warn("[DictationTabLock] Yield handler failed on heartbeat:", err);
				}
				return;
			}
			this.writeLease(this.activeOwner.ownerId);
		}, this.heartbeatMs);
		unrefTimerIfSupported(this.heartbeatTimer);
	}

	private stopHeartbeat(): void {
		if (this.heartbeatTimer !== null) {
			clearInterval(this.heartbeatTimer);
			this.heartbeatTimer = null;
		}
	}

	private ensureListenersAndChannel(): BroadcastChannelLike | null {
		if (
			!this.unloadHooksRegistered &&
			typeof window !== "undefined" &&
			typeof window.addEventListener === "function"
		) {
			this.unloadHooksRegistered = true;
			window.addEventListener("pagehide", this.handleUnload);
			window.addEventListener("beforeunload", this.handleUnload);
			window.addEventListener("storage", this.handleStorageEvent);
		}

		if (this.channel) return this.channel;
		let created: BroadcastChannelLike | null = null;
		if (this.createChannel) {
			created = this.createChannel(this.channelName);
		} else if (typeof BroadcastChannel === "function") {
			try {
				created = new BroadcastChannel(this.channelName);
			} catch (err: unknown) {
				logger.warn("[DictationTabLock] BroadcastChannel unavailable:", err);
				return null;
			}
		}
		if (!created) return null;

		created.onmessage = (event) => {
			if (!isLockMessage(event.data)) return;
			if (event.data.tabId === this.tabId) return;
			if (event.data.type === "claim" && this.activeOwner) {
				const lease = this.readCurrentLease();
				if (lease && lease.tabId === event.data.tabId && lease.expiresAtMs > this.nowFn()) {
					const previous = this.activeOwner;
					this.activeOwner = null;
					this.stopHeartbeat();
					this.cleanupIdleResources();
					try {
						previous.onYield("other_tab");
					} catch (err: unknown) {
						logger.warn("[DictationTabLock] Yield handler failed:", err);
					}
				}
			}
		};

		this.channel = created;
		return this.channel;
	}

	private cleanupIdleResources(): void {
		if (this.activeOwner) return;
		this.stopHeartbeat();
		if (this.channel) {
			try {
				this.channel.onmessage = null;
				this.channel.close();
			} catch (err: unknown) {
				logger.debug("[DictationTabLock] BroadcastChannel close skipped:", err);
			}
			this.channel = null;
		}
		if (
			this.unloadHooksRegistered &&
			typeof window !== "undefined" &&
			typeof window.removeEventListener === "function"
		) {
			window.removeEventListener("pagehide", this.handleUnload);
			window.removeEventListener("beforeunload", this.handleUnload);
			window.removeEventListener("storage", this.handleStorageEvent);
			this.unloadHooksRegistered = false;
		}
	}

	/**
	 * Attempts to claim microphone ownership.
	 * Rejects if another browser tab currently holds an unexpired lease (handles late-opened tabs!).
	 * Allows takeover once the other tab releases or its lease TTL expires after a crash/F5.
	 */
	claim(ownerId: string, onYield: (reason: DictationYieldReason) => void): DictationClaimResult {
		const now = this.nowFn();
		const existingLease = this.readCurrentLease();
		if (
			existingLease &&
			existingLease.tabId !== this.tabId &&
			existingLease.expiresAtMs > now
		) {
			return {
				acquired: false,
				reason: "other_tab_active",
				holderTabId: existingLease.tabId,
			};
		}

		if (this.activeOwner && this.activeOwner.ownerId !== ownerId) {
			const previous = this.activeOwner;
			this.activeOwner = null;
			try {
				previous.onYield("same_tab");
			} catch (err: unknown) {
				logger.warn("[DictationTabLock] Same-tab yield handler failed:", err);
			}
		}

		this.writeLease(ownerId);
		const verifyLease = this.readCurrentLease();
		if (
			verifyLease &&
			verifyLease.tabId !== this.tabId &&
			verifyLease.expiresAtMs > now
		) {
			return {
				acquired: false,
				reason: "other_tab_active",
				holderTabId: verifyLease.tabId,
			};
		}

		this.activeOwner = { ownerId, onYield };
		this.startHeartbeat();
		const channel = this.ensureListenersAndChannel();
		if (channel) {
			const message: DictationLockMessage = {
				type: "claim",
				tabId: this.tabId,
				ownerId,
				ts: now,
			};
			try {
				channel.postMessage(message);
			} catch (err: unknown) {
				logger.warn("[DictationTabLock] Failed to broadcast claim:", err);
			}
		}
		return { acquired: true };
	}

	release(ownerId: string): void {
		if (!this.activeOwner || this.activeOwner.ownerId !== ownerId) return;
		const ch = this.channel;
		this.activeOwner = null;
		this.stopHeartbeat();
		this.removeLeaseIfOwnedByMe(ownerId);
		if (ch) {
			const message: DictationLockMessage = {
				type: "release",
				tabId: this.tabId,
				ownerId,
				ts: this.nowFn(),
			};
			try {
				ch.postMessage(message);
			} catch (err: unknown) {
				logger.debug("[DictationTabLock] Release broadcast skipped:", err);
			}
		}
		this.cleanupIdleResources();
	}

	getActiveOwnerId(): string | null {
		return this.activeOwner?.ownerId ?? null;
	}

	reset(): void {
		if (this.activeOwner) {
			this.removeLeaseIfOwnedByMe(this.activeOwner.ownerId);
		}
		this.activeOwner = null;
		this.cleanupIdleResources();
	}
}

export const globalDictationTabLock = new DictationTabLockCoordinator();
