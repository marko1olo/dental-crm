import React, { useMemo } from 'react';
import { Camera, UploadCloud } from 'lucide-react';
import { PhotoProtocolPreset, PhotoSlotRecord, CLINICAL_PROTOCOLS_REGISTRY } from './photoGridPresets';
import { PhotoSlotCard } from './PhotoSlotCard';
import { DenteButton } from '../ui/DenteButton';
import { DenteSelect } from '../ui/DenteSelect';
import { DenteSegmented } from '../ui/DenteSegmented';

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
						<DenteSelect
							ariaLabel="Набор ракурсов фотопротокола"
							value={preset.id}
							onChange={(nextId) => {
								const found = CLINICAL_PROTOCOLS_REGISTRY.find((p) => p.id === nextId);
								if (found) onSelectPreset(found);
							}}
							data-testid="photo-preset-select"
							options={CLINICAL_PROTOCOLS_REGISTRY.map((p) => ({
								value: p.id,
								label: p.shortNameRu,
							}))}
						/>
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
							aria-label="Загрузить снимки"
							leftIcon={<UploadCloud size={15} />}
						>
							<span className="max-sm:sr-only">Загрузить</span>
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
								aria-label="Снять камерой"
								leftIcon={<Camera size={15} />}
							>
								<span className="max-sm:sr-only">Камера</span>
							</DenteButton>
						)}
					</div>
				</div>
				<div className="photo-grid-filters">
					<DenteSegmented
						size="sm"
						ariaLabel="Фильтр ракурсов фотопротокола"
						value={activeFilter}
						onChange={(val) => {
							if (val === 'all' || val === 'extraoral' || val === 'intraoral') {
								onFilterChange(val);
							}
						}}
						options={[
							{ value: 'all', label: 'Все' },
							{ value: 'extraoral', label: 'Лицо' },
							{ value: 'intraoral', label: 'Окклюзия' },
						]}
					/>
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
