import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { FileText, Trash2, UploadCloud } from "lucide-react";
import { DenteButton, type DenteButtonVariant } from "./DenteButton";
import "./uiPrimitives.css";

export interface DenteFileDropzoneProps {
	readonly accept?: string | undefined;
	readonly maxBytes?: number | undefined;
	readonly multiple?: boolean | undefined;
	readonly files?: readonly File[] | undefined;
	readonly onFilesSelected: (files: File[]) => void;
	readonly onRemoveFile?: ((index: number) => void) | undefined;
	readonly onReject?: ((reason: string) => void) | undefined;
	readonly label?: string | undefined;
	readonly title?: string | undefined;
	readonly description?: string | undefined;
	readonly selectLabel?: string | undefined;
	readonly selectVariant?: DenteButtonVariant | undefined;
	readonly hint?: string | undefined;
	readonly error?: string | undefined;
	readonly showImagePreviews?: boolean | undefined;
	readonly disabled?: boolean | undefined;
	readonly compact?: boolean | undefined;
	readonly headless?: boolean | undefined;
	readonly testId?: string | undefined;
	readonly className?: string | undefined;
	readonly inputRef?: React.RefObject<HTMLInputElement | null> | undefined;
}

export function formatBytesReadable(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) return "0 Б";
	if (bytes < 1024) return `${Math.round(bytes)} Б`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1).replace(".", ",")} КБ`;
	return `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} МБ`;
}

export function matchesAcceptFilter(file: File, accept: string | undefined): boolean {
	if (!accept || !accept.trim()) return true;
	const tokens = accept
		.split(",")
		.map((t) => t.trim().toLowerCase())
		.filter(Boolean);
	if (tokens.length === 0) return true;

	const fileName = file.name.toLowerCase();
	const mime = file.type.toLowerCase();

	return tokens.some((token) => {
		if (token === "*/*") return true;
		if (token.startsWith(".")) return fileName.endsWith(token);
		if (token.endsWith("/*")) {
			const prefix = token.slice(0, -1);
			return mime.startsWith(prefix);
		}
		return mime === token;
	});
}

/**
 * Accessible file dropzone for DICOM, photos, PDF, and audio packs.
 * Enforces accept/maxBytes validation, revokes ObjectURLs automatically on cleanup,
 * and uses a >=44px mobile CTA without raw file input sprawl.
 */
export const DenteFileDropzone: React.FC<DenteFileDropzoneProps> = ({
	accept,
	maxBytes,
	multiple = false,
	files = [],
	onFilesSelected,
	onRemoveFile,
	onReject,
	label,
	title = "Перетащите файлы сюда или выберите на устройстве",
	description,
	selectLabel = "Выбрать файл",
	selectVariant = "secondary",
	hint,
	error,
	showImagePreviews = true,
	disabled = false,
	compact = false,
	headless = false,
	testId,
	className = "",
	inputRef: externalInputRef,
}) => {
	const inputId = useId();
	const metaId = useId();
	const inputRef = useRef<HTMLInputElement | null>(null);
	const setMergedInputRef = (node: HTMLInputElement | null) => {
		inputRef.current = node;
		if (externalInputRef) {
			externalInputRef.current = node;
		}
	};
	const [isDragging, setIsDragging] = useState(false);
	const [localError, setLocalError] = useState<string | null>(null);

	const previewUrls = useMemo(() => {
		if (!showImagePreviews || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
			return [] as Array<string | null>;
		}
		return files.map((file) =>
			file.type.startsWith("image/") ? URL.createObjectURL(file) : null,
		);
	}, [files, showImagePreviews]);

	useEffect(() => {
		return () => {
			if (typeof URL === "undefined" || typeof URL.revokeObjectURL !== "function") return;
			for (const url of previewUrls) {
				if (url) {
					URL.revokeObjectURL(url);
				}
			}
		};
	}, [previewUrls]);

	const processIncomingFiles = (incomingList: FileList | null) => {
		if (!incomingList || incomingList.length === 0 || disabled) return;
		const incoming = Array.from(incomingList);
		const valid: File[] = [];
		const errors: string[] = [];

		for (const file of incoming) {
			if (!matchesAcceptFilter(file, accept)) {
				errors.push(`Формат файла «${file.name}» не поддерживается.`);
				continue;
			}
			if (maxBytes !== undefined && maxBytes > 0 && file.size > maxBytes) {
				errors.push(
					`Файл «${file.name}» превышает лимит ${formatBytesReadable(maxBytes)}.`,
				);
				continue;
			}
			valid.push(file);
		}

		if (errors.length > 0) {
			const joined = errors[0] ?? "Некорректный файл";
			setLocalError(joined);
			onReject?.(joined);
		} else {
			setLocalError(null);
		}

		if (valid.length > 0) {
			onFilesSelected(multiple ? valid : [valid[0] as File]);
		}
	};

	const effectiveError = error ?? localError ?? undefined;

	if (headless) {
		return (
			<div data-testid={testId} className="hidden">
				<input
					ref={setMergedInputRef}
					id={inputId}
					type="file"
					accept={accept}
					multiple={multiple}
					disabled={disabled}
					onChange={(e) => {
						processIncomingFiles(e.target.files);
						e.target.value = "";
					}}
					className="sr-only"
				/>
			</div>
		);
	}

	return (
		<div className={`flex flex-col gap-1.5 min-w-0 w-full ${className}`}>
			{label ? (
				<label
					htmlFor={inputId}
					className="text-xs font-medium leading-4 text-[var(--ink-2)]"
				>
					{label}
				</label>
			) : null}

			<div
				data-testid={testId}
				onDragOver={(e) => {
					if (disabled) return;
					e.preventDefault();
					setIsDragging(true);
				}}
				onDragLeave={() => setIsDragging(false)}
				onDrop={(e) => {
					e.preventDefault();
					setIsDragging(false);
					processIncomingFiles(e.dataTransfer?.files ?? null);
				}}
				className={[
					"box-border rounded-xl border border-dashed transition-colors min-w-0",
					compact
						? "px-3 py-2.5 flex items-center justify-between gap-2.5 text-left"
						: "p-4 max-md:p-3 flex flex-col items-center justify-center text-center gap-2",
					disabled ? "opacity-50 cursor-not-allowed" : "",
					effectiveError
						? "border-[var(--bad-fg)] bg-[var(--bad-bg)]/20"
						: isDragging
							? "border-[var(--primary)] bg-[var(--teal-surface)]"
							: "border-[var(--line-strong)] bg-[var(--paper-soft)]/70",
				]
					.filter(Boolean)
					.join(" ")}
			>
				<input
					ref={setMergedInputRef}
					id={inputId}
					type="file"
					accept={accept}
					multiple={multiple}
					disabled={disabled}
					aria-describedby={effectiveError || hint ? metaId : undefined}
					onChange={(e) => {
						processIncomingFiles(e.target.files);
						e.target.value = "";
					}}
					className="sr-only"
				/>

				{compact ? (
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						fullWidth
						multiline
						disabled={disabled}
						onClick={() => inputRef.current?.click()}
						leftIcon={<UploadCloud className="w-4 h-4 shrink-0 text-[var(--primary-text)]" strokeWidth={1.75} />}
						className="justify-start px-1 font-medium text-left text-[var(--ink)]"
					>
						{selectLabel}
					</DenteButton>
				) : (
					<>
						<UploadCloud
							className="w-6 h-6 shrink-0 text-[var(--ink-muted)]"
							strokeWidth={1.75}
							aria-hidden="true"
						/>
						<div className="space-y-0.5 min-w-0 max-w-sm">
							<p className="m-0 text-sm font-medium text-[var(--ink)] break-words">
								{title}
							</p>
							{description || maxBytes ? (
								<p className="m-0 text-xs text-[var(--ink-muted)] break-words">
									{description ??
										(maxBytes ? `Максимальный размер: ${formatBytesReadable(maxBytes)}` : "")}
								</p>
							) : null}
						</div>

						<DenteButton
							variant={selectVariant}
							size="sm"
							disabled={disabled}
							onClick={() => inputRef.current?.click()}
						>
							{selectLabel}
						</DenteButton>
					</>
				)}
			</div>

			{files.length > 0 ? (
				<ul className="m-0 p-0 list-none space-y-1.5">
					{files.map((file, idx) => {
						const previewUrl = previewUrls[idx];
						return (
							<li
								key={`${file.name}-${file.size}-${idx}`}
								className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--paper)] min-w-0"
							>
								<div className="flex items-center gap-2.5 min-w-0 flex-1">
									{previewUrl ? (
										<img
											src={previewUrl}
											alt={file.name}
											className="w-8 h-8 rounded object-cover shrink-0 border border-[var(--line)]"
										/>
									) : (
										<FileText
											className="w-4 h-4 shrink-0 text-[var(--ink-muted)]"
											strokeWidth={1.75}
											aria-hidden="true"
										/>
									)}
									<div className="min-w-0 flex-1">
										<p className="m-0 text-xs font-medium text-[var(--ink)] truncate">
											{file.name}
										</p>
										<p className="m-0 text-[11px] font-mono tabular-nums text-[var(--ink-muted)]">
											{formatBytesReadable(file.size)}
										</p>
									</div>
								</div>
								{onRemoveFile ? (
									<DenteButton
										variant="ghost"
										size="sm"
										aria-label={`Удалить файл ${file.name}`}
										leftIcon={<Trash2 />}
										onClick={() => onRemoveFile(idx)}
									/>
								) : null}
							</li>
						);
					})}
				</ul>
			) : null}

			{effectiveError ? (
				<p id={metaId} className="m-0 text-xs leading-4 text-[var(--bad-fg)]">
					{effectiveError}
				</p>
			) : hint ? (
				<p id={metaId} className="m-0 text-xs leading-4 text-[var(--ink-muted)]">
					{hint}
				</p>
			) : null}
		</div>
	);
};
