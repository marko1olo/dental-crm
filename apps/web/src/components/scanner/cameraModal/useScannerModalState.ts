/**
 * useScannerModalState.ts
 *
 * Dedicated modal state machine coordinating camera hardware, capture,
 * filters, presets, and patient attachment upload.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { generateUuidV7 } from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicTodayYmd,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders";
import { useAppStore } from "../../../store/appStore";
import { showToast } from "../../GlobalToast";
import { useCameraStream } from "../hooks/useCameraStream";
import { useDocumentPresets } from "../hooks/useDocumentPresets";
import { usePhotoCapture } from "../hooks/usePhotoCapture";

export function useScannerModalState(
	isOpen: boolean,
	patientId: string,
	onClose: () => void,
	onAttachmentUploaded?: () => void,
) {
	const [isUploading, setIsUploading] = useState<boolean>(false);
	const presets = useDocumentPresets();
	const stream = useCameraStream(true, isOpen);
	const activeVideoRef = useRef<HTMLVideoElement | null>(null);

	const onCaptureDone = useCallback(() => {
		stream.stopCamera();
		presets.runOcrAnalysis(presets.selectedDocType);
	}, [presets, stream]);

	const onRetake = useCallback(() => {
		presets.resetOcr();
		void stream.startCamera(activeVideoRef.current);
	}, [presets, stream]);

	const capture = usePhotoCapture(onCaptureDone, onRetake);
	activeVideoRef.current = capture.videoRef.current;

	const stopCameraTracks = useCallback(() => {
		stream.stopCamera(capture.videoRef.current);
	}, [capture.videoRef, stream]);

	useEffect(() => {
		if (isOpen && capture.isCapturing) {
			void stream.startCamera(capture.videoRef.current);
		} else {
			stopCameraTracks();
		}
		return () => { stopCameraTracks(); };
	}, [isOpen, capture.isCapturing, capture.videoRef, stopCameraTracks, stream]);

	const handleModalClose = useCallback(() => {
		stopCameraTracks();
		onClose();
	}, [onClose, stopCameraTracks]);

	const processFile = useCallback(
		(file: File) => {
			capture.processFile(file, (hint) => {
				stopCameraTracks();
				presets.runOcrAnalysis(presets.selectedDocType, hint);
			});
		},
		[capture, presets, stopCameraTracks],
	);

	const handleFileChange = useCallback(
		(e: React.ChangeEvent<HTMLInputElement>) => {
			const file = e.target.files?.[0];
			if (file) processFile(file);
			if (e.target) e.target.value = "";
		},
		[processFile],
	);

	const clinicTimezone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
	);
	const handleSaveAttachment = useCallback(async () => {
		if (!capture.capturedBlob || !patientId) return;
		setIsUploading(true);
		try {
			const ext = capture.capturedBlob.type === "application/pdf" ? "pdf" : "jpg";
			const candidateTz = clinicTimezone?.trim();
			const resolvedTz =
				candidateTz && isValidIanaTimeZone(candidateTz)
					? candidateTz
					: DEFAULT_CLINIC_TIMEZONE;
			const fileName = `${presets.preset.shortTitle}_${getClinicTodayYmd(resolvedTz)}.${ext}`;
			const formData = new FormData();
			formData.append("file", capture.capturedBlob, fileName);
			const res = await fetch(`/api/patients/${encodeURIComponent(patientId)}/attachments`, {
				method: "POST",
				headers: denteClinicalMutationHeaders({ "Idempotency-Key": generateUuidV7() }),
				body: formData,
			});
			if (!res.ok) throw new Error(`Ошибка загрузки: ${res.status}`);
			showToast(`Документ «${fileName}» прикреплен к медкарте.`, "success", 6000);
			onAttachmentUploaded?.();
			handleModalClose();
		} catch (err: unknown) {
			showToast(err instanceof Error ? err.message : "Не удалось сохранить скан", "error");
		} finally {
			setIsUploading(false);
		}
	}, [capture.capturedBlob, clinicTimezone, handleModalClose, onAttachmentUploaded, patientId, presets.preset.shortTitle]);

	return {
		...presets,
		...stream,
		...capture,
		isUploading,
		handleModalClose,
		handleFileChange,
		processFile,
		handleSaveAttachment,
	};
}
