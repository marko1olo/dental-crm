import React, { useState, useRef, useCallback } from 'react';
import { MoveHorizontal, MoveVertical, RefreshCw, Camera, Upload, X, RotateCcw, Maximize2, Minimize2 } from 'lucide-react';
import { clientLogger } from '../../services/logging/clientLogger';
import { calculateSplitClipPath, calculateWiperWheelDelta, calculateKeyboardWiperDelta } from './photoProtocolMath';
import { DenteButton } from '../ui/DenteButton';
import { DenteSegmented } from '../ui/DenteSegmented';

export interface BeforeAfterPhotoItem {
	id: string;
	url: string;
	label?: string;
	date?: string;
}

export interface BeforeAfterSplitSliderProps {
	/** URL снимка «До» (канонический проп) */
	beforeImageUrl?: string | null | undefined;
	/** URL снимка «После» (канонический проп) */
	afterImageUrl?: string | null | undefined;
	/** Алиас для совместимости с фасадом BeforeAfterSplitter */
	beforeUrl?: string | null | undefined;
	/** Алиас для совместимости с фасадом BeforeAfterSplitter */
	afterUrl?: string | null | undefined;
	/** Подпись стороны «До» */
	beforeLabel?: string | undefined;
	/** Подпись стороны «После» */
	afterLabel?: string | undefined;
	/** Оттенок VITA исходного состояния */
	beforeShade?: string | undefined;
	/** Оттенок VITA итогового состояния */
	afterShade?: string | undefined;
	/** Функция рокировки снимков */
	onSwap?: (() => void) | undefined;
	/** Компактный вид для интеграции в карточки */
	compact?: boolean | undefined;
	/** Дополнительные CSS классы */
	className?: string | undefined;
	/** Колбэк закрытия */
	onClose?: (() => void) | undefined;
	/** Список доступных снимков для выбора */
	photos?: BeforeAfterPhotoItem[] | undefined;
	/** Внешний контроль позиции шторки (0-100) */
	sliderPosition?: number | undefined;
	/** Колбэк изменения позиции шторки */
	setSliderPosition?: ((pos: number) => void) | undefined;
	/** Колбэк загрузки снимков при пустом стейте */
	onUpload?: (() => void) | undefined;
	/** Показывать ли тулбар управления шторкой */
	showControls?: boolean | undefined;
	/** Слот оверлея строго поверх области изображений (например, пины зубов) */
	overlaySlot?: React.ReactNode | undefined;
}

/**
 * BeforeAfterSplitSlider — Канонический сплиттер До/После (SSOT).
 * Мандат 8aq: Единый источник правды для слайдеров сравнения.
 * Мандат 8c: Честный медицинский Empty State без карикатурных зубов.
 * Мандат 8e: Автономия врача — кнопки никогда не блокируются.
 * Apple HIG: Тач-таргеты >= 44x44px, плавная шторка без лагов.
 */
