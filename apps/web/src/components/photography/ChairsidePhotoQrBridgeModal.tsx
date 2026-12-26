import React, { useState, useEffect, useRef, useCallback } from "react";
import {
	Smartphone,
	CheckCircle,
	Copy,
	Clock,
	ExternalLink,
	RefreshCw,
	AlertCircle,
	Wifi,
	Cloud,
	WifiOff,
} from "lucide-react";
import { generateQrCodeSvg, sanitizeSignatureSvg } from "@dental/shared";
import { showToast } from "../GlobalToast";
import { isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { clientLogger } from "../../services/logging/clientLogger";
import {
	createPhotoBridgeSessionApi,
	deletePhotoBridgeSessionApi,
	pollPhotoBridgeSessionApi,
} from "../../services/photographyApi";
import { getPresetById } from "./photoGridPresets";
import { DenteButton } from "../ui/DenteButton";
import { copyToClinicClipboard } from "../ui/CopyableValue";
import { ResponsiveModalSurface } from "../ui/ResponsiveModalSurface";
import {
	diagnosePhotoBridgeTransport,
	parsePhotoBridgeSessionCreateResponse,
	type PhotoBridgeChannelDiagnostic,
} from "./mobileBridge/photoBridgeTransport";

export interface ChairsidePhotoQrBridgeModalProps {
	isOpen: boolean;
	onClose: () => void;
	patientId: string;
	patientName?: string | undefined;
	visitId?: string | null | undefined;
	presetId?: string | undefined;
	onPhotoReceived?: (photo: { id: string; slotId: string; url: string; fileName: string; mimeType: string; uploadedAt?: string | undefined }) => void;
}

interface PhotoBridgeItem {
	id: string;
	slotId: string;
	url: string;
	fileName: string;
	mimeType: string;
	uploadedAt: string;
}

function isPhotoBridgeItem(value: unknown): value is PhotoBridgeItem {
	if (!isPlainRecord(value)) return false;
	return (
		typeof value.id === "string" &&
		typeof value.slotId === "string" &&
		typeof value.url === "string" &&
		typeof value.fileName === "string"
	);
}

function isLocalhostOrigin(origin: string): boolean {
	return /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin.trim());
}

function buildPhotoBridgeMobileUrl(params: {
	readonly token: string | null;
	readonly qrPayloadUrl: string | null;
	readonly lanProbeOrigin: string | null;
	readonly cloudRelayOrigin: string | null;
	readonly transportDiag: PhotoBridgeChannelDiagnostic | null;
}): string {
	if (!params.token) return "";

	const preferredOrigin =
		params.transportDiag?.activeOrigin ||
		params.lanProbeOrigin ||
		params.cloudRelayOrigin ||
		(typeof window !== "undefined" && !isLocalhostOrigin(window.location.origin)
			? window.location.origin
			: "");

	const baseOrigin =
		preferredOrigin ||
		(typeof window !== "undefined" ? window.location.origin : "");
	const normalizedBase = baseOrigin.replace(/\/+$/, "");

	if (params.qrPayloadUrl && params.qrPayloadUrl.trim().length > 0) {
		const trimmed = params.qrPayloadUrl.trim();
		if (trimmed.startsWith("/")) {
			return normalizedBase ? `${normalizedBase}${trimmed}` : trimmed;
		}
		return trimmed;
	}

	const qs = new URLSearchParams({ token: params.token });
	if (params.lanProbeOrigin) {
		qs.set("lan", params.lanProbeOrigin);
	}
	return `${normalizedBase}/#photo-bridge?${qs.toString()}`;
}

