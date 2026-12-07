import React, { useState, useEffect, useRef, useCallback } from "react";
import { generateUuidV7 } from "@dental/shared";
import { Camera, Check, RefreshCw, Smartphone, AlertCircle, Wifi, Cloud, WifiOff } from "lucide-react";
import { compressChairsidePhotoToBlobUrl } from "../chairsidePhotoCompressor";
import { showToast } from "../../GlobalToast";
import {
	isPlainRecord,
	readApiErrorMessage,
	unwrapApiEnvelope,
} from "../../../lib/apiResponseHandler";
import { clientLogger } from "../../../services/logging/clientLogger";
import { DenteButton } from "../../ui/DenteButton";
import {
	diagnosePhotoBridgeTransport,
	extractPhotoBridgeParamsFromLocation,
	type PhotoBridgeChannelDiagnostic,
} from "./photoBridgeTransport";

export interface MobilePhotoSlot {
	id: string;
	titleRu: string;
	shortLabelRu: string;
	instructionRu: string;
}

export const CHAIRSIDE_MOBILE_SLOTS: MobilePhotoSlot[] = [
	{ id: "portrait_smile", titleRu: "Улыбка и пропорции лица", shortLabelRu: "Улыбка", instructionRu: "Естественная широкая улыбка анфас" },
	{ id: "intraoral_frontal_occlusion", titleRu: "Фронт в смыкании (прикус)", shortLabelRu: "Фронт", instructionRu: "С роторасширителем, резцы в окклюзии" },
	{ id: "intraoral_maxillary_occlusal", titleRu: "Окклюзия верхняя челюсть", shortLabelRu: "Верхняя дуга", instructionRu: "С зеркалом, вся зубная дуга в фокусе" },
	{ id: "intraoral_mandibular_occlusal", titleRu: "Окклюзия нижняя челюсть", shortLabelRu: "Нижняя дуга", instructionRu: "С зеркалом, язык убран кзади" },
	{ id: "intraoral_right_buccal", titleRu: "Правый боковой сегмент", shortLabelRu: "Правый бок", instructionRu: "Соотношение клыков и моляров справа" },
	{ id: "intraoral_left_buccal", titleRu: "Левый боковой сегмент", shortLabelRu: "Левый бок", instructionRu: "Соотношение клыков и моляров слева" },
];

export interface MobilePhotoUploadPageProps {
	tokenFromUrl?: string;
}

interface PendingRetryUpload {
	readonly blob: Blob;
	readonly fileName: string;
	readonly slotId: string;
	readonly errorMessage: string;
}

function parseMobileSlots(raw: unknown): MobilePhotoSlot[] | undefined {
	if (!Array.isArray(raw) || raw.length === 0) return undefined;
	const parsed: MobilePhotoSlot[] = [];
	for (const item of raw) {
		if (!isPlainRecord(item) || typeof item.id !== "string") continue;
		const titleRu =
			typeof item.titleRu === "string"
				? item.titleRu
				: typeof item.shortLabelRu === "string"
					? item.shortLabelRu
					: item.id;
		const shortLabelRu =
			typeof item.shortLabelRu === "string" ? item.shortLabelRu : titleRu;
		const instructionRu =
			typeof item.instructionRu === "string"
				? item.instructionRu
				: typeof item.descriptionRu === "string"
					? item.descriptionRu
					: "Клинический снимок";
		parsed.push({ id: item.id, titleRu, shortLabelRu, instructionRu });
	}
	return parsed.length > 0 ? parsed : undefined;
}

