/**
 * DENTE CRM — Empty CBCT Volume Dropzone Component
 * Decomposed from CbctMprViewportsGrid.tsx per Mandate 8b.
 * Standards: DICOM Part 3, Mandate 8k (Clinical Density 28–36px)
 */

import React, { useCallback } from "react";
import { AlertCircle, Box, FolderOpen, RotateCcw, Sparkles, X } from "lucide-react";
import { DenteButton, DenteFileDropzone } from "../../ui";
import { showToast } from "../../GlobalToast";
import { clientLogger } from "../../../services/logging/clientLogger";
import { describeImagingIoErrorRu } from "./cbctHumanErrorMessages";

const NOOP_FILES_HANDLER = (_files: FileList | File[]): void => {};

const RAW_TECHNICAL_ERROR_RE =
	/\bHTTP\s+\d{3}\b|Internal Server Error|Failed to fetch|NetworkError|\bstack\b|\berrno\b|\bE[A-Z]{4,}\b|TypeError|DOMException|AbortError|[\r\n]\s*at\s+\S+/i;

const SIZE_LIMIT_DISPLAY_RE =
	/^(?:Превышен\s+допустимый\s+размер|Файл\s+исследования\s+превышает\s+допустимый\s+размер|(?:Файл|Снимок|Срез|Объём|Архив|Распакованный(?:\s+размер)?\s+(?:архива|архив|объём)|Размер\s+(?:среза|16-битного\s+снимка))(?![\p{L}\p{N}_])[^\r\n]*превышает\s+(?:лимит|допустимый(?:\s+(?:размер|лимит|предел))?))[^\r\n]*$/iu;

/** Ensures raw technical errors (e.g. HTTP 500, stack traces) never leak into the Darkroom error card, while preserving Russian size-limit messages even if filenames contain technical words. */
export function sanitizeCbctLoadErrorDisplayRu(rawError: string): string {
	const trimmed = rawError.trim();
	if (!trimmed) {
		const fallback = describeImagingIoErrorRu(new Error("unknown"));
		return `${fallback.titleRu} ${fallback.hintRu}`.trim();
	}
	if (SIZE_LIMIT_DISPLAY_RE.test(trimmed)) {
		return trimmed;
	}
	if (RAW_TECHNICAL_ERROR_RE.test(trimmed)) {
		const desc = describeImagingIoErrorRu(new Error(trimmed));
		return `${desc.titleRu} ${desc.hintRu}`.trim();
	}
	return trimmed;
}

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
	readonly dicomLoadError?: string | null | undefined;
	readonly folderInputRef: React.RefObject<HTMLInputElement | null>;
	readonly zipInputRef: React.RefObject<HTMLInputElement | null>;
	readonly handleDicomFilesChange?: ((files: FileList | File[]) => void) | undefined;
	readonly onFilesChange?: ((files: FileList | File[]) => void) | undefined;
	readonly onLoadDemoVolume?: (() => void) | undefined;
	readonly onAbortDicomLoad?: (() => void) | undefined;
	readonly onRetryDicomLoad?: (() => void) | undefined;
}

