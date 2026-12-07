import { unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { getDenteAuthHeaders } from "../../lib/denteRequestHeaders";
import { isLowSpecDevice } from "../../lib/hardwareCapabilities";
import { logger } from "../../utils/logger";
import {
	type AmbientDuckingSnapshot,
	getAmbientDuckingSnapshot,
	subscribeAmbientDucking,
} from "./ambientAudioDuckingBus";

export type AmbientAudioEngineStatus =
	| "idle"
	| "loading"
	| "playing"
	| "paused"
	| "muted_by_mic"
	| "awaiting_user_gesture"
	| "error";

export type AmbientMoodCode =
	| "morning_light"
	| "calm_focus"
	| "lounge_jazz"
	| "ambient_spa"
	| "pediatric_soft"
	| "custom";

export interface AmbientPlayableTrack {
	readonly id: string;
	readonly title: string;
	readonly artistLabel: string;
	readonly mood: AmbientMoodCode;
	readonly durationSec: number;
	readonly streamUrl: string;
	readonly opusBytes?: number | undefined;
	readonly m4aBytes?: number | undefined;
}

export interface AmbientAudioEngineSnapshot {
	readonly status: AmbientAudioEngineStatus;
	readonly currentTrack: AmbientPlayableTrack | null;
	readonly queue: readonly AmbientPlayableTrack[];
	readonly queueIndex: number;
	readonly volumePct: number;
	readonly effectiveDuckFactor: number;
	readonly isMicLocked: boolean;
	readonly crossfadeMs: number;
	readonly shuffle: boolean;
	readonly errorMessage: string | null;
}

export interface AudioParamLike {
	value: number;
	setValueAtTime(value: number, startTime: number): void;
	linearRampToValueAtTime(value: number, endTime: number): void;
	setTargetAtTime?(target: number, startTime: number, timeConstant: number): void;
	cancelScheduledValues?(cancelTime: number): void;
}

export interface AudioNodeLike {
	connect(destination: AudioNodeLike): AudioNodeLike;
	disconnect?(): void;
}

export interface AudioGainNodeLike extends AudioNodeLike {
	readonly gain: AudioParamLike;
}

export interface AudioCompressorNodeLike extends AudioNodeLike {
	readonly threshold?: { value: number };
	readonly knee?: { value: number };
	readonly ratio?: { value: number };
	readonly attack?: { value: number };
	readonly release?: { value: number };
}

export interface AudioElementLike {
	src: string;
	crossOrigin: string | null;
	preload: string;
	volume: number;
	currentTime: number;
	readonly duration: number;
	readonly paused: boolean;
	play(): Promise<void>;
	pause(): void;
	load?(): void;
	addEventListener(event: "ended" | "timeupdate" | "error", listener: () => void): void;
	removeEventListener(event: "ended" | "timeupdate" | "error", listener: () => void): void;
}

export interface AudioContextLike {
	readonly state: "suspended" | "running" | "closed";
	readonly currentTime: number;
	readonly destination: AudioNodeLike;
	createGain(): AudioGainNodeLike;
	createMediaElementSource(element: AudioElementLike): AudioNodeLike;
	createDynamicsCompressor?(): AudioCompressorNodeLike;
	resume(): Promise<void>;
	suspend(): Promise<void>;
	close(): Promise<void>;
}

export interface AmbientAudioCacheStoreLike {
	match(requestUrl: string): Promise<Response | undefined>;
	put(requestUrl: string, response: Response): Promise<void>;
	delete?(requestUrl: string): Promise<boolean>;
	keys?(): Promise<readonly { url: string }[]>;
}

export interface AmbientAudioPlatformAdapter {
	createAudioContext?: (() => AudioContextLike | null) | undefined;
	createAudioElement?: (() => AudioElementLike) | undefined;
	fetchFn?: typeof fetch | undefined;
	openCache?: (() => Promise<AmbientAudioCacheStoreLike | null>) | undefined;
	createObjectUrl?: ((blob: Blob) => string) | undefined;
	revokeObjectUrl?: ((url: string) => void) | undefined;
	isLowSpec?: (() => boolean) | undefined;
	isSaveData?: (() => boolean) | undefined;
	getAuthHeaders?: (() => Record<string, string>) | undefined;
}

export interface AmbientAudioEngineOptions {
	crossfadeMs?: number | undefined;
	idleSuspendMs?: number | undefined;
	initialVolumePct?: number | undefined;
	maxCacheBytes?: number | undefined;
	adapter?: AmbientAudioPlatformAdapter | undefined;
}

export const AMBIENT_AUDIO_CACHE_NAME = "dente-ambient-audio-v1";
const DEFAULT_CROSSFADE_MS = 3000;
const DEFAULT_IDLE_SUSPEND_MS = 60_000;
const DEFAULT_MAX_CACHE_BYTES = 80 * 1024 * 1024;
const LOW_SPEC_MAX_CACHE_BYTES = 12 * 1024 * 1024;

interface DeckSlot {
	readonly slotName: "A" | "B";
	element: AudioElementLike | null;
	sourceNode: AudioNodeLike | null;
	gainNode: AudioGainNodeLike | null;
	trackId: string | null;
	objectUrl: string | null;
	crossfadeTriggered: boolean;
	cleanupListeners: (() => void) | null;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNotAllowedError(err: unknown): boolean {
	if (err instanceof Error) {
		if (err.name === "NotAllowedError") return true;
		const lower = err.message.toLowerCase();
		return lower.includes("notallowederror") || lower.includes("user didn't interact");
	}
	if (isObjectRecord(err) && typeof err.name === "string") {
		return err.name === "NotAllowedError";
	}
	return false;
}

function defaultIsLowSpec(): boolean {
	if (isLowSpecDevice()) return true;
	if (typeof document !== "undefined" && document.documentElement) {
		const root = document.documentElement;
		return (
			root.classList.contains("low-spec-mode") ||
			root.classList.contains("low-spec-perf") ||
			root.getAttribute("data-low-spec") === "true"
		);
	}
	return false;
}

function defaultIsSaveData(): boolean {
	if (typeof navigator === "undefined" || !("connection" in navigator)) {
		return false;
	}
	const conn = Reflect.get(navigator, "connection");
	if (!isObjectRecord(conn)) return false;
	if (conn.saveData === true) return true;
	const eff = typeof conn.effectiveType === "string" ? conn.effectiveType.toLowerCase() : "";
	return eff.includes("2g");
}

function defaultCreateAudioContext(): AudioContextLike | null {
	if (typeof window === "undefined") return null;
	const Ctor = window.AudioContext || window.webkitAudioContext;
	if (!Ctor) return null;
	return new Ctor() as AudioContextLike;
}

function defaultCreateAudioElement(): AudioElementLike {
	if (typeof Audio === "undefined") {
		throw new Error("HTMLAudioElement is unavailable in current runtime");
	}
	const el = new Audio();
	el.crossOrigin = "anonymous";
	el.preload = "auto";
	return el;
}

async function defaultOpenCache(): Promise<AmbientAudioCacheStoreLike | null> {
	if (typeof caches === "undefined") return null;
	try {
		return await caches.open(AMBIENT_AUDIO_CACHE_NAME);
	} catch (err: unknown) {
		logger.warn("[AmbientAudioEngine] CacheStorage unavailable:", err);
		return null;
	}
}

function defaultCreateObjectUrl(blob: Blob): string {
	if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
		return URL.createObjectURL(blob);
	}
	throw new Error("URL.createObjectURL is unavailable");
}

function defaultRevokeObjectUrl(url: string): void {
	if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
		URL.revokeObjectURL(url);
	}
}

