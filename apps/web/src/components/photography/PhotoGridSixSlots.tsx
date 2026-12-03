import React, { useMemo } from 'react';
import { Camera, UploadCloud } from 'lucide-react';
import { PhotoProtocolPreset, PhotoSlotRecord, CLINICAL_PROTOCOLS_REGISTRY } from './photoGridPresets';
import { PhotoSlotCard } from './PhotoSlotCard';
import { DenteButton } from '../ui/DenteButton';

export interface PhotoGridSixSlotsProps {
	preset: PhotoProtocolPreset;
	slotsData: Record<string, PhotoSlotRecord>;
	activeFilter: 'all' | 'extraoral' | 'intraoral';
	dragOverSlotId: string | null;
	onSelectPreset: (preset: PhotoProtocolPreset) => void;
	onFilterChange: (filter: 'all' | 'extraoral' | 'intraoral') => void;
	onBatchUploadClick: () => void;
	onNativeCameraCapture?: () => void;
	onTriggerUploadSlot: (slotId: string) => void;
	onEditSlot: (slotId: string) => void;
	onDeleteSlot: (slotId: string, e: React.MouseEvent) => void;
	onSlotDragOver: (e: React.DragEvent, slotId: string) => void;
	onSlotDragLeave: () => void;
	onSlotDrop: (e: React.DragEvent, slotId: string) => void;
}

export const PhotoGridSixSlots: React.FC<PhotoGridSixSlotsProps> = ({
	preset,
	slotsData,
	activeFilter,
	dragOverSlotId,
	onSelectPreset,
	onFilterChange,
	onBatchUploadClick,
	onNativeCameraCapture,
	onTriggerUploadSlot,
	onEditSlot,
	onDeleteSlot,
	onSlotDragOver,
	onSlotDragLeave,
	onSlotDrop,
}) => {
	const visibleSlots = useMemo(() => {
		if (activeFilter === 'extraoral') return preset.slots.filter((s) => s.category === 'extraoral');
		if (activeFilter === 'intraoral') return preset.slots.filter((s) => s.category === 'intraoral');
		return preset.slots;
	}, [preset.slots, activeFilter]);

	return (
		<div className="photo-grid-six-container">
			<div className="photo-grid-toolbar">
				<div className="photo-grid-controls-left">
					<div className="photo-grid-presets-row">
						<span className="photo-grid-presets-label">Пресет:</span>
						<div className="photo-grid-presets-scroll">
							{CLINICAL_PROTOCOLS_REGISTRY.map((p) => (
								<DenteButton
									key={p.id}
									type="button"
									variant="secondary"
									size="sm"
									data-testid={`btn-preset-${p.id}`}
									className={`photo-touch-btn photo-preset-btn text-xs ${preset.id === p.id ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)] font-semibold' : ''}`}
									onClick={() => onSelectPreset(p)}
								>
									{p.shortNameRu}
								</DenteButton>
							))}
						</div>
					</div>
					<div className="photo-grid-upload-actions">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							className="photo-touch-btn text-xs font-semibold"
							data-testid="btn-batch-photo-upload"
							onClick={onBatchUploadClick}
							title="Пакетная загрузка снимков"
							leftIcon={<UploadCloud size={15} />}
						>
							Пакетная загрузка
						</DenteButton>
						{onNativeCameraCapture && (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								className="photo-touch-btn text-xs font-semibold"
								data-testid="btn-native-camera-capture"
								onClick={onNativeCameraCapture}
								title="Снять снимок камерой устройства"
								leftIcon={<Camera size={15} />}
							>
								Снять камерой
							</DenteButton>
						)}
					</div>
				</div>
				<div className="photo-grid-filters">
					{(['all', 'extraoral', 'intraoral'] as const).map((filter) => (
						<DenteButton
							key={filter}
							type="button"
							variant="secondary"
							size="sm"
							className={`photo-touch-btn photo-filter-btn text-xs ${activeFilter === filter ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)] font-semibold' : ''}`}
							onClick={() => onFilterChange(filter)}
						>
							{filter === 'all' ? 'Все' : filter === 'extraoral' ? 'Лицо' : 'Окклюзия'}
						</DenteButton>
					))}
				</div>
			</div>

			<div className="photo-slots-grid">
				{visibleSlots.map((slotDef) => (
					<PhotoSlotCard
						key={slotDef.id}
						slotDef={slotDef}
						record={slotsData[slotDef.id] || { slotId: slotDef.id }}
						isDragActive={dragOverSlotId === slotDef.id}
						onUploadClick={() => onTriggerUploadSlot(slotDef.id)}
						onEditClick={() => onEditSlot(slotDef.id)}
						onDeleteClick={(e) => onDeleteSlot(slotDef.id, e)}
						onDragOver={(e) => onSlotDragOver(e, slotDef.id)}
						onDragLeave={onSlotDragLeave}
						onDrop={(e) => onSlotDrop(e, slotDef.id)}
					/>
				))}
			</div>
		</div>
	);
};

export default PhotoGridSixSlots;
