import React from 'react';
import { Camera, ExternalLink } from 'lucide-react';
import { DenteButton } from '../ui/DenteButton';
import { DenteSlider } from '../ui/DenteSlider';
import type { PhotoSlotRecord } from './photoGridPresets';
import { openPatientPresentationWindow } from './presentationSyncProtocol';

export interface BeforeAfterBlendViewProps {
	beforeSlotRecord: PhotoSlotRecord;
	afterSlotRecord: PhotoSlotRecord;
	blendOpacity: number;
	onBlendOpacityChange: (val: number) => void;
	clinicName?: string;
	patientName?: string;
	onOpenPatientPresentation?: () => void;
}

export const BeforeAfterBlendView: React.FC<BeforeAfterBlendViewProps> = ({
	beforeSlotRecord,
	afterSlotRecord,
	blendOpacity,
	onBlendOpacityChange,
	clinicName = 'DENTE CLINIC',
	patientName = '',
	onOpenPatientPresentation,
}) => {
	const handlePopout = () => {
		if (onOpenPatientPresentation) {
			onOpenPatientPresentation();
		} else {
			openPatientPresentationWindow({
				beforeImageUrl: beforeSlotRecord.previewUrl || beforeSlotRecord.imageUrl,
				afterImageUrl: afterSlotRecord.previewUrl || afterSlotRecord.imageUrl,
				beforeShade: beforeSlotRecord.detectedVitaShade,
				afterShade: afterSlotRecord.detectedVitaShade,
				blendOpacity,
				mode: 'blend',
				clinicName,
				patientName,
			});
		}
	};

	return (
		<div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px', width: '100%', maxWidth: '1100px' }}>
			<div className="flex items-center gap-3 w-full flex-wrap">
				<DenteSlider
					label="Прозрачность наложения"
					min={0}
					max={1}
					step={0.05}
					value={blendOpacity}
					onChange={onBlendOpacityChange}
					formatValue={(val) => `${Math.round(val * 100)}%`}
					className="flex-1 min-w-[200px]"
				/>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					className="photo-touch-btn ml-auto font-semibold"
					data-testid="btn-patient-presentation-popout"
					onClick={handlePopout}
					title="Показать на экране пациента перед креслом (2-й монитор / ТВ)"
					leftIcon={<ExternalLink size={15} />}
				>
					Экран пациента
				</DenteButton>
			</div>

			<div style={{ position: 'relative', width: '100%', height: '520px', background: 'var(--paper-strong, #020617)', borderRadius: '16px', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
				{(beforeSlotRecord.previewUrl || beforeSlotRecord.imageUrl) && (
					<img src={beforeSlotRecord.previewUrl || beforeSlotRecord.imageUrl} alt="До" loading="lazy" decoding="async" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain' }} />
				)}
				{(afterSlotRecord.previewUrl || afterSlotRecord.imageUrl) && (
					<img src={afterSlotRecord.previewUrl || afterSlotRecord.imageUrl} alt="После" loading="lazy" decoding="async" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', opacity: blendOpacity }} />
				)}
				{!(beforeSlotRecord.previewUrl || beforeSlotRecord.imageUrl) && !(afterSlotRecord.previewUrl || afterSlotRecord.imageUrl) && (
					<div
						data-testid="blend-empty-placeholder"
						style={{
							display: 'flex',
							flexDirection: 'column',
							alignItems: 'center',
							justifyContent: 'center',
							gap: '8px',
							color: 'var(--muted, #64748b)',
						}}
					>
						<Camera size={36} style={{ opacity: 0.5 }} />
						<span style={{ fontSize: '13px', fontWeight: 600 }}>Кадры «До» и «После» не загружены</span>
					</div>
				)}
			</div>
		</div>
	);
};

export default BeforeAfterBlendView;
