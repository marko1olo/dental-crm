import React, { useRef } from "react";
import { CheckCircle2, HelpCircle } from "lucide-react";
import type { CtSelectorModalProps } from "./types";
import { useCtSelector } from "./useCtSelector";
import { CtSelectorLaunchModes } from "./sections/CtSelectorLaunchModes";
import { CtSelectorDownloadsSection } from "./sections/CtSelectorDownloadsSection";
import { CtSelectorDropzoneSection } from "./sections/CtSelectorDropzoneSection";
import { CtSelectorRecentStudiesSection } from "./sections/CtSelectorRecentStudiesSection";
import { ResponsiveModalSurface, DenteButton } from "../../ui";
import { emitClinicEvent } from "../../../lib/clinicEventBus";

export function CtSelectorModalUI(props: CtSelectorModalProps) {
	const zipInputRef = useRef<HTMLInputElement | null>(null);
	const folderInputRef = useRef<HTMLInputElement | null>(null);
	const filesInputRef = useRef<HTMLInputElement | null>(null);

	const {
		launchMode,
		setLaunchMode,
		downloads,
		isScanningDownloads,
		refreshDownloads,
		selectedViewerId,
		setSelectedViewerId,
		isDragOver,
		isExtracting,
		extractionStatus,
		extractionPercent,
		patientStudies,
		isLoadingStudies,
		isDesktop,
		launchStudy,
		processFileList,
		processZipFile,
		handleDragOver,
		handleDragLeave,
		handleDrop,
	} = useCtSelector(props);

	const { onClose, patientName, cardNumber, isOpen } = props;

	const subtitleText = patientName
		? `Пациент: ${patientName}${cardNumber ? ` · Медкарта: ${cardNumber}` : ""}`
		: "Быстрый запуск и добавление КТ-исследований";

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Клинический КТ-селектор"
			subtitle={subtitleText}
			size="xl"
			testId="ct-selector-modal"
			headerActions={
				<div className="flex items-center gap-1.5 flex-wrap">
					<span
						className="px-2 py-0.5 rounded text-[11px] font-semibold bg-[var(--info-bg)] text-[var(--info-fg)] border border-[var(--info-border)]"
						data-testid="badge-ct-3d"
					>
						3D КЛКТ
					</span>
					{isDesktop ? (
						<span className="px-2 py-0.5 rounded text-[11px] font-medium bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-border)] flex items-center gap-1">
							<CheckCircle2 size={12} className="text-current shrink-0" />
							<span>DENTE Desktop (.exe)</span>
						</span>
					) : (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => emitClinicEvent("ui:open-help", { tab: "install_windows" })}
							className="h-7 min-h-[28px] px-2 rounded text-[11px] font-semibold bg-[var(--teal-soft)] hover:bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--teal-border)] gap-1 max-md:min-h-[44px]"
							data-testid="link-download-desktop-app"
							title="Открыть инструкцию по установке приложения для Windows (публикуется перед открытым релизом)"
							leftIcon={<HelpCircle size={11} className="text-current shrink-0" />}
						>
							<span>Установка на Windows</span>
						</DenteButton>
					)}
				</div>
			}
			footer={
				<div className="flex items-center gap-2 text-xs text-[var(--ink-muted)]">
					<span className="w-2 h-2 rounded-full bg-[var(--primary)] shrink-0" />
					<span>
						Поддерживает прямое открытие архивов от Picasso, Vatech, Romexis, OnDemand3D
					</span>
				</div>
			}
		>
			<div className="flex flex-col gap-5 select-none">
				<CtSelectorLaunchModes
					launchMode={launchMode}
					setLaunchMode={setLaunchMode}
					isDesktop={isDesktop}
					selectedViewerId={selectedViewerId}
					setSelectedViewerId={setSelectedViewerId}
				/>

				<CtSelectorDownloadsSection
					downloads={downloads}
					isScanningDownloads={isScanningDownloads}
					refreshDownloads={refreshDownloads}
					launchStudy={launchStudy}
				/>

				<CtSelectorDropzoneSection
					zipInputRef={zipInputRef}
					folderInputRef={folderInputRef}
					filesInputRef={filesInputRef}
					isDragOver={isDragOver}
					isExtracting={isExtracting}
					extractionStatus={extractionStatus}
					extractionPercent={extractionPercent}
					processFileList={processFileList}
					processZipFile={processZipFile}
					handleDragOver={handleDragOver}
					handleDragLeave={handleDragLeave}
					handleDrop={handleDrop}
				/>

				<CtSelectorRecentStudiesSection
					patientStudies={patientStudies}
					isLoadingStudies={isLoadingStudies}
					launchStudy={launchStudy}
				/>
			</div>
		</ResponsiveModalSurface>
	);
}

export default CtSelectorModalUI;
