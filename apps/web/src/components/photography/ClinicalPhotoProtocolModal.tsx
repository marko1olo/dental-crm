import React, { useRef, useEffect, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Camera, Check, CheckCircle, Loader2, QrCode } from 'lucide-react';
import { PhotoSlotRecord, getSlotDefinitionById } from './photoGridPresets';
import { PhotoGridSixSlots } from './PhotoGridSixSlots';
import { BeforeAfterComparisonView } from './BeforeAfterComparisonView';
import { LabPhotoExportDrawer } from './LabPhotoExportDrawer';
import { PhotoCalibrationDrawer } from './PhotoCalibrationDrawer';
import { useClipboardPhotoPaste } from './useClipboardPhotoPaste';
import { showToast } from '../GlobalToast';
import { ClinicalPhotoProtocolHeader } from './ClinicalPhotoProtocolHeader';
import { usePhotoProtocolUpload } from './modal/usePhotoProtocolUpload';
import { compressChairsidePhotoToBlobUrl } from './chairsidePhotoCompressor';
import { openPatientPresentationWindow } from './presentationSyncProtocol';
import { captureAndAttachPatientPhoto } from '../../native/mobile/cameraScannerBridge';
import { ChairsidePhotoQrBridgeModal } from './ChairsidePhotoQrBridgeModal';
import { DsdCanvasOverlay, type DsdCanvasGuideFlags, type DsdFacialLandmarks, type DsdCalibrationState } from './dsd/DsdCanvasOverlay';
import { DsdMetricsSidebar } from './dsd/DsdMetricsSidebar';
import {
	DEFAULT_DSD_LANDMARKS,
	DEFAULT_DSD_CALIBRATION,
	INTRAORAL_DSD_LANDMARKS,
	INTRAORAL_DSD_CALIBRATION,
} from './dsd/DsdAestheticStudioModal';
import { type DsdAnalysisData, matchPhotoProtocolSlot, isSlotMatching } from '@dental/shared';

import './clinicalPhotography.css';
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { useModalOrchestratorStore } from "../../store/modalOrchestratorStore";
import { DenteButton } from '../ui/DenteButton';
import { DenteSegmented } from '../ui/DenteSegmented';
import { dataUrlToBlob } from '../../services/imagingApi';
import { getCachedActiveStaffUser } from '../../services/offline/offlineStorage';
import { useAppStore } from '../../store/appStore';
import { resolveActiveOfflineOrgScope, UNSCOPED_OFFLINE_ORG_SCOPE } from '../../lib/orgScope';
import { openPhotoFilePicker } from './photoFilePicker';

export interface ClinicalPhotoProtocolModalProps {
	isOpen: boolean;
	onClose: () => void;
	patientId?: string | undefined;
	visitId?: string | undefined;
	toothCode?: string | number | undefined;
	patientName?: string | undefined;
	patientCardNumber?: string | undefined;
	doctorName?: string | undefined;
	clinicName?: string | undefined;
	initialSlots?: Record<string, PhotoSlotRecord> | undefined;
	initialPresetId?: string | undefined;
	initialStage?: 'before' | 'during' | 'after' | 'followup' | undefined;
	onSaveProtocol?: ((slots: Record<string, PhotoSlotRecord>, presetId: string) => void) | undefined;
	onPhotoSaved?: ((res: unknown) => void) | undefined;
	onPhotoProcessed?: ((res: unknown) => void) | undefined;
}

