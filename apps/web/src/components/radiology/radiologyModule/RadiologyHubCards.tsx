import React from "react";
import { Box, FileText, Layers, Printer, Sparkles, SplitSquareHorizontal } from "lucide-react";
import { DenteButton } from "../../ui";

export interface RadiologyHubCardsProps {
	onOpenReferral: () => void;
	onOpenReportStudio: () => void;
	onOpen3dStudio: () => void;
	onOpenDicomViewer: () => void;
	onOpenSensorViewer: () => void;
	onOpenConsultation: () => void;
}

export function RadiologyHubCards({
	onOpenReferral, onOpenReportStudio, onOpen3dStudio,
	onOpenDicomViewer, onOpenSensorViewer, onOpenConsultation,
}: RadiologyHubCardsProps) {
	return (
		<div className="flex-1 p-5 overflow-y-auto flex flex-col gap-4">
			<div className="grid grid-cols-1 md:grid-cols-3 gap-4">
				{/* Card 1: Referral & Protocols */}
				<div className="p-4 rounded-2xl bg-[var(--paper-soft)] border border-[var(--line)] flex flex-col justify-between">
					<div>
						<div className="flex items-center justify-between mb-2">
							<span className="text-xs font-semibold text-[var(--muted)]">Направление на исследование</span>
							<FileText className="w-4 h-4 text-[var(--primary-text)]" />
						</div>
						<h4 className="text-sm font-bold text-[var(--ink)] mb-1">Официальное направление на КЛКТ</h4>
						<p className="text-xs text-[var(--muted)] mb-3 leading-relaxed">
							Быстрое оформление у кресла: выбор области (16×10, 10×10, 5×5, ВНЧС), целей сканирования, печать со штрихкодом и QR.
						</p>
					</div>
					<div className="flex flex-col gap-2 mt-2">
						<DenteButton variant="secondary" size="sm" onClick={onOpenReferral} className="w-full gap-2 rounded-xl text-xs font-bold hover:border-[var(--primary)]" leftIcon={<Printer className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />}>
							<span>Выписать направление</span>
						</DenteButton>
						<DenteButton variant="secondary" size="sm" onClick={onOpenReportStudio} className="w-full gap-2 rounded-xl text-xs font-bold hover:border-emerald-600 hover:text-emerald-600" data-testid="btn-hub-report-studio" leftIcon={<FileText className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}>
							<span>Конструктор отчетов (Печать)</span>
						</DenteButton>
					</div>
				</div>

				{/* Card 2: 3D MPR Studio */}
				<div className="p-4 rounded-2xl bg-[var(--paper-soft)] border border-[var(--line)] flex flex-col justify-between">
					<div>
						<div className="flex items-center justify-between mb-2">
							<span className="text-xs font-semibold text-[var(--muted)]">3D Планирование (MPR)</span>
							<Box className="w-4 h-4 text-blue-500" />
						</div>
						<h4 className="text-sm font-bold text-[var(--ink)] mb-1">Томография и имплантация</h4>
						<p className="text-xs text-[var(--muted)] mb-3 leading-relaxed">
							Аксиальные, сагиттальные, корональные срезы, панорамная кривая зубной дуги, мандибулярный нерв и плотность по Мишу (D1–D4).
						</p>
					</div>
					<DenteButton variant="secondary" size="sm" onClick={onOpen3dStudio} className="w-full gap-2 rounded-xl text-xs font-bold hover:border-[var(--primary)]" leftIcon={<Box className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />}>
						<span>Запустить 3D Студию</span>
					</DenteButton>
				</div>

				{/* Card 3: 2D Visio & DICOM */}
				<div className="p-4 rounded-2xl bg-[var(--paper-soft)] border border-[var(--line)] flex flex-col justify-between">
					<div>
						<div className="flex items-center justify-between mb-2">
							<span className="text-xs font-semibold text-[var(--muted)]">Прицельные снимки и 2D</span>
							<Layers className="w-4 h-4 text-emerald-500" />
						</div>
						<h4 className="text-sm font-bold text-[var(--ink)] mb-1">Прицельные снимки</h4>
						<p className="text-xs text-[var(--muted)] mb-3 leading-relaxed">
							Просмотр снимков за &lt;50мс, аппаратные фильтры контрастности, калиброванная линейка и быстрое внесение рентген-нормы в медицинскую карту.
						</p>
					</div>
					<div className="flex flex-col gap-2 mt-2">
						<DenteButton variant="secondary" size="sm" onClick={onOpenDicomViewer} className="w-full gap-2 rounded-xl text-xs font-bold hover:border-[var(--primary)]" leftIcon={<Layers className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}>
							<span>Открыть визиограммы</span>
						</DenteButton>
						<DenteButton variant="secondary" size="sm" onClick={onOpenSensorViewer} className="w-full gap-2 rounded-xl text-xs font-bold hover:border-[var(--primary)]" data-testid="btn-open-sensor-study-viewer" leftIcon={<Sparkles className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />}>
							<span>2D Рентген-просмотрщик</span>
						</DenteButton>
					</div>
				</div>

				{/* Card 4: Clinical Consultation */}
				<div className="p-4 rounded-2xl bg-[var(--paper-soft)] border border-[var(--line)] flex flex-col justify-between">
					<div>
						<div className="flex items-center justify-between mb-2">
							<span className="text-xs font-semibold text-[var(--muted)]">Консультация у кресла</span>
							<SplitSquareHorizontal className="w-4 h-4 text-[#00C853]" />
						</div>
						<h4 className="text-sm font-bold text-[var(--ink)] mb-1">Сплит-сравнение и 8 дисциплин</h4>
						<p className="text-xs text-[var(--muted)] mb-3 leading-relaxed">
							Синхронное сопоставление снимков До/После, векторные стрелки и клинический каталог патологий по 8 стоматологическим дисциплинам.
						</p>
					</div>
					<DenteButton variant="secondary" size="sm" onClick={onOpenConsultation} className="w-full gap-2 rounded-xl text-xs font-bold hover:border-[#00C853] hover:text-[#00C853]" data-testid="btn-launch-consultation-card" leftIcon={<SplitSquareHorizontal className="w-3.5 h-3.5 text-[#00C853] shrink-0" />}>
						<span>Запустить консультацию</span>
					</DenteButton>
				</div>
			</div>
		</div>
	);
}
