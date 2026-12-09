import React, { useState } from 'react';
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
}) => {
	const [selectedMaterial, setSelectedMaterial] = useState<DsdAestheticMaterial>('emax_lithium_disilicate');
	const [selectedVitaShade, setSelectedVitaShade] = useState('A2');
	const [selectedTranslucency, setSelectedTranslucency] = useState<'HT' | 'LT' | 'MO' | 'HO'>('HT');
	const [doctorNotes, setDoctorNotes] = useState('');
	const [isCopied, setIsCopied] = useState(false);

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
- Цвет VITA: ${selectedVitaShade} (${selectedTranslucency})`;

		navigator.clipboard.writeText(text);
		setIsCopied(true);
		setTimeout(() => setIsCopied(false), 2000);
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
			<div className="p-2.5 sm:p-3 border-b border-[var(--line)] flex items-center justify-between shrink-0">
				<div className="flex items-center gap-2">
					<Sparkles className="w-5 h-5 text-[var(--primary)]" />
					<h3 className="text-sm sm:text-base font-bold">Эстетический анализ (DSD)</h3>
				</div>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onResetToNorm}
					className="text-xs px-2.5"
					title="Сбросить направляющие к канонической норме"
				>
					К норме
				</DenteButton>
			</div>

			<div className="p-2.5 sm:p-3 space-y-2.5 flex-1 min-h-0 overflow-y-auto">
				{/* 1. Направляющие слои (Toggle chips) */}
				<div>
					<div className="text-xs font-semibold text-[var(--muted,#64748b)] mb-2 flex items-center gap-1.5">
						<Eye className="w-3.5 h-3.5" />
						<span>Направляющие оверлеи:</span>
					</div>
					<div className="grid grid-cols-2 gap-1.5">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => onToggleGuide('bipupillary')}
							rightIcon={guides.bipupillary ? <Check className="w-3.5 h-3.5" /> : undefined}
							className={`text-xs px-2 justify-between font-medium ${
								guides.bipupillary
									? 'bg-[var(--primary-soft)] border-[var(--primary)] text-[var(--primary)]'
									: 'opacity-65'
							}`}
						>
							Зрачковая линия
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => onToggleGuide('midline')}
							rightIcon={guides.midline ? <Check className="w-3.5 h-3.5" /> : undefined}
							className={`text-xs px-2 justify-between font-medium ${
								guides.midline
									? 'bg-[var(--danger-soft)] border-[var(--danger)] text-[var(--danger-ink)]'
									: 'opacity-65'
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
									? 'bg-[var(--primary-soft)] border-[var(--primary)] text-[var(--primary)]'
									: 'opacity-65'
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
									? 'bg-[var(--warning-soft)] border-[var(--warning)] text-[var(--warning-ink)]'
									: 'opacity-65'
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
				<div className="p-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-2">
					<div className="flex items-center justify-between text-xs">
						<span className="font-semibold text-[var(--muted)]">Ориентация фото:</span>
						<span className="font-mono text-[var(--primary)] font-bold">
							{rotationDegrees.toFixed(1)}°
						</span>
					</div>
					<div className="flex items-center gap-1.5">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={onAutoLevel}
							leftIcon={<Sliders className="w-3.5 h-3.5" />}
							className="flex-1 px-2 border-[var(--primary)]/40 bg-[var(--primary-soft)] text-[var(--primary)] text-xs font-semibold"
							title="Автоматически повернуть фото строго параллельно зрачковой линии"
						>
							Выровнять по зрачкам
						</DenteButton>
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

				{/* 3. Измеренные клинические параметры */}
				<div className="space-y-2">
					<div className="text-xs font-semibold text-[var(--muted)] flex items-center gap-1.5">
						<Activity className="w-3.5 h-3.5" />
						<span>Клинические параметры:</span>
					</div>
					<div className="grid grid-cols-2 gap-2 text-xs">
						<div className="p-2 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)]">
							<div className="text-[11px] text-[var(--muted)]">Зрачковый крен</div>
							<div className="font-bold text-[var(--primary)] mt-0.5">
								{bipupillaryTilt >= 0 ? '+' : ''}
								{bipupillaryTilt.toFixed(1)}°
							</div>
						</div>
						<div className="p-2 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)]">
							<div className="text-[11px] text-[var(--muted)]">Сдвиг средней линии</div>
							<div className="font-bold text-[var(--danger)] mt-0.5">
								{midlineOffsetMm} мм
							</div>
						</div>
						<div className="p-2 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] col-span-2">
							<div className="text-[11px] text-[var(--muted)]">Линия улыбки (Smile Arc)</div>
							<div className="font-semibold text-[var(--primary)] mt-0.5">
								{smileDescription}
							</div>
						</div>
					</div>
				</div>

				{/* 4. Таблица пропорций резцов Wheeler 2.5D */}
				<div className="space-y-1.5">
					<div className="text-xs font-semibold text-[var(--muted,#64748b)] flex items-center justify-between">
						<span>Пропорции резцов Wheeler 2.5D:</span>
						<span className="font-mono text-[11px] text-[var(--warning,#f59e0b)]">
							W/L: {ratioWH}%
						</span>
					</div>
					<div className="border border-[var(--line)] rounded-lg overflow-hidden text-xs">
						<div className="grid grid-cols-4 bg-[var(--paper-soft)] p-1.5 font-bold text-[11px] text-[var(--ink-muted)] border-b border-[var(--line)]">
							<span>Зуб</span>
							<span>Ширина</span>
							<span>Высота</span>
							<span>Пропорция</span>
						</div>
						<div className="divide-y divide-[var(--line)] font-mono text-[11px]">
							<div className="grid grid-cols-4 p-1.5">
								<span className="font-bold">11 / 21</span>
								<span>{centralWidthMm} мм</span>
								<span>{centralHeightMm} мм</span>
								<span className="text-[var(--warning,#f59e0b)] font-bold">100% (база)</span>
							</div>
							<div className="grid grid-cols-4 p-1.5">
								<span className="font-bold">12 / 22</span>
								<span>{lateralWidthMm} мм</span>
								<span>{Math.round(centralHeightMm * 0.88 * 10) / 10} мм</span>
								<span className="text-[var(--warning,#f59e0b)]">61.8%</span>
							</div>
							<div className="grid grid-cols-4 p-1.5">
								<span className="font-bold">13 / 23</span>
								<span>{canineWidthMm} мм</span>
								<span>{Math.round(centralHeightMm * 0.95 * 10) / 10} мм</span>
								<span className="text-[var(--warning,#f59e0b)]">38.2%</span>
							</div>
						</div>
					</div>
				</div>

				{/* 5. Рекомендация для лаборатории ЗТЛ */}
				<div className="space-y-2 pt-2 border-t border-[var(--line)]">
					<div className="text-xs font-semibold text-[var(--ink-muted)]">
						Параметры заказ-наряда ЗТЛ:
					</div>
					<div className="grid grid-cols-2 gap-2 text-xs">
						<div>
							<label className="text-[11px] text-[var(--ink-muted)] block mb-1">Материал</label>
							<select
								value={selectedMaterial}
								onChange={(e) => {
									if (isDsdAestheticMaterial(e.target.value)) {
										setSelectedMaterial(e.target.value);
									}
								}}
								className="w-full px-2 py-1.5 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] font-medium cursor-pointer"
							>
								<option value="emax_lithium_disilicate">IPS e.max (Дисиликат)</option>
								<option value="zirconia_multilayer">Цирконий Multi-layer</option>
								<option value="feldspathic_ceramic">Полевошпатовая керамика</option>
								<option value="composite">Композит (Mock-up)</option>
							</select>
						</div>
						<div>
							<label className="text-[11px] text-[var(--muted,#64748b)] block mb-1">Цвет VITA</label>
							<div className="flex gap-1">
								{['BL2', 'A1', 'A2', 'A3', 'B1'].map((shade) => (
									<DenteButton
										key={shade}
										type="button"
										variant="secondary"
										size="sm"
										onClick={() => setSelectedVitaShade(shade)}
										className={`flex-1 !px-1 min-w-[36px] text-xs font-bold [&>span]:overflow-visible ${
											selectedVitaShade === shade
												? 'bg-[var(--primary-soft)] text-[var(--primary)] border-[var(--primary)]'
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
						<label className="text-[11px] text-[var(--muted,#64748b)] block mb-1">
							Заметки для зубного техника / плана:
						</label>
						<textarea
							rows={2}
							value={doctorNotes}
							onChange={(e) => setDoctorNotes(e.target.value)}
							placeholder="Пример: удлинить режущий край 11, 21 на 1.0 мм, закрыть диастему..."
							className="w-full text-xs p-2 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--primary)]"
						/>
					</div>
				</div>
			</div>

			{/* Подвал действий: 1 Primary CTA + вторичные */}
			<div className="p-2.5 sm:p-3 border-t border-[var(--line)] bg-[var(--paper-soft)] flex flex-col gap-1.5 shrink-0">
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

				{/* РОBНО 1 PRIMARY CTA: Никогда не disabled (Мандат 8e / 8am) */}
				<DenteButton
					type="button"
					variant="primary"
					size="lg"
					fullWidth
					onClick={handleApply}
					leftIcon={<Send className="w-4 h-4" />}
					className="rounded-xl font-bold text-xs sm:text-sm shadow-md"
					data-testid="btn-apply-dsd-to-plan-and-lab"
				>
					Применить к плану лечения и ЗТЛ
				</DenteButton>
			</div>
		</div>
	);
};
