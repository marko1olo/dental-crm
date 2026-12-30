import React from "react";
import { Box, ExternalLink, Eye, Settings } from "lucide-react";
import type { ImagingStudy } from "@dental/shared";
import { openCbctPopoutWindow } from "../../../native/desktopBridge";
import { DenteButton } from "../../ui";

export interface PatientTimelineCardActionsProps {
	readonly study: ImagingStudy;
	readonly isCbct: boolean;
	readonly is3DScan: boolean;
	readonly onOpenStudio?: ((study: ImagingStudy) => void) | undefined;
	readonly onOpenScan3d?: ((study: ImagingStudy) => void) | undefined;
	readonly onOpenViewer?: ((study: ImagingStudy) => void) | undefined;
	readonly onOpenControl?: ((study: ImagingStudy) => void) | undefined;
}

export const PatientTimelineCardActions: React.FC<PatientTimelineCardActionsProps> = ({
	study,
	isCbct,
	is3DScan,
	onOpenStudio,
	onOpenScan3d,
	onOpenViewer,
	onOpenControl,
}) => {
	return (
		<div className="flex items-center gap-1.5 pt-1 border-t border-[var(--line)]">
			{isCbct ? (
				<div className="flex items-center gap-1 flex-1">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={(e) => { e.stopPropagation(); if (onOpenStudio) onOpenStudio(study); }}
						className="flex-1 h-6 min-h-0 px-1.5 rounded text-[10px] font-bold bg-[var(--teal-soft)] hover:border-[var(--teal)] border-[var(--teal-border)] text-[var(--primary-text)] gap-1"
						data-testid={`btn-timeline-launch-3d-${study.id}`}
						title="Открыть в 3D MPR Студии прямо в карте"
						leftIcon={<Box className="w-3 h-3" />}
					>
						<span>3D КТ</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={(e) => {
							e.stopPropagation();
							openCbctPopoutWindow({
								studyId: study.id,
								patientId: study.patientId || undefined,
								patientName: study.patientFullName || undefined,
								title: `3D КТ - ${study.title || "Исследование"}`,
							});
						}}
						className="h-6 min-h-0 px-1.5 rounded text-[10px] font-bold text-[var(--primary-text)] gap-0.5"
						data-testid={`btn-timeline-launch-popout-${study.id}`}
						title="Открыть на 2-м мониторе (в отдельном окне)"
						leftIcon={<ExternalLink className="w-2.5 h-2.5" />}
					>
						<span>В окно</span>
					</DenteButton>
				</div>
			) : is3DScan ? (
				<DenteButton
					type="button"
					variant="primary"
					size="sm"
					onClick={(e) => { e.stopPropagation(); if (onOpenScan3d) onOpenScan3d(study); else if (onOpenViewer) onOpenViewer(study); }}
					className="flex-1 h-6 min-h-0 px-2 rounded text-[10px] font-bold gap-1"
					data-testid={`btn-timeline-launch-scan3d-${study.id}`}
					title="Открыть интраоральный 3D-скан (STL/PLY)"
					leftIcon={<Box className="w-3 h-3 text-current" />}
				>
					<span>3D-скан</span>
				</DenteButton>
			) : (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={(e) => { e.stopPropagation(); if (onOpenViewer) onOpenViewer(study); }}
					className="flex-1 h-6 min-h-0 px-2 rounded text-[10px] font-bold bg-[var(--ok-bg)] hover:border-[var(--line-strong)] border-[var(--line)] text-[var(--ok-fg)] gap-1"
					data-testid={`btn-timeline-launch-viewer-${study.id}`}
					title="Открыть снимок в просмотрщике"
					leftIcon={<Eye className="w-3 h-3" />}
				>
					<span>Вьюер</span>
				</DenteButton>
			)}

			{onOpenControl && (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={(e) => { e.stopPropagation(); onOpenControl(study); }}
					className="h-6 w-6 min-h-0 min-w-0 p-0 rounded text-[var(--ink-muted)] hover:text-[var(--ink)]"
					title="Контроль сопоставления"
					aria-label="Контроль сопоставления"
					leftIcon={<Settings className="w-3.5 h-3.5 shrink-0 text-current" />}
				/>
			)}
		</div>
	);
};
