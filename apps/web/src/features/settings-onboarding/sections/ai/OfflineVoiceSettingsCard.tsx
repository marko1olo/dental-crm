/**
 * @file apps/web/src/features/settings-onboarding/sections/ai/OfflineVoiceSettingsCard.tsx
 * @description Server-first microphone & headset check card in AI/Voice settings (Mandate 8zg, Part 20).
 * Honest clinical Russian UI without fake downloadable offline STT packs or hardcoded model IDs.
 * Preserves real browser microphone RMS probing with full MediaStream & AudioContext cleanup.
 */

import { CheckCircle2, Mic, Square, Volume2 } from "lucide-react";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { DenteBadge, DenteButton, DenteCard } from "../../../../components/ui";
import { clientLogger } from "../../../../services/logging/clientLogger";

/** Kept as type aliases for backwards compatibility with section barrel exports. */
export type OfflineVoicePackKey = string;

export type OfflineVoicePackState =
	| "not_downloaded"
	| "downloading"
	| "ready"
	| "error";

export interface OfflineVoicePackUiItem {
	readonly id: OfflineVoicePackKey;
	readonly labelRu: string;
	readonly descriptionRu: string;
	readonly sizeMb: number;
	readonly recommended?: boolean | undefined;
	readonly status: OfflineVoicePackState;
	readonly progressPct: number;
	readonly errorMessage?: string | null | undefined;
}

export interface OfflineVoiceSettingsCardProps {
	readonly enabled?: boolean | undefined;
	readonly selectedPackId?: OfflineVoicePackKey | undefined;
	readonly initialPacks?: readonly OfflineVoicePackUiItem[] | undefined;
	readonly onToggleEnabled?: ((nextEnabled: boolean) => void) | undefined;
	readonly onSelectPack?: ((packId: OfflineVoicePackKey) => void) | undefined;
	readonly onDownloadPack?:
		| ((
				packId: OfflineVoicePackKey,
				onProgress: (pct: number) => void,
				signal: AbortSignal,
		  ) => Promise<{
				readonly ok: boolean;
				readonly errorMessage?: string | null | undefined;
		  }>)
		| undefined;
	readonly onDeletePack?:
		| ((
				packId: OfflineVoicePackKey,
		  ) => Promise<{ readonly ok: boolean; readonly freedMb?: number | undefined }>)
		| undefined;
	readonly onMicCheck?:
		| (() => Promise<{ readonly transcript: string; readonly peakLevel: number }>)
		| undefined;
}

/** Empty by design: dictation runs on the server without hardcoded local model catalogs in UI. */
export const DEFAULT_OFFLINE_VOICE_PACKS: readonly OfflineVoicePackUiItem[] = [];

export const MIC_SIGNAL_RMS_THRESHOLD = 0.015;
export const MIC_PROBE_DURATION_MS = 3_000;
export const MIC_PROBE_SAMPLE_INTERVAL_MS = 120;

export const MIC_SIGNAL_CONFIRMED_MESSAGE =
	"Микрофон слышит голос. Диктовка идёт через сервер клиники.";
export const MIC_SIGNAL_CONFIRMED_NO_STT_MESSAGE = MIC_SIGNAL_CONFIRMED_MESSAGE;
export const MIC_NO_SIGNAL_MESSAGE =
	"Сигнал не обнаружен. Проверьте выбранный микрофон и повторите проверку.";
export const MIC_UNAVAILABLE_MESSAGE =
	"Микрофон недоступен в текущем окне. Разрешите доступ к микрофону в настройках системы.";
export const MIC_ANALYSER_UNAVAILABLE_MESSAGE =
	"Доступ к микрофону получен, но измерить уровень сигнала не удалось. Проверьте настройки звука и повторите проверку.";

export interface MicrophoneProbeResult {
	readonly status:
		| "signal_detected"
		| "no_signal"
		| "analyser_unavailable"
		| "unavailable"
		| "error"
		| "aborted";
	readonly peakLevelPct: number;
	readonly message: string | null;
}

