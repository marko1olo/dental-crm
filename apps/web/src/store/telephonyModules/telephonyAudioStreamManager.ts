import { logger } from "../../utils/logger.js";
import type {
	TelephonyAudioStreamConfig,
	TelephonyAudioStreamStats,
	WebRtcAudioTrackState,
} from "./telephonyClinicalTypes";

declare global {
	interface Window {
		webkitAudioContext?: typeof AudioContext;
	}
}

/**
 * WebRTC Audio Stream Manager for Clinical Telephony SIP/WebRTC Audio.
 * Handles microphone capture with DSP, RTCPeerConnection negotiation,
 * Web Audio AnalyserNode frequency metering, gain control, mute state,
 * and zero-leak resource disposal (Mandates 8b, 8e, 8al).
 */
export class TelephonyAudioStreamManager {
	private localStream: MediaStream | null = null;
	private remoteStream: MediaStream | null = null;
	private audioContext: AudioContext | null = null;
	private gainNode: GainNode | null = null;
	private inputAnalyser: AnalyserNode | null = null;
	private outputAnalyser: AnalyserNode | null = null;
	private inputSourceNode: MediaStreamAudioSourceNode | null = null;
	private remoteSourceNode: MediaStreamAudioSourceNode | null = null;
	private remoteAudioElement: HTMLAudioElement | null = null;
	private peerConnection: RTCPeerConnection | null = null;

	private isMuted = false;
	private volume = 1.0;
	private microphoneError: string | null = null;
	private mediaSessionEpoch = 0;

	private cachedJitterMs = 0;
	private cachedPacketsLost = 0;
	private cachedRoundTripTimeMs = 0;
	private cachedCodecName = "";
	private statsPollingTimer: ReturnType<typeof setInterval> | null = null;

	// Tab Audio Lock (BroadcastChannel arbitration to prevent microphone collisions across tabs)
	private readonly tabId =
		typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
			? crypto.randomUUID()
			: `tab_${Math.random().toString(36).slice(2, 10)}`;
	private audioLockChannel: BroadcastChannel | null = null;
	private isAudioLockedByOtherTab = false;
	private activeAudioLockHolderTabId: string | null = null;
	private hasLocalAudioLock = false;

	constructor(private readonly config: TelephonyAudioStreamConfig = {}) {
		this.initAudioLockChannel();
	}

