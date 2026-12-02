/**
 * Bounded Map with TTL and optional byte-budget eviction (LRU/FIFO).
 * Prevents unbounded memory growth in stateless edge relay instances.
 */

export interface BoundedTtlMapOptions<V, K = unknown> {
	readonly maxEntries: number;
	readonly ttlMs?: number | undefined;
	readonly maxBytes?: number | undefined;
	readonly sizeOf?: ((value: V) => number) | undefined;
	readonly touchOnGet?: boolean | undefined;
	readonly onEvict?: ((key: K, value: V, reason: "ttl" | "capacity" | "bytes" | "clear") => void) | undefined;
}

interface EntryWrapper<V> {
	readonly value: V;
	readonly expiresAt: number;
	readonly bytes: number;
}

export class BoundedTtlMap<K, V> {
	private readonly store = new Map<K, EntryWrapper<V>>();
	private readonly maxEntries: number;
	private readonly ttlMs: number | undefined;
	private readonly maxBytes: number | undefined;
	private readonly sizeOf: ((value: V) => number) | undefined;
	private readonly touchOnGet: boolean;
	private readonly onEvict:
		| ((key: K, value: V, reason: "ttl" | "capacity" | "bytes" | "clear") => void)
		| undefined;
	private totalBytes = 0;
	private hasExpiringEntries = false;
	private nextExpirationCheckAt = Number.POSITIVE_INFINITY;

	constructor(options: BoundedTtlMapOptions<V, K>) {
		this.maxEntries = Math.max(1, Math.floor(options.maxEntries));
		this.ttlMs = options.ttlMs !== undefined && options.ttlMs > 0 ? options.ttlMs : undefined;
		this.maxBytes =
			options.maxBytes !== undefined && options.maxBytes > 0 ? options.maxBytes : undefined;
		this.sizeOf = options.sizeOf;
		this.touchOnGet = options.touchOnGet ?? true;
		this.onEvict = options.onEvict;
	}

	public get size(): number {
		this.pruneExpired();
		return this.store.size;
	}

	public get currentBytes(): number {
		return this.totalBytes;
	}

	public has(key: K): boolean {
		return this.get(key) !== undefined;
	}

	public get(key: K): V | undefined {
		const entry = this.store.get(key);
		if (!entry) return undefined;
		if (entry.expiresAt > 0 && Date.now() >= entry.expiresAt) {
			this.deleteEntry(key, entry, "ttl");
			return undefined;
		}
		if (this.touchOnGet) {
			this.store.delete(key);
			this.store.set(key, entry);
		}
		return entry.value;
	}

	public set(key: K, value: V, customTtlMs?: number): this {
		const existing = this.store.get(key);
		if (existing) {
			this.totalBytes = Math.max(0, this.totalBytes - existing.bytes);
			this.store.delete(key);
		}

		const effectiveTtl = customTtlMs !== undefined ? customTtlMs : this.ttlMs;
		const expiresAt = effectiveTtl !== undefined && effectiveTtl > 0 ? Date.now() + effectiveTtl : 0;
		const bytes = this.sizeOf ? Math.max(0, this.sizeOf(value)) : 0;

		if (this.maxBytes !== undefined && bytes > this.maxBytes) {
			this.onEvict?.(key, value, "bytes");
			return this;
		}

		this.pruneExpired();

		while (this.store.size >= this.maxEntries) {
			const oldestKey = this.store.keys().next();
			if (oldestKey.done) break;
			const oldest = this.store.get(oldestKey.value);
			if (oldest) {
				this.deleteEntry(oldestKey.value, oldest, "capacity");
			}
		}

		if (this.maxBytes !== undefined) {
			while (this.totalBytes + bytes > this.maxBytes && this.store.size > 0) {
				const oldestKey = this.store.keys().next();
				if (oldestKey.done) break;
				const oldest = this.store.get(oldestKey.value);
				if (oldest) {
					this.deleteEntry(oldestKey.value, oldest, "bytes");
				}
			}
		}

		this.store.set(key, { value, expiresAt, bytes });
		this.totalBytes += bytes;
		if (expiresAt > 0) {
			this.hasExpiringEntries = true;
			if (expiresAt < this.nextExpirationCheckAt) {
				this.nextExpirationCheckAt = expiresAt;
			}
		}
		return this;
	}

	public delete(key: K): boolean {
		const entry = this.store.get(key);
		if (!entry) return false;
		this.totalBytes = Math.max(0, this.totalBytes - entry.bytes);
		return this.store.delete(key);
	}

	public clear(): void {
		if (this.onEvict) {
			for (const [k, entry] of this.store.entries()) {
				this.onEvict(k, entry.value, "clear");
			}
		}
		this.store.clear();
		this.totalBytes = 0;
		this.hasExpiringEntries = false;
		this.nextExpirationCheckAt = Number.POSITIVE_INFINITY;
	}

	public pruneExpired(now = Date.now()): number {
		if (
			this.store.size === 0 ||
			!this.hasExpiringEntries ||
			now < this.nextExpirationCheckAt
		) {
			return 0;
		}
		let removed = 0;
		let nextMinExpiry = Number.POSITIVE_INFINITY;
		let stillHasExpiring = false;
		for (const [k, entry] of this.store.entries()) {
			if (entry.expiresAt > 0) {
				if (now >= entry.expiresAt) {
					this.deleteEntry(k, entry, "ttl");
					removed++;
				} else {
					stillHasExpiring = true;
					if (entry.expiresAt < nextMinExpiry) {
						nextMinExpiry = entry.expiresAt;
					}
				}
			}
		}
		this.hasExpiringEntries = stillHasExpiring;
		this.nextExpirationCheckAt = nextMinExpiry;
		return removed;
	}

	public values(): V[] {
		this.pruneExpired();
		const out: V[] = [];
		for (const entry of this.store.values()) {
			out.push(entry.value);
		}
		return out;
	}

	public entries(): Array<[K, V]> {
		this.pruneExpired();
		const out: Array<[K, V]> = [];
		for (const [k, entry] of this.store.entries()) {
			out.push([k, entry.value]);
		}
		return out;
	}

	private deleteEntry(
		key: K,
		entry: EntryWrapper<V>,
		reason: "ttl" | "capacity" | "bytes" | "clear",
	): void {
		this.store.delete(key);
		this.totalBytes = Math.max(0, this.totalBytes - entry.bytes);
		this.onEvict?.(key, entry.value, reason);
	}
}
