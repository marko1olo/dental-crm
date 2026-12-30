import React from "react";
import { UploadCloud } from "lucide-react";
import { DARKROOM_TOKEN_SCOPE } from "../darkroomTokens.js";

export interface ClinicalEmptyDropzoneProps {
	readonly imageLoadError: boolean;
	readonly containerRef: React.RefObject<HTMLDivElement | null>;
}

export const ClinicalEmptyDropzone: React.FC<ClinicalEmptyDropzoneProps> = ({
	imageLoadError,
	containerRef,
}) => {
	return (
		<div
			className="clinical-image-container flex flex-col items-center justify-center p-8 text-center rounded-xl border border-dashed border-[var(--line-strong)] bg-[var(--palette-graphite-950)] text-[var(--palette-graphite-300)] min-h-[400px] h-[480px] max-h-[calc(100vh-280px)] flex-1 w-full"
			data-radiology-darkroom="true"
			style={{ ...DARKROOM_TOKEN_SCOPE, colorScheme: "dark" }}
			ref={containerRef}
			data-testid="clinical-image-placeholder"
		>
			<UploadCloud size={40} className="mb-2 text-[var(--palette-teal-300)] opacity-85" />
			<strong className="text-sm font-bold text-[var(--palette-graphite-100)] mb-1">
				{imageLoadError ? "Снимок недоступен или повреждён" : "Снимок не выбран или ожидает загрузки"}
			</strong>
			<p className="text-xs text-[var(--palette-graphite-300)] max-w-sm m-0">
				{imageLoadError
					? "Не удалось отобразить графический файл. Выберите другой снимок из списка или загрузите новый."
					: "Выберите файл DICOM или снимок визиографа из списка или перетащите файл в рабочую область"}
			</p>
		</div>
	);
};
