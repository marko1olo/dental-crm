import { Calendar, ChevronRight } from "lucide-react";
import React from "react";
import { formatShortDate } from "../../../AppHelpers.js";
import { ImagingStudyThumbnail } from "../../imaging/ImagingStudyThumbnail.js";
import type { ImagingStudy } from "../../imaging/types.js";
import { DenteButton } from "../../ui";

export interface MobileStudiesListItemsProps {
	studies: ImagingStudy[];
	selectedStudyId?: string | undefined;
	imagingKindLabels?: Record<string, string> | undefined;
	onSelectStudy: (id: string) => void;
	onClose: () => void;
	triggerHaptic: () => void;
}

export const MobileStudiesListItems: React.FC<MobileStudiesListItemsProps> = ({
	studies,
	selectedStudyId,
	imagingKindLabels = {},
	onSelectStudy,
	onClose,
	triggerHaptic,
}) => {
	if (studies.length === 0) {
		return (
			<div className="py-12 text-center text-xs text-[var(--muted)]">
				Снимки выбранного типа не найдены
			</div>
		);
	}

	return (
		<>
			{studies.map((study) => {
				const isSelected = selectedStudyId === study.id;
				const sBadge = study.toothCode
					? `Зуб #${study.toothCode}`
					: study.region || null;

				const handleSelect = () => {
					triggerHaptic();
					onSelectStudy(study.id);
					onClose();
				};

				return (
					<DenteButton
						type="button"
						variant="secondary"
						key={study.id}
						onClick={handleSelect}
						className={`w-full h-auto text-left justify-between p-3 rounded-2xl shadow-none ${
							isSelected
								? "bg-[rgba(94,234,212,0.14)] border-[var(--palette-teal-300)] shadow-sm hover:bg-[rgba(94,234,212,0.22)]"
								: "hover:border-[rgba(94,234,212,0.45)]"
						}`}
						data-testid={`mobile-study-item-${study.id}`}
						rightIcon={<ChevronRight
							size={16}
							className={`text-[var(--muted)] shrink-0 ml-2 ${isSelected ? "text-[var(--palette-teal-300)]" : ""}`}
						/>}
					>
						<div className="flex items-center gap-3 min-w-0 flex-1">
							<div className="w-12 h-12 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] overflow-hidden shrink-0 flex items-center justify-center">
								{study.previewUrl ? (
									<ImagingStudyThumbnail study={study} fillContainer />
								) : (
									<span className="text-[10px] font-bold text-[var(--palette-teal-200)]">
										{study.kind.slice(0, 3)}
									</span>
								)}
							</div>
							<div className="min-w-0 flex-1">
								<div className="flex items-center gap-2">
									<strong className="text-xs font-bold text-[var(--ink)] truncate">
										{study.title || "Рентген-снимок"}
									</strong>
									{sBadge && (
										<span className="px-1.5 py-0.5 rounded bg-[rgba(94,234,212,0.14)] text-[var(--palette-teal-200)] font-mono text-[10px] font-bold shrink-0">
											{sBadge}
										</span>
									)}
								</div>
								<div className="flex items-center gap-2 mt-1 text-[11px] text-[var(--muted)]">
									<span className="flex items-center gap-1">
										<Calendar size={11} />
										{formatShortDate(study.capturedAt || "")}
									</span>
									<span>·</span>
									<span>{imagingKindLabels[study.kind] || study.kind}</span>
								</div>
							</div>
						</div>
					</DenteButton>
				);
			})}
		</>
	);
};
