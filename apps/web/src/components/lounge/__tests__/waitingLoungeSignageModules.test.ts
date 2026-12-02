import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatDoctorDisplay, maskPatientName } from "../patientNameMasker";
import { playCallingChime } from "../loungeChimeAudio";

describe("Lounge Signage Modules & 152-FZ Privacy", () => {
	it("masks patient full names reliably under 152-FZ to prevent disclosure", () => {
		// Полное ФИО -> Фамилия И. О.
		assert.equal(maskPatientName("Иванов Иван Иванович"), "Иванов И. И.");
		assert.equal(maskPatientName("Петрова Светлана Николаевна"), "Петрова С. Н.");
		// Фамилия и имя -> Фамилия И.
		assert.equal(maskPatientName("Сидоров Алексей"), "Сидоров А.");
		// Одно имя или фамилия
		assert.equal(maskPatientName("Анна"), "Анна");
		// Двойная фамилия
		assert.equal(maskPatientName("Мамин-Сибиряк Дмитрий Наркисович"), "Мамин-Сибиряк Д. Н.");
		// Пустые / некорректные значения
		assert.equal(maskPatientName(""), "Пациент");
		assert.equal(maskPatientName(null), "Пациент");
		assert.equal(maskPatientName(undefined), "Пациент");
	});

	it("formats doctor names in compact clinical format", () => {
		assert.equal(formatDoctorDisplay("Зубов Андрей Владимирович"), "Зубов А. В.");
		assert.equal(formatDoctorDisplay("Д-р Смирнова Ольга"), "Смирнова О.");
		assert.equal(formatDoctorDisplay("Кузнецов"), "Кузнецов");
		assert.equal(formatDoctorDisplay(""), "Дежурный врач");
		assert.equal(formatDoctorDisplay(null), "Дежурный врач");
	});

	it("executes playCallingChime safely in SSR and synthesizes D5->A5 chime when AudioContext is present", () => {
		// 1. SSR / no window
		playCallingChime();

		// 2. Browser AudioContext mock
		const originalWindow = (globalThis as { window?: unknown }).window;
		const frequencies: number[] = [];
		const starts: number[] = [];
		const stops: number[] = [];
		let closed = false;

		class MockAudioContext {
			currentTime = 1.0;
			state = "running";
			destination = {};
			createOscillator() {
				return {
					type: "sine",
					frequency: {
						setValueAtTime: (freq: number) => {
							frequencies.push(freq);
						},
					},
					connect: () => {},
					start: (t: number) => {
						starts.push(t);
					},
					stop: (t: number) => {
						stops.push(t);
					},
				};
			}
			createGain() {
				return {
					gain: {
						setValueAtTime: () => {},
						exponentialRampToValueAtTime: () => {},
					},
					connect: () => {},
				};
			}
			close() {
				closed = true;
				this.state = "closed";
				return Promise.resolve();
			}
		}

		const originalSetTimeout = globalThis.setTimeout;
		try {
			(globalThis as { window?: unknown }).window = { AudioContext: MockAudioContext };
			globalThis.setTimeout = ((fn: () => void) => {
				fn();
				return 0 as unknown as ReturnType<typeof setTimeout>;
			}) as typeof setTimeout;

			playCallingChime();
			assert.deepEqual(frequencies, [587.33, 880]);
			assert.equal(starts.length, 2);
			assert.equal(stops.length, 2);
			assert.equal(closed, true);
		} finally {
			globalThis.setTimeout = originalSetTimeout;
			(globalThis as { window?: unknown }).window = originalWindow;
		}
	});
});