export interface MicProbeMediaStreamLike {
	getTracks(): ReadonlyArray<{ stop(): void }>;
}

export interface MicProbeAnalyserLike {
	fftSize: number;
	readonly frequencyBinCount: number;
	getByteTimeDomainData(array: Uint8Array<ArrayBuffer>): void;
}

export interface MicProbeAudioSession {
	readonly state: string;
	resume(): Promise<void>;
	readonly analyser: MicProbeAnalyserLike;
	close(): Promise<void>;
}

export interface ProbeBrowserMicrophoneOptions {
	readonly durationMs?: number | undefined;
	readonly sampleIntervalMs?: number | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly onLevelPct?: ((levelPct: number) => void) | undefined;
	readonly mediaDevices?:
		| {
				getUserMedia(
					constraints: MediaStreamConstraints,
				): Promise<MicProbeMediaStreamLike>;
		  }
		| undefined;
	readonly createAudioSession?:
		| ((stream: MicProbeMediaStreamLike) => MicProbeAudioSession | null)
		| undefined;
}

function formatMicAccessError(err: unknown): string {
	const errName =
		err &&
		typeof err === "object" &&
		"name" in err &&
		typeof err.name === "string"
			? err.name
			: "";
	if (errName === "NotAllowedError" || errName === "PermissionDeniedError") {
		return "Нет доступа к микрофону. Разрешите его в значке замка рядом с адресом сайта и повторите проверку.";
	}
	if (errName === "NotFoundError" || errName === "DevicesNotFoundError") {
		return "Микрофон не найден. Подключите гарнитуру или выберите устройство ввода в системе и повторите проверку.";
	}
	if (errName === "NotReadableError" || errName === "TrackStartError") {
		return "Микрофон занят другой программой. Закройте её и повторите проверку.";
	}
	return "Не удалось включить микрофон. Проверьте подключение гарнитуры и повторите проверку.";
}

function computeTimeDomainRms(data: Uint8Array<ArrayBuffer>): number {
	let sumSq = 0;
	for (let i = 0; i < data.length; i++) {
		const sample = ((data[i] ?? 128) - 128) / 128;
		sumSq += sample * sample;
	}
	return Math.sqrt(sumSq / Math.max(1, data.length));
}

function releaseMediaResources(
	stream: MicProbeMediaStreamLike | null,
	audioSession: MicProbeAudioSession | null,
): void {
	if (stream) {
		for (const track of stream.getTracks()) {
			track.stop();
		}
	}
	if (audioSession) {
		void audioSession.close().catch((closeErr: unknown) => {
			clientLogger.warn(
				"[OfflineVoiceSettingsCard] Не удалось закрыть аудиоконтекст",
				closeErr,
				{
					module: "OfflineVoiceSettings",
				},
			);
		});
	}
}

function createNativeAudioSession(
	stream: MediaStream,
): MicProbeAudioSession | null {
	const AudioCtxCtor =
		typeof window !== "undefined" ? window.AudioContext : undefined;
	if (typeof AudioCtxCtor !== "function") return null;
	const audioCtx = new AudioCtxCtor();
	const source = audioCtx.createMediaStreamSource(stream);
	const analyser = audioCtx.createAnalyser();
	analyser.fftSize = 256;
	source.connect(analyser);
	return {
		get state() {
			return audioCtx.state;
		},
		resume: () => audioCtx.resume(),
		analyser,
		close: () => audioCtx.close(),
	};
}

