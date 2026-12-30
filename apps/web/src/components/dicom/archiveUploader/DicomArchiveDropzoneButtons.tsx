/**
 * DicomArchiveDropzoneButtons.tsx — Кнопки выбора архива или папки КЛКТ
 * Mandate 8b: строго <= 120 строк.
 */

import React from "react";
import { Archive, Folder } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";

interface Props {
	loading: boolean;
	fileInputRef: React.RefObject<HTMLInputElement | null>;
	folderInputRef: React.RefObject<HTMLInputElement | null>;
}

export const DicomArchiveDropzoneButtons: React.FC<Props> = ({
	loading,
	fileInputRef,
	folderInputRef,
}) => {
	return (
		<div className="flex flex-wrap items-center justify-center gap-2.5 mt-2 sm:mt-3">
			<DenteButton
				variant="secondary"
				size="sm"
				loading={loading}
				onClick={() => { if (!loading) fileInputRef.current?.click(); }}
				leftIcon={<Archive size={14} className="text-[var(--primary-text)] shrink-0" />}
			>
				Выбрать ZIP-архив / .DCM
			</DenteButton>
			<DenteButton
				variant="secondary"
				size="sm"
				loading={loading}
				onClick={() => { if (!loading) folderInputRef.current?.click(); }}
				leftIcon={<Folder size={14} className="text-[var(--primary-text)] shrink-0" />}
			>
				Выбрать папку КЛКТ
			</DenteButton>
		</div>
	);
};
