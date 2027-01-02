import React, { useMemo, useState } from 'react';
import { Camera, ChevronDown, Plus, QrCode, SlidersHorizontal, UploadCloud } from 'lucide-react';
import { PhotoProtocolPreset, PhotoSlotRecord, CLINICAL_PROTOCOLS_REGISTRY } from './photoGridPresets';
import { PhotoSlotCard } from './PhotoSlotCard';
import { DenteButton } from '../ui/DenteButton';
import { DentePopover } from '../ui/DentePopover';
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
	onOpenQrBridge?: (() => void) | undefined;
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
	onOpenQrBridge,
	onTriggerUploadSlot,
	onEditSlot,
	onDeleteSlot,
	onSlotDragOver,
	onSlotDragLeave,
	onSlotDrop,
}) => {
	const [isMobileFilterOpen, setIsMobileFilterOpen] = useState(false);
	const [isMobileAddOpen, setIsMobileAddOpen] = useState(false);

	const visibleSlots = useMemo(() => {
		if (activeFilter === 'extraoral') return preset.slots.filter((s) => s.category === 'extraoral');
		if (activeFilter === 'intraoral') return preset.slots.filter((s) => s.category === 'intraoral');
		return preset.slots;
	}, [preset.slots, activeFilter]);

	const activeFilterLabel =
		activeFilter === 'extraoral' ? 'Лицо' : activeFilter === 'intraoral' ? 'Окклюзия' : 'Все';

	return (
		<div className="photo-grid-six-container">
			{/* Компактная мобильная панель (<=44px): шапка остаётся в 2 полосы, QR-переход доступен сразу */}
			<div className="flex sm:hidden items-center gap-1.5 w-full min-w-0">
				<DentePopover
					open={isMobileFilterOpen}
					onOpenChange={setIsMobileFilterOpen}
					align="start"
					side="bottom"
					widthPx={312}
					ariaLabel="Набор ракурсов и фильтр"
					className="p-3"
					trigger={
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							className="min-h-[44px] h-11 px-2.5 text-xs font-medium min-w-0 shrink"
							aria-expanded={isMobileFilterOpen}
							data-testid="btn-photo-mobile-filter"
							leftIcon={<SlidersHorizontal size={15} />}
							rightIcon={<ChevronDown size={14} />}
						>
							{activeFilter === 'all' ? 'Фильтр' : activeFilterLabel}
						</DenteButton>
					}
				>
					{(close) => (
						<div className="flex flex-col gap-3">
							<div className="flex flex-col gap-1.5">
								<span className="text-xs font-medium text-[var(--ink-muted)]">Набор ракурсов</span>
								<DenteSelect
									ariaLabel="Набор ракурсов фотопротокола"
									value={preset.id}
									onChange={(nextId) => {
										const found = CLINICAL_PROTOCOLS_REGISTRY.find((p) => p.id === nextId);
										if (found) {
											onSelectPreset(found);
											close();
										}
									}}
									options={CLINICAL_PROTOCOLS_REGISTRY.map((p) => ({
										value: p.id,
										label: p.shortNameRu,
									}))}
								/>
							</div>
							<div className="flex flex-col gap-1.5">
								<span className="text-xs font-medium text-[var(--ink-muted)]">Показать ракурсы</span>
								<DenteSegmented
									size="sm"
									fullWidth
									ariaLabel="Фильтр ракурсов фотопротокола"
									value={activeFilter}
									onChange={(val) => {
										if (val === 'all' || val === 'extraoral' || val === 'intraoral') {
											onFilterChange(val);
											close();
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
					)}
				</DentePopover>

				<div className="flex items-center gap-1.5 ml-auto shrink-0">
					{onOpenQrBridge && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							className="min-h-[44px] h-11 px-2.5 text-xs font-medium shrink-0"
							data-testid="btn-mobile-photo-qr-bridge"
							aria-label="Снять с телефона по QR"
							leftIcon={<QrCode size={15} />}
							onClick={onOpenQrBridge}
						>
							QR
						</DenteButton>
					)}

					<DentePopover
						open={isMobileAddOpen}
						onOpenChange={setIsMobileAddOpen}
						align="end"
						side="bottom"
						widthPx={248}
						ariaLabel="Добавить фото в протокол"
						className="p-1.5"
						trigger={
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								className="min-h-[44px] h-11 px-2.5 text-xs font-medium shrink-0"
								aria-expanded={isMobileAddOpen}
								data-testid="btn-photo-mobile-add"
								leftIcon={<Plus size={15} />}
							>
								Добавить
							</DenteButton>
						}
					>
						{(close) => (
							<div className="flex flex-col gap-1" role="menu">
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									fullWidth
									role="menuitem"
									className="justify-start min-h-[44px]"
									leftIcon={<UploadCloud size={15} />}
									onClick={() => {
										close();
										onBatchUploadClick();
									}}
								>
									Загрузить с устройства
								</DenteButton>
								{onNativeCameraCapture && (
									<DenteButton
										type="button"
										variant="ghost"
										size="sm"
										fullWidth
										role="menuitem"
										className="justify-start min-h-[44px]"
										leftIcon={<Camera size={15} />}
										onClick={() => {
											close();
											onNativeCameraCapture();
										}}
									>
										Снять камерой
									</DenteButton>
								)}
							</div>
						)}
					</DentePopover>
				</div>
			</div>

			{/* Десктопный тулбар */}
			<div className="photo-grid-toolbar hidden sm:flex">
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
							Загрузить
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
								Камера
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
