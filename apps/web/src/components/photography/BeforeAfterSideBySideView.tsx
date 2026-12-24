import React from 'react';
import { Camera, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import { DenteButton } from '../ui/DenteButton';
import type { PhotoSlotRecord } from './photoGridPresets';
import { getSlotDefinitionById } from './photoGridPresets';

export interface BeforeAfterSideBySideViewProps {
	beforeSlotRecord: PhotoSlotRecord;
	afterSlotRecord: PhotoSlotRecord;
	beforeSlotId: string;
	afterSlotId: string;
	beforeShade?: string | undefined;
	afterShade?: string | undefined;
	zoomScale: number;
	beforeRotation: number;
	afterRotation: number;
	panOffset: { x: number; y: number };
	onZoomIn: () => void;
	onZoomOut: () => void;
	onResetAlignment: () => void;
}

export const BeforeAfterSideBySideView: React.FC<BeforeAfterSideBySideViewProps> = ({
	beforeSlotRecord,
	afterSlotRecord,
	beforeSlotId,
	afterSlotId,
	beforeShade,
	afterShade,
	zoomScale,
	beforeRotation,
	afterRotation,
	panOffset,
	onZoomIn,
	onZoomOut,
	onResetAlignment,
}) => {
	const panelStyle: React.CSSProperties = { background: 'var(--paper-strong, #020617)', borderRadius: '16px', overflow: 'hidden', position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center' };

	return (
		<div style={{ position: 'relative', width: '100%', maxWidth: '1100px' }}>
			<div style={{ position: 'absolute', top: '12px', right: '12px', display: 'flex', gap: '6px', zIndex: 30 }}>
				<DenteButton type="button" variant="secondary" size="sm" className="photo-touch-btn min-w-[36px] px-2 bg-[var(--paper-strong)]/85 text-white border-white/15 hover:bg-[var(--paper-strong)]" onClick={onZoomIn} title="Увеличить" aria-label="Увеличить" leftIcon={<ZoomIn size={16} className="shrink-0 text-current" />} />
				<DenteButton type="button" variant="secondary" size="sm" className="photo-touch-btn min-w-[36px] px-2 bg-[var(--paper-strong)]/85 text-white border-white/15 hover:bg-[var(--paper-strong)]" onClick={onZoomOut} title="Уменьшить" aria-label="Уменьшить" leftIcon={<ZoomOut size={16} className="shrink-0 text-current" />} />
				<DenteButton type="button" variant="secondary" size="sm" className="photo-touch-btn min-w-[36px] px-2 bg-[var(--paper-strong)]/85 text-white border-white/15 hover:bg-[var(--paper-strong)]" onClick={onResetAlignment} title="Сброс 1:1" aria-label="Сброс 1:1" leftIcon={<RotateCcw size={16} className="shrink-0 text-current" />} />
			</div>

			<div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px', width: '100%', height: '520px' }}>
				<div style={panelStyle}>
					{(beforeSlotRecord.previewUrl || beforeSlotRecord.imageUrl) ? (
						<img src={beforeSlotRecord.previewUrl || beforeSlotRecord.imageUrl} alt="До лечения" style={{ width: '100%', height: '100%', objectFit: 'contain', transform: `scale(${zoomScale}) rotate(${beforeRotation}deg) translate(${panOffset.x}px, ${panOffset.y}px)` }} />
					) : (
						<div data-testid="side-by-side-before-placeholder" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px', color: 'var(--muted, #64748b)' }}>
							<Camera size={32} style={{ opacity: 0.5 }} /><span style={{ fontSize: '12px', fontWeight: 600 }}>Нет кадра «До»</span>
						</div>
					)}
					<div className="ba-pill-tag before" style={{ position: 'absolute', bottom: '12px', left: '12px', background: 'rgba(15, 23, 42, 0.85)', color: 'var(--teal-light, #38bdf8)', padding: '4px 10px', borderRadius: '12px', fontSize: '12px', fontWeight: 800 }}>
						ДО: {getSlotDefinitionById(beforeSlotId)?.shortLabelRu || 'До'}{beforeShade ? ` (${beforeShade})` : ''}
					</div>
				</div>

				<div style={panelStyle}>
					{(afterSlotRecord.previewUrl || afterSlotRecord.imageUrl) ? (
						<img src={afterSlotRecord.previewUrl || afterSlotRecord.imageUrl} alt="После лечения" style={{ width: '100%', height: '100%', objectFit: 'contain', transform: `scale(${zoomScale}) rotate(${afterRotation}deg) translate(${panOffset.x}px, ${panOffset.y}px)` }} />
					) : (
						<div data-testid="side-by-side-after-placeholder" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px', color: 'var(--muted, #64748b)' }}>
							<Camera size={32} style={{ opacity: 0.5 }} /><span style={{ fontSize: '12px', fontWeight: 600 }}>Нет кадра «После»</span>
						</div>
					)}
					<div className="ba-pill-tag after" style={{ position: 'absolute', bottom: '12px', right: '12px', background: 'rgba(15, 23, 42, 0.85)', color: 'var(--green, #4ade80)', padding: '4px 10px', borderRadius: '12px', fontSize: '12px', fontWeight: 800 }}>
						ПОСЛЕ: {getSlotDefinitionById(afterSlotId)?.shortLabelRu || 'После'}{afterShade ? ` (${afterShade})` : ''}
					</div>
				</div>
			</div>
		</div>
	);
};

export default BeforeAfterSideBySideView;
