/**
 * soundFeedbackService.test.ts — Модульные тесты для централизованного аудио-сервиса SoundFeedbackService
 * и звуковых сигналов онлайн-записи и таймера слота врача.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { clearInMemoryStorageCache } from "../../../lib/safeLocalStorage.js";
import {
	CHORD_C6_HZ,
	CHORD_E6_HZ,
	CHORD_G6_HZ,
	SoundFeedbackService,
} from "../SoundFeedbackService.js";
import { resetSharedAudioContext } from "../sharedAudioContext.js";

const mockStorage = new Map<string, string>();
const fakeLocalStorage: Storage = {
	getItem: (key: string) => mockStorage.get(key) ?? null,
	setItem: (key: string, value: string) => {
		mockStorage.set(key, value);
	},
	removeItem: (key: string) => {
		mockStorage.delete(key);
	},
	clear: () => {
		mockStorage.clear();
	},
	key: (index: number) => Array.from(mockStorage.keys())[index] ?? null,
	get length() {
		return mockStorage.size;
	},
};

function installWindowStub(audioContextCtor?: () => unknown): void {
	Object.defineProperty(globalThis, "window", {
		value: {
			localStorage: fakeLocalStorage,
			...(audioContextCtor ? { AudioContext: audioContextCtor } : {}),
		},
		writable: true,
		configurable: true,
	});
}

installWindowStub();

interface RecordedAudioRun {
	getCreatedOscillators: () => number;
	getStartedOscillators: () => number;
	getStoppedOscillators: () => number;
	getCreatedFilters: () => number;
	frequencies: number[];
	AudioCtor: () => unknown;
}

function createMockAudioHarness(): RecordedAudioRun {
	let createdOscillators = 0;
	let startedOscillators = 0;
	let stoppedOscillators = 0;
	let createdFilters = 0;
	const frequencies: number[] = [];

	const mockGain = {
		gain: {
			setValueAtTime: () => {},
			linearRampToValueAtTime: () => {},
			exponentialRampToValueAtTime: () => {},
		},
		connect: () => {},
	};

	const mockFilter = {
		type: "lowpass",
		frequency: { setValueAtTime: () => {} },
		Q: { setValueAtTime: () => {} },
		connect: () => {},
	};

	const mockOsc = {
		type: "sine",
		frequency: {
			setValueAtTime: (freq: number) => {
				frequencies.push(freq);
			},
			exponentialRampToValueAtTime: () => {},
		},
		connect: () => {},
		start: () => {
			startedOscillators += 1;
		},
		stop: () => {
			stoppedOscillators += 1;
		},
	};

	const mockCtx = {
		currentTime: 10,
		state: "running",
		destination: {},
		createGain: () => mockGain,
		createBiquadFilter: () => {
			createdFilters += 1;
			return mockFilter;
		},
		createOscillator: () => {
			createdOscillators += 1;
			return mockOsc;
		},
		resume: async () => {},
		suspend: async () => {},
		close: async () => {},
	};

	function AudioCtor() {
		return mockCtx;
	}

	return {
		getCreatedOscillators: () => createdOscillators,
		getStartedOscillators: () => startedOscillators,
		getStoppedOscillators: () => stoppedOscillators,
		getCreatedFilters: () => createdFilters,
		frequencies,
		AudioCtor,
	};
}

function resetSoundFeedbackEnv(audioContextCtor?: () => unknown): void {
	installWindowStub(audioContextCtor);
	mockStorage.clear();
	clearInMemoryStorageCache();
	resetSharedAudioContext();
	SoundFeedbackService.resetInstance();
}

test("SoundFeedbackService: singleton initializes with sane defaults and persists volume", () => {
	resetSoundFeedbackEnv();
	const service = SoundFeedbackService.getInstance();
	assert.equal(service.isEnabled(), true);
	assert.equal(service.isHapticsEnabled(), true);
	assert.equal(service.getVolume(), 0.7);

	service.setVolume(0.85);
	assert.equal(service.getVolume(), 0.85);
	assert.equal(mockStorage.get("dente_sound_feedback_volume"), "0.85");

	service.setEnabled(false);
	assert.equal(service.isEnabled(), false);
	assert.equal(mockStorage.get("dente_sound_feedback_enabled"), "false");
});

test("playOnlineBookingChime and playSlotEndWarningChime stay safe in headless env and respect mute", async () => {
	resetSoundFeedbackEnv();
	const headlessService = SoundFeedbackService.getInstance();
	assert.equal(headlessService.isAudioSupported(), false);
	assert.equal(headlessService.getAudioContext(), null);

	await headlessService.playOnlineBookingChime();
	await headlessService.playSlotEndWarningChime();
	assert.equal(headlessService.getAudioContext(), null);

	const harness = createMockAudioHarness();
	resetSoundFeedbackEnv(harness.AudioCtor);
	const mutedService = SoundFeedbackService.getInstance();
	assert.equal(mutedService.isAudioSupported(), true);
	mutedService.setEnabled(false);

	await mutedService.playOnlineBookingChime();
	await mutedService.playSlotEndWarningChime();
	assert.equal(harness.getCreatedOscillators(), 0);
	mutedService.dispose();
});

test("playSound router dispatches distinct acoustic signatures per SoundEffectType", async () => {
	const harness = createMockAudioHarness();
	resetSoundFeedbackEnv(harness.AudioCtor);
	const service = SoundFeedbackService.getInstance();

	await service.playSound("online_booking_chime");
	assert.deepEqual(harness.frequencies, [440, 660]);
	assert.equal(harness.getCreatedOscillators(), 2);

	harness.frequencies.length = 0;
	await service.playSound("slot_end_warning_chime");
	assert.deepEqual(harness.frequencies, [880, 660]);

	harness.frequencies.length = 0;
	await service.playSound("action_success");
	assert.deepEqual(harness.frequencies, [CHORD_C6_HZ, CHORD_E6_HZ, CHORD_G6_HZ]);

	harness.frequencies.length = 0;
	await service.playSound("warning_alert");
	assert.deepEqual(harness.frequencies, [220, 180]);
	assert.equal(harness.getCreatedFilters(), 1);

	service.dispose();
});

test("synthesizes accurate tones when Web Audio AudioContext is supplied", async () => {
	const harness = createMockAudioHarness();
	resetSoundFeedbackEnv(harness.AudioCtor);
	const customService = SoundFeedbackService.getInstance();

	await customService.playOnlineBookingChime();
	assert.equal(harness.getCreatedOscillators(), 2);
	assert.equal(harness.getStartedOscillators(), 2);
	assert.equal(harness.getStoppedOscillators(), 2);
	assert.deepEqual(harness.frequencies, [440, 660]);

	harness.frequencies.length = 0;
	await customService.playSlotEndWarningChime();
	assert.equal(harness.getCreatedOscillators(), 4);
	assert.equal(harness.getStartedOscillators(), 4);
	assert.equal(harness.getStoppedOscillators(), 4);
	assert.deepEqual(harness.frequencies, [880, 660]);

	customService.dispose();
});
