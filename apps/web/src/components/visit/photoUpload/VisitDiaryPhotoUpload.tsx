import React, { useState, useEffect, useMemo } from "react";
import type { DiaryPrintPhoto } from "./useVisitDiaryPhotoUploadState";
import { useVisitDiaryPhotoUploadState } from "./useVisitDiaryPhotoUploadState";
import { VisitDiaryPhotoActionsToolbar } from "./VisitDiaryPhotoActionsToolbar";
import { VisitDiaryPhotoThumbnailGrid } from "./VisitDiaryPhotoThumbnailGrid";
import { VisitDiaryPhotoModals } from "./VisitDiaryPhotoModals";
import { onClinicEvent } from "../../../lib/clinicEventBus";

export type { DiaryPrintPhoto };

export interface VisitDiaryPhotoUploadProps {
	visitId: string;
	diaryId: string | null;
	isLocked: boolean;
	patientId?: string;
	patientName?: string;
	onPrintPhotosChange?: (photos: readonly DiaryPrintPhoto[]) => void;
}

export function VisitDiaryPhotoUpload({
	visitId,
	diaryId,
	isLocked,
	patientId = "chairside",
	patientName = "Пациент",
	onPrintPhotosChange,
}: VisitDiaryPhotoUploadProps) {
	const [isQrBridgeOpen, setIsQrBridgeOpen] = useState(false);
	const [isDsdModalOpen, setIsDsdModalOpen] = useState(false);
	const [activeDsdPhotoUrl, setActiveDsdPhotoUrl] = useState<string | null>(null);

	const {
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
		reloadAttachments,
		uploadBlobAttachment,
		uploadSelectedFile,
		handlePhotoUpload,
		handleDeletePhoto,
		togglePrintSelection,
		splitterPhotos,
	} = useVisitDiaryPhotoUploadState({
		visitId,
		diaryId,
		isLocked,
		...(onPrintPhotosChange ? { onPrintPhotosChange } : {}),
	});

	// Слушаем глобальное событие открытия DSD студии из тулбара или других вкладок
	useEffect(() => {
		return onClinicEvent("visit:open-dsd", (detail) => {
			if (detail && typeof detail === "object" && "photoUrl" in detail && typeof detail.photoUrl === "string" && detail.photoUrl) {
				setActiveDsdPhotoUrl(detail.photoUrl);
			}
			setIsDsdModalOpen(true);
		});
	}, []);

	// Список доступных фотографий пациента для DSD студии
	const dsdPatientPhotos = useMemo(() => {
		const photos: Array<{ id: string; url: string; label: string }> = [];
		for (const att of attachments) {
			const url = photoObjectUrls[att.id];
			if (url) {
				photos.push({
					id: att.id,
					url,
					label: att.name,
				});
			}
		}
		return photos;
	}, [attachments, photoObjectUrls]);

	return (
		<div className="space-y-2 lg:col-span-2">
			<VisitDiaryPhotoActionsToolbar
				isLocked={isLocked}
				diaryId={diaryId}
				attachmentsCount={attachments.length}
				isUploading={isUploading}
				onCameraOpen={() => setIsCameraModalOpen(true)}
				onBeforeAfterOpen={() => setIsBeforeAfterOpen(true)}
				onFileInputChange={handlePhotoUpload}
				onFileSelected={(file) => void uploadSelectedFile(file)}
				onQrBridgeOpen={() => setIsQrBridgeOpen(true)}
				onDsdOpen={() => {
					setActiveDsdPhotoUrl(null);
					setIsDsdModalOpen(true);
				}}
			/>

			<VisitDiaryPhotoThumbnailGrid
				attachments={attachments}
				photoObjectUrls={photoObjectUrls}
				unreadablePhotoIds={unreadablePhotoIds}
				loadState={loadState}
				selectedPrintIds={selectedPrintIds}
				isLocked={isLocked}
				diaryId={diaryId}
				zoomPhoto={zoomPhoto}
				onZoomChange={setZoomPhoto}
				onTogglePrint={togglePrintSelection}
				onDeletePhoto={handleDeletePhoto}
				onReload={reloadAttachments}
				onDsdPhotoOpen={(photo) => {
					setActiveDsdPhotoUrl(photo.url);
					setIsDsdModalOpen(true);
				}}
			/>

			<VisitDiaryPhotoModals
				isDsdModalOpen={isDsdModalOpen}
				onCloseDsd={() => {
					setIsDsdModalOpen(false);
					setActiveDsdPhotoUrl(null);
				}}
				patientId={patientId}
				patientName={patientName}
				visitId={visitId}
				initialDsdPhotoUrl={activeDsdPhotoUrl}
				dsdPatientPhotos={dsdPatientPhotos}
				onDsdApplySuccess={() => {
					void reloadAttachments();
				}}
				isQrBridgeOpen={isQrBridgeOpen}
				onCloseQrBridge={() => setIsQrBridgeOpen(false)}
				onQrPhotoReceived={() => {
					void reloadAttachments();
				}}
				isCameraModalOpen={isCameraModalOpen}
				onCloseCameraModal={() => setIsCameraModalOpen(false)}
				onCaptureCameraPhoto={uploadBlobAttachment}
				isBeforeAfterOpen={isBeforeAfterOpen}
				onCloseBeforeAfter={() => setIsBeforeAfterOpen(false)}
				splitterPhotos={splitterPhotos}
			/>
		</div>
	);
}
