import React, { useCallback } from "react";
import { Folder } from "lucide-react";
import { DenteButton, DenteFileDropzone } from "../../../ui";
import { showToast } from "../../../GlobalToast";
import { clientLogger } from "../../../../services/logging/clientLogger";

interface DirectoryEntryLike {
	readonly kind: "file" | "directory";
	readonly getFile?: () => Promise<File>;
	readonly values?: () => AsyncIterable<DirectoryEntryLike>;
}

function isDirectoryEntryLike(candidate: unknown): candidate is DirectoryEntryLike {
	return (
		candidate !== null &&
		typeof candidate === "object" &&
		"values" in candidate &&
		typeof candidate.values === "function"
	);
}

async function collectFilesFromDirectoryHandle(
	dirHandle: DirectoryEntryLike,
	out: File[],
	depth = 0,
): Promise<void> {
	if (depth > 8 || !dirHandle.values) return;
	for await (const entry of dirHandle.values()) {
		if (entry.kind === "file" && entry.getFile) {
			out.push(await entry.getFile());
		} else if (entry.kind === "directory") {
			await collectFilesFromDirectoryHandle(entry, out, depth + 1);
		}
	}
}

export interface CtSelectorDropzoneSectionProps {
	readonly zipInputRef: React.RefObject<HTMLInputElement | null>;
	readonly folderInputRef: React.RefObject<HTMLInputElement | null>;
	readonly filesInputRef: React.RefObject<HTMLInputElement | null>;
	readonly isDragOver: boolean;
	readonly isExtracting: boolean;
	readonly extractionStatus: string;
	readonly extractionPercent: number | null;
	readonly processFileList: (files: FileList | File[]) => Promise<void>;
	readonly processZipFile: (file: File) => Promise<void>;
	readonly handleDragOver: (e: React.DragEvent<HTMLDivElement>) => void;
	readonly handleDragLeave: (e: React.DragEvent<HTMLDivElement>) => void;
	readonly handleDrop: (e: React.DragEvent<HTMLDivElement>) => void;
}

export const CtSelectorDropzoneSection: React.FC<CtSelectorDropzoneSectionProps> = ({
	zipInputRef,
	folderInputRef,
	filesInputRef,
	isDragOver,
	isExtracting,
	extractionStatus,
	extractionPercent,
	processFileList,
	processZipFile,
	handleDragOver,
	handleDragLeave,
	handleDrop,
}) => {
	const handleSelectedFiles = useCallback(
		(selected: File[]) => {
			if (selected.length === 0) return;
			const first = selected[0];
			if (
				selected.length === 1 &&
				first &&
				/\.(zip|rar|7z)$/i.test(first.name)
			) {
				void processZipFile(first);
				return;
			}
			void processFileList(selected);
		},
		[processFileList, processZipFile],
	);

	const handlePickDirectory = useCallback(async () => {
		const win: unknown = typeof window !== "undefined" ? window : null;
		if (
			win &&
			typeof win === "object" &&
			"showDirectoryPicker" in win &&
			typeof win.showDirectoryPicker === "function"
		) {
			try {
				const handle: unknown = await win.showDirectoryPicker();
				if (isDirectoryEntryLike(handle)) {
					const collected: File[] = [];
					await collectFilesFromDirectoryHandle(handle, collected);
					if (collected.length > 0) {
						await processFileList(collected);
					} else {
						showToast("В выбранной папке не найдены файлы КТ", "info");
					}
					return;
				}
			} catch (err: unknown) {
				if (err instanceof Error && err.name === "AbortError") {
					clientLogger.debug("[CtSelectorDropzoneSection] Directory picker aborted", undefined, {
						module: "CtSelectorDropzoneSection",
					});
					return;
				}
				clientLogger.warn("[CtSelectorDropzoneSection] Directory picker failed", err, {
					module: "CtSelectorDropzoneSection",
				});
			}
		}
		showToast("Перетащите папку DICOM прямо в область загрузки или выберите файлы .dcm", "info");
	}, [processFileList]);

	return (
		<section
			className="flex flex-col gap-2"
			onDragOver={handleDragOver}
			onDragLeave={handleDragLeave}
			onDrop={handleDrop}
		>
			<span className="text-xs font-bold text-[var(--ink)]">
				Добавление КТ вручную или перетаскиванием
			</span>

			<div
				data-testid="ct-selector-dropzone"
				className={`rounded-2xl transition-all ${
					isDragOver ? "ring-2 ring-[var(--teal-ring)] bg-[var(--teal-surface)]" : ""
				}`}
			>
				<DenteFileDropzone
					accept=".zip,.rar,.7z,.dcm,.dicom,application/zip,application/x-zip-compressed,application/dicom"
					multiple
					onFilesSelected={handleSelectedFiles}
					title="Перетащите сюда архив КТ, папку со срезами с CD/диска или файлы DICOM"
					description="Поддерживаются ZIP-архивы с диска/флешки, папки DICOM со срезами с CD/DVD-дисковода или отдельные файлы .dcm (Planmeca, Vatech, KaVo, Sirona)"
					selectLabel="Выбрать ZIP или .dcm файлы"
					testId="input-pick-dcm-files"
				/>
			</div>

			{isExtracting && (
				<div className="w-full flex flex-col gap-1.5 my-1">
					<div className="flex items-center justify-between text-xs font-semibold text-[var(--ink)]">
						<span>{extractionStatus || "Обработка архива..."}</span>
						<span>{extractionPercent !== null ? `${extractionPercent}%` : ""}</span>
					</div>
					<div className="w-full h-2 rounded-full bg-[var(--line)] overflow-hidden">
						<div
							className="h-full bg-[var(--primary)] transition-all duration-150"
							style={{
								width: `${extractionPercent !== null ? extractionPercent : 100}%`,
							}}
						/>
					</div>
				</div>
			)}

			<div className="flex flex-wrap items-center gap-2">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => void handlePickDirectory()}
					className="px-3 font-semibold"
					data-testid="btn-pick-dicom-folder"
					leftIcon={<Folder size={14} />}
				>
					<span>Выбрать папку DICOM</span>
				</DenteButton>
			</div>
		</section>
	);
};
