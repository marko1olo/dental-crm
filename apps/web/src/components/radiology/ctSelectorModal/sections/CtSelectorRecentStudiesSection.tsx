import React from "react";
import { ChevronRight, Layers, RefreshCw } from "lucide-react";
import type { ImagingStudy } from "@dental/shared";
import type { CtRecentStudyItem } from "../types";
import { DenteButton } from "../../../ui";

export interface CtSelectorRecentStudiesSectionProps {
	readonly patientStudies: readonly CtRecentStudyItem[];
	readonly isLoadingStudies: boolean;
	readonly launchStudy: (study: CtRecentStudyItem | ImagingStudy | unknown) => void;
}

export const CtSelectorRecentStudiesSection: React.FC<CtSelectorRecentStudiesSectionProps> = ({
	patientStudies,
	isLoadingStudies,
	launchStudy,
}) => {
	return (
		<section
			className="flex flex-col gap-2.5"
			data-testid="ct-selector-recent-studies"
		>
			<div className="flex items-center justify-between">
				<span className="text-xs font-bold text-[var(--ink)]">
					Недавние исследования пациента
				</span>
				<span className="text-[11px] text-[var(--muted)]">
					{patientStudies.length > 0
						? `Найдено: ${patientStudies.length}`
						: "Нет сохранённых исследований"}
				</span>
			</div>

			{isLoadingStudies ? (
				<div className="p-4 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] text-center text-xs text-[var(--muted)] flex items-center justify-center gap-2">
					<RefreshCw size={14} className="animate-spin text-[var(--primary-text)]" />
					<span>Загрузка архива снимков пациента...</span>
				</div>
			) : patientStudies.length > 0 ? (
				<div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
					{patientStudies.map((study) => (
						<div
							key={study.id}
							className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] hover:border-[var(--primary)] flex items-center justify-between gap-3 transition-all"
							data-testid={`recent-study-card-${study.id}`}
						>
							<div className="flex items-center gap-2.5 min-w-0">
								<div className="w-10 h-10 rounded-lg bg-[var(--paper)] border border-[var(--line)] text-cyan-600 dark:text-cyan-400 flex items-center justify-center shrink-0">
									<Layers size={18} />
								</div>
								<div className="min-w-0">
									<strong className="block text-xs font-bold text-[var(--ink)] leading-snug line-clamp-2">
										{typeof study.title === "string" && study.title.trim() ? study.title : "3D КЛКТ исследование"}
									</strong>
									<div className="flex items-center gap-1.5 text-[11px] text-[var(--muted)] flex-wrap">
										<span>
											{(() => {
												const dateStr =
													("capturedAt" in study && typeof study.capturedAt === "string" ? study.capturedAt : null) ||
													("studyDate" in study && typeof study.studyDate === "string" ? study.studyDate : null);
												return dateStr
													? new Date(dateStr).toLocaleDateString("ru-RU", {
															day: "numeric",
															month: "short",
															year: "numeric",
													  })
													: "Архив";
											})()}
										</span>
										{"sliceCount" in study && typeof study.sliceCount === "number" && study.sliceCount > 0 ? (
											<>
												<span>·</span>
												<span>{study.sliceCount} срезов</span>
											</>
										) : null}
										{"voxelSpacing" in study && typeof study.voxelSpacing === "string" && study.voxelSpacing ? (
											<>
												<span>·</span>
												<span>{study.voxelSpacing}</span>
											</>
										) : null}
									</div>
								</div>
							</div>

							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => launchStudy(study)}
								className="px-3 hover:bg-[var(--primary-hover)] hover:text-[var(--primary-fg)] hover:border-[var(--primary-hover)] font-semibold gap-1 shadow-2xs"
								data-testid={`btn-open-recent-study-${study.id}`}
								title="Открыть в выбранном режиме"
								leftIcon={<ChevronRight size={14} />}
							>
								<span>Открыть</span>
							</DenteButton>
						</div>
					))}
				</div>
			) : (
				<div
					className="p-4 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] text-center text-xs text-[var(--muted)]"
					data-testid="no-recent-studies"
				>
					У пациента пока нет привязанных КТ-исследований в базе клиники. Добавьте файл выше
					или выберите архив из Загрузок.
				</div>
			)}
		</section>
	);
};
