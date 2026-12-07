/**
 * audioNoiseSuppression.ts — Адаптивное шумоподавление для стоматологического кабинета
 * без хардкода: опирается на аппаратный профиль (`perf_tier`) и состояние батареи.
 */

import type { HardwareProfile } from "../../lib/hardwareCapabilities/types";
import { getHardwareProfile } from "../../lib/hardwareCapabilities";

export type AdaptiveNoiseSuppressionMode =
	| "adaptive_spectral_notch"
	| "fast_spectral_gate";

export type AcousticHealthStatus = "good" | "high_noise" | "clipped";

export interface AdaptiveNoiseSuppressionConfig {
	readonly mode: AdaptiveNoiseSuppressionMode;
	readonly highpassHz: number;
	readonly notchFrequenciesHz: readonly number[];
	readonly notchQ: number;
	readonly noiseGateThresholdRms: number;
	readonly enableSoftLimiter: boolean;
	readonly frameSizeSamples: number;
}

export interface AcousticHealthMetrics {
	readonly snrDb: number;
	readonly noiseFloorRms: number;
	readonly speechRms: number;
	readonly status: AcousticHealthStatus;
	readonly hintRu: string | null;
}

export function resolveAdaptiveNoiseSuppressionProfile(
	profile: HardwareProfile = getHardwareProfile(),
): AdaptiveNoiseSuppressionConfig {
	const isLowPowerOrPotato =
		profile.tier === "potato" || profile.isBatterySaving;

	if (isLowPowerOrPotato) {
		return {
			mode: "fast_spectral_gate",
			highpassHz: 110,
			notchFrequenciesHz: [],
			notchQ: 4.5,
			noiseGateThresholdRms: 0.012,
			enableSoftLimiter: true,
			frameSizeSamples: 512,
		};
	}

	return {
		mode: "adaptive_spectral_notch",
		highpassHz: 110,
		notchFrequenciesHz: [4500, 6000],
		notchQ: 6.0,
		noiseGateThresholdRms: 0.008,
		enableSoftLimiter: true,
		frameSizeSamples: 512,
	};
}

interface BiquadState {
	b0: number;
	b1: number;
	b2: number;
	a1: number;
	a2: number;
	x1: number;
	x2: number;
	y1: number;
	y2: number;
}

function createNotchFilter(centerHz: number, sampleRateHz: number, q: number): BiquadState {
	const clampedFreq = Math.min(Math.max(centerHz, 100), sampleRateHz * 0.45);
	const omega = (2 * Math.PI * clampedFreq) / sampleRateHz;
	const alpha = Math.sin(omega) / (2 * Math.max(0.5, q));
	const a0 = 1 + alpha;
	return {
		b0: 1 / a0,
		b1: (-2 * Math.cos(omega)) / a0,
		b2: 1 / a0,
		a1: (-2 * Math.cos(omega)) / a0,
		a2: (1 - alpha) / a0,
		x1: 0,
		x2: 0,
		y1: 0,
		y2: 0,
	};
}

function stepBiquad(state: BiquadState, x0: number): number {
	const y0 =
		state.b0 * x0 +
		state.b1 * state.x1 +
		state.b2 * state.x2 -
		state.a1 * state.y1 -
		state.a2 * state.y2;
	state.x2 = state.x1;
	state.x1 = x0;
	state.y2 = state.y1;
	state.y1 = y0;
	return y0;
}

export class AdaptiveNoiseSuppressionProcessor {
	private readonly config: AdaptiveNoiseSuppressionConfig;
	private readonly sampleRateHz: number;
	private readonly notchFilters: BiquadState[];
	private hpfPrevIn = 0;
	private hpfPrevOut = 0;
	private noiseFloorRms = 0.005;
	private lowSnrAccumulatedMs = 0;
	private lastMetrics: AcousticHealthMetrics = {
		snrDb: 24,
		noiseFloorRms: 0.005,
		speechRms: 0.02,
		status: "good",
		hintRu: null,
	};

	constructor(
		config: AdaptiveNoiseSuppressionConfig = resolveAdaptiveNoiseSuppressionProfile(),
		sampleRateHz = 16000,
	) {
		this.config = config;
		this.sampleRateHz = Math.max(8000, sampleRateHz);
		this.notchFilters = config.notchFrequenciesHz.map((hz) =>
			createNotchFilter(hz, this.sampleRateHz, config.notchQ),
		);
	}

