/**
 * useUnifiedDictation.ts — Универсальный React-хук для голосовой диктовки в DENTE CRM.
 *
 * ВОЗМОЖНОСТИ:
 * 1. Управление полным циклом распознавания речи (Gemini Live / Server Whisper / Web Speech).
 * 2. Авто-подключение к AudioStreamManager (шумоподавление бормашины + 1.8с VAD Hands-Free).
 * 3. Живая синхронизация уровня звука (RMS) для CanvasWaveform.
 * 4. Автоматическая привязка к сессии клиники (клинический секрет, активный пациент и прием).
 * 5. Надежное хранение черновика и быстрое применение в форму или ЭМК.
 */

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
	UnifiedAudioClient,
	type UnifiedAudioClientOptions,
	type UnifiedAudioMode,
	type UnifiedAudioState,
} from "../services/voice/UnifiedAudioClient";
import { assistantTtsPlayer, TtsPlaybackGate } from "../services/voice/assistantTtsPlayer";
import { useAppStore } from "../store/appStore";
import { useCopilotStore } from "../store/copilotStore";
import { fetchSpeechGatewayHealth } from "../store/copilotSessionApi";
import { fetchSpeechLiveStatusApi } from "../services/systemStatusApi";
import { globalVoiceOfflineQueue } from "../services/voice/VoiceOfflineQueue";
import { showToast } from "../components/GlobalToast";
import { hasClinicalAuthToken } from "../lib/denteRequestHeaders";
import { readDenteClinicToken, readDenteStaffToken } from "../lib/safeLocalStorage";
import { clientLogger, logger } from "../utils/logger";

function isSpeechProviderRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export interface SpeechGatewayHealthSummary {
	checked: boolean;
	cloudReady: boolean;
	geminiReady: boolean;
	whisperReady: boolean;
	onDeviceReady: boolean;
	activeProviderLabel: string;
	fallbackReason: string | null;
}

const DICTATION_MODE_LABELS: Record<UnifiedAudioMode, string> = {
	gemini_live: "Потоковая диктовка",
	server_whisper: "Серверное распознавание",
	on_device_stt: "Локальный голосовой модуль",
	browser_speech: "Браузерная диктовка (требует сеть)",
};

export function resolveSpeechGatewayHealthSummary(
	report: Record<string, unknown>,
	onDeviceReady: boolean,
	isOnline: boolean,
): SpeechGatewayHealthSummary {
	const providers = Array.isArray(report.providers)
		? report.providers.filter(isSpeechProviderRecord)
		: [];
	const gemini = providers.find((p) => String(p.providerId || "").includes("gemini"));
	const whisper = providers.find(
		(p) => String(p.providerId || "").includes("whisper") || String(p.providerId || "").includes("groq"),
	);
	const geminiReady = Boolean(gemini && (gemini.healthLevel === "ready" || gemini.safeToUseInVisit));
	const whisperReady = Boolean(whisper && (whisper.healthLevel === "ready" || whisper.safeToUseInVisit));
	const availableKeys = typeof report.totalAvailableKeys === "number" ? report.totalAvailableKeys : 0;
	const serverEnabled = report.serverTranscriptionEnabled !== false;
	const cloudReady = isOnline && serverEnabled && (geminiReady || whisperReady || availableKeys > 0);
	const activeProviderLabel = cloudReady
		? geminiReady
			? DICTATION_MODE_LABELS.gemini_live
			: DICTATION_MODE_LABELS.server_whisper
		: onDeviceReady
			? DICTATION_MODE_LABELS.on_device_stt
			: DICTATION_MODE_LABELS.browser_speech;
	const fallbackReason = cloudReady
		? null
		: onDeviceReady
			? "Облачное распознавание недоступно — активен локальный голосовой модуль"
			: isOnline
				? "Облачные ключи не настроены; используется браузерная диктовка (требует интернет)"
				: "Нет сети и не загружен локальный голосовой модуль";
	return {
		checked: true,
		cloudReady,
		geminiReady,
		whisperReady,
		onDeviceReady,
		activeProviderLabel,
		fallbackReason,
	};
}