export const ClinicalPhotoProtocolModal: React.FC<ClinicalPhotoProtocolModalProps> = (props) => {
	const {
		isOpen,
		onClose,
		patientId,
		patientName = '',
		patientCardNumber,
		doctorName,
		clinicName = '',
		onPhotoSaved,
		onPhotoProcessed,
		toothCode,
	} = props;

	// Динамические клинические реквизиты без чужого хардкода и утечки UUID
	const isUuidPatientId = Boolean(patientId && /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(patientId));
	const effectiveCardNumber =
		patientCardNumber?.trim() ||
		(patientId && !isUuidPatientId ? `К-${patientId.slice(0, 6).toUpperCase()}` : '');
	const storeDoctorName = useAppStore((s) => s.activeDoctorName);
	const cachedStaff = getCachedActiveStaffUser();
	const cachedDoctorName =
		cachedStaff && typeof cachedStaff === 'object' && 'fullName' in cachedStaff && typeof cachedStaff.fullName === 'string' && cachedStaff.fullName.trim()
			? cachedStaff.fullName.trim()
			: '';
	const explicitDoctorProp = doctorName?.trim() && doctorName.trim() !== 'Лечащий врач' ? doctorName.trim() : '';
	const effectiveDoctorName = explicitDoctorProp || cachedDoctorName || storeDoctorName?.trim() || '';

	const createdBlobUrlsRef = useRef<Set<string>>(new Set());
	useEffect(() => () => { createdBlobUrlsRef.current.forEach((u) => URL.revokeObjectURL(u)); }, []);

	const [isQrBridgeOpen, setIsQrBridgeOpen] = useState(false);
	const [dsdMobileTab, setDsdMobileTab] = useState<'canvas' | 'metrics' | 'lab'>('canvas');
	const [isCompactMobile, setIsCompactMobile] = useState(false);
	useEffect(() => {
		if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
		const mq = window.matchMedia('(max-width: 639px)');
		const apply = () => setIsCompactMobile(mq.matches);
		apply();
		mq.addEventListener('change', apply);
		return () => mq.removeEventListener('change', apply);
	}, []);

	// DSD Состояние (единый SSOT Мандат 8bf)
	const [dsdGuides, setDsdGuides] = useState<DsdCanvasGuideFlags>({
		bipupillary: true,
		midline: true,
		smileArc: true,
		goldenRatio: true,
		calibration: true,
	});
	const [dsdLandmarks, setDsdLandmarks] = useState<DsdFacialLandmarks>(DEFAULT_DSD_LANDMARKS);
	const [dsdCalibration, setDsdCalibration] = useState<DsdCalibrationState>(DEFAULT_DSD_CALIBRATION);
	const [hasCustomDsdLandmarks, setHasCustomDsdLandmarks] = useState(false);
	const [hasCustomDsdCalibration, setHasCustomDsdCalibration] = useState(false);
	const [dsdRotation, setDsdRotation] = useState<number>(0);

	const {
		activePreset, setActivePreset, slotsData, setSlotsData, activeViewMode, setActiveViewMode,
		activeFilter, setActiveFilter, selectedSlotForEdit, setSelectedSlotForEdit,
		dragOverSlotId, setDragOverSlotId, currentSlotRef,
		isSaving, hasActiveUploads,
		updateSlotRecord, uploadPhotoToBackend, handleUpload, handleSaveProtocol,
	} = usePhotoProtocolUpload(props, createdBlobUrlsRef);

	const [comparisonBeforeSlotId, setComparisonBeforeSlotId] = useState<string>(() => activePreset.slots[0]?.id || 'slot_1');
	const [comparisonAfterSlotId, setComparisonAfterSlotId] = useState<string>(() => activePreset.slots[1]?.id || 'slot_2');

	const handleApplyDsdFromProtocol = useCallback(
		(analysis: Partial<DsdAnalysisData>) => {
			const hasPortrait = Boolean(
				slotsData['portrait_smile']?.previewUrl ||
				slotsData['portrait_smile']?.imageUrl ||
				slotsData['portrait_rest']?.previewUrl ||
				slotsData['portrait_rest']?.imageUrl,
			);
			const targetSlotId = hasPortrait
				? (slotsData['portrait_smile'] ? 'portrait_smile' : 'portrait_rest')
				: 'intraoral_frontal_occlusion';
			const currentSlot = slotsData[targetSlotId];
			updateSlotRecord(targetSlotId, {
				...currentSlot,
				dsdAnalysis: analysis,
			});

			if (typeof window !== 'undefined') {
				const smileArcLabels: Record<'consonant' | 'flat' | 'reverse', string> = {
					consonant: 'консонантная',
					flat: 'прямая',
					reverse: 'обратная',
				};
				const arcLabel = analysis.smileArcCurvature ? smileArcLabels[analysis.smileArcCurvature] : 'не размечена';
				const measuredTeeth = Array.isArray(analysis.teethMetrics)
					? Array.from(new Set(analysis.teethMetrics.map((t) => t.toothFdi)))
					: [];
				const resolvedOrgId = resolveActiveOfflineOrgScope(
					useAppStore.getState().dashboard?.clinicSettings?.profile?.organizationId,
				);
				const labDetail = {
					...(resolvedOrgId !== UNSCOPED_OFFLINE_ORG_SCOPE ? { organizationId: resolvedOrgId } : {}),
					patientId,
					patientName,
					doctorName: effectiveDoctorName,
					teeth: measuredTeeth,
					...(measuredTeeth[0] !== undefined ? { toothFdi: measuredTeeth[0] } : {}),
					...(analysis.recommendedMaterial ? { material: analysis.recommendedMaterial } : {}),
					...(analysis.recommendedVitaShade ? { colorVita: analysis.recommendedVitaShade } : {}),
					notes: `[Анализ улыбки из фотопротокола]: Цвет ${analysis.recommendedVitaShade || 'не выбран'}, дуга ${arcLabel}.${analysis.doctorNotes ? ` ${analysis.doctorNotes}` : ''}`,
					dsdAnalysis: analysis,
				};
				useModalOrchestratorStore.getState().open({ kind: "lab_order", payload: labDetail });
				emitClinicEvent("treatment-plan:apply-dsd", labDetail);
			}
			showToast('Замеры перенесены в наряд лаборатории и план лечения', 'success');
		},
		[slotsData, updateSlotRecord, patientId, patientName, effectiveDoctorName],
	);

	useClipboardPhotoPaste({
		enabled: isOpen,
		onPhotoReceived: async (blob, fileName) => {
			const targetId = selectedSlotForEdit || activePreset.slots.find((s) => !slotsData[s.id]?.imageUrl)?.id || activePreset.slots[0]?.id || 'portrait_smile';
			const compressed = await compressChairsidePhotoToBlobUrl(blob);
			const blobUrl = compressed.blobUrl;
			createdBlobUrlsRef.current.add(blobUrl);
			updateSlotRecord(targetId, { imageUrl: blobUrl, uploadedAt: new Date().toISOString(), ...(toothCode ? { toothCode } : {}) });
			showToast(`Вставлен снимок из буфера (Ctrl+V) в ракурс «${getSlotDefinitionById(targetId)?.shortLabelRu || targetId}»`, 'success', 3500);
			void uploadPhotoToBackend(targetId, blob, fileName).then((u) => u && updateSlotRecord(targetId, { imageUrl: u }));
			onPhotoSaved?.({ slotId: targetId, fileName, ...(toothCode ? { toothCode } : {}) });
			onPhotoProcessed?.({ slotId: targetId, fileName, ...(toothCode ? { toothCode } : {}) });
		},
	});

	// Интеллектуальный маппинг файлов при пакетной загрузке без сдвига всей сетки (PHO-08)
	const resolvePhotoViewCategory = (slotId: string) => {
		if (slotId.startsWith('portrait_') || slotId.startsWith('profile_')) return 'portrait' as const;
		if (slotId === 'intraoral_frontal_occlusion') return 'occlusion' as const;
		if (slotId === 'intraoral_maxillary_occlusal') return 'upper_arch' as const;
		if (slotId === 'intraoral_mandibular_occlusal') return 'lower_arch' as const;
		return 'intraoral_macro' as const;
	};

	const handleNativeCameraCapture = useCallback(async (explicitSlotId?: string) => {
		const targetSlotId =
			explicitSlotId ||
			selectedSlotForEdit ||
			activePreset.slots.find((s) => !slotsData[s.id]?.imageUrl)?.id ||
			activePreset.slots[0]?.id ||
			'intraoral_frontal_occlusion';

		const result = await captureAndAttachPatientPhoto({
			patientId: patientId || 'chairside',
			...(toothCode ? { toothCode: String(toothCode) } : {}),
			viewCategory: resolvePhotoViewCategory(targetSlotId),
			resolution: 'macro',
		});

		if (!result.success || !result.dataUrl) {
			showToast(result.error || 'Съёмка фото отменена или камера недоступна', 'warning');
			return;
		}

		try {
			const rawBlob = dataUrlToBlob(result.dataUrl);
			if (!rawBlob) {
				throw new Error('Некорректный формат кадра с камеры');
			}
			const compressed = await compressChairsidePhotoToBlobUrl(rawBlob, { maxDimension: 1920, quality: 0.85 });
			createdBlobUrlsRef.current.add(compressed.blobUrl);

			updateSlotRecord(targetSlotId, {
				previewUrl: compressed.blobUrl,
				isUploading: true,
				uploadedAt: result.capturedAt,
				...(toothCode ? { toothCode } : {}),
			});

			const fileName = `camera_${targetSlotId}_${Date.now()}.webp`;
			const serverUrl = await uploadPhotoToBackend(targetSlotId, compressed.blob, fileName);
			updateSlotRecord(targetSlotId, {
				...(serverUrl ? { imageUrl: serverUrl } : {}),
				isUploading: false,
			});
			onPhotoSaved?.({ slotId: targetSlotId, fileName, ...(toothCode ? { toothCode } : {}) });
			onPhotoProcessed?.({ slotId: targetSlotId, fileName, ...(toothCode ? { toothCode } : {}) });
			showToast(
				`Снимок с камеры сохранён в ракурс «${getSlotDefinitionById(targetSlotId)?.shortLabelRu || targetSlotId}»`,
				'success',
			);
		} catch (err: unknown) {
			updateSlotRecord(targetSlotId, { isUploading: false });
			showToast(err instanceof Error ? err.message : 'Ошибка обработки фото с камеры', 'error');
		}
	}, [
		activePreset.slots,
		createdBlobUrlsRef,
		onPhotoProcessed,
		onPhotoSaved,
		patientId,
		selectedSlotForEdit,
		slotsData,
		toothCode,
		updateSlotRecord,
		uploadPhotoToBackend,
	]);

	const handleFilesSelected = (files: File[]) => {
		if (files.length === 0) return;

		// Если выбран конкретный слот — грузим строго в него
		if (currentSlotRef.current) {
			const firstFile = files[0];
			if (firstFile) handleUpload(currentSlotRef.current, firstFile);
			return;
		}

		// Пакетная загрузка: ищем пустые слоты
		const emptySlotIds = activePreset.slots
			.map((s) => s.id)
			.filter((id) => !slotsData[id]?.imageUrl && !slotsData[id]?.previewUrl);

		files.forEach((file) => {
			const matched = matchPhotoProtocolSlot(file.name);
			let matchedSlotId: string | undefined;

			if (matched) {
				const foundSlot = activePreset.slots.find(
					(s) => String(s.id) === String(matched.id) || isSlotMatching(s.id, matched.id),
				);
				if (foundSlot && !slotsData[foundSlot.id]?.imageUrl) {
					matchedSlotId = foundSlot.id;
				}
			}

			const targetId = matchedSlotId
				? matchedSlotId
				: (emptySlotIds.shift() || activePreset.slots[0]?.id || 'slot');

			handleUpload(targetId, file);
		});
	};

	if (!isOpen) return null;
	const selectedSlotDef = selectedSlotForEdit ? getSlotDefinitionById(selectedSlotForEdit) : undefined;
	if (selectedSlotForEdit && selectedSlotDef) {
		return (
			<PhotoCalibrationDrawer
				slotDef={selectedSlotDef}
				record={slotsData[selectedSlotForEdit] || { slotId: selectedSlotForEdit, ...(toothCode ? { toothCode } : {}) }}
				onClose={() => setSelectedSlotForEdit(null)}
				onUpdateRecord={(up) => updateSlotRecord(selectedSlotForEdit, up)}
			/>
		);
	}

	if (isQrBridgeOpen) {
		return (
			<ChairsidePhotoQrBridgeModal
				isOpen={isQrBridgeOpen}
				onClose={() => setIsQrBridgeOpen(false)}
				patientId={patientId || "chairside"}
				patientName={patientName}
				visitId={props.visitId}
				presetId={activePreset.id}
				onPhotoReceived={(photo) => {
					updateSlotRecord(photo.slotId, {
						imageUrl: photo.url,
						uploadedAt: photo.uploadedAt || new Date().toISOString(),
						...(toothCode ? { toothCode } : {}),
					});
				}}
			/>
		);
	}

	const modalContent = (
		<div className="photo-protocol-modal-backdrop fixed inset-0" data-fullscreen-backdrop="true">
			<div
				className="photo-protocol-modal"
				role="dialog"
				aria-modal="true"
				aria-label="Клинический фотопротокол"
				data-testid="clinical-photo-protocol-modal"
			>
				<div className="photo-mobile-drag-handle" aria-hidden="true" />
				<ClinicalPhotoProtocolHeader
					patientName={patientName}
					patientCardNumber={effectiveCardNumber}
					doctorName={effectiveDoctorName}
					clinicName={clinicName}
					activeViewMode={activeViewMode}
					setActiveViewMode={setActiveViewMode}
					slotsData={slotsData}
					activePresetId={activePreset.id}
					isSaving={isSaving}
					hasActiveUploads={hasActiveUploads}
					onSaveProtocol={handleSaveProtocol}
					onClose={onClose}
					onOpenQrBridge={() => setIsQrBridgeOpen(true)}
					showSaveInHeader={false}
				/>
				<div className={`photo-protocol-body min-h-0 ${activeViewMode === 'dsd' ? '!p-0 !overflow-hidden' : ''}`}>
					{activeViewMode === 'grid' && (
						<PhotoGridSixSlots
							preset={activePreset}
							slotsData={slotsData}
							activeFilter={activeFilter}
							dragOverSlotId={dragOverSlotId}
							onSelectPreset={setActivePreset}
							onFilterChange={setActiveFilter}
							onBatchUploadClick={() => {
								currentSlotRef.current = null;
								openPhotoFilePicker({
									accept: 'image/*',
									multiple: true,
									onFilesSelected: handleFilesSelected,
								});
							}}
							onNativeCameraCapture={() => {
								void handleNativeCameraCapture();
							}}
							onTriggerUploadSlot={(id) => {
								currentSlotRef.current = id;
								openPhotoFilePicker({
									accept: 'image/*',
									multiple: false,
									onFilesSelected: handleFilesSelected,
								});
							}}
							onEditSlot={setSelectedSlotForEdit}
							onDeleteSlot={(id, e) => {
								e.stopPropagation();
								setSlotsData((prev) => {
									const n = { ...prev };
									delete n[id];
									return n;
								});
							}}
							onSlotDragOver={(e, id) => {
								e.preventDefault();
								setDragOverSlotId(id);
							}}
							onSlotDragLeave={() => setDragOverSlotId(null)}
							onSlotDrop={(e, id) => {
								e.preventDefault();
								setDragOverSlotId(null);
								if (e.dataTransfer.files[0]) handleUpload(id, e.dataTransfer.files[0]);
							}}
						/>
					)}
					{activeViewMode === 'comparison' && (
						<BeforeAfterComparisonView
							preset={activePreset}
							slotsData={slotsData}
							beforeSlotId={comparisonBeforeSlotId}
							afterSlotId={comparisonAfterSlotId}
							onBeforeSlotChange={setComparisonBeforeSlotId}
							onAfterSlotChange={setComparisonAfterSlotId}
							clinicName={clinicName}
							patientName={patientName}
						/>
					)}
					{activeViewMode === 'export' && (
						<LabPhotoExportDrawer
							preset={activePreset}
							slotsData={slotsData}
							clinicName={clinicName}
							patientName={patientName}
							patientCardNumber={effectiveCardNumber}
							doctorName={effectiveDoctorName}
						/>
					)}
					{activeViewMode === 'dsd' && (() => {
						const portraitDsdImage =
							slotsData['portrait_smile']?.previewUrl ||
							slotsData['portrait_smile']?.imageUrl ||
							slotsData['portrait_rest']?.previewUrl ||
							slotsData['portrait_rest']?.imageUrl;
						const intraoralFrontalImage =
							slotsData['intraoral_frontal_occlusion']?.previewUrl ||
							slotsData['intraoral_frontal_occlusion']?.imageUrl;
						const isPortraitDsd = Boolean(portraitDsdImage);
						const effectiveDsdImage = portraitDsdImage || intraoralFrontalImage;
						const isIntraoralDsd = !isPortraitDsd && Boolean(intraoralFrontalImage);
						const activeLandmarks = isIntraoralDsd && !hasCustomDsdLandmarks ? INTRAORAL_DSD_LANDMARKS : dsdLandmarks;
						const activeCalibration = isIntraoralDsd && !hasCustomDsdCalibration ? INTRAORAL_DSD_CALIBRATION : dsdCalibration;
						const activeGuides: DsdCanvasGuideFlags = isIntraoralDsd
							? { ...dsdGuides, bipupillary: false }
							: dsdGuides;

						return (
							<div className="w-full flex-1 min-h-0 h-full flex flex-col overflow-hidden bg-[var(--paper-soft)]">
								<div className="flex-1 min-h-0 flex max-sm:flex-col overflow-hidden">
									<div className={`flex-1 min-w-0 min-h-0 relative flex items-center justify-center p-3 sm:p-4 overflow-hidden ${dsdMobileTab === 'canvas' ? 'flex' : 'max-sm:hidden'}`}>
										{!effectiveDsdImage ? (
											<div
												data-testid="dsd-empty-prompt"
												className="flex flex-col items-center justify-center w-full h-full text-[var(--ink-muted)] gap-3 p-6 text-center"
											>
												<div className="w-16 h-16 rounded-2xl bg-[var(--paper)] border border-[var(--line)] flex items-center justify-center text-[var(--primary-text)]">
													<Camera size={32} />
												</div>
												<div className="text-base font-semibold text-[var(--ink)]">
													Нет фото улыбки
												</div>
												<div className="text-xs text-[var(--ink-muted)] max-w-sm">
													Добавьте снимок анфас с улыбкой или фронтальной окклюзии в сетке, чтобы разметить оси и пропорции.
												</div>
												<DenteButton
													type="button"
													variant="primary"
													size="md"
													onClick={() => setActiveViewMode('grid')}
													className="mt-2 rounded-xl text-xs font-semibold"
													data-testid="btn-dsd-empty-upload"
												>
													Загрузить фото
												</DenteButton>
											</div>
										) : (
											<DsdCanvasOverlay
												imageUrl={effectiveDsdImage}
												guides={activeGuides}
												landmarks={activeLandmarks}
												calibration={activeCalibration}
												rotationDegrees={dsdRotation}
												showInterpupillary={!isIntraoralDsd}
												onLandmarksChange={(next) => {
													setHasCustomDsdLandmarks(true);
													setDsdLandmarks(next);
												}}
												onCalibrationChange={(next) => {
													setHasCustomDsdCalibration(true);
													setDsdCalibration(next);
												}}
											/>
										)}
									</div>
									<div className={`w-full sm:w-[320px] lg:w-[340px] shrink-0 h-full min-h-0 border-l border-[var(--line)] ${dsdMobileTab !== 'canvas' ? 'flex flex-col flex-1 overflow-hidden' : 'max-sm:hidden'}`}>
										<DsdMetricsSidebar
											landmarks={activeLandmarks}
											calibration={activeCalibration}
											guides={activeGuides}
											rotationDegrees={dsdRotation}
											hasPhoto={Boolean(effectiveDsdImage)}
											isIntraoralMode={isIntraoralDsd}
											primaryActionVariant="secondary"
											{...(isCompactMobile
												? {
														controlledSection: dsdMobileTab === 'lab' ? 'lab' : 'metrics',
														onSectionChange: (sec: 'metrics' | 'lab') => setDsdMobileTab(sec),
														hideInternalHeader: true,
													}
												: {})}
											onToggleGuide={(k) => setDsdGuides((prev) => ({ ...prev, [k]: !prev[k] }))}
											onRotatePhoto={(d) => setDsdRotation((prev) => (prev + d) % 360)}
											onAutoLevel={() => {
												const dx = activeLandmarks.rightPupil.x - activeLandmarks.leftPupil.x;
												const dy = activeLandmarks.rightPupil.y - activeLandmarks.leftPupil.y;
												const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
												setDsdRotation(-angle);
											}}
											onApplyToTreatmentPlanAndLab={handleApplyDsdFromProtocol}
											onResetToNorm={() => {
												setHasCustomDsdLandmarks(false);
												setHasCustomDsdCalibration(false);
												setDsdLandmarks(isIntraoralDsd ? INTRAORAL_DSD_LANDMARKS : DEFAULT_DSD_LANDMARKS);
												setDsdCalibration(isIntraoralDsd ? INTRAORAL_DSD_CALIBRATION : DEFAULT_DSD_CALIBRATION);
												setDsdRotation(0);
											}}
										/>
									</div>
								</div>
								{effectiveDsdImage && dsdMobileTab === 'canvas' && (
									<div className="sm:hidden relative border-t border-[var(--line)] bg-[var(--paper)] shrink-0">
										<div
											data-testid="dsd-mobile-guide-strip"
											className="flex items-center gap-1.5 px-2.5 pr-8 py-1.5 overflow-x-auto"
										>
											{!isIntraoralDsd && (
												<DenteButton
													type="button"
													variant="secondary"
													size="sm"
													aria-pressed={activeGuides.bipupillary}
													leftIcon={activeGuides.bipupillary ? <Check className="w-3.5 h-3.5" /> : undefined}
													onClick={() => setDsdGuides((prev) => ({ ...prev, bipupillary: !prev.bipupillary }))}
													className={`shrink-0 text-xs ${activeGuides.bipupillary ? 'bg-[var(--teal-soft)] border-[var(--primary)] text-[var(--primary-text)] font-semibold' : 'opacity-70 font-medium'}`}
												>
													Зрачки
												</DenteButton>
											)}
											<DenteButton
												type="button"
												variant="secondary"
												size="sm"
												aria-pressed={activeGuides.midline}
												leftIcon={activeGuides.midline ? <Check className="w-3.5 h-3.5" /> : undefined}
												onClick={() => setDsdGuides((prev) => ({ ...prev, midline: !prev.midline }))}
												className={`shrink-0 text-xs ${activeGuides.midline ? 'bg-[var(--teal-soft)] border-[var(--primary)] text-[var(--primary-text)] font-semibold' : 'opacity-70 font-medium'}`}
											>
												Средняя
											</DenteButton>
											<DenteButton
												type="button"
												variant="secondary"
												size="sm"
												aria-pressed={activeGuides.smileArc}
												leftIcon={activeGuides.smileArc ? <Check className="w-3.5 h-3.5" /> : undefined}
												onClick={() => setDsdGuides((prev) => ({ ...prev, smileArc: !prev.smileArc }))}
												className={`shrink-0 text-xs ${activeGuides.smileArc ? 'bg-[var(--teal-soft)] border-[var(--primary)] text-[var(--primary-text)] font-semibold' : 'opacity-70 font-medium'}`}
											>
												Дуга
											</DenteButton>
											<DenteButton
												type="button"
												variant="secondary"
												size="sm"
												aria-pressed={activeGuides.goldenRatio}
												leftIcon={activeGuides.goldenRatio ? <Check className="w-3.5 h-3.5" /> : undefined}
												onClick={() => setDsdGuides((prev) => ({ ...prev, goldenRatio: !prev.goldenRatio }))}
												className={`shrink-0 text-xs ${activeGuides.goldenRatio ? 'bg-[var(--teal-soft)] border-[var(--primary)] text-[var(--primary-text)] font-semibold' : 'opacity-70 font-medium'}`}
											>
												Пропорции
											</DenteButton>
											<DenteButton
												type="button"
												variant="secondary"
												size="sm"
												aria-pressed={activeGuides.calibration}
												leftIcon={activeGuides.calibration ? <Check className="w-3.5 h-3.5" /> : undefined}
												onClick={() => setDsdGuides((prev) => ({ ...prev, calibration: !prev.calibration }))}
												className={`shrink-0 text-xs ${activeGuides.calibration ? 'bg-[var(--teal-soft)] border-[var(--primary)] text-[var(--primary-text)] font-semibold' : 'opacity-70 font-medium'}`}
											>
												Линейка
											</DenteButton>
											{!isIntraoralDsd && (
												<DenteButton
													type="button"
													variant="secondary"
													size="sm"
													onClick={() => {
														const dx = activeLandmarks.rightPupil.x - activeLandmarks.leftPupil.x;
														const dy = activeLandmarks.rightPupil.y - activeLandmarks.leftPupil.y;
														const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
														setDsdRotation(-angle);
													}}
													className="shrink-0 text-xs font-semibold"
												>
													Выровнять
												</DenteButton>
											)}
										</div>
										<div
											aria-hidden="true"
											className="pointer-events-none absolute right-0 top-0 bottom-0 w-9"
											style={{
												background: 'linear-gradient(to left, var(--paper) 18%, transparent 100%)',
											}}
										/>
									</div>
								)}
								<div className="sm:hidden px-3 py-1 border-t border-[var(--line)] bg-[var(--paper)] shrink-0">
									<DenteSegmented
										fullWidth
										size="sm"
										ariaLabel="Раздел анализа улыбки"
										value={dsdMobileTab}
										onChange={setDsdMobileTab}
										options={[
											{ value: 'canvas', label: 'Холст' },
											{ value: 'metrics', label: 'Замеры' },
											{ value: 'lab', label: 'Наряд' },
										]}
									/>
								</div>
							</div>
						);
					})()}
				</div>
				<div className="photo-protocol-footer">
					<div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							className="max-md:min-h-[44px] max-md:!px-2.5 max-md:!text-[13px] shrink-0"
							onClick={onClose}
							data-testid="btn-cancel-photo-protocol"
						>
							Отмена
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							className="sm:hidden min-h-[44px] !px-2.5 !text-[13px] font-medium shrink-0"
							onClick={() => setIsQrBridgeOpen(true)}
							aria-label="Снять с телефона по QR"
							leftIcon={<QrCode size={16} />}
						>
							С телефона
						</DenteButton>
					</div>
					<DenteButton
						type="button"
						variant={
							activeViewMode === 'dsd' &&
							!(
								slotsData['portrait_smile']?.previewUrl ||
								slotsData['portrait_smile']?.imageUrl ||
								slotsData['portrait_rest']?.previewUrl ||
								slotsData['portrait_rest']?.imageUrl ||
								slotsData['intraoral_frontal_occlusion']?.previewUrl ||
								slotsData['intraoral_frontal_occlusion']?.imageUrl
							)
								? 'secondary'
								: 'primary'
						}
						size="md"
						className="max-md:min-h-[44px] max-md:!px-3 max-md:!text-[13px] shrink-0"
						onClick={() => void handleSaveProtocol()}
						data-testid="btn-save-photo-protocol"
						leftIcon={isSaving ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle size={16} />}
					>
						{isSaving ? 'Сохранение...' : 'Сохранить'}
					</DenteButton>
				</div>
			</div>
		</div>
	);

	return typeof document !== "undefined" ? createPortal(modalContent, document.body) : modalContent;
};

export default ClinicalPhotoProtocolModal;