export const CbctEmptyVolumeDropzone: React.FC<CbctEmptyVolumeDropzoneProps> = ({
	dicomLoadingStatus,
	loadingStatus,
	dicomProgress,
	progress,
	dicomLoadError,
	folderInputRef,
	handleDicomFilesChange,
	onFilesChange,
	onLoadDemoVolume,
	onAbortDicomLoad,
	onRetryDicomLoad,
}) => {
	const effectiveStatus = loadingStatus !== undefined ? loadingStatus : (dicomLoadingStatus ?? null);
	const effectiveProgress = progress !== undefined ? progress : (dicomProgress ?? 0);
	const onFiles = onFilesChange ?? handleDicomFilesChange ?? NOOP_FILES_HANDLER;
	const handleFilesDispatch = useCallback(
		(files: FileList | File[]) => {
			onFiles(files);
		},
		[onFiles],
	);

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
						handleFilesDispatch(collected);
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
		if (folderInputRef.current) {
			folderInputRef.current.click();
			return;
		}
		showToast("Перетащите папку со снимками в область загрузки или выберите файл исследования", "info");
	}, [folderInputRef, handleFilesDispatch]);

	return (
		<div
			className="flex-1 min-h-0 overflow-y-auto flex flex-col items-center justify-center max-md:justify-start p-6 max-md:p-3.5 max-md:pb-20 text-center bg-[var(--paper-soft)] border border-dashed border-[var(--line)] rounded-xl m-2 select-none"
			data-testid="cbct-empty-volume-dropzone"
			onDragOver={(e) => e.preventDefault()}
			onDrop={(e) => {
				e.preventDefault();
				if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
					handleFilesDispatch(e.dataTransfer.files);
				}
			}}
		>
			{effectiveStatus ? (
				<div className="flex flex-col items-center justify-center gap-3">
					<div className="w-12 h-12 rounded-xl bg-[var(--paper)] border border-[var(--line)] flex items-center justify-center text-[var(--palette-teal-200)] shadow-xs">
						<RotateCcw className="w-6 h-6 animate-spin text-[var(--palette-teal-200)]" />
					</div>
					<h3 className="text-sm font-semibold text-[var(--ink)] mb-1">
						{effectiveStatus}
					</h3>
					<div className="w-64 h-2 bg-[var(--paper)] rounded-full overflow-hidden border border-[var(--line)]">
						<div
							className={`h-full bg-[var(--primary)] transition-all duration-200 ${effectiveProgress > 0 ? "" : "opacity-65"}`}
							style={{
								width: effectiveProgress > 0
									? `${Math.max(5, Math.min(100, effectiveProgress))}%`
									: "100%",
							}}
						/>
					</div>
					{effectiveProgress > 0 && !/\d+\s*%/.test(effectiveStatus) && (
						<span className="text-xs font-sans tabular-nums text-[var(--ink-muted)]">{Math.round(effectiveProgress)}%</span>
					)}
					{onAbortDicomLoad && (
						<DenteButton
							type="button"
							variant="secondary"
							onClick={onAbortDicomLoad}
							className="h-9 max-md:h-11 px-3.5 rounded-lg max-md:rounded-xl text-sm gap-1.5"
							data-testid="cbct-empty-load-cancel-btn"
							leftIcon={<X className="w-4 h-4 shrink-0" />}
						>
							<span>Отмена</span>
						</DenteButton>
					)}
				</div>
			) : (
				<>
					{dicomLoadError && (
						<div
							role="alert"
							data-testid="cbct-empty-load-error-banner"
							className="mb-4 max-md:mb-2.5 w-full max-w-md rounded-xl border border-[var(--line)] border-l-2 border-l-[var(--bad-line)] bg-[var(--paper)] px-4 py-3 max-md:px-3 max-md:py-2.5 text-left flex items-start gap-3"
						>
							<AlertCircle className="w-4 h-4 text-[var(--bad-fg)] shrink-0 mt-0.5" />
							<div className="min-w-0 flex-1">
								<p className="text-sm font-semibold text-[var(--ink)]">Не удалось загрузить исследование</p>
								<p className="text-xs text-[var(--ink-2)] mt-0.5 break-words">{sanitizeCbctLoadErrorDisplayRu(dicomLoadError)}</p>
								{onRetryDicomLoad && (
									<div className="mt-2.5 flex flex-wrap items-center gap-2">
										<DenteButton
											type="button"
											variant="secondary"
											onClick={onRetryDicomLoad}
											className="h-9 max-md:min-h-[44px] max-md:h-11 px-3 rounded-lg max-md:rounded-xl text-xs font-medium gap-1.5"
											data-testid="cbct-empty-load-retry-btn"
											leftIcon={<RotateCcw className="w-3.5 h-3.5 shrink-0" />}
										>
											<span>Повторить</span>
										</DenteButton>
									</div>
								)}
							</div>
						</div>
					)}
					<div className="w-12 h-12 max-md:w-10 max-md:h-10 rounded-xl bg-[var(--paper)] border border-[var(--line)] flex items-center justify-center text-[var(--palette-teal-200)] mb-3 max-md:mb-2 shadow-xs shrink-0">
						<Box className="w-6 h-6 max-md:w-5 max-md:h-5" />
					</div>
					<h3 className="text-base font-semibold text-[var(--ink)] mb-1">
						Исследование КЛКТ не загружено
					</h3>
					<p className="text-sm max-md:text-xs text-[var(--ink-muted)] max-w-md mb-4 max-md:mb-3">
						Перетащите папку со срезами или архив сюда, чтобы открыть 3D-исследование и построить план лечения.
					</p>
					<div className="w-full max-w-md mb-3 max-md:mb-2.5">
						<DenteFileDropzone
							accept=".zip,.rar,.7z,.dcm,.dicom,.nii,.nrrd,.mhd,.mha,.raw,application/zip,application/x-zip-compressed,application/dicom"
							multiple
							onFilesSelected={handleFilesDispatch}
							title="Отдельные срезы, 3D-файл или архив"
							description="Архивы, срезы и 3D-файлы (.nii, .nrrd, .mhd, .mha)"
							selectLabel="Выбрать файлы"
							testId="cbct-btn-select-zip-empty"
						/>
					</div>
					<div className="flex flex-wrap items-center justify-center gap-2">
						<DenteButton
							type="button"
							variant="primary"
							onClick={() => void handlePickDicomDirectory()}
							className="h-9 max-md:h-11 px-4 rounded-lg max-md:rounded-xl font-medium text-sm gap-2 shadow-xs"
							title="Выбрать папку со снимками (.dcm)"
							data-testid="cbct-btn-select-folder-empty"
							leftIcon={<FolderOpen className="w-4 h-4 shrink-0" />}
						>
							<span>Выбрать папку снимков</span>
						</DenteButton>
						{onLoadDemoVolume && (
							<DenteButton
								type="button"
								variant="secondary"
								onClick={onLoadDemoVolume}
								className="h-9 max-md:h-11 px-3.5 rounded-lg max-md:rounded-xl font-medium text-sm gap-2"
								data-testid="cbct-btn-load-demo-empty"
								title="Загрузить демонстрационное исследование КЛКТ челюсти"
								leftIcon={<Sparkles className="w-4 h-4 shrink-0 text-[var(--palette-teal-200)]" />}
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
