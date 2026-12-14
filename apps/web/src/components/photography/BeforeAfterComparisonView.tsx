import React, { useState } from 'react';
import { MoveHorizontal, Columns, Layers, ExternalLink } from 'lucide-react';
import { DenteButton } from '../ui/DenteButton';
import { DenteSegmented } from '../ui/DenteSegmented';
import { DenteSelect } from '../ui/DenteSelect';
import { PhotoProtocolPreset, PhotoSlotRecord } from './photoGridPresets';
import { BeforeAfterSplitSlider } from './BeforeAfterSplitSlider';
import { BeforeAfterSideBySideView } from './BeforeAfterSideBySideView';
import { BeforeAfterBlendView } from './BeforeAfterBlendView';
import { openPatientPresentationWindow } from './presentationSyncProtocol';

export interface BeforeAfterComparisonViewProps {
	preset: PhotoProtocolPreset;
	slotsData: Record<string, PhotoSlotRecord>;
	beforeSlotId: string;
	afterSlotId: string;
	beforePhotoUrl?: string;
	afterPhotoUrl?: string;
	clinicName?: string;
	patientName?: string;
	patientCardNumber?: string;
	doctorName?: string;
	onBeforeSlotChange?: (id: string) => void;
	onAfterSlotChange?: (id: string) => void;
	onUpdateSlotRecord?: (slotId: string, updates: Partial<PhotoSlotRecord>) => void;
}

export const BeforeAfterComparisonView: React.FC<BeforeAfterComparisonViewProps> = ({
	preset, slotsData, beforeSlotId, afterSlotId, beforePhotoUrl, afterPhotoUrl,
	clinicName = 'DENTE CLINIC', patientName = '', onBeforeSlotChange, onAfterSlotChange,
}) => {
	const [viewMode, setViewMode] = useState<'split' | 'side_by_side' | 'blend'>('split');
	const [zoomScale, setZoomScale] = useState(1.0);
	const [blendOpacity, setBlendOpacity] = useState(0.5);

	const beforeRec = slotsData[beforeSlotId] || { slotId: beforeSlotId };
	const afterRec = slotsData[afterSlotId] || { slotId: afterSlotId };
	const beforeImg = beforePhotoUrl || beforeRec.previewUrl || beforeRec.imageUrl;
	const afterImg = afterPhotoUrl || afterRec.previewUrl || afterRec.imageUrl;

	const handlePopout = () => {
		openPatientPresentationWindow({
			beforeImageUrl: beforeImg, afterImageUrl: afterImg, beforeShade: beforeRec.detectedVitaShade,
			afterShade: afterRec.detectedVitaShade, blendOpacity, mode: viewMode === 'blend' ? 'blend' : 'split',
			clinicName, patientName,
		});
	};

	return (
		<div className="flex flex-col gap-3 w-full items-center">
			<div className="flex justify-between items-center flex-wrap gap-2 w-full">
				<div className="flex items-center gap-2 flex-wrap">
					<span className="text-xs font-semibold text-[var(--ink-muted)]">До:</span>
					<DenteSelect
						ariaLabel="Снимок До"
						value={beforeSlotId}
						onChange={(value) => onBeforeSlotChange?.(value)}
						options={preset.slots.map((s) => ({
							value: s.id,
							label: s.shortLabelRu,
						}))}
					/>
					<span className="text-xs font-semibold text-[var(--ink-muted)]">После:</span>
					<DenteSelect
						ariaLabel="Снимок После"
						value={afterSlotId}
						onChange={(value) => onAfterSlotChange?.(value)}
						options={preset.slots.map((s) => ({
							value: s.id,
							label: s.shortLabelRu,
						}))}
					/>
				</div>
				<div className="flex gap-1.5 items-center flex-wrap">
					<DenteSegmented
						ariaLabel="Режим сравнения До и После"
						size="sm"
						value={viewMode}
						onChange={setViewMode}
						options={[
							{ value: 'split', label: 'Сплит', icon: <MoveHorizontal className="w-3.5 h-3.5 shrink-0" /> },
							{ value: 'side_by_side', label: 'Рядом', icon: <Columns className="w-3.5 h-3.5 shrink-0" /> },
							{ value: 'blend', label: 'Наложение', icon: <Layers className="w-3.5 h-3.5 shrink-0" /> },
						]}
					/>
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						data-testid="btn-patient-presentation-popout"
						onClick={handlePopout}
						title="Экран пациента"
						leftIcon={<ExternalLink className="w-3.5 h-3.5 shrink-0" />}
						className="text-xs font-medium"
					>
						Экран
					</DenteButton>
				</div>
			</div>

			{viewMode === 'split' && (
				<BeforeAfterSplitSlider beforeImageUrl={beforeImg} afterImageUrl={afterImg} beforeLabel={preset.slots.find((s) => s.id === beforeSlotId)?.shortLabelRu || 'До'} afterLabel={preset.slots.find((s) => s.id === afterSlotId)?.shortLabelRu || 'После'} beforeShade={beforeRec.detectedVitaShade} afterShade={afterRec.detectedVitaShade} onSwap={() => { onBeforeSlotChange?.(afterSlotId); onAfterSlotChange?.(beforeSlotId); }} />
			)}
			{viewMode === 'side_by_side' && (
				<BeforeAfterSideBySideView beforeSlotRecord={beforeRec} afterSlotRecord={afterRec} beforeSlotId={beforeSlotId} afterSlotId={afterSlotId} beforeShade={beforeRec.detectedVitaShade || 'A3'} afterShade={afterRec.detectedVitaShade || 'A1'} zoomScale={zoomScale} beforeRotation={beforeRec.rotationDegrees || 0} afterRotation={afterRec.rotationDegrees || 0} panOffset={{ x: 0, y: 0 }} onZoomIn={() => setZoomScale((z) => Math.min(2.5, z + 0.2))} onZoomOut={() => setZoomScale((z) => Math.max(0.5, z - 0.2))} onResetAlignment={() => setZoomScale(1.0)} />
			)}
			{viewMode === 'blend' && (
				<BeforeAfterBlendView beforeSlotRecord={beforeRec} afterSlotRecord={afterRec} blendOpacity={blendOpacity} onBlendOpacityChange={setBlendOpacity} clinicName={clinicName} patientName={patientName} />
			)}
		</div>
	);
};

export default BeforeAfterComparisonView;
