import React from "react";
import { FileArchive, FolderOpen, X } from "lucide-react";
import { DenteButton } from "../ui";

export interface CbctDicomFlyoutProps {
	readonly onFolderUploadClick: () => void;
	readonly onZipUploadClick: () => void;
	readonly onClose: () => void;
}

export const CbctDicomFlyout: React.FC<CbctDicomFlyoutProps> = ({
	onFolderUploadClick,
	onZipUploadClick,
	onClose,
}) => {
	return (
		<div
			role="dialog"
			aria-label="Загрузка файлов DICOM"
			data-testid="cbct-dicom-flyout"
			className="absolute left-full ml-2 bottom-0 z-50 w-60 bg-[var(--palette-graphite-950)] border border-[var(--line)] shadow-2xl rounded-xl p-3 text-[var(--palette-graphite-100)] max-sm:max-h-[calc(100vh-120px)] max-sm:overflow-y-auto"
		>
			<div className="flex items-center justify-between pb-2 border-b border-zinc-800 mb-2">
				<span className="text-xs font-bold text-zinc-100 flex items-center gap-1.5">
					<FolderOpen className="w-4 h-4 text-cyan-400" />
					Загрузить КТ / DICOM
				</span>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onClose}
					className="w-7 h-7 min-h-0 max-md:w-11 max-md:h-11 max-md:min-w-[44px] max-md:min-h-[44px] px-0 text-[var(--palette-graphite-300)] hover:text-[var(--palette-graphite-100)] hover:bg-[var(--palette-graphite-800)]"
					aria-label="Закрыть меню"
				>
					<X className="w-4 h-4 shrink-0" />
				</DenteButton>
			</div>

			<div className="space-y-1.5">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onFolderUploadClick}
					className="w-full h-auto px-3 py-2 max-md:py-2.5 justify-start bg-[var(--palette-graphite-900)] hover:bg-[var(--palette-graphite-800)] text-[var(--palette-graphite-100)] border-[var(--line)] gap-2.5"
					data-testid="cbct-dicom-folder-opt"
					leftIcon={<FolderOpen className="w-4 h-4 text-cyan-400 shrink-0" />}
				>
					<span className="flex flex-col text-left min-w-0">
						<span className="font-bold truncate text-zinc-100">Папка DICOM</span>
						<span className="text-[10px] font-normal text-zinc-400 truncate">
							Серия срезов .dcm
						</span>
					</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onZipUploadClick}
					className="w-full h-auto px-3 py-2 max-md:py-2.5 justify-start bg-[var(--palette-graphite-900)] hover:bg-[var(--palette-graphite-800)] text-[var(--palette-graphite-100)] border-[var(--line)] gap-2.5"
					data-testid="cbct-dicom-zip-opt"
					leftIcon={<FileArchive className="w-4 h-4 text-amber-400 shrink-0" />}
				>
					<span className="flex flex-col text-left min-w-0">
						<span className="font-bold truncate text-zinc-100">ZIP-архив КТ</span>
						<span className="text-[10px] font-normal text-zinc-400 truncate">
							Архив исследования .zip
						</span>
					</span>
				</DenteButton>
			</div>
		</div>
	);
};
