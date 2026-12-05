import React from "react";
import { UploadCloud } from "lucide-react";
import { DenteButton, DenteEmptyState } from "../../../ui";

interface PatientRadiologyEmptyStateProps {
	onUpload: () => void;
}

export const PatientRadiologyEmptyState: React.FC<PatientRadiologyEmptyStateProps> = ({ onUpload }) => {
	return (
		<DenteEmptyState
			illustration="imaging"
			compact
			testId="patient-radiology-empty"
			className="border-dashed"
			title="Снимки еще не привязаны"
			description="У пациента пока нет сохраненных КЛКТ или рентгеновских снимков в базе. Вы можете принять снимок из папки аппарата или загрузить DICOM файл."
			actionLabel="Загрузить исследование"
			onAction={onUpload}
			actionIcon={<UploadCloud className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
		/>
	);
};
