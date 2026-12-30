import React from "react";
import { Camera, Radio, HardDrive, RefreshCw, Eye } from "lucide-react";
import { DenteButton } from "../../ui";

interface DiagnosticImagingMetricsGridProps {
	sensorStatus: string;
	isCheckingSensors: boolean;
	onOpenPhoto: () => void;
	onOpenRvg: () => void;
	onOpenViewer: () => void;
	onCheckSensors: () => void;
}

export const DiagnosticImagingMetricsGrid: React.FC<DiagnosticImagingMetricsGridProps> = ({
	sensorStatus,
	isCheckingSensors,
	onOpenPhoto,
	onOpenRvg,
	onOpenViewer,
	onCheckSensors,
}) => {
	return (
		<div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
			<div className="dente-diagnostic-metric-card" data-testid="metric-2d-viewer">
				<div className="flex items-center gap-1.5 mb-0.5">
					<Eye size={16} className="text-[var(--primary-text)]" />
					<span className="dente-diagnostic-metric-label">Просмотр исследований</span>
				</div>
				<span className="text-sm font-semibold text-[var(--ink)]">
					Снимки пациента
				</span>
				<span className="text-xs text-[var(--muted)]">
					Калиброванные замеры и фильтры контраста
				</span>
				<DenteButton
					variant="secondary"
					size="md"
					fullWidth
					className="mt-2"
					onClick={onOpenViewer}
					data-testid="btn-open-study-viewer"
				>
					Открыть 2D просмотрщик
				</DenteButton>
			</div>

			<div className="dente-diagnostic-metric-card" data-testid="metric-rvg-sensor">
				<div className="flex items-center gap-1.5 mb-0.5">
					<Radio size={16} className="text-[var(--primary-text)]" />
					<span className="dente-diagnostic-metric-label">Радиовизиограф RVG</span>
				</div>
				<span className="text-sm font-semibold text-[var(--ink)]">
					Съёмка прицельного снимка
				</span>
				<span className="text-xs text-[var(--muted)]">
					{sensorStatus}
				</span>
				<DenteButton
					variant="primary"
					size="md"
					fullWidth
					className="mt-2"
					onClick={onOpenRvg}
					data-testid="btn-open-diagnostic-rvg"
				>
					Запустить захват RVG
				</DenteButton>
			</div>

			<div className="dente-diagnostic-metric-card" data-testid="metric-photo-protocol">
				<div className="flex items-center gap-1.5 mb-0.5">
					<Camera size={16} className="text-[var(--primary-text)]" />
					<span className="dente-diagnostic-metric-label">Фотопротокол</span>
				</div>
				<span className="text-sm font-semibold text-[var(--ink)]">
					Серия клинических снимков
				</span>
				<span className="text-xs text-[var(--muted)]">
					Сетка ракурсов и сравнение до и после
				</span>
				<DenteButton
					variant="secondary"
					size="md"
					fullWidth
					className="mt-2"
					onClick={onOpenPhoto}
					data-testid="btn-open-diagnostic-photo"
				>
					Открыть фотопротокол
				</DenteButton>
			</div>

			<div className="dente-diagnostic-metric-card" data-testid="metric-hot-folder">
				<div className="flex items-center gap-1.5 mb-0.5">
					<HardDrive size={16} className="text-[var(--primary-text)]" />
					<span className="dente-diagnostic-metric-label">Оборудование и шлюзы</span>
				</div>
				<span className="text-sm font-semibold text-[var(--ink)]">
					Подключение рентген-папок
				</span>
				<span className="text-xs text-[var(--muted)]">
					Автоматический приём новых исследований
				</span>
				<DenteButton
					variant="secondary"
					size="md"
					fullWidth
					loading={isCheckingSensors}
					className="mt-2"
					onClick={onCheckSensors}
					data-testid="btn-check-sensors"
					leftIcon={<RefreshCw size={13} />}
				>
					Проверить подключение
				</DenteButton>
			</div>
		</div>
	);
};
