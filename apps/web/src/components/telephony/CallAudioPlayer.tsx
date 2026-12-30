import React, { useEffect, useMemo, useRef, useState } from "react";
import { getDenteAuthHeaders } from "../../lib/denteRequestHeaders";
import { clientLogger } from "../../services/logging/clientLogger";
import {
	CallAudioEmptyState,
	CallAudioPlaybackControls,
	CallAudioTranscriptView,
	CallAudioWaveformBar,
	useCallAudioPlayerState,
} from "./audioPlayer";
import type { CallAudioPlayerProps } from "./audioPlayer/types";

// Re-export all subcomponents and types for 100% backward compatibility
export * from "./audioPlayer";

export interface LoadCallAudioStreamParams {
	readonly recordingUrl?: string | null | undefined;
	readonly streamEndpoint: string;
	readonly signal: AbortSignal;
	readonly fetchFn?: typeof fetch | undefined;
	readonly getHeaders?: (() => HeadersInit) | undefined;
	readonly createObjectUrl?: ((blob: Blob) => string) | undefined;
	readonly revokeBlob: () => void;
	readonly onActiveBlob: (url: string) => void;
	readonly setBlobAudioSrc: (src: string) => void;
	readonly setPlaybackError: (hasError: boolean) => void;
}

/**
 * Loads an authorized call recording stream into a local blob URL with abort & race protection.
 */
export async function loadCallAudioStream({
	recordingUrl,
	streamEndpoint,
	signal,
	fetchFn = fetch,
	getHeaders = getDenteAuthHeaders,
	createObjectUrl = (blob) => URL.createObjectURL(blob),
	revokeBlob,
	onActiveBlob,
	setBlobAudioSrc,
	setPlaybackError,
}: LoadCallAudioStreamParams): Promise<void> {
	if (!recordingUrl || recordingUrl.trim() === "") {
		revokeBlob();
		setBlobAudioSrc("");
		setPlaybackError(false);
		return;
	}
	const trimmed = recordingUrl.trim();
	if (trimmed.startsWith("blob:")) {
		onActiveBlob(trimmed);
		setBlobAudioSrc(trimmed);
		setPlaybackError(false);
		return;
	}
	if (!streamEndpoint) {
		setPlaybackError(true);
		revokeBlob();
		setBlobAudioSrc("");
		return;
	}

	setPlaybackError(false);
	try {
		const res = await fetchFn(streamEndpoint, { headers: getHeaders(), signal });
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		const blob = await res.blob();
		if (signal.aborted) return;
		revokeBlob();
		const newUrl = createObjectUrl(blob);
		onActiveBlob(newUrl);
		setBlobAudioSrc(newUrl);
		setPlaybackError(false);
	} catch (err: unknown) {
		if (signal.aborted || (err instanceof Error && err.name === "AbortError")) return;
		clientLogger.warn("[CallAudioPlayer] Failed to load call recording stream:", err);
		setPlaybackError(true);
		revokeBlob();
		setBlobAudioSrc("");
	}
}

/**
 * CallAudioPlayer — Canonical SSOT Call Recording Player (Mandates 8b sweet spot, 8e, Apple HIG).
 * Decomposed into modular architecture under ./audioPlayer/ with <200 lines facade.
 * Single Primary CTA var(--primary), Touch Targets >= 44x44px, Zero-mock fallback states.
 */