export async function probeBrowserMicrophoneSignal(
	options: ProbeBrowserMicrophoneOptions = {},
): Promise<MicrophoneProbeResult> {
	const durationMs = options.durationMs ?? MIC_PROBE_DURATION_MS;
	const sampleIntervalMs =
		options.sampleIntervalMs ?? MIC_PROBE_SAMPLE_INTERVAL_MS;
	const signal = options.signal;

	const injectedDevices = options.mediaDevices;
	const nativeDevices =
		!injectedDevices && typeof navigator !== "undefined"
			? navigator.mediaDevices
			: undefined;
	const hasGetUserMedia = injectedDevices
		? typeof injectedDevices.getUserMedia === "function"
		: Boolean(nativeDevices && typeof nativeDevices.getUserMedia === "function");

	if (!hasGetUserMedia) {
		return {
			status: "unavailable",
			peakLevelPct: 0,
			message: MIC_UNAVAILABLE_MESSAGE,
		};
	}

	let stream: MicProbeMediaStreamLike | null = null;
	let audioSession: MicProbeAudioSession | null = null;
	let sampleTimer: ReturnType<typeof setInterval> | null = null;
	let stopTimeout: ReturnType<typeof setTimeout> | null = null;
	let onAbort: (() => void) | null = null;

	try {
		if (injectedDevices) {
			stream = await injectedDevices.getUserMedia({ audio: true });
			if (signal?.aborted) {
				return { status: "aborted", peakLevelPct: 0, message: null };
			}
			audioSession = options.createAudioSession
				? options.createAudioSession(stream)
				: null;
		} else if (nativeDevices) {
			const nativeStream = await nativeDevices.getUserMedia({ audio: true });
			stream = nativeStream;
			if (signal?.aborted) {
				return { status: "aborted", peakLevelPct: 0, message: null };
			}
			audioSession = createNativeAudioSession(nativeStream);
		}

		let analyser: MicProbeAnalyserLike | null = null;
		let data: Uint8Array<ArrayBuffer> | null = null;
		let peakRms = 0;

		if (audioSession) {
			if (audioSession.state === "suspended") {
				try {
					await audioSession.resume();
				} catch (resumeErr: unknown) {
					clientLogger.warn(
						"[OfflineVoiceSettingsCard] Не удалось возобновить аудиоконтекст",
						resumeErr,
						{ module: "OfflineVoiceSettings" },
					);
				}
			}
			analyser = audioSession.analyser;
			data = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
		}

		const sampleOnce = () => {
			if (!analyser || !data) return;
			analyser.getByteTimeDomainData(data);
			const rms = computeTimeDomainRms(data);
			if (rms > peakRms) peakRms = rms;
			const pct = Math.min(100, Math.round(rms * 380));
			options.onLevelPct?.(pct);
		};

		if (analyser && data) {
			sampleOnce();
			sampleTimer = setInterval(sampleOnce, sampleIntervalMs);
		}

		await new Promise<void>((resolve) => {
			if (signal?.aborted) {
				resolve();
				return;
			}
			onAbort = () => resolve();
			signal?.addEventListener("abort", onAbort, { once: true });
			stopTimeout = setTimeout(resolve, durationMs);
		});

		if (signal?.aborted) {
			return {
				status: "aborted",
				peakLevelPct: Math.min(100, Math.round(peakRms * 380)),
				message: null,
			};
		}

		if (!analyser || !data) {
			return {
				status: "analyser_unavailable",
				peakLevelPct: 0,
				message: MIC_ANALYSER_UNAVAILABLE_MESSAGE,
			};
		}

		sampleOnce();
		const peakLevelPct = Math.min(100, Math.round(peakRms * 380));
		options.onLevelPct?.(peakLevelPct);

		if (peakRms >= MIC_SIGNAL_RMS_THRESHOLD) {
			return {
				status: "signal_detected",
				peakLevelPct,
				message: MIC_SIGNAL_CONFIRMED_MESSAGE,
			};
		}

		return {
			status: "no_signal",
			peakLevelPct,
			message: MIC_NO_SIGNAL_MESSAGE,
		};
	} catch (err: unknown) {
		clientLogger.warn(
			"[OfflineVoiceSettingsCard] Ошибка проверки микрофона",
			err,
			{
				module: "OfflineVoiceSettings",
			},
		);
		return {
			status: "error",
			peakLevelPct: 0,
			message: formatMicAccessError(err),
		};
	} finally {
		if (sampleTimer) clearInterval(sampleTimer);
		if (stopTimeout) clearTimeout(stopTimeout);
		if (onAbort && signal) signal.removeEventListener("abort", onAbort);
		releaseMediaResources(stream, audioSession);
	}
}