function setGainLinear(
	gainNode: AudioGainNodeLike | null,
	ctx: AudioContextLike | null,
	target: number,
	rampMs: number,
): void {
	if (!gainNode || !ctx) return;
	const now = ctx.currentTime;
	const clamped = Math.min(1, Math.max(0, target));
	gainNode.gain.cancelScheduledValues?.(now);
	gainNode.gain.setValueAtTime(gainNode.gain.value, now);
	if (rampMs <= 0) {
		gainNode.gain.setValueAtTime(clamped, now);
		return;
	}
	gainNode.gain.linearRampToValueAtTime(clamped, now + rampMs / 1000);
}

function unrefTimer(timer: ReturnType<typeof setTimeout>): void {
	if (
		typeof timer === "object" &&
		timer !== null &&
		"unref" in timer &&
		typeof timer.unref === "function"
	) {
		timer.unref();
	}
}

export interface ClinicWorkingDayHours {
	readonly open?: string | undefined;
	readonly close?: string | undefined;
	readonly closed?: boolean | undefined;
}

export type ClinicWorkingHoursMap = Readonly<Record<string, ClinicWorkingDayHours | undefined>>;

const WEEKDAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

function parseMinutesOfDay(hhmm: string | undefined): number | null {
	if (!hhmm) return null;
	const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
	if (!match) return null;
	const hours = Number.parseInt(match[1] ?? "", 10);
	const mins = Number.parseInt(match[2] ?? "", 10);
	if (!Number.isFinite(hours) || !Number.isFinite(mins) || hours < 0 || hours > 23 || mins < 0 || mins > 59) {
		return null;
	}
	return hours * 60 + mins;
}

/**
 * Checks whether current wall-clock time in `clinicTimezone` falls inside
 * the clinic's configured working hours so lounge/reception audio auto-mutes at night.
 */
