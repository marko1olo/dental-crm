/**
 * Patient Presentation Split Wiper Slider Viewport
 */

import React from 'react';
import { MoveHorizontal, MoveVertical } from 'lucide-react';
import { calculateSplitClipPath } from '../photoProtocolMath';
import { PatientPresentationState } from './types';

interface PresentationSplitViewportProps {
	state: PatientPresentationState;
	sliderContainerRef: React.RefObject<HTMLDivElement | null>;
	onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
	onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => void;
	onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => void;
}

export const PresentationSplitViewport: React.FC<PresentationSplitViewportProps> = ({
	state, sliderContainerRef, onPointerDown, onPointerMove, onPointerUp,
}) => {
	const { beforeImageUrl, afterImageUrl, beforeLabel, afterLabel, beforeShade, afterShade, splitDirection, splitPercent, colors } = state;

	return (
		<div
			ref={sliderContainerRef}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={onPointerUp}
			style={{
				position: 'relative', width: '100%', height: '100%', maxWidth: '1360px', maxHeight: '820px',
				borderRadius: '16px', overflow: 'hidden', boxShadow: '0 20px 50px rgba(0, 0, 0, 0.35)',
				border: `1px solid ${colors.frameBorder}`, cursor: splitDirection === 'vertical' ? 'col-resize' : 'row-resize',
				backgroundColor: '#0b1110',
			}}
		>
			<img
				src={beforeImageUrl} alt={beforeLabel} decoding="async"
				style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', pointerEvents: 'none' }}
			/>
			<div style={{
				position: 'absolute', inset: 0, width: '100%', height: '100%',
				clipPath: calculateSplitClipPath(splitPercent, splitDirection), pointerEvents: 'none',
			}}>
				<img
					src={afterImageUrl} alt={afterLabel} decoding="async"
					style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', pointerEvents: 'none' }}
				/>
			</div>

			<div style={{
				position: 'absolute', pointerEvents: 'none',
				...(splitDirection === 'vertical'
					? { left: `${splitPercent}%`, top: 0, bottom: 0, width: '2px', backgroundColor: '#ffffff', boxShadow: '0 0 12px rgba(13, 148, 136, 0.7)' }
					: { top: `${splitPercent}%`, left: 0, right: 0, height: '2px', backgroundColor: '#ffffff', boxShadow: '0 0 12px rgba(13, 148, 136, 0.7)' }),
			}}>
				<div style={{
					position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%, -50%)',
					width: '44px', height: '44px', borderRadius: '50%', backgroundColor: 'var(--primary)',
					border: '3px solid #ffffff', boxShadow: '0 4px 16px rgba(0, 0, 0, 0.45), 0 0 12px rgba(13, 148, 136, 0.5)',
					display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--primary-fg)',
				}}>
					{splitDirection === 'vertical' ? <MoveHorizontal size={18} /> : <MoveVertical size={18} />}
				</div>
			</div>

			<div
				className="max-sm:top-3 max-sm:left-3 max-sm:bottom-auto sm:bottom-4 sm:left-4 max-sm:px-2.5 max-sm:py-1 sm:px-3.5 sm:py-1.5 max-sm:text-[11px] sm:text-xs"
				style={{
					position: 'absolute', pointerEvents: 'none',
					borderRadius: '10px', backgroundColor: 'rgba(11, 17, 16, 0.85)',
					backdropFilter: 'blur(10px)', border: '1px solid rgba(255, 255, 255, 0.14)',
					fontWeight: 700, color: '#f3f6f5',
				}}
			>
				{beforeLabel} {beforeShade ? `(${beforeShade})` : ''}
			</div>

			<div
				className="bottom-3 right-3 sm:bottom-4 sm:right-4 max-sm:px-2.5 max-sm:py-1 sm:px-3.5 sm:py-1.5 max-sm:text-[11px] sm:text-xs"
				style={{
					position: 'absolute', pointerEvents: 'none',
					borderRadius: '10px', backgroundColor: 'var(--primary)',
					backdropFilter: 'blur(10px)', border: '1px solid rgba(255, 255, 255, 0.2)',
					fontWeight: 700, color: 'var(--primary-fg)', boxShadow: '0 4px 12px rgba(13, 148, 136, 0.3)',
				}}
			>
				{afterLabel} {afterShade ? `(${afterShade})` : ''}
			</div>
		</div>
	);
};