export const OfflineVoiceSettingsCard: React.FC<
	OfflineVoiceSettingsCardProps
> = ({ onMicCheck }) => {
	const [micTesting, setMicTesting] = useState<boolean>(false);
	const [micLevelPct, setMicLevelPct] = useState<number>(0);
	const [micResultText, setMicResultText] = useState<string | null>(null);
	const [micResultKind, setMicResultKind] = useState<
		"transcript" | "signal_ok" | null
	>(null);
	const [micErrorText, setMicErrorText] = useState<string | null>(null);

	const micAbortRef = useRef<AbortController | null>(null);
	const mountedRef = useRef<boolean>(true);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			micAbortRef.current?.abort();
		};
	}, []);

	const handleStopMicCheck = useCallback(() => {
		micAbortRef.current?.abort();
		micAbortRef.current = null;
		setMicTesting(false);
	}, []);

	const handleMicCheck = useCallback(async () => {
		if (micTesting) {
			handleStopMicCheck();
			return;
		}
		setMicTesting(true);
		setMicResultText(null);
		setMicResultKind(null);
		setMicErrorText(null);
		setMicLevelPct(0);

		if (onMicCheck) {
			try {
				const res = await onMicCheck();
				if (!mountedRef.current) return;
				setMicLevelPct(
					Math.max(0, Math.min(100, Math.round(res.peakLevel * 100))),
				);
				const transcript = res.transcript.trim();
				if (transcript) {
					setMicResultKind("transcript");
					setMicResultText(transcript);
				} else if (res.peakLevel >= MIC_SIGNAL_RMS_THRESHOLD) {
					setMicResultKind("signal_ok");
					setMicResultText(MIC_SIGNAL_CONFIRMED_MESSAGE);
				} else {
					setMicErrorText(MIC_NO_SIGNAL_MESSAGE);
				}
			} catch (err: unknown) {
				if (!mountedRef.current) return;
				clientLogger.warn(
					"[OfflineVoiceSettingsCard] Ошибка внешней проверки микрофона",
					err,
					{
						module: "OfflineVoiceSettings",
					},
				);
				setMicErrorText(formatMicAccessError(err));
			} finally {
				if (mountedRef.current) {
					setMicTesting(false);
				}
			}
			return;
		}

		const abortController = new AbortController();
		micAbortRef.current?.abort();
		micAbortRef.current = abortController;

		try {
			const probe = await probeBrowserMicrophoneSignal({
				signal: abortController.signal,
				onLevelPct: (pct) => {
					if (mountedRef.current) setMicLevelPct(pct);
				},
			});
			if (!mountedRef.current || probe.status === "aborted") return;
			setMicLevelPct(probe.peakLevelPct);
			if (probe.status === "signal_detected") {
				setMicResultKind("signal_ok");
				setMicResultText(probe.message ?? MIC_SIGNAL_CONFIRMED_MESSAGE);
			} else {
				setMicErrorText(probe.message ?? MIC_NO_SIGNAL_MESSAGE);
			}
		} finally {
			if (micAbortRef.current === abortController) {
				micAbortRef.current = null;
			}
			if (mountedRef.current) {
				setMicTesting(false);
			}
		}
	}, [handleStopMicCheck, micTesting, onMicCheck]);

	const statusBadge = micTesting
		? { tone: "info" as const, label: "Идёт проверка" }
		: micResultText
			? { tone: "success" as const, label: "Микрофон готов" }
			: micErrorText
				? { tone: "warning" as const, label: "Проверьте микрофон" }
				: null;

	return (
		<DenteCard
			padding="md"
			className="space-y-4"
			data-testid="offline-voice-settings-card"
		>
			<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
				<div className="flex items-start gap-2.5 flex-1 min-w-0">
					<div className="w-9 h-9 rounded-xl bg-[var(--paper-soft)] flex items-center justify-center text-[var(--primary-text)] shrink-0">
						<Mic className="w-4 h-4" aria-hidden="true" />
					</div>
					<div className="min-w-0 flex-1">
						<div className="flex flex-wrap items-center gap-2">
							<h4 className="text-sm font-semibold text-[var(--ink)] m-0">
								Проверка микрофона для диктовки
							</h4>
							{statusBadge ? (
								<DenteBadge
									tone={statusBadge.tone}
									data-testid="offline-voice-status-badge"
								>
									{statusBadge.label}
								</DenteBadge>
							) : null}
						</div>
						<p className="text-xs text-[var(--ink-muted)] m-0 mt-1 leading-relaxed">
							Диктовка работает через сервер клиники. Перед приёмом проверьте,
							передаёт ли гарнитура голос.
						</p>
					</div>
				</div>

				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={() => void handleMicCheck()}
					data-testid="offline-voice-mic-test-btn"
					className="max-[769px]:min-h-[44px] max-[769px]:h-11 w-full sm:w-auto shrink-0"
					leftIcon={
						micTesting ? (
							<Square className="w-4 h-4 shrink-0" aria-hidden="true" />
						) : (
							<Mic className="w-4 h-4 shrink-0" aria-hidden="true" />
						)
					}
				>
					{micTesting ? "Остановить проверку" : "Проверить микрофон"}
				</DenteButton>
			</div>

			{micTesting || micResultText || micErrorText ? (
				<div
					className="p-3 rounded-xl bg-[var(--paper-soft)] space-y-2"
					data-testid="offline-voice-mic-panel"
				>
					<div className="flex items-center justify-between gap-2 text-xs">
						<span className="inline-flex items-center gap-1.5 font-medium text-[var(--ink)]">
							<Volume2
								className="w-4 h-4 text-[var(--primary-text)] shrink-0"
								aria-hidden="true"
							/>
							{micTesting
								? "Скажите короткую фразу — проверяем уровень сигнала"
								: "Результат проверки микрофона"}
						</span>
						<span className="font-mono tabular-nums text-[var(--ink-muted)] shrink-0">
							Уровень {micLevelPct}%
						</span>
					</div>

					<div
						className="w-full h-2 rounded-full bg-[var(--line)] overflow-hidden"
						role="meter"
						aria-label="Уровень сигнала микрофона"
						aria-valuenow={micLevelPct}
						aria-valuemin={0}
						aria-valuemax={100}
					>
						<div
							className="h-full rounded-full bg-[var(--primary)] transition-all duration-100"
							style={{ width: `${micLevelPct}%` }}
						/>
					</div>

					{micResultText ? (
						<div
							className="flex items-center gap-1.5 text-xs text-[var(--ink)]"
							data-testid="offline-voice-mic-transcript"
						>
							<CheckCircle2
								className="w-4 h-4 text-[var(--primary-text)] shrink-0"
								aria-hidden="true"
							/>
							<span>
								{micResultKind === "transcript"
									? `Распознано: «${micResultText}»`
									: micResultText}
							</span>
						</div>
					) : null}

					{micErrorText ? (
						<div
							className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--bad-fg)]"
							role="alert"
							data-testid="offline-voice-mic-error"
						>
							<span className="flex-1 min-w-0">{micErrorText}</span>
							<DenteButton
								type="button"
								variant="ghost"
								size="md"
								onClick={() => void handleMicCheck()}
								className="max-[769px]:min-h-[44px] max-[769px]:h-11"
								data-testid="offline-voice-mic-retry-btn"
							>
								Повторить
							</DenteButton>
						</div>
					) : null}
				</div>
			) : null}
		</DenteCard>
	);
};

export default OfflineVoiceSettingsCard;
