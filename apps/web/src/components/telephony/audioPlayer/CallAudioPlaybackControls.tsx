import {
	Download,
	Pause,
	Play,
	RotateCcw,
	RotateCw,
	Volume2,
	VolumeX,
} from "lucide-react";
import React, { useState } from "react";
import { getDenteAuthHeaders } from "../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../services/logging/clientLogger";
import { formatDurationTimer } from "../../../store/telephonyStore";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui/DenteButton";
import {
	CALL_AUDIO_PLAYBACK_SPEEDS,
	type CallAudioPlaybackControlsProps,
} from "./types";

export function CallAudioPlaybackControls({
	isPlaying,
	onTogglePlay,
	currentTime,
	audioDuration,
	onSkip,
	playbackSpeed,
	onSetPlaybackSpeed,
	isMuted,
	onToggleMute,
	recordingUrl,
	blobAudioSrc,
}: CallAudioPlaybackControlsProps) {
	const [isDownloading, setIsDownloading] = useState(false);

	const handleDownload = async () => {
		const inMemoryBlob = (blobAudioSrc && blobAudioSrc.startsWith("blob:")) ? blobAudioSrc : null;
		if (inMemoryBlob) {
			const a = document.createElement("a");
			a.href = inMemoryBlob;
			a.download = `call-record-${Date.now()}.mp3`;
			document.body.appendChild(a);
			a.click();
			document.body.removeChild(a);
			return;
		}

		if (!recordingUrl || isDownloading) return;

		try {
			setIsDownloading(true);
			const headers = getDenteAuthHeaders();
			const res = await fetch(recordingUrl, { headers });
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			const blob = await res.blob();
			const tempBlobUrl = URL.createObjectURL(blob);
			const a = document.createElement("a");
			a.href = tempBlobUrl;
			a.download = `call-record-${Date.now()}.mp3`;
			document.body.appendChild(a);
			a.click();
			document.body.removeChild(a);
			setTimeout(() => {
				try {
					URL.revokeObjectURL(tempBlobUrl);
				} catch (revokeErr: unknown) {
					clientLogger.debug("[CallAudioPlaybackControls] revokeObjectURL:", revokeErr);
				}
			}, 2000);
		} catch (err: unknown) {
			clientLogger.error("[CallAudioPlaybackControls] Download failed:", err);
			showToast("Не удалось скачать запись", "error");
		} finally {
			setIsDownloading(false);
		}
	};

	return (
		<div className="flex flex-wrap items-center justify-between gap-2.5">
			<div className="flex items-center gap-2">
				{/* Apple HIG Touch Target >= 44x44px with desktop clinical density classes */}
				<DenteButton
					variant="primary"
					size="md"
					type="button"
					onClick={onTogglePlay}
					className="dnt-player-play-btn min-h-[44px] min-w-[44px] w-11 h-11 sm:min-h-[36px] sm:min-w-[36px] sm:w-9 sm:h-9 rounded-xl px-0 touch-manipulation"
					title={isPlaying ? "Пауза" : "Воспроизвести запись"}
					aria-label={isPlaying ? "Пауза" : "Воспроизвести запись"}
					data-testid="call-audio-player-toggle"
					leftIcon={
						isPlaying ? (
							<Pause size={18} className="shrink-0 text-white fill-white" />
						) : (
							<Play size={18} className="shrink-0 ml-0.5 text-white fill-white" />
						)
					}
				/>

				{/* Skip buttons: min-h-[32px] min-w-[32px] h-8 w-8 with 44px mobile touch targets */}
				<DenteButton
					variant="secondary"
					size="sm"
					type="button"
					onClick={() => onSkip(-10)}
					className="min-h-[44px] min-w-[44px] sm:min-h-[32px] sm:min-w-[32px] h-11 w-11 sm:h-8 sm:w-8 px-0 rounded-xl"
					title="Назад на 10 сек"
					aria-label="Назад на 10 секунд"
					leftIcon={<RotateCcw size={16} className="shrink-0 text-current" />}
				/>
				<DenteButton
					variant="secondary"
					size="sm"
					type="button"
					onClick={() => onSkip(10)}
					className="min-h-[44px] min-w-[44px] sm:min-h-[32px] sm:min-w-[32px] h-11 w-11 sm:h-8 sm:w-8 px-0 rounded-xl"
					title="Вперед на 10 сек"
					aria-label="Вперед на 10 секунд"
					leftIcon={<RotateCw size={16} className="shrink-0 text-current" />}
				/>

				<span className="font-mono text-xs text-[var(--ink,#0f172a)] font-bold pl-1">
					{formatDurationTimer(currentTime)} / {formatDurationTimer(audioDuration)}
				</span>
			</div>

			<div className="flex items-center gap-1.5">
				<div className="dente-segmented-bar" role="group" aria-label="Скорость воспроизведения">
					{CALL_AUDIO_PLAYBACK_SPEEDS.map((s) => (
						<DenteButton
							key={s}
							variant={playbackSpeed === s ? "secondary" : "ghost"}
							size="sm"
							type="button"
							onClick={() => onSetPlaybackSpeed(s)}
							className={`dente-segmented-item min-h-[32px] sm:min-h-[28px] h-auto px-2.5 py-1 text-xs font-bold ${
								playbackSpeed === s ? "is-active active" : ""
							}`}
							title={`Скорость ${s}x`}
						>
							{s}x
						</DenteButton>
					))}
				</div>
				<DenteButton
					variant="secondary"
					size="sm"
					type="button"
					onClick={onToggleMute}
					className="min-h-[44px] min-w-[44px] sm:min-h-[32px] sm:min-w-[32px] h-11 w-11 sm:h-8 sm:w-8 px-0 rounded-xl"
					title={isMuted ? "Включить звук" : "Выключить звук"}
					aria-label={isMuted ? "Включить звук" : "Выключить звук"}
					leftIcon={
						isMuted ? (
							<VolumeX size={16} className="shrink-0 text-[var(--danger,#ef4444)]" />
						) : (
							<Volume2 size={16} className="shrink-0 text-current" />
						)
					}
				/>
				{recordingUrl && (
					<DenteButton
						variant="secondary"
						size="sm"
						type="button"
						onClick={handleDownload}
						disabled={isDownloading}
						className="min-h-[44px] min-w-[44px] sm:min-h-[32px] sm:min-w-[32px] h-11 w-11 sm:h-8 sm:w-8 px-0 rounded-xl"
						title="Скачать запись разговора (MP3)"
						aria-label="Скачать запись разговора"
						leftIcon={<Download size={16} className="shrink-0 text-current" />}
					/>
				)}
			</div>
		</div>
	);
}
