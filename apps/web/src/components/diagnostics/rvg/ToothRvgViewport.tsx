import React from "react";
import { showToast } from "../../GlobalToast";
import { DenteFileDropzone } from "../../ui";
import { DARKROOM_TOKEN_SCOPE } from "../../imaging/darkroomTokens";

interface ToothRvgViewportProps {
	toothNumber: number;
	hasImage: boolean;
	imageSrc?: string | undefined;
	isInverted: boolean;
	contrast: number;
	brightness: number;
	isZoomedApex: boolean;
	pixelSpacingMm?: number | undefined;
	onAttachScan?: ((file: File) => void) | undefined;
}

export const ToothRvgViewport: React.FC<ToothRvgViewportProps> = ({
	toothNumber,
	hasImage,
	imageSrc,
	isInverted,
	contrast,
	brightness,
	isZoomedApex,
	pixelSpacingMm,
	onAttachScan,
}) => {
	const handleFilesSelected = (files: File[]) => {
		const file = files[0];
		if (file) {
			onAttachScan?.(file);
			showToast(`Снимок прикреплен к зубу #${toothNumber}`, "success");
		}
	};

	const handleDrop = (e: React.DragEvent) => {
		e.preventDefault();
		e.stopPropagation();
		const file = e.dataTransfer.files?.[0];
		if (file) {
			onAttachScan?.(file);
			showToast(`Снимок прикреплен к зубу #${toothNumber}`, "success");
		}
	};

	return (
		<div
			className="dente-rvg-viewport-frame bg-[var(--palette-graphite-950)] flex items-center justify-center relative"
			data-radiology-darkroom="true"
			style={{
				...DARKROOM_TOKEN_SCOPE,
				colorScheme: "dark",
				backgroundColor: "var(--palette-graphite-950)",
			}}
			onDragOver={(e) => {
				e.preventDefault();
				e.stopPropagation();
			}}
			onDrop={handleDrop}
		>
			{hasImage ? (
				<>
					<img
						src={imageSrc}
						alt={`RVG визиограф зуба ${toothNumber}`}
						loading="lazy"
						decoding="async"
						className="dente-rvg-img"
						style={{
							filter: `invert(${isInverted ? 1 : 0}) contrast(${contrast}%) brightness(${brightness}%)`,
							transform: isZoomedApex ? "scale(1.4) translateY(-10%)" : "none",
						}}
					/>
					<div className="dente-rvg-grid-overlay pointer-events-none" />
					{pixelSpacingMm !== undefined && pixelSpacingMm > 0 ? (
						<div className="dente-rvg-scale-bar">
							<span>| {(pixelSpacingMm * 50).toFixed(1)}мм |</span>
						</div>
					) : null}
				</>
			) : (
				<DenteFileDropzone
					testId="rvg-file-input"
					accept="image/*,.dcm"
					showImagePreviews={false}
					title={`RVG #${toothNumber}`}
					description="Нажмите для прикрепления снимка"
					selectLabel="Выбрать снимок"
					className="p-2"
					onFilesSelected={handleFilesSelected}
				/>
			)}
		</div>
	);
};
