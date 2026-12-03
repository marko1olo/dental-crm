/**
 * DENTE CRM — Empty CBCT Volume Dropzone Component
 * Decomposed from CbctMprViewportsGrid.tsx per Mandate 8b.
 * Standards: DICOM Part 3, Mandate 8k (Clinical Density 28–36px)
 */

import React from "react";
import { Box, FolderOpen, RotateCcw, Sparkles, UploadCloud } from "lucide-react";
import { DenteButton } from "../../ui";

export interface CbctEmptyVolumeDropzoneProps {
	readonly dicomLoadingStatus?: string | null | undefined;
	readonly loadingStatus?: string | null | undefined;
	readonly dicomProgress?: number | undefined;
	readonly progress?: number | undefined;
	readonly folderInputRef: React.RefObject<HTMLInputElement | null>;
	readonly zipInputRef: React.RefObject<HTMLInputElement | null>;
	readonly handleDicomFilesChange?: ((files: FileList | File[]) => void) | undefined;
	readonly onFilesChange?: ((files: FileList | File[]) => void) | undefined;
	readonly onLoadDemoVolume?: (() => void) | undefined;
}

export const CbctEmptyVolumeDropzone: React.FC<CbctEmptyVolumeDropzoneProps> = ({
	dicomLoadingStatus,
	loadingStatus,
	dicomProgress,
	progress,
	folderInputRef,
	zipInputRef,
	handleDicomFilesChange,
	onFilesChange,
	onLoadDemoVolume,
}) => {
	const effectiveStatus = loadingStatus !== undefined ? loadingStatus : (dicomLoadingStatus ?? null);
	const effectiveProgress = progress !== undefined ? progress : (dicomProgress ?? 0);
	const onFiles = onFilesChange ?? handleDicomFilesChange ?? (() => {});
	return (
		<div
			className="flex-1 flex flex-col items-center justify-center p-6 text-center bg-zinc-950 border border-dashed border-zinc-800 rounded-lg m-1 select-none"
			data-testid="cbct-empty-volume-dropzone"
			onDragOver={(e) => e.preventDefault()}
			onDrop={(e) => {
				e.preventDefault();
				if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
					onFiles(e.dataTransfer.files);
				}
			}}
		>
			{effectiveStatus ? (
				<div className="flex flex-col items-center justify-center gap-3">
					<div className="w-12 h-12 rounded-xl bg-zinc-900 border border-zinc-800 flex items-center justify-center text-cyan-400 shadow-inner">
						<RotateCcw className="w-6 h-6 animate-spin text-cyan-400" />
					</div>
					<h3 className="text-sm font-bold text-zinc-200 mb-1">
						{effectiveStatus}
					</h3>
					<div className="w-64 h-2 bg-zinc-900 rounded-full overflow-hidden border border-zinc-800">
						<div
							className="h-full bg-cyan-500 transition-all duration-200"
							style={{ width: `${Math.max(5, Math.min(100, effectiveProgress))}%` }}
						/>
					</div>
					<span className="text-xs font-mono text-zinc-400">{effectiveProgress}%</span>
				</div>
			) : (
				<>
					<div className="w-12 h-12 rounded-xl bg-zinc-900 border border-zinc-800 flex items-center justify-center text-cyan-400 mb-3 shadow-inner">
						<Box className="w-6 h-6" />
					</div>
					<h3 className="text-sm font-bold text-[var(--ink,#f4f4f5)] mb-1">
						Исследование КЛКТ не загружено
					</h3>
					<p className="text-xs text-[var(--muted,#a1a1aa)] max-w-md mb-4">
						Перетащите папку со срезами DICOM (.dcm) или архив .zip сюда, либо выберите файлы для построения мультипланарной реконструкции (MPR) и имплантологического планирования.
					</p>
					<div className="flex items-center gap-2">
						<DenteButton
							type="button"
							variant="secondary"
							onClick={() => folderInputRef.current?.click()}
							className="px-3 bg-cyan-950/70 hover:bg-cyan-900/80 text-cyan-200 hover:text-cyan-100 border-cyan-500/50 font-semibold text-xs gap-1.5"
							data-testid="cbct-btn-select-folder-empty"
							leftIcon={<FolderOpen className="w-4 h-4" />}
						>
							<span>Выбрать папку DICOM</span>
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							onClick={() => zipInputRef.current?.click()}
							className="px-3 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-bold text-xs border-zinc-700 gap-1.5"
							data-testid="cbct-btn-select-zip-empty"
							leftIcon={<UploadCloud className="w-4 h-4" />}
						>
							<span>Архив .ZIP</span>
						</DenteButton>
						{onLoadDemoVolume && (
							<DenteButton
								type="button"
								variant="secondary"
								onClick={onLoadDemoVolume}
								className="px-3 bg-amber-600/30 hover:bg-amber-600/40 text-amber-200 font-bold text-xs border-amber-500/40 gap-1.5"
								data-testid="cbct-btn-load-demo-empty"
								title="Загрузить синтетический демо-фантом КЛКТ челюсти"
								leftIcon={<Sparkles className="w-4 h-4 text-amber-300" />}
							>
								<span>Демо-исследование</span>
							</DenteButton>
						)}
					</div>
				</>
			)}
		</div>
	);
};