	/**
	 * Initializes BroadcastChannel arbitration for softphone audio lock across browser tabs.
	 */
	private initAudioLockChannel(): void {
		if (typeof BroadcastChannel === "undefined") return;
		try {
			const bc: BroadcastChannel & { unref?: (() => void) | undefined } = new BroadcastChannel(
				"dente_softphone_audio_lock",
			);
			if (typeof bc.unref === "function") {
				bc.unref();
			}
			this.audioLockChannel = bc;
			this.audioLockChannel.onmessage = (event: MessageEvent) => {
				const data = event.data as { type?: string; tabId?: string } | undefined;
				if (!data || data.tabId === this.tabId) return;

				if (data.type === "LOCK_ACQUIRED") {
					this.isAudioLockedByOtherTab = true;
					this.activeAudioLockHolderTabId = data.tabId ?? null;
				} else if (data.type === "LOCK_RELEASED") {
					if (this.activeAudioLockHolderTabId === data.tabId) {
						this.isAudioLockedByOtherTab = false;
						this.activeAudioLockHolderTabId = null;
					}
				} else if (data.type === "REQUEST_LOCK") {
					if (this.hasLocalAudioLock) {
						this.audioLockChannel?.postMessage({
							type: "LOCK_HELD",
							tabId: this.tabId,
						});
					}
				} else if (data.type === "LOCK_HELD") {
					this.isAudioLockedByOtherTab = true;
					this.activeAudioLockHolderTabId = data.tabId ?? null;
				}
			};

			if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
				window.addEventListener("beforeunload", this.handleBeforeUnload);
			}

			// Broadcast query to discover existing audio lock holder
			this.audioLockChannel.postMessage({
				type: "REQUEST_LOCK",
				tabId: this.tabId,
			});
		} catch (err) {
			logger.warn("[TelephonyAudioStreamManager] Failed to init Tab Audio Lock BroadcastChannel:", err);
		}
	}

	private handleBeforeUnload = (): void => {
		this.releaseAudioLock();
	};

	/**
	 * Returns whether microphone audio stream is currently held by another browser tab.
	 */
	public isLockedByOtherTab(): boolean {
		return this.isAudioLockedByOtherTab;
	}

	/**
	 * Returns identifier of tab currently holding the microphone lock.
	 */
	public getActiveAudioLockHolderTabId(): string | null {
		return this.activeAudioLockHolderTabId;
	}

	/**
	 * Requests tab audio lock before acquiring microphone stream.
	 */
	public requestAudioLock(): boolean {
		if (this.isAudioLockedByOtherTab) {
			return false;
		}
		this.hasLocalAudioLock = true;
		this.audioLockChannel?.postMessage({
			type: "LOCK_ACQUIRED",
			tabId: this.tabId,
		});
		return true;
	}

	/**
	 * Releases tab audio lock when microphone is stopped.
	 */
	public releaseAudioLock(): void {
		if (this.hasLocalAudioLock) {
			this.hasLocalAudioLock = false;
			this.audioLockChannel?.postMessage({
				type: "LOCK_RELEASED",
				tabId: this.tabId,
			});
		}
	}

	/**
	 * Initializes audio context safely with AnalyserNodes without autoplay violations.
	 */
	public ensureAudioContext(): AudioContext | null {
		if (typeof window === "undefined") return null;
		if (!this.audioContext) {
			const AudioContextClass = window.AudioContext || window.webkitAudioContext;
			if (AudioContextClass) {
				try {
					const ctx = new AudioContextClass();
					this.audioContext = ctx;
					const gain = ctx.createGain();
					gain.gain.value = this.volume;
					this.gainNode = gain;

					// Output analyser for remote audio stream playback metering
					const outAnalyser = ctx.createAnalyser();
					outAnalyser.fftSize = 64;
					outAnalyser.smoothingTimeConstant = 0.8;
					this.outputAnalyser = outAnalyser;

					// Input analyser for local microphone audio level metering
					const inAnalyser = ctx.createAnalyser();
					inAnalyser.fftSize = 64;
					inAnalyser.smoothingTimeConstant = 0.8;
					this.inputAnalyser = inAnalyser;

					gain.connect(outAnalyser);
					outAnalyser.connect(ctx.destination);
				} catch (err) {
					logger.warn("[TelephonyAudioStreamManager] Failed to init AudioContext:", err);
				}
			}
		}
		const activeCtx = this.audioContext;
		if (activeCtx && activeCtx.state === "suspended") {
			activeCtx.resume().catch((err: unknown) => {
				logger.debug("[TelephonyAudioStreamManager] AudioContext resume skipped:", err);
			});
		}
		return activeCtx;
	}

	/**
	 * Requests microphone audio stream with configured DSP options.
	 * Handles NotAllowedError gracefully with user-friendly clinical error messages.
	 */
	public async acquireLocalAudioStream(): Promise<MediaStream | null> {
		if (this.isAudioLockedByOtherTab) {
			this.microphoneError = "Микрофон уже используется софтфоном в другой вкладке браузера";
			this.config.onError?.(this.microphoneError);
			return null;
		}

		if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
			this.microphoneError = "Медиа-устройства недоступны в текущей среде";
			return null;
		}

		// Release any prior capture and pin epoch so stale getUserMedia resolves cannot leak tracks after dispose/retry.
		if (this.localStream) {
			for (const track of this.localStream.getTracks()) {
				track.stop();
			}
			this.localStream = null;
		}
		const sessionEpoch = ++this.mediaSessionEpoch;

		// Acquire tab audio lock prior to capturing hardware microphone
		this.requestAudioLock();

		try {
			const constraints: MediaStreamConstraints = {
				audio: {
					echoCancellation: this.config.echoCancellation ?? true,
					noiseSuppression: this.config.noiseSuppression ?? true,
					autoGainControl: this.config.autoGainControl ?? true,
					sampleRate: this.config.sampleRate ?? 48000,
					channelCount: this.config.channelCount ?? 1,
				},
				video: false,
			};
			const stream = await navigator.mediaDevices.getUserMedia(constraints);
			if (sessionEpoch !== this.mediaSessionEpoch) {
				for (const track of stream.getTracks()) {
					track.stop();
				}
				return null;
			}
			this.localStream = stream;
			this.microphoneError = null;

			// Attach to local audio analyser for live speech visualization
			this.ensureAudioContext();
			if (this.audioContext && this.inputAnalyser) {
				if (this.inputSourceNode) {
					try {
						this.inputSourceNode.disconnect();
					} catch (disconnectErr: unknown) {
						logger.debug("[TelephonyAudioStreamManager] inputSourceNode disconnect skipped:", disconnectErr);
					}
				}
				try {
					this.inputSourceNode = this.audioContext.createMediaStreamSource(stream);
					this.inputSourceNode.connect(this.inputAnalyser);
				} catch (err) {
					logger.warn("[TelephonyAudioStreamManager] Could not route mic to AnalyserNode:", err);
				}
			}

			// Add tracks to active RTCPeerConnection if established
			if (this.peerConnection) {
				for (const track of stream.getAudioTracks()) {
					try {
						this.peerConnection.addTrack(track, stream);
					} catch (err) {
						logger.warn("[TelephonyAudioStreamManager] Failed to add audio track to RTCPeerConnection:", err);
					}
				}
			}

			this.applyMuteStateToTracks();
			return stream;
		} catch (err: unknown) {
			if (sessionEpoch !== this.mediaSessionEpoch) {
				return null;
			}
			this.releaseAudioLock();
			const errorObj = err as Error;
			if (errorObj?.name === "NotAllowedError" || errorObj?.name === "PermissionDeniedError") {
				this.microphoneError = "Требуется доступ к микрофону для звонков";
			} else if (errorObj?.name === "NotFoundError" || errorObj?.name === "DevicesNotFoundError") {
				this.microphoneError = "Микрофон не обнаружен в системе";
			} else {
				this.microphoneError = "Не удалось подключить микрофон";
			}
			logger.warn("[TelephonyAudioStreamManager] Failed to acquire mic stream:", this.microphoneError, err);
			this.config.onError?.(this.microphoneError);
			return null;
		}
	}

	/**
	 * Releases microphone capture and frees tab audio lock.
	 */
	public releaseLocalAudioStream(): void {
		this.mediaSessionEpoch += 1;
		if (this.localStream) {
			for (const track of this.localStream.getTracks()) {
				track.stop();
			}
			this.localStream = null;
		}
		if (this.inputSourceNode) {
			try {
				this.inputSourceNode.disconnect();
			} catch (err: unknown) {
				logger.debug("[TelephonyAudioStreamManager] releaseLocalAudioStream disconnect skipped:", err);
			}
			this.inputSourceNode = null;
		}
		this.releaseAudioLock();
	}

	/**
	 * Returns current human-readable microphone permission or hardware error.
	 */
	public getMicrophoneError(): string | null {
		return this.microphoneError;
	}

	/**
	 * Initializes or retrieves active RTCPeerConnection with STUN/TURN servers.
	 */
	public ensurePeerConnection(iceServers?: RTCIceServer[]): RTCPeerConnection | null {
		if (typeof window === "undefined" || !window.RTCPeerConnection) {
			return null;
		}
		if (this.peerConnection && this.peerConnection.connectionState !== "closed") {
			return this.peerConnection;
		}

		try {
			const config: RTCConfiguration = {
				iceServers: iceServers || this.config.iceServers || [
					{ urls: "stun:stun.l.google.com:19302" },
					{ urls: "stun:stun1.l.google.com:19302" },
				],
			};
			this.peerConnection = new window.RTCPeerConnection(config);

			this.peerConnection.ontrack = (event: RTCTrackEvent) => {
				if (event.streams && event.streams[0]) {
					this.attachRemoteAudio(event.streams[0]);
				} else if (event.track) {
					const stream = new MediaStream([event.track]);
					this.attachRemoteAudio(stream);
				}
				this.config.onTrack?.(event);
			};

			this.peerConnection.onicecandidate = (event: RTCPeerConnectionIceEvent) => {
				this.config.onIceCandidate?.(event.candidate);
			};

			this.peerConnection.onconnectionstatechange = () => {
				const state = this.peerConnection?.connectionState ?? "closed";
				this.config.onConnectionStateChange?.(state);
				if (state === "connected") {
					this.startStatsPolling();
				} else if (state === "disconnected" || state === "failed" || state === "closed") {
					this.stopStatsPolling();
				}
			};

			// Attach local tracks if available
			if (this.localStream) {
				for (const track of this.localStream.getAudioTracks()) {
					try {
						this.peerConnection.addTrack(track, this.localStream);
					} catch (err) {
						logger.warn("[TelephonyAudioStreamManager] Failed to attach local audio track:", err);
					}
				}
			}

			return this.peerConnection;
		} catch (err) {
			logger.warn("[TelephonyAudioStreamManager] Failed to init RTCPeerConnection:", err);
			return null;
		}
	}

	/**
	 * Generates SDP offer for outbound or renegotiated calls.
	 */
	public async createOffer(options?: RTCOfferOptions): Promise<RTCSessionDescriptionInit | null> {
		const pc = this.ensurePeerConnection();
		if (!pc) return null;
		try {
			const offer = await pc.createOffer(options);
			await pc.setLocalDescription(offer);
			return offer;
		} catch (err) {
			logger.warn("[TelephonyAudioStreamManager] Error creating SDP offer:", err);
			return null;
		}
	}

	/**
	 * Generates SDP answer for inbound SIP WebRTC calls.
	 */
	public async createAnswer(options?: RTCAnswerOptions): Promise<RTCSessionDescriptionInit | null> {
		if (!this.peerConnection) return null;
		try {
			const answer = await this.peerConnection.createAnswer(options);
			await this.peerConnection.setLocalDescription(answer);
			return answer;
		} catch (err) {
			logger.warn("[TelephonyAudioStreamManager] Error creating SDP answer:", err);
			return null;
		}
	}

	/**
	 * Sets remote SDP description from telephony PBX gateway.
	 */
	public async setRemoteDescription(desc: RTCSessionDescriptionInit): Promise<void> {
		const pc = this.ensurePeerConnection();
		if (!pc) return;
		await pc.setRemoteDescription(new RTCSessionDescription(desc));
	}

	/**
	 * Sets local SDP description.
	 */
	public async setLocalDescription(desc?: RTCSessionDescriptionInit): Promise<void> {
		if (!this.peerConnection) return;
		if (desc) {
			await this.peerConnection.setLocalDescription(new RTCSessionDescription(desc));
		} else {
			await this.peerConnection.setLocalDescription();
		}
	}

	/**
	 * Adds received remote ICE candidate.
	 */
	public async addIceCandidate(candidate: RTCIceCandidateInit | RTCIceCandidate): Promise<void> {
		if (!this.peerConnection) return;
		try {
			await this.peerConnection.addIceCandidate(candidate);
		} catch (err) {
			logger.warn("[TelephonyAudioStreamManager] Error adding ICE candidate:", err);
		}
	}

	/**
	 * Returns current status of local audio tracks.
	 */
	public getLocalTrackStates(): WebRtcAudioTrackState[] {
		if (!this.localStream) return [];
		return this.localStream.getAudioTracks().map((t) => ({
			trackId: t.id,
			kind: "audio",
			enabled: t.enabled,
			muted: t.muted,
			readyState: t.readyState as "live" | "ended",
			label: t.label,
		}));
	}

	/**
	 * Toggles microphone mute state across all local audio tracks.
	 */
	public setMicrophoneMute(muted: boolean): void {
		this.isMuted = muted;
		this.applyMuteStateToTracks();
	}

	/**
	 * Returns whether microphone is currently muted.
	 */
	public isMicrophoneMuted(): boolean {
		return this.isMuted;
	}

	/**
	 * Sets playback volume for active remote stream (0.0 to 1.0).
	 */
	public setStreamVolume(volume: number): void {
		this.volume = Math.max(0, Math.min(1, volume));
		if (this.gainNode) {
			this.gainNode.gain.value = this.volume;
		}
		if (this.remoteAudioElement) {
			this.remoteAudioElement.volume = this.volume;
		}
	}

	/**
	 * Attaches remote MediaStream to AudioContext and HTMLAudioElement for playback.
	 */
	public attachRemoteAudio(
		stream: MediaStream,
		audioEl?: HTMLAudioElement | null,
	): HTMLAudioElement {
		this.remoteStream = stream;
		this.ensureAudioContext();

		if (this.audioContext && this.gainNode && this.outputAnalyser) {
			if (this.remoteSourceNode) {
				try {
					this.remoteSourceNode.disconnect();
				} catch (err: unknown) {
					logger.debug("[TelephonyAudioStreamManager] remoteSourceNode disconnect skipped:", err);
				}
			}
			try {
				this.remoteSourceNode = this.audioContext.createMediaStreamSource(stream);
				this.remoteSourceNode.connect(this.gainNode);
			} catch (err) {
				logger.warn("[TelephonyAudioStreamManager] Could not route remote stream to Web Audio:", err);
			}
		}

		if (audioEl) {
			this.remoteAudioElement = audioEl;
		} else if (!this.remoteAudioElement && typeof document !== "undefined") {
			this.remoteAudioElement = document.createElement("audio");
			this.remoteAudioElement.autoplay = true;
			this.remoteAudioElement.style.display = "none";
			document.body.appendChild(this.remoteAudioElement);
		}

		if (this.remoteAudioElement) {
			this.remoteAudioElement.srcObject = stream;
			this.remoteAudioElement.volume = this.volume;
			this.remoteAudioElement.play().catch((err: unknown) => {
				logger.debug("[TelephonyAudioStreamManager] remoteAudioElement autoplay skipped:", err);
			});
			return this.remoteAudioElement;
		}

		const fallbackAudio = typeof document !== "undefined" ? document.createElement("audio") : ({} as HTMLAudioElement);
		return fallbackAudio;
	}

	/**
	 * Detaches and pauses remote audio stream.
	 */
	public detachRemoteAudio(): void {
		if (this.remoteAudioElement) {
			try {
				this.remoteAudioElement.pause();
				this.remoteAudioElement.srcObject = null;
			} catch (err: unknown) {
				logger.debug("[TelephonyAudioStreamManager] remoteAudioElement pause skipped:", err);
			}
		}
		if (this.remoteSourceNode) {
			try {
				this.remoteSourceNode.disconnect();
			} catch (err: unknown) {
				logger.debug("[TelephonyAudioStreamManager] detachRemoteAudio disconnect skipped:", err);
			}
			this.remoteSourceNode = null;
		}
		if (this.remoteStream) {
			for (const track of this.remoteStream.getTracks()) {
				track.stop();
			}
			this.remoteStream = null;
		}
	}

	/**
	 * Calculates real-time microphone input volume level (0.0 to 1.0) via AnalyserNode.
	 * Returns 0 if muted, disconnected, or stream is absent (pure silence without synthetic mocks).
	 */
	public calculateInputLevel(): number {
		if (this.isMuted || !this.localStream) return 0;
		if (this.inputAnalyser) {
			try {
				const bufferLength = this.inputAnalyser.frequencyBinCount;
				const dataArray = new Uint8Array(bufferLength);
				this.inputAnalyser.getByteFrequencyData(dataArray);
				let sum = 0;
				for (let i = 0; i < bufferLength; i++) {
					sum += dataArray[i] ?? 0;
				}
				const avg = sum / (bufferLength * 255);
				return Math.min(1.0, Number(avg.toFixed(2)));
			} catch (err: unknown) {
				logger.debug("[TelephonyAudioStreamManager] calculateInputLevel skipped:", err);
				return 0;
			}
		}
		return 0;
	}

	/**
	 * Calculates real-time speaker output volume level (0.0 to 1.0) via AnalyserNode.
	 * Returns 0 if remote stream is absent (pure silence without fake synthetic sound).
	 */
	public calculateOutputLevel(): number {
		if (!this.remoteStream) return 0;
		if (this.outputAnalyser) {
			try {
				const bufferLength = this.outputAnalyser.frequencyBinCount;
				const dataArray = new Uint8Array(bufferLength);
				this.outputAnalyser.getByteFrequencyData(dataArray);
				let sum = 0;
				for (let i = 0; i < bufferLength; i++) {
					sum += dataArray[i] ?? 0;
				}
				const avg = (sum / (bufferLength * 255)) * this.volume;
				return Math.min(1.0, Number(avg.toFixed(2)));
			} catch (err: unknown) {
				logger.debug("[TelephonyAudioStreamManager] calculateOutputLevel skipped:", err);
				return 0;
			}
		}
		return 0;
	}

	/**
	 * Generates real-time audio waveform distribution bars for live speech visualizer.
	 * Returns pure silence (zeros) when no active audio stream is attached (Mandates 8e, 8al).
	 */
	public getAudioWaveform(barCount = 12): number[] {
		const targetAnalyser = this.outputAnalyser || this.inputAnalyser;
		if (targetAnalyser && (this.remoteStream || this.localStream)) {
			try {
				const bufferLength = targetAnalyser.frequencyBinCount;
				const dataArray = new Uint8Array(bufferLength);
				targetAnalyser.getByteFrequencyData(dataArray);

				const step = Math.max(1, Math.floor(bufferLength / barCount));
				const bars: number[] = [];
				for (let i = 0; i < barCount; i++) {
					const idx = Math.min(bufferLength - 1, i * step);
					const normalized = (dataArray[idx] ?? 0) / 255;
					bars.push(Math.min(1.0, Number(normalized.toFixed(2))));
				}
				return bars;
			} catch (err: unknown) {
				logger.debug("[TelephonyAudioStreamManager] getAudioWaveform skipped:", err);
			}
		}

		// When no audio stream is active, return pure silence (zeros) without artificial synthetic sine waves
		return Array(barCount).fill(0);
	}

	/**
	 * Polls real-time WebRTC stats from RTCPeerConnection.getStats().
	 */
	public async pollWebRtcStats(): Promise<TelephonyAudioStreamStats> {
		if (this.peerConnection && typeof this.peerConnection.getStats === "function") {
			try {
				const report = await this.peerConnection.getStats();
				let jitterMs: number | undefined;
				let packetsLost: number | undefined;
				let roundTripTimeMs: number | undefined;
				let codecName: string | undefined;

				report.forEach((stat: unknown) => {
					if (typeof stat !== "object" || stat === null) return;
					const statType = Reflect.get(stat, "type");
					const statKind = Reflect.get(stat, "kind");
					if (statType === "inbound-rtp" && statKind === "audio") {
						const jitter = Reflect.get(stat, "jitter");
						const lost = Reflect.get(stat, "packetsLost");
						const rtt = Reflect.get(stat, "roundTripTime");
						if (typeof jitter === "number") jitterMs = Math.round(jitter * 1000);
						if (typeof lost === "number") packetsLost = lost;
						if (typeof rtt === "number") roundTripTimeMs = Math.round(rtt * 1000);
					} else if (statType === "candidate-pair" && Reflect.get(stat, "state") === "succeeded") {
						const curRtt = Reflect.get(stat, "currentRoundTripTime");
						if (typeof curRtt === "number") {
							roundTripTimeMs = Math.round(curRtt * 1000);
						}
					} else if (statType === "codec" && !codecName) {
						const mimeType = Reflect.get(stat, "mimeType");
						const codec = Reflect.get(stat, "codec");
						if (typeof mimeType === "string" && mimeType) codecName = mimeType;
						else if (typeof codec === "string" && codec) codecName = codec;
					}
				});

				if (jitterMs !== undefined) this.cachedJitterMs = jitterMs;
				if (packetsLost !== undefined) this.cachedPacketsLost = packetsLost;
				if (roundTripTimeMs !== undefined) this.cachedRoundTripTimeMs = roundTripTimeMs;
				if (codecName !== undefined) this.cachedCodecName = codecName;
			} catch (err) {
				logger.warn("[TelephonyAudioStreamManager] Failed to read RTCPeerConnection stats:", err);
			}
		}

		const stats = this.getAudioStats();
		this.config.onAudioStatsUpdate?.(stats);
		return stats;
	}

	/**
	 * Returns current audio stats with live AnalyserNode volume levels.
	 * Initializes metrics with 0 / undefined when no active WebRTC stream is polled (DEF-TEL-09).
	 */
	public getAudioStats(): TelephonyAudioStreamStats {
		return {
			inputLevel: this.calculateInputLevel(),
			outputLevel: this.calculateOutputLevel(),
			jitterMs: this.cachedJitterMs,
			packetsLost: this.cachedPacketsLost,
			roundTripTimeMs: this.cachedRoundTripTimeMs,
			codecName: this.cachedCodecName || undefined,
			connectionState: this.peerConnection?.connectionState ?? "uninitialized",
			audioLevelsHistory: this.getAudioWaveform(12),
		};
	}

	/**
	 * Disposes all media streams, WebRTC connections, audio nodes, and context (Zero Leaks).
	 */
	public dispose(): void {
		this.mediaSessionEpoch += 1;
		this.stopStatsPolling();
		this.detachRemoteAudio();

		if (this.peerConnection) {
			try {
				this.peerConnection.onicecandidate = null;
				this.peerConnection.ontrack = null;
				this.peerConnection.onconnectionstatechange = null;
				this.peerConnection.close();
			} catch (err: unknown) {
				logger.debug("[TelephonyAudioStreamManager] peerConnection close skipped:", err);
			}
			this.peerConnection = null;
		}

		if (this.inputSourceNode) {
			try {
				this.inputSourceNode.disconnect();
			} catch (err: unknown) {
				logger.debug("[TelephonyAudioStreamManager] inputSourceNode dispose skipped:", err);
			}
			this.inputSourceNode = null;
		}
		if (this.remoteSourceNode) {
			try {
				this.remoteSourceNode.disconnect();
			} catch (err: unknown) {
				logger.debug("[TelephonyAudioStreamManager] remoteSourceNode dispose skipped:", err);
			}
			this.remoteSourceNode = null;
		}
		if (this.inputAnalyser) {
			try {
				this.inputAnalyser.disconnect();
			} catch (err: unknown) {
				logger.debug("[TelephonyAudioStreamManager] inputAnalyser dispose skipped:", err);
			}
			this.inputAnalyser = null;
		}
		if (this.outputAnalyser) {
			try {
				this.outputAnalyser.disconnect();
			} catch (err: unknown) {
				logger.debug("[TelephonyAudioStreamManager] outputAnalyser dispose skipped:", err);
			}
			this.outputAnalyser = null;
		}
		if (this.gainNode) {
			try {
				this.gainNode.disconnect();
			} catch (err: unknown) {
				logger.debug("[TelephonyAudioStreamManager] gainNode dispose skipped:", err);
			}
			this.gainNode = null;
		}

		if (this.localStream) {
			for (const track of this.localStream.getTracks()) {
				track.stop();
			}
			this.localStream = null;
		}

		if (this.remoteAudioElement && this.remoteAudioElement.parentElement) {
			try {
				this.remoteAudioElement.parentElement.removeChild(this.remoteAudioElement);
			} catch (err: unknown) {
				logger.debug("[TelephonyAudioStreamManager] remoteAudioElement removal skipped:", err);
			}
			this.remoteAudioElement = null;
		}

		if (this.audioContext && this.audioContext.state !== "closed") {
			this.audioContext.close().catch((err: unknown) => {
				logger.debug("[TelephonyAudioStreamManager] audioContext close skipped:", err);
			});
			this.audioContext = null;
		}

		this.releaseAudioLock();
		if (this.audioLockChannel) {
			try {
				this.audioLockChannel.close();
			} catch (err: unknown) {
				logger.debug("[TelephonyAudioStreamManager] audioLockChannel close skipped:", err);
			}
			this.audioLockChannel = null;
		}
		if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
			window.removeEventListener("beforeunload", this.handleBeforeUnload);
		}
	}

	private startStatsPolling(): void {
		if (this.statsPollingTimer) return;
		const timer = setInterval(() => {
			void this.pollWebRtcStats();
		}, 1000);
		if (typeof timer === "object" && timer !== null && "unref" in timer && typeof timer.unref === "function") {
			timer.unref();
		}
		this.statsPollingTimer = timer;
	}

	private stopStatsPolling(): void {
		if (this.statsPollingTimer) {
			clearInterval(this.statsPollingTimer);
			this.statsPollingTimer = null;
		}
	}

	private applyMuteStateToTracks(): void {
		if (!this.localStream) return;
		for (const track of this.localStream.getAudioTracks()) {
			track.enabled = !this.isMuted;
		}
	}
}

/**
 * Singleton factory instance for app-wide WebRTC audio stream management.
 */
let sharedStreamManagerInstance: TelephonyAudioStreamManager | null = null;

export function getSharedTelephonyAudioStreamManager(
	config?: TelephonyAudioStreamConfig,
): TelephonyAudioStreamManager {
	if (!sharedStreamManagerInstance) {
		sharedStreamManagerInstance = new TelephonyAudioStreamManager(config);
	}
	return sharedStreamManagerInstance;
}
