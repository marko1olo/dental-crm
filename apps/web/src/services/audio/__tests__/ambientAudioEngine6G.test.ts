import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { playCallingChime } from "../../../components/lounge/loungeChimeAudio";
import {
	beginDucking,
	endDucking,
	getAmbientDuckingSnapshot,
	resetAmbientDuckingBus,
	setMicMuteLock,
} from "../ambientAudioDuckingBus";
import {
	AmbientAudioEngine,
	type AmbientAudioCacheStoreLike,
	type AmbientPlayableTrack,
	type AudioContextLike,
	type AudioElementLike,
	type AudioGainNodeLike,
	type AudioNodeLike,
	isWithinClinicWorkingHours,
} from "../ambientAudioEngine";

class FakeAudioParam {
	value = 1;
	readonly ramps: Array<{ target: number; endTime: number }> = [];
	setValueAtTime(val: number): void {
		this.value = val;
	}
	linearRampToValueAtTime(target: number, endTime: number): void {
		this.value = target;
		this.ramps.push({ target, endTime });
	}
	cancelScheduledValues(): void {}
}

class FakeGainNode implements AudioGainNodeLike {
	readonly gain = new FakeAudioParam();
	readonly connections: AudioNodeLike[] = [];
	connect(dest: AudioNodeLike): AudioNodeLike {
		this.connections.push(dest);
		return dest;
	}
}

class FakeAudioContext implements AudioContextLike {
	state: "suspended" | "running" | "closed" = "suspended";
	currentTime = 1.0;
	readonly destination: AudioNodeLike = { connect: (d) => d };
	readonly gainNodes: FakeGainNode[] = [];
	resumeCalls = 0;
	suspendCalls = 0;
	closeCalls = 0;

	createGain(): AudioGainNodeLike {
		const node = new FakeGainNode();
		this.gainNodes.push(node);
		return node;
	}

	createMediaElementSource(): AudioNodeLike {
		return { connect: (d) => d };
	}

	createDynamicsCompressor() {
		return {
			threshold: { value: 0 },
			knee: { value: 0 },
			ratio: { value: 1 },
			attack: { value: 0 },
			release: { value: 0 },
			connect: (d: AudioNodeLike) => d,
		};
	}

	async resume(): Promise<void> {
		this.resumeCalls += 1;
		this.state = "running";
	}

	async suspend(): Promise<void> {
		this.suspendCalls += 1;
		this.state = "suspended";
	}

	async close(): Promise<void> {
		this.closeCalls += 1;
		this.state = "closed";
	}
}

class FakeAudioElement implements AudioElementLike {
	src = "";
	crossOrigin: string | null = null;
	preload = "auto";
	volume = 1;
	currentTime = 0;
	duration = 120;
	paused = true;
	playCalls = 0;
	pauseCalls = 0;
	shouldRejectNotAllowed = false;
	private readonly listeners = new Map<string, Set<() => void>>();

	async play(): Promise<void> {
		if (this.shouldRejectNotAllowed) {
			const err = new Error("Autoplay blocked by browser policy");
			err.name = "NotAllowedError";
			throw err;
		}
		this.playCalls += 1;
		this.paused = false;
	}

	pause(): void {
		this.pauseCalls += 1;
		this.paused = true;
	}

	addEventListener(event: "ended" | "timeupdate" | "error", listener: () => void): void {
		let set = this.listeners.get(event);
		if (!set) {
			set = new Set();
			this.listeners.set(event, set);
		}
		set.add(listener);
	}

	removeEventListener(event: "ended" | "timeupdate" | "error", listener: () => void): void {
		this.listeners.get(event)?.delete(listener);
	}

	emit(event: "ended" | "timeupdate" | "error"): void {
		for (const fn of this.listeners.get(event) ?? []) {
			fn();
		}
	}
}

function makeTracks(): AmbientPlayableTrack[] {
	return [
		{
			id: "track_1",
			title: "Morning Piano",
			artistLabel: "DENTE Ambient",
			mood: "morning_light",
			durationSec: 120,
			streamUrl: "/api/ambient-music/stream/track_1",
			opusBytes: 120_000,
		},
		{
			id: "track_2",
			title: "Calm Focus",
			artistLabel: "DENTE Ambient",
			mood: "calm_focus",
			durationSec: 150,
			streamUrl: "/api/ambient-music/stream/track_2",
			opusBytes: 150_000,
		},
	];
}

