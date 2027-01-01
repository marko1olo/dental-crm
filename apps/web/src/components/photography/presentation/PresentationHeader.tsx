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
	isEmpty?: boolean | undefined;
	onModeChange: (mode: PresentationComparisonMode) => void;
	onThemeToggle: () => void;
	onFullscreenToggle: () => void;
	onClose: () => void;
}

export const PresentationHeader: React.FC<PresentationHeaderProps> = ({
	state, isEmpty = false, onModeChange, onThemeToggle, onFullscreenToggle, onClose,
}) => {
	const { clinicName, patientName, mode, isFullscreen, theme, colors } = state;
	const cleanClinicName = clinicName.trim();
	const isLight = theme === 'light';

	return (
		<header style={{
			padding: '6px 12px', display: 'flex', flexDirection: 'column', gap: '6px',
			borderBottom: `1px solid ${colors.headerBorder}`,
			backgroundColor: colors.headerBg, backdropFilter: 'blur(16px)', flexShrink: 0,
		}} className="sm:px-4 sm:py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
			<div className="flex items-center justify-between gap-2 min-w-0 sm:flex-1 sm:justify-start sm:gap-3">
				<div className="flex items-center gap-2.5 min-w-0">
					<div
						className="hidden sm:flex items-center justify-center w-9 h-9 rounded-[10px] shrink-0"
						style={{
							backgroundColor: 'var(--primary)',
							color: 'var(--primary-fg)',
						}}
					>
						<Sparkles size={18} />
					</div>
					<div className="min-w-0">
						<div className="flex items-center gap-2 min-w-0">
							<h1
								className="m-0 text-[15px] sm:text-base font-bold truncate"
								style={{ color: colors.titleColor }}
							>
								{cleanClinicName || 'Презентация улыбки'}
							</h1>
							{isEmpty ? (
								<span
									data-testid="presentation-status-badge"
									className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink-muted)] shrink-0 whitespace-nowrap"
								>
									Нет снимков
								</span>
							) : (
								<span
									data-testid="presentation-status-badge"
									className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-[var(--ok-bg)] border border-[var(--ok-border)] text-[var(--ok-fg)] shrink-0 whitespace-nowrap"
								>
									<Radio size={12} className="shrink-0" /> В эфире
								</span>
							)}
						</div>
						{cleanClinicName || patientName ? (
							<div
								className="text-xs flex items-center gap-1.5 truncate"
								style={{ color: colors.mutedText }}
							>
								{cleanClinicName ? <span className="truncate">Сравнение до и после</span> : null}
								{cleanClinicName && patientName ? <span>·</span> : null}
								{patientName ? (
									<span className="font-semibold truncate" style={{ color: colors.text }}>{patientName}</span>
								) : null}
							</div>
						) : null}
					</div>
				</div>

				<div className="flex items-center gap-1.5 shrink-0 sm:hidden">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onThemeToggle}
						title={isLight ? 'Тёмная тема' : 'Светлая тема'}
						aria-label={isLight ? 'Тёмная тема' : 'Светлая тема'}
						className="w-11 h-11 min-w-[44px] min-h-[44px]"
						leftIcon={isLight ? <Moon size={16} /> : <Sun size={16} />}
					/>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onClose}
						title="Закрыть"
						aria-label="Закрыть"
						className="w-11 h-11 min-w-[44px] min-h-[44px] text-[var(--bad-fg)]"
						leftIcon={<X size={18} />}
					/>
				</div>
			</div>

			{!isEmpty ? (
				<div
					role="tablist"
					aria-label="Режим сравнения снимков"
					className="p-1 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)] flex flex-nowrap items-center gap-1 w-full sm:w-auto shrink-0"
				>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						role="tab"
						aria-selected={mode === 'split'}
						onClick={() => onModeChange('split')}
						leftIcon={<MoveHorizontal size={14} className="shrink-0" />}
						className={`flex-1 sm:flex-none whitespace-nowrap px-2 sm:px-3 max-md:min-h-[44px] max-md:h-11 ${mode === 'split' ? 'bg-[var(--paper)] text-[var(--primary-text)] border border-[var(--line)] font-semibold shadow-2xs' : ''}`}
					>
						Шторка
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						role="tab"
						aria-selected={mode === 'side_by_side'}
						onClick={() => onModeChange('side_by_side')}
						leftIcon={<Columns size={14} className="shrink-0" />}
						className={`flex-1 sm:flex-none whitespace-nowrap px-2 sm:px-3 max-md:min-h-[44px] max-md:h-11 ${mode === 'side_by_side' ? 'bg-[var(--paper)] text-[var(--primary-text)] border border-[var(--line)] font-semibold shadow-2xs' : ''}`}
					>
						Бок о бок
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						role="tab"
						aria-selected={mode === 'blend'}
						onClick={() => onModeChange('blend')}
						leftIcon={<Layers size={14} className="shrink-0" />}
						className={`flex-1 sm:flex-none whitespace-nowrap px-2 sm:px-3 max-md:min-h-[44px] max-md:h-11 ${mode === 'blend' ? 'bg-[var(--paper)] text-[var(--primary-text)] border border-[var(--line)] font-semibold shadow-2xs' : ''}`}
					>
						Наложение
					</DenteButton>
				</div>
			) : null}

			<div className="hidden sm:flex items-center gap-2 shrink-0 sm:flex-1 sm:justify-end">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onThemeToggle}
					title={isLight ? 'Тёмная тема' : 'Светлая тема'}
					aria-label={isLight ? 'Тёмная тема' : 'Светлая тема'}
					className="w-9 h-9 min-w-[36px] min-h-[36px]"
					leftIcon={isLight ? <Moon size={16} /> : <Sun size={16} />}
				/>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onFullscreenToggle}
					title={isFullscreen ? 'Выйти из полноэкранного режима' : 'На весь экран'}
					aria-label="Полноэкранный режим"
					className="w-9 h-9 min-w-[36px] min-h-[36px]"
					leftIcon={isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
				/>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onClose}
					title="Закрыть"
					aria-label="Закрыть"
					className="w-9 h-9 min-w-[36px] min-h-[36px] text-[var(--bad-fg)]"
					leftIcon={<X size={16} />}
				/>
			</div>
		</header>
	);
};
