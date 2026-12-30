/**
 * Patient Presentation Side-by-Side Viewport
 */

import React from 'react';
import { PatientPresentationState } from './types';

export const PresentationSideBySideViewport: React.FC<{ state: PatientPresentationState }> = ({ state }) => {
	const { beforeImageUrl, afterImageUrl, beforeLabel, afterLabel, beforeShade, afterShade, colors } = state;

	return (
		<div className="grid grid-cols-1 md:grid-cols-2 gap-4 w-full h-full max-w-[1360px] max-h-[820px]">
			<div style={{
				position: 'relative', borderRadius: '16px', overflow: 'hidden', backgroundColor: colors.cardBg,
				border: `1px solid ${colors.frameBorder}`, boxShadow: '0 12px 36px rgba(0, 0, 0, 0.35)',
				display: 'flex', alignItems: 'center', justifyContent: 'center',
			}}>
				<img src={beforeImageUrl} alt={beforeLabel} decoding="async" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
				<div style={{
					position: 'absolute', top: '16px', left: '16px', padding: '6px 14px', borderRadius: '8px',
					backgroundColor: 'rgba(11, 17, 16, 0.85)', border: '1px solid rgba(255, 255, 255, 0.12)',
					fontSize: '13px', fontWeight: 700, color: '#e9f2ef',
				}}>
					{beforeLabel} {beforeShade ? `• ${beforeShade}` : ''}
				</div>
			</div>

			<div style={{
				position: 'relative', borderRadius: '16px', overflow: 'hidden', backgroundColor: colors.cardBg,
				border: '1px solid rgba(13, 148, 136, 0.35)', boxShadow: '0 12px 36px rgba(13, 148, 136, 0.15)',
				display: 'flex', alignItems: 'center', justifyContent: 'center',
			}}>
				<img src={afterImageUrl} alt={afterLabel} decoding="async" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
				<div style={{
					position: 'absolute', top: '16px', left: '16px', padding: '6px 14px', borderRadius: '8px',
					backgroundColor: 'var(--primary)', border: '1px solid rgba(255, 255, 255, 0.2)',
					fontSize: '13px', fontWeight: 700, color: 'var(--primary-fg)',
				}}>
					{afterLabel} {afterShade ? `• ${afterShade}` : ''}
				</div>
			</div>
		</div>
	);
};