export const BeforeAfterSplitSlider: React.FC<BeforeAfterSplitSliderProps> = ({
	beforeImageUrl,
	afterImageUrl,
	beforeUrl,
	afterUrl,
	beforeLabel = 'До лечения',
	afterLabel = 'После лечения',
	beforeShade,
	afterShade,
	onSwap,
	compact = false,
	className = '',
	onClose,
	photos,
	sliderPosition,
	setSliderPosition,
	onUpload,
	showControls = true,
	overlaySlot,
}) => {
	const [internalSplit, setInternalSplit] = useState<number>(50);
	const [orientation, setOrientation] = useState<'vertical' | 'horizontal'>('vertical');
	const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
	const containerRef = useRef<HTMLDivElement | null>(null);

	const effectiveSplit = typeof sliderPosition === 'number' ? sliderPosition : internalSplit;

	const updateSplit = useCallback((val: number) => {
		const clamped = Math.max(2, Math.min(98, Math.round(val)));
		if (setSliderPosition) {
			setSliderPosition(clamped);
		} else {
			setInternalSplit(clamped);
		}
	}, [setSliderPosition]);

	const rawBefore = beforeImageUrl || beforeUrl || null;
	const rawAfter = afterImageUrl || afterUrl || null;

	const hasAtLeastOnePhoto = Boolean(rawBefore || rawAfter);
	const isEmpty = !hasAtLeastOnePhoto;

	const effectiveBefore = rawBefore;
	const effectiveAfter = rawAfter;

	const handlePointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
		try {
			e.currentTarget.setPointerCapture(e.pointerId);
		} catch (err: unknown) {
			clientLogger.debug('setPointerCapture unavailable', err, { module: 'BeforeAfterSplitSlider' });
		}
		if (containerRef.current) {
			const rect = containerRef.current.getBoundingClientRect();
			const pct = orientation === 'vertical'
				? ((e.clientX - rect.left) / rect.width) * 100
				: ((e.clientY - rect.top) / rect.height) * 100;
			updateSplit(pct);
		}
	}, [orientation, updateSplit]);

	const handlePointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
		if (e.buttons !== 1 || !containerRef.current) return;
		const rect = containerRef.current.getBoundingClientRect();
		const pct = orientation === 'vertical'
			? ((e.clientX - rect.left) / rect.width) * 100
			: ((e.clientY - rect.top) / rect.height) * 100;
		updateSplit(pct);
	}, [orientation, updateSplit]);

	const handlePointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
		try {
			if (e.currentTarget.hasPointerCapture(e.pointerId)) {
				e.currentTarget.releasePointerCapture(e.pointerId);
			}
		} catch (err: unknown) {
			clientLogger.debug('releasePointerCapture unavailable', err, { module: 'BeforeAfterSplitSlider' });
		}
	}, []);

	const handleSwap = useCallback(() => {
		if (onSwap) {
			onSwap();
		}
	}, [onSwap]);

	const handleKeyDown = (e: React.KeyboardEvent) => {
		if (['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'].includes(e.key)) {
			updateSplit(calculateKeyboardWiperDelta(effectiveSplit, e.key, e.shiftKey));
		}
	};

	const clipPathStyle = calculateSplitClipPath(effectiveSplit, orientation);
	const clampedSplit = Math.max(0, Math.min(100, Number.isFinite(effectiveSplit) ? effectiveSplit : 50));
	const beforeClipPathStyle =
		orientation === 'vertical'
			? `polygon(0% 0%, ${clampedSplit}% 0%, ${clampedSplit}% 100%, 0% 100%)`
			: `polygon(0% 0%, 100% 0%, 100% ${clampedSplit}%, 0% ${clampedSplit}%)`;

	return (
		<div
			className={`ba-split-slider-wrapper flex flex-col gap-2 w-full select-none ${className}`}
			data-testid="before-after-split-slider"
		>
			{/* Верхний тулбар управления */}
			{showControls && (
				<div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-1.5 sm:gap-2 px-0.5 pt-0.5 pb-1">
					<div className="flex items-center justify-between sm:justify-start gap-2 min-w-0">
						<span className="text-xs sm:text-sm font-bold text-[var(--ink)] whitespace-nowrap">
							Сплит До/После: {effectiveSplit}%
						</span>
						{beforeShade && afterShade && (
							<span className="text-[11px] sm:text-xs px-2 py-0.5 rounded-md bg-[var(--paper-soft)] font-semibold text-[var(--ink)] border border-[var(--line)] whitespace-nowrap">
								VITA {beforeShade} → {afterShade}
							</span>
						)}
					</div>

					<div className="flex flex-nowrap items-center justify-between sm:justify-end gap-1.5 w-full sm:w-auto min-w-0">
						<DenteSegmented
							ariaLabel="Ориентация сплита"
							size="sm"
							value={orientation}
							onChange={setOrientation}
							className="flex-1 sm:flex-initial min-w-0 [&_[role=tab]]:flex-1 [&_[role=tab]]:sm:flex-initial [&_[role=tab]]:px-1.5 [&_[role=tab]]:sm:px-2.5 [&_[role=tab]]:text-xs [&_[role=tab]]:gap-1 [&_[role=tab]>[aria-hidden=true]]:max-sm:hidden [&_[role=tab]]:min-h-[36px] [&_[role=tab]]:max-md:min-h-[44px]"
							options={[
								{
									value: 'vertical',
									label: 'Вертикально',
									icon: <MoveHorizontal size={14} />,
								},
								{
									value: 'horizontal',
									label: 'Горизонтально',
									icon: <MoveVertical size={14} />,
								},
							]}
						/>
						<div className="flex flex-nowrap items-center gap-1 shrink-0">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								className="photo-touch-btn min-w-[36px] max-md:min-w-[44px] max-md:min-h-[44px] px-2 shrink-0"
								onClick={() => updateSplit(50)}
								title="Сброс шторки на 50%"
								aria-label="Сброс шторки"
								leftIcon={<RotateCcw size={14} className="shrink-0 text-current" />}
							/>
							{onSwap && (
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									className="photo-touch-btn min-w-[36px] max-md:min-w-[44px] max-md:min-h-[44px] px-2 shrink-0"
									onClick={handleSwap}
									title="Поменять местами До и После"
									aria-label="Поменять местами"
									leftIcon={<RefreshCw size={14} className="shrink-0 text-current" />}
								/>
							)}
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								className="photo-touch-btn min-w-[36px] max-md:min-w-[44px] max-md:min-h-[44px] px-2 shrink-0"
								onClick={() => setIsFullscreen((prev) => !prev)}
								title={isFullscreen ? 'Свернуть' : 'На весь экран'}
								aria-label="Режим презентации"
								leftIcon={isFullscreen ? <Minimize2 size={14} className="shrink-0 text-current" /> : <Maximize2 size={14} className="shrink-0 text-current" />}
							/>
							{onClose && (
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									className="photo-touch-btn min-w-[36px] max-md:min-w-[44px] max-md:min-h-[44px] px-2 shrink-0 text-[var(--ink-muted)] hover:text-[var(--ink)]"
									onClick={onClose}
									title="Закрыть"
									aria-label="Закрыть"
									leftIcon={<X size={16} className="shrink-0 text-current" />}
								/>
							)}
						</div>
					</div>
				</div>
			)}

			{/* Контейнер слайдера или честный пустой стейт */}
			{isEmpty ? (
				<div
					data-testid="before-after-empty-state"
					className="flex flex-col items-center justify-center gap-3 p-8 sm:p-12 text-center rounded-2xl bg-[var(--paper-soft)] border-2 border-dashed border-[var(--line)] min-h-[340px]"
				>
					<div className="w-14 h-14 rounded-full bg-[var(--primary)]/10 text-[var(--primary)] flex items-center justify-center">
						<Camera size={28} />
					</div>
					<div className="flex flex-col gap-1 max-w-md">
						<h4 className="text-sm sm:text-base font-bold text-[var(--ink)] m-0">
							Снимки клинического протокола До / После не загружены
						</h4>
						<p className="text-xs text-[var(--ink-muted)] m-0 leading-relaxed">
							Загрузите фотографии в клинический фотопротокол карточки пациента для интерактивного сопоставления результатов эстетического и ортодонтического лечения.
						</p>
					</div>
					<div className="flex items-center gap-2 flex-wrap justify-center pt-2">
						{onUpload && (
							<DenteButton
								type="button"
								variant="primary"
								size="lg"
								onClick={onUpload}
								className="photo-touch-btn primary text-xs font-bold rounded-xl"
								data-testid="btn-upload-from-empty-state"
								leftIcon={<Upload size={16} />}
							>
								Загрузить снимки в протокол
							</DenteButton>
						)}
					</div>
				</div>
			) : (
				<div
					ref={containerRef}
					className={`ba-slider-container relative w-full mx-auto rounded-2xl overflow-hidden bg-[var(--paper-strong)] shadow-inner ${
						compact
							? `ba-slider-compact ${isFullscreen ? 'h-[70vh]' : 'h-[145px] sm:h-[190px] lg:h-[195px] xl:h-[275px]'}`
							: isFullscreen
								? 'h-[70vh]'
								: 'max-w-4xl h-[280px] sm:h-[380px]'
					}`}
					tabIndex={0}
					role="slider"
					aria-valuemin={0}
					aria-valuemax={100}
					aria-valuenow={effectiveSplit}
					aria-label="Шторка сравнения снимков До и После"
					onPointerDown={handlePointerDown}
					onPointerMove={handlePointerMove}
					onPointerUp={handlePointerUp}
					onWheel={(e) => updateSplit(calculateWiperWheelDelta(effectiveSplit, e.deltaY))}
					onKeyDown={handleKeyDown}
					style={{
						cursor: orientation === 'vertical' ? 'ew-resize' : 'ns-resize',
						userSelect: 'none',
						touchAction: 'none',
					}}
				>
					{/* Слой ДО (изолирован собственным непрозрачным слоем и clip-path) */}
					<div
						className="absolute inset-0 bg-[var(--paper-strong)] pointer-events-none"
						style={{ clipPath: beforeClipPathStyle }}
					>
						{effectiveBefore ? (
							<img
								src={effectiveBefore}
								alt={beforeLabel}
								className={`w-full h-full pointer-events-none ${
									compact ? 'object-cover object-center' : 'object-contain'
								}`}
							/>
						) : (
							<div className="w-full h-full flex items-center justify-center bg-[var(--paper-soft)] text-[var(--ink-muted)] text-xs font-medium">
								Ожидает снимок ДО
							</div>
						)}
					</div>
					<div
						className="absolute top-2.5 left-2.5 text-white text-[10px] sm:text-[11px] font-bold px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-lg shadow-xs pointer-events-none z-10"
						style={{ backgroundColor: 'rgba(18, 18, 20, 0.86)', color: '#ffffff', border: '1px solid rgba(255, 255, 255, 0.16)' }}
					>
						{beforeLabel} {beforeShade ? `(${beforeShade})` : ''}
					</div>

					{/* Слой ПОСЛЕ (непрозрачный фон под прозрачными PNG-рендерами) */}
					<div
						className="absolute inset-0 bg-[var(--paper-strong)] pointer-events-none"
						style={{ clipPath: clipPathStyle }}
					>
						{effectiveAfter ? (
							<img
								src={effectiveAfter}
								alt={afterLabel}
								className={`w-full h-full pointer-events-none ${
									compact ? 'object-cover object-center' : 'object-contain'
								}`}
							/>
						) : (
							<div className="w-full h-full flex items-center justify-center bg-[var(--paper-soft)] text-[var(--ink-muted)] text-xs font-medium">
								Ожидает снимок ПОСЛЕ
							</div>
						)}
					</div>
					<div
						className="absolute top-2.5 right-2.5 text-white text-[10px] sm:text-[11px] font-bold px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-lg shadow-xs pointer-events-none z-10"
						style={{ backgroundColor: 'rgba(18, 18, 20, 0.86)', color: '#ffffff', border: '1px solid rgba(255, 255, 255, 0.16)' }}
					>
						{afterLabel} {afterShade ? `(${afterShade})` : ''}
					</div>

					{/* Индикатор линии шторки */}
					<div
						className="absolute pointer-events-none"
						style={{
							...(orientation === 'vertical'
								? {
										top: 0,
										bottom: 0,
										left: `${effectiveSplit}%`,
										width: '2px',
										transform: 'translateX(-50%)',
									}
								: {
										left: 0,
										right: 0,
										top: `${effectiveSplit}%`,
										height: '2px',
										transform: 'translateY(-50%)',
									}),
							background: 'var(--primary)',
							boxShadow: '0 0 10px var(--primary)',
						}}
					>
						<div
							className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-[var(--primary)] border-2 border-white flex items-center justify-center text-white shadow-lg"
							style={{ touchAction: 'none' }}
						>
							{orientation === 'vertical' ? <MoveHorizontal size={14} /> : <MoveVertical size={14} />}
						</div>
					</div>

					{overlaySlot}
				</div>
			)}
		</div>
	);
};

export default BeforeAfterSplitSlider;
