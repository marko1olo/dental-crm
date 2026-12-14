/**
 * DsdAestheticStudioModal.tsx — Каноническое модальное окно цифрового дизайна улыбки (DSD)
 * и эстетического анализа Wheeler 2.5D (Мандаты 8e, 8aq, 8ar, 8s, PHO-02).
 *
 * Особенности:
 * - Сквозная интеграция с реальными портретными фото пациента (анфас с улыбкой, в покое)
 * - Расчёт золотых пропорций Wheeler (1.618 : 1.0 : 0.618) и калибровка масштаба в миллиметрах
 * - Полная гидратация состояния без амнезии (localStorage + бэкенд)
 * - Память: WebP-сжатие до 1920x1080 и немедленный revokeObjectURL при смене фото (PHO-04)
 * - Сенсорные тач-мишени >= 44x44px по Apple HIG
 * - Ровно 1 Primary CTA (#0d9488), никогда не disabled (Мандат 8e)
 */

import React, { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { clientLogger } from '../../../services/logging/clientLogger';
import type { DsdAnalysisData } from '@dental/shared';
import {
	DsdCanvasOverlay,
	type DsdCanvasGuideFlags,
	type DsdFacialLandmarks,
	type DsdCalibrationState,
} from './DsdCanvasOverlay';
import { DsdMetricsSidebar } from './DsdMetricsSidebar';
import { DsdStudioHeader } from './DsdStudioHeader';
import { DsdEmptyState } from './DsdEmptyState';
import { showToast } from '../../GlobalToast';
import { compressChairsidePhotoToBlobUrl } from '../chairsidePhotoCompressor';
import { DenteButton } from '../../ui/DenteButton';
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { useModalOrchestratorStore } from "../../../store/modalOrchestratorStore";
import { uploadPhotographyAttachmentApi } from "../../../services/photographyApi";
import { openPhotoFilePicker } from "../photoFilePicker";
import {
	loadDsdLandmarksFromServer,
	persistDsdLandmarksToServerOrOutbox,
} from "./dsdServerSync";

// Канонический экспорт константы фото-слота (без карикатурных моков)
export const DEFAULT_CLINICAL_SMILE_PHOTO = '';

export interface DsdPatientPhotoOption {
	id: string;
	url: string;
	label?: string;
}

export interface DsdAestheticStudioModalProps {
	isOpen: boolean;
	onClose: () => void;
	patientId?: string | undefined;
	patientName?: string | undefined;
	doctorName?: string | undefined;
	clinicName?: string | undefined;
	visitId?: string | undefined;
	initialPhotoUrl?: string | undefined;
	patientPhotos?: DsdPatientPhotoOption[] | undefined;
	slotId?: string | undefined;
	initialLandmarks?: Partial<DsdFacialLandmarks> | undefined;
	initialCalibration?: Partial<DsdCalibrationState> | undefined;
	onApplySuccess?: ((analysis: Partial<DsdAnalysisData>) => void) | undefined;
}

export const DEFAULT_DSD_LANDMARKS: DsdFacialLandmarks = {
	leftPupil: { x: 340, y: 380 },
	rightPupil: { x: 660, y: 380 },
	midlineTop: { x: 500, y: 150 },
	midlineBottom: { x: 500, y: 850 },
	commissureLeft: { x: 280, y: 620 },
	commissureRight: { x: 720, y: 620 },
	smileArcCenter: { x: 500, y: 690 },
	incisalCenter: { x: 500, y: 670 },
	teethArchOrigin: { x: 500, y: 580 },
	teethArchWidth: 380,
	teethArchHeight: 110,
};

export const DEFAULT_DSD_CALIBRATION: DsdCalibrationState = {
	p1: { x: 450, y: 540 },
	p2: { x: 550, y: 540 },
	knownMm: 10,
};

export const INTRAORAL_DSD_LANDMARKS: DsdFacialLandmarks = {
	...DEFAULT_DSD_LANDMARKS,
	midlineTop: { x: 500, y: 150 },
	midlineBottom: { x: 500, y: 840 },
	commissureLeft: { x: 200, y: 455 },
	commissureRight: { x: 800, y: 455 },
	smileArcCenter: { x: 500, y: 500 },
	incisalCenter: { x: 500, y: 480 },
	teethArchOrigin: { x: 500, y: 315 },
	teethArchWidth: 440,
	teethArchHeight: 165,
};

export const INTRAORAL_DSD_CALIBRATION: DsdCalibrationState = {
	p1: { x: 430, y: 270 },
	p2: { x: 570, y: 270 },
	knownMm: 10,
};

const DEFAULT_LANDMARKS = DEFAULT_DSD_LANDMARKS;
const DEFAULT_CALIBRATION = DEFAULT_DSD_CALIBRATION;

export const DsdAestheticStudioModal: React.FC<DsdAestheticStudioModalProps> = ({
	isOpen,
	onClose,
	patientId = 'chairside',
	patientName = 'Пациент',
	doctorName = 'Лечащий врач',
	visitId,
	initialPhotoUrl,
	patientPhotos = [],
	slotId = 'portrait_smile',
	initialLandmarks,
	initialCalibration,
	onApplySuccess,
}) => {
	// Доступные фото пациента
	const effectivePhotos = useMemo<DsdPatientPhotoOption[]>(() => {
		const list: DsdPatientPhotoOption[] = [];
		if (initialPhotoUrl) {
			list.push({ id: 'initial_photo', url: initialPhotoUrl, label: 'Выбранный снимок' });
		}
		for (const p of patientPhotos) {
			if (!list.some((existing) => existing.url === p.url)) {
				list.push(p);
			}
		}
		return list;
	}, [initialPhotoUrl, patientPhotos]);

	const [activePhotoUrl, setActivePhotoUrl] = useState<string>(
		() => initialPhotoUrl || effectivePhotos[0]?.url || '',
	);

	useEffect(() => {
		if (initialPhotoUrl) {
			setActivePhotoUrl(initialPhotoUrl);
		} else if (effectivePhotos.length > 0 && !activePhotoUrl) {
			const firstPhoto = effectivePhotos[0];
			if (firstPhoto) setActivePhotoUrl(firstPhoto.url);
		}
	}, [initialPhotoUrl, effectivePhotos, activePhotoUrl]);

	const [rotationDegrees, setRotationDegrees] = useState<number>(0);
	const [activeMobileTab, setActiveMobileTab] = useState<'canvas' | 'metrics'>('canvas');
	const createdBlobUrlsRef = useRef<Set<string>>(new Set());
	const pendingBlobFilesRef = useRef<Map<string, { blob: Blob; fileName: string }>>(new Map());

	// Zero-Leak Draft Reset: очищаем временный черновик и blob-URL при смене пациента или закрытии (Мандат 8bn/8zq)
	useEffect(() => {
		if (!isOpen) {
			setActivePhotoUrl(initialPhotoUrl || effectivePhotos[0]?.url || '');
			setRotationDegrees(0);
			setActiveMobileTab('canvas');
			for (const url of createdBlobUrlsRef.current) {
				URL.revokeObjectURL(url);
			}
			createdBlobUrlsRef.current.clear();
			pendingBlobFilesRef.current.clear();
		}
	}, [isOpen, patientId, initialPhotoUrl, effectivePhotos]);

	// Очистка выделенной памяти Blob URL при размонтировании (ликвидация утечек PHO-04)
	useEffect(() => {
		const blobSet = createdBlobUrlsRef.current;
		return () => {
			for (const url of blobSet) {
				URL.revokeObjectURL(url);
			}
			blobSet.clear();
		};
	}, []);

	const isIntraoralSource = useMemo(() => {
		if (slotId && slotId !== 'portrait_smile' && slotId !== 'portrait_rest') return true;
		const activeOpt = effectivePhotos.find((p) => p.url === activePhotoUrl);
		return Boolean(activeOpt && /(intraoral|окклюз|прикус|боков)/i.test(`${activeOpt.id} ${activeOpt.label ?? ''}`));
	}, [slotId, effectivePhotos, activePhotoUrl]);

	// Переключатели направляющих
	const [guides, setGuides] = useState<DsdCanvasGuideFlags>({
		bipupillary: !isIntraoralSource,
		midline: true,
		smileArc: true,
		goldenRatio: true,
		calibration: true,
	});

	// Гидратация состояния: серверный фотопротокол -> initialLandmarks -> дефолт
	const [landmarks, setLandmarks] = useState<DsdFacialLandmarks>(() => ({
		...(isIntraoralSource ? INTRAORAL_DSD_LANDMARKS : DEFAULT_LANDMARKS),
		...initialLandmarks,
	}));

	// Калибровочная линейка (10 мм)
	const [calibration, setCalibration] = useState<DsdCalibrationState>(() => ({
		...(isIntraoralSource ? INTRAORAL_DSD_CALIBRATION : DEFAULT_CALIBRATION),
		...initialCalibration,
	}));

	const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const activePhotoUrlRef = useRef<string>(activePhotoUrl);
	activePhotoUrlRef.current = activePhotoUrl;

	useEffect(() => {
		if (!isOpen || !patientId) return;
		const controller = new AbortController();
		void loadDsdLandmarksFromServer(patientId, slotId, controller.signal).then((hydrated) => {
			if (!hydrated || controller.signal.aborted) return;
			if (hydrated.landmarks) {
				setLandmarks((prev) => ({ ...prev, ...hydrated.landmarks }));
			}
			if (hydrated.calibration) {
				setCalibration((prev) => ({ ...prev, ...hydrated.calibration }));
			}
		});
		return () => {
			controller.abort();
		};
	}, [isOpen, patientId, slotId]);

	const scheduleServerSave = useCallback(
		(nextLandmarks: DsdFacialLandmarks, nextCalib: DsdCalibrationState) => {
			if (autoSaveTimerRef.current) {
				clearTimeout(autoSaveTimerRef.current);
			}
			autoSaveTimerRef.current = setTimeout(() => {
				void persistDsdLandmarksToServerOrOutbox({
					patientId,
					slotId,
					photoUrl: activePhotoUrlRef.current,
					landmarks: nextLandmarks,
					calibration: nextCalib,
				});
			}, 600);
		},
		[patientId, slotId],
	);

	useEffect(() => {
		return () => {
			if (autoSaveTimerRef.current) {
				clearTimeout(autoSaveTimerRef.current);
			}
		};
	}, []);

	const handleLandmarksChange = useCallback(
		(nextLandmarks: DsdFacialLandmarks) => {
			setLandmarks(nextLandmarks);
			scheduleServerSave(nextLandmarks, calibration);
		},
		[calibration, scheduleServerSave],
	);

	const handleCalibrationChange = useCallback(
		(nextCalib: DsdCalibrationState) => {
			setCalibration(nextCalib);
			scheduleServerSave(landmarks, nextCalib);
		},
		[landmarks, scheduleServerSave],
	);

	const handleToggleGuide = useCallback((key: keyof DsdCanvasGuideFlags) => {
		setGuides((prev) => ({ ...prev, [key]: !prev[key] }));
	}, []);

	const handleRotatePhoto = useCallback((delta: number) => {
		setRotationDegrees((prev) => (prev + delta) % 360);
	}, []);

	// Автовыравнивание горизонта фото по зрачкам
	const handleAutoLevel = useCallback(() => {
		const dx = landmarks.rightPupil.x - landmarks.leftPupil.x;
		const dy = landmarks.rightPupil.y - landmarks.leftPupil.y;
		const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
		setRotationDegrees(-angle);
		showToast(`Горизонт фото выровнен по зрачковой линии (${(-angle).toFixed(1)}°)`, 'success');
	}, [landmarks.leftPupil, landmarks.rightPupil]);

	// Сброс ориентиров к эстетической норме
	const handleResetToNorm = useCallback(() => {
		const nextLandmarks = isIntraoralSource ? INTRAORAL_DSD_LANDMARKS : DEFAULT_LANDMARKS;
		const nextCalibration = isIntraoralSource ? INTRAORAL_DSD_CALIBRATION : DEFAULT_CALIBRATION;
		setLandmarks(nextLandmarks);
		setCalibration(nextCalibration);
		setRotationDegrees(0);
		scheduleServerSave(nextLandmarks, nextCalibration);
		showToast('Направляющие DSD возвращены к канонической норме Wheeler', 'info');
	}, [isIntraoralSource, scheduleServerSave]);

	// Загрузка собственного фото пациента с WebP сжатием до 1920x1080 (PHO-04)
	const handleSelectedFile = useCallback(async (file: File) => {
		try {
			let comp: { blobUrl: string; blob: Blob } | null = null;
			try {
				comp = await compressChairsidePhotoToBlobUrl(file, {
					maxDimension: 1920,
					quality: 0.85,
					targetMime: 'image/webp',
				});
			} catch (compressErr) {
				clientLogger.warn('WebP compression skipped, using original file', compressErr, {
					module: 'DsdAestheticStudioModal',
				});
			}

			const blobUrl = comp ? comp.blobUrl : URL.createObjectURL(file);
			const uploadBlob = comp ? comp.blob : file;
			const uploadName = file.name.endsWith('.webp') ? file.name : `${file.name}.webp`;
			createdBlobUrlsRef.current.add(blobUrl);
			pendingBlobFilesRef.current.set(blobUrl, { blob: uploadBlob, fileName: uploadName });

			setActivePhotoUrl(blobUrl);
			showToast('Фото пациента сжато в WebP и загружено в студию DSD', 'success');
		} catch (err) {
			clientLogger.error('Upload compression failed', err, { module: 'DsdAestheticStudioModal' });
			const fallbackUrl = URL.createObjectURL(file);
			createdBlobUrlsRef.current.add(fallbackUrl);
			pendingBlobFilesRef.current.set(fallbackUrl, { blob: file, fileName: file.name });
			setActivePhotoUrl(fallbackUrl);
		}
	}, []);

	const triggerPhotoUpload = useCallback(() => {
		openPhotoFilePicker({
			accept: 'image/*',
			multiple: false,
			onFilesSelected: (files) => {
				const file = files[0];
				if (file) void handleSelectedFile(file);
			},
		});
	}, [handleSelectedFile]);

	// Применение к плану лечения и заказ-наряду ЗТЛ (Мандаты 8e, 8k, PHO-02)
	const handleApplyToTreatmentPlanAndLab = useCallback(
		async (analysis: Partial<DsdAnalysisData>) => {
			let persistedPhotoUrl = activePhotoUrl;

			// Загружаем локальный blob-снимок в хранилище файлов до записи DSD в базу данных (запрет blob: в БД)
			if (persistedPhotoUrl.startsWith('blob:') && patientId && patientId !== 'chairside') {
				const pendingFile = pendingBlobFilesRef.current.get(persistedPhotoUrl);
				if (!pendingFile) {
					showToast('Повторно выберите фото для загрузки на сервер', 'error');
					return;
				}
				try {
					const uploadFormData = new FormData();
					uploadFormData.append('file', pendingFile.blob, pendingFile.fileName);
					const uploadedUrl = await uploadPhotographyAttachmentApi({
						visitId,
						patientId,
						formData: uploadFormData,
					});
					persistedPhotoUrl = uploadedUrl;
				} catch (uploadErr: unknown) {
					showToast(
						uploadErr instanceof Error ? uploadErr.message : 'Сетевой сбой при загрузке фото DSD',
						'error',
					);
					return;
				}
			}

			const fullAnalysisPayload: DsdAnalysisData = {
				id: `dsd_${Date.now()}`,
				photoUrl: persistedPhotoUrl,
				slotId,
				calibratedMmPerPx: analysis.calibratedMmPerPx ?? 0.05,
				calibrationDistancePx: analysis.calibrationDistancePx ?? 200,
				calibrationKnownMm: analysis.calibrationKnownMm ?? 10,
				bipupillaryTiltDegrees: analysis.bipupillaryTiltDegrees ?? 0,
				facialMidlineOffsetMm: analysis.facialMidlineOffsetMm ?? 0,
				incisalCantingDegrees: analysis.incisalCantingDegrees ?? 0,
				smileArcCurvature: analysis.smileArcCurvature ?? 'consonant',
				smileArcSymmetryPercent: analysis.smileArcSymmetryPercent ?? 95,
				teethMetrics: analysis.teethMetrics ?? [],
				recommendedMaterial: analysis.recommendedMaterial ?? 'emax_lithium_disilicate',
				recommendedVitaShade: analysis.recommendedVitaShade ?? 'A2',
				translucencyLevel: analysis.translucencyLevel ?? 'HT',
				...(analysis.doctorNotes ? { doctorNotes: analysis.doctorNotes } : {}),
				createdAt: new Date().toISOString(),
			};

			// Сохраняем в кэш пациента для реактивной гидратации
			if (typeof window !== 'undefined') {
				try {
					localStorage.setItem(`dente_dsd_analysis_${patientId}`, JSON.stringify(fullAnalysisPayload));
					if (visitId) {
						localStorage.setItem(`dente_visit_dsd_${visitId}`, JSON.stringify(fullAnalysisPayload));
					}
				} catch (storageErr) {
					clientLogger.warn('Failed caching analysis', storageErr, { module: 'DsdAestheticStudioModal' });
				}
			}

			// 1. Отправляем на бэкенд в фотопротокол пациента (с офлайн-очередью при сбое сети)
			if (patientId && patientId !== 'chairside') {
				const syncRes = await persistDsdLandmarksToServerOrOutbox({
					patientId,
					slotId,
					photoUrl: persistedPhotoUrl,
					landmarks,
					calibration,
					dsdAnalysis: fullAnalysisPayload,
					notes: `DSD анализ: материал ${fullAnalysisPayload.recommendedMaterial}, оттенок ${fullAnalysisPayload.recommendedVitaShade}, дуга ${fullAnalysisPayload.smileArcCurvature}`,
				});
				if (syncRes.mode === 'outbox') {
					showToast('Нет сети — анализ сохранён в очередь и отправится автоматически', 'info');
				}
			}

			// 2. Диспатчим канонические события в CRM (наряд ЗТЛ + план лечения)
			if (typeof window !== 'undefined') {
				const labDetail = {
					patientId,
					patientName,
					doctorName,
					teeth: [13, 12, 11, 21, 22, 23],
					toothFdi: 11,
					material: fullAnalysisPayload.recommendedMaterial,
					colorVita: fullAnalysisPayload.recommendedVitaShade,
					notes: `[DSD Эстетический дизайн]: Резцы 11/21 ширина ${analysis.teethMetrics?.[2]?.widthMm ?? 8.5} мм (W/L: 80%), оттенок ${fullAnalysisPayload.recommendedVitaShade} (${fullAnalysisPayload.translucencyLevel}). ${fullAnalysisPayload.doctorNotes || ''}`,
					dsdAnalysis: fullAnalysisPayload,
				};

				useModalOrchestratorStore.getState().open({ kind: "lab_order", payload: labDetail });
				emitClinicEvent("treatment-plan:apply-dsd", labDetail);
			}

			showToast('Параметры DSD успешно перенесены в заказ-наряд лаборатории и план лечения', 'success');
			onApplySuccess?.(fullAnalysisPayload);
			onClose();
		},
		[activePhotoUrl, slotId, patientId, patientName, doctorName, visitId, landmarks, onApplySuccess, onClose],
	);

	if (!isOpen) return null;

	const modalContent = (
		<div
			className="fixed inset-0 z-[100] flex items-center justify-center p-0 sm:p-4 bg-black/85 backdrop-blur-md overflow-hidden select-none animate-in fade-in duration-150"
			data-fullscreen-backdrop="true"
			role="dialog"
			aria-modal="true"
			data-testid="digital-smile-design-modal"
			data-qa="dsd-aesthetic-studio-modal"
		>
			<div className="relative w-full h-full max-w-[95vw] xl:max-w-[1380px] max-h-[96vh] max-sm:max-h-full bg-[var(--paper)] border border-[var(--line)] rounded-none sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden text-[var(--ink)]">
				{/* Apple HIG: Mobile Drag Handle */}
				<div
					className="sm:hidden w-9 h-1.5 bg-[var(--line)] rounded-full mx-auto my-2 shrink-0"
					aria-hidden="true"
				/>

				{/* 1. Шапка студии DSD (декомпозирована) */}
				<DsdStudioHeader
					patientName={patientName}
					doctorName={doctorName}
					effectivePhotos={effectivePhotos}
					activePhotoUrl={activePhotoUrl}
					setActivePhotoUrl={setActivePhotoUrl}
					onUploadPhoto={triggerPhotoUpload}
					onClose={onClose}
				/>

				{/* Переключатель мобильных вкладок (Apple Segmented Control на смартфонах) */}
				<div className="sm:hidden px-3 py-1.5 border-b border-[var(--line)] bg-[var(--paper-soft)] flex shrink-0">
					<div className="grid grid-cols-2 w-full p-1 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)]">
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => setActiveMobileTab('canvas')}
							className={`!px-1 text-xs font-bold rounded-lg ${
								activeMobileTab === 'canvas'
									? 'bg-[var(--paper)] text-[var(--primary)] shadow-xs'
									: 'text-[var(--muted)]'
							}`}
						>
							Холст и сетка
						</DenteButton>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => setActiveMobileTab('metrics')}
							className={`text-xs font-bold rounded-lg ${
								activeMobileTab === 'metrics'
									? 'bg-[var(--paper)] text-[var(--primary)] shadow-xs'
									: 'text-[var(--muted)]'
							}`}
						>
							Замеры и ЗТЛ
						</DenteButton>
					</div>
				</div>

				{/* 2. Основная рабочая область: Сплит-экран */}
				<div className="flex-1 min-h-0 flex overflow-hidden">
					{/* Интерактивный холст (слева) или честный Empty State */}
					<div
						className={`flex-1 relative flex items-center justify-center p-2 sm:p-4 bg-[var(--paper-soft)] overflow-hidden ${
							activeMobileTab === 'canvas' ? 'flex' : 'max-sm:hidden'
						}`}
					>
						{!activePhotoUrl ? (
							<DsdEmptyState
								onUploadClick={triggerPhotoUpload}
							/>
						) : (
							<DsdCanvasOverlay
								imageUrl={activePhotoUrl}
								guides={{ ...guides, bipupillary: guides.bipupillary && !isIntraoralSource }}
								landmarks={landmarks}
								calibration={calibration}
								rotationDegrees={rotationDegrees}
								showInterpupillary={!isIntraoralSource}
								onLandmarksChange={handleLandmarksChange}
								onCalibrationChange={handleCalibrationChange}
							/>
						)}
					</div>

					{/* Правая панель метрик и ЗТЛ спецификации (320-340px для >=65% холста на ПК) */}
					<div
						className={`w-full sm:w-[320px] lg:w-[340px] shrink-0 h-full ${
							activeMobileTab === 'metrics' ? 'block' : 'max-sm:hidden'
						}`}
					>
						<DsdMetricsSidebar
							landmarks={landmarks}
							calibration={calibration}
							guides={{ ...guides, bipupillary: guides.bipupillary && !isIntraoralSource }}
							rotationDegrees={rotationDegrees}
							hasPhoto={Boolean(activePhotoUrl)}
							isIntraoralMode={isIntraoralSource}
							onToggleGuide={handleToggleGuide}
							onRotatePhoto={handleRotatePhoto}
							onAutoLevel={handleAutoLevel}
							onApplyToTreatmentPlanAndLab={handleApplyToTreatmentPlanAndLab}
							onResetToNorm={handleResetToNorm}
						/>
					</div>
				</div>
			</div>
		</div>
	);

	if (typeof document === 'undefined') return null;
	return createPortal(modalContent, document.body);
};

export default DsdAestheticStudioModal;
