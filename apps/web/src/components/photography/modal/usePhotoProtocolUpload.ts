import React, { useState, useRef, useEffect, useCallback } from 'react';
import { generateUuidV7, photoTriageResultSchema } from '@dental/shared';
import { PhotoProtocolPreset, PhotoSlotRecord, EXPRESS_6_SLOT_PROTOCOL, getPresetById } from '../photoGridPresets';
import { compressChairsidePhotoToBlobUrl } from '../chairsidePhotoCompressor';
import { showToast } from '../../GlobalToast';
import { isPlainRecord, readApiErrorMessage, unwrapApiEnvelope } from '../../../lib/apiResponseHandler';
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from '../../../lib/denteRequestHeaders';
import { clientLogger } from '../../../services/logging/clientLogger';
import { emitClinicEvent } from "../../../lib/clinicEventBus";

function extractPhotoSlotsRecord(rawSlots: unknown): Record<string, PhotoSlotRecord> {
	if (!isPlainRecord(rawSlots)) return {};
	const result: Record<string, PhotoSlotRecord> = {};
	for (const [key, val] of Object.entries(rawSlots)) {
		if (!isPlainRecord(val)) continue;
		const slotId = typeof val.slotId === 'string' ? val.slotId : key;
		result[key] = {
			slotId,
			...(typeof val.imageUrl === 'string' ? { imageUrl: val.imageUrl } : {}),
			...(typeof val.previewUrl === 'string' ? { previewUrl: val.previewUrl } : {}),
			...(typeof val.isUploading === 'boolean' ? { isUploading: val.isUploading } : {}),
			...(typeof val.storagePath === 'string' ? { storagePath: val.storagePath } : {}),
			...(typeof val.uploadedAt === 'string' ? { uploadedAt: val.uploadedAt } : {}),
			...(typeof val.toothCode === 'string' || typeof val.toothCode === 'number'
				? { toothCode: val.toothCode }
				: {}),
			...(typeof val.notes === 'string' ? { notes: val.notes } : {}),
			...(() => {
				const parsedTriage = photoTriageResultSchema.safeParse(val.triage);
				return parsedTriage.success ? { triage: parsedTriage.data } : {};
			})(),
		};
	}
	return result;
}

export interface UsePhotoProtocolUploadProps {
	patientId?: string | undefined;
	visitId?: string | undefined;
	toothCode?: string | number | undefined;
	initialSlots?: Record<string, PhotoSlotRecord> | undefined;
	initialPresetId?: string | undefined;
	onSaveProtocol?: ((slots: Record<string, PhotoSlotRecord>, presetId: string) => void) | undefined;
	onClose: () => void;
}

