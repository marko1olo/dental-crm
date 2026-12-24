import React, { useState } from 'react';
import { RotateCw, FlipHorizontal, Sun, Sliders, Check } from 'lucide-react';
import { PhotoProtocolSlotDefinition, PhotoSlotRecord } from './photoGridPresets';
import { VitaShadeSelector } from './VitaShadeSelector';
import { DenteButton } from '../ui/DenteButton';
import { DenteInput } from '../ui/DenteInput';
import { DenteSlider } from '../ui/DenteSlider';

export interface PhotoCalibrationDrawerProps {
	slotDef: PhotoProtocolSlotDefinition;
	record: PhotoSlotRecord;
	onClose: () => void;
	onUpdateRecord: (updates: Partial<PhotoSlotRecord>) => void;
}

export const PhotoCalibrationDrawer: React.FC<PhotoCalibrationDrawerProps> = ({
	slotDef,
	record,
	onClose,
	onUpdateRecord,
}) => {
	const [selectedShade, setSelectedShade] = useState(record.detectedVitaShade ?? '');

	const handleRotate = () => {
		const nextRot = ((record.rotationDegrees || 0) + 90) % 360;
		onUpdateRecord({ rotationDegrees: nextRot });
	};

	const handleFlip = () => {
		onUpdateRecord({ flipHorizontal: !record.flipHorizontal });
	};

	const handleShade = (code: string) => {
		setSelectedShade(code);
		onUpdateRecord({ detectedVitaShade: code });
	};

	return (
		<div className="photo-calibration-drawer" style={{ display: 'flex', flexDirection: 'column', gap: '12px', padding: '16px', background: 'var(--paper, #fff)', borderRadius: '12px', border: '1px solid var(--line, #e2e8f0)', maxWidth: '640px', margin: '0 auto', width: '100%' }}>
			<div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
				<div>
					<h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800 }}>{slotDef.titleRu}</h3>
					<span style={{ fontSize: '12px', color: 'var(--muted, #64748b)' }}>Быстрая настройка ракурса и цвета</span>
				</div>
				<DenteButton type="button" variant="primary" size="sm" className="photo-touch-btn primary px-3 text-xs font-bold" onClick={onClose} leftIcon={<Check size={14} />}>
					Готово
				</DenteButton>
			</div>

			{(record.previewUrl || record.imageUrl) && (
				<div style={{ position: 'relative', width: '100%', height: '240px', background: '#020617', borderRadius: '8px', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
					<img
						src={record.previewUrl || record.imageUrl}
						alt={slotDef.titleRu}
						style={{
							maxHeight: '100%',
							maxWidth: '100%',
							objectFit: 'contain',
							transform: `rotate(${record.rotationDegrees || 0}deg) scaleX(${record.flipHorizontal ? -1 : 1})`,
							filter: `brightness(${100 + (record.brightness || 0)}%) contrast(${100 + (record.contrast || 0)}%)`,
						}}
					/>
				</div>
			)}

			<div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
				<DenteButton type="button" variant="secondary" size="sm" className="photo-touch-btn text-xs" onClick={handleRotate} leftIcon={<RotateCw size={14} />}>
					Повернуть 90° ({record.rotationDegrees || 0}°)
				</DenteButton>
				<DenteButton type="button" variant={record.flipHorizontal ? 'primary' : 'secondary'} size="sm" className={`photo-touch-btn text-xs ${record.flipHorizontal ? 'primary' : ''}`} onClick={handleFlip} leftIcon={<FlipHorizontal size={14} />}>
					Зеркало
				</DenteButton>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
				<DenteSlider
					label="Яркость"
					min={-50}
					max={50}
					step={1}
					value={record.brightness || 0}
					onChange={(val) => onUpdateRecord({ brightness: val })}
					unit="%"
				/>
				<DenteSlider
					label="Контраст"
					min={-50}
					max={50}
					step={1}
					value={record.contrast || 0}
					onChange={(val) => onUpdateRecord({ contrast: val })}
					unit="%"
				/>
			</div>

			<div className="flex items-center gap-2 flex-wrap">
				<label className="text-xs font-bold text-[var(--ink)]">Привязка к зубу FDI:</label>
				<DenteInput
					placeholder="Напр. 16, 21, 36..."
					value={record.toothCode ? String(record.toothCode) : ''}
					onChange={(e) => onUpdateRecord({ toothCode: e.target.value.trim() })}
					data-testid="input-photo-tooth-code"
					className="w-32 font-bold"
				/>
				<span className="text-[11px] text-[var(--muted)]">(прикрепление к зубной формуле)</span>
			</div>

			<div>
				<div style={{ fontSize: '12px', fontWeight: 700, marginBottom: '6px', color: 'var(--ink, #0f172a)' }}>
					Шкала VITA (оттенок зуба): {selectedShade || 'не выбран'}
				</div>
				<VitaShadeSelector
					compact
					afterShadeCode={selectedShade}
					onAfterShadeChange={(code) => handleShade(code)}
					onBeforeShadeChange={() => {}}
				/>
			</div>
		</div>
	);
};

export default PhotoCalibrationDrawer;
