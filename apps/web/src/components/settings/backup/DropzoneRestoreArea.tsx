import type React from "react";
import { DenteFileDropzone } from "../../ui";

export interface DropzoneRestoreAreaProps {
	readonly fileInputRef?: React.RefObject<HTMLInputElement | null> | undefined;
	readonly handleFileSelect?: ((e: React.ChangeEvent<HTMLInputElement>) => void) | undefined;
	readonly onFileSelected?: ((file: File) => void) | undefined;
	readonly importFileName: string | null;
}

export const DropzoneRestoreArea: React.FC<DropzoneRestoreAreaProps> = ({
	onFileSelected,
	importFileName,
}) => {
	return (
		<div className="mb-4">
			<DenteFileDropzone
				accept=".dente,.dentalbackup,application/json"
				title={
					importFileName
						? `Выбран файл: ${importFileName}`
						: "Нажмите, чтобы выбрать архив .dentalbackup (.dente) с диска или перетащите сюда"
				}
				description="Поддерживаются защищённые автономные архивы DENTE Vault (.dentalbackup / .dente)"
				selectLabel="Выбрать файл"
				testId="backup-file-input"
				onFilesSelected={(files) => {
					const first = files[0];
					if (first && onFileSelected) {
						onFileSelected(first);
					}
				}}
			/>
		</div>
	);
};