export const ChairsidePhotoQrBridgeModal: React.FC<ChairsidePhotoQrBridgeModalProps> = ({
	isOpen,
	onClose,
	patientId,
	patientName = "",
	visitId,
	presetId = "express_6_slots",
	onPhotoReceived,
}) => {
	const [token, setToken] = useState<string | null>(null);
	const [expiresAt, setExpiresAt] = useState<number | null>(null);
	const [qrPayloadUrl, setQrPayloadUrl] = useState<string | null>(null);
	const [lanProbeOrigin, setLanProbeOrigin] = useState<string | null>(null);
	const [cloudRelayOrigin, setCloudRelayOrigin] = useState<string | null>(null);
	const [transportDiag, setTransportDiag] = useState<PhotoBridgeChannelDiagnostic | null>(null);
	const [isCheckingTransport, setIsCheckingTransport] = useState<boolean>(false);
	const [secondsLeft, setSecondsLeft] = useState<number>(900);
	const [isLoading, setIsLoading] = useState<boolean>(true);
	const [error, setError] = useState<string | null>(null);
	const [receivedPhotos, setReceivedPhotos] = useState<PhotoBridgeItem[]>([]);
	const [isCopied, setIsCopied] = useState<boolean>(false);

	const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
	const countdownTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
	const createAbortRef = useRef<AbortController | null>(null);
	const knownPhotoIdsRef = useRef<Set<string>>(new Set());

	const mobileUrl = buildPhotoBridgeMobileUrl({
		token,
		qrPayloadUrl,
		lanProbeOrigin,
		cloudRelayOrigin,
		transportDiag,
	});

	// SVG QR-код из чистого TypeScript генератора @dental/shared
	const qrSvg = mobileUrl ? generateQrCodeSvg(mobileUrl, { size: 210, margin: 1 }) : "";

	const runTransportCheck = useCallback(
		async (opts: { readonly token?: string | null; readonly lan?: string | null }) => {
			setIsCheckingTransport(true);
			try {
				const diag = await diagnosePhotoBridgeTransport({
					token: opts.token ?? null,
					lan: opts.lan ?? null,
				});
				setTransportDiag(diag);
			} finally {
				setIsCheckingTransport(false);
			}
		},
		[],
	);

	const createSession = useCallback(async () => {
		if (!patientId) return;
		createAbortRef.current?.abort();
		const controller = new AbortController();
		createAbortRef.current = controller;

		setIsLoading(true);
		setError(null);
		setReceivedPhotos([]);
		setQrPayloadUrl(null);
		setLanProbeOrigin(null);
		setCloudRelayOrigin(null);
		setTransportDiag(null);
		knownPhotoIdsRef.current.clear();

		try {
			const preset = getPresetById(presetId);
			const slotsPayload = preset?.slots.map((s) => ({
				id: s.id,
				titleRu: s.titleRu,
				shortLabelRu: s.shortLabelRu,
				category: s.category,
				descriptionRu: s.descriptionRu,
			}));

			const rawData = await createPhotoBridgeSessionApi(
				{
					patientId,
					visitId: visitId || null,
					presetId,
					slots: slotsPayload,
				},
				{ signal: controller.signal },
			);
			if (controller.signal.aborted) return;

			const parsed = parsePhotoBridgeSessionCreateResponse(rawData);
			if (!parsed) {
				throw new Error("Сервер вернул некорректные данные QR-сессии");
			}

			setToken(parsed.token);
			setExpiresAt(parsed.expiresAt);
			setQrPayloadUrl(parsed.qrPayloadUrl);
			setLanProbeOrigin(parsed.lanProbeOrigin);
			setCloudRelayOrigin(parsed.cloudRelayOrigin);
			setSecondsLeft(Math.max(0, Math.floor((parsed.expiresAt - Date.now()) / 1000)));
			void runTransportCheck({
				token: parsed.token,
				lan: parsed.lanProbeOrigin,
			});
		} catch (err: unknown) {
			if (err instanceof DOMException && err.name === "AbortError") return;
			clientLogger.warn("[ChairsidePhotoQrBridge] Session creation failed", err, {
				module: "Photography",
			});
			const msg = err instanceof Error ? err.message : String(err);
			setError(msg || "Не удалось создать QR-сессию. Проверьте подключение к серверу.");
		} finally {
			if (!controller.signal.aborted) {
				setIsLoading(false);
			}
		}
	}, [patientId, visitId, presetId, runTransportCheck]);

	// Инициализация при открытии модалки
	useEffect(() => {
		if (isOpen) {
			void createSession();
		} else {
			createAbortRef.current?.abort();
			if (pollTimerRef.current) clearInterval(pollTimerRef.current);
			if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
			setToken(null);
		}
		return () => {
			createAbortRef.current?.abort();
		};
	}, [isOpen, createSession]);

	// Таймер обратного отсчета (15 минут)
	useEffect(() => {
		if (!expiresAt || !isOpen) return;

		countdownTimerRef.current = setInterval(() => {
			const remaining = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
			setSecondsLeft(remaining);
			if (remaining <= 0) {
				if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
				if (pollTimerRef.current) clearInterval(pollTimerRef.current);
				setError("Время действия QR-кода истекло. Нажмите «Обновить», чтобы продолжить.");
			}
		}, 1000);

		return () => {
			if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
		};
	}, [expiresAt, isOpen]);

	// Реактивный поллинг поступления снимков со смартфона врача
	useEffect(() => {
		if (!token || !isOpen) return;
		const controller = new AbortController();

		const pollSession = async () => {
			try {
				const photosRaw = await pollPhotoBridgeSessionApi(token, { signal: controller.signal });
				if (controller.signal.aborted) return;

				const unwrapped = unwrapApiEnvelope(photosRaw);
				const candidates: readonly unknown[] = Array.isArray(unwrapped)
					? unwrapped
					: isPlainRecord(unwrapped) && Array.isArray(unwrapped.photos)
						? unwrapped.photos
						: Array.isArray(photosRaw)
							? photosRaw
							: [];

				if (candidates.length > 0) {
					const newItems: PhotoBridgeItem[] = [];
					for (const candidate of candidates) {
						if (isPhotoBridgeItem(candidate) && !knownPhotoIdsRef.current.has(candidate.id)) {
							knownPhotoIdsRef.current.add(candidate.id);
							newItems.push(candidate);
							onPhotoReceived?.(candidate);
						}
					}
					if (newItems.length > 0) {
						setReceivedPhotos((prev) => [...prev, ...newItems]);
						showToast(`Принят снимок со смартфона врача (${newItems.length} шт.)`, "success", 3000);
					}
				}
			} catch (pollErr: unknown) {
				if (pollErr instanceof DOMException && pollErr.name === "AbortError") return;
				clientLogger.warn("[ChairsidePhotoQrBridge] Polling request failed", pollErr, {
					module: "Photography",
				});
			}
		};

		// Опрос каждые 2 секунды во время активной сессии
		pollTimerRef.current = setInterval(pollSession, 2000);
		return () => {
			controller.abort();
			if (pollTimerRef.current) clearInterval(pollTimerRef.current);
		};
	}, [token, isOpen, onPhotoReceived]);

	const handleCopyLink = async () => {
		if (!mobileUrl) return;
		const ok = await copyToClinicClipboard(mobileUrl);
		if (ok) {
			setIsCopied(true);
			showToast("Прямая ссылка для смартфона скопирована в буфер", "success", 2000);
			setTimeout(() => setIsCopied(false), 2500);
		} else {
			clientLogger.warn("[ChairsidePhotoQrBridge] Clipboard copy failed", undefined, {
				module: "Photography",
			});
			showToast("Не удалось скопировать ссылку", "error");
		}
	};

	const handleCloseAndTerminate = async () => {
		createAbortRef.current?.abort();
		if (token) {
			try {
				await deletePhotoBridgeSessionApi(token);
			} catch (err: unknown) {
				clientLogger.warn("[photo-bridge] Failed to close session cleanly", err, {
					module: "Photography",
				});
			}
		}
		onClose();
	};

	const formatMinutes = (sec: number) => {
		const m = Math.floor(sec / 60);
		const s = sec % 60;
		return `${m}:${s < 10 ? "0" : ""}${s}`;
	};

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={() => void handleCloseAndTerminate()}
			title="Фото-мост со смартфона"
			subtitle={
				patientName && patientName.trim() !== "Пациент"
					? `Пациент: ${patientName.trim()}`
					: "Быстрая передача снимков со смартфона"
			}
			size="md"
			testId="chairside-photo-qr-bridge-modal"
			footer={
				<div className="flex items-center justify-end gap-2 w-full">
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						className="max-sm:flex-1 max-md:min-h-[44px]"
						onClick={() => void handleCloseAndTerminate()}
					>
						Отмена
					</DenteButton>
					<DenteButton
						type="button"
						variant="primary"
						size="md"
						className="max-sm:flex-1 max-md:min-h-[44px]"
						onClick={() => void handleCloseAndTerminate()}
						data-testid="btn-close-qr-bridge"
					>
						{receivedPhotos.length > 0 ? `Готово (${receivedPhotos.length})` : "Готово"}
					</DenteButton>
				</div>
			}
		>
			<div className="bg-[var(--paper-soft)] flex flex-col items-center gap-4 -mx-6 -my-5 px-6 py-5">
					{isLoading ? (
						<div className="flex flex-col items-center justify-center py-12 gap-3">
							<RefreshCw size={32} className="animate-spin text-[var(--primary)]" />
							<span className="text-sm font-semibold text-[var(--ink-muted)]">Подготовка защищённого QR-кода...</span>
						</div>
					) : error ? (
						<div className="flex flex-col items-center justify-center py-8 gap-3 text-center">
							<div className="w-12 h-12 rounded-full bg-[var(--danger-soft,rgba(239,68,68,0.1))] text-[var(--danger,#ef4444)] flex items-center justify-center border border-[var(--danger,rgba(239,68,68,0.2))]">
								<AlertCircle size={24} />
							</div>
							<p className="text-sm font-semibold text-[var(--danger,#ef4444)] max-w-xs m-0">{error}</p>
							<DenteButton
								type="button"
								variant="primary"
								size="md"
								onClick={createSession}
								className="mt-2 rounded-xl max-md:min-h-[44px]"
								leftIcon={<RefreshCw size={14} />}
							>
								Создать новый QR-код
							</DenteButton>
						</div>
					) : (
						<>
							{/* Канал передачи данных (Локальная сеть клиники / Облачный шлюз) */}
							<div
								className="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-[var(--paper)] border border-[var(--line)]"
								data-testid="photo-bridge-transport-status"
							>
								<div className="flex items-center gap-2.5 min-w-0">
									<div
										className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
											transportDiag?.channel === "lan"
												? "bg-[var(--success-soft,rgba(16,185,129,0.12))] text-[var(--success,#059669)]"
												: transportDiag?.channel === "offline"
													? "bg-[var(--danger-soft,rgba(239,68,68,0.12))] text-[var(--danger,#dc2626)]"
													: "bg-[var(--primary-soft)] text-[var(--primary)]"
										}`}
									>
										{isCheckingTransport ? (
											<RefreshCw size={15} className="animate-spin" />
										) : transportDiag?.channel === "lan" ? (
											<Wifi size={15} />
										) : transportDiag?.channel === "offline" ? (
											<WifiOff size={15} />
										) : (
											<Cloud size={15} />
										)}
									</div>
									<div className="min-w-0">
										<div className="text-xs font-semibold text-[var(--ink)] leading-snug">
											{isCheckingTransport
												? "Подключение к смартфону..."
												: transportDiag?.channel === "offline"
													? "Нет связи с сервером клиники"
													: "Смартфон готов к передаче снимков"}
										</div>
										<div className="text-xs text-[var(--ink-muted)] leading-snug">
											{isCheckingTransport
												? "Проверка доступности канала"
												: transportDiag?.channel === "offline"
													? "Проверьте подключение к сети и повторите"
													: "Отсканируйте код камерой телефона"}
										</div>
									</div>
								</div>
								{transportDiag?.channel === "offline" && (
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										loading={isCheckingTransport}
										onClick={() => void runTransportCheck({ token, lan: lanProbeOrigin })}
										className="shrink-0 max-md:min-h-[44px]"
										data-testid="btn-recheck-photo-transport"
									>
										Повторить
									</DenteButton>
								)}
							</div>

							{/* QR Code Container */}
							<div className="relative bg-white p-3.5 rounded-2xl shadow-sm border border-[var(--line)] flex items-center justify-center">
								{qrSvg ? (
									<div
										className="w-[210px] h-[210px] flex items-center justify-center"
										dangerouslySetInnerHTML={{ __html: sanitizeSignatureSvg(qrSvg) }}
										data-testid="chairside-qr-code-svg"
									/>
								) : (
									<div className="w-[210px] h-[210px] bg-[var(--paper-soft)] flex items-center justify-center text-xs text-[var(--ink-muted)]">
										QR-код
									</div>
								)}
							</div>

							{/* Instructions & Timer */}
							<div className="flex flex-col items-center text-center gap-1.5 max-w-sm">
								<div className="flex items-center gap-2 text-xs font-semibold px-3 py-1 rounded-full bg-[var(--paper)] border border-[var(--line)]">
									<Clock size={13} className="text-amber-500" />
									<span>Сессия активна: <strong className="font-mono text-amber-600 dark:text-amber-400">{formatMinutes(secondsLeft)}</strong></span>
								</div>
								<p className="text-xs text-[var(--ink-muted)] m-0 leading-relaxed">
									Наведите камеру смартфона на QR-код. Снимки сразу появятся на экране приёма без обновления страницы.
								</p>
							</div>

							{/* Direct Link Copy Button without exposing raw session tokens on layer 1 */}
							<div className="w-full flex items-center justify-between gap-2 bg-[var(--paper)] p-2.5 rounded-xl border border-[var(--line)]">
								<div
									aria-label="Ссылка для смартфона"
									className="flex-1 min-w-0 text-xs font-medium text-[var(--ink-muted)] px-1.5 whitespace-nowrap"
								>
									Ссылка готова
								</div>
								<div className="flex items-center justify-end gap-1.5 shrink-0">
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										onClick={handleCopyLink}
										className="shrink-0 max-md:min-h-[44px]"
										title="Скопировать ссылку для отправки в мессенджер"
										leftIcon={isCopied ? <CheckCircle size={14} className="text-green-500" /> : <Copy size={14} />}
									>
										{isCopied ? "Скопировано" : "Копировать"}
									</DenteButton>
									<a
										href={mobileUrl}
										target="_blank"
										rel="noreferrer"
										className="inline-flex items-center justify-center min-w-[36px] min-h-[36px] max-md:min-w-[44px] max-md:min-h-[44px] p-1.5 text-[var(--ink-muted)] hover:text-[var(--ink)] rounded-lg"
										title="Открыть мобильную форму в новой вкладке"
									>
										<ExternalLink size={15} />
									</a>
								</div>
							</div>

							{/* Live Incoming Photos Gallery */}
							{receivedPhotos.length > 0 && (
								<div className="w-full bg-[var(--paper)] rounded-xl border border-[var(--primary)]/30 p-3 flex flex-col gap-2">
									<div className="flex items-center justify-between text-xs font-bold text-[var(--primary)]">
										<span className="flex items-center gap-1.5">
											<CheckCircle size={14} className="text-green-500" />
											<span>Принято со смартфона ({receivedPhotos.length})</span>
										</span>
										<span className="text-xs text-[var(--ink-muted)]">Сразу в карточке</span>
									</div>
									<div className="flex gap-2 overflow-x-auto py-1">
										{receivedPhotos.map((p) => (
											<div key={p.id} className="relative w-16 h-16 rounded-lg overflow-hidden border border-[var(--line)] shrink-0 bg-black/5">
												<img src={p.url} alt={p.fileName} className="w-full h-full object-cover" />
												<div className="absolute bottom-0 inset-x-0 bg-black/60 text-[9px] text-white font-semibold text-center truncate px-0.5">
													{p.slotId}
												</div>
											</div>
										))}
									</div>
								</div>
							)}
						</>
					)}
			</div>
		</ResponsiveModalSurface>
	);
};

export default ChairsidePhotoQrBridgeModal;
