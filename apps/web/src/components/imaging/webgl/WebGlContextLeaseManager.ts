/**
 * WebGlContextLeaseManager — Enforces strictly <= 1 active 3D/CBCT WebGL context
 * (Mandate 8c / Low-Spec 4 GB RAM & Celeron iGPU protection).
 *
 * When a new 3D viewport (Three.js STL/PLY/OBJ or WebGL2 CBCT MPR/3D) requests a GPU
 * context lease while another lease is active, the oldest active context is evicted
 * and disposed deterministically BEFORE the new WebGL context is allocated.
 */

import { clientLogger } from "../../../services/logging/clientLogger.js";

export type WebGlLeaseKind = "dental3d" | "cbct-volume" | "cbct-mpr" | "webgl";

interface ActiveLeaseEntry {
	readonly ownerId: string;
	readonly kind: WebGlLeaseKind;
	readonly onEvict: () => void;
	readonly acquiredAt: number;
}

export class WebGlContextLeaseManager {
	private readonly maxActiveContexts: number;
	private readonly activeLeases = new Map<string, ActiveLeaseEntry>();
	private readonly purgeHooks = new Set<() => void>();
	private evictedCount = 0;

	constructor(maxActiveContexts = 1) {
		this.maxActiveContexts = Math.max(1, Math.trunc(maxActiveContexts));
	}

	/**
	 * Registers an optional GPU/DICOM cache purge hook invoked whenever a lease is evicted.
	 */
	public registerPurgeHook(hook: () => void): () => void {
		this.purgeHooks.add(hook);
		return () => {
			this.purgeHooks.delete(hook);
		};
	}

	/**
	 * Acquires a WebGL context lease for `ownerId`. If capacity (`max = 1`) is full,
	 * the oldest active lease is evicted via its `onEvict` callback first.
	 * Returns an idempotent `release()` disposer for clean unmount.
	 */
	public acquireLease(
		ownerId: string,
		onEvict: () => void,
		kind: WebGlLeaseKind = "webgl",
	): () => void {
		if (this.activeLeases.has(ownerId)) {
			this.activeLeases.delete(ownerId);
			this.activeLeases.set(ownerId, {
				ownerId,
				kind,
				onEvict,
				acquiredAt: Date.now(),
			});
			return () => {
				this.releaseLease(ownerId);
			};
		}

		while (this.activeLeases.size >= this.maxActiveContexts) {
			const oldest = this.activeLeases.values().next().value;
			if (!oldest) break;
			this.activeLeases.delete(oldest.ownerId);
			this.evictedCount += 1;
			try {
				oldest.onEvict();
			} catch (err) {
				clientLogger.warn("[WebGlContextLeaseManager] Eviction callback failed during acquireLease", err);
			}
			for (const hook of this.purgeHooks) {
				try {
					hook();
				} catch (err) {
					clientLogger.warn("[WebGlContextLeaseManager] Purge hook failed during acquireLease", err);
				}
			}
		}

		this.activeLeases.set(ownerId, {
			ownerId,
			kind,
			onEvict,
			acquiredAt: Date.now(),
		});

		return () => {
			this.releaseLease(ownerId);
		};
	}

	/**
	 * Releases a lease on normal unmount without invoking `onEvict`.
	 */
	public releaseLease(ownerId: string): void {
		this.activeLeases.delete(ownerId);
	}

	/**
	 * Force-evicts all currently active WebGL context leases.
	 */
	public evictAll(): number {
		let evicted = 0;
		const entries = Array.from(this.activeLeases.values());
		this.activeLeases.clear();
		for (const entry of entries) {
			evicted += 1;
			this.evictedCount += 1;
			try {
				entry.onEvict();
			} catch (err) {
				clientLogger.warn("[WebGlContextLeaseManager] Eviction callback failed during evictAll", err);
			}
		}
		for (const hook of this.purgeHooks) {
			try {
				hook();
			} catch (err) {
				clientLogger.warn("[WebGlContextLeaseManager] Purge hook failed during evictAll", err);
			}
		}
		return evicted;
	}

	public hasLease(ownerId: string): boolean {
		return this.activeLeases.has(ownerId);
	}

	public getActiveCount(): number {
		return this.activeLeases.size;
	}

	public getActiveLeaseIds(): string[] {
		return Array.from(this.activeLeases.keys());
	}

	public getMaxActiveContexts(): number {
		return this.maxActiveContexts;
	}

	public getEvictedCount(): number {
		return this.evictedCount;
	}

	public _resetForTests(): void {
		this.activeLeases.clear();
		this.purgeHooks.clear();
		this.evictedCount = 0;
	}
}

export const webGlContextLeaseManager = new WebGlContextLeaseManager(1);
