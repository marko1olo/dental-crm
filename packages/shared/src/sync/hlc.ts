/**
 * hlc.ts — DENTE CRM Unified Hybrid Logical Clock (HLC) SSOT (SYNC-5).
 *
 * Guarantees monotonic causal ordering across offline workstations/tablets even
 * when a client device clock is severely skewed (e.g., +3 days into the future).
 * Any incoming client timestamp beyond `serverNowMs + HLC_MAX_DRIFT_MS` (60s)
 * is clamped and marked `wasClamped = true` so corrupted clocks never hijack LWW.
 */

export const HLC_MAX_DRIFT_MS = 60_000;
export const SERVER_TIME_HEADER = "x-server-time-ms";
export const HLC_CLIENT_TIME_HEADER = "x-hlc-timestamp";

export interface HlcTimestamp {
	readonly physicalMs: number;
	readonly logical: number;
	readonly nodeId: string;
}

export interface HlcClampResult {
	/** Clamped physical timestamp (never exceeds `serverNowMs` if drift > maxDriftMs). */
	readonly clampedMs: number;
	/** Precedence timestamp for LWW comparisons: drifted future clocks yield to honest recent edits. */
	readonly effectiveLwwMs: number;
	readonly clampedIso: string;
	readonly driftMs: number;
	readonly wasClamped: boolean;
}

/**
 * Clamps a client-supplied millisecond timestamp against authoritative server time.
 * - Valid past/offline timestamps (`clientMs <= serverNowMs + maxDriftMs`) are preserved untouched.
 * - Future-drifted timestamps (`clientMs > serverNowMs + maxDriftMs`) are clamped to `serverNowMs`
 *   and assigned `effectiveLwwMs = max(0, serverNowMs - maxDriftMs)` so a +3-day skewed tablet
 *   cannot hijack LWW from devices operating on true clinic time.
 */
export function clampClientTimestampWithHlc(
	clientMs: number,
	serverNowMs: number = Date.now(),
	maxDriftMs: number = HLC_MAX_DRIFT_MS,
): HlcClampResult {
	const safeServerMs =
		Number.isFinite(serverNowMs) && serverNowMs >= 0 ? Math.floor(serverNowMs) : Date.now();
	const safeMaxDrift =
		Number.isFinite(maxDriftMs) && maxDriftMs >= 0 ? Math.floor(maxDriftMs) : HLC_MAX_DRIFT_MS;

	if (!Number.isFinite(clientMs) || clientMs <= 0) {
		return {
			clampedMs: 0,
			effectiveLwwMs: 0,
			clampedIso: new Date(0).toISOString(),
			driftMs: -safeServerMs,
			wasClamped: false,
		};
	}

	const safeClientMs = Math.floor(clientMs);
	const driftMs = safeClientMs - safeServerMs;

	if (driftMs > safeMaxDrift) {
		const clampedMs = safeServerMs;
		const effectiveLwwMs = Math.max(0, safeServerMs - safeMaxDrift);
		return {
			clampedMs,
			effectiveLwwMs,
			clampedIso: new Date(clampedMs).toISOString(),
			driftMs,
			wasClamped: true,
		};
	}

	return {
		clampedMs: safeClientMs,
		effectiveLwwMs: safeClientMs,
		clampedIso: new Date(safeClientMs).toISOString(),
		driftMs,
		wasClamped: false,
	};
}

export function clampIsoWithHlc(
	clientIso: string | null | undefined,
	serverNowMs: number = Date.now(),
	maxDriftMs: number = HLC_MAX_DRIFT_MS,
): HlcClampResult {
	if (!clientIso) {
		return clampClientTimestampWithHlc(0, serverNowMs, maxDriftMs);
	}
	const parsed = new Date(clientIso).getTime();
	return clampClientTimestampWithHlc(
		Number.isNaN(parsed) ? 0 : parsed,
		serverNowMs,
		maxDriftMs,
	);
}

