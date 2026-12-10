import React from 'react';
import { Camera, Sliders, Upload, Trash2, FlipHorizontal, RotateCw, Link as LinkIcon } from 'lucide-react';
import { PhotoProtocolSlotDefinition, PhotoSlotRecord } from './photoGridPresets';
import { PhotoTriageBadge } from './PhotoTriageBadge';
import { DenteButton } from '../ui/DenteButton';

export interface PhotoSlotCardProps {
	slotDef: PhotoProtocolSlotDefinition;
	record: PhotoSlotRecord;
	isDragActive: boolean;
	onUploadClick: () => void;
	onEditClick: () => void;
	onDeleteClick: (e: React.MouseEvent) => void;
	onDragOver: (e: React.DragEvent) => void;
	onDragLeave: (e: React.DragEvent) => void;
	onDrop: (e: React.DragEvent) => void;
}

export const PhotoSlotCard: React.FC<PhotoSlotCardProps> = ({
	slotDef,
	record,
	isDragActive,
	onUploadClick,
	onEditClick,
	onDeleteClick,
	onDragOver,
	onDragLeave,
	onDrop,
}) => {
	const displayImage = record.previewUrl || record.imageUrl;
	const hasImage = Boolean(displayImage);

	return (
		<div
			className={`photo-slot-card ${hasImage ? 'has-image' : ''} ${isDragActive ? 'drag-active' : ''}`}
			onDragOver={onDragOver}
			onDragLeave={onDragLeave}
			onDrop={onDrop}
		>
			<div className="photo-slot-header">
				<span style={{ fontWeight: 700 }}>{slotDef.shortLabelRu}</span>
				<span className={`photo-category-pill ${slotDef.category}`}>
					{slotDef.category === 'extraoral' ? 'Лицо' : 'Окклюзия'}
				</span>
			</div>

			<div className="photo-slot-viewport" onClick={() => !hasImage && onUploadClick()}>
				{hasImage ? (
					<div className="photo-image-container">
						<img
							src={displayImage}
							alt={slotDef.titleRu}
							loading="lazy"
							decoding="async"
							className="photo-image-preview"
							style={{
								transform: `rotate(${record.rotationDegrees || 0}deg) scaleX(${record.flipHorizontal ? -1 : 1}) scaleY(${record.flipVertical ? -1 : 1})`,
								filter: `brightness(${100 + (record.brightness || 0)}%) contrast(${100 + (record.contrast || 0)}%)`
							}}
						/>
						{record.isUploading && (
							<div
								style={{
									position: 'absolute',
									inset: 0,
									background: 'rgba(15, 23, 42, 0.55)',
									display: 'flex',
									alignItems: 'center',
									justifyContent: 'center',
									backdropFilter: 'blur(2px)',
									color: '#ffffff',
									fontSize: '11px',
									fontWeight: 600,
									gap: '6px',
									zIndex: 10,
								}}
							>
								<div style={{ width: 14, height: 14, border: '2px solid rgba(255,255,255,0.3)', borderTopColor: '#ffffff', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
								<span>Загрузка...</span>
							</div>
						)}
						<div className="photo-slot-badges">
							{record.toothCode && <span className="photo-mini-badge tooth-badge" title={`Привязан к зубу #${record.toothCode}`}>Зуб #{record.toothCode}</span>}
							{record.flipHorizontal && <span className="photo-mini-badge"><FlipHorizontal size={10} /> Зеркало (H)</span>}
							{(record.rotationDegrees || 0) !== 0 && <span className="photo-mini-badge"><RotateCw size={10} /> {record.rotationDegrees}°</span>}
							{record.detectedVitaShade && <span className="photo-mini-badge shade-badge">VITA {record.detectedVitaShade}</span>}
							{(record.paired_document_id || record.paired_photo_id) && <span className="photo-mini-badge paired-badge" title="Снимок спарен для сравнения До/После"><LinkIcon size={10} /> До/После</span>}
						</div>
						{record.triage ? (
							<div className="photo-slot-triage-overlay">
								<PhotoTriageBadge triage={record.triage} compact />
							</div>
						) : null}
					</div>
				) : (
					<div className="photo-silhouette-guide">
						<svg viewBox="0 0 200 200" className="photo-silhouette-svg"><path d={slotDef.silhouetteSvgPath} /></svg>
						<div className="photo-silhouette-label">Нажмите или перетащите фото</div>
						<div style={{ fontSize: '11px', color: 'var(--ink-muted)' }}>{slotDef.magnification} • {slotDef.recommendedAspectRatio}</div>
					</div>
				)}
			</div>

			<div className="photo-slot-actions">
				{hasImage ? (
					<>
						<DenteButton type="button" variant="secondary" size="sm" className="photo-touch-btn" onClick={onEditClick} title="Настроить и выбрать оттенок VITA" leftIcon={<Sliders size={15} />}>
							Настроить
						</DenteButton>
						<div style={{ display: 'flex', gap: '4px' }}>
							<DenteButton type="button" variant="secondary" size="sm" className="photo-touch-btn" onClick={onUploadClick} title="Заменить снимок" aria-label="Заменить снимок"><Upload size={14} /></DenteButton>
							<DenteButton type="button" variant="destructive-ghost" size="sm" className="photo-touch-btn danger" onClick={onDeleteClick} title="Удалить" aria-label="Удалить"><Trash2 size={14} /></DenteButton>
						</div>
					</>
				) : (
					<DenteButton type="button" variant="secondary" size="sm" fullWidth className="photo-touch-btn secondary" onClick={onUploadClick} leftIcon={<Camera size={15} />}>
						Загрузить кадр
					</DenteButton>
				)}
			</div>
		</div>
	);
};

export default PhotoSlotCard;
