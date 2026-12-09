import React from "react";
import { DenteFileDropzone } from "../../ui/index.js";

export interface GuestLabPortalPhotoUploadProps {
	readonly isUploading: boolean;
	readonly onFileSelected: (file: File) => void;
}

export function GuestLabPortalPhotoUpload({
	isUploading,
	onFileSelected,
}: GuestLabPortalPhotoUploadProps): React.JSX.Element {
	return (
		<div
			className="mt-3 mb-4"
			data-testid="guest-portal-photo-upload-panel"
		>
			<DenteFileDropzone
				accept="image/*"
				disabled={isUploading}
				label="Фотография готового изделия"
				hint="Прикрепите фото коронки/протеза для врача перед отправкой курьером"
				selectLabel={isUploading ? "Отправка фото..." : "Загрузить фото работы"}
				testId="guest-portal-photo-input"
				onFilesSelected={(files) => {
					const file = files[0];
					if (file) {
						onFileSelected(file);
					}
				}}
			/>
		</div>
	);
}