export function isWithinClinicWorkingHours(
	now: Date,
	workingHours: ClinicWorkingHoursMap | null | undefined,
	clinicTimezone = "Europe/Moscow",
): boolean {
	if (!workingHours || Object.keys(workingHours).length === 0) {
		return true;
	}
	const formatter = new Intl.DateTimeFormat("en-US", {
		timeZone: clinicTimezone,
		weekday: "short",
		hour: "2-digit",
		minute: "2-digit",
		hour12: false,
	});
	const parts = formatter.formatToParts(now);
	let weekdayPart = "";
	let hourPart = 0;
	let minutePart = 0;
	for (const part of parts) {
		if (part.type === "weekday") {
			weekdayPart = part.value.toLowerCase().slice(0, 3);
		} else if (part.type === "hour") {
			const h = Number.parseInt(part.value, 10);
			hourPart = h === 24 ? 0 : h;
		} else if (part.type === "minute") {
			minutePart = Number.parseInt(part.value, 10);
		}
	}

	const dayKey = WEEKDAY_KEYS.includes(weekdayPart as (typeof WEEKDAY_KEYS)[number])
		? weekdayPart
		: WEEKDAY_KEYS[now.getDay()] ?? "mon";

	const rule = workingHours[dayKey];
	if (!rule) return true;
	if (rule.closed === true) return false;

	const openMin = parseMinutesOfDay(rule.open);
	const closeMin = parseMinutesOfDay(rule.close);
	if (openMin === null || closeMin === null) return true;

	const currentMin = hourPart * 60 + minutePart;
	if (openMin <= closeMin) {
		return currentMin >= openMin && currentMin < closeMin;
	}
	return currentMin >= openMin || currentMin < closeMin;
}

export class AmbientAudioEngine {
	private status: AmbientAudioEngineStatus = "idle";
	private queue: AmbientPlayableTrack[] = [];
	private queueIndex = -1;
	private volumePct: number;
	private crossfadeMs: number;
	private idleSuspendMs: number;
	private maxCacheBytes: number;
	private shuffle = false;
	private errorMessage: string | null = null;

	private readonly adapter: AmbientAudioPlatformAdapter;
	private audioCtx: AudioContextLike | null = null;
	private compressorNode: AudioCompressorNodeLike | null = null;
	private masterGainNode: AudioGainNodeLike | null = null;
	private duckingGainNode: AudioGainNodeLike | null = null;

	private deckA: DeckSlot = {
		slotName: "A",
		element: null,
		sourceNode: null,
		gainNode: null,
		trackId: null,
		objectUrl: null,
		crossfadeTriggered: false,
		cleanupListeners: null,
	};
	private deckB: DeckSlot = {
		slotName: "B",
		element: null,
		sourceNode: null,
		gainNode: null,
		trackId: null,
		objectUrl: null,
		crossfadeTriggered: false,
		cleanupListeners: null,
	};
	private activeDeckName: "A" | "B" = "A";

	private cachedUrlsOrder: Array<{ url: string; bytes: number }> = [];
	private cachedTotalBytes = 0;

	private duckingUnsubscribe: (() => void) | null = null;
	private duckingSnapshot: AmbientDuckingSnapshot;
	private wasPlayingBeforeMicLock = false;
	private pendingGestureResume: { track: AmbientPlayableTrack; offsetSec: number } | null = null;
	private crossfadeFinishTimer: ReturnType<typeof setTimeout> | null = null;
	private idleSuspendTimer: ReturnType<typeof setTimeout> | null = null;
	private transitionSeq = 0;
	private disposed = false;

	private readonly listeners = new Set<() => void>();
	private snapshotCache: AmbientAudioEngineSnapshot;

	constructor(options: AmbientAudioEngineOptions = {}) {
		this.crossfadeMs = Math.max(0, Math.min(8000, options.crossfadeMs ?? DEFAULT_CROSSFADE_MS));
		this.idleSuspendMs = Math.max(1000, options.idleSuspendMs ?? DEFAULT_IDLE_SUSPEND_MS);
		this.volumePct = Math.max(0, Math.min(100, options.initialVolumePct ?? 40));
		this.maxCacheBytes = Math.max(1024 * 1024, options.maxCacheBytes ?? DEFAULT_MAX_CACHE_BYTES);
		this.adapter = options.adapter ?? {};
		this.duckingSnapshot = getAmbientDuckingSnapshot();
		this.snapshotCache = this.buildSnapshot();

		this.duckingUnsubscribe = subscribeAmbientDucking((nextDucking) => {
			this.handleDuckingStateChange(nextDucking);
		});
	}