export function formatHlcTimestamp(hlc: HlcTimestamp): string {
	return `H${hlc.physicalMs}:${hlc.logical}@${hlc.nodeId}`;
}

export function parseHlcTimestamp(raw: string | null | undefined): HlcTimestamp | null {
	if (!raw || typeof raw !== "string") return null;
	const match = /^H(\d+):(\d+)@(.+)$/.exec(raw.trim());
	if (!match?.[1] || !match[2] || !match[3]) return null;
	const physicalMs = Number.parseInt(match[1], 10);
	const logical = Number.parseInt(match[2], 10);
	if (!Number.isFinite(physicalMs) || !Number.isFinite(logical)) return null;
	return {
		physicalMs,
		logical,
		nodeId: match[3],
	};
}

export function compareHlcTimestamps(a: HlcTimestamp, b: HlcTimestamp): -1 | 0 | 1 {
	if (a.physicalMs !== b.physicalMs) {
		return a.physicalMs < b.physicalMs ? -1 : 1;
	}
	if (a.logical !== b.logical) {
		return a.logical < b.logical ? -1 : 1;
	}
	if (a.nodeId === b.nodeId) return 0;
	return a.nodeId < b.nodeId ? -1 : 1;
}

/**
 * Stateful Hybrid Logical Clock (Kulkarni et al.) with built-in maxDriftMs clamping.
 */
export class HybridLogicalClock {
	private physicalMs: number;
	private logical: number;
	private readonly nodeId: string;
	private readonly maxDriftMs: number;

	constructor(
		nodeId: string,
		initialPhysicalMs: number = Date.now(),
		initialLogical = 0,
		maxDriftMs: number = HLC_MAX_DRIFT_MS,
	) {
		this.nodeId = nodeId.trim() || "clinic-node";
		this.physicalMs =
			Number.isFinite(initialPhysicalMs) && initialPhysicalMs >= 0
				? Math.floor(initialPhysicalMs)
				: Date.now();
		this.logical =
			Number.isFinite(initialLogical) && initialLogical >= 0 ? Math.floor(initialLogical) : 0;
		this.maxDriftMs =
			Number.isFinite(maxDriftMs) && maxDriftMs >= 0
				? Math.floor(maxDriftMs)
				: HLC_MAX_DRIFT_MS;
	}

	public getNodeId(): string {
		return this.nodeId;
	}

	public current(): HlcTimestamp {
		return {
			physicalMs: this.physicalMs,
			logical: this.logical,
			nodeId: this.nodeId,
		};
	}

	public tick(wallNowMs: number = Date.now()): HlcTimestamp {
		const prevPhysical = this.physicalMs;
		const safeWall = Number.isFinite(wallNowMs) ? Math.floor(wallNowMs) : Date.now();
		this.physicalMs = Math.max(prevPhysical, safeWall);
		if (this.physicalMs === prevPhysical) {
			this.logical += 1;
		} else {
			this.logical = 0;
		}
		return this.current();
	}

	public witness(remote: HlcTimestamp, wallNowMs: number = Date.now()): HlcTimestamp {
		const safeWall = Number.isFinite(wallNowMs) ? Math.floor(wallNowMs) : Date.now();
		const clampedRemote = clampClientTimestampWithHlc(
			remote.physicalMs,
			safeWall,
			this.maxDriftMs,
		);
		const remotePhys = clampedRemote.clampedMs;
		const prevPhysical = this.physicalMs;
		const nextPhysical = Math.max(prevPhysical, remotePhys, safeWall);

		if (nextPhysical === prevPhysical && nextPhysical === remotePhys) {
			this.logical = Math.max(this.logical, remote.logical) + 1;
		} else if (nextPhysical === prevPhysical) {
			this.logical += 1;
		} else if (nextPhysical === remotePhys) {
			this.logical = remote.logical + 1;
		} else {
			this.logical = 0;
		}

		this.physicalMs = nextPhysical;
		return this.current();
	}

	public formatCurrent(): string {
		return formatHlcTimestamp(this.current());
	}
}