	public getConfig(): AdaptiveNoiseSuppressionConfig {
		return this.config;
	}

	public getHealthMetrics(): AcousticHealthMetrics {
		return this.lastMetrics;
	}

	public processFrame(input: Float32Array): {
		readonly output: Float32Array;
		readonly hasSpeech: boolean;
		readonly metrics: AcousticHealthMetrics;
	} {
		const len = input.length;
		const output = new Float32Array(len);
		if (len === 0) {
			return { output, hasSpeech: false, metrics: this.lastMetrics };
		}

		const rc = 1 / (2 * Math.PI * this.config.highpassHz);
		const dt = 1 / this.sampleRateHz;
		const hpfAlpha = rc / (rc + dt);

		let sumSquares = 0;
		let clippedSamples = 0;

		for (let i = 0; i < len; i += 1) {
			const raw = input[i] ?? 0;
			if (Math.abs(raw) >= 0.98) {
				clippedSamples += 1;
			}

			// 1. High-pass filter (срезает гул компрессора и шаги)
			const hpf = hpfAlpha * (this.hpfPrevOut + raw - this.hpfPrevIn);
			this.hpfPrevIn = raw;
			this.hpfPrevOut = hpf;

			// 2. Адаптивные notch-фильтры для турбины (только при perf_tier !== potato)
			let filtered = hpf;
			for (const notch of this.notchFilters) {
				filtered = stepBiquad(notch, filtered);
			}

			// 3. Soft-limiter tanh
			const limited = this.config.enableSoftLimiter ? Math.tanh(filtered) : filtered;
			output[i] = limited;
			sumSquares += limited * limited;
		}

		const frameRms = Math.sqrt(sumSquares / len);
		const gateThreshold = Math.max(
			this.config.noiseGateThresholdRms,
			this.noiseFloorRms * 1.85,
		);
		const hasSpeech = frameRms >= gateThreshold;

		if (!hasSpeech) {
			this.noiseFloorRms = this.noiseFloorRms * 0.92 + frameRms * 0.08;
			for (let i = 0; i < len; i += 1) {
				output[i] = (output[i] ?? 0) * 0.15;
			}
		}

		const safeNoise = Math.max(1e-5, this.noiseFloorRms);
		const snrDb = Math.max(
			0,
			Math.min(60, 20 * Math.log10(Math.max(frameRms, safeNoise) / safeNoise)),
		);
		const frameDurationMs = (len / this.sampleRateHz) * 1000;

		if (snrDb < 4 && hasSpeech) {
			this.lowSnrAccumulatedMs += frameDurationMs;
		} else {
			this.lowSnrAccumulatedMs = Math.max(0, this.lowSnrAccumulatedMs - frameDurationMs * 0.5);
		}

		const clipRatio = clippedSamples / len;
		let status: AcousticHealthStatus = "good";
		let hintRu: string | null = null;
		if (clipRatio > 0.05) {
			status = "clipped";
			hintRu = "Микрофон перегружен — держите его чуть дальше";
		} else if (this.lowSnrAccumulatedMs >= 5000) {
			status = "high_noise";
			hintRu = "Высокий шум — поднесите микрофон ближе";
		}

		this.lastMetrics = {
			snrDb: Number(snrDb.toFixed(1)),
			noiseFloorRms: Number(this.noiseFloorRms.toFixed(5)),
			speechRms: Number(frameRms.toFixed(5)),
			status,
			hintRu,
		};

		return { output, hasSpeech, metrics: this.lastMetrics };
	}

	public reset(): void {
		this.hpfPrevIn = 0;
		this.hpfPrevOut = 0;
		this.noiseFloorRms = 0.005;
		this.lowSnrAccumulatedMs = 0;
		for (const filter of this.notchFilters) {
			filter.x1 = 0;
			filter.x2 = 0;
			filter.y1 = 0;
			filter.y2 = 0;
		}
		this.lastMetrics = {
			snrDb: 24,
			noiseFloorRms: 0.005,
			speechRms: 0.02,
			status: "good",
			hintRu: null,
		};
	}
}