	private buildSnapshot(): AmbientAudioEngineSnapshot {
		const currentTrack =
			this.queueIndex >= 0 && this.queueIndex < this.queue.length
				? (this.queue[this.queueIndex] ?? null)
				: null;
		return {
			status: this.status,
			currentTrack,
			queue: this.queue,
			queueIndex: this.queueIndex,
			volumePct: this.volumePct,
			effectiveDuckFactor: this.duckingSnapshot.effectiveDuckFactor,
			isMicLocked: this.duckingSnapshot.isMicLocked,
			crossfadeMs: this.crossfadeMs,
			shuffle: this.shuffle,
			errorMessage: this.errorMessage,
		};
	}

	private notify(): void {
		this.snapshotCache = this.buildSnapshot();
		for (const listener of this.listeners) {
			try {
				listener();
			} catch (err: unknown) {
				logger.warn("[AmbientAudioEngine] Subscriber error:", err);
			}
		}
	}

	subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	};

	getSnapshot = (): AmbientAudioEngineSnapshot => {
		return this.snapshotCache;
	};

	private isLowSpecMode(): boolean {
		return (this.adapter.isLowSpec ?? defaultIsLowSpec)();
	}

	private isSaveDataMode(): boolean {
		return (this.adapter.isSaveData ?? defaultIsSaveData)();
	}

	private getActiveDeck(): DeckSlot {
		return this.activeDeckName === "A" ? this.deckA : this.deckB;
	}

	private getInactiveDeck(): DeckSlot {
		return this.activeDeckName === "A" ? this.deckB : this.deckA;
	}

	private ensureAudioGraph(): AudioContextLike | null {
		if (this.audioCtx && this.audioCtx.state !== "closed") {
			return this.audioCtx;
		}
		const createCtx = this.adapter.createAudioContext ?? defaultCreateAudioContext;
		const ctx = createCtx();
		if (!ctx) return null;

		const masterGain = ctx.createGain();
		masterGain.gain.value = this.volumePct / 100;

		const duckingGain = ctx.createGain();
		duckingGain.gain.value = this.duckingSnapshot.isMicLocked
			? 0
			: this.duckingSnapshot.effectiveDuckFactor;

		const compressor = ctx.createDynamicsCompressor?.() ?? null;
		if (compressor) {
			if (compressor.threshold) compressor.threshold.value = -14;
			if (compressor.knee) compressor.knee.value = 12;
			if (compressor.ratio) compressor.ratio.value = 3;
			if (compressor.attack) compressor.attack.value = 0.01;
			if (compressor.release) compressor.release.value = 0.25;
			compressor.connect(masterGain);
			masterGain.connect(duckingGain);
			duckingGain.connect(ctx.destination);
		} else {
			masterGain.connect(duckingGain);
			duckingGain.connect(ctx.destination);
		}

		this.audioCtx = ctx;
		this.compressorNode = compressor;
		this.masterGainNode = masterGain;
		this.duckingGainNode = duckingGain;
		return ctx;
	}

	private ensureDeckPrepared(slot: DeckSlot, ctx: AudioContextLike | null): AudioElementLike {
		if (!slot.element) {
			const createEl = this.adapter.createAudioElement ?? defaultCreateAudioElement;
			const el = createEl();
			slot.element = el;

			const onEnded = () => {
				if (this.getActiveDeck() === slot && !this.disposed) {
					void this.next();
				}
			};
			const onTimeUpdate = () => {
				if (this.getActiveDeck() !== slot || slot.crossfadeTriggered || this.disposed) {
					return;
				}
				const dur = el.duration;
				const cur = el.currentTime;
				if (
					Number.isFinite(dur) &&
					dur > 0 &&
					this.crossfadeMs > 0 &&
					this.queue.length > 1 &&
					dur - cur <= this.crossfadeMs / 1000
				) {
					slot.crossfadeTriggered = true;
					void this.next();
				}
			};
			const onError = () => {
				if (this.getActiveDeck() === slot && !this.disposed) {
					this.status = "error";
					this.errorMessage = "Не удалось воспроизвести аудиотрек";
					this.notify();
				}
			};

			el.addEventListener("ended", onEnded);
			el.addEventListener("timeupdate", onTimeUpdate);
			el.addEventListener("error", onError);
			slot.cleanupListeners = () => {
				el.removeEventListener("ended", onEnded);
				el.removeEventListener("timeupdate", onTimeUpdate);
				el.removeEventListener("error", onError);
			};
		}

		if (ctx && !slot.sourceNode && !slot.gainNode) {
			const srcNode = ctx.createMediaElementSource(slot.element);
			const gainNode = ctx.createGain();
			gainNode.gain.value = 0;
			srcNode.connect(gainNode);
			gainNode.connect(this.compressorNode ?? this.masterGainNode ?? ctx.destination);
			slot.sourceNode = srcNode;
			slot.gainNode = gainNode;
		}

		return slot.element;
	}

	private releaseDeckMedia(slot: DeckSlot): void {
		if (slot.element) {
			try {
				slot.element.pause();
			} catch (err: unknown) {
				logger.debug("[AmbientAudioEngine] Deck pause during release:", err);
			}
			slot.element.src = "";
		}
		if (slot.objectUrl) {
			const revoke = this.adapter.revokeObjectUrl ?? defaultRevokeObjectUrl;
			try {
				revoke(slot.objectUrl);
			} catch (err: unknown) {
				logger.debug("[AmbientAudioEngine] revokeObjectUrl failed:", err);
			}
			slot.objectUrl = null;
		}
		slot.trackId = null;
		slot.crossfadeTriggered = false;
	}

	private clearIdleSuspendTimer(): void {
		if (this.idleSuspendTimer !== null) {
			clearTimeout(this.idleSuspendTimer);
			this.idleSuspendTimer = null;
		}
	}

	private scheduleIdleSuspend(): void {
		this.clearIdleSuspendTimer();
		if (this.disposed) return;
		this.idleSuspendTimer = setTimeout(() => {
			this.idleSuspendTimer = null;
			if (this.status === "paused" || this.status === "idle") {
				if (this.audioCtx && this.audioCtx.state === "running") {
					void this.audioCtx.suspend().catch((err: unknown) => {
						logger.debug("[AmbientAudioEngine] audioCtx.suspend failed:", err);
					});
				}
				this.releaseDeckMedia(this.getInactiveDeck());
				if (this.status === "idle") {
					this.releaseDeckMedia(this.getActiveDeck());
				}
			}
		}, this.idleSuspendMs);
		unrefTimer(this.idleSuspendTimer);
	}

	private clearCrossfadeFinishTimer(): void {
		if (this.crossfadeFinishTimer !== null) {
			clearTimeout(this.crossfadeFinishTimer);
			this.crossfadeFinishTimer = null;
		}
	}

	private async resolvePlayableUrl(track: AmbientPlayableTrack): Promise<{
		playableUrl: string;
		createdObjectUrl: string | null;
	}> {
		const streamUrl = track.streamUrl;
		const saveData = this.isSaveDataMode();
		const lowSpec = this.isLowSpecMode();
		const openCacheFn = this.adapter.openCache ?? defaultOpenCache;
		const cache = !saveData ? await openCacheFn() : null;

		if (cache) {
			const cachedRes = await cache.match(streamUrl);
			if (cachedRes && cachedRes.ok) {
				const blob = await cachedRes.blob();
				const createObjUrl = this.adapter.createObjectUrl ?? defaultCreateObjectUrl;
				const objUrl = createObjUrl(blob);
				return { playableUrl: objUrl, createdObjectUrl: objUrl };
			}
		}

		// When fetchFn or CacheStorage is used to materialize an offline/authenticated stream
		if (cache || this.adapter.fetchFn) {
			const fetchFn = this.adapter.fetchFn ?? (typeof fetch === "function" ? fetch.bind(globalThis) : null);
			if (fetchFn) {
				const headers = (this.adapter.getAuthHeaders ?? getDenteAuthHeaders)();
				const res = await fetchFn(streamUrl, { headers });
				if (!res.ok) {
					throw new Error(`Ambient stream fetch failed with HTTP ${res.status}`);
				}
				if (cache) {
					const cloneForCache = res.clone();
					const blob = await res.blob();
					await this.putInBoundedCache(cache, streamUrl, cloneForCache, blob.size, lowSpec);
					const createObjUrl = this.adapter.createObjectUrl ?? defaultCreateObjectUrl;
					const objUrl = createObjUrl(blob);
					return { playableUrl: objUrl, createdObjectUrl: objUrl };
				}
				const blob = await res.blob();
				const createObjUrl = this.adapter.createObjectUrl ?? defaultCreateObjectUrl;
				const objUrl = createObjUrl(blob);
				return { playableUrl: objUrl, createdObjectUrl: objUrl };
			}
		}

		return { playableUrl: streamUrl, createdObjectUrl: null };
	}

	private async putInBoundedCache(
		cache: AmbientAudioCacheStoreLike,
		url: string,
		response: Response,
		bytes: number,
		lowSpec: boolean,
	): Promise<void> {
		const maxEntries = lowSpec ? 1 : 4;
		const maxBytes = lowSpec ? Math.min(this.maxCacheBytes, LOW_SPEC_MAX_CACHE_BYTES) : this.maxCacheBytes;
		if (bytes > maxBytes) {
			return;
		}
		try {
			while (
				(this.cachedUrlsOrder.length >= maxEntries ||
					this.cachedTotalBytes + bytes > maxBytes) &&
				this.cachedUrlsOrder.length > 0
			) {
				const oldest = this.cachedUrlsOrder.shift();
				if (oldest) {
					this.cachedTotalBytes = Math.max(0, this.cachedTotalBytes - oldest.bytes);
					await cache.delete?.(oldest.url);
				}
			}
			await cache.put(url, response);
			this.cachedUrlsOrder.push({ url, bytes });
			this.cachedTotalBytes += bytes;
		} catch (err: unknown) {
			logger.warn("[AmbientAudioEngine] CacheStorage put skipped:", err);
		}
	}

	async loadQueue(tracks: readonly AmbientPlayableTrack[], startIndex = 0): Promise<void> {
		this.queue = [...tracks];
		this.queueIndex = tracks.length > 0 ? Math.max(0, Math.min(tracks.length - 1, startIndex)) : -1;
		this.errorMessage = null;
		this.notify();
	}

	async fetchLibraryTracks(url = "/api/ambient-music/library"): Promise<AmbientPlayableTrack[]> {
		const fetchFn = this.adapter.fetchFn ?? fetch.bind(globalThis);
		const headers = (this.adapter.getAuthHeaders ?? getDenteAuthHeaders)({
			Accept: "application/json",
		});
		const res = await fetchFn(url, { headers });
		if (!res.ok) {
			throw new Error(`Ambient library request failed with HTTP ${res.status}`);
		}
		const rawJson: unknown = await res.json();
		const payload = unwrapApiEnvelope(rawJson);
		if (!isObjectRecord(payload) || !Array.isArray(payload.tracks)) {
			throw new Error("Malformed ambient music library payload");
		}
		const tracks: AmbientPlayableTrack[] = [];
		for (const item of payload.tracks) {
			if (!isObjectRecord(item)) continue;
			if (typeof item.id !== "string" || typeof item.title !== "string") continue;
			tracks.push({
				id: item.id,
				title: item.title,
				artistLabel: typeof item.artistLabel === "string" ? item.artistLabel : "DENTE Ambient",
				mood: typeof item.mood === "string" ? (item.mood as AmbientMoodCode) : "calm_focus",
				durationSec: typeof item.durationSec === "number" ? item.durationSec : 120,
				streamUrl: `/api/ambient-music/stream/${encodeURIComponent(item.id)}`,
				...(typeof item.opusBytes === "number" ? { opusBytes: item.opusBytes } : {}),
				...(typeof item.m4aBytes === "number" ? { m4aBytes: item.m4aBytes } : {}),
			});
		}
		return tracks;
	}

	async playTrackAt(index: number, offsetSec = 0): Promise<void> {
		if (this.disposed) return;
		const track = this.queue[index];
		if (!track) return;

		this.queueIndex = index;
		this.errorMessage = null;
		this.clearIdleSuspendTimer();
		const mySeq = ++this.transitionSeq;

		if (this.duckingSnapshot.isMicLocked) {
			this.wasPlayingBeforeMicLock = true;
			this.status = "muted_by_mic";
			this.notify();
			return;
		}

		this.status = "loading";
		this.notify();

		try {
			const { playableUrl, createdObjectUrl } = await this.resolvePlayableUrl(track);
			if (mySeq !== this.transitionSeq || this.disposed) {
				if (createdObjectUrl) {
					(this.adapter.revokeObjectUrl ?? defaultRevokeObjectUrl)(createdObjectUrl);
				}
				return;
			}

			const ctx = this.ensureAudioGraph();
			if (ctx && ctx.state === "suspended") {
				await ctx.resume();
			}

			const outgoing = this.getActiveDeck();
			const incoming = outgoing.trackId === null ? outgoing : this.getInactiveDeck();
			const isCrossfade = incoming !== outgoing && outgoing.element !== null && !outgoing.element.paused;

			this.releaseDeckMedia(incoming);
			const incomingEl = this.ensureDeckPrepared(incoming, ctx);
			incoming.trackId = track.id;
			incoming.objectUrl = createdObjectUrl;
			incoming.crossfadeTriggered = false;
			incomingEl.src = playableUrl;
			incomingEl.currentTime = Math.max(0, offsetSec);

			if (!ctx) {
				incomingEl.volume = (this.volumePct / 100) * this.duckingSnapshot.effectiveDuckFactor;
			}

			await incomingEl.play();

			this.clearCrossfadeFinishTimer();
			if (isCrossfade && this.crossfadeMs > 0) {
				setGainLinear(incoming.gainNode, ctx, 0, 0);
				setGainLinear(incoming.gainNode, ctx, 1, this.crossfadeMs);
				setGainLinear(outgoing.gainNode, ctx, 0, this.crossfadeMs);
				this.activeDeckName = incoming.slotName;
				this.crossfadeFinishTimer = setTimeout(() => {
					this.crossfadeFinishTimer = null;
					this.releaseDeckMedia(outgoing);
				}, this.crossfadeMs + 50);
				unrefTimer(this.crossfadeFinishTimer);
			} else {
				if (outgoing !== incoming) {
					this.releaseDeckMedia(outgoing);
				}
				setGainLinear(incoming.gainNode, ctx, 1, 120);
				this.activeDeckName = incoming.slotName;
			}

			this.pendingGestureResume = null;
			this.status = "playing";
			this.notify();
			void this.prefetchNextTrack();
		} catch (err: unknown) {
			if (isNotAllowedError(err)) {
				this.pendingGestureResume = { track, offsetSec };
				this.status = "awaiting_user_gesture";
				this.errorMessage = null;
				logger.info("[AmbientAudioEngine] Browser Autoplay Policy paused playback until user gesture");
				this.notify();
				return;
			}
			this.status = "error";
			this.errorMessage = err instanceof Error ? err.message : "Ошибка воспроизведения";
			logger.warn("[AmbientAudioEngine] playTrackAt failed:", err);
			this.notify();
		}
	}

	async play(): Promise<void> {
		if (this.queue.length === 0) return;
		if (this.status === "awaiting_user_gesture" && this.pendingGestureResume) {
			await this.unlockFromUserGesture();
			return;
		}
		const active = this.getActiveDeck();
		if (this.status === "paused" && active.element && active.trackId) {
			if (this.duckingSnapshot.isMicLocked) {
				this.wasPlayingBeforeMicLock = true;
				this.status = "muted_by_mic";
				this.notify();
				return;
			}
			this.clearIdleSuspendTimer();
			try {
				if (this.audioCtx && this.audioCtx.state === "suspended") {
					await this.audioCtx.resume();
				}
				await active.element.play();
				setGainLinear(active.gainNode, this.audioCtx, 1, 200);
				this.status = "playing";
				this.notify();
				return;
			} catch (err: unknown) {
				if (isNotAllowedError(err)) {
					const track = this.queue[this.queueIndex] ?? this.queue[0];
					if (track) {
						this.pendingGestureResume = { track, offsetSec: active.element.currentTime };
					}
					this.status = "awaiting_user_gesture";
					this.notify();
					return;
				}
				this.status = "error";
				this.errorMessage = err instanceof Error ? err.message : "Ошибка воспроизведения";
				logger.warn("[AmbientAudioEngine] resume play failed:", err);
				this.notify();
				return;
			}
		}

		const targetIndex = this.queueIndex >= 0 ? this.queueIndex : 0;
		await this.playTrackAt(targetIndex, 0);
	}

	async unlockFromUserGesture(): Promise<void> {
		const pending = this.pendingGestureResume;
		if (this.audioCtx && this.audioCtx.state === "suspended") {
			await this.audioCtx.resume();
		}
		if (pending) {
			const idx = this.queue.findIndex((t) => t.id === pending.track.id);
			await this.playTrackAt(idx >= 0 ? idx : 0, pending.offsetSec);
		} else if (this.queue.length > 0) {
			await this.playTrackAt(this.queueIndex >= 0 ? this.queueIndex : 0, 0);
		}
	}

	pause(): void {
		this.wasPlayingBeforeMicLock = false;
		const active = this.getActiveDeck();
		const inactive = this.getInactiveDeck();
		setGainLinear(active.gainNode, this.audioCtx, 0, 120);
		if (active.element) {
			active.element.pause();
		}
		this.releaseDeckMedia(inactive);
		this.clearCrossfadeFinishTimer();
		this.status = "paused";
		this.scheduleIdleSuspend();
		this.notify();
	}

	stop(): void {
		this.transitionSeq += 1;
		this.wasPlayingBeforeMicLock = false;
		this.pendingGestureResume = null;
		this.clearCrossfadeFinishTimer();
		this.releaseDeckMedia(this.deckA);
		this.releaseDeckMedia(this.deckB);
		this.status = "idle";
		this.scheduleIdleSuspend();
		this.notify();
	}

	async next(): Promise<void> {
		if (this.queue.length === 0) return;
		let nextIndex = 0;
		if (this.shuffle && this.queue.length > 1) {
			const candidates = this.queue
				.map((_, idx) => idx)
				.filter((idx) => idx !== this.queueIndex);
			nextIndex = candidates[Math.floor(Math.random() * candidates.length)] ?? 0;
		} else {
			nextIndex = (this.queueIndex + 1) % this.queue.length;
		}
		await this.playTrackAt(nextIndex, 0);
	}

	setVolumePct(pct: number): void {
		const clamped = Math.max(0, Math.min(100, Math.round(pct)));
		this.volumePct = clamped;
		setGainLinear(this.masterGainNode, this.audioCtx, clamped / 100, 50);
		const active = this.getActiveDeck();
		if (!this.audioCtx && active.element) {
			active.element.volume = (clamped / 100) * this.duckingSnapshot.effectiveDuckFactor;
		}
		this.notify();
	}

	setShuffle(enabled: boolean): void {
		this.shuffle = enabled;
		this.notify();
	}

	private async prefetchNextTrack(): Promise<void> {
		if (this.queue.length <= 1) return;
		if (this.isLowSpecMode() || this.isSaveDataMode()) {
			return;
		}
		const openCacheFn = this.adapter.openCache ?? defaultOpenCache;
		const cache = await openCacheFn();
		if (!cache) return;
		const nextIdx = (this.queueIndex + 1) % this.queue.length;
		const nextTrack = this.queue[nextIdx];
		if (!nextTrack) return;

		try {
			const existing = await cache.match(nextTrack.streamUrl);
			if (existing && existing.ok) return;
			const fetchFn = this.adapter.fetchFn ?? fetch.bind(globalThis);
			const headers = (this.adapter.getAuthHeaders ?? getDenteAuthHeaders)();
			const res = await fetchFn(nextTrack.streamUrl, { headers });
			if (!res.ok) return;
			const clone = res.clone();
			const blob = await res.blob();
			await this.putInBoundedCache(cache, nextTrack.streamUrl, clone, blob.size, false);
		} catch (err: unknown) {
			logger.debug("[AmbientAudioEngine] Prefetch skipped:", err);
		}
	}

	private handleDuckingStateChange(next: AmbientDuckingSnapshot): void {
		if (this.disposed) return;
		const prevFactor = this.duckingSnapshot.effectiveDuckFactor;
		const prevMicLocked = this.duckingSnapshot.isMicLocked;
		this.duckingSnapshot = next;

		const active = this.getActiveDeck();

		if (next.isMicLocked && !prevMicLocked) {
			this.wasPlayingBeforeMicLock = this.status === "playing" || this.status === "loading";
			setGainLinear(this.duckingGainNode, this.audioCtx, 0, 0);
			if (active.element && !active.element.paused) {
				active.element.pause();
			}
			if (!this.audioCtx && active.element) {
				active.element.volume = 0;
			}
			if (this.wasPlayingBeforeMicLock) {
				this.status = "muted_by_mic";
			}
			this.notify();
			return;
		}

		if (!next.isMicLocked && prevMicLocked) {
			const targetGain = next.effectiveDuckFactor;
			setGainLinear(this.duckingGainNode, this.audioCtx, targetGain, 250);
			if (!this.audioCtx && active.element) {
				active.element.volume = (this.volumePct / 100) * targetGain;
			}
			if (this.wasPlayingBeforeMicLock) {
				this.wasPlayingBeforeMicLock = false;
				if (active.element && active.trackId) {
					void active.element.play().then(
						() => {
							if (!this.disposed && !this.duckingSnapshot.isMicLocked) {
								this.status = "playing";
								this.notify();
							}
						},
						(err: unknown) => {
							if (isNotAllowedError(err)) {
								this.status = "awaiting_user_gesture";
								this.notify();
							} else {
								logger.warn("[AmbientAudioEngine] Resume after mic unlock failed:", err);
							}
						},
					);
					this.status = "playing";
				} else {
					void this.play();
				}
			}
			this.notify();
			return;
		}

		if (!next.isMicLocked && next.effectiveDuckFactor !== prevFactor) {
			const rampMs = next.effectiveDuckFactor < prevFactor ? 250 : 800;
			setGainLinear(this.duckingGainNode, this.audioCtx, next.effectiveDuckFactor, rampMs);
			if (!this.audioCtx && active.element) {
				active.element.volume = (this.volumePct / 100) * next.effectiveDuckFactor;
			}
			this.notify();
		}
	}

	async dispose(): Promise<void> {
		this.disposed = true;
		this.transitionSeq += 1;
		this.clearIdleSuspendTimer();
		this.clearCrossfadeFinishTimer();
		if (this.duckingUnsubscribe) {
			this.duckingUnsubscribe();
			this.duckingUnsubscribe = null;
		}
		this.deckA.cleanupListeners?.();
		this.deckB.cleanupListeners?.();
		this.releaseDeckMedia(this.deckA);
		this.releaseDeckMedia(this.deckB);
		if (this.audioCtx && this.audioCtx.state !== "closed") {
			try {
				await this.audioCtx.close();
			} catch (err: unknown) {
				logger.debug("[AmbientAudioEngine] audioCtx.close during dispose:", err);
			}
		}
		this.audioCtx = null;
		this.masterGainNode = null;
		this.duckingGainNode = null;
		this.compressorNode = null;
		this.listeners.clear();
		this.status = "idle";
	}
}

export const ambientAudioEngine = new AmbientAudioEngine();