export const MobilePhotoUploadPage: React.FC<MobilePhotoUploadPageProps> = ({ tokenFromUrl }) => {
	// Извлечение токена, lan и подписи из props или location.hash/search
	const [bridgeParams] = useState(() => {
		const fromLoc = extractPhotoBridgeParamsFromLocation();
		return {
			token: tokenFromUrl || fromLoc.token,
			lan: fromLoc.lan,
			sig: fromLoc.sig,
		};
	});
	const token = bridgeParams.token;

	const [sessionData, setSessionData] = useState<{
		patientInitials: string;
		expiresAt: number;
		slots?: MobilePhotoSlot[] | undefined;
	} | null>(null);

	const [selectedSlotId, setSelectedSlotId] = useState<string>("portrait_smile");
	const [uploadedSlots, setUploadedSlots] = useState<Record<string, { url: string; fileName: string }>>({});
	const [transportDiag, setTransportDiag] = useState<PhotoBridgeChannelDiagnostic | null>(null);
	const [isCheckingTransport, setIsCheckingTransport] = useState<boolean>(false);
	const [pendingRetry, setPendingRetry] = useState<PendingRetryUpload | null>(null);
	const createdBlobUrlsRef = useRef<Set<string>>(new Set());

	useEffect(() => {
		const tracked = createdBlobUrlsRef.current;
		return () => {
			if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
				for (const blobUrl of tracked) {
					URL.revokeObjectURL(blobUrl);
				}
			}
			tracked.clear();
		};
	}, []);
	const [isLoadingSession, setIsLoadingSession] = useState<boolean>(true);
	const [isUploading, setIsUploading] = useState<boolean>(false);
	const [error, setError] = useState<string | null>(null);
	const [secondsRemaining, setSecondsRemaining] = useState<number>(900);

	const fileInputRef = useRef<HTMLInputElement | null>(null);

	const runTransportCheck = useCallback(async () => {
		setIsCheckingTransport(true);
		try {
			const diag = await diagnosePhotoBridgeTransport({
				token: bridgeParams.token || null,
				lan: bridgeParams.lan,
				sig: bridgeParams.sig,
			});
			setTransportDiag(diag);
			return diag;
		} finally {
			setIsCheckingTransport(false);
		}
	}, [bridgeParams.token, bridgeParams.lan, bridgeParams.sig]);

	// Загрузка метаданных сессии с бэкенда
	const fetchSession = useCallback(async (activeToken: string) => {
		setIsLoadingSession(true);
		setError(null);
		try {
			const diag = await runTransportCheck();
			const baseOrigin = diag.activeOrigin ? diag.activeOrigin.replace(/\/+$/, "") : "";
			const sessionUrl = baseOrigin
				? `${baseOrigin}/api/photo-bridge/session/${activeToken}`
				: `/api/photo-bridge/session/${activeToken}`;

			let res: Response;
			try {
				res = await fetch(sessionUrl);
			} catch (lanErr: unknown) {
				if (baseOrigin) {
					clientLogger.warn("[MobilePhotoUploadPage] Active origin session fetch failed, falling back to relative URL", lanErr, {
						module: "Photography",
					});
					res = await fetch(`/api/photo-bridge/session/${activeToken}`);
				} else {
					throw lanErr;
				}
			}

			if (!res.ok) {
				const errMsg = await readApiErrorMessage(res, "Сессия не найдена или срок действия истек.");
				throw new Error(errMsg);
			}
			const rawData: unknown = await res.json();
			const unwrapped = unwrapApiEnvelope(rawData);
			const data = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(rawData) ? rawData : null;
			if (!data) {
				throw new Error("Сервер вернул некорректные данные сессии.");
			}

			const receivedSlots = parseMobileSlots(data.slots);
			const patientInitials =
				typeof data.patientInitials === "string" && data.patientInitials.trim().length > 0
					? data.patientInitials
					: "Пациент";
			const expiresAt =
				typeof data.expiresAt === "number" && Number.isFinite(data.expiresAt)
					? data.expiresAt
					: Date.now() + 15 * 60 * 1000;

			setSessionData({
				patientInitials,
				expiresAt,
				slots: receivedSlots,
			});

			const firstSlot = receivedSlots?.[0];
			if (receivedSlots && receivedSlots.length > 0 && firstSlot) {
				setSelectedSlotId((prev) => (receivedSlots.some((s) => s.id === prev) ? prev : firstSlot.id));
			}

			if (Array.isArray(data.uploadedPhotos)) {
				const map: Record<string, { url: string; fileName: string }> = {};
				for (const item of data.uploadedPhotos) {
					if (
						isPlainRecord(item) &&
						typeof item.slotId === "string" &&
						typeof item.url === "string" &&
						typeof item.fileName === "string"
					) {
						map[item.slotId] = { url: item.url, fileName: item.fileName };
					}
				}
				setUploadedSlots(map);
			}
		} catch (err: unknown) {
			clientLogger.warn("[MobilePhotoUploadPage] Session fetch failed", err, {
				module: "Photography",
			});
			const msg = err instanceof Error ? err.message : String(err);
			setError(msg || "Сессия не найдена или срок действия истек.");
		} finally {
			setIsLoadingSession(false);
		}
	}, [runTransportCheck]);

	useEffect(() => {
		if (token) {
			void fetchSession(token);
		} else {
			setIsLoadingSession(false);
			setError("Отсутствует токен сессии. Отсканируйте QR-код на экране монитора врача.");
		}
	}, [token, fetchSession]);

	// Таймер обратного отсчета
	useEffect(() => {
		if (!sessionData?.expiresAt) return;
		const timer = setInterval(() => {
			const rem = Math.max(0, Math.floor((sessionData.expiresAt - Date.now()) / 1000));
			setSecondsRemaining(rem);
			if (rem <= 0) {
				clearInterval(timer);
				setError("Время действия QR-сессии истекло. Отсканируйте обновленный QR-код на ПК.");
			}
		}, 1000);
		return () => clearInterval(timer);
	}, [sessionData]);

	const uploadBlobToSlot = async (
		uploadBlob: Blob,
		safeFilename: string,
		targetSlotId: string,
		previewBlobUrl?: string,
	) => {
		if (!token) return;
		setIsUploading(true);
		setPendingRetry(null);
		try {
			const fd = new FormData();
			fd.append("file", uploadBlob, safeFilename);
			fd.append("slotId", targetSlotId);

			const relativePath = `/api/photo-bridge/upload/${token}?slotId=${targetSlotId}`;
			const baseOrigin = transportDiag?.activeOrigin
				? transportDiag.activeOrigin.replace(/\/+$/, "")
				: "";
			const primaryUrl = baseOrigin ? `${baseOrigin}${relativePath}` : relativePath;

			let uploadRes: Response;
			try {
				uploadRes = await fetch(primaryUrl, {
					method: "POST",
					headers: {
						"Idempotency-Key": generateUuidV7(),
					},
					body: fd,
				});
			} catch (networkErr: unknown) {
				if (baseOrigin) {
					clientLogger.warn("[MobilePhotoUploadPage] Primary upload channel failed, retrying fallback", networkErr, {
						module: "Photography",
					});
					uploadRes = await fetch(relativePath, {
						method: "POST",
						headers: {
							"Idempotency-Key": generateUuidV7(),
						},
						body: fd,
					});
				} else {
					throw networkErr;
				}
			}

			if (!uploadRes.ok) {
				if (previewBlobUrl && previewBlobUrl.startsWith("blob:")) {
					URL.revokeObjectURL(previewBlobUrl);
				}
				const errMsg = await readApiErrorMessage(uploadRes, "Ошибка отправки снимка на сервер.");
				throw new Error(errMsg);
			}

			const rawUploadJson: unknown = await uploadRes.json();
			const unwrappedUpload = unwrapApiEnvelope(rawUploadJson);
			const uploadObj = isPlainRecord(unwrappedUpload)
				? unwrappedUpload
				: isPlainRecord(rawUploadJson)
					? rawUploadJson
					: null;
			const serverPhoto = uploadObj && isPlainRecord(uploadObj.photo) ? uploadObj.photo : null;
			const serverUrl = serverPhoto && typeof serverPhoto.url === "string" ? serverPhoto.url : "";

			let photoUrl = serverUrl;
			if (serverUrl) {
				if (previewBlobUrl && previewBlobUrl.startsWith("blob:")) {
					URL.revokeObjectURL(previewBlobUrl);
				}
			} else if (previewBlobUrl) {
				photoUrl = previewBlobUrl;
				if (photoUrl.startsWith("blob:")) {
					createdBlobUrlsRef.current.add(photoUrl);
				}
			} else {
				photoUrl = URL.createObjectURL(uploadBlob);
				createdBlobUrlsRef.current.add(photoUrl);
			}

			setUploadedSlots((prev) => {
				const previousSlotUrl = prev[targetSlotId]?.url;
				if (
					previousSlotUrl &&
					previousSlotUrl !== photoUrl &&
					previousSlotUrl.startsWith("blob:")
				) {
					URL.revokeObjectURL(previousSlotUrl);
					createdBlobUrlsRef.current.delete(previousSlotUrl);
				}
				return {
					...prev,
					[targetSlotId]: { url: photoUrl, fileName: safeFilename },
				};
			});

			const effectiveSlotsList =
				sessionData?.slots && sessionData.slots.length > 0 ? sessionData.slots : CHAIRSIDE_MOBILE_SLOTS;
			const slotLabel = effectiveSlotsList.find((s) => s.id === targetSlotId)?.shortLabelRu ?? targetSlotId;
			showToast(`Снимок «${slotLabel}» принят!`, "success", 2500);

			// Zero-Friction: автоматический переход к следующему незаполненному ракурсу
			const currentIndex = effectiveSlotsList.findIndex((s) => s.id === targetSlotId);
			const remainingSlots = effectiveSlotsList.filter(
				(s, idx) => idx > currentIndex && !uploadedSlots[s.id] && s.id !== targetSlotId,
			);
			if (remainingSlots.length > 0 && remainingSlots[0]) {
				setSelectedSlotId(remainingSlots[0].id);
			}
		} catch (err: unknown) {
			clientLogger.error("[MobilePhotoUploadPage] Upload failed", err, {
				module: "Photography",
			});
			const errMsg = err instanceof Error ? err.message : "Не удалось загрузить снимок.";
			setPendingRetry({
				blob: uploadBlob,
				fileName: safeFilename,
				slotId: targetSlotId,
				errorMessage: errMsg || "Не удалось загрузить снимок.",
			});
			showToast(errMsg || "Не удалось загрузить снимок.", "error");
		} finally {
			setIsUploading(false);
			if (fileInputRef.current) fileInputRef.current.value = "";
		}
	};

	// Обработка сделанного снимка
	const handleFileCaptured = async (e: React.ChangeEvent<HTMLInputElement>) => {
		const file = e.target.files?.[0];
		if (!file || !token) return;

		const compressed = await compressChairsidePhotoToBlobUrl(file, {
			maxDimension: 1920,
			quality: 0.85,
		}).catch((compressErr: unknown) => {
			clientLogger.warn("[MobilePhotoUploadPage] Chairside compression fallback to original file", compressErr, {
				module: "Photography",
			});
			return null;
		});

		const uploadBlob = compressed ? compressed.blob : file;
		const safeFilename = `${selectedSlotId}-${Date.now()}.webp`;
		await uploadBlobToSlot(uploadBlob, safeFilename, selectedSlotId, compressed?.blobUrl);
	};

	const triggerCamera = () => {
		if (isUploading) return;
		fileInputRef.current?.click();
	};

	const formatTimer = (sec: number) => {
		const m = Math.floor(sec / 60);
		const s = sec % 60;
		return `${m}:${s < 10 ? "0" : ""}${s}`;
	};

	const effectiveSlots = sessionData?.slots && sessionData.slots.length > 0 ? sessionData.slots : CHAIRSIDE_MOBILE_SLOTS;
	const totalSlotsCount = effectiveSlots.length;
	const fallbackSlot: MobilePhotoSlot = {
		id: "portrait_smile",
		titleRu: "Улыбка и пропорции лица",
		shortLabelRu: "Улыбка",
		instructionRu: "Естественная широкая улыбка анфас",
	};
	const activeSlot = effectiveSlots.find((s) => s.id === selectedSlotId) ?? effectiveSlots[0] ?? fallbackSlot;
	const uploadedCount = Object.keys(uploadedSlots).length;

	if (isLoadingSession) {
		return (
			<div className="min-h-screen bg-[var(--paper)] text-[var(--ink)] flex flex-col items-center justify-center p-6 gap-3">
				<RefreshCw size={36} className="animate-spin text-[var(--primary)]" />
				<h2 className="text-base font-bold m-0">Подключение к креслу врача...</h2>
				<p className="text-xs text-[var(--muted)] m-0">Синхронизация карты пациента</p>
			</div>
		);
	}

	if (error) {
		return (
			<div className="min-h-screen bg-[var(--paper)] text-[var(--ink)] flex flex-col items-center justify-center p-6 text-center gap-4">
				<div className="w-14 h-14 rounded-full bg-[var(--danger-soft,rgba(239,68,68,0.1))] text-[var(--danger,#ef4444)] flex items-center justify-center border border-[var(--danger,rgba(239,68,68,0.2))]">
					<AlertCircle size={32} />
				</div>
				<h2 className="text-lg font-bold m-0 text-[var(--danger,#ef4444)]">Сессия не активна</h2>
				<p className="text-sm text-[var(--muted)] max-w-xs m-0 leading-relaxed">{error}</p>
				<DenteButton
					type="button"
					variant="primary"
					size="lg"
					onClick={() => token && fetchSession(token)}
					leftIcon={<RefreshCw size={16} />}
					className="min-h-[48px] px-6 rounded-xl font-bold shadow-md"
				>
					Попробовать снова
				</DenteButton>
			</div>
		);
	}

	return (
		<div
			className="min-h-screen bg-[var(--paper)] text-[var(--ink)] flex flex-col pb-28 select-none overflow-x-clip max-w-[100vw]"
			data-testid="mobile-photo-upload-page"
		>
			{/* Скрытый нативный инпут камеры смартфона */}
			<input
				ref={fileInputRef}
				type="file"
				accept="image/*"
				capture="environment"
				onChange={handleFileCaptured}
				className="hidden"
				data-testid="mobile-camera-input"
			/>

			{/* Мобильная шапка Apple HIG (<= 56px, 1 строка) */}
			<header className="sticky top-0 z-30 flex items-center justify-between px-4 h-14 bg-[var(--paper)]/95 backdrop-blur-md border-b border-[var(--line)]">
				<div className="flex items-center gap-2.5 truncate">
					<div className="w-8 h-8 rounded-lg bg-[var(--primary-soft)] text-[var(--primary)] flex items-center justify-center border border-[var(--primary)]/20 shrink-0">
						<Smartphone size={16} />
					</div>
					<div className="truncate">
						<div className="text-xs font-bold truncate flex items-center gap-1.5">
							<span>{sessionData?.patientInitials || "Пациент"}</span>
							<span className="text-xs font-medium text-[var(--ink)] bg-[var(--primary-soft)] border border-[var(--primary)]/25 px-1.5 rounded-full">
								{uploadedCount}/{totalSlotsCount}
							</span>
						</div>
						<div className="text-xs text-[var(--ink-muted)] font-mono">
							Сессия: {formatTimer(secondsRemaining)}
						</div>
					</div>
				</div>

				<div className="flex items-center gap-1 shrink-0">
					<span className="text-xs font-semibold text-[var(--ink)] px-2.5 py-1 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)]">
						Фото-мост
					</span>
				</div>
			</header>

			{/* Основной контент */}
			<main className="p-4 flex flex-col gap-4">
				{/* Индикатор канала связи LAN / Облако с кнопкой проверки >= 44px */}
				<div
					className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-2xl bg-[var(--paper-soft)] border border-[var(--line)]"
					data-testid="mobile-photo-transport-banner"
				>
					<div className="flex items-center gap-2.5 min-w-0">
						<div
							className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
								transportDiag?.channel === "lan"
									? "bg-[var(--success-soft,rgba(16,185,129,0.12))] text-[var(--success,#059669)]"
									: transportDiag?.channel === "offline"
										? "bg-[var(--danger-soft,rgba(239,68,68,0.12))] text-[var(--danger,#dc2626)]"
										: "bg-[var(--primary-soft)] text-[var(--primary)]"
							}`}
						>
							{isCheckingTransport ? (
								<RefreshCw size={16} className="animate-spin" />
							) : transportDiag?.channel === "lan" ? (
								<Wifi size={16} />
							) : transportDiag?.channel === "offline" ? (
								<WifiOff size={16} />
							) : (
								<Cloud size={16} />
							)}
						</div>
						<div className="min-w-0">
							<div className="text-xs font-semibold text-[var(--ink)] leading-snug">
								{isCheckingTransport
									? "Проверка сети клиники..."
									: transportDiag?.labelRu ?? "Определение канала связи"}
							</div>
							<div className="text-xs text-[var(--ink-muted)] leading-snug">
								{transportDiag?.detailRu ?? "Выбор оптимального канала отправки"}
							</div>
						</div>
					</div>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={isCheckingTransport}
						onClick={() => void runTransportCheck()}
						className="min-h-[44px] px-3 rounded-xl shrink-0"
						data-testid="btn-mobile-recheck-transport"
					>
						Проверить
					</DenteButton>
				</div>

				{/* Повтор отправки последнего снимка при временном обрыве связи */}
				{pendingRetry && (
					<div
						className="p-3.5 rounded-2xl bg-[var(--danger-soft,rgba(239,68,68,0.08))] border border-[var(--danger,#ef4444)]/30 flex items-center justify-between gap-3"
						data-testid="mobile-photo-retry-banner"
					>
						<div className="min-w-0">
							<div className="text-xs font-bold text-[var(--danger,#dc2626)]">
								Снимок не отправлен
							</div>
							<div className="text-xs text-[var(--ink-muted)] truncate">
								{pendingRetry.errorMessage}
							</div>
						</div>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={isUploading}
							onClick={() =>
								void uploadBlobToSlot(
									pendingRetry.blob,
									pendingRetry.fileName,
									pendingRetry.slotId,
								)
							}
							className="min-h-[44px] px-3 rounded-xl shrink-0"
							data-testid="btn-mobile-retry-upload"
						>
							Повторить
						</DenteButton>
					</div>
				)}

				{/* Инструкция к текущему выбранному ракурсу */}
				<div className="bg-[var(--paper-soft)] p-3.5 rounded-2xl border border-[var(--line)] flex flex-col gap-1 shadow-xs">
					<div className="flex items-center justify-between">
						<span className="text-xs font-semibold text-[var(--ink-muted)]">
							Текущий ракурс
						</span>
						{uploadedSlots[selectedSlotId] && (
							<span className="flex items-center gap-1 text-xs font-semibold text-[var(--ink)] bg-[var(--primary-soft)] px-2 py-0.5 rounded-full border border-[var(--primary)]/30">
								<Check size={12} />
								<span>Снимок сделан</span>
							</span>
						)}
					</div>
					<h3 className="text-base font-bold m-0 text-[var(--ink)]">
						{activeSlot.titleRu}
					</h3>
					<p className="text-xs text-[var(--ink-muted)] m-0 leading-relaxed">
						{activeSlot.instructionRu}
					</p>
				</div>

				{/* Сетка/список клинических ракурсов (тач >= 44x44px) */}
				<div className="flex flex-col gap-2">
					<div className="text-xs font-bold text-[var(--ink-muted)] px-1">
						Выберите клинический ракурс:
					</div>
					<div className="grid grid-cols-2 gap-2">
						{effectiveSlots.map((slot) => {
							const isSelected = slot.id === selectedSlotId;
							const isDone = Boolean(uploadedSlots[slot.id]);

							return (
								<DenteButton
									key={slot.id}
									type="button"
									variant="secondary"
									size="lg"
									onClick={() => setSelectedSlotId(slot.id)}
									className={`min-h-[52px] !p-2.5 rounded-xl text-left font-normal ${
										isSelected
											? "border-[var(--primary)] bg-[var(--primary-soft)] shadow-xs"
											: ""
									}`}
								>
									<div className="flex items-center justify-between w-full gap-2">
										<div className="truncate flex-1 text-left">
											<div className="text-xs font-bold truncate text-[var(--ink)]">
												{slot.shortLabelRu}
											</div>
											<div className="text-xs text-[var(--ink-muted)] truncate">
												{isDone ? "В карточке" : "Ожидает"}
											</div>
										</div>

										<div className="shrink-0">
											{isDone ? (
												<div className="w-7 h-7 rounded-full bg-[var(--primary)] text-white flex items-center justify-center">
													<Check size={14} />
												</div>
											) : (
												<div className={`w-7 h-7 rounded-full border flex items-center justify-center ${isSelected ? "border-[var(--primary)] text-[var(--ink)]" : "border-[var(--line)] text-[var(--ink-muted)]"}`}>
													<Camera size={13} />
												</div>
											)}
										</div>
									</div>
								</DenteButton>
							);
						})}
					</div>
				</div>

				{/* Галерея сделанных кадров */}
				{uploadedCount > 0 && (
					<div className="flex flex-col gap-2 mt-2">
						<div className="text-xs font-bold text-[var(--ink-muted)] px-1 flex items-center justify-between">
							<span>Снимки на мониторе врача ({uploadedCount}):</span>
							<span className="text-green-600 dark:text-green-400 font-semibold text-xs">Синхронизировано</span>
						</div>
						<div className="flex gap-2 overflow-x-auto py-1">
							{effectiveSlots.filter((s) => uploadedSlots[s.id]).map((s) => (
								<DenteButton
									key={s.id}
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => setSelectedSlotId(s.id)}
									className="relative !w-20 !h-20 min-h-[44px] !p-0 rounded-xl overflow-hidden border border-[var(--line)] shrink-0 bg-black/5"
								>
									<img
										src={uploadedSlots[s.id]?.url}
										alt={s.shortLabelRu}
										className="w-full h-full object-cover"
									/>
									<div className="absolute bottom-0 inset-x-0 bg-black/60 text-[9px] text-white font-semibold text-center truncate px-1 py-0.5">
										{s.shortLabelRu}
									</div>
								</DenteButton>
							))}
						</div>
					</div>
				)}
			</main>

			{/* Фиксированная нижняя панель Apple HIG (Natural Thumb Zone) */}
			<div className="fixed bottom-0 inset-x-0 p-4 pb-[max(16px,env(safe-area-inset-bottom))] bg-[var(--paper)]/95 backdrop-blur-md border-t border-[var(--line)] shadow-lg z-40">
				<DenteButton
					type="button"
					variant="primary"
					size="lg"
					fullWidth
					onClick={triggerCamera}
					loading={isUploading}
					leftIcon={<Camera size={22} />}
					className="min-h-[52px] h-14 rounded-2xl font-bold text-base shadow-md"
					data-testid="btn-mobile-take-photo"
				>
					{isUploading
						? "Сжатие и отправка..."
						: uploadedSlots[selectedSlotId]
							? "Переснять ракурс"
							: `Снять «${activeSlot.shortLabelRu}»`}
				</DenteButton>
			</div>
		</div>
	);
};

export default MobilePhotoUploadPage;
