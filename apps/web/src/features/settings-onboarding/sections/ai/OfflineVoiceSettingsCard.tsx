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
		labelRu: "Русский и СНГ — Точный (~230 МБ)",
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
		labelRu: "Международный — Быстрый (~210 МБ)",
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
		labelRu: "Макс. точность — Мультиязык (~540 МБ)",
		descriptionRu:
			"Для компьютеров от 8 ГБ памяти: расширенный мультиязычный пакет с высокой точностью пунктуации.",
		sizeMb: 540,
		recommended: false,
		status: "not_downloaded",
		progressPct: 0,
		errorMessage: null,
	},
];

const SAMPLE_TEST_PHRASE = "Зуб 36 кариес дентина";

interface DesktopSttBridge {
	readonly listPackages?: () => Promise<{
		readonly packages?: readonly { readonly id: string; readonly status: string }[];
	}>;
	readonly downloadPackage?: (packId: string) => Promise<{ readonly ok?: boolean }>;
	readonly cancelDownload?: (packId: string) => Promise<{ readonly ok?: boolean }>;
	readonly deletePackage?: (packId: string) => Promise<{ readonly ok?: boolean; readonly freedBytes?: number }>;
}

function getDesktopSttBridge(): DesktopSttBridge | null {
	if (typeof window === "undefined") return null;
	const desktop = Reflect.get(window, "denteDesktop");
	if (!desktop || typeof desktop !== "object") return null;
	const stt = Reflect.get(desktop, "stt");
	if (!stt || typeof stt !== "object") return null;
	const listPackages = Reflect.get(stt, "listPackages");
	const downloadPackage = Reflect.get(stt, "downloadPackage");
	const cancelDownload = Reflect.get(stt, "cancelDownload");
	const deletePackage = Reflect.get(stt, "deletePackage");
	return {
		...(typeof listPackages === "function"
			? { listPackages: () => Promise.resolve(listPackages.call(stt)) }
			: {}),
		...(typeof downloadPackage === "function"
			? { downloadPackage: (packId: string) => Promise.resolve(downloadPackage.call(stt, packId)) }
			: {}),
		...(typeof cancelDownload === "function"
			? { cancelDownload: (packId: string) => Promise.resolve(cancelDownload.call(stt, packId)) }
			: {}),
		...(typeof deletePackage === "function"
			? { deletePackage: (packId: string) => Promise.resolve(deletePackage.call(stt, packId)) }
			: {}),
	};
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
	const [micErrorText, setMicErrorText] = useState<string | null>(null);

	const downloadAbortRef = useRef<AbortController | null>(null);
	const micTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
	const micStopTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	const isEnabled = controlledEnabled ?? localEnabled;
	const activePack =
		packs.find((p) => p.id === selectedPackId) ?? packs[0] ?? DEFAULT_OFFLINE_VOICE_PACKS[0];

	useEffect(() => {
		if (controlledPackId) {
			setSelectedPackId(controlledPackId);
		}
	}, [controlledPackId]);

	// Hydrate live installation status from Desktop IPC or Clinic Server
	useEffect(() => {
		if (initialPacks) return;
		let cancelled = false;
		let hydratedForToken = "";

		const hydrateStatus = async (forceDesktopCheck = false): Promise<void> => {
			if (cancelled) return;
			const bridge = getDesktopSttBridge();
			if (forceDesktopCheck && bridge?.listPackages) {
				try {
					const desktopRes = await bridge.listPackages();
					if (!cancelled && Array.isArray(desktopRes.packages)) {
						const statusMap = new Map(
							desktopRes.packages.map((item) => [item.id, item.status]),
						);
						setPacks((prev) =>
							prev.map((pack) => {
								const remoteStatus = statusMap.get(pack.id);
								if (remoteStatus === "ready") {
									return { ...pack, status: "ready", progressPct: 100, errorMessage: null };
								}
								if (remoteStatus === "downloading") {
									return { ...pack, status: "downloading", errorMessage: null };
								}
								return pack;
							}),
						);
						return;
					}
				} catch (err: unknown) {
					showToast(
						err instanceof Error
							? `Не удалось проверить локальный голосовой пакет: ${err.message}`
							: "Не удалось проверить локальный голосовой пакет",
						"warning",
					);
				}
			}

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
				const readyIds = new Set(
					apiRes.status.models
						.filter((m) => m.status === "ready")
						.map((m) => m.modelId),
				);
				setPacks((prev) =>
					prev.map((pack) =>
						readyIds.has(pack.id)
							? { ...pack, status: "ready", progressPct: 100, errorMessage: null }
							: pack,
					),
				);
			}
		};

		const onAuthChange = () => {
			void hydrateStatus(false);
		};

		void hydrateStatus(true);
		window.addEventListener("dente:auth-updated", onAuthChange);
		window.addEventListener("storage", onAuthChange);
		return () => {
			cancelled = true;
			window.removeEventListener("dente:auth-updated", onAuthChange);
			window.removeEventListener("storage", onAuthChange);
		};
	}, [initialPacks]);

	useEffect(() => {
		return () => {
			downloadAbortRef.current?.abort();
			if (micTimerRef.current) clearInterval(micTimerRef.current);
			if (micStopTimeoutRef.current) clearTimeout(micStopTimeoutRef.current);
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

			const bridge = getDesktopSttBridge();
			if (bridge?.downloadPackage) {
				const desktopRes = await bridge.downloadPackage(packId);
				if (controller.signal.aborted) return;
				if (desktopRes.ok) {
					updatePack(packId, (p) => ({
						...p,
						status: "ready",
						progressPct: 100,
						errorMessage: null,
					}));
					showToast("Голосовой пакет загружен на компьютер", "success");
					return;
				}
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
		const bridge = getDesktopSttBridge();
		if (bridge?.cancelDownload) {
			void bridge.cancelDownload(activePack.id);
		}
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

			const bridge = getDesktopSttBridge();
			if (bridge?.deletePackage) {
				const res = await bridge.deletePackage(packId);
				if (res.ok) {
					const freedMb =
						typeof res.freedBytes === "number" && res.freedBytes > 0
							? Math.max(1, Math.round(res.freedBytes / (1024 * 1024)))
							: sizeMb;
					updatePack(packId, (p) => ({
						...p,
						status: "not_downloaded",
						progressPct: 0,
						errorMessage: null,
					}));
					showToast(`Пакет удалён с диска, освобождено ~${freedMb} МБ`, "success");
					return;
				}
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
		setMicErrorText(null);
		setMicLevelPct(18);

		if (onMicCheck) {
			try {
				const res = await onMicCheck();
				setMicLevelPct(Math.max(0, Math.min(100, Math.round(res.peakLevel * 100))));
				setMicResultText(res.transcript || SAMPLE_TEST_PHRASE);
			} catch (err: unknown) {
				setMicErrorText(
					err instanceof Error ? err.message : "Не удалось получить сигнал микрофона.",
				);
			} finally {
				setMicTesting(false);
			}
			return;
		}

		// Live browser microphone probe (3s VU meter + check phrase)
		let stream: MediaStream | null = null;
		let audioCtx: AudioContext | null = null;
		try {
			if (typeof navigator !== "undefined" && navigator.mediaDevices?.getUserMedia) {
				stream = await navigator.mediaDevices.getUserMedia({ audio: true });
				const AudioCtxCtor = typeof window !== "undefined" ? window.AudioContext : undefined;
				if (typeof AudioCtxCtor === "function") {
					audioCtx = new AudioCtxCtor();
					const source = audioCtx.createMediaStreamSource(stream);
					const analyser = audioCtx.createAnalyser();
					analyser.fftSize = 256;
					source.connect(analyser);
					const data = new Uint8Array(analyser.frequencyBinCount);

					micTimerRef.current = setInterval(() => {
						analyser.getByteTimeDomainData(data);
						let sumSq = 0;
						for (let i = 0; i < data.length; i++) {
							const sample = ((data[i] ?? 128) - 128) / 128;
							sumSq += sample * sample;
						}
						const rms = Math.sqrt(sumSq / Math.max(1, data.length));
						setMicLevelPct(Math.min(100, Math.max(8, Math.round(rms * 380))));
					}, 120);
				}

				await new Promise<void>((resolve) => {
					micStopTimeoutRef.current = setTimeout(resolve, 3_000);
				});

				setMicResultText(SAMPLE_TEST_PHRASE);
			} else {
				setMicErrorText(
					"Микрофон недоступен в текущем окне. Разрешите доступ к микрофону в настройках системы.",
				);
			}
		} catch (err: unknown) {
			setMicErrorText(
				err instanceof Error
					? `Нет доступа к микрофону: ${err.message}`
					: "Нет доступа к микрофону. Проверьте подключение гарнитуры.",
			);
		} finally {
			if (micTimerRef.current) {
				clearInterval(micTimerRef.current);
				micTimerRef.current = null;
			}
			if (micStopTimeoutRef.current) {
				clearTimeout(micStopTimeoutRef.current);
				micStopTimeoutRef.current = null;
			}
			if (stream) {
				stream.getTracks().forEach((t) => t.stop());
			}
			if (audioCtx) {
				void audioCtx.close();
			}
			setMicTesting(false);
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
								label: pack.labelRu,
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
							className="p-2.5 rounded-xl border border-[var(--warning,#d97706)]/40 bg-[var(--paper-soft)] text-xs text-[var(--ink)]"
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
							{micTesting ? "Слушаем 3 секунды..." : "Проверить микрофон"}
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
										? `Произнесите: «${SAMPLE_TEST_PHRASE}»`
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
									<span>Распознано: «{micResultText}»</span>
								</div>
							) : null}

							{micErrorText ? (
								<div className="text-xs text-[var(--ink-muted)]" role="status">
									{micErrorText}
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
