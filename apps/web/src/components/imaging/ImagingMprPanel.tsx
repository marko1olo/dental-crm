import React, { Suspense, useState } from "react";
import { UploadCloud, Layers, Maximize2 } from "lucide-react";
import { imagingViewerToolSchema, type ImagingViewerTool } from "@dental/shared";
import { InlinePanelLoadingFallback, OverlayLoadingFallback } from "../../app/orchestratorModules/OverlayLoadingFallback";
import { DicomArchiveUploader } from "../dicom/DicomArchiveUploader";
import { lazyWithRetry } from "../../lib/lazyWithRetry";
import { ImagingMprHeaderSummary } from "./imagingMprPanel/ImagingMprHeaderSummary";
import { ImagingMprRoadmapSection } from "./imagingMprPanel/ImagingMprRoadmapSection";
import type { ImagingMprPanelProps } from "./imagingMprPanel/types";
import { DenteButton } from "../ui/DenteButton";
import "../../styles/modules/imaging-mpr.css";
import "../../styles/modules/mpr-crosshairs.css";

export type { ImagingMprPanelProps };

const CtPlanningToolsPanel = lazyWithRetry(() =>
	import("../../ctPlanningTools").then((module) => ({
		default: module.CtPlanningToolsPanel,
	})),
);

const CbctMprImplantStudioModal = lazyWithRetry(() =>
	import("../radiology/CbctMprImplantStudioModal").then((module) => ({
		default: module.CbctMprImplantStudioModal,
	})),
);

function parseViewerTool(tool: unknown): ImagingViewerTool | null {
	if (typeof tool !== "string") return null;
	const parsed = imagingViewerToolSchema.safeParse(tool);
	return parsed.success ? parsed.data : null;
}

