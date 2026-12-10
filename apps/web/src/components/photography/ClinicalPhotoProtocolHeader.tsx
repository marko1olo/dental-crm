import React from 'react';
import { CheckCircle, X, Grid, FileText, MoveHorizontal, ExternalLink, QrCode, Sparkles, Loader2 } from 'lucide-react';
import { CheekRetractor } from '../icons/DentalIcons';
import { DenteButton } from '../ui/DenteButton';
import { openPatientPresentationWindow } from './presentationSyncProtocol';
import type { PhotoSlotRecord } from './photoGridPresets';

export interface ClinicalPhotoProtocolHeaderProps {
	readonly patientName: string;
	readonly patientCardNumber: string;
	readonly doctorName: string;
	readonly clinicName: string;
	readonly activeViewMode: 'grid' | 'comparison' | 'export' | 'dsd';
	readonly setActiveViewMode: (mode: 'grid' | 'comparison' | 'export' | 'dsd') => void;
	readonly slotsData: Record<string, PhotoSlotRecord>;
	readonly activePresetId: string;
	readonly isSaving?: boolean;
	readonly hasActiveUploads?: boolean;
	readonly onSaveProtocol: (slots: Record<string, PhotoSlotRecord>, presetId: string) => void;
	readonly onClose: () => void;
	readonly onOpenQrBridge?: () => void;
}

export const ClinicalPhotoProtocolHeader: React.FC<ClinicalPhotoProtocolHeaderProps> = ({
	patientName,
	patientCardNumber,
	doctorName,
	clinicName,
	activeViewMode,
	setActiveViewMode,
	slotsData,
	activePresetId,
	isSaving,
	hasActiveUploads,
	onSaveProtocol,
	onClose,
	onOpenQrBridge,
}) => {
	const trimmedName = patientName.trim();
	const hasExplicitPatientName = Boolean(trimmedName) && trimmedName !== 'Пациент';

	return (
		<div className="photo-protocol-header">
			<div className="photo-protocol-title-group">
				<div className="photo-protocol-badge-icon"><CheekRetractor size={20} /></div>
				<div className="photo-protocol-title-text">
					<h2 className="photo-protocol-title">Клинический фотопротокол</h2>
					<div className="photo-protocol-subtitle">
						{hasExplicitPatientName ? (
							<>
								<strong className="font-semibold text-[var(--ink)]">{trimmedName}</strong>
								<span className="photo-protocol-subtitle-meta">
									{" "}({patientCardNumber}) • Врач: {doctorName}
								</span>
							</>
						) : (
							<>
								{patientCardNumber === 'Медкарта' ? 'Медкарта' : `Медкарта (${patientCardNumber})`}
								<span className="photo-protocol-subtitle-meta"> • Врач: {doctorName}</span>
							</>
						)}
					</div>
				</div>
			</div>
			<div className="photo-protocol-tabs">
				<DenteButton type="button" variant="ghost" size="sm" className={`photo-protocol-tab-btn ${activeViewMode === 'grid' ? 'active' : ''}`} onClick={() => setActiveViewMode('grid')} leftIcon={<Grid size={14} />}>Сетка</DenteButton>
				<DenteButton type="button" variant="ghost" size="sm" className={`photo-protocol-tab-btn ${activeViewMode === 'comparison' ? 'active' : ''}`} onClick={() => setActiveViewMode('comparison')} leftIcon={<MoveHorizontal size={14} />}>До/После</DenteButton>
				<DenteButton type="button" variant="ghost" size="sm" className={`photo-protocol-tab-btn ${activeViewMode === 'dsd' ? 'active' : ''}`} onClick={() => setActiveViewMode('dsd')} data-testid="tab-dsd-aesthetic" leftIcon={<Sparkles size={14} />}>Эстетика</DenteButton>
				<DenteButton type="button" variant="ghost" size="sm" className={`photo-protocol-tab-btn ${activeViewMode === 'export' ? 'active' : ''}`} onClick={() => setActiveViewMode('export')} leftIcon={<FileText size={14} />}>ЗТЛ</DenteButton>
			</div>
			<div className="photo-protocol-actions">
				{onOpenQrBridge && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						className="photo-touch-btn photo-action-qr"
						onClick={onOpenQrBridge}
						title="Загрузка фото со смартфона врача через QR-код"
						data-testid="btn-open-photo-qr-bridge"
						leftIcon={<QrCode size={15} />}
					>
						Телефон (QR)
					</DenteButton>
				)}
				<DenteButton type="button" variant="secondary" size="sm" className="photo-touch-btn photo-action-screen" data-testid="btn-patient-presentation-popout" onClick={() => openPatientPresentationWindow({ clinicName, patientName, mode: 'split' })} title="Экран пациента" leftIcon={<ExternalLink size={15} />}>Экран</DenteButton>
				<DenteButton type="button" variant="primary" size="sm" className="photo-touch-btn primary photo-action-save" onClick={() => onSaveProtocol(slotsData, activePresetId)} data-testid="btn-save-photo-protocol" title={hasActiveUploads ? 'Идет фоновая загрузка снимков' : 'Сохранить клинический фотопротокол'} leftIcon={isSaving ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle size={15} />}>
					{isSaving ? 'Сохранение...' : 'Сохранить'}
				</DenteButton>
			</div>
			<DenteButton type="button" variant="ghost" size="sm" className="photo-touch-btn photo-protocol-close-btn" onClick={onClose} title="Закрыть" aria-label="Закрыть"><X size={18} /></DenteButton>
		</div>
	);
};