describe("AmbientAudioEngine & DuckingBus 6G Lifecycle Tests", () => {
	beforeEach(() => {
		resetAmbientDuckingBus();
	});

	afterEach(() => {
		resetAmbientDuckingBus();
	});

	it("handles dual-deck crossfade, Mic-Lock immediate pause/resume, and chime ducking recovery", async () => {
		const fakeCtx = new FakeAudioContext();
		const createdElements: FakeAudioElement[] = [];
		const revokedUrls: string[] = [];
		let urlCounter = 0;
		const memCache = new Map<string, Response>();
		const fakeCache: AmbientAudioCacheStoreLike = {
			match: async (u) => memCache.get(u),
			put: async (u, r) => {
				memCache.set(u, r);
			},
			delete: async (u) => memCache.delete(u),
		};

		const fetchCalls: string[] = [];
		const fakeFetch: typeof fetch = async (input) => {
			const url = typeof input === "string" ? input : input.toString();
			fetchCalls.push(url);
			return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
		};

		const engine = new AmbientAudioEngine({
			crossfadeMs: 40,
			idleSuspendMs: 1000,
			initialVolumePct: 50,
			adapter: {
				createAudioContext: () => fakeCtx,
				createAudioElement: () => {
					const el = new FakeAudioElement();
					createdElements.push(el);
					return el;
				},
				fetchFn: fakeFetch,
				openCache: async () => fakeCache,
				createObjectUrl: () => `blob:dente-test-${++urlCounter}`,
				revokeObjectUrl: (u) => revokedUrls.push(u),
				isLowSpec: () => false,
				isSaveData: () => false,
				getAuthHeaders: () => ({ Authorization: "Bearer staff-tok" }),
			},
		});

		try {
			await engine.loadQueue(makeTracks());
			await engine.play();

			const snap1 = engine.getSnapshot();
			assert.equal(snap1.status, "playing");
			assert.equal(snap1.currentTrack?.id, "track_1");
			assert.equal(fakeCtx.resumeCalls, 1);
			// masterGain = gainNodes[0], duckingGain = gainNodes[1], deckA gain = gainNodes[2]
			const masterGain = fakeCtx.gainNodes[0];
			const duckingGain = fakeCtx.gainNodes[1];
			assert.ok(masterGain !== undefined && duckingGain !== undefined);
			assert.equal(masterGain.gain.value, 0.5);
			assert.equal(duckingGain.gain.value, 1);

			// 1. Ducking during lounge chime reduces DuckingGain and restores cleanly
			const releaseChime = beginDucking("chime", 0.2, 2000);
			assert.equal(engine.getSnapshot().effectiveDuckFactor, 0.2);
			assert.equal(duckingGain.gain.value, 0.2);
			releaseChime();
			assert.equal(engine.getSnapshot().effectiveDuckFactor, 1);
			assert.equal(duckingGain.gain.value, 1);

			// 2. Mic-Lock pauses active playback immediately and resumes on unlock
			const deckAEl = createdElements[0];
			assert.ok(deckAEl !== undefined);
			assert.equal(deckAEl.paused, false);

			setMicMuteLock("dictation", true);
			assert.equal(engine.getSnapshot().status, "muted_by_mic");
			assert.equal(engine.getSnapshot().isMicLocked, true);
			assert.equal(deckAEl.paused, true);
			assert.equal(duckingGain.gain.value, 0);

			setMicMuteLock("dictation", false);
			assert.equal(engine.getSnapshot().status, "playing");
			assert.equal(engine.getSnapshot().isMicLocked, false);
			assert.equal(deckAEl.paused, false);
			assert.equal(duckingGain.gain.value, 1);

			// 3. Crossfade to track_2 uses Deck B and revokes Deck A blob URL
			await engine.next();
			assert.equal(engine.getSnapshot().currentTrack?.id, "track_2");
			assert.equal(createdElements.length, 2);
			await new Promise((resolve) => setTimeout(resolve, 120));
			assert.ok(revokedUrls.includes("blob:dente-test-1"));
			assert.ok(fetchCalls.includes("/api/ambient-music/stream/track_1"));
			assert.ok(fetchCalls.includes("/api/ambient-music/stream/track_2"));
		} finally {
			await engine.dispose();
			assert.equal(fakeCtx.closeCalls, 1);
		}
	});

	it("transitions gracefully to awaiting_user_gesture on Autoplay NotAllowedError and recovers on unlockFromUserGesture", async () => {
		const fakeCtx = new FakeAudioContext();
		const deckEl = new FakeAudioElement();
		deckEl.shouldRejectNotAllowed = true;

		const engine = new AmbientAudioEngine({
			adapter: {
				createAudioContext: () => fakeCtx,
				createAudioElement: () => deckEl,
				isLowSpec: () => true,
				isSaveData: () => true,
			},
		});

		try {
			await engine.loadQueue(makeTracks());
			await engine.play();
			assert.equal(engine.getSnapshot().status, "awaiting_user_gesture");
			assert.equal(engine.getSnapshot().errorMessage, null);

			deckEl.shouldRejectNotAllowed = false;
			await engine.unlockFromUserGesture();
			assert.equal(engine.getSnapshot().status, "playing");
			assert.equal(deckEl.playCalls, 1);
		} finally {
			await engine.dispose();
		}
	});

	it("skips prefetch in .low-spec-mode to protect 4 GB RAM devices", async () => {
		const fakeCtx = new FakeAudioContext();
		const deckEl = new FakeAudioElement();
		const fetchedUrls: string[] = [];
		const memCache = new Map<string, Response>();

		const engine = new AmbientAudioEngine({
			adapter: {
				createAudioContext: () => fakeCtx,
				createAudioElement: () => deckEl,
				fetchFn: async (input) => {
					const url = typeof input === "string" ? input : input.toString();
					fetchedUrls.push(url);
					return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
				},
				openCache: async () => ({
					match: async (u) => memCache.get(u),
					put: async (u, r) => {
						memCache.set(u, r);
					},
					delete: async (u) => memCache.delete(u),
				}),
				createObjectUrl: () => "blob:low-spec-1",
				revokeObjectUrl: () => {},
				isLowSpec: () => true,
				isSaveData: () => false,
				getAuthHeaders: () => ({}),
			},
		});

		try {
			await engine.loadQueue(makeTracks());
			await engine.play();
			await new Promise((resolve) => setTimeout(resolve, 20));
			// Only track_1 fetched; track_2 MUST NOT be prefetched in low-spec mode
			assert.deepEqual(fetchedUrls, ["/api/ambient-music/stream/track_1"]);
		} finally {
			await engine.dispose();
		}
	});

	it("playCallingChime triggers chime ducking on the shared bus and restores after chime closes", () => {
		const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
		const originalSetTimeout = globalThis.setTimeout;
		const captured: { fn: (() => void) | null } = { fn: null };

		class MockChimeAudioContext {
			currentTime = 0;
			state = "running";
			destination = {};
			createOscillator() {
				return {
					type: "sine",
					frequency: { setValueAtTime: () => {} },
					connect: () => {},
					start: () => {},
					stop: () => {},
				};
			}
			createGain() {
				return {
					gain: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} },
					connect: () => {},
				};
			}
			close() {
				this.state = "closed";
				return Promise.resolve();
			}
		}

		try {
			Object.defineProperty(globalThis, "window", {
				configurable: true,
				writable: true,
				value: { AudioContext: MockChimeAudioContext },
			});
			const fakeSetTimeout = (fn: () => void, ms?: number): ReturnType<typeof setTimeout> => {
				if (ms === 1200) {
					captured.fn = fn;
				}
				const handle = originalSetTimeout(() => {}, 10);
				if (typeof handle === "object" && handle !== null && "unref" in handle && typeof handle.unref === "function") {
					handle.unref();
				}
				return handle;
			};
			Object.assign(fakeSetTimeout, { __promisify__: originalSetTimeout.__promisify__ });
			Object.defineProperty(globalThis, "setTimeout", {
				configurable: true,
				writable: true,
				value: fakeSetTimeout,
			});

			playCallingChime();
			const duringChime = getAmbientDuckingSnapshot();
			assert.equal(duringChime.effectiveDuckFactor, 0.2);
			assert.equal(duringChime.activeDuckings[0]?.source, "chime");

			assert.ok(captured.fn !== null);
			captured.fn();
			const afterChime = getAmbientDuckingSnapshot();
			assert.equal(afterChime.effectiveDuckFactor, 1);
			assert.equal(afterChime.activeDuckings.length, 0);
		} finally {
			endDucking("chime");
			Object.defineProperty(globalThis, "setTimeout", {
				configurable: true,
				writable: true,
				value: originalSetTimeout,
			});
			if (originalWindow) {
				Object.defineProperty(globalThis, "window", originalWindow);
			} else {
				Reflect.deleteProperty(globalThis, "window");
			}
		}
	});

	it("checks clinic working hours in clinicTimezone for automatic night quiet mode", () => {
		const hours = {
			mon: { open: "09:00", close: "21:00" },
			sun: { closed: true },
		};
		// 2026-12-07 is Monday; 12:00 MSK = 09:00 UTC
		assert.equal(
			isWithinClinicWorkingHours(new Date("2026-12-07T09:00:00.000Z"), hours, "Europe/Moscow"),
			true,
		);
		// 22:00 MSK = 19:00 UTC (after close)
		assert.equal(
			isWithinClinicWorkingHours(new Date("2026-12-07T19:00:00.000Z"), hours, "Europe/Moscow"),
			false,
		);
		// 2026-12-06 is Sunday (closed)
		assert.equal(
			isWithinClinicWorkingHours(new Date("2026-12-06T09:00:00.000Z"), hours, "Europe/Moscow"),
			false,
		);
	});
});