export function usePhotoProtocolUpload(
	props: UsePhotoProtocolUploadProps,
	externalBlobUrlsRef?: React.MutableRefObject<Set<string>>,
) {
	const {
		patientId,
		visitId,
		toothCode,
		initialSlots = {},
		initialPresetId,
		onSaveProtocol,
		onClose,
	} = props;

	const [activePreset, setActivePreset] = useState<PhotoProtocolPreset>(() =>
		initialPresetId ? getPresetById(initialPresetId) : EXPRESS_6_SLOT_PROTOCOL,
	);
	const [slotsData, setSlotsData] = useState<Record<string, PhotoSlotRecord>>(() => {
		if (!toothCode) return initialSlots;
		const seeded: Record<string, PhotoSlotRecord> = { ...initialSlots };
		for (const [k, v] of Object.entries(seeded)) if (!v.toothCode) seeded[k] = { ...v, toothCode };
		return seeded;
	});
	const [isSaving, setIsSaving] = useState(false);
	const [uploadingSlotIds, setUploadingSlotIds] = useState<Set<string>>(new Set());
	const [activeViewMode, setActiveViewMode] = useState<'grid' | 'comparison' | 'export' | 'dsd'>('grid');
	const [activeFilter, setActiveFilter] = useState<'all' | 'extraoral' | 'intraoral'>('all');
	const [selectedSlotForEdit, setSelectedSlotForEdit] = useState<string | null>(null);
	const [dragOverSlotId, setDragOverSlotId] = useState<string | null>(null);
	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const currentSlotRef = useRef<string | null>(null);
	const triageGenerationRef = useRef<Map<string, number>>(new Map());
	const triageAbortControllersRef = useRef<Map<string, AbortController>>(new Map());
	const fallbackBlobUrlsRef = useRef<Set<string>>(new Set());
	const createdBlobUrlsRef = externalBlobUrlsRef || fallbackBlobUrlsRef;

	// Сброс состояния слотов при переключении пациента для исключения кросс-пациентной утечки (Мандат 8aq, D-9)
	useEffect(() => {
		setSlotsData(initialSlots || {});
	}, [patientId]);

	// Гидратация сохраненного фотопротокола из PostgreSQL 18 через Fastify API (Мандат 8aq / PHO-03)
	useEffect(() => {
		if (!patientId || Object.keys(initialSlots).length > 0) return;
		let isCancelled = false;

		const fetchSavedProtocol = async () => {
			try {
				const res = await fetch(`/api/patients/${patientId}/photo-protocol`, {
					headers: denteClinicalReadHeaders(),
				});
				if (!res.ok) {
					clientLogger.warn('Failed to fetch saved photo protocol', { status: res.status, patientId }, { module: 'usePhotoProtocolUpload' });
					return;
				}
				const rawJson: unknown = await res.json();
				const payload = unwrapApiEnvelope(rawJson);
				if (isCancelled || !isPlainRecord(payload) || !isPlainRecord(payload.protocol)) return;

				const loadedSlots = extractPhotoSlotsRecord(payload.protocol.slots);
				setSlotsData(loadedSlots);

				if (typeof payload.protocol.presetId === 'string' && payload.protocol.presetId && !initialPresetId) {
					setActivePreset(getPresetById(payload.protocol.presetId));
				}
			} catch (err) {
				clientLogger.warn('Network issue fetching photo protocol, trying local cache', err, { module: 'usePhotoProtocolUpload' });
				// В офлайн-режиме мягко пробуем localStorage
				try {
					const cached = localStorage.getItem(`dente_photo_protocol_${patientId}`);
					if (cached && !isCancelled) {
						const parsed: unknown = JSON.parse(cached);
						if (isPlainRecord(parsed)) {
							if (parsed.slots) setSlotsData(extractPhotoSlotsRecord(parsed.slots));
							if (typeof parsed.presetId === 'string' && parsed.presetId && !initialPresetId) {
								setActivePreset(getPresetById(parsed.presetId));
							}
						}
					}
				} catch (cacheErr: unknown) {
					clientLogger.warn('Failed to read cached photo protocol from localStorage', cacheErr, { module: 'usePhotoProtocolUpload' });
				}
			}
		};

		void fetchSavedProtocol();
		return () => {
			isCancelled = true;
		};
	}, [patientId, initialSlots, initialPresetId]);

	useEffect(() => () => {
		for (const ctrl of triageAbortControllersRef.current.values()) {
			ctrl.abort();
		}
		triageAbortControllersRef.current.clear();
		if (!externalBlobUrlsRef) {
			createdBlobUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
			createdBlobUrlsRef.current.clear();
		}
	}, [externalBlobUrlsRef, createdBlobUrlsRef]);

	const updateSlotRecord = useCallback((slotId: string, updates: Partial<PhotoSlotRecord>) => {
		setSlotsData((prev) => ({
			...prev,
			[slotId]: { ...(prev[slotId] || { slotId, ...(toothCode ? { toothCode } : {}) }), ...updates },
		}));
	}, [toothCode]);

	const uploadPhotoToBackend = useCallback(async (slotId: string, blob: Blob, rawFilename: string) => {
		if (!visitId && !patientId) {
			// Офлайн-буфер кабинета для снимков без активного пациента (Дефект 3 / Мандат 8e)
			try {
				const reader = new FileReader();
				reader.onloadend = () => {
					if (typeof reader.result === 'string') {
						const draftKey = `dente_unassigned_photo_${slotId}_${Date.now()}`;
						localStorage.setItem(draftKey, reader.result);
					}
				};
				reader.readAsDataURL(blob);
			} catch (storageErr) {
				clientLogger.debug('Не удалось сохранить временный снимок фотопротокола в localStorage', storageErr, { module: 'usePhotoProtocolUpload' });
			}
			return null;
		}
		try {
			const url = visitId ? `/api/files/visits/${visitId}/attachments` : `/api/files/patients/${patientId}/attachments`;
			const fd = new FormData();
			fd.append('file', blob, rawFilename.endsWith('.webp') ? rawFilename : `${rawFilename}.webp`);
			const res = await fetch(url, {
				method: 'POST',
				headers: denteClinicalMutationHeaders({
					'Idempotency-Key': generateUuidV7(),
				}),
				body: fd,
			});
			if (!res.ok) {
				const errMsg = await readApiErrorMessage(res, 'Ошибка загрузки снимка на сервер');
				clientLogger.warn('Photo attachment upload HTTP error', { status: res.status, slotId, errMsg }, { module: 'usePhotoProtocolUpload' });
				showToast(errMsg, 'warning');
				return null;
			}
			const rawUploadJson: unknown = await res.json();
			const uploadPayload = unwrapApiEnvelope(rawUploadJson);
			if (isPlainRecord(uploadPayload) && isPlainRecord(uploadPayload.file) && typeof uploadPayload.file.url === 'string') {
				return uploadPayload.file.url;
			}
			return null;
		} catch (uploadErr: unknown) {
			clientLogger.warn('Photo attachment upload failed', uploadErr, { module: 'usePhotoProtocolUpload', slotId });
			showToast('Не удалось загрузить фото на сервер — снимок сохранён локально', 'warning');
			return null;
		}
	}, [visitId, patientId]);

	const triggerBackgroundPhotoTriage = useCallback(
		(slotId: string, blob: Blob) => {
			if (!patientId) return;
			const prevCtrl = triageAbortControllersRef.current.get(slotId);
			if (prevCtrl) prevCtrl.abort();
			const controller = new AbortController();
			triageAbortControllersRef.current.set(slotId, controller);

			const nextGen = (triageGenerationRef.current.get(slotId) ?? 0) + 1;
			triageGenerationRef.current.set(slotId, nextGen);

			const reader = new FileReader();
			reader.onloadend = () => {
				if (controller.signal.aborted || triageGenerationRef.current.get(slotId) !== nextGen) {
					return;
				}
				const dataUrl = typeof reader.result === 'string' ? reader.result : '';
				if (!dataUrl) return;
				void fetch('/api/ai/photo-triage/classify', {
					method: 'POST',
					headers: denteClinicalMutationHeaders({
						'Content-Type': 'application/json',
						'Idempotency-Key': generateUuidV7(),
					}),
					body: JSON.stringify({
						attachmentId: generateUuidV7(),
						patientId,
						currentSlotId: slotId,
						mimeType: blob.type || 'image/webp',
						imageBase64: dataUrl,
					}),
					signal: controller.signal,
				})
					.then(async (res) => {
						if (!res.ok) return;
						if (controller.signal.aborted || triageGenerationRef.current.get(slotId) !== nextGen) {
							return;
						}
						const raw: unknown = await res.json();
						const unwrapped = unwrapApiEnvelope(raw);
						const candidate =
							isPlainRecord(unwrapped) && 'triage' in unwrapped
								? unwrapped.triage
								: unwrapped;
						const parsed = photoTriageResultSchema.safeParse(candidate);
						if (parsed.success && triageGenerationRef.current.get(slotId) === nextGen) {
							updateSlotRecord(slotId, { triage: parsed.data });
						}
					})
					.catch((triageErr: unknown) => {
						if (controller.signal.aborted) return;
						clientLogger.debug(
							'Background photo quality check skipped without blocking save',
							triageErr,
							{ module: 'usePhotoProtocolUpload', slotId },
						);
					});
			};
			reader.readAsDataURL(blob);
		},
		[patientId, updateSlotRecord],
	);

	const handleUpload = async (slotId: string, file: File) => {
		try {
			setUploadingSlotIds((prev) => new Set(prev).add(slotId));
			let comp: Awaited<ReturnType<typeof compressChairsidePhotoToBlobUrl>> | null = null;
			try {
				comp = await compressChairsidePhotoToBlobUrl(file, { maxDimension: 1920, quality: 0.85 });
			} catch (compressErr: unknown) {
				clientLogger.warn('Photo compression failed, falling back to original file', compressErr, { module: 'usePhotoProtocolUpload', slotId });
			}
			const blobUrl = comp ? comp.blobUrl : URL.createObjectURL(file);
			createdBlobUrlsRef.current.add(blobUrl);

			// Дефект 1: previewUrl для быстрого рендеринга в UI, но НЕ imageUrl, чтобы blob: не улетел в базу данных
			updateSlotRecord(slotId, {
				previewUrl: blobUrl,
				isUploading: true,
				triage: undefined,
				uploadedAt: new Date().toISOString(),
				...(toothCode ? { toothCode } : {}),
			});

			const uploadBlob = comp ? comp.blob : file;
			triggerBackgroundPhotoTriage(slotId, uploadBlob);
			const serverUrl = await uploadPhotoToBackend(slotId, uploadBlob, file.name);

			if (serverUrl) {
				updateSlotRecord(slotId, {
					imageUrl: serverUrl,
					isUploading: false,
				});
			} else {
				// В офлайн-режиме или при сохранении без пациента отмечаем завершение загрузки
				updateSlotRecord(slotId, {
					isUploading: false,
				});
				if (!patientId && !visitId) {
					showToast('Снимок сохранён во временный буфер кабинета (нет активного пациента)', 'info');
				}
			}
		} catch (err) {
			clientLogger.error('Upload error', err, { module: 'usePhotoProtocolUpload' });
			showToast('Ошибка при обработке изображения. Попробуйте другой формат.', 'error');
			updateSlotRecord(slotId, { isUploading: false });
		} finally {
			setUploadingSlotIds((prev) => {
				const next = new Set(prev);
				next.delete(slotId);
				return next;
			});
		}
	};

	const handleSaveProtocol = useCallback(async () => {
		// Очистка от временных blob: URL и служебных полей перед отправкой в PostgreSQL 18 (Дефект 1 / Мандат 8aq)
		const sanitizedSlots: Record<string, PhotoSlotRecord> = {};
		for (const [key, slot] of Object.entries(slotsData)) {
			const slotCopy: PhotoSlotRecord = { ...slot };
			delete slotCopy.previewUrl;
			delete slotCopy.isUploading;
			if (slotCopy.imageUrl && slotCopy.imageUrl.startsWith('blob:')) {
				delete slotCopy.imageUrl;
			}
			sanitizedSlots[key] = slotCopy;
		}

		setIsSaving(true);
		let persistedInDb = false;

		// 1. Персистентность в PostgreSQL 18 через Fastify API (Мандат 8aq / PHO-03)
		if (patientId) {
			try {
				const res = await fetch(`/api/patients/${patientId}/photo-protocol`, {
					method: 'POST',
					headers: {
						...denteClinicalMutationHeaders(),
						'Content-Type': 'application/json',
						'Idempotency-Key': generateUuidV7(),
					},
					body: JSON.stringify({
						presetId: activePreset.id,
						slots: sanitizedSlots,
						visitId: visitId || null,
						stage: 'before',
					}),
				});
				if (res.ok) {
					persistedInDb = true;
				} else {
					clientLogger.warn('Failed to save photo protocol to Fastify API', { status: res.status, patientId }, { module: 'usePhotoProtocolUpload' });
				}
			} catch (e) {
				clientLogger.warn('Network issue saving photo protocol to Fastify API, falling back to local cache', e, { module: 'usePhotoProtocolUpload' });
			}
		}

		// 2. Офлайн-бэкап и события для совместимости call sites
		try {
			localStorage.setItem(`dente_photo_protocol_${patientId || 'chairside'}`, JSON.stringify({
				presetId: activePreset.id,
				slots: sanitizedSlots,
				savedAt: new Date().toISOString(),
				persistedInDb,
			}));
			emitClinicEvent("photo-protocol:saved", { patientId, visitId, slots: sanitizedSlots, presetId: activePreset.id, persistedInDb });
		} catch (e) {
			clientLogger.warn('Failed to persist photo protocol to localStorage', e, { module: 'usePhotoProtocolUpload' });
		}

		if (onSaveProtocol) {
			onSaveProtocol(sanitizedSlots, activePreset.id);
		}

		setIsSaving(false);
		showToast(
			persistedInDb
				? 'Клинический фотопротокол сохранён в базе данных'
				: patientId
					? 'Фотопротокол сохранён локально (ошибка синхронизации с сервером)'
					: 'Фотопротокол сохранён локально',
			persistedInDb || !patientId ? 'success' : 'warning',
			3000,
		);
		onClose();
	}, [onSaveProtocol, slotsData, activePreset.id, patientId, visitId, onClose]);

	return {
		activePreset,
		setActivePreset,
		slotsData,
		setSlotsData,
		isSaving,
		hasActiveUploads: uploadingSlotIds.size > 0,
		uploadingSlotIds,
		activeViewMode,
		setActiveViewMode,
		activeFilter,
		setActiveFilter,
		selectedSlotForEdit,
		setSelectedSlotForEdit,
		dragOverSlotId,
		setDragOverSlotId,
		fileInputRef,
		currentSlotRef,
		createdBlobUrlsRef,
		updateSlotRecord,
		uploadPhotoToBackend,
		handleUpload,
		handleSaveProtocol,
	};
}
