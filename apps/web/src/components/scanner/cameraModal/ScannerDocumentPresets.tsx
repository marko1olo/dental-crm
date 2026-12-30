/**
 * ScannerDocumentPresets.tsx
 *
 * Fast 1-tap document type selector chips (Passport RF, OMS, SNILS, Referral)
 * and hardware video device selector.
 */

import React from "react";
import { Camera, ClipboardList, CreditCard, FileSpreadsheet, FileText, Paperclip, Shield } from "lucide-react";
import { DOCUMENT_PRESETS_LIST, type DocumentPresetIcon, type DocumentType } from "../documentScannerEngine";
import { DenteButton } from "../../ui/DenteButton";
import { DenteSelect } from "../../ui/DenteSelect";

export interface ScannerDocumentPresetsProps {
	readonly selectedDocType: DocumentType;
	readonly onSelectDocType: (type: DocumentType) => void;
	readonly availableCameras: MediaDeviceInfo[];
	readonly selectedCameraId: string;
	readonly onSelectCameraId: (deviceId: string) => void;
}

export const renderPresetIcon = (iconName: DocumentPresetIcon, size = 16, className?: string) => {
	switch (iconName) {
		case "CreditCard": return <CreditCard size={size} className={className} />;
		case "Shield": return <Shield size={size} className={className} />;
		case "FileSpreadsheet": return <FileSpreadsheet size={size} className={className} />;
		case "FileText": return <FileText size={size} className={className} />;
		case "ClipboardList": return <ClipboardList size={size} className={className} />;
		case "Paperclip": default: return <Paperclip size={size} className={className} />;
	}
};

export const ScannerDocumentPresets: React.FC<ScannerDocumentPresetsProps> = ({
	selectedDocType,
	onSelectDocType,
	availableCameras,
	selectedCameraId,
	onSelectCameraId,
}) => {
	return (
		<div className="flex items-center justify-between gap-1.5 overflow-x-auto border-b border-[var(--line)] p-2 bg-[var(--paper)]">
			<div className="flex gap-1.5 overflow-x-auto">
				{DOCUMENT_PRESETS_LIST.map((p) => (
					<DenteButton
						key={p.id}
						type="button"
						variant="secondary"
						size="lg"
						onClick={() => onSelectDocType(p.id)}
						leftIcon={renderPresetIcon(p.icon, 14, "shrink-0")}
						className={`rounded-xl px-3 text-xs font-semibold whitespace-nowrap ${
							selectedDocType === p.id
								? "border-[var(--primary)] bg-[var(--teal-soft)] text-[var(--primary-text)] shadow-2xs"
								: ""
						}`}
					>
						{p.shortTitle}
					</DenteButton>
				))}
			</div>

			{availableCameras.length > 1 && (
				<div className="flex items-center gap-1.5 pl-2 border-l border-[var(--line)] shrink-0">
					<Camera size={14} className="text-[var(--muted)]" />
					<div className="shrink-0">
						<DenteSelect
							value={selectedCameraId}
							onChange={(next) => onSelectCameraId(next)}
							ariaLabel="Выбор камеры оборудования"
							options={availableCameras.map((cam, idx) => ({
								value: cam.deviceId,
								label: cam.label || `Камера ${idx + 1}`,
							}))}
						/>
					</div>
				</div>
			)}
		</div>
	);
};
export default ScannerDocumentPresets;
