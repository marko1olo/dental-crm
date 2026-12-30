/**
 * DENTE CRM — Mobile Patient Studies (Галерея снимков) Drawer
 * Standards: Apple HIG Native Bottom Sheet, Grouped Inset Cards, Zero Bird Language.
 */

import React from "react";
import { CheckCircle2, Scan } from "lucide-react";
import { formatHumanStudyDate } from "./dentalViewerMath.js";
import type { RadiologyFilmstripItem } from "./RadiologyFilmstripDock.js";
import type { RadiologyStudy } from "./types.js";
import { DenteDrawer, DenteFileDropzone } from "../ui";

export interface SensorStudyMobileStudiesDrawerProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly studies: readonly (RadiologyStudy | RadiologyFilmstripItem)[];
	readonly activeStudyId: string | null;
	readonly onSelectStudy: (study: RadiologyStudy | RadiologyFilmstripItem) => void;
	readonly onUploadFile: (file: File) => void;
}

export const SensorStudyMobileStudiesDrawer: React.FC<SensorStudyMobileStudiesDrawerProps> = ({
	isOpen,
	onClose,
	studies,
	activeStudyId,
	onSelectStudy,
	onUploadFile,
}) => {
	return (
		<DenteDrawer
			open={isOpen}
			onClose={onClose}
			title={`Снимки пациента (${studies.length})`}
			side="right"
			testId="mobile-filmstrip-drawer"
			footer={
				<DenteFileDropzone
					compact
					accept="image/*,.dcm,.rvg,.png,.jpg,.jpeg,.tiff"
					selectLabel="+ Загрузить снимок или DICOM"
					testId="mobile-btn-upload-dicom"
					onFilesSelected={(files) => {
						const file = files[0];
						if (file) {
							onUploadFile(file);
							onClose();
						}
					}}
				/>
			}
		>
			<div className="space-y-2.5">
				{studies.length === 0 ? (
					<div className="py-8 text-center text-[var(--ink-muted)] text-xs">
						У пациента пока нет сохранённых снимков
					</div>
				) : (
					studies.map((item) => {
						const isSelected = item.id === activeStudyId;
						const toothBadge = item.teethFdi?.[0] ? `#${item.teethFdi[0]}` : null;
						const itemTitle =
							("title" in item && item.title) ||
							("studyDescription" in item && item.studyDescription) ||
							"Исследование";
						return (
							<div
								key={item.id}
								onClick={() => {
									onSelectStudy(item);
									onClose();
								}}
								onKeyDown={(e) => {
									if (e.key === "Enter" || e.key === " ") {
										e.preventDefault();
										onSelectStudy(item);
										onClose();
									}
								}}
								className={`p-3 rounded-2xl border transition-all cursor-pointer flex items-center gap-3 active:scale-[0.99] ${
									isSelected
										? "bg-[var(--teal-soft)] border-[var(--primary)] shadow-sm ring-1 ring-[var(--teal-ring)]"
										: "bg-[var(--paper-soft)] hover:bg-[var(--paper-strong)] border-[var(--line)]"
								}`}
								data-testid={`mobile-study-item-${item.id}`}
								role="button"
								tabIndex={0}
								aria-selected={isSelected}
							>
								<div className="w-14 h-14 rounded-xl overflow-hidden bg-black/80 border border-[var(--line)] shrink-0 flex items-center justify-center relative">
									{item.imageUrl ? (
										<img
											src={item.imageUrl}
											alt={itemTitle}
											className="w-full h-full object-cover"
											onError={(e) => {
												(e.target as HTMLElement).style.display = "none";
											}}
										/>
									) : (
										<Scan size={24} className="text-[var(--ink-muted)]" />
									)}
									{toothBadge && (
										<span className="absolute bottom-1 right-1 px-1 rounded text-[9px] font-black bg-[#00C853] text-[#022c15]">
											{toothBadge}
										</span>
									)}
								</div>

								<div className="flex-1 min-w-0">
									<h4 className="text-xs font-bold text-[var(--ink)] truncate">
										{itemTitle}
									</h4>
									<p className="text-[11px] text-[var(--primary-text)] font-semibold truncate mt-0.5">
										{item.modalityLabel || "Прицельный снимок"}
									</p>
									<span className="text-[10px] text-[var(--ink-muted)] block mt-0.5">
										{formatHumanStudyDate(item.studyDate || "")}
									</span>
								</div>

								{isSelected && (
									<div className="w-6 h-6 rounded-full bg-[var(--teal-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0">
										<CheckCircle2 size={16} />
									</div>
								)}
							</div>
						);
					})
				)}
			</div>
		</DenteDrawer>
	);
};
