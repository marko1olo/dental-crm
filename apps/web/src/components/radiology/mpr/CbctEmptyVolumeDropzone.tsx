/**
 * DENTE CRM — Empty CBCT Volume Dropzone Component
 * Decomposed from CbctMprViewportsGrid.tsx per Mandate 8b.
 * Standards: DICOM Part 3, Mandate 8k (Clinical Density 28–36px)
 */

import React, { useCallback } from "react";
import { Box, FolderOpen, RotateCcw, Sparkles } from "lucide-react";
import { DenteButton, DenteFileDropzone } from "../../ui";
import { showToast } from "../../GlobalToast";
import { clientLogger } from "../../../services/logging/clientLogger";

interface DirectoryEntryHandle {
	readonly kind: "file" | "directory";
	readonly getFile?: () => Promise<File>;
	readonly values?: () => AsyncIterable<DirectoryEntryHandle>;
}

function isDirectoryEntryHandle(candidate: unknown): candidate is DirectoryEntryHandle {
	return (
		candidate !== null &&
		typeof candidate === "object" &&
		"values" in candidate &&
		typeof candidate.values === "function"
	);
}

async function collectFilesFromDirHandle(
	dirHandle: DirectoryEntryHandle,
	out: File[],
	depth = 0,
): Promise<void> {
	if (depth > 8 || !dirHandle.values) return;
	for await (const entry of dirHandle.values()) {
		if (entry.kind === "file" && entry.getFile) {
			out.push(await entry.getFile());
		} else if (entry.kind === "directory") {
			await collectFilesFromDirHandle(entry, out, depth + 1);
		}
	}
}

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
	handleDicomFilesChange,
	onFilesChange,
	onLoadDemoVolume,
}) => {
	const effectiveStatus = loadingStatus !== undefined ? loadingStatus : (dicomLoadingStatus ?? null);
	const effectiveProgress = progress !== undefined ? progress : (dicomProgress ?? 0);
	const onFiles = onFilesChange ?? handleDicomFilesChange ?? (() => {});

	const handlePickDicomDirectory = useCallback(async () => {
		const win: unknown = typeof window !== "undefined" ? window : null;
		if (
			win &&
			typeof win === "object" &&
			"showDirectoryPicker" in win &&
			typeof win.showDirectoryPicker === "function"
		) {
			try {
				const handle: unknown = await win.showDirectoryPicker();
				if (isDirectoryEntryHandle(handle)) {
					const collected: File[] = [];
					await collectFilesFromDirHandle(handle, collected);
					if (collected.length > 0) {
						onFiles(collected);
					} else {
						showToast("В выбранной папке не найдены файлы КТ", "info");
					}
					return;
				}
			} catch (err: unknown) {
				if (err instanceof Error && err.name === "AbortError") {
					clientLogger.debug("[CbctEmptyVolumeDropzone] Directory picker aborted", undefined, {
						module: "CbctEmptyVolumeDropzone",
					});
					return;
				}
				clientLogger.warn("[CbctEmptyVolumeDropzone] Directory picker failed", err, {
					module: "CbctEmptyVolumeDropzone",
				});
			}
		}
		showToast("Перетащите папку DICOM прямо в область загрузки или выберите архив .ZIP / файлы .dcm", "info");
	}, [onFiles]);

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
					<div className="w-full max-w-md mb-3">
						<DenteFileDropzone
							accept=".zip,.rar,.7z,.dcm,.dicom,application/zip,application/x-zip-compressed,application/dicom"
							multiple
							onFilesSelected={onFiles}
							title="Файлы .dcm или архив .zip"
							selectLabel="Архив .ZIP / файлы .DCM"
							testId="cbct-btn-select-zip-empty"
						/>
					</div>
					<div className="flex flex-wrap items-center justify-center gap-2">
						<DenteButton
							type="button"
							variant="primary"
							onClick={() => void handlePickDicomDirectory()}
							className="h-9 max-md:h-11 px-4 rounded-lg max-md:rounded-xl font-medium text-sm gap-2 shadow-xs"
							data-testid="cbct-btn-select-folder-empty"
							leftIcon={<FolderOpen className="w-4 h-4 shrink-0" />}
						>
							<span>Выбрать папку DICOM</span>
						</DenteButton>
						{onLoadDemoVolume && (
							<DenteButton
								type="button"
								variant="secondary"
								onClick={onLoadDemoVolume}
								className="h-9 max-md:h-11 px-3.5 rounded-lg max-md:rounded-xl font-medium text-sm gap-2"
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
