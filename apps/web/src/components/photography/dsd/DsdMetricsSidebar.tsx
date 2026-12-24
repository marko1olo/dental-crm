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
import type { DsdAnalysisData, DsdToothMetric, DsdAestheticMaterial } from '@dental/shared';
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
}) => {
	const [selectedMaterial, setSelectedMaterial] = useState<DsdAestheticMaterial>('emax_lithium_disilicate');
	const [selectedVitaShade, setSelectedVitaShade] = useState('');
	const [selectedTranslucency, setSelectedTranslucency] = useState<'HT' | 'LT' | 'MO' | 'HO'>('HT');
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
	const [activeSection, setActiveSection] = useState<'metrics' | 'lab'>('metrics');

	// Вычисление масштаба: пикселей на мм
	const calibDx = calibration.p2.x - calibration.p1.x;
	const calibDy = calibration.p2.y - calibration.p1.y;
	const calibDistPx = Math.max(1, Math.sqrt(calibDx * calibDx + calibDy * calibDy));
	const mmPerPx = calibration.knownMm / calibDistPx;

	// Крен межзрачковой линии
	const pupilDx = landmarks.rightPupil.x - landmarks.leftPupil.x;
	const pupilDy = landmarks.rightPupil.y - landmarks.leftPupil.y;
	const bipupillaryTilt = (Math.atan2(pupilDy, pupilDx) * 180) / Math.PI;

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

	// Зубы Wheeler 2.5D и золотая пропорция
	const centralWidthMm = Math.round((landmarks.teethArchWidth * 0.25) * mmPerPx * 10) / 10;
	const lateralWidthMm = Math.round((centralWidthMm / 1.618) * 10) / 10;
	const canineWidthMm = Math.round((lateralWidthMm / 1.618) * 10) / 10;
	const centralHeightMm = Math.round(landmarks.teethArchHeight * mmPerPx * 10) / 10;
	const ratioWH = centralHeightMm > 0 ? Math.round((centralWidthMm / centralHeightMm) * 100) : 80;
	const ratioWhDecimal = centralHeightMm > 0 ? Number((centralWidthMm / centralHeightMm).toFixed(2)) : 0.8;

	const teethMetrics: DsdToothMetric[] = [
		{ toothFdi: 13, widthMm: canineWidthMm, heightMm: Math.round(centralHeightMm * 0.95 * 10) / 10, ratioWidthToHeight: 0.75, visibleProportionToCentral: 0.38, goldenDeviationPercent: 2 },
		{ toothFdi: 12, widthMm: lateralWidthMm, heightMm: Math.round(centralHeightMm * 0.88 * 10) / 10, ratioWidthToHeight: 0.72, visibleProportionToCentral: 0.62, goldenDeviationPercent: 1 },
		{ toothFdi: 11, widthMm: centralWidthMm, heightMm: centralHeightMm, ratioWidthToHeight: ratioWhDecimal, visibleProportionToCentral: 1.0, goldenDeviationPercent: 0 },
		{ toothFdi: 21, widthMm: centralWidthMm, heightMm: centralHeightMm, ratioWidthToHeight: ratioWhDecimal, visibleProportionToCentral: 1.0, goldenDeviationPercent: 0 },
		{ toothFdi: 22, widthMm: lateralWidthMm, heightMm: Math.round(centralHeightMm * 0.88 * 10) / 10, ratioWidthToHeight: 0.72, visibleProportionToCentral: 0.62, goldenDeviationPercent: 1 },
		{ toothFdi: 23, widthMm: canineWidthMm, heightMm: Math.round(centralHeightMm * 0.95 * 10) / 10, ratioWidthToHeight: 0.75, visibleProportionToCentral: 0.38, goldenDeviationPercent: 2 },
	];

	const handleCopySummary = () => {
		const text = `Клинический анализ Digital Smile Design:
- Межзрачковый наклон: ${bipupillaryTilt.toFixed(1)}°
- Смещение средней линии: ${midlineOffsetMm} мм
- Дуга улыбки: ${smileDescription}
- Центральные резцы (11, 21): ширина ${centralWidthMm} мм, высота ${centralHeightMm} мм (W/L: ${ratioWH}%)
- Боковые резцы (12, 22): ширина ${lateralWidthMm} мм (золотая пропорция 61.8%)
- Клыки (13, 23): ширина ${canineWidthMm} мм (золотая пропорция 38.2%)
- Рекомендованный материал: ${selectedMaterial === 'emax_lithium_disilicate' ? 'Дисиликат лития (IPS e.max CAD)' : 'Цирконий Multi-layer'}
- Цвет VITA: ${selectedVitaShade ? `${selectedVitaShade} (${selectedTranslucency})` : 'не выбран'}`;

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
			calibratedMmPerPx: mmPerPx,
			calibrationDistancePx: calibDistPx,
			calibrationKnownMm: calibration.knownMm,
			bipupillaryTiltDegrees: Math.round(bipupillaryTilt * 10) / 10,
			facialMidlineOffsetMm: midlineOffsetMm,
			smileArcCurvature: smileCurvature,
			smileArcSymmetryPercent: 95,
			teethMetrics,
			recommendedMaterial: selectedMaterial,
			recommendedVitaShade: selectedVitaShade,
			translucencyLevel: selectedTranslucency,
			doctorNotes,
		});
	};

	return (
		<div className="flex flex-col h-full bg-[var(--paper)] border-l border-[var(--line)] text-[var(--ink)] overflow-hidden">
			{/* Шапка боковой панели */}
			<div className="px-3 py-2 border-b border-[var(--line)] flex flex-col gap-2 shrink-0">
				<div className="flex items-center justify-between gap-2">
					<div className="flex items-center gap-2 min-w-0">
						<Sparkles className="w-4 h-4 text-[var(--primary)] shrink-0" />
						<h3 className="text-sm font-bold truncate">Эстетический анализ (DSD)</h3>
					</div>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onResetToNorm}
						className="text-xs px-2.5 shrink-0"
						title="Сбросить направляющие к канонической норме"
					>
						К норме
					</DenteButton>
				</div>
				<DenteSegmented
					fullWidth
					size="sm"
					ariaLabel="Панель замеров и заказа ЗТЛ"
					value={activeSection}
					onChange={setActiveSection}
					options={[
						{ value: 'metrics', label: 'Замеры и оси', testId: 'tab-dsd-metrics-section' },
						{ value: 'lab', label: 'Заказ ЗТЛ', testId: 'tab-dsd-lab-order' },
					]}
				/>
			</div>

			<div className="px-3 py-2.5 pb-4 flex flex-col gap-2 flex-1 min-h-0 overflow-y-auto">
				{activeSection === 'metrics' && (
					<>
						{/* 1. Направляющие слои */}
						<div className="max-sm:order-3">
							<div className="text-xs font-semibold text-[var(--muted,#64748b)] mb-1.5 flex items-center gap-1.5">
						<Eye className="w-3.5 h-3.5" />
						<span>Направляющие оверлеи:</span>
					</div>
					<div className="grid grid-cols-2 gap-1.5">
						{hasPhoto && !isIntraoralMode && (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => onToggleGuide('bipupillary')}
								rightIcon={guides.bipupillary ? <Check className="w-3.5 h-3.5" /> : undefined}
								className={`text-xs px-2 justify-between font-medium ${
									guides.bipupillary
										? 'bg-[var(--paper)] border-[var(--primary)] text-[var(--primary)] font-semibold'
										: 'opacity-70'
								}`}
							>
								Зрачковая линия
							</DenteButton>
						)}
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => onToggleGuide('midline')}
							rightIcon={guides.midline ? <Check className="w-3.5 h-3.5" /> : undefined}
							className={`text-xs px-2 justify-between font-medium ${
								guides.midline
									? 'bg-[var(--paper)] border-[var(--primary)] text-[var(--primary)] font-semibold'
									: 'opacity-70'
							}`}
						>
							Средняя линия
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => onToggleGuide('smileArc')}
							rightIcon={guides.smileArc ? <Check className="w-3.5 h-3.5" /> : undefined}
							className={`text-xs px-2 justify-between font-medium ${
								guides.smileArc
									? 'bg-[var(--paper)] border-[var(--primary)] text-[var(--primary)] font-semibold'
									: 'opacity-70'
							}`}
						>
							Дуга улыбки
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => onToggleGuide('goldenRatio')}
							rightIcon={guides.goldenRatio ? <Check className="w-3.5 h-3.5" /> : undefined}
							className={`text-xs px-2 justify-between font-medium ${
								guides.goldenRatio
									? 'bg-[var(--paper)] border-[var(--primary)] text-[var(--primary)] font-semibold'
									: 'opacity-70'
							}`}
						>
							Золотое сечение
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => onToggleGuide('calibration')}
							rightIcon={guides.calibration ? <Check className="w-3.5 h-3.5" /> : undefined}
							className={`text-xs px-2 justify-between font-medium col-span-2 ${
								guides.calibration
									? 'bg-[var(--paper-soft)] border-[var(--line-strong)] text-[var(--ink)] font-bold'
									: 'opacity-65'
							}`}
						>
							{`Калибровочная линейка (${calibration.knownMm} мм)`}
						</DenteButton>
					</div>
				</div>

				{/* 2. Быстрое выравнивание горизонта фото */}
				<div className="max-sm:order-4 p-2 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-1.5">
					<div className="flex items-center justify-between text-xs">
						<span className="font-semibold text-[var(--muted)]">Ориентация фото:</span>
						<span className="font-mono text-[var(--primary)] font-bold">
							{rotationDegrees.toFixed(1)}°
						</span>
					</div>
					<div className="flex items-center gap-1.5">
						{!hasPhoto ? (
							<span className="flex-1 text-[11px] text-[var(--ink-muted)] leading-snug">
								Ожидается снимок для выравнивания
							</span>
						) : !isIntraoralMode ? (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={onAutoLevel}
								leftIcon={<Sliders className="w-3.5 h-3.5 text-[var(--primary)]" />}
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
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => onRotatePhoto(0.5)}
							className="px-2"
							title="Поворот +0.5°"
							aria-label="Поворот +0.5°"
						>
							<RotateCw className="w-3.5 h-3.5" />
						</DenteButton>
					</div>
				</div>

				{/* 3. Измеренные клинические параметры (скрываются до реальной загрузки фото) */}
				{hasPhoto && (
					<>
						<div className="max-sm:order-1 space-y-1.5">
							<div className="text-xs font-semibold text-[var(--muted)] flex items-center gap-1.5">
								<Activity className="w-3.5 h-3.5" />
								<span>Клинические параметры:</span>
							</div>
							<div className="grid grid-cols-2 gap-1.5 text-xs">
								{!isIntraoralMode && (
									<div className="px-2 py-1.5 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)]">
										<div className="text-[11px] text-[var(--muted)]">Зрачковый крен</div>
										<div className="font-bold text-[var(--ink)] mt-0.5">
											{bipupillaryTilt >= 0 ? '+' : ''}
											{bipupillaryTilt.toFixed(1)}°
										</div>
									</div>
								)}
								<div className={`px-2 py-1.5 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] ${isIntraoralMode ? 'col-span-2' : ''}`}>
									<div className="text-[11px] text-[var(--muted)]">Сдвиг средней линии</div>
									<div className={`font-bold mt-0.5 ${Math.abs(midlineOffsetMm) >= 1.5 ? 'text-[var(--danger)]' : 'text-[var(--ink)]'}`}>
										{midlineOffsetMm} мм
									</div>
								</div>
								<div className="px-2 py-1.5 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] col-span-2">
									<div className="text-[11px] text-[var(--muted)]">Линия улыбки</div>
									<div className="font-semibold text-[var(--ink)] mt-0.5">
										{smileDescription}
									</div>
								</div>
							</div>
						</div>

						{/* 4. Таблица пропорций фронтальных зубов */}
						<div className="max-sm:order-2 space-y-1">
							<div className="text-xs font-semibold text-[var(--muted,#64748b)] flex items-center justify-between">
								<span>Пропорции фронтальных зубов:</span>
								<span className="font-mono text-[11px] text-[var(--ink-muted)]">
									W/L: {ratioWH}%
								</span>
							</div>
							<div className="border border-[var(--line)] rounded-lg overflow-hidden text-xs">
								<div className="grid grid-cols-4 bg-[var(--paper-soft)] px-2 py-1 font-bold text-[11px] text-[var(--ink-muted)] border-b border-[var(--line)]">
									<span>Зуб</span>
									<span>Ширина</span>
									<span>Высота</span>
									<span>Пропорция</span>
								</div>
								<div className="divide-y divide-[var(--line)] font-mono text-[11px]">
									<div className="grid grid-cols-4 px-2 py-1">
										<span className="font-bold">11 / 21</span>
										<span>{centralWidthMm} мм</span>
										<span>{centralHeightMm} мм</span>
										<span className="text-[var(--ink-muted)] font-bold">100%</span>
									</div>
									<div className="grid grid-cols-4 px-2 py-1">
										<span className="font-bold">12 / 22</span>
										<span>{lateralWidthMm} мм</span>
										<span>{Math.round(centralHeightMm * 0.88 * 10) / 10} мм</span>
										<span className="text-[var(--ink-muted)]">61.8%</span>
									</div>
									<div className="grid grid-cols-4 px-2 py-1">
										<span className="font-bold">13 / 23</span>
										<span>{canineWidthMm} мм</span>
										<span>{Math.round(centralHeightMm * 0.95 * 10) / 10} мм</span>
										<span className="text-[var(--ink-muted)]">38.2%</span>
									</div>
								</div>
							</div>
						</div>
					</>
				)}

						{!hasPhoto && (
							<div className="px-2.5 py-2 rounded-lg border border-dashed border-[var(--line)] bg-[var(--paper-soft)] text-[11px] text-[var(--ink-muted)] leading-snug">
								Для расчёта наклона и пропорций улыбки загрузите фото в «Анфас улыбка».
							</div>
						)}
					</>
				)}

				{activeSection === 'lab' && (
					<div className="space-y-2.5">
						<div className="text-xs font-semibold text-[var(--ink-muted)]">
							Параметры заказ-наряда ЗТЛ:
						</div>
						<div className="flex flex-col gap-2.5 text-xs">
							<div>
								<label className="text-[11px] text-[var(--ink-muted)] block mb-1">Материал</label>
								<DenteSelect
									ariaLabel="Материал реставрации"
									value={selectedMaterial}
									onChange={(value) => {
										if (isDsdAestheticMaterial(value)) {
											setSelectedMaterial(value);
										}
									}}
									options={[
										{ value: 'emax_lithium_disilicate', label: 'IPS e.max (Дисиликат)' },
										{ value: 'zirconia_multilayer', label: 'Цирконий Multi-layer' },
										{ value: 'feldspathic_ceramic', label: 'Полевошпатовая керамика' },
										{ value: 'composite', label: 'Композит (Mock-up)' },
									]}
								/>
							</div>
							<div>
								<label className="text-[11px] text-[var(--muted,#64748b)] block mb-1">
									Цвет VITA {selectedVitaShade ? `(${selectedVitaShade})` : '(не выбран)'}
								</label>
								<div className="flex flex-wrap gap-1.5">
									{['BL2', 'A1', 'A2', 'A3', 'B1'].map((shade) => (
										<DenteButton
											key={shade}
											type="button"
											variant="secondary"
											size="sm"
											onClick={() => setSelectedVitaShade(shade)}
											className={`flex-1 min-w-[44px] text-xs font-bold ${
												selectedVitaShade === shade
													? 'bg-[var(--paper)] text-[var(--primary)] border-[var(--primary)]'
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

			{/* Подвал действий: 1 Primary CTA + вторичные */}
			<div className="px-3 py-2 border-t border-[var(--line)] bg-[var(--paper-soft)] flex flex-col gap-1.5 shrink-0">
				<div className="flex items-center gap-2">
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						fullWidth
						onClick={handleCopySummary}
						leftIcon={isCopied ? <Check className="w-3.5 h-3.5 text-[var(--primary)]" /> : <Copy className="w-3.5 h-3.5" />}
						className="text-xs font-semibold"
					>
						{isCopied ? 'Скопировано!' : 'Копировать замеры'}
					</DenteButton>
				</div>

				<DenteButton
					type="button"
					variant={primaryActionVariant}
					size="lg"
					fullWidth
					onClick={handleApply}
					leftIcon={<Send className="w-4 h-4" />}
					className="rounded-xl font-bold text-xs sm:text-sm"
					data-testid="btn-apply-dsd-to-plan-and-lab"
				>
					Применить к плану лечения и ЗТЛ
				</DenteButton>
			</div>
		</div>
	);
};
