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
			className="flex-1 flex flex-col items-center justify-center p-6 text-center bg-[var(--paper-soft)] border border-dashed border-[var(--line)] rounded-xl m-2 select-none"
			data-testid="cbct-empty-volume-dropzone"
			onDragOver={(e) => e.preventDefault()}
			onDrop={(e) => {
				e.preventDefault();
				if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
					onFiles(e.dataTransfer.files);
				}
			}}
		>
			<input
				ref={folderInputRef}
				type="file"
				multiple
				webkitdirectory=""
				className="hidden"
				data-testid="cbct-input-folder-empty"
				onChange={(e) => {
					if (e.target.files && e.target.files.length > 0) {
						onFiles(e.target.files);
					}
					e.target.value = "";
				}}
			/>
			<input
				ref={zipInputRef}
				type="file"
				accept=".zip,.rar,.7z,application/zip,application/x-zip-compressed"
				className="hidden"
				data-testid="cbct-input-zip-empty"
				onChange={(e) => {
					if (e.target.files && e.target.files.length > 0) {
						onFiles(e.target.files);
					}
					e.target.value = "";
				}}
			/>
			{effectiveStatus ? (
				<div className="flex flex-col items-center justify-center gap-3">
					<div className="w-12 h-12 rounded-xl bg-[var(--paper)] border border-[var(--line)] flex items-center justify-center text-[var(--primary)] shadow-xs">
						<RotateCcw className="w-6 h-6 animate-spin text-[var(--primary)]" />
					</div>
					<h3 className="text-sm font-semibold text-[var(--ink)] mb-1">
						{effectiveStatus}
					</h3>
					<div className="w-64 h-2 bg-[var(--paper)] rounded-full overflow-hidden border border-[var(--line)]">
						<div
							className="h-full bg-[var(--primary)] transition-all duration-200"
							style={{ width: `${Math.max(5, Math.min(100, effectiveProgress))}%` }}
						/>
					</div>
					<span className="text-xs font-mono text-[var(--ink-muted)]">{effectiveProgress}%</span>
				</div>
			) : (
				<>
					<div className="w-12 h-12 rounded-xl bg-[var(--paper)] border border-[var(--line)] flex items-center justify-center text-[var(--primary)] mb-3 shadow-xs">
						<Box className="w-6 h-6" />
					</div>
					<h3 className="text-base font-semibold text-[var(--ink)] mb-1">
						Исследование КЛКТ не загружено
					</h3>
					<p className="text-sm text-[var(--ink-muted)] max-w-md mb-4">
						Перетащите папку со срезами DICOM (.dcm) или архив .zip сюда, чтобы построить мультипланарную реконструкцию и план лечения.
					</p>
					<div className="flex flex-wrap items-center justify-center gap-2">
						<DenteButton
							type="button"
							variant="primary"
							onClick={() => folderInputRef.current?.click()}
							className="h-9 max-md:h-11 px-4 rounded-lg max-md:rounded-xl bg-[var(--primary)] hover:opacity-95 text-white font-medium text-sm gap-2 shadow-xs"
							data-testid="cbct-btn-select-folder-empty"
							leftIcon={<FolderOpen className="w-4 h-4 shrink-0" />}
						>
							<span>Выбрать папку DICOM</span>
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							onClick={() => zipInputRef.current?.click()}
							className="h-9 max-md:h-11 px-3.5 rounded-lg max-md:rounded-xl bg-[var(--paper)] hover:bg-[var(--paper-strong)] text-[var(--ink)] font-medium text-sm border border-[var(--line)] gap-2"
							data-testid="cbct-btn-select-zip-empty"
							leftIcon={<UploadCloud className="w-4 h-4 shrink-0" />}
						>
							<span>Архив .ZIP</span>
						</DenteButton>
						{onLoadDemoVolume && (
							<DenteButton
								type="button"
								variant="secondary"
								onClick={onLoadDemoVolume}
								className="h-9 max-md:h-11 px-3.5 rounded-lg max-md:rounded-xl bg-[var(--paper)] hover:bg-[var(--paper-strong)] text-[var(--ink)] font-medium text-sm border border-[var(--line)] gap-2"
								data-testid="cbct-btn-load-demo-empty"
								title="Загрузить демонстрационное исследование КЛКТ челюсти"
								leftIcon={<Sparkles className="w-4 h-4 shrink-0 text-[var(--primary)]" />}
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
