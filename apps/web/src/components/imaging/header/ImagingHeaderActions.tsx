/**
 * ImagingHeaderActions.tsx — Быстрые действия панели снимков и кнопка «Ещё» (Мандат 8b <= 120 строк).
 */

import React from "react";
import { Activity, ChevronDown, MoreHorizontal, Scan, UploadCloud } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import { ImagingHeaderMoreMenu } from "./ImagingHeaderMoreMenu";

interface Props {
	isBrowserImagingFolderPicking?: boolean | undefined;
	isCapturingCameraPhoto?: boolean | undefined;
	onPickFolder: () => void;
	onPickFiles: () => void;
	onCaptureCamera: () => void;
	onOpenCbctStudio: () => void;
	onOpenPanoramic: () => void;
	onOpenRadiologyModule: () => void;
	onOpenRvgCapture?: (() => void) | undefined;
	onOpenCtSelector?: (() => void) | undefined;
	onOpenPopoutStudio?: (() => void) | undefined;
	onOpenExport?: (() => void) | undefined;
	onOpenComparison?: (() => void) | undefined;
	isMoreMenuOpen: boolean;
	setIsMoreMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
	moreMenuRef: React.RefObject<HTMLDivElement | null>;
}

export const ImagingHeaderActions: React.FC<Props> = (props) => {
	const {
		isBrowserImagingFolderPicking, isCapturingCameraPhoto, onPickFolder, onPickFiles,
		onCaptureCamera, onOpenCbctStudio, onOpenRvgCapture, isMoreMenuOpen, setIsMoreMenuOpen, moreMenuRef,
	} = props;

	return (
		<div className="imaging-actions flex flex-wrap items-center gap-1.5 shrink-0">
			<DenteButton
				variant="primary"
				size="md"
				type="button"
				data-testid="imaging-pick-dicom-files"
				onClick={onPickFiles}
				disabled={isBrowserImagingFolderPicking}
				title="Загрузить отдельные снимки"
				leftIcon={<UploadCloud aria-hidden="true" size={16} className="shrink-0" />}
			>
				Загрузить
			</DenteButton>

			<DenteButton
				variant="secondary"
				size="md"
				type="button"
				data-testid="imaging-open-3d-mpr"
				onClick={onOpenCbctStudio}
				title="3D КЛКТ Студия: панорама, срезы, импланты"
				leftIcon={<Activity aria-hidden="true" size={16} className="shrink-0 text-[var(--primary)]" />}
			>
				3D КТ
			</DenteButton>

			{onOpenRvgCapture && (
				<DenteButton
					variant="secondary"
					size="md"
					type="button"
					data-testid="imaging-rvg-capture-btn"
					onClick={onOpenRvgCapture}
					title="Прямой захват RVG"
					leftIcon={<Scan aria-hidden="true" size={16} className="shrink-0 text-[var(--primary)]" />}
				>
					Захват RVG
				</DenteButton>
			)}

			<div className="relative shrink-0" ref={moreMenuRef}>
				<DenteButton
					variant="secondary"
					size="md"
					type="button"
					data-testid="imaging-more-menu-btn"
					aria-label="Дополнительные клинические модули"
					aria-expanded={isMoreMenuOpen}
					onClick={() => setIsMoreMenuOpen((v) => !v)}
					className={isMoreMenuOpen ? "border-[var(--primary)] bg-[var(--paper-soft)]" : ""}
					leftIcon={<MoreHorizontal size={16} aria-hidden="true" />}
					rightIcon={<ChevronDown size={14} aria-hidden="true" className="text-[var(--ink-muted)]" />}
				>
					Ещё
				</DenteButton>
				<ImagingHeaderMoreMenu isOpen={isMoreMenuOpen} onClose={() => setIsMoreMenuOpen(false)} {...props} anchorRef={moreMenuRef} />
			</div>
		</div>
	);
};
