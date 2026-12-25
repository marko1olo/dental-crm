/**
 * @file apps/web/src/features/settings-onboarding/sections/ai/OfflineVoiceSettingsCard.tsx
 * @description Telegram-style On-Demand offline voice pack manager in AI Settings (W05).
 * Pure clinical Russian UI (Mandate 8zg): zero engineering jargon, tokens-only styling,
 * UI Kit 2.0 primitives, Apple HIG >= 44px touch targets on mobile.
 */

import {
	CheckCircle2,
	Download,
	HardDrive,
	Mic,
	Trash2,
	Volume2,
	X,
} from "lucide-react";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { showToast } from "../../../../components/GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteSelect,
	DenteSwitch,
} from "../../../../components/ui";
import {
	deleteOnDeviceSttModelClient,
	downloadOnDeviceSttModelClient,
	fetchOnDeviceSttStatus,
} from "../../../../services/voice/onDeviceSttService";
import { hasClinicalAuthToken } from "../../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../../services/logging/clientLogger";

export type OfflineVoicePackKey =
	| "gigaam-v3-e2e-ctc-int8"
	| "moonshine-v2-intl-int8"
	| "nvidia-parakeet-tdt-v3-int8";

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
		  ) => Promise<{ readonly ok: boolean; readonly errorMessage?: string | null | undefined }>)
		| undefined;
	readonly onDeletePack?:
		| ((packId: OfflineVoicePackKey) => Promise<{ readonly ok: boolean; readonly freedMb?: number | undefined }>)
		| undefined;
	readonly onMicCheck?:
		| (() => Promise<{ readonly transcript: string; readonly peakLevel: number }>)
		| undefined;
}

export const DEFAULT_OFFLINE_VOICE_PACKS: readonly OfflineVoicePackUiItem[] = [
	{
		id: "gigaam-v3-e2e-ctc-int8",
		labelRu: "Русский и СНГ — Точный",
		descriptionRu:
			"Рекомендуется для клиник РФ и СНГ: уверенно распознаёт стоматологические термины и номера зубов при шуме.",
		sizeMb: 230,
		recommended: true,
		status: "not_downloaded",
		progressPct: 0,
		errorMessage: null,
	},
	{
		id: "moonshine-v2-intl-int8",
		labelRu: "Международный — Быстрый",
		descriptionRu:
			"Подойдёт для клиник с приёмом на английском, русском и европейских языках.",
		sizeMb: 210,
		recommended: false,
		status: "not_downloaded",
		progressPct: 0,
		errorMessage: null,
	},
	{
		id: "nvidia-parakeet-tdt-v3-int8",
		labelRu: "Мультиязык — Макс. точность",
		descriptionRu:
			"Для компьютеров от 8 ГБ памяти: расширенный мультиязычный пакет с высокой точностью пунктуации.",
		sizeMb: 540,
		recommended: false,
		status: "not_downloaded",
		progressPct: 0,
		errorMessage: null,
	},
];

export const MIC_SIGNAL_RMS_THRESHOLD = 0.015;
export const MIC_PROBE_DURATION_MS = 3_000;
export const MIC_PROBE_SAMPLE_INTERVAL_MS = 120;

export const MIC_SIGNAL_CONFIRMED_NO_STT_MESSAGE =
	"Микрофон слышит голос. Офлайн-распознавание на этом компьютере ещё не подключено.";
export const MIC_NO_SIGNAL_MESSAGE =
	"Сигнал не обнаружен. Проверьте выбранный микрофон и повторите проверку.";
export const MIC_UNAVAILABLE_MESSAGE =
	"Микрофон недоступен в текущем окне. Разрешите доступ к микрофону в настройках системы.";
export const MIC_ANALYSER_UNAVAILABLE_MESSAGE =
	"Доступ к микрофону получен, но измерить уровень сигнала не удалось. Проверьте настройки звука и повторите проверку.";

export interface MicrophoneProbeResult {
	readonly status: "signal_detected" | "no_signal" | "analyser_unavailable" | "unavailable" | "error" | "aborted";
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
		| { getUserMedia(constraints: MediaStreamConstraints): Promise<MicProbeMediaStreamLike> }
		| undefined;
	readonly createAudioSession?:
		| ((stream: MicProbeMediaStreamLike) => MicProbeAudioSession | null)
		| undefined;
}

function formatMicAccessError(err: unknown): string {
	const errName =
		err && typeof err === "object" && "name" in err && typeof err.name === "string"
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
			clientLogger.warn("[OfflineVoiceSettingsCard] Не удалось закрыть аудиоконтекст", closeErr, {
				module: "OfflineVoiceSettings",
			});
		});
	}
}

