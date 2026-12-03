import type { DentalRadiologyStudyType } from "@dental/shared";
import { Download, Plus, Printer } from "lucide-react";
import type React from "react";
import { DenteButton } from "../ui";

export interface RadiationSafetyToolbarProps {
	onAddStudy: (type: DentalRadiologyStudyType, area: string) => void;
	onExportCsv: () => void;
	onPrintSanpin: () => void;
}

export const RadiationSafetyToolbar: React.FC<RadiationSafetyToolbarProps> = ({
	onAddStudy,
	onExportCsv,
	onPrintSanpin,
}) => {
	return (
		<div className="px-5 py-2.5 border-b border-[var(--line)] bg-[var(--paper-soft)] flex flex-wrap items-center justify-between gap-2 shrink-0">
			<div className="flex items-center gap-1.5 flex-wrap">
				<span className="text-xs text-[var(--muted)] font-medium mr-1">
					Добавить:
				</span>
				<DenteButton
					variant="secondary"
					onClick={() =>
						onAddStudy("intraoral_radiovisiography", "Прицельный снимок")
					}
					className="px-3 text-xs font-semibold hover:border-[var(--teal,#0d9488)] hover:text-[var(--teal,#0d9488)] shadow-2xs gap-1.5"
					data-testid="btn-add-rvg-dose"
					leftIcon={<Plus className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>Визиография (~2 мкЗв)</span>
				</DenteButton>
				<DenteButton
					variant="secondary"
					onClick={() =>
						onAddStudy("optg_digital_panoramic", "Панорамный обзор")
					}
					className="px-3 text-xs font-semibold hover:border-[var(--teal,#0d9488)] hover:text-[var(--teal,#0d9488)] shadow-2xs gap-1.5"
					data-testid="btn-add-optg-dose"
					leftIcon={<Plus className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>ОПТГ (~12 мкЗв)</span>
				</DenteButton>
				<DenteButton
					variant="secondary"
					onClick={() => onAddStudy("cbct_segment_5x5", "Сегмент челюсти")}
					className="px-3 text-xs font-semibold hover:border-[var(--teal,#0d9488)] hover:text-[var(--teal,#0d9488)] shadow-2xs gap-1.5"
					data-testid="btn-add-cbct-dose"
					leftIcon={<Plus className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>КЛКТ (~35 мкЗв)</span>
				</DenteButton>
			</div>

			<div className="flex items-center gap-2">
				<DenteButton
					variant="secondary"
					onClick={onExportCsv}
					className="px-3 text-xs font-semibold text-[var(--muted)] hover:text-[var(--ink)] shadow-2xs gap-1.5"
					data-testid="btn-export-csv"
					title="Экспорт журнала лучевой нагрузки в CSV"
					leftIcon={<Download className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>CSV</span>
				</DenteButton>
				<DenteButton
					variant="primary"
					onClick={onPrintSanpin}
					className="px-3.5 text-xs font-bold shadow-2xs gap-1.5"
					data-testid="btn-print-sanpin-form"
					title="Печать листа лучевой нагрузки"
					leftIcon={<Printer className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>Печать листа доз</span>
				</DenteButton>
			</div>
		</div>
	);
};
