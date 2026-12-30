import { Camera, Plus, Scan } from "lucide-react";
import React from "react";
import type { ClinicalPhotoAttachment } from "../../../lib/clinicalProtocols";
import { DiagnosticsPhotoCard, DiagnosticsStudyCard } from "./DiagnosticsStudyCard";
import type { DiagnosticStudy } from "./types";
import { DenteButton } from "../../ui";

export interface DiagnosticsStudyListProps {
	patientStudies: DiagnosticStudy[];
	photoAttachments: ClinicalPhotoAttachment[];
	effectiveTargetPatientId?: string | null | undefined;
	visitPatientName?: string | null | undefined;
	onSelectStudy?: ((study: DiagnosticStudy) => void) | undefined;
	onOpen3DScan: (viewerUrl: string, title: string) => void;
	onOpenCbct: () => void;
	onOpenDicom: (imageSrc: string) => void;
	onOpenPhotoProtocol: () => void;
	onRemovePhoto: (id: string) => void;
	onQuickAdd?: (() => void) | undefined;
}

export function DiagnosticsStudyList({
	patientStudies,
	photoAttachments,
	effectiveTargetPatientId,
	visitPatientName,
	onSelectStudy,
	onOpen3DScan,
	onOpenCbct,
	onOpenDicom,
	onOpenPhotoProtocol,
	onRemovePhoto,
	onQuickAdd,
}: DiagnosticsStudyListProps) {
	const totalCount = patientStudies.length + photoAttachments.length;

	return (
		<div
			data-testid="visit-diagnostics-attached-scans-gallery"
			className="px-2 py-1.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line-subtle)] shadow-2xs flex items-center gap-2 overflow-hidden min-h-[58px]"
		>
			<div className="flex items-center gap-1.5 shrink-0 pr-2 border-r border-[var(--line-subtle)] select-none">
				<Scan size={13} className="text-[var(--teal-text)] shrink-0" />
				<span className="text-xs font-bold text-[var(--ink)] whitespace-nowrap">
					Снимки ({totalCount})
				</span>
			</div>

			{totalCount === 0 ? (
				<div
					data-testid="attached-scans-empty-placeholder"
					className="flex-1 h-full px-2 rounded-lg border border-dashed border-[var(--line-subtle)] bg-[var(--paper)] flex items-center justify-between text-xs text-[var(--muted)] gap-2 select-none"
				>
					<div className="flex items-center gap-1.5 text-[11.5px]">
						<Camera size={13} className="text-[var(--muted)] opacity-60 shrink-0" />
						<span className="text-[var(--muted)]">Нет прикрепленных снимков к приёму</span>
					</div>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onQuickAdd || onOpenPhotoProtocol}
						className="h-6 min-h-[24px] px-2 text-[11px] font-semibold text-[var(--teal-text)] hover:bg-[var(--teal-surface)] border-[var(--teal-border)]"
						title="Добавить снимок или фото"
						leftIcon={<Plus className="w-3 h-3 shrink-0" />}
					>
						<span>Добавить</span>
					</DenteButton>
				</div>
			) : (
				<div
					data-testid="attached-scans-list"
					className="flex-1 flex items-center gap-1.5 overflow-x-auto h-full py-0.5 scrollbar-thin"
				>
					{patientStudies.map((study) => (
						<DiagnosticsStudyCard
							key={study.id}
							study={study}
							effectiveTargetPatientId={effectiveTargetPatientId ?? null}
							visitPatientName={visitPatientName ?? null}
							onSelectStudy={onSelectStudy}
							onOpen3DScan={onOpen3DScan}
							onOpenCbct={onOpenCbct}
							onOpenDicom={onOpenDicom}
						/>
					))}

					{photoAttachments.map((photo) => (
						<DiagnosticsPhotoCard
							key={photo.id}
							photo={photo}
							variant="gallery"
							onOpenProtocol={onOpenPhotoProtocol}
							onRemovePhoto={onRemovePhoto}
						/>
					))}

					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onQuickAdd || onOpenPhotoProtocol}
						className="h-[42px] w-[32px] px-0 border-dashed text-[var(--ink-muted)] hover:text-[var(--teal-text)] hover:border-[var(--teal-border)] shrink-0 shadow-2xs"
						title="Добавить снимок или фотопротокол"
						aria-label="Добавить снимок или фотопротокол"
					>
						<Plus className="w-3.5 h-3.5 shrink-0" />
					</DenteButton>
				</div>
			)}
		</div>
	);
}
