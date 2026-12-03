import React, { useRef, useEffect, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Camera } from 'lucide-react';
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
import { ChairsidePhotoQrBridgeModal } from './ChairsidePhotoQrBridgeModal';
import { DsdCanvasOverlay, type DsdCanvasGuideFlags, type DsdFacialLandmarks, type DsdCalibrationState } from './dsd/DsdCanvasOverlay';
import { DsdMetricsSidebar } from './dsd/DsdMetricsSidebar';
import { DEFAULT_DSD_LANDMARKS, DEFAULT_DSD_CALIBRATION } from './dsd/DsdAestheticStudioModal';
import { type DsdAnalysisData, matchPhotoProtocolSlot, isSlotMatching } from '@dental/shared';

import './clinicalPhotography.css';
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { useModalOrchestratorStore } from "../../store/modalOrchestratorStore";
import { DenteButton } from '../ui/DenteButton';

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
		patientName = 'Пациент',
		patientCardNumber,
		doctorName,
		clinicName = 'DENTE CLINIC',
		onPhotoSaved,
		onPhotoProcessed,
		toothCode,
	} = props;

	// Динамические клинические реквизиты без чужого хардкода (Мандат 8ap / PHO-07)
	const effectiveCardNumber = patientCardNumber || (patientId ? `К-${patientId.slice(0, 6).toUpperCase()}` : 'Медкарта');
	const effectiveDoctorName = doctorName || 'Лечащий врач';

	const createdBlobUrlsRef = useRef<Set<string>>(new Set());
	useEffect(() => () => { createdBlobUrlsRef.current.forEach((u) => URL.revokeObjectURL(u)); }, []);

	const [isQrBridgeOpen, setIsQrBridgeOpen] = useState(false);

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
	const [dsdRotation, setDsdRotation] = useState<number>(0);

	const {
		activePreset, setActivePreset, slotsData, setSlotsData, activeViewMode, setActiveViewMode,
		activeFilter, setActiveFilter, selectedSlotForEdit, setSelectedSlotForEdit,
		dragOverSlotId, setDragOverSlotId, fileInputRef, currentSlotRef,
		isSaving, hasActiveUploads,
		updateSlotRecord, uploadPhotoToBackend, handleUpload, handleSaveProtocol,
	} = usePhotoProtocolUpload(props, createdBlobUrlsRef);

	const [comparisonBeforeSlotId, setComparisonBeforeSlotId] = useState<string>(() => activePreset.slots[0]?.id || 'slot_1');
	const [comparisonAfterSlotId, setComparisonAfterSlotId] = useState<string>(() => activePreset.slots[1]?.id || 'slot_2');

	const handleApplyDsdFromProtocol = useCallback(
		(analysis: Partial<DsdAnalysisData>) => {
			const targetSlotId = 'portrait_smile';
			const currentSlot = slotsData[targetSlotId];
			updateSlotRecord(targetSlotId, {
				...currentSlot,
				dsdAnalysis: analysis,
			});

			if (typeof window !== 'undefined') {
				const labDetail = {
					patientId,
					patientName,
					doctorName: effectiveDoctorName,
					teeth: [13, 12, 11, 21, 22, 23],
					toothFdi: 11,
					material: analysis.recommendedMaterial,
					colorVita: analysis.recommendedVitaShade,
					notes: `[DSD Эстетика из фотопротокола]: Цвет ${analysis.recommendedVitaShade}, дуга ${analysis.smileArcCurvature}. ${analysis.doctorNotes || ''}`,
					dsdAnalysis: analysis,
				};
				useModalOrchestratorStore.getState().open({ kind: "lab_order", payload: labDetail });
				emitClinicEvent("treatment-plan:apply-dsd", labDetail);
			}
			showToast('Параметры DSD успешно перенесены в заказ-наряд лаборатории и план лечения!', 'success');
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
			.filter((id) => !slotsData[id]?.imageUrl);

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

	const modalContent = (
		<div className="photo-protocol-modal-backdrop" role="dialog" aria-modal="true">
			<input
				type="file"
				ref={fileInputRef}
				style={{ display: 'none' }}
				multiple
				accept="image/*"
				onChange={(e) => {
					handleFilesSelected(Array.from(e.target.files || []));
					if (fileInputRef.current) fileInputRef.current.value = '';
				}}
			/>
			<div className="photo-protocol-modal" data-testid="clinical-photo-protocol-modal">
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
				/>
				<div className="photo-protocol-body">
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
								fileInputRef.current?.click();
							}}
							onTriggerUploadSlot={(id) => {
								currentSlotRef.current = id;
								fileInputRef.current?.click();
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
					{activeViewMode === 'dsd' && (
						<div className="w-full h-full min-h-[500px] flex max-sm:flex-col overflow-hidden bg-[var(--paper-soft)]">
							<div className="flex-1 relative flex items-center justify-center p-2 sm:p-4 overflow-hidden">
								{(() => {
									const effectiveDsdImage =
										slotsData['portrait_smile']?.imageUrl ||
										slotsData['intraoral_frontal_occlusion']?.imageUrl ||
										Object.values(slotsData).find((s) => s.imageUrl)?.imageUrl;

									if (!effectiveDsdImage) {
										return (
											<div
												data-testid="dsd-empty-prompt"
												className="flex flex-col items-center justify-center w-full h-full text-[var(--ink-muted)] gap-3 p-6 text-center"
											>
												<div className="w-16 h-16 rounded-2xl bg-[var(--paper)] border border-[var(--line)] flex items-center justify-center text-[var(--primary)]">
													<Camera size={32} />
												</div>
												<div className="text-base font-semibold text-[var(--ink)]">
													Фотография улыбки не загружена
												</div>
												<div className="text-xs text-[var(--ink-muted)] max-w-sm">
													Загрузите портретное фото пациента с улыбкой в ячейку «Портрет с улыбкой» для построения эстетических ориентиров DSD.
												</div>
												<DenteButton
													type="button"
													variant="primary"
													size="md"
													onClick={() => setActiveViewMode('grid')}
													className="mt-2 rounded-xl text-xs font-semibold"
												>
													Перейти к загрузке фото
												</DenteButton>
											</div>
										);
									}

									return (
										<DsdCanvasOverlay
											imageUrl={effectiveDsdImage}
											guides={dsdGuides}
											landmarks={dsdLandmarks}
											calibration={dsdCalibration}
											rotationDegrees={dsdRotation}
											onLandmarksChange={setDsdLandmarks}
											onCalibrationChange={setDsdCalibration}
										/>
									);
								})()}
							</div>
							<div className="w-full sm:w-[360px] lg:w-[400px] shrink-0 h-full border-l border-[var(--line)]">
								<DsdMetricsSidebar
									landmarks={dsdLandmarks}
									calibration={dsdCalibration}
									guides={dsdGuides}
									rotationDegrees={dsdRotation}
									onToggleGuide={(k) => setDsdGuides((prev) => ({ ...prev, [k]: !prev[k] }))}
									onRotatePhoto={(d) => setDsdRotation((prev) => (prev + d) % 360)}
									onAutoLevel={() => {
										const dx = dsdLandmarks.rightPupil.x - dsdLandmarks.leftPupil.x;
										const dy = dsdLandmarks.rightPupil.y - dsdLandmarks.leftPupil.y;
										const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
										setDsdRotation(-angle);
									}}
									onApplyToTreatmentPlanAndLab={handleApplyDsdFromProtocol}
									onResetToNorm={() => {
										setDsdLandmarks(DEFAULT_DSD_LANDMARKS);
										setDsdRotation(0);
									}}
								/>
							</div>
						</div>
					)}
				</div>
				<ChairsidePhotoQrBridgeModal
					isOpen={isQrBridgeOpen}
					onClose={() => setIsQrBridgeOpen(false)}
					patientId={patientId || 'chairside'}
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
			</div>
		</div>
	);

	return typeof document !== "undefined" ? createPortal(modalContent, document.body) : modalContent;
};

export default ClinicalPhotoProtocolModal;