export function ImagingMprPanel(props: ImagingMprPanelProps) {
	const {
		mprControlsAutoOpen,
		mprControlsReady,
		setLocalImageIds,
		selectedImagingViewerPlan,
		cbctWorkbenchSeries,
	} = props;
	const [isStudioOpen, setIsStudioOpen] = useState(false);

	return (
		<section className="clinical-mpr-panel" aria-label="Управление КЛКТ и КТ-срезами">
			<ImagingMprHeaderSummary {...props} />
			<ImagingMprRoadmapSection {...props} />
			<Suspense fallback={<InlinePanelLoadingFallback label="Загрузка инструментов КЛКТ…" />}>
				<CtPlanningToolsPanel
					canPlan={mprControlsReady}
					patientId={props.selectedImagingStudy?.patientId ?? undefined}
					activeTool={parseViewerTool(props.imagingViewerActiveTool)}
					activeQuickActionId={props.ctPlanningActiveQuickActionId}
					onActivateTool={(action) => {
						const id = typeof action === "string" ? action : action?.id;
						if (id) props.applyCtPlanningQuickAction(id);
					}}
					selectedImplantId={props.ctPlanningImplantPlan?.itemId ?? null}
					selectedImplantPlan={props.ctPlanningImplantPlan}
					onSelectImplant={(implant) => {
						const id = typeof implant === "string" ? implant : implant?.id ?? null;
						props.selectCtPlanningImplant(id);
					}}
					localAnnotations={props.imagingViewerAnnotations}
					annotationRefs={props.ctPlanningAnnotationRefs}
					onCreateArtifact={props.createCtPlanningArtifact}
					toolStateBundle={
						props.dicomViewerWorkbenchManifest?.toolStateBundle ??
						props.dicomViewerToolStateBundle
					}
				/>
			</Suspense>
			<div className="clinical-mpr-grid my-3" data-testid="mpr-canonical-studio-dock">
				<div className="p-4 rounded-xl border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] shadow-sm">
					<div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 mb-3">
						<div className="flex items-center gap-2.5">
							<div className="w-9 h-9 rounded-lg bg-[var(--primary-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0">
								<Layers className="w-5 h-5" />
							</div>
							<div>
								<h4 className="text-sm font-bold text-[var(--ink)] leading-snug">
									Мультипланарная 3D/MPR студия КЛКТ
								</h4>
								<p className="text-xs text-[var(--ink-muted)]">
									4-осевой синхронизированный вьюпорт: Axial, Coronal, Sagittal и 3D Raymarching
								</p>
							</div>
						</div>
						<DenteButton
							type="button"
							variant="primary"
							size="md"
							onClick={() => setIsStudioOpen(true)}
							data-testid="mpr-open-studio-btn"
							leftIcon={<Maximize2 className="w-4 h-4" />}
						>
							Открыть 3D/MPR студию КЛКТ
						</DenteButton>
					</div>

					<div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-[var(--line-subtle)] text-xs">
						<div className="p-2 rounded-lg bg-[var(--paper-soft)] border border-[var(--line-subtle)]">
							<span className="font-semibold text-[var(--ink)] block">Axial</span>
							<span className="text-[11px] text-[var(--ink-muted)]">Аксиальный срез</span>
						</div>
						<div className="p-2 rounded-lg bg-[var(--paper-soft)] border border-[var(--line-subtle)]">
							<span className="font-semibold text-[var(--ink)] block">Coronal</span>
							<span className="text-[11px] text-[var(--ink-muted)]">Фронтальный срез</span>
						</div>
						<div className="p-2 rounded-lg bg-[var(--paper-soft)] border border-[var(--line-subtle)]">
							<span className="font-semibold text-[var(--ink)] block">Sagittal</span>
							<span className="text-[11px] text-[var(--ink-muted)]">Сагиттальный срез</span>
						</div>
						<div className="p-2 rounded-lg bg-[var(--paper-soft)] border border-[var(--line-subtle)]">
							<span className="font-semibold text-[var(--ink)] block">3D Raymarching</span>
							<span className="text-[11px] text-[var(--ink-muted)]">Плотность кости Misch D1–D5</span>
						</div>
					</div>
				</div>
			</div>
			<details className="clinical-mpr-advanced" open={mprControlsAutoOpen}>
				<summary>
					<span>Управление КТ-срезами</span>
					<small>Открывается только для КТ-разбора; обычный приём остаётся без лишних панелей.</small>
				</summary>
				{!mprControlsReady && (
					<div
						className="mpr-dropzone-notice p-4 mb-4 rounded-lg border border-[var(--primary)]/30 bg-[var(--primary-soft)]/20"
						data-testid="mpr-dicom-load-dropzone-notice"
					>
						<div className="flex items-center gap-2 mb-2 text-[var(--primary-text)]">
							<UploadCloud size={18} />
							<strong className="text-sm font-semibold">Для управления КТ-срезами и осями загрузите файлы DICOM</strong>
						</div>
						<p className="text-xs text-[var(--ink-muted)] mb-3 leading-relaxed">
							Инструменты мультипланарной реконструкции (MPR) активируются при наличии срезов в памяти. Выберите папку с исследованием или ZIP-архив срезов:
						</p>
						<Suspense fallback={<InlinePanelLoadingFallback label="Загрузка загрузчика DICOM…" />}>
							<DicomArchiveUploader onImagesLoaded={setLocalImageIds} className="w-full" />
						</Suspense>
					</div>
				)}
			</details>
			{isStudioOpen && (
				<Suspense fallback={<OverlayLoadingFallback label="Открытие 3D-студии КЛКТ…" />}>
					<CbctMprImplantStudioModal
						isOpen={isStudioOpen}
						onClose={() => setIsStudioOpen(false)}
						study={props.selectedImagingStudy}
						patientName={props.selectedImagingStudy?.patientFullName ?? undefined}
						patientId={props.selectedImagingStudy?.patientId ?? undefined}
						initialStudioMode="diagnostic"
					/>
				</Suspense>
			)}
			<div className="clinical-mpr-safety">
				<span>{selectedImagingViewerPlan?.nextAction ?? "Подготовить серию КЛКТ/КТ к просмотру срезов."}</span>
				<span>
					{cbctWorkbenchSeries?.mprReadiness?.resourcePolicy?.nextAction ??
						"Метаданные серии пока не загружены: сначала открываем предпросмотр и внешний просмотр."}
				</span>
				<span>ИИ-описание не является диагнозом; врач подтверждает все выводы.</span>
			</div>
		</section>
	);
}

export default ImagingMprPanel;