export function CallAudioPlayer({
	recordingUrl,
	eventId,
	durationSeconds = 0,
	seed,
	transcript,
}: CallAudioPlayerProps): React.JSX.Element {
	const p = useCallAudioPlayerState(recordingUrl, durationSeconds, seed, transcript);

	// Explicit cleanup on component unmount (prevents audio leaks and dangling DOM streams)
	useEffect(() => {
		return () => {
			if (p.audioRef.current) {
				p.audioRef.current.pause();
				p.audioRef.current.currentTime = 0;
				p.audioRef.current.src = "";
				try { p.audioRef.current.removeAttribute("src"); } catch (err) { clientLogger.warn("[CallAudioPlayer] removeAttribute:", err); }
				p.audioRef.current.load();
			}
		};
	}, [p.audioRef]);

	const [blobAudioSrc, setBlobAudioSrc] = useState<string>("");
	const activeBlobRef = useRef<string>("");

	const revokeBlob = () => {
		if (activeBlobRef.current && activeBlobRef.current.startsWith("blob:")) {
			try { URL.revokeObjectURL(activeBlobRef.current); } catch (err) { clientLogger.warn("[CallAudioPlayer] revokeBlob:", err); }
			activeBlobRef.current = "";
		}
	};

	// Resolve canonical protected stream endpoint without leaking tokens into query params
	const streamEndpoint = useMemo(() => {
		const recordingsPrefix = "/api/telephony/recordings/";
		if (eventId && /^[0-9a-fA-F-]{36}$/.test(eventId.trim())) {
			return `/api/telephony/recordings/${eventId.trim()}/stream`;
		}
		if (!recordingUrl || recordingUrl.trim() === "") return "";
		const trimmed = recordingUrl.trim();
		if (/^[0-9a-fA-F-]{36}$/.test(trimmed)) return `/api/telephony/recordings/${trimmed}/stream`;
		if (trimmed.startsWith(recordingsPrefix)) return trimmed.split("?")[0] ?? "";
		if (trimmed.startsWith("blob:")) return trimmed;
		const uuidMatch = trimmed.match(/[0-9a-fA-F-]{36}/);
		return uuidMatch ? `/api/telephony/recordings/${uuidMatch[0]}/stream` : "";
	}, [recordingUrl, eventId]);

	// Authorized fetch to create local secure blob URL — prevents CORS, 401, dangling fetches and memory leaks
	useEffect(() => {
		const controller = new AbortController();
		void loadCallAudioStream({
			recordingUrl,
			streamEndpoint,
			signal: controller.signal,
			revokeBlob,
			onActiveBlob: (url) => {
				if (activeBlobRef.current && activeBlobRef.current.startsWith("blob:") && activeBlobRef.current !== url) {
					try { URL.revokeObjectURL(activeBlobRef.current); } catch (err) { clientLogger.warn("[CallAudioPlayer] revokeBlob:", err); }
				}
				activeBlobRef.current = url;
			},
			setBlobAudioSrc,
			setPlaybackError: p.setPlaybackError,
		});

		return () => {
			controller.abort();
			revokeBlob();
		};
	}, [recordingUrl, eventId, streamEndpoint]);

	if (!recordingUrl || recordingUrl.trim() === "") {
		return (
			<CallAudioEmptyState
				transcriptUtterances={p.transcriptUtterances}
				currentTime={p.currentTime}
				onSeekToUtterance={p.handleSeekToUtterance}
				showTranscript={p.showTranscript}
				onToggleShowTranscript={() => p.setShowTranscript((prev) => !prev)}
				copiedTranscript={p.copiedTranscript}
				onCopyTranscript={p.handleCopyTranscript}
			/>
		);
	}

	return (
		<div
			data-testid="call-audio-player"
			className="p-3.5 rounded-2xl bg-[var(--paper-subtle)] border border-[var(--line)] text-[var(--ink)] text-xs flex flex-col gap-3 shadow-xs"
		>
			<audio
				ref={p.audioRef}
				src={blobAudioSrc || undefined}
				onTimeUpdate={p.handleTimeUpdate}
				onLoadedMetadata={p.handleTimeUpdate}
				onEnded={() => p.setIsPlaying(false)}
				onError={() => {
					p.setIsPlaying(false);
					p.setPlaybackError(true);
				}}
			>
				<track kind="captions" />
			</audio>

			{p.playbackError && (
				<div
					data-testid="call-audio-playback-error"
					className="px-2.5 py-1.5 rounded-xl bg-[var(--danger-soft)] border border-[var(--danger)]/35 text-[var(--danger)] text-xs font-semibold"
				>
					Не удалось загрузить запись звонка — нет связи или файл недоступен. Попробуйте открыть звонок снова.
				</div>
			)}

			<CallAudioPlaybackControls
				isPlaying={p.isPlaying}
				onTogglePlay={p.togglePlay}
				currentTime={p.currentTime}
				audioDuration={p.audioDuration}
				onSkip={p.handleSkip}
				playbackSpeed={p.playbackSpeed}
				onSetPlaybackSpeed={p.setPlaybackSpeed}
				isMuted={p.isMuted}
				onToggleMute={p.toggleMute}
				recordingUrl={recordingUrl}
				blobAudioSrc={blobAudioSrc}
			/>

			<CallAudioWaveformBar
				waveformBars={p.waveformBars}
				progressPct={p.progressPct}
				currentTime={p.currentTime}
				audioDuration={p.audioDuration}
				onSeek={p.handleSeek}
				onSkip={p.handleSkip}
			/>

			<CallAudioTranscriptView
				transcriptUtterances={p.transcriptUtterances}
				currentTime={p.currentTime}
				onSeekToUtterance={p.handleSeekToUtterance}
				showTranscript={p.showTranscript}
				onToggleShowTranscript={() => p.setShowTranscript((prev) => !prev)}
				copiedTranscript={p.copiedTranscript}
				onCopyTranscript={p.handleCopyTranscript}
			/>
		</div>
	);
}

export default CallAudioPlayer;
