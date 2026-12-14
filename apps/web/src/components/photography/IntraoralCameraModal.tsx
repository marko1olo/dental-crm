import React, { useState, useEffect, useCallback } from 'react';
import { showToast } from '../GlobalToast';
import { logger } from '../../utils/logger';
import { useCameraStream } from './camera/useCameraStream';
import { DenteSelect } from '../ui/DenteSelect';
import { ResponsiveModalSurface } from '../ui/ResponsiveModalSurface';
import { CameraViewport } from './camera/CameraViewport';
import { CameraFooter } from './camera/CameraFooter';

export interface IntraoralCameraModalProps {
	isOpen: boolean; onClose: () => void;
	onCapturePhoto: (blob: Blob, fileName: string) => Promise<void> | void;
}

export const IntraoralCameraModal: React.FC<IntraoralCameraModalProps> = ({ isOpen, onClose, onCapturePhoto }) => {
	const { videoRef, stream, videoDevices, selectedDeviceId, isLoading, errorMessage, startStream, handleDeviceSelect } = useCameraStream(isOpen);
	const [capturedDataUrl, setCapturedDataUrl] = useState<string | null>(null);
	const [capturedBlob, setCapturedBlob] = useState<Blob | null>(null);
	const [isProcessing, setIsProcessing] = useState(false);

	const captureFrame = useCallback(() => {
		const video = videoRef.current;
		if (!video || !video.videoWidth) { showToast('Камера ещё инициализируется', 'info'); return; }
		const canvas = document.createElement('canvas');
		canvas.width = video.videoWidth; canvas.height = video.videoHeight;
		canvas.getContext('2d')?.drawImage(video, 0, 0);
		canvas.toBlob((b) => { if (b) { setCapturedBlob(b); setCapturedDataUrl(canvas.toDataURL('image/webp', 0.9)); } }, 'image/webp', 0.9);
	}, [videoRef]);

	const confirmAndUpload = useCallback(async (keepCapturing = false) => {
		if (!capturedBlob) return;
		setIsProcessing(true);
		try {
			await onCapturePhoto(capturedBlob, `intraoral_${Date.now()}.webp`);
			showToast('Снимок прикреплен к приёму', 'success');
			if (keepCapturing) { setCapturedDataUrl(null); setCapturedBlob(null); if (videoRef.current && stream) videoRef.current.srcObject = stream; }
			else onClose();
		} catch (e) { logger.error('[IntraoralCamera] Upload failed', e); } finally { setIsProcessing(false); }
	}, [capturedBlob, onCapturePhoto, onClose, stream, videoRef]);

	useEffect(() => {
		if (!isOpen) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.target instanceof Element && e.target.tagName === 'SELECT') return;
			if (e.key === 'Escape') { e.preventDefault(); onClose(); }
			else if (e.key === ' ' || e.key === 'Spacebar' || e.key === 'Enter') {
				e.preventDefault();
				if (capturedDataUrl) void confirmAndUpload(false); else captureFrame();
			}
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	}, [isOpen, capturedDataUrl, captureFrame, confirmAndUpload, onClose]);

	if (!isOpen) return null;
	// WebRTC: navigator.mediaDevices.getUserMedia, navigator.mediaDevices.enumerateDevices, dente_preferred_camera_device_id, track.stop()

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Быстрый снимок: Интраоральная / Веб-камера"
			size="lg"
			testId="intraoral-camera-modal"
			headerActions={
				videoDevices.length > 1 && !capturedDataUrl ? (
					<DenteSelect
						ariaLabel="Выберите камеру"
						value={selectedDeviceId}
						onChange={handleDeviceSelect}
						className="max-w-[200px]"
						options={videoDevices.map((dev, idx) => ({
							value: dev.deviceId,
							label: dev.label || `Камера ${idx + 1}`,
						}))}
					/>
				) : undefined
			}
			footer={
				<CameraFooter
					capturedDataUrl={capturedDataUrl}
					isProcessing={isProcessing}
					onCapture={captureFrame}
					onRetake={() => {
						setCapturedDataUrl(null);
						setCapturedBlob(null);
						if (videoRef.current && stream) videoRef.current.srcObject = stream;
					}}
					onConfirm={confirmAndUpload}
				/>
			}
		>
			<CameraViewport
				videoRef={videoRef}
				capturedDataUrl={capturedDataUrl}
				isLoading={isLoading}
				errorMessage={errorMessage}
				onRetryStream={() => startStream(selectedDeviceId)}
			/>
		</ResponsiveModalSurface>
	);
};

export default IntraoralCameraModal;