function mapCopilotEngineToAudioMode(engine?: string): UnifiedAudioMode {
	if (engine === "whisper") return "server_whisper";
	if (engine === "on_device_stt" || engine === "vosk") return "on_device_stt";
	if (engine === "web_speech") return "browser_speech";
	return "gemini_live";
}

function mapSensitivityToVad(sensitivity?: "high" | "normal" | "low") {
	if (sensitivity === "high") return { speechThresholdRms: 0.011, silenceThresholdRms: 0.005 };
	if (sensitivity === "low") return { speechThresholdRms: 0.03, silenceThresholdRms: 0.014 };
	return { speechThresholdRms: 0.016, silenceThresholdRms: 0.008 };
}

function formatVoiceErrorMessageRu(err: unknown): string {
	const rawName = err instanceof Error ? err.name : "";
	const rawMsg = typeof err === "string" ? err : err instanceof Error ? err.message : "";
	const combined = `${rawName} ${rawMsg}`.toLowerCase();

	if (
		rawName === "NotAllowedError" ||
		rawName === "PermissionDeniedError" ||
		combined.includes("permission denied") ||
		combined.includes("notallowed")
	) {
		return "Нет доступа к микрофону. Разрешите его в адресной строке браузера и нажмите «Повторить».";
	}
	if (rawName === "NotFoundError" || combined.includes("requested device not found")) {
		return "Микрофон не найден. Подключите гарнитуру или микрофон и нажмите «Повторить».";
	}
	if (rawName === "NotReadableError" || combined.includes("could not start audio source")) {
		return "Микрофон занят другой программой. Закройте её и нажмите «Повторить».";
	}
	if (combined.includes("audiocontext is not supported") || combined.includes("getusermedia")) {
		return "Микрофон недоступен в этом браузере. Используйте текстовый ввод.";
	}
	if (/[А-Яа-яЁё]/.test(rawMsg)) {
		return rawMsg.replace(/\b(Gemini|Whisper|WebSocket|BiDi|STT|LLM|API|UUID)\b/gi, "").replace(/\s{2,}/g, " ").trim()
			|| "Не удалось запустить диктовку. Нажмите «Повторить».";
	}
	return "Не удалось запустить диктовку — проверьте связь и микрофон, затем нажмите «Повторить».";
}

function resolveVoiceStatusLabel(params: {
	state: UnifiedAudioState;
	isReconnecting: boolean;
	isMicLockedByTts: boolean;
	error: string | null;
}): string {
	if (params.isMicLockedByTts) return "Говорит ассистент";
	if (params.isReconnecting) return "Переподключаю…";
	if (params.state === "connecting") return "Подключаю микрофон…";
	if (params.state === "listening") return "Слушаю…";
	if (params.state === "processing") return "Обрабатываю…";
	if (params.state === "error" || params.error) {
		return params.error?.includes("микрофон") ? "Нет доступа к микрофону" : "Сбой диктовки";
	}
	return "Диктовка готова";
}

export interface UseUnifiedDictationOptions {
	preferredMode?: UnifiedAudioMode | undefined;
	context?: "visit" | "patient" | "document" | "general" | "chat" | undefined;
	specialty?: string | undefined;
	organizationId?: string | null | undefined;
	patientId?: string | null | undefined;
	visitId?: string | null | undefined;
	onResult?: ((text: string) => void) | undefined;
	onFullTranscript?: ((fullText: string) => void) | undefined;
	onInterim?: ((interim: string) => void) | undefined;
	autoFallback?: boolean | undefined;
}

