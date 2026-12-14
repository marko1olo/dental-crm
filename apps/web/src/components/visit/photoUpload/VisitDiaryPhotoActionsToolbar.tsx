import { Camera, MoveHorizontal, Paperclip, QrCode, Sparkles } from "lucide-react";
import type React from "react";
import { useState } from "react";
import { navigateToStudio } from "../../../lib/clinicEventBus";
import { DenteButton, DenteFileDropzone } from "../../ui";

export interface VisitDiaryPhotoActionsToolbarProps {
	isLocked: boolean;
	diaryId: string | null;
	attachmentsCount: number;
	isUploading: boolean;
	onCameraOpen: () => void;
	onBeforeAfterOpen: () => void;
	onFileInputChange?: (e: React.ChangeEvent<HTMLInputElement>) => void;
	onFileSelected?: ((file: File) => void) | undefined;
	onQrBridgeOpen?: () => void;
	onDsdOpen?: () => void;
}

export function VisitDiaryPhotoActionsToolbar({
	isLocked,
	diaryId,
	attachmentsCount,
	isUploading,
	onCameraOpen,
	onBeforeAfterOpen,
	onFileInputChange,
	onFileSelected,
	onQrBridgeOpen,
	onDsdOpen,
}: VisitDiaryPhotoActionsToolbarProps) {
	const [showDropzone, setShowDropzone] = useState(false);

	const handleAttachClick = () => {
		if (isUploading) return;
		setShowDropzone((prev) => !prev);
	};

	const handleCameraClick = () => {
		if (isUploading) return;
		onCameraOpen();
	};

	return (
		<div className="flex flex-wrap items-center justify-between gap-2">
			<div className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-[var(--muted)]">
				<Camera className="w-4 h-4 text-[var(--ink-muted)]" />
				<span>Вложения (Фотографии)</span>
			</div>

			{!isLocked && diaryId && (
				<div className="flex flex-wrap items-center gap-2">
					<span
						className="hidden sm:inline-flex items-center text-[10px] text-[var(--muted)] font-mono border border-[var(--line)] px-2 py-1 rounded bg-[var(--paper)] select-none"
						title="Вставка снимка или скриншота прямо клавишами Ctrl+V"
					>
						Ctrl+V: вставить
					</span>

					{attachmentsCount >= 2 && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={onBeforeAfterOpen}
							className="max-md:min-h-[44px]"
							title="Сравнить снимки До/После (интерактивная шторка для экрана пациента)"
							leftIcon={<MoveHorizontal className="w-4 h-4 shrink-0" />}
						>
							<span>До / После</span>
						</DenteButton>
					)}

					{onQrBridgeOpen && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={onQrBridgeOpen}
							className="max-md:min-h-[44px]"
							title="Загрузка фото со смартфона врача через динамический QR-код (Chairside QR Bridge)"
							data-testid="btn-visit-diary-qr-bridge"
							leftIcon={<QrCode className="w-4 h-4 shrink-0" />}
						>
							<span>Телефон (QR)</span>
						</DenteButton>
					)}

					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => {
							if (onDsdOpen) {
								onDsdOpen();
							} else {
								navigateToStudio({ kind: "photo_protocol", mode: "dsd" });
							}
						}}
						className="max-md:min-h-[44px]"
						title="Digital Smile Design (DSD): эстетический дизайн улыбки и золотое сечение"
						data-testid="btn-visit-diary-open-dsd"
						leftIcon={<Sparkles className="w-4 h-4 shrink-0" />}
					>
						<span>DSD Эстетика</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={isUploading}
						onClick={handleCameraClick}
						className="max-md:min-h-[44px]"
						title="Сделать снимок с интраоральной USB/UVC камеры или веб-камеры (WebRTC захват, на мобильном — камера планшета)"
						leftIcon={!isUploading ? <Camera className="w-4 h-4 shrink-0" /> : undefined}
					>
						<span>{isUploading ? "Сжатие..." : "Снимок с камеры"}</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={isUploading}
						onClick={handleAttachClick}
						className="max-md:min-h-[44px]"
						title="Выбрать готовое фото из галереи или файлов"
						leftIcon={!isUploading ? <Paperclip className="w-4 h-4 shrink-0" /> : undefined}
					>
						<span>{isUploading ? "Сжатие..." : "Прикрепить фото"}</span>
					</DenteButton>
				</div>
			)}
			{showDropzone && !isLocked && diaryId ? (
				<div className="w-full pt-1">
					<DenteFileDropzone
						accept="image/*,.heic,.heif,image/heic,image/heif"
						showImagePreviews={false}
						disabled={isUploading}
						title="Перетащите фото или выберите на устройстве"
						selectLabel={isUploading ? "Сжатие..." : "Выбрать фото"}
						testId="visit-diary-photo-dropzone"
						onFilesSelected={(files) => {
							const file = files[0];
							if (!file) return;
							if (onFileSelected) {
								onFileSelected(file);
							} else if (onFileInputChange && typeof DataTransfer !== "undefined") {
								const dt = new DataTransfer();
								dt.items.add(file);
								const input = document.createElement("input");
								input.type = "file";
								input.files = dt.files;
								onFileInputChange({ target: input, currentTarget: input } as React.ChangeEvent<HTMLInputElement>);
							}
							setShowDropzone(false);
						}}
					/>
				</div>
			) : null}
		</div>
	);
}
