import { useCallback, useState } from "react";
import { resolveThumbnailRasterUrl } from "./thumbnailRasterUrl.js";
import { type ImagingStudy, imagingStudyHasFile } from "./types.js";
import { useImagingPreviewBlob } from "./useImagingPreviewBlob.js";

export * from "./thumbnailRasterUrl.js";

export interface ImagingStudyThumbnailProps {
	study: ImagingStudy;
	previewSrc?: string | undefined;
	fillContainer?: boolean | undefined;
}

export function ImagingStudyThumbnail({
	study,
	previewSrc,
	fillContainer = false,
}: ImagingStudyThumbnailProps) {
	const [hasError, setHasError] = useState(false);
	const rawSrc = previewSrc || study?.previewUrl;
	const resolvedRaster = resolveThumbnailRasterUrl(study, rawSrc ?? undefined);
	const isDirectUrl =
		typeof resolvedRaster === "string" &&
		(resolvedRaster.startsWith("blob:") ||
			resolvedRaster.startsWith("data:") ||
			resolvedRaster.startsWith("/radiology/") ||
			resolvedRaster.startsWith("/models/") ||
			resolvedRaster.startsWith("/photos/"));
	const stablePreviewSource = useCallback(() => resolvedRaster, [resolvedRaster]);
	const { effectivePreviewUrl, previewLoadError } = useImagingPreviewBlob({
		selectedImagingStudy: isDirectUrl ? null : study,
		...(isDirectUrl ? {} : { imagingPreviewSource: stablePreviewSource }),
	});
	const src = isDirectUrl ? resolvedRaster : effectivePreviewUrl;
	const isDirectBlob =
		rawSrc?.startsWith("blob:") || rawSrc?.startsWith("data:");

	if (hasError || previewLoadError || !src || (!isDirectBlob && !isDirectUrl && !imagingStudyHasFile(study))) {
		if (fillContainer) {
			return (
				<span className="text-[10px] font-semibold text-[var(--ink-muted)] font-mono select-none">
					{(study?.kind || "RVG").slice(0, 4).toUpperCase()}
				</span>
			);
		}
		return (
			<div
				className="w-12 h-12 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] flex flex-col items-center justify-center text-[var(--primary-text)] shrink-0 select-none"
				style={{
					width: "48px",
					height: "48px",
					minWidth: "48px",
					minHeight: "48px",
					aspectRatio: "1 / 1",
				}}
				title={study?.title || "Рентген-снимок"}
			>
				<svg
					role="img"
					aria-label={study?.title || "Рентген-снимок"}
					viewBox="0 0 28 28"
					className="w-6 h-6"
					fill="none"
					stroke="currentColor"
					strokeWidth="1.5"
				>
					<title>{study?.title || "Рентген-снимок"}</title>
					<rect
						x="4"
						y="2"
						width="20"
						height="24"
						rx="4"
						fill="currentColor"
						fillOpacity="0.1"
						stroke="currentColor"
					/>
					<rect
						x="7"
						y="5"
						width="14"
						height="18"
						rx="2"
						stroke="currentColor"
						strokeOpacity="0.4"
						strokeDasharray="1.5 1.5"
					/>
					<circle
						cx="14"
						cy="14"
						r="3"
						stroke="currentColor"
						strokeOpacity="0.7"
					/>
				</svg>
			</div>
		);
	}

	if (fillContainer) {
		return (
			<img
				src={src}
				alt=""
				loading="eager"
				decoding="async"
				className="w-full h-full object-cover bg-[var(--palette-graphite-950)]"
				onError={() => setHasError(true)}
			/>
		);
	}

	return (
		<img
			src={src}
			alt=""
			loading="eager"
			decoding="async"
			className="w-12 h-12 object-cover rounded-lg shrink-0 aspect-square border border-[var(--palette-graphite-750)] bg-[var(--palette-graphite-950)]"
			style={{
				width: "48px",
				height: "48px",
				minWidth: "48px",
				minHeight: "48px",
				aspectRatio: "1 / 1",
			}}
			onError={() => setHasError(true)}
		/>
	);
}