function createNativeAudioSession(stream: MediaStream): MicProbeAudioSession | null {
	const AudioCtxCtor = typeof window !== "undefined" ? window.AudioContext : undefined;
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
	const sampleIntervalMs = options.sampleIntervalMs ?? MIC_PROBE_SAMPLE_INTERVAL_MS;
	const signal = options.signal;

	const injectedDevices = options.mediaDevices;
	const nativeDevices =
		!injectedDevices && typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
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
			audioSession = options.createAudioSession ? options.createAudioSession(stream) : null;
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
				message: MIC_SIGNAL_CONFIRMED_NO_STT_MESSAGE,
			};
		}

		return {
			status: "no_signal",
			peakLevelPct,
			message: MIC_NO_SIGNAL_MESSAGE,
		};
	} catch (err: unknown) {
		clientLogger.warn("[OfflineVoiceSettingsCard] Ошибка проверки микрофона", err, {
			module: "OfflineVoiceSettings",
		});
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

function isOfflineVoicePackKey(value: string): value is OfflineVoicePackKey {
	return (
		value === "gigaam-v3-e2e-ctc-int8" ||
		value === "moonshine-v2-intl-int8" ||
		value === "nvidia-parakeet-tdt-v3-int8"
	);
}

export const OfflineVoiceSettingsCard: React.FC<OfflineVoiceSettingsCardProps> = ({
	enabled: controlledEnabled,
	selectedPackId: controlledPackId,
	initialPacks,
	onToggleEnabled,
	onSelectPack,
	onDownloadPack,
	onDeletePack,
	onMicCheck,
}) => {
	const [localEnabled, setLocalEnabled] = useState<boolean>(controlledEnabled ?? true);
	const [selectedPackId, setSelectedPackId] = useState<OfflineVoicePackKey>(
		controlledPackId ?? "gigaam-v3-e2e-ctc-int8",
	);
	const [packs, setPacks] = useState<readonly OfflineVoicePackUiItem[]>(
		() => initialPacks ?? DEFAULT_OFFLINE_VOICE_PACKS,
	);
	const [micTesting, setMicTesting] = useState<boolean>(false);
	const [micLevelPct, setMicLevelPct] = useState<number>(0);
	const [micResultText, setMicResultText] = useState<string | null>(null);
	const [micResultKind, setMicResultKind] = useState<"transcript" | "signal_ok" | null>(null);
	const [micErrorText, setMicErrorText] = useState<string | null>(null);

	const downloadAbortRef = useRef<AbortController | null>(null);
	const micAbortRef = useRef<AbortController | null>(null);
	const mountedRef = useRef<boolean>(true);

	const isEnabled = controlledEnabled ?? localEnabled;
	const activePack =
		packs.find((p) => p.id === selectedPackId) ?? packs[0] ?? DEFAULT_OFFLINE_VOICE_PACKS[0];

	useEffect(() => {
		if (controlledPackId) {
			setSelectedPackId(controlledPackId);
		}
	}, [controlledPackId]);

	// Hydrate live installation status from Clinic Server HTTP API
	// (Electron IPC stt:* is V3 pending release and not exposed in window.denteDesktopNative yet.)
	useEffect(() => {
		if (initialPacks) return;
		let cancelled = false;
		let hydratedForToken = "";

		const hydrateStatus = async (): Promise<void> => {
			if (cancelled) return;
			if (!hasClinicalAuthToken()) {
				hydratedForToken = "";
				setPacks(DEFAULT_OFFLINE_VOICE_PACKS);
				return;
			}
			const tokenMarker = "authenticated";
			if (hydratedForToken === tokenMarker) return;
			hydratedForToken = tokenMarker;

			const apiRes = await fetchOnDeviceSttStatus();
			if (!cancelled && apiRes.ok && apiRes.status) {
				const statusById = new Map(
					apiRes.status.models.map((m) => [m.modelId, m.status]),
				);
				setPacks((prev) =>
					prev.map((pack) => {
						const remoteStatus = statusById.get(pack.id);
						if (remoteStatus === "ready") {
							return { ...pack, status: "ready", progressPct: 100, errorMessage: null };
						}
						if (remoteStatus === "downloading") {
							return { ...pack, status: "downloading", errorMessage: null };
						}
						if (pack.status === "ready" && remoteStatus === "not_downloaded") {
							return { ...pack, status: "not_downloaded", progressPct: 0, errorMessage: null };
						}
						return pack;
					}),
				);
			}
		};

		const onAuthChange = () => {
			void hydrateStatus();
		};

		void hydrateStatus();
		window.addEventListener("dente:auth-updated", onAuthChange);
		window.addEventListener("storage", onAuthChange);
		return () => {
			cancelled = true;
			window.removeEventListener("dente:auth-updated", onAuthChange);
			window.removeEventListener("storage", onAuthChange);
		};
	}, [initialPacks]);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			downloadAbortRef.current?.abort();
			micAbortRef.current?.abort();
		};
	}, []);

	const updatePack = useCallback(
		(packId: OfflineVoicePackKey, updater: (p: OfflineVoicePackUiItem) => OfflineVoicePackUiItem) => {
			setPacks((prev) => prev.map((item) => (item.id === packId ? updater(item) : item)));
		},
		[],
	);

	const handleToggle = useCallback(
		(next: boolean) => {
			setLocalEnabled(next);
			onToggleEnabled?.(next);
			showToast(
				next
					? "Резервный голосовой ввод без интернета включён"
					: "Резервный голосовой ввод без интернета отключён",
				"info",
			);
		},
		[onToggleEnabled],
	);

	const handlePackSelect = useCallback(
		(val: string) => {
			if (!isOfflineVoicePackKey(val)) return;
			setSelectedPackId(val);
			onSelectPack?.(val);
		},
		[onSelectPack],
	);

	const handleDownload = useCallback(async () => {
		if (!activePack || activePack.status === "downloading") return;
		const packId = activePack.id;
		const controller = new AbortController();
		downloadAbortRef.current = controller;

		updatePack(packId, (p) => ({
			...p,
			status: "downloading",
			progressPct: 8,
			errorMessage: null,
		}));

		try {
			if (onDownloadPack) {
				const result = await onDownloadPack(
					packId,
					(pct) => {
						updatePack(packId, (p) => ({
							...p,
							status: "downloading",
							progressPct: Math.max(0, Math.min(99, Math.round(pct))),
						}));
					},
					controller.signal,
				);
				if (controller.signal.aborted) return;
				if (result.ok) {
					updatePack(packId, (p) => ({
						...p,
						status: "ready",
						progressPct: 100,
						errorMessage: null,
					}));
					showToast("Голосовой пакет загружен и готов к работе без интернета", "success");
				} else {
					updatePack(packId, (p) => ({
						...p,
						status: "error",
						progressPct: 0,
						errorMessage: result.errorMessage || "Не удалось загрузить пакет. Попробуйте снова.",
					}));
				}
				return;
			}

			const apiRes = await downloadOnDeviceSttModelClient(packId);
			if (controller.signal.aborted) return;
			if (apiRes.ok) {
				updatePack(packId, (p) => ({
					...p,
					status: "ready",
					progressPct: 100,
					errorMessage: null,
				}));
				showToast("Голосовой пакет готов к автономной работе", "success");
			} else {
				updatePack(packId, (p) => ({
					...p,
					status: "error",
					progressPct: 0,
					errorMessage:
						apiRes.errorMessage ||
						"Не удалось загрузить пакет. Проверьте подключение к интернету.",
				}));
			}
		} catch (err: unknown) {
			if (controller.signal.aborted) return;
			const msg =
				err instanceof Error
					? err.message
					: "Ошибка при загрузке голосового пакета.";
			updatePack(packId, (p) => ({
				...p,
				status: "error",
				progressPct: 0,
				errorMessage: msg,
			}));
		} finally {
			if (downloadAbortRef.current === controller) {
				downloadAbortRef.current = null;
			}
		}
	}, [activePack, onDownloadPack, updatePack]);

	const handleCancelDownload = useCallback(() => {
		if (!activePack) return;
		downloadAbortRef.current?.abort();
		downloadAbortRef.current = null;
		updatePack(activePack.id, (p) => ({
			...p,
			status: "not_downloaded",
			progressPct: 0,
			errorMessage: null,
		}));
		showToast("Загрузка голосового пакета отменена", "info");
	}, [activePack, updatePack]);

	const handleDelete = useCallback(async () => {
		if (!activePack) return;
		const packId = activePack.id;
		const sizeMb = activePack.sizeMb;
		try {
			if (onDeletePack) {
				const res = await onDeletePack(packId);
				if (res.ok) {
					updatePack(packId, (p) => ({
						...p,
						status: "not_downloaded",
						progressPct: 0,
						errorMessage: null,
					}));
					showToast(`Пакет удалён, освобождено ~${res.freedMb ?? sizeMb} МБ`, "success");
				}
				return;
			}

			const apiRes = await deleteOnDeviceSttModelClient(packId);
			if (apiRes.ok) {
				updatePack(packId, (p) => ({
					...p,
					status: "not_downloaded",
					progressPct: 0,
					errorMessage: null,
				}));
				showToast(`Пакет удалён с диска, освобождено ~${sizeMb} МБ`, "success");
			} else {
				showToast("Не удалось удалить пакет с диска", "warning");
			}
		} catch (err: unknown) {
			showToast(
				err instanceof Error ? err.message : "Ошибка при удалении пакета",
				"error",
			);
		}
	}, [activePack, onDeletePack, updatePack]);

	const handleMicCheck = useCallback(async () => {
		if (micTesting) return;
		setMicTesting(true);
		setMicResultText(null);
		setMicResultKind(null);
		setMicErrorText(null);
		setMicLevelPct(0);

		if (onMicCheck) {
			try {
				const res = await onMicCheck();
				if (!mountedRef.current) return;
				setMicLevelPct(Math.max(0, Math.min(100, Math.round(res.peakLevel * 100))));
				const transcript = res.transcript.trim();
				if (transcript) {
					setMicResultKind("transcript");
					setMicResultText(transcript);
				} else if (res.peakLevel >= MIC_SIGNAL_RMS_THRESHOLD) {
					setMicResultKind("signal_ok");
					setMicResultText(MIC_SIGNAL_CONFIRMED_NO_STT_MESSAGE);
				} else {
					setMicErrorText(MIC_NO_SIGNAL_MESSAGE);
				}
			} catch (err: unknown) {
				if (!mountedRef.current) return;
				clientLogger.warn("[OfflineVoiceSettingsCard] Ошибка внешней проверки микрофона", err, {
					module: "OfflineVoiceSettings",
				});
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
				setMicResultText(probe.message ?? MIC_SIGNAL_CONFIRMED_NO_STT_MESSAGE);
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
	}, [micTesting, onMicCheck]);

	if (!activePack) return null;

	const statusBadge =
		activePack.status === "ready"
			? { tone: "success" as const, label: "Готов к работе" }
			: activePack.status === "downloading"
				? { tone: "info" as const, label: `Загрузка ${activePack.progressPct}%` }
				: activePack.status === "error"
					? { tone: "warning" as const, label: "Требуется повтор" }
					: { tone: "neutral" as const, label: "Автоматический резерв" };

	return (
		<DenteCard
			padding="md"
			className="space-y-4"
			data-testid="offline-voice-settings-card"
		>
			<div className="flex items-start justify-between gap-3">
				<div className="flex items-start gap-2.5 flex-1 min-w-0">
					<div className="w-9 h-9 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex items-center justify-center text-[var(--primary)] shrink-0">
						<HardDrive className="w-4 h-4" aria-hidden="true" />
					</div>
					<div className="min-w-0 flex-1">
						<div className="flex flex-wrap items-center gap-2">
							<h4 className="text-sm font-semibold text-[var(--ink)] m-0">
								Голосовой ввод без интернета
							</h4>
							<DenteBadge tone={statusBadge.tone} data-testid="offline-voice-status-badge">
								{statusBadge.label}
							</DenteBadge>
						</div>
						<p className="text-xs text-[var(--ink-muted)] m-0 mt-1 leading-relaxed">
							Основной голосовой ввод работает при подключении к сети. Выбранный локальный пакет
							подключается автоматически, если пропадёт интернет или включён закрытый контур клиники.
						</p>
					</div>
				</div>

				<div className="shrink-0 flex items-center gap-2 pt-0.5">
					<span className="hidden sm:inline text-xs font-medium text-[var(--ink-muted)] select-none">
						Офлайн-резерв
					</span>
					<DenteSwitch
						checked={isEnabled}
						onCheckedChange={handleToggle}
						ariaLabel="Включить офлайн-резерв голосового ввода"
						testId="offline-voice-enabled-switch"
					/>
				</div>
			</div>

			{isEnabled ? (
				<div className="space-y-3 pt-1">
					<div className="space-y-1.5">
						<span className="text-xs font-medium text-[var(--ink-muted)] block">
							Языковой пакет для автономной диктовки
						</span>
						<DenteSelect
							ariaLabel="Языковой пакет для автономной диктовки"
							value={activePack.id}
							onChange={handlePackSelect}
							data-testid="offline-voice-pack-select"
							options={packs.map((pack) => ({
								value: pack.id,
								label: pack.labelRu.replace(/\s*\(~?\d+\s*МБ\)$/u, ""),
							}))}
						/>
						<p className="text-xs text-[var(--ink-muted)] m-0">
							{activePack.descriptionRu}
						</p>
					</div>

					{activePack.status === "downloading" ? (
						<div
							className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-2"
							data-testid="offline-voice-download-progress"
						>
							<div className="flex items-center justify-between gap-2 text-xs">
								<span className="font-medium text-[var(--ink)]">
									Загрузка пакета на компьютер (~{activePack.sizeMb} МБ)
								</span>
								<span className="font-mono tabular-nums text-[var(--ink-muted)]">
									{activePack.progressPct}%
								</span>
							</div>
							<div
								className="w-full h-2 rounded-full bg-[var(--line)] overflow-hidden"
								role="progressbar"
								aria-valuenow={activePack.progressPct}
								aria-valuemin={0}
								aria-valuemax={100}
							>
								<div
									className="h-full rounded-full bg-[var(--primary)] transition-all duration-200"
									style={{ width: `${activePack.progressPct}%` }}
								/>
							</div>
						</div>
					) : null}

					{activePack.errorMessage ? (
						<div
							className="p-2.5 rounded-xl border border-[var(--warn-fg)]/40 bg-[var(--paper-soft)] text-xs text-[var(--ink)]"
							role="status"
							data-testid="offline-voice-error-banner"
						>
							{activePack.errorMessage}
						</div>
					) : null}

					<div className="flex flex-wrap items-center gap-2">
						{activePack.status === "downloading" ? (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={handleCancelDownload}
								data-testid="offline-voice-cancel-btn"
								className="max-sm:min-h-[44px]"
								leftIcon={<X className="w-4 h-4 shrink-0" aria-hidden="true" />}
							>
								Отмена
							</DenteButton>
						) : activePack.status === "ready" ? (
							<DenteButton
								type="button"
								variant="destructive-ghost"
								size="sm"
								onClick={() => void handleDelete()}
								data-testid="offline-voice-delete-btn"
								className="max-sm:min-h-[44px]"
								leftIcon={<Trash2 className="w-4 h-4 shrink-0" aria-hidden="true" />}
							>
								Удалить с диска (освободит ~{activePack.sizeMb} МБ)
							</DenteButton>
						) : (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => void handleDownload()}
								data-testid="offline-voice-download-btn"
								className="max-sm:min-h-[44px]"
								leftIcon={<Download className="w-4 h-4 shrink-0" aria-hidden="true" />}
							>
								Скачать (~{activePack.sizeMb} МБ)
							</DenteButton>
						)}

						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void handleMicCheck()}
							disabled={micTesting}
							data-testid="offline-voice-mic-test-btn"
							className="max-sm:min-h-[44px]"
							leftIcon={<Mic className="w-4 h-4 shrink-0" aria-hidden="true" />}
						>
							{micTesting ? "Слушаем 3 секунды" : "Проверить микрофон"}
						</DenteButton>
					</div>

					{micTesting || micResultText || micErrorText ? (
						<div
							className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-2"
							data-testid="offline-voice-mic-panel"
						>
							<div className="flex items-center justify-between gap-2 text-xs">
								<span className="inline-flex items-center gap-1.5 font-medium text-[var(--ink)]">
									<Volume2 className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
									{micTesting
										? "Скажите любую короткую фразу — проверяем уровень сигнала"
										: "Результат проверки микрофона"}
								</span>
								<span className="font-mono tabular-nums text-[var(--ink-muted)]">
									Уровень {micLevelPct}%
								</span>
							</div>

							<div className="w-full h-2 rounded-full bg-[var(--line)] overflow-hidden">
								<div
									className="h-full rounded-full bg-[var(--primary)] transition-all duration-100"
									style={{ width: `${micLevelPct}%` }}
								/>
							</div>

							{micResultText ? (
								<div className="flex items-center gap-1.5 text-xs text-[var(--ink)]" data-testid="offline-voice-mic-transcript">
									<CheckCircle2 className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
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
										size="sm"
										onClick={() => void handleMicCheck()}
										className="max-sm:min-h-[44px]"
										data-testid="offline-voice-mic-retry-btn"
									>
										Повторить
									</DenteButton>
								</div>
							) : null}
						</div>
					) : null}
				</div>
			) : null}
		</DenteCard>
	);
};

export default OfflineVoiceSettingsCard;
