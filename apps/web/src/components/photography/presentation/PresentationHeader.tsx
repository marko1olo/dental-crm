/**
 * Patient Presentation Header Component
 */

import React from 'react';
import { Sparkles, MoveHorizontal, Columns, Layers, Radio, Moon, Sun, Minimize2, Maximize2, X } from 'lucide-react';
import { PresentationComparisonMode } from '../presentationSyncProtocol';
import { PatientPresentationState } from './types';
import { DenteButton } from '../../ui/DenteButton';

interface PresentationHeaderProps {
	state: PatientPresentationState;
	onModeChange: (mode: PresentationComparisonMode) => void;
	onThemeToggle: () => void;
	onFullscreenToggle: () => void;
	onClose: () => void;
}

export const PresentationHeader: React.FC<PresentationHeaderProps> = ({
	state, onModeChange, onThemeToggle, onFullscreenToggle, onClose,
}) => {
	const { clinicName, patientName, mode, isFullscreen, theme, colors } = state;
	const cleanClinicName = clinicName.trim();
	const isLight = theme === 'light';

	return (
		<header style={{
			minHeight: '60px', padding: '8px 16px', display: 'flex', alignItems: 'center',
			justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', borderBottom: `1px solid ${colors.headerBorder}`,
			backgroundColor: colors.headerBg, backdropFilter: 'blur(16px)', flexShrink: 0,
		}}>
			<div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
				<div style={{
					display: 'flex', alignItems: 'center', justifyContent: 'center',
					width: '36px', height: '36px', borderRadius: '10px',
					backgroundColor: 'var(--primary)',
					color: 'var(--primary-fg)',
				}}>
					<Sparkles size={20} />
				</div>
				<div>
					<h1 style={{ fontSize: '16px', fontWeight: 700, margin: 0, letterSpacing: '0.02em', color: colors.titleColor }}>
						{cleanClinicName || 'Презентация улыбки'}
					</h1>
					{cleanClinicName || patientName ? (
						<div style={{ fontSize: '12px', color: colors.mutedText, display: 'flex', alignItems: 'center', gap: '6px' }}>
							{cleanClinicName ? <span>Презентация улыбки</span> : null}
							{cleanClinicName && patientName ? <span>•</span> : null}
							{patientName ? (
								<span style={{ color: colors.text, fontWeight: 600 }}>{patientName}</span>
							) : null}
						</div>
					) : null}
				</div>
			</div>

			<div className="p-1 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)] inline-flex flex-wrap items-center gap-1 max-w-full">
				<DenteButton type="button" variant="ghost" size="sm" onClick={() => onModeChange('split')} leftIcon={<MoveHorizontal size={15} />} className={mode === 'split' ? 'bg-[var(--teal-soft)] text-[var(--primary-text)] font-semibold' : ''}>
					Шторка До / После
				</DenteButton>
				<DenteButton type="button" variant="ghost" size="sm" onClick={() => onModeChange('side_by_side')} leftIcon={<Columns size={15} />} className={mode === 'side_by_side' ? 'bg-[var(--teal-soft)] text-[var(--primary-text)] font-semibold' : ''}>
					Бок о бок
				</DenteButton>
				<DenteButton type="button" variant="ghost" size="sm" onClick={() => onModeChange('blend')} leftIcon={<Layers size={15} />} className={mode === 'blend' ? 'bg-[var(--teal-soft)] text-[var(--primary-text)] font-semibold' : ''}>
					Наложение
				</DenteButton>
			</div>

			<div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
				<div style={{
					display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '4px 10px',
					borderRadius: '20px', backgroundColor: 'rgba(34, 197, 94, 0.15)',
					border: '1px solid rgba(34, 197, 94, 0.3)', fontSize: '12px', color: '#16a34a', fontWeight: 600,
				}}>
					<Radio size={12} /> В эфире
				</div>
				<DenteButton type="button" variant="secondary" size="sm" onClick={onThemeToggle} title={isLight ? 'Тёмная тема' : 'Светлая тема'} aria-label={isLight ? 'Тёмная тема' : 'Светлая тема'} className="min-w-[38px]">
					{isLight ? <Moon size={16} /> : <Sun size={16} />}
				</DenteButton>
				<DenteButton type="button" variant="secondary" size="sm" onClick={onFullscreenToggle} title={isFullscreen ? 'Выйти из полноэкранного' : 'На весь экран'} aria-label="Полноэкранный режим" className="min-w-[38px]">
					{isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
				</DenteButton>
				<DenteButton type="button" variant="destructive-ghost" size="sm" onClick={onClose} title="Закрыть" aria-label="Закрыть" className="min-w-[38px]">
					<X size={18} />
				</DenteButton>
			</div>
		</header>
	);
};
