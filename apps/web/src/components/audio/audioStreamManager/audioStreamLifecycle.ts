/**
 * audioStreamLifecycle.ts — Управление жизненным циклом Web Audio узлов, захвата и очистки.
 * Строго <= 120 строк по Мандату 8b.
 */

import { logger } from "../../../utils/logger";
import {
	DENTAL_AUDIO_WORKLET_PROCESSOR_NAME,
	registerDentalAudioWorklet,
	releaseAudioWorkletBlobUrl,
	retainAudioWorkletBlobUrl,
} from "../AudioWorkletProcessor";
import {
	createAudioContext,
	requestMicrophoneStream,
	buildDentalFilterChain,
	disconnectNode,
	stopMediaStreamTracks,
	closeAudioContext,
} from "./audioContextFactory";
import { setupScriptProcessorFallback } from "./audioStreamFallback";
import type { DentalAudioFilterNodes, ResolvedAudioStreamManagerConfig } from "./types";

export interface AudioStreamNodes extends DentalAudioFilterNodes {
	audioContext: AudioContext;
	mediaStream: MediaStream;
	sourceNode: MediaStreamAudioSourceNode;
	workletNode: AudioWorkletNode | null;
	scriptProcessorNode: ScriptProcessorNode | null;
	muteGainNode: GainNode | null;
}

export async function startAudioStreamCapture(
	config: ResolvedAudioStreamManagerConfig,
	onChunk: (pcm: Int16Array, rms: number) => void,
	isPaused: () => boolean,
	isRunning: () => boolean,
): Promise<AudioStreamNodes> {
	const mediaStream = await requestMicrophoneStream();
	let audioContext: AudioContext | null = null;
	let sourceNode: MediaStreamAudioSourceNode | null = null;
	let filterNodes: DentalAudioFilterNodes | null = null;
	let workletNode: AudioWorkletNode | null = null;
	let scriptProcessorNode: ScriptProcessorNode | null = null;
	let muteGainNode: GainNode | null = null;
	let retainedWorkletUrl = false;

	try {
		audioContext = createAudioContext();
		if (audioContext.state === "suspended") {
			await audioContext.resume();
		}

		sourceNode = audioContext.createMediaStreamSource(mediaStream);
		filterNodes = buildDentalFilterChain(audioContext, sourceNode, config.filterOptions);
		const analyser = filterNodes.analyserNode;
		if (!analyser) throw new Error("Failed to initialize analyser node");

		retainAudioWorkletBlobUrl();
		retainedWorkletUrl = true;
		const workletRegistered = await registerDentalAudioWorklet(audioContext);
		if (workletRegistered) {
			try {
				const worklet = new AudioWorkletNode(audioContext, DENTAL_AUDIO_WORKLET_PROCESSOR_NAME, {
					processorOptions: {
						targetSampleRate: config.targetSampleRate,
						chunkSize: config.chunkSize,
						rmsThreshold: config.vadOptions.speechThresholdRms,
					},
				});
				worklet.port.onmessage = (event) => {
					if (isPaused() || !isRunning()) return;
					const msg = event.data;
					if (msg?.type === "pcm_chunk") onChunk(msg.pcm, msg.rms);
				};
				analyser.connect(worklet);
				workletNode = worklet;
			} catch (workletError) {
				logger.warn("[AudioStream] Worklet failed, using fallback:", workletError);
				const fallback = setupScriptProcessorFallback(analyser, audioContext, config.targetSampleRate, onChunk, isPaused, isRunning);
				scriptProcessorNode = fallback.scriptProcessorNode;
				muteGainNode = fallback.muteGainNode;
			}
		} else {
			const fallback = setupScriptProcessorFallback(analyser, audioContext, config.targetSampleRate, onChunk, isPaused, isRunning);
			scriptProcessorNode = fallback.scriptProcessorNode;
			muteGainNode = fallback.muteGainNode;
		}

		return { ...filterNodes, audioContext, mediaStream, sourceNode, workletNode, scriptProcessorNode, muteGainNode };
	} catch (err) {
		disposeAudioStreamNodes({
			workletNode,
			scriptProcessorNode,
			muteGainNode,
			highpassFilter: filterNodes?.highpassFilter ?? null,
			lowpassFilter: filterNodes?.lowpassFilter ?? null,
			notchFilter: filterNodes?.notchFilter ?? null,
			notch2Filter: filterNodes?.notch2Filter ?? null,
			compressorNode: filterNodes?.compressorNode ?? null,
			limiterNode: filterNodes?.limiterNode ?? null,
			gainNode: filterNodes?.gainNode ?? null,
			analyserNode: filterNodes?.analyserNode ?? null,
			sourceNode,
			mediaStream,
			audioContext,
		});
		if (!retainedWorkletUrl) {
			releaseAudioWorkletBlobUrl();
		}
		throw err;
	}
}

export function disposeAudioStreamNodes(nodes: {
	workletNode: AudioWorkletNode | null;
	scriptProcessorNode: ScriptProcessorNode | null;
	muteGainNode: GainNode | null;
	highpassFilter: BiquadFilterNode | null;
	lowpassFilter: BiquadFilterNode | null;
	notchFilter: BiquadFilterNode | null;
	notch2Filter: BiquadFilterNode | null;
	compressorNode: DynamicsCompressorNode | null;
	limiterNode: DynamicsCompressorNode | null;
	gainNode: GainNode | null;
	analyserNode: AnalyserNode | null;
	sourceNode: MediaStreamAudioSourceNode | null;
	mediaStream: MediaStream | null;
	audioContext: AudioContext | null;
}): void {
	if (nodes.workletNode) {
		try { nodes.workletNode.port.onmessage = null; } catch (err) { logger.warn("[AudioStream] worklet err", err); }
		disconnectNode(nodes.workletNode, "workletNode");
	}
	if (nodes.scriptProcessorNode) {
		try { nodes.scriptProcessorNode.onaudioprocess = null; } catch (err) { logger.warn("[AudioStream] script err", err); }
		disconnectNode(nodes.scriptProcessorNode, "scriptProcessorNode");
	}
	disconnectNode(nodes.muteGainNode, "muteGainNode");
	[nodes.highpassFilter, nodes.lowpassFilter, nodes.notchFilter, nodes.notch2Filter].forEach((n) => disconnectNode(n, "filter"));
	[nodes.compressorNode, nodes.limiterNode, nodes.gainNode, nodes.analyserNode, nodes.sourceNode].forEach((n) => disconnectNode(n, "node"));
	if (nodes.mediaStream) stopMediaStreamTracks(nodes.mediaStream);
	if (nodes.audioContext) closeAudioContext(nodes.audioContext);
	releaseAudioWorkletBlobUrl();
}
