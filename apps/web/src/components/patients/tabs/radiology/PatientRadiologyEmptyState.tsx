import React from "react";
import { Scan, UploadCloud } from "lucide-react";
import { DenteButton } from "../../../ui";

interface PatientRadiologyEmptyStateProps {
	onUpload: () => void;
}

export const PatientRadiologyEmptyState: React.FC<PatientRadiologyEmptyStateProps> = ({ onUpload }) => {
	return (
		<div
			className="p-8 text-center flex flex-col items-center justify-center gap-3 bg-[var(--paper-soft)] rounded-2xl border border-dashed border-[var(--line)]"
			data-testid="patient-radiology-empty"
		>
			<div className="w-12 h-12 rounded-2xl bg-teal-500/10 text-teal-500 border border-teal-500/20 flex items-center justify-center">
				<Scan className="w-6 h-6" />
			</div>
			<div className="max-w-md">
				<h4 className="text-sm font-bold text-[var(--ink)]">Снимки еще не привязаны</h4>
				<p className="text-xs text-[var(--muted)] mt-1 leading-relaxed">
					У пациента пока нет сохраненных КЛКТ или рентгеновских снимков в базе. Вы можете
					принять снимок из папки аппарата или загрузить DICOM файл.
				</p>
			</div>
			<DenteButton
				type="button"
				variant="primary"
				size="sm"
				onClick={onUpload}
				className="mt-1"
				leftIcon={<UploadCloud className="w-4 h-4 shrink-0" />}
			>
				<span>Загрузить исследование</span>
			</DenteButton>
		</div>
	);
};
