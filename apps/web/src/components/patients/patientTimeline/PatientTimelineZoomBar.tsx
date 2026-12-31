import React from "react";
import { ZoomIn, ZoomOut } from "lucide-react";
import type { ImagingStudy } from "@dental/shared";
import { DARKROOM_TOKEN_SCOPE } from "../../imaging/darkroomTokens";
import { DenteSlider } from "../../ui";
import { formatStudyDateKey } from "./types";

export interface PatientTimelineZoomBarProps {
	readonly activeStudy: ImagingStudy | null;
	readonly cardWidth: number;
	readonly onCardWidthChange: (width: number) => void;
	readonly clinicTimezone?: string | null | undefined;
}

export const PatientTimelineZoomBar: React.FC<PatientTimelineZoomBarProps> = ({
	activeStudy,
	cardWidth,
	onCardWidthChange,
	clinicTimezone,
}) => {
	return (
		<div
			style={{ ...DARKROOM_TOKEN_SCOPE, colorScheme: "dark" }}
			className="flex flex-wrap items-center justify-between gap-3 px-4 py-2 bg-[var(--paper-strong)] border-t border-[var(--line)] text-xs text-[var(--muted)] shrink-0"
		>
			<div className="flex items-center gap-2 min-w-0">
				{activeStudy ? (
					<div className="flex items-center gap-2 truncate">
						<span className="text-[var(--ok-fg)] font-bold">Выбран:</span>
						<span className="font-semibold text-[var(--ink)] truncate">
							{activeStudy.title || "Исследование"}
						</span>
						<span className="text-[var(--muted)] font-mono text-[11px]">
							({formatStudyDateKey(activeStudy.capturedAt || activeStudy.studyDate, clinicTimezone).formattedDate})
						</span>
						{activeStudy.toothCode && (
							<span className="px-1.5 py-0.5 rounded bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-fg)]/70 font-bold text-[10px]">
								Зуб #{activeStudy.toothCode}
							</span>
						)}
					</div>
				) : (
					<span>Выберите снимок для детального просмотра</span>
				)}
			</div>

			<div
				className="flex items-center gap-2 ml-auto"
				data-testid="timeline-zoom-slider-container"
			>
				<span className="text-[11px] text-[var(--muted)] font-semibold">Масштаб превью:</span>
				<ZoomOut className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" aria-hidden="true" />
				<DenteSlider
					min={90}
					max={260}
					step={10}
					value={cardWidth}
					onChange={onCardWidthChange}
					showValueBadge={false}
					className="w-24 sm:w-32"
					testId="timeline-preview-zoom-slider"
					ariaLabel="Масштаб превью снимков"
				/>
				<ZoomIn className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" aria-hidden="true" />
				<span className="text-[10px] font-mono tabular-nums text-[var(--ok-fg)] w-10 text-right">
					{cardWidth}px
				</span>
			</div>
		</div>
	);
};