export interface UseUnifiedDictationReturn {
	isRecording: boolean;
	isProcessing: boolean;
	isSpeaking: boolean;
	isReconnecting: boolean;
	isMicLockedByTts: boolean;
	statusLabel: string;
	state: UnifiedAudioState;
	mode: UnifiedAudioMode;
	interimText: string;
	finalText: string;
	fullTranscript: string;
	twoLayerDisplay: {
		finalized: string;
		interim: string;
		hasInterim: boolean;
		displayText: string;
	};
	audioLevel: number;
	rms: number;
	error: string | null;
	speechHealth: SpeechGatewayHealthSummary;
	client: UnifiedAudioClient | null;
	streamManager: ReturnType<UnifiedAudioClient["getStreamManager"]>;
	startDictation: (overrideMode?: UnifiedAudioMode) => Promise<void>;
	stopDictation: () => Promise<string>;
	toggleDictation: () => Promise<void>;
	retryDictation: () => Promise<void>;
	clearError: () => void;
	clearTranscript: () => void;
	setMode: (mode: UnifiedAudioMode) => void;
	applyTranscriptTo: (callback: (text: string) => void) => void;
}

export function useUnifiedDictation(
	options: UseUnifiedDictationOptions = {},
): UseUnifiedDictationReturn {
	const dashboard = useAppStore((state) => state.dashboard);
	const copilotSpeechEngine = useCopilotStore((state) => state.settings.speechEngine);
	const copilotSpeechSensitivity = useCopilotStore((state) => state.settings.webSpeechSensitivity);
	const copilotModelRoutingMode = useCopilotStore((state) => state.settings.modelRoutingMode);
	const copilotByokProvider = useCopilotStore((state) => state.settings.byokProvider);
	const copilotHasByokKey = useCopilotStore((state) => Boolean(state.settings.byokApiKey?.trim()));
	const effectivePreferredMode = options.preferredMode ?? mapCopilotEngineToAudioMode(copilotSpeechEngine);

	const [state, setState] = useState<UnifiedAudioState>("idle");
	const [mode, setModeState] = useState<UnifiedAudioMode>(effectivePreferredMode);
	const [interimText, setInterimText] = useState("");
	const [finalText, setFinalText] = useState("");
	const [fullTranscript, setFullTranscript] = useState("");
	const [audioLevel, setAudioLevel] = useState(0);
	const [rms, setRms] = useState(0);
	const [isSpeaking, setIsSpeaking] = useState(false);
	const [isReconnecting, setIsReconnecting] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const ttsGateSnapshot = useSyncExternalStore(
		TtsPlaybackGate.subscribe,
		TtsPlaybackGate.getSnapshot,
		TtsPlaybackGate.getSnapshot,
	);
	const [speechHealth, setSpeechHealth] = useState<SpeechGatewayHealthSummary>({
		checked: false,
		cloudReady: true,
		geminiReady: true,
		whisperReady: false,
		onDeviceReady: false,
		activeProviderLabel: DICTATION_MODE_LABELS[effectivePreferredMode],
		fallbackReason: null,
	});

	useEffect(() => {
		if (typeof window === "undefined" || typeof navigator === "undefined" || typeof fetch !== "function") {
			return;
		}
		let cancelled = false;
		let checkedSignature = "";

		const checkSpeechHealth = (force = false) => {
			if (cancelled || !hasClinicalAuthToken()) {
				checkedSignature = "";
				setSpeechHealth((prev) =>
					prev.checked
						? {
								checked: false,
								cloudReady: false,
								geminiReady: false,
								whisperReady: false,
								onDeviceReady: false,
								activeProviderLabel: DICTATION_MODE_LABELS[effectivePreferredMode],
								fallbackReason: null,
							}
						: prev,
				);
				return;
			}
			const currentToken = readDenteStaffToken() || readDenteClinicToken();
			const settingsSignature = `${currentToken}::${effectivePreferredMode}::${copilotSpeechEngine ?? ""}::${copilotModelRoutingMode ?? ""}::${copilotByokProvider ?? ""}::${copilotHasByokKey ? "1" : "0"}`;
			if (!currentToken || (!force && settingsSignature === checkedSignature)) return;
			checkedSignature = settingsSignature;
			void Promise.all([
				fetchSpeechGatewayHealth(),
				fetchSpeechLiveStatusApi().catch((liveErr: unknown) => {
					clientLogger.warn("[useUnifiedDictation] Live speech status check skipped:", liveErr);
					return null;
				}),
			])
				.then(([report, liveStatus]) => {
					if (cancelled) return;
					const onDeviceReady = false;
					const isOnline = typeof navigator === "undefined" || navigator.onLine !== false;
					if (report) {
						const summary = resolveSpeechGatewayHealthSummary(report, onDeviceReady, isOnline);
						const liveReady = Boolean(
							liveStatus &&
								(liveStatus.available ?? liveStatus.keyPool.availableKeyCount > 0),
						);
						const mergedSummary: SpeechGatewayHealthSummary = liveReady && !summary.cloudReady
							? {
									...summary,
									cloudReady: isOnline,
									geminiReady: isOnline,
									activeProviderLabel: isOnline ? "Диктовка готова" : summary.activeProviderLabel,
									fallbackReason: isOnline ? null : summary.fallbackReason,
								}
							: summary;
						setSpeechHealth(mergedSummary);
						if (
							!mergedSummary.cloudReady &&
							!options.preferredMode &&
							options.autoFallback !== false &&
							clientRef.current &&
							clientRef.current.getMode() === "gemini_live" &&
							copilotSpeechEngine !== "whisper" &&
							copilotSpeechEngine !== "on_device_stt" &&
							copilotSpeechEngine !== "vosk"
						) {
							clientRef.current.setMode("browser_speech");
						}
					} else if (liveStatus) {
						const liveReady =
							isOnline &&
							(liveStatus.available ?? liveStatus.keyPool.availableKeyCount > 0);
						setSpeechHealth({
							checked: true,
							cloudReady: liveReady,
							geminiReady: liveReady,
							whisperReady: false,
							onDeviceReady,
							activeProviderLabel: liveReady
								? "Диктовка готова"
								: onDeviceReady
									? DICTATION_MODE_LABELS.on_device_stt
									: DICTATION_MODE_LABELS.browser_speech,
							fallbackReason: liveReady ? null : "Ключи голосовой диктовки не настроены",
						});
					}
				})
				.catch((err: unknown) => {
					if (!cancelled) {
						clientLogger.warn("[useUnifiedDictation] Speech gateway health check failed:", err);
					}
				});
		};

		const handleOnlineRefresh = () => checkSpeechHealth(true);
		const handleAuthRefresh = () => checkSpeechHealth(false);
		checkSpeechHealth(false);
		window.addEventListener("dente:auth-updated", handleAuthRefresh);
		window.addEventListener("storage", handleAuthRefresh);
		window.addEventListener("online", handleOnlineRefresh);
		return () => {
			cancelled = true;
			window.removeEventListener("dente:auth-updated", handleAuthRefresh);
			window.removeEventListener("storage", handleAuthRefresh);
			window.removeEventListener("online", handleOnlineRefresh);
		};
	}, [
		options.preferredMode,
		options.autoFallback,
		effectivePreferredMode,
		copilotSpeechEngine,
		copilotModelRoutingMode,
		copilotByokProvider,
		copilotHasByokKey,
	]);

	const clientRef = useRef<UnifiedAudioClient | null>(null);
	const fullTranscriptRef = useRef(fullTranscript);
	fullTranscriptRef.current = fullTranscript;
	const onResultRef = useRef(options.onResult);
	onResultRef.current = options.onResult;
	const onFullTranscriptRef = useRef(options.onFullTranscript);
	onFullTranscriptRef.current = options.onFullTranscript;
	const onInterimRef = useRef(options.onInterim);
	onInterimRef.current = options.onInterim;

	const activeClinicOrgId =
		dashboard?.activeVisit?.organizationId ??
		dashboard?.clinicSettings?.profile?.organizationId ??
		(dashboard?.organization && "id" in dashboard.organization && typeof dashboard.organization.id === "string"
			? dashboard.organization.id
			: null);
	const targetOrgId = options.organizationId ?? activeClinicOrgId ?? null;
	const targetPatientId =
		options.patientId ?? dashboard?.activeVisit?.patientId ?? null;
	const targetVisitId = options.visitId ?? dashboard?.activeVisit?.id ?? null;

	const initialOrgIdRef = useRef(targetOrgId);
	const initialPatientIdRef = useRef(targetPatientId);
	const initialVisitIdRef = useRef(targetVisitId);
	const initialModeRef = useRef(effectivePreferredMode);
	const initialSpecialtyRef = useRef(options.specialty ?? "therapy");
	const initialSensitivityRef = useRef(copilotSpeechSensitivity);
	const initialAutoFallbackRef = useRef(options.autoFallback ?? true);
	const initialContextRef = useRef(options.context ?? "general");

	// Инициализация UnifiedAudioClient один раз на монтаж (обновление настроек и контекста идёт через updateContext без обрыва активной записи)
	useEffect(() => {
		setModeState(initialModeRef.current);
		if (initialOrgIdRef.current) {
			globalVoiceOfflineQueue.setActiveOrganizationId(initialOrgIdRef.current);
		}
		const clientOptions: UnifiedAudioClientOptions = {
			preferredMode: initialModeRef.current,
			organizationId: initialOrgIdRef.current,
			patientId: initialPatientIdRef.current,
			visitId: initialVisitIdRef.current,
			source: initialContextRef.current,
			specialty: initialSpecialtyRef.current,
			vadOptions: mapSensitivityToVad(initialSensitivityRef.current),
			autoFallback: initialAutoFallbackRef.current,
		};

		const client = new UnifiedAudioClient(clientOptions);
		clientRef.current = client;

		// Загрузка сохраненного ранее черновика
		const initialTranscript = client.getTranscript();
		if (initialTranscript) {
			setFullTranscript(initialTranscript);
		}

		const triggerQueueFlush = () => {
			if (typeof navigator !== "undefined" && navigator.onLine === false) return;
			const orgId = initialOrgIdRef.current;
			if (!orgId) return;
			globalVoiceOfflineQueue.setActiveOrganizationId(orgId);
			void globalVoiceOfflineQueue.processQueue(orgId).catch((queueErr: unknown) => {
				clientLogger.warn("[useUnifiedDictation] Offline voice queue flush failed:", queueErr);
			});
		};
		triggerQueueFlush();
		const handleFocusFlush = () => triggerQueueFlush();
		if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
			window.addEventListener("focus", handleFocusFlush);
		}

		const unsubscribe = client.subscribe({
			onStateChange: (newState) => {
				setState(newState);
			},
			onModeChange: (newMode, _prevMode, reason) => {
				setModeState(newMode);
				if (
					reason &&
					reason !== "Пользовательское переключение режима" &&
					client.getState() !== "idle"
				) {
					showToast(`Диктовка: ${DICTATION_MODE_LABELS[newMode] ?? newMode}`, "info");
				}
			},
			onInterimText: (text) => {
				if (TtsPlaybackGate.isMicLocked()) return;
				setInterimText((prev) => (prev !== text ? text : prev));
				onInterimRef.current?.(text);
			},
			onFinalText: (text, accumulated) => {
				if (TtsPlaybackGate.isMicLocked()) return;
				setFinalText(text);
				fullTranscriptRef.current = accumulated;
				setFullTranscript(accumulated);
				onResultRef.current?.(text);
				onFullTranscriptRef.current?.(accumulated);
			},
			onTwoLayerTranscript: (data) => {
				if (TtsPlaybackGate.isMicLocked()) return;
				setFinalText((prev) => (prev !== data.finalized ? data.finalized : prev));
				setInterimText((prev) => (prev !== data.interim ? data.interim : prev));
				setFullTranscript((prev) => (prev !== data.finalized ? data.finalized : prev));
			},
			onFullTranscript: (accumulated) => {
				if (TtsPlaybackGate.isMicLocked()) return;
				setFullTranscript((prev) => (prev !== accumulated ? accumulated : prev));
			},
			onRmsUpdate: (newRms, speaking) => {
				setIsSpeaking((prev) => (prev !== speaking ? speaking : prev));
				const level = Math.min(1.0, Math.round(newRms * 50) / 10);
				setAudioLevel((prev) => (Math.abs(prev - level) >= 0.05 ? level : prev));
				setRms((prev) => (Math.abs(prev - newRms) >= 0.02 ? newRms : prev));
			},
			onReconnectChange: (reconnecting) => {
				setIsReconnecting(reconnecting);
			},
			onError: (err) => {
				const msg = formatVoiceErrorMessageRu(err);
				setError(msg);
				if (typeof err === "string" && /офлайн-очередь|не сохранился локально|не удалось сохранить/i.test(err)) {
					showToast(msg, "error");
				}
			},
		});

		return () => {
			if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
				window.removeEventListener("focus", handleFocusFlush);
			}
			unsubscribe();
			client.dispose();
			clientRef.current = null;
		};
	}, []);

	// Мягкое обновление настроек клиента без client.dispose() во время активной диктовки
	useEffect(() => {
		const prevHydratedOrgId = initialOrgIdRef.current;
		initialOrgIdRef.current = targetOrgId;
		initialModeRef.current = effectivePreferredMode;
		initialSpecialtyRef.current = options.specialty ?? "therapy";
		initialSensitivityRef.current = copilotSpeechSensitivity;
		initialAutoFallbackRef.current = options.autoFallback ?? true;
		if (targetOrgId) {
			globalVoiceOfflineQueue.setActiveOrganizationId(targetOrgId);
			if (!prevHydratedOrgId && (typeof navigator === "undefined" || navigator.onLine !== false)) {
				void globalVoiceOfflineQueue.processQueue(targetOrgId).catch((queueErr: unknown) => {
					clientLogger.warn("[useUnifiedDictation] Offline voice queue flush after org hydration failed:", queueErr);
				});
			}
		}
		if (!clientRef.current) return;
		clientRef.current.updateContext({
			organizationId: targetOrgId,
			specialty: options.specialty ?? "therapy",
			vadOptions: mapSensitivityToVad(copilotSpeechSensitivity),
			autoFallback: options.autoFallback ?? true,
		});
		const clientState = clientRef.current.getState();
		if (clientState === "idle" && clientRef.current.getMode() !== effectivePreferredMode) {
			clientRef.current.setMode(effectivePreferredMode);
			setModeState(effectivePreferredMode);
		}
	}, [
		targetOrgId,
		effectivePreferredMode,
		copilotSpeechSensitivity,
		options.specialty,
		options.autoFallback,
	]);

	// Очистка и обновление контекста при смене пациента/визита (защита от утечки речи между картами).
	// Асинхронная гидратация visitId (null -> uuid) для того же пациента НЕ стирает надиктованный текст.
	const prevPatientIdRef = useRef<string | null>(targetPatientId);
	const prevVisitIdRef = useRef<string | null>(targetVisitId);
	useEffect(() => {
		const prevPatientId = prevPatientIdRef.current;
		const prevVisitId = prevVisitIdRef.current;
		const patientChanged = prevPatientId !== targetPatientId;
		const isVisitHydrationForSamePatient =
			!patientChanged &&
			(prevVisitId === null || prevVisitId === "") &&
			Boolean(targetVisitId);
		const visitChanged =
			prevVisitId !== targetVisitId && !isVisitHydrationForSamePatient;
		const contextChanged = patientChanged || visitChanged;
		prevPatientIdRef.current = targetPatientId;
		prevVisitIdRef.current = targetVisitId;
		initialPatientIdRef.current = targetPatientId;
		initialVisitIdRef.current = targetVisitId;
		if (clientRef.current) {
			if (contextChanged) {
				assistantTtsPlayer.stopAll();
				clientRef.current.cancel();
				clientRef.current.clearTranscript();
				fullTranscriptRef.current = "";
				setInterimText("");
				setFinalText("");
				setFullTranscript("");
				setError(null);
			}
			clientRef.current.updateContext({
				patientId: targetPatientId,
				visitId: targetVisitId,
			});
		}
	}, [
		targetPatientId,
		targetVisitId,
	]);

	// Мгновенная остановка диктовки и озвучки при логауте в другой вкладке
	useEffect(() => {
		if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
		const handleLogoutStorage = (event: StorageEvent) => {
			if (
				event.key === null ||
				((event.key === "dente_staff_token" || event.key === "dente_clinic_token") && !event.newValue)
			) {
				assistantTtsPlayer.stopAll();
				if (clientRef.current) {
					clientRef.current.cancel();
					clientRef.current.clearTranscript();
				}
				fullTranscriptRef.current = "";
				setInterimText("");
				setFinalText("");
				setFullTranscript("");
				setError(null);
			}
		};
		window.addEventListener("storage", handleLogoutStorage);
		return () => {
			window.removeEventListener("storage", handleLogoutStorage);
		};
	}, []);

	const startDictation = useCallback(
		async (overrideMode?: UnifiedAudioMode) => {
			if (!clientRef.current) return;
			assistantTtsPlayer.unlockAudioOnUserGesture();
			if (TtsPlaybackGate.isAssistantSpeaking()) {
				assistantTtsPlayer.stopAll();
			}
			setError(null);
			if (overrideMode) {
				clientRef.current.setMode(overrideMode);
			}
			try {
				await clientRef.current.start();
			} catch (err) {
				const msg = formatVoiceErrorMessageRu(err);
				setError(msg);
				showToast(msg, "error");
			}
		},
		[],
	);

	const stopDictation = useCallback(async (): Promise<string> => {
		if (!clientRef.current) return fullTranscriptRef.current;
		try {
			const finalRes = await clientRef.current.stop();
			return finalRes;
		} catch (err) {
			logger.warn("[useUnifiedDictation] Error stopping dictation:", err);
			return fullTranscriptRef.current;
		}
	}, []);

	const toggleDictation = useCallback(async () => {
		if (state === "listening" || state === "connecting") {
			await stopDictation();
		} else {
			await startDictation();
		}
	}, [state, startDictation, stopDictation]);

	const clearError = useCallback(() => {
		setError(null);
	}, []);

	const retryDictation = useCallback(async () => {
		setError(null);
		await startDictation(effectivePreferredMode);
	}, [startDictation, effectivePreferredMode]);

	const clearTranscript = useCallback(() => {
		if (clientRef.current) {
			clientRef.current.clearTranscript();
		}
		fullTranscriptRef.current = "";
		setInterimText("");
		setFinalText("");
		setFullTranscript("");
	}, []);

	const setMode = useCallback((newMode: UnifiedAudioMode) => {
		if (clientRef.current) {
			clientRef.current.setMode(newMode);
		}
		setModeState(newMode);
	}, []);

	const applyTranscriptTo = useCallback(
		(callback: (text: string) => void) => {
			if (fullTranscript.trim()) {
				callback(fullTranscript.trim());
				showToast("Транскрипт вставлен в поле ввода", "success");
			}
		},
		[fullTranscript],
	);

	const twoLayerDisplay = {
		finalized: fullTranscript,
		interim: interimText,
		hasInterim: Boolean(interimText.trim()),
		displayText: interimText.trim()
			? fullTranscript.trim()
				? `${fullTranscript.trim()} ${interimText.trim()}`
				: interimText.trim()
			: fullTranscript.trim(),
	};

	const statusLabel = resolveVoiceStatusLabel({
		state,
		isReconnecting,
		isMicLockedByTts: ttsGateSnapshot.isMicLocked,
		error,
	});

	return {
		isRecording: state === "listening" || state === "connecting",
		isProcessing: state === "processing",
		isSpeaking,
		isReconnecting,
		isMicLockedByTts: ttsGateSnapshot.isMicLocked,
		statusLabel,
		state,
		mode,
		interimText,
		finalText,
		fullTranscript,
		twoLayerDisplay,
		audioLevel,
		rms,
		error,
		speechHealth,
		client: clientRef.current,
		streamManager: clientRef.current?.getStreamManager() ?? null,
		startDictation,
		stopDictation,
		toggleDictation,
		retryDictation,
		clearError,
		clearTranscript,
		setMode,
		applyTranscriptTo,
	};
}
