/**
 * Intraoral Camera Modal Header Component
 */

import React from 'react';
import { Video } from 'lucide-react';
import { DenteSelect } from '../../ui/DenteSelect';

interface CameraHeaderProps {
	videoDevices: MediaDeviceInfo[];
	selectedDeviceId: string;
	capturedDataUrl: string | null;
	onDeviceSelect: (deviceId: string) => void;
	onClose: () => void;
}

export const CameraHeader: React.FC<CameraHeaderProps> = ({
	videoDevices, selectedDeviceId, capturedDataUrl, onDeviceSelect, onClose,
}) => {
	return (
		<div className="flex items-center justify-between border-b border-[var(--line)] px-4 py-3 bg-[var(--paper-soft)]">
			<div className="flex items-center gap-2">
				<Video className="w-4 h-4 text-[var(--accent)]" />
				<h3 className="text-sm font-semibold text-[var(--ink)]">
					Быстрый снимок: Интраоральная / Веб-камера
				</h3>
			</div>

			<div className="flex items-center gap-3">
				{videoDevices.length > 1 && !capturedDataUrl && (
					<DenteSelect
						ariaLabel="Выберите интраоральную камеру или веб-камеру"
						value={selectedDeviceId}
						onChange={onDeviceSelect}
						className="max-w-[200px]"
						options={videoDevices.map((dev, idx) => ({
							value: dev.deviceId,
							label: dev.label || `Камера ${idx + 1}`,
						}))}
					/>
				)}
			</div>
		</div>
	);
};
