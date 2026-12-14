import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HttpResponseError, isPlainRecord } from "../../../lib/apiResponseHandler";
import { fetchAuthedApiFileObjectUrl } from "../../../lib/authedApiFile";
import { requestFailureCause } from "../../../lib/panelStateText";
import {
	fetchVisitAttachmentsApi,
	uploadVisitAttachmentApi,
} from "../../../services/visitApi";
import { logger } from "../../../utils/logger";
import { showToast } from "../../GlobalToast";
import { compressChairsidePhoto } from "../../photography/chairsidePhotoCompressor";
import { useClipboardPhotoPaste } from "../../photography/useClipboardPhotoPaste";
import type {
	Attachment,
	AttachmentsLoadState,
	DiaryPrintPhoto,
	UseVisitDiaryPhotoUploadOptions,
} from "./photoUploadTypes";
import { savePhotoOfflineDraft } from "./savePhotoOfflineDraft";
import { onClinicEvent } from "../../../lib/clinicEventBus";

export type {
	Attachment,
	AttachmentsLoadState,
	DiaryPrintPhoto,
	UseVisitDiaryPhotoUploadOptions,
};

export function useVisitDiaryPhotoUploadState({
	visitId,
	diaryId,
	isLocked,
	onPrintPhotosChange,
}: UseVisitDiaryPhotoUploadOptions) {
	const [attachments, setAttachments] = useState<Attachment[]>([]);
	const [isUploading, setIsUploading] = useState(false);
	const [isCameraModalOpen, setIsCameraModalOpen] = useState(false);
	const [isBeforeAfterOpen, setIsBeforeAfterOpen] = useState(false);
	const [zoomPhoto, setZoomPhoto] = useState<{
		id: string;
		url: string;
		name: string;
	} | null>(null);
	const [loadState, setLoadState] = useState<AttachmentsLoadState>({
		phase: "loading",
	});
	const [selectedPrintIds, setSelectedPrintIds] = useState<Set<string>>(
		new Set(),
	);
	const [photoObjectUrls, setPhotoObjectUrls] = useState<
		Record<string, string>
	>({});
	const [unreadablePhotoIds, setUnreadablePhotoIds] = useState<
		readonly string[]
	>([]);

	const createdPhotoObjectUrls = useRef<Map<string, string>>(new Map());
	const onPrintPhotosChangeRef = useRef(onPrintPhotosChange);
	useEffect(() => {
		onPrintPhotosChangeRef.current = onPrintPhotosChange;
	});

	const fetchAttachments = useCallback(
		async (signal?: AbortSignal) => {
			if (!visitId) {
				setLoadState({ phase: "empty" });
				return;
			}
			setLoadState({ phase: "loading" });
			let status: number | null = null;
			try {
				const rawFiles = await fetchVisitAttachmentsApi(visitId, signal ? { signal } : undefined);
				const files = rawFiles.filter(
					(item): item is Attachment =>
						isPlainRecord(item) && typeof item.id === "string",
				);
				setAttachments(files);
				setSelectedPrintIds(new Set(files.map((f) => f.id)));
				setLoadState(
					files.length === 0 ? { phase: "empty" } : { phase: "ready" },
				);
			} catch (err) {
				if (
					signal?.aborted ||
					(err instanceof DOMException && err.name === "AbortError")
				)
					return;
				if (err instanceof HttpResponseError) {
					status = err.status;
				}
				setLoadState({ phase: "failed", status });
			}
		},
		[visitId],
	);

	useEffect(() => {
		setAttachments([]);
		setPhotoObjectUrls({});
		setUnreadablePhotoIds([]);
		setSelectedPrintIds(new Set());
		const controller = new AbortController();
		void fetchAttachments(controller.signal);

		return () => {
			controller.abort();
			for (const objectUrl of createdPhotoObjectUrls.current.values()) {
				URL.revokeObjectURL(objectUrl);
			}
			createdPhotoObjectUrls.current = new Map();
			onPrintPhotosChangeRef.current?.([]);
		};
	}, [fetchAttachments]);

	useEffect(() => {
		if (attachments.length === 0) return;
		let cancelled = false;
		void (async () => {
			for (const att of attachments) {
				if (cancelled) return;
				if (createdPhotoObjectUrls.current.has(att.id)) continue;
				try {
					const objectUrl = await fetchAuthedApiFileObjectUrl(att.url);
					if (cancelled) {
						URL.revokeObjectURL(objectUrl);
						return;
					}
					createdPhotoObjectUrls.current.set(att.id, objectUrl);
					setPhotoObjectUrls((prev) => ({ ...prev, [att.id]: objectUrl }));
				} catch (photoErr: unknown) {
					if (cancelled) return;
					logger.warn("[useVisitDiaryPhotoUploadState] Не удалось загрузить фото для предпросмотра", { photoId: att.id, photoErr });
					setUnreadablePhotoIds((prev) =>
						prev.includes(att.id) ? prev : [...prev, att.id],
					);
				}
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [attachments]);

	useEffect(() => {
		if (!onPrintPhotosChangeRef.current) return;
		const ready: DiaryPrintPhoto[] = [];
		for (const att of attachments) {
			if (!selectedPrintIds.has(att.id)) continue;
			const objectUrl = photoObjectUrls[att.id];
			if (objectUrl && !unreadablePhotoIds.includes(att.id)) {
				ready.push({ id: att.id, name: att.name || "снимок", objectUrl });
			}
		}
		onPrintPhotosChangeRef.current(ready);
	}, [attachments, photoObjectUrls, unreadablePhotoIds, selectedPrintIds]);

	const uploadBlobAttachment = useCallback(
		async (compressedBlob: Blob, fileName?: string, toothNumber?: string | number) => {
			if (isLocked) {
				showToast("Дневник уже подписан", "info");
				return;
			}

			setIsUploading(true);
			try {
				const formData = new FormData();
				const targetFileName = toothNumber
					? `tooth-${toothNumber}-${fileName || "photo.webp"}`
					: (fileName || "photo.webp");
				formData.append("file", compressedBlob, targetFileName);
				formData.append("entityType", "diary");
				if (diaryId) {
					formData.append("entityId", diaryId);
				}
				if (toothNumber !== undefined && toothNumber !== null && String(toothNumber).trim()) {
					formData.append("toothNumber", String(toothNumber).trim());
				}
				let rawFile: unknown = null;
				try {
					rawFile = await uploadVisitAttachmentApi(visitId, formData);
				} catch (uploadErr) {
					if (uploadErr instanceof HttpResponseError) {
						logger.error(`[diary photo upload] ${uploadErr.status} ${uploadErr.message}`);
						void savePhotoOfflineDraft(compressedBlob, diaryId || "visit_direct", visitId);
						showToast(
							`Снимок не загружен: ${requestFailureCause(uploadErr.status)}. Повторите загрузку.`,
							"error",
							14000,
						);
						return;
					}
					throw uploadErr;
				}
				const uploaded: Attachment | undefined =
					isPlainRecord(rawFile) &&
					typeof rawFile.id === "string" &&
					typeof rawFile.url === "string" &&
					typeof rawFile.name === "string"
						? { id: rawFile.id, url: rawFile.url, name: rawFile.name }
						: undefined;
				if (uploaded) {
					setAttachments((prev) => [...prev, uploaded]);
					setSelectedPrintIds((prev) => new Set(prev).add(uploaded.id));
					setLoadState({ phase: "ready" });
					showToast("Фото сжато в WebP и прикреплено", "success");
				} else {
					showToast(
						"Сервер принял снимок. Нажмите «Повторить» для обновления списка.",
						"info",
						14000,
					);
					void fetchAttachments();
				}
			} catch (err) {
				logger.error("[diary photo upload] network error", err);
				void savePhotoOfflineDraft(compressedBlob, diaryId || "visit_direct", visitId);
				showToast(
					`Снимок не загружен: ${requestFailureCause(null)}. Проверьте сеть.`,
					"error",
					14000,
				);
			} finally {
				setIsUploading(false);
			}
		},
		[diaryId, isLocked, visitId, fetchAttachments],
	);

	useClipboardPhotoPaste({
		enabled: !isLocked,
		onPhotoReceived: uploadBlobAttachment,
	});

	useEffect(() => {
		return onClinicEvent("odontogram:photo-captured", (detail) => {
			if (!detail || typeof detail !== "object") return;
			const file = "file" in detail && detail.file instanceof Blob ? detail.file : null;
			if (!file) return;
			const fileName = "fileName" in detail && typeof detail.fileName === "string" ? detail.fileName : undefined;
			const toothNumber =
				"toothNumber" in detail && (typeof detail.toothNumber === "string" || typeof detail.toothNumber === "number")
					? detail.toothNumber
					: undefined;
			void uploadBlobAttachment(file, fileName, toothNumber);
		});
	}, [uploadBlobAttachment]);

	const uploadSelectedFile = useCallback(
		async (file: File) => {
			if (isLocked) {
				showToast("Дневник уже подписан", "info");
				return;
			}
			setIsUploading(true);
			try {
				const compressedBlob = await compressChairsidePhoto(file, {
					maxDimension: 1920,
					quality: 0.85,
					targetMime: "image/webp",
				});
				const targetName = `${file.name.replace(/\.[^.]+$/, "")}.webp`;
				await uploadBlobAttachment(compressedBlob, targetName);
			} catch (err) {
				logger.error("[handlePhotoUpload] compression failed", err);
				showToast(
					"Файл не открылся как изображение. Выберите JPG, PNG, HEIC или WEBP.",
					"error",
					10000,
				);
			} finally {
				setIsUploading(false);
			}
		},
		[isLocked, uploadBlobAttachment],
	);

	const handlePhotoUpload = useCallback(
		async (e: React.ChangeEvent<HTMLInputElement>) => {
			const file = e.target.files?.[0];
			if (!file) return;
			try {
				await uploadSelectedFile(file);
			} finally {
				e.target.value = "";
			}
		},
		[uploadSelectedFile],
	);

	const handleDeletePhoto = useCallback((id: string) => {
		const objUrl = createdPhotoObjectUrls.current.get(id);
		if (objUrl) {
			URL.revokeObjectURL(objUrl);
			createdPhotoObjectUrls.current.delete(id);
		}
		setAttachments((prev) => prev.filter((a) => a.id !== id));
		setPhotoObjectUrls((prev) => {
			const next = { ...prev };
			delete next[id];
			return next;
		});
		setSelectedPrintIds((prev) => {
			const next = new Set(prev);
			next.delete(id);
			return next;
		});
		setUnreadablePhotoIds((prev) =>
			prev.filter((unreadableId) => unreadableId !== id),
		);
		showToast("Снимок удален из списка дневника", "info");
	}, []);

	const togglePrintSelection = useCallback((id: string) => {
		setSelectedPrintIds((prev) => {
			const next = new Set(prev);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	}, []);

	const splitterPhotos = useMemo(() => {
		return attachments.map((att) => ({
			id: att.id,
			url: photoObjectUrls[att.id] || att.url,
			name: att.name,
		}));
	}, [attachments, photoObjectUrls]);

	return {
		attachments,
		isUploading,
		isCameraModalOpen,
		setIsCameraModalOpen,
		isBeforeAfterOpen,
		setIsBeforeAfterOpen,
		zoomPhoto,
		setZoomPhoto,
		loadState,
		selectedPrintIds,
		photoObjectUrls,
		unreadablePhotoIds,
		reloadAttachments: () => void fetchAttachments(),
		uploadBlobAttachment,
		uploadSelectedFile,
		handlePhotoUpload,
		handleDeletePhoto,
		togglePrintSelection,
		splitterPhotos,
	};
}
