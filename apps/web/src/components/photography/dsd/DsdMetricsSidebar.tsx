import React, { useEffect, useRef, useState } from 'react';
import {
	Sparkles,
	Check,
	Sliders,
	Eye,
	Activity,
	Copy,
	Send,
	Maximize2,
	RotateCw,
} from 'lucide-react';
import { calculateWheelerToothMetrics, type DsdAnalysisData, type DsdAestheticMaterial } from '@dental/shared';
import type { DsdCanvasGuideFlags, DsdFacialLandmarks, DsdCalibrationState } from './DsdCanvasOverlay';
import { DenteButton } from '../../ui/DenteButton';
import { copyToClinicClipboard } from '../../ui/CopyableValue';
import { showToast } from '../../GlobalToast';
import { DenteSegmented } from '../../ui/DenteSegmented';
import { DenteSelect } from '../../ui/DenteSelect';
import { DenteTextarea } from '../../ui/DenteTextarea';

const COPY_FEEDBACK_RESET_MS = 2000;

function isDsdAestheticMaterial(value: string): value is DsdAestheticMaterial {
	return (
		value === 'emax_lithium_disilicate' ||
		value === 'zirconia_multilayer' ||
		value === 'feldspathic_ceramic' ||
		value === 'composite'
	);
}

export interface DsdMetricsSidebarProps {
	landmarks: DsdFacialLandmarks;
	calibration: DsdCalibrationState;
	guides: DsdCanvasGuideFlags;
	rotationDegrees: number;
	onToggleGuide: (key: keyof DsdCanvasGuideFlags) => void;
	onRotatePhoto: (delta: number) => void;
	onAutoLevel: () => void;
	onApplyToTreatmentPlanAndLab: (analysis: Partial<DsdAnalysisData>) => void;
	onResetToNorm: () => void;
	hasPhoto?: boolean | undefined;
	isIntraoralMode?: boolean | undefined;
	primaryActionVariant?: 'primary' | 'secondary' | undefined;
	/** Optional externally controlled section (removes duplicate mobile tablist bar) */
	controlledSection?: 'metrics' | 'lab' | undefined;
	onSectionChange?: ((section: 'metrics' | 'lab') => void) | undefined;
	hideInternalHeader?: boolean | undefined;
}

