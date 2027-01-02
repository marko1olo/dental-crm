import React from 'react';
import { CheckCircle, X, Grid, FileText, MoveHorizontal, ExternalLink, QrCode, Smile, Loader2 } from 'lucide-react';
import { CheekRetractor } from '../icons/DentalIcons';
import { DenteButton } from '../ui/DenteButton';
import { DenteSegmented } from '../ui/DenteSegmented';
import { useIsMobile } from '../../hooks/useIsMobile';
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
	readonly showSaveInHeader?: boolean | undefined;
}

function formatCompactPersonName(name: string): string {
	const trimmed = name.trim();
	if (
		!trimmed ||
		/^(?:пациент(?:\s|$|#)|лечащий\s+врач$|дежурный\s+врач$|врач\s+приёма$)/i.test(trimmed)
	) {
		return trimmed;
	}
	const parts = trimmed.split(/\s+/).filter((p) => /^[A-Za-zА-Яа-яЁё-]+$/.test(p));
	if (parts.length >= 3) {
		return `${parts[0]} ${parts[1]?.[0] ?? ''}.${parts[2]?.[0] ?? ''}.`;
	}
	if (parts.length === 2) {
		return `${parts[0]} ${parts[1]?.[0] ?? ''}.`;
	}
	return trimmed;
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
	showSaveInHeader = true,
}) => {
	const trimmedName = patientName.trim();
	const hasExplicitPatientName =
		Boolean(trimmedName) &&
		!/^(?:пациент(?:\s+не\s+выбран|\s*#.*)?|медкарта\s+приёма)$/i.test(trimmedName);
	const trimmedDoctor = doctorName.trim();
	const compactDoctorName = formatCompactPersonName(trimmedDoctor);
	const compactPatientName = formatCompactPersonName(trimmedName);
	const isCompactMobile = useIsMobile(640);

	return (
		<div className="photo-protocol-header">
			<div className="photo-protocol-title-group">
				<div className="photo-protocol-badge-icon"><CheekRetractor size={20} /></div>
				<div className="photo-protocol-title-text">
					<h2 className="photo-protocol-title">Клинический фотопротокол</h2>
					<div className="photo-protocol-subtitle">
						{hasExplicitPatientName ? (
							<>
								<strong className="font-semibold text-[var(--ink)] max-sm:hidden">{trimmedName}</strong>
								<strong className="font-semibold text-[var(--ink)] sm:hidden">{compactPatientName}</strong>
								<span className="max-sm:hidden">
									{patientCardNumber && patientCardNumber !== 'Медкарта' ? ` (${patientCardNumber})` : ''}{trimmedDoctor ? ` • Врач: ${trimmedDoctor}` : ''}
								</span>
								<span className="sm:hidden">
									{compactDoctorName && !/^лечащий\s+врач$/i.test(compactDoctorName)
										? ` · ${compactDoctorName}`
										: ''}
								</span>
							</>
						) : (
							<>
								{patientCardNumber && patientCardNumber !== 'Медкарта'
									? `Медкарта (${patientCardNumber})`
									: 'Медкарта приёма'}
								{trimmedDoctor ? <span className="max-sm:hidden"> • Врач: {trimmedDoctor}</span> : null}
								<span className="sm:hidden">
									{compactDoctorName && !/^лечащий\s+врач$/i.test(compactDoctorName)
										? ` · ${compactDoctorName}`
										: ''}
								</span>
							</>
						)}
					</div>
				</div>
			</div>
			<div className="photo-protocol-tabs">
				<DenteSegmented
					size="sm"
					fullWidth={isCompactMobile}
					ariaLabel="Разделы фотопротокола"
					className="w-full sm:w-auto max-sm:[&_[role=tab]]:px-1.5 max-sm:[&_[role=tab]]:text-xs"
					value={activeViewMode}
					onChange={setActiveViewMode}
					options={[
						{
							value: 'grid',
							label: 'Сетка',
							icon: isCompactMobile ? undefined : <Grid size={14} />,
						},
						{
							value: 'comparison',
							label: 'До/После',
							icon: isCompactMobile ? undefined : <MoveHorizontal size={14} />,
						},
						{
							value: 'dsd',
							label: 'Эстетика',
							testId: 'tab-dsd-aesthetic',
							icon: isCompactMobile ? undefined : <Smile size={14} />,
						},
						{
							value: 'export',
							label: 'Экспорт',
							icon: isCompactMobile ? undefined : <FileText size={14} />,
						},
					]}
				/>
			</div>
			<div className="photo-protocol-actions">
				{onOpenQrBridge && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						className="photo-touch-btn photo-action-qr"
						onClick={onOpenQrBridge}
						title="Снять фото со смартфона по QR-коду"
						data-testid="btn-open-photo-qr-bridge"
						leftIcon={<QrCode size={15} />}
					>
						Снять с телефона
					</DenteButton>
				)}
				<DenteButton type="button" variant="secondary" size="sm" className="photo-touch-btn photo-action-screen" data-testid="btn-patient-presentation-popout" onClick={() => openPatientPresentationWindow({ clinicName, patientName, mode: 'split' })} title="Показать на весь экран пациента" leftIcon={<ExternalLink size={15} />}>На весь экран</DenteButton>
				{showSaveInHeader && (
					<DenteButton type="button" variant="primary" size="sm" className="photo-touch-btn primary photo-action-save" onClick={() => onSaveProtocol(slotsData, activePresetId)} data-testid="btn-save-photo-protocol" title={hasActiveUploads ? 'Идет фоновая загрузка снимков' : 'Сохранить клинический фотопротокол'} leftIcon={isSaving ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle size={15} />}>
						{isSaving ? 'Сохраняем' : 'Сохранить'}
					</DenteButton>
				)}
			</div>
			<div className="photo-protocol-header-right-mobile">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					className="photo-touch-btn photo-protocol-close-btn"
					onClick={onClose}
					title="Закрыть"
					aria-label="Закрыть"
					leftIcon={<X size={18} />}
				/>
			</div>
		</div>
	);
};
