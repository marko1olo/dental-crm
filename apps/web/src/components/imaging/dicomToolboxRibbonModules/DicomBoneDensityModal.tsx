import React from "react";
import { ResponsiveModalSurface } from "../../ui/ResponsiveModalSurface.js";
import { MISCH_CLINICAL_GUIDES, statPillStyle } from "./dicomRibbonConstants.js";
import { DicomBoneDensitySvgChart } from "./DicomBoneDensitySvgChart.js";
import type { DicomBoneDensityModalProps } from "./types.js";

export const DicomBoneDensityModal: React.FC<DicomBoneDensityModalProps> = ({
	isOpen,
	stats,
	onClose,
	onInsertToProtocol,
}) => {
	if (!stats) return null;

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Профиль плотности кости (Шкала Хаунсфилда HU)"
			subtitle={`Классификация Misch (${stats.dominantClass}) · ${stats.lengthMm} мм`}
			size="md"
			testId="dicom-hu-density-modal"
			cancelLabel="Отмена"
			primaryAction={{
				label: "Внести в медицинскую карту",
				onClick: onInsertToProtocol,
			}}
		>
			<div className="flex flex-col gap-3">
			<div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
				<div style={statPillStyle}>
					<span className="text-[11px] text-[var(--ink-muted)]">Средняя</span>
					<strong className="text-xs text-sky-500">{stats.meanHu} HU</strong>
				</div>
				<div style={statPillStyle}>
					<span className="text-[11px] text-[var(--ink-muted)]">Класс Misch</span>
					<strong className="text-xs text-[var(--primary-text)]">{stats.dominantClass}</strong>
				</div>
				<div style={statPillStyle}>
					<span className="text-[11px] text-[var(--ink-muted)]">Минимум</span>
					<strong className="text-xs text-amber-500">{stats.minHu} HU</strong>
				</div>
				<div style={statPillStyle}>
					<span className="text-[11px] text-[var(--ink-muted)]">Максимум</span>
					<strong className="text-xs text-purple-500">{stats.maxHu} HU</strong>
				</div>
			</div>

			<DicomBoneDensitySvgChart stats={stats} />

			<div className="bg-[var(--teal-surface)] border border-[var(--primary)]/30 rounded-lg p-2.5 text-xs text-[var(--ink)]">
				<div className="font-semibold text-[var(--primary-text)] mb-1">
					Клинический протокол для плотности {stats.dominantClass}:
				</div>
				<span>{MISCH_CLINICAL_GUIDES[stats.dominantClass] || MISCH_CLINICAL_GUIDES.D2}</span>
			</div>
			</div>
		</ResponsiveModalSurface>
	);
};