export const DsdMetricsSidebar: React.FC<DsdMetricsSidebarProps> = ({
	landmarks,
	calibration,
	guides,
	rotationDegrees,
	onToggleGuide,
	onRotatePhoto,
	onAutoLevel,
	onApplyToTreatmentPlanAndLab,
	onResetToNorm,
	hasPhoto = true,
	isIntraoralMode = false,
	primaryActionVariant = 'primary',
	controlledSection,
	onSectionChange,
	hideInternalHeader = false,
}) => {
	const [selectedMaterial, setSelectedMaterial] = useState<DsdAestheticMaterial | ''>('');
	const [selectedVitaShade, setSelectedVitaShade] = useState('');
	const [selectedTranslucency, setSelectedTranslucency] = useState<'HT' | 'LT' | 'MO' | 'HO' | ''>('');
	const [doctorNotes, setDoctorNotes] = useState('');
	const [isCopied, setIsCopied] = useState(false);
	const copiedTimerRef = useRef<number | null>(null);
	useEffect(() => {
		return () => {
			if (copiedTimerRef.current !== null) {
				window.clearTimeout(copiedTimerRef.current);
				copiedTimerRef.current = null;
			}
		};
	}, []);
	const [internalSection, setInternalSection] = useState<'metrics' | 'lab'>('metrics');
	const activeSection = controlledSection ?? internalSection;
	const setActiveSection = (next: 'metrics' | 'lab') => {
		if (onSectionChange) onSectionChange(next);
		if (controlledSection === undefined) setInternalSection(next);
	};

	// Вычисление масштаба: пикселей на мм
	const calibDx = calibration.p2.x - calibration.p1.x;
	const calibDy = calibration.p2.y - calibration.p1.y;
	const calibDistPx = Math.max(1, Math.sqrt(calibDx * calibDx + calibDy * calibDy));
	const mmPerPx = calibration.knownMm / calibDistPx;

	// Крен межзрачковой линии (убираем ложный "+" при 0.0°)
	const pupilDx = landmarks.rightPupil.x - landmarks.leftPupil.x;
	const pupilDy = landmarks.rightPupil.y - landmarks.leftPupil.y;
	const bipupillaryTilt = (Math.atan2(pupilDy, pupilDx) * 180) / Math.PI;
	const normalizedBipupillaryTilt = Math.abs(bipupillaryTilt) < 0.05 ? 0 : bipupillaryTilt;
	const formattedBipupillaryTilt = `${normalizedBipupillaryTilt > 0 ? '+' : ''}${normalizedBipupillaryTilt.toFixed(1)}°`;
	const normalizedRotation = Math.abs(rotationDegrees) < 0.05 ? 0 : rotationDegrees;

	// Смещение срединной линии лица относительно центра зрачков
	const pupilCenterX = (landmarks.leftPupil.x + landmarks.rightPupil.x) / 2;
	const midlineOffsetPx = landmarks.midlineTop.x - pupilCenterX;
	const midlineOffsetMm = Math.round(midlineOffsetPx * mmPerPx * 10) / 10;

	// Анализ дуги улыбки
	const commY = (landmarks.commissureLeft.y + landmarks.commissureRight.y) / 2;
	const smileDepthPx = landmarks.smileArcCenter.y - commY;
	let smileCurvature: 'consonant' | 'flat' | 'reverse' = 'consonant';
	let smileDescription = 'Консонантная (повторяет дугу нижней губы)';
	if (smileDepthPx < -5) {
		smileCurvature = 'reverse';
		smileDescription = 'Обратная (инвертированная дуга)';
	} else if (smileDepthPx < 5) {
		smileCurvature = 'flat';
		smileDescription = 'Прямая (уплощенная линия улыбки)';
	}

	// Зубы Wheeler 2.5D и золотая пропорция (SSOT @dental/shared)
	const teethMetrics = hasPhoto
		? calculateWheelerToothMetrics(landmarks.teethArchWidth, landmarks.teethArchHeight, mmPerPx)
		: [];
	const centralMetric = teethMetrics.find((m) => m.toothFdi === 11);
	const lateralMetric = teethMetrics.find((m) => m.toothFdi === 12);
	const canineMetric = teethMetrics.find((m) => m.toothFdi === 13);
	const centralWidthMm = centralMetric?.widthMm ?? null;
	const centralHeightMm = centralMetric?.heightMm ?? null;
	const lateralWidthMm = lateralMetric?.widthMm ?? null;
	const canineWidthMm = canineMetric?.widthMm ?? null;
	const ratioWH =
		centralMetric && centralMetric.heightMm > 0
			? Math.round(centralMetric.ratioWidthToHeight * 100)
			: null;

	const handleCopySummary = () => {
		const summaryLines = ['Эстетический анализ улыбки:'];
		if (hasPhoto) {
			if (!isIntraoralMode) {
				summaryLines.push(`- Наклон зрачковой линии: ${formattedBipupillaryTilt}`);
			}
			summaryLines.push(`- Смещение средней линии: ${midlineOffsetMm} мм`);
			summaryLines.push(`- Дуга улыбки: ${smileDescription}`);
			if (centralMetric && lateralMetric && canineMetric && ratioWH !== null) {
				summaryLines.push(`- Центральные резцы (11, 21): ширина ${centralMetric.widthMm} мм, высота ${centralMetric.heightMm} мм (Ширина/высота: ${ratioWH}%)`);
				summaryLines.push(`- Боковые резцы (12, 22): ширина ${lateralMetric.widthMm} мм (золотая пропорция ${Math.round(lateralMetric.visibleProportionToCentral * 100)}%)`);
				summaryLines.push(`- Клыки (13, 23): ширина ${canineMetric.widthMm} мм (золотая пропорция ${Math.round(canineMetric.visibleProportionToCentral * 100)}%)`);
			} else {
				summaryLines.push('- Пропорции фронтальных зубов: не рассчитаны (откалибруйте дугу)');
			}
		} else {
			summaryLines.push('- Замеры не выполнены: снимок не загружен и опорные линии не размечены');
		}
		summaryLines.push(
			`- Рекомендованный материал: ${
				selectedMaterial === 'emax_lithium_disilicate'
					? 'Дисиликат лития'
					: selectedMaterial === 'zirconia_multilayer'
						? 'Цирконий многослойный'
						: selectedMaterial === 'feldspathic_ceramic'
							? 'Полевошпатовая керамика'
							: selectedMaterial === 'composite'
								? 'Композит'
								: 'не выбран'
			}`,
		);
		summaryLines.push(
			`- Цвет VITA: ${selectedVitaShade ? `${selectedVitaShade}${selectedTranslucency ? ` (${selectedTranslucency})` : ''}` : 'не выбран'}`,
		);
		const text = summaryLines.join('\n');

		void copyToClinicClipboard(text).then((ok) => {
			if (ok) {
				setIsCopied(true);
				if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
				copiedTimerRef.current = window.setTimeout(() => {
					copiedTimerRef.current = null;
					setIsCopied(false);
				}, COPY_FEEDBACK_RESET_MS);
			} else {
				showToast("Не удалось скопировать анализ в буфер обмена", "warning");
			}
		});
	};

	const handleApply = () => {
		onApplyToTreatmentPlanAndLab({
			...(hasPhoto
				? {
						calibratedMmPerPx: mmPerPx,
						calibrationDistancePx: calibDistPx,
						calibrationKnownMm: calibration.knownMm,
						bipupillaryTiltDegrees: isIntraoralMode ? null : Math.round(bipupillaryTilt * 10) / 10,
						facialMidlineOffsetMm: midlineOffsetMm,
						incisalCantingDegrees: null,
						smileArcCurvature: smileCurvature,
						teethMetrics,
					}
				: {
						bipupillaryTiltDegrees: null,
						facialMidlineOffsetMm: null,
						incisalCantingDegrees: null,
						smileArcCurvature: null,
						teethMetrics: [],
					}),
			smileArcSymmetryPercent: null,
			recommendedMaterial: selectedMaterial || null,
			recommendedVitaShade: selectedVitaShade || null,
			translucencyLevel: selectedTranslucency || null,
			doctorNotes,
		});
	};

	return (
		<div className="flex flex-col h-full bg-[var(--paper)] border-l border-[var(--line)] text-[var(--ink)] overflow-hidden">
			{/* Шапка боковой панели (скрывается при внешнем управлении на мобильном <=768px) */}
			{!hideInternalHeader && (
				<div className="px-3 py-1.5 border-b border-[var(--line)] flex flex-col gap-1.5 shrink-0">
					<div className="flex items-center justify-between gap-2">
						<div className="flex items-center gap-2 min-w-0">
							<Sparkles className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
							<h3 className="text-sm font-bold truncate">Анализ улыбки</h3>
						</div>
						{hasPhoto && (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={onResetToNorm}
								className="text-xs px-2 shrink-0"
								title="Сбросить разметку опорных линий"
							>
								Сбросить разметку
							</DenteButton>
						)}
					</div>
					<DenteSegmented
						fullWidth
						size="sm"
						ariaLabel="Панель замеров и параметров наряда"
						value={activeSection}
						onChange={setActiveSection}
						options={[
							{ value: 'metrics', label: 'Замеры и оси', testId: 'tab-dsd-metrics-section' },
							{ value: 'lab', label: 'Наряд', testId: 'tab-dsd-lab-order' },
						]}
					/>
				</div>
			)}

			<div
				data-testid="dsd-sidebar-scroll"
				className="px-3 py-2 pb-6 flex flex-col gap-1.5 flex-1 min-h-0 overflow-y-auto"
			>
				{activeSection === 'metrics' && (
					<>
				{/* 1. Опорные линии */}
						<div>
							<div className="text-xs font-semibold text-[var(--ink-muted)] mb-1 flex items-center justify-between gap-1.5">
						<span className="inline-flex items-center gap-1.5">
							<Eye className="w-3.5 h-3.5" />
							<span>Опорные линии</span>
						</span>
						{hideInternalHeader && hasPhoto && (
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={onResetToNorm}
								className="text-xs px-2 shrink-0"
								title="Сбросить разметку опорных линий"
							>
								Сбросить разметку
							</DenteButton>
						)}
					</div>
					<div className="grid grid-cols-2 gap-1">
						{!isIntraoralMode && (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								aria-pressed={hasPhoto && guides.bipupillary}
								onClick={() => onToggleGuide('bipupillary')}
								rightIcon={hasPhoto && guides.bipupillary ? <Check className="w-3.5 h-3.5" /> : undefined}
								className={`text-xs px-2 justify-between font-medium ${
									hasPhoto && guides.bipupillary
										? 'bg-[var(--paper)] border-[var(--primary)] text-[var(--primary-text)] font-semibold'
										: 'opacity-65'
								}`}
							>
								Зрачковая линия
							</DenteButton>
						)}
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							aria-pressed={hasPhoto && guides.midline}
							onClick={() => onToggleGuide('midline')}
							rightIcon={hasPhoto && guides.midline ? <Check className="w-3.5 h-3.5" /> : undefined}
							className={`text-xs px-2 justify-between font-medium ${
								hasPhoto && guides.midline
									? 'bg-[var(--paper)] border-[var(--primary)] text-[var(--primary-text)] font-semibold'
									: 'opacity-65'
							}`}
						>
							Средняя линия
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							aria-pressed={hasPhoto && guides.smileArc}
							onClick={() => onToggleGuide('smileArc')}
							rightIcon={hasPhoto && guides.smileArc ? <Check className="w-3.5 h-3.5" /> : undefined}
							className={`text-xs px-2 justify-between font-medium ${
								hasPhoto && guides.smileArc
									? 'bg-[var(--paper)] border-[var(--primary)] text-[var(--primary-text)] font-semibold'
									: 'opacity-65'
							}`}
						>
							Дуга улыбки
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							aria-pressed={hasPhoto && guides.goldenRatio}
							onClick={() => onToggleGuide('goldenRatio')}
							rightIcon={hasPhoto && guides.goldenRatio ? <Check className="w-3.5 h-3.5" /> : undefined}
							className={`text-xs px-2 justify-between font-medium ${
								hasPhoto && guides.goldenRatio
									? 'bg-[var(--paper)] border-[var(--primary)] text-[var(--primary-text)] font-semibold'
									: 'opacity-65'
							}`}
						>
							Золотое сечение
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							aria-pressed={hasPhoto && guides.calibration}
							onClick={() => onToggleGuide('calibration')}
							rightIcon={hasPhoto && guides.calibration ? <Check className="w-3.5 h-3.5" /> : undefined}
							className={`text-xs px-2 justify-between font-medium col-span-2 ${
								hasPhoto && guides.calibration
									? 'bg-[var(--paper-soft)] border-[var(--line-strong)] text-[var(--ink)] font-bold'
									: 'opacity-65'
							}`}
						>
							{hasPhoto ? `Калибровочная линейка (${calibration.knownMm} мм)` : 'Калибровочная линейка'}
						</DenteButton>
					</div>
				</div>

				{/* 2. Быстрое выравнивание горизонта фото */}
				<div className="px-2 py-1.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-1">
					<div className="flex items-center justify-between text-xs">
						<span className="font-semibold text-[var(--ink-muted)]">Ориентация фото:</span>
						<span className="font-mono text-[var(--primary-text)] font-bold">
							{hasPhoto ? `${normalizedRotation.toFixed(1)}°` : '—'}
						</span>
					</div>
					<div className="flex items-center gap-1.5">
						{!hasPhoto ? (
							<span className="flex-1 text-[11px] text-[var(--ink-muted)] leading-snug">
								Снимок не загружен
							</span>
						) : !isIntraoralMode ? (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={onAutoLevel}
								leftIcon={<Sliders className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
								className="flex-1 px-2 text-xs font-semibold"
								title="Автоматически повернуть фото строго параллельно зрачковой линии"
							>
								Выровнять по зрачкам
							</DenteButton>
						) : (
							<span className="flex-1 text-[11px] text-[var(--ink-muted)] leading-snug">
								Интраоральный кадр: лицевая зрачковая ось отключена
							</span>
						)}
						{hasPhoto && (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => onRotatePhoto(0.5)}
								className="px-2"
								title="Поворот +0.5°"
								aria-label="Поворот +0.5°"
								leftIcon={<RotateCw className="w-3.5 h-3.5" />}
							/>
						)}
					</div>
				</div>

				{/* 3. Измеренные клинические параметры (скрываются до реальной загрузки фото) */}
				{hasPhoto && (
					<>
						<div className="space-y-1">
							<div className="text-xs font-semibold text-[var(--ink-muted)] flex items-center gap-1.5">
								<Activity className="w-3.5 h-3.5" />
								<span>Клинические параметры:</span>
							</div>
							<div className="grid grid-cols-2 gap-1 text-xs">
								{!isIntraoralMode && (
									<div className="px-2 py-1 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)]">
										<div className="text-[11px] text-[var(--ink-muted)]">Наклон зрачковой линии</div>
										<div className="font-bold text-[var(--ink)]">
											{formattedBipupillaryTilt}
										</div>
									</div>
								)}
								<div className={`px-2 py-1 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] ${isIntraoralMode ? 'col-span-2' : ''}`}>
									<div className="text-[11px] text-[var(--ink-muted)]">Сдвиг средней линии</div>
									<div className={`font-bold ${Math.abs(midlineOffsetMm) >= 1.5 ? 'text-[var(--danger)]' : 'text-[var(--ink)]'}`}>
										{midlineOffsetMm} мм
									</div>
								</div>
								<div className="px-2 py-1 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] col-span-2">
									<div className="text-[11px] text-[var(--ink-muted)]">Линия улыбки</div>
									<div className="font-semibold text-[var(--ink)]">
										{smileDescription}
									</div>
								</div>
							</div>
						</div>

						{/* 4. Таблица пропорций фронтальных зубов */}
						<div className="space-y-1 pb-2">
							<div className="text-xs font-semibold text-[var(--ink-muted)] flex items-center justify-between gap-2">
								<span>Пропорции фронтальных зубов:</span>
								<span className="font-mono text-[11px] text-[var(--ink-muted)] shrink-0">
									Ширина/высота: {ratioWH !== null ? `${ratioWH}%` : '—'}
								</span>
							</div>
							{centralMetric && lateralMetric && canineMetric && centralWidthMm !== null && centralHeightMm !== null && lateralWidthMm !== null && canineWidthMm !== null ? (
								<div className="border border-[var(--line)] rounded-lg overflow-hidden text-xs">
									<div className="grid grid-cols-4 bg-[var(--paper-soft)] px-2 py-1 font-bold text-[11px] text-[var(--ink-muted)] border-b border-[var(--line)]">
										<span>Зуб</span>
										<span>Ширина</span>
										<span>Высота</span>
										<span>Пропорция</span>
									</div>
									<div className="divide-y divide-[var(--line)] font-mono text-[11px]">
										<div className="grid grid-cols-4 px-2 py-0.5">
											<span className="font-bold">11 / 21</span>
											<span>{centralWidthMm} мм</span>
											<span>{centralHeightMm} мм</span>
											<span className="text-[var(--ink-muted)] font-bold">{Math.round(centralMetric.visibleProportionToCentral * 100)}%</span>
										</div>
										<div className="grid grid-cols-4 px-2 py-0.5">
											<span className="font-bold">12 / 22</span>
											<span>{lateralWidthMm} мм</span>
											<span>{lateralMetric.heightMm} мм</span>
											<span className="text-[var(--ink-muted)]">{Math.round(lateralMetric.visibleProportionToCentral * 100)}%</span>
										</div>
										<div className="grid grid-cols-4 px-2 py-0.5">
											<span className="font-bold">13 / 23</span>
											<span>{canineWidthMm} мм</span>
											<span>{canineMetric.heightMm} мм</span>
											<span className="text-[var(--ink-muted)]">{Math.round(canineMetric.visibleProportionToCentral * 100)}%</span>
										</div>
									</div>
								</div>
							) : (
								<div className="px-3 py-2 rounded-lg border border-dashed border-[var(--line)] bg-[var(--paper-soft)] text-xs text-[var(--ink-muted)] leading-snug">
									Откалибруйте линейку и границы дуги, чтобы рассчитать пропорции зубов.
								</div>
							)}
						</div>
					</>
				)}

						{!hasPhoto && (
							<div
								data-testid="dsd-sidebar-empty-metrics"
								className="px-3 py-2.5 rounded-lg border border-dashed border-[var(--line)] bg-[var(--paper-soft)] text-xs text-[var(--ink-muted)] leading-snug"
							>
								После загрузки снимка разметьте линии и калибровку — расчёт пропорций появится здесь.
							</div>
						)}
					</>
				)}

				{activeSection === 'lab' && (
					<div className="space-y-2.5">
						<div className="text-xs font-semibold text-[var(--ink-muted)]">
							Параметры наряда:
						</div>
						<div className="flex flex-col gap-2.5 text-xs">
							<div>
								<label className="text-[11px] text-[var(--ink-muted)] block mb-1">Материал</label>
								<DenteSelect
									ariaLabel="Материал реставрации"
									value={selectedMaterial}
									onChange={(value) => {
										if (value === '') {
											setSelectedMaterial('');
										} else if (isDsdAestheticMaterial(value)) {
											setSelectedMaterial(value);
										}
									}}
									options={[
										{ value: '', label: 'Не выбран' },
										{ value: 'emax_lithium_disilicate', label: 'Дисиликат лития' },
										{ value: 'zirconia_multilayer', label: 'Цирконий многослойный' },
										{ value: 'feldspathic_ceramic', label: 'Полевошпатовая керамика' },
										{ value: 'composite', label: 'Композит (макет)' },
									]}
								/>
							</div>
							<div>
								<label className="text-[11px] text-[var(--muted)] block mb-1">
									Цвет VITA {selectedVitaShade ? `(${selectedVitaShade})` : '(не выбран)'}
								</label>
								<div className="flex flex-wrap gap-1.5">
									{['BL2', 'A1', 'A2', 'A3', 'B1'].map((shade) => (
										<DenteButton
											key={shade}
											type="button"
											variant="secondary"
											size="sm"
											aria-pressed={selectedVitaShade === shade}
											data-testid={`dsd-vita-chip-${shade}`}
											onClick={() => setSelectedVitaShade((prev) => (prev === shade ? '' : shade))}
											className={`flex-1 min-w-[44px] text-xs font-bold ${
												selectedVitaShade === shade
													? 'bg-[var(--paper)] text-[var(--primary-text)] border-[var(--primary)]'
													: ''
											}`}
										>
											{shade}
										</DenteButton>
									))}
								</div>
							</div>
						</div>

						<div>
							<DenteTextarea
								label="Заметки для зубного техника / плана:"
								rows={2}
								value={doctorNotes}
								onChange={(e) => setDoctorNotes(e.target.value)}
								placeholder="Примечание для техника (необязательно)"
							/>
						</div>
					</div>
				)}
			</div>

			{/* Подвал действий: в компактном мобильном режиме — в одну аккуратную строку, без двойных этажей */}
			{(hasPhoto || activeSection === 'lab') && (
				<div className={`px-3 py-1.5 border-t border-[var(--line)] bg-[var(--paper-soft)] shrink-0 ${hideInternalHeader ? 'flex flex-row items-center gap-2' : 'flex flex-col gap-1.5'}`}>
					{hasPhoto && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							fullWidth={!hideInternalHeader}
							onClick={handleCopySummary}
							leftIcon={isCopied ? <Check className="w-3.5 h-3.5 text-[var(--primary-text)]" /> : <Copy className="w-3.5 h-3.5" />}
							className={`text-xs font-semibold ${hideInternalHeader ? 'shrink-0 max-md:!px-2.5' : ''}`}
						>
							{isCopied ? 'Скопировано' : 'Копировать замеры'}
						</DenteButton>
					)}

					<DenteButton
						type="button"
						variant={primaryActionVariant}
						size="md"
						fullWidth={!hideInternalHeader}
						onClick={handleApply}
						leftIcon={<Send className="w-4 h-4" />}
						className={`rounded-xl font-bold text-xs sm:text-sm ${hideInternalHeader ? 'flex-1 min-w-0 max-md:!px-2.5 max-md:!text-[13px]' : ''}`}
						data-testid="btn-apply-dsd-to-plan-and-lab"
					>
						{hideInternalHeader ? 'В план и наряд' : 'Передать в план и наряд'}
					</DenteButton>
				</div>
			)}
		</div>
	);
};
