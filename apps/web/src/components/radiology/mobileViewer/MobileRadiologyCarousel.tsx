import React from "react";
import type { ImagingStudy } from "../../imaging/types.js";
import { ImagingStudyThumbnail } from "../../imaging/ImagingStudyThumbnail.js";
import { kindShortMap, regionBadgeMap } from "./mobileRadiologyHelpers.js";
import { DenteButton } from "../../ui";

export interface MobileRadiologyCarouselProps {
	activeImagingStudies: ImagingStudy[];
	selectedStudyId?: string | undefined;
	onSelectStudy: (id: string) => void;
	triggerHaptic: () => void;
}

export const MobileRadiologyCarousel: React.FC<
	MobileRadiologyCarouselProps
> = ({
	activeImagingStudies,
	selectedStudyId,
	onSelectStudy,
	triggerHaptic,
}) => {
	if (activeImagingStudies.length === 0) return null;

	return (
		<aside
			className="mobile-radiology-preview-carousel"
			data-testid="mobile-radiology-preview-carousel"
			aria-label="Лента снимков пациента"
		>
			{activeImagingStudies.map((study) => {
				const isSelected = selectedStudyId === study.id;
				const toothLabel = study.toothCode
					? `#${study.toothCode}`
					: study.region
						? (regionBadgeMap[study.region] ?? study.region)
						: (kindShortMap[study.kind] ?? "RVG");
				const kindCode = kindShortMap[study.kind] ?? "RVG";
				return (
					<DenteButton
						key={study.id}
						type="button"
						variant="ghost"
						onClick={() => {
							triggerHaptic();
							onSelectStudy(study.id);
						}}
						className={`mobile-radiology-carousel-item h-auto p-0 ${isSelected ? "active" : ""}`}
						data-testid={`mobile-carousel-study-${study.id}`}
						aria-label={`Снимок ${study.title || toothLabel}`}
						aria-current={isSelected ? "true" : undefined}
					>
						<div className="mobile-radiology-carousel-thumb">
							{study.previewUrl ? (
								<div className="absolute inset-0">
									<ImagingStudyThumbnail study={study} fillContainer />
								</div>
							) : (
								<span className="text-[10px] font-semibold text-[#94a3b8] font-mono select-none">
									{kindCode}
								</span>
							)}
							<span className="mobile-radiology-carousel-badge">
								{toothLabel}
							</span>
						</div>
					</DenteButton>
				);
			})}
		</aside>
	);
};
