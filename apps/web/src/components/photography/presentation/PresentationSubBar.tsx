/**
 * Patient Presentation Sub-bar Component (VITA Shades, Direction, Blend Range)
 */

import React from 'react';
import { MoveHorizontal, MoveVertical } from 'lucide-react';
import { PatientPresentationState } from './types';
import { DenteButton } from '../../ui/DenteButton';

interface PresentationSubBarProps {
	state: PatientPresentationState;
	onSplitDirectionToggle: () => void;
	onBlendOpacityChange: (val: number) => void;
}

export const PresentationSubBar: React.FC<PresentationSubBarProps> = ({
	state, onSplitDirectionToggle, onBlendOpacityChange,
}) => {
	const { beforeShade, afterShade, mode, splitDirection, splitPercent, blendOpacity, colors } = state;

	return (
		<div style={{
			minHeight: '48px', padding: '8px 16px', display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px',
			justifyContent: 'space-between', backgroundColor: colors.subBarBg,
			borderBottom: `1px solid ${colors.subBarBorder}`, flexShrink: 0, fontSize: '13px',
		}}>
			<div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
				{beforeShade && afterShade ? (
					<div style={{
						display: 'inline-flex', alignItems: 'center', gap: '8px',
						backgroundColor: 'var(--paper-soft)', padding: '4px 12px',
						borderRadius: '8px', border: '1px solid var(--line)',
					}}>
						<span style={{ color: '#94a3b8' }}>Цвет эмали:</span>
						<span style={{ color: '#f59e0b', fontWeight: 700 }}>{beforeShade}</span>
						<span style={{ color: '#64748b' }}>→</span>
						<span style={{ color: '#38bdf8', fontWeight: 700 }}>{afterShade}</span>
					</div>
				) : (
					<span style={{ color: '#64748b' }}>Интерактивное сопоставление клинических результатов</span>
				)}
			</div>

			<div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
				{mode === 'split' && (
					<div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
						<span style={{ color: '#94a3b8', fontSize: '12px' }}>Направление шторки:</span>
						<DenteButton type="button" variant="secondary" size="sm" onClick={onSplitDirectionToggle} leftIcon={splitDirection === 'vertical' ? <MoveHorizontal size={14} /> : <MoveVertical size={14} />} className="text-xs">
							{splitDirection === 'vertical' ? 'По вертикали' : 'По горизонтали'}
						</DenteButton>
						<span style={{ color: '#38bdf8', fontWeight: 700, fontSize: '12px', marginLeft: '8px' }}>
							{splitPercent}%
						</span>
					</div>
				)}

				{mode === 'blend' && (
					<div style={{ display: 'flex', alignItems: 'center', gap: '12px', width: '280px' }}>
						<span style={{ color: '#94a3b8', fontSize: '12px' }}>Прозрачность:</span>
						<input
							type="range" min="0" max="1" step="0.02" value={blendOpacity}
							onChange={(e) => onBlendOpacityChange(parseFloat(e.target.value))}
							style={{ flex: 1, accentColor: '#0ea5e9' }}
						/>
						<span style={{ color: '#38bdf8', fontWeight: 700, fontSize: '12px', minWidth: '36px' }}>
							{Math.round(blendOpacity * 100)}%
						</span>
					</div>
				)}
			</div>
		</div>
	);
};
