/**
 * DicomQuickAccessTools.tsx — Центральная панель инструментов навигации и измерений КТ
 * Mandate 8b: строго <= 120 строк.
 */

import React from "react";
import { Activity, Camera, ChevronDown, Hand, PenTool, Ruler, Triangle } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton.js";
import { showToast } from "../../GlobalToast.js";
import type { DicomToolType } from "./types.js";
import { DicomMeasureDropdown } from "./DicomMeasureDropdown.js";

interface DicomQuickAccessToolsProps {
	layout?: "dock" | "ribbon" | undefined;
	activeTool: DicomToolType;
	onSelectTool: (tool: DicomToolType) => void;
	isMeasureMenuOpen: boolean;
	onToggleMeasureMenu: () => void;
	onCloseMeasureMenu: () => void;
	measureMenuRef: React.RefObject<HTMLDivElement | null>;
	onOpenHuProfile: () => void;
	onInstantScreenCapture: (clipboardOnly?: boolean) => void;
}

export const DicomQuickAccessTools: React.FC<DicomQuickAccessToolsProps> = ({
	layout = "ribbon",
	activeTool, onSelectTool, isMeasureMenuOpen, onToggleMeasureMenu,
	onCloseMeasureMenu, measureMenuRef, onOpenHuProfile, onInstantScreenCapture,
}) => {
	const isDock = layout === "dock";

	const activeToolClass = "border-[var(--palette-teal-500)] bg-[var(--palette-teal-900)] text-[var(--palette-teal-100)]";

	if (isDock) {
		return (
			<div className="flex flex-col gap-1.5">
				<div className="grid grid-cols-2 max-md:grid-cols-1 gap-1.5">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						className={activeTool === "pan" ? activeToolClass : ""}
						onClick={() => onSelectTool("pan")}
						title="Рука (Pan)"
						leftIcon={<Hand size={14} />}
					>
						<span className="max-md:hidden">Рука</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						className={activeTool === "ruler" ? activeToolClass : ""}
						onClick={() => onSelectTool("ruler")}
						title="Линейка (мм)"
						leftIcon={<Ruler size={14} />}
					>
						<span className="max-md:hidden">Линейка</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						className={activeTool === "angle" ? activeToolClass : ""}
						onClick={() => { onSelectTool("angle"); showToast("Инструмент угла: выберите вершину и две точки", "info"); }}
						title="Угол (°)"
						leftIcon={<Triangle size={14} />}
					>
						<span className="max-md:hidden">Угол</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						className={activeTool === "root_canal_tracer" ? activeToolClass : ""}
						onClick={() => onSelectTool("root_canal_tracer")}
						title="Трассировка канала"
						leftIcon={<PenTool size={14} />}
					>
						<span className="max-md:hidden">Канал</span>
					</DenteButton>
				</div>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					fullWidth
					onClick={() => onInstantScreenCapture(true)}
					title="Снимок экрана в буфер"
					leftIcon={<Camera size={14} />}
				>
					<span className="max-md:hidden">Снимок экрана</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					fullWidth
					data-testid="btn-dicom-hu-profile"
					id="btn-ez3d-hu-profile"
					onClick={onOpenHuProfile}
					title="Плотность HU"
					leftIcon={<Activity size={14} className="text-[var(--primary-text)]" />}
				>
					<span className="max-md:hidden">Плотность HU</span>
				</DenteButton>

				<div className="relative" ref={measureMenuRef}>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						fullWidth
						data-testid="btn-dicom-measurement-dropdown"
						id="btn-ez3d-measurement-dropdown"
						onClick={onToggleMeasureMenu}
						className={isMeasureMenuOpen ? "border-[var(--primary)] text-[var(--primary-text)]" : ""}
						rightIcon={<ChevronDown size={12} />}
					>
						<span className="max-md:hidden">Измерения</span>
					</DenteButton>
					<DicomMeasureDropdown isOpen={isMeasureMenuOpen} onClose={onCloseMeasureMenu} onSelectTool={onSelectTool} onOpenHuProfile={onOpenHuProfile} onInstantScreenCapture={onInstantScreenCapture} />
				</div>
			</div>
		);
	}

	return (
		<div className="flex items-center gap-1 shrink-0">
			<DenteButton type="button" variant="secondary" size="sm" className={activeTool === "pan" ? activeToolClass : ""} onClick={() => onSelectTool("pan")} title="Рука (Pan)" leftIcon={<Hand size={15} />} />
			<DenteButton type="button" variant="secondary" size="sm" className={activeTool === "ruler" ? activeToolClass : ""} onClick={() => onSelectTool("ruler")} title="Линейка (мм)" leftIcon={<Ruler size={15} />} />
			<DenteButton type="button" variant="secondary" size="sm" className={activeTool === "angle" ? activeToolClass : ""} onClick={() => { onSelectTool("angle"); showToast("Инструмент угла: выберите вершину и две точки", "info"); }} title="Угол (°)" leftIcon={<Triangle size={15} />} />
			<DenteButton type="button" variant="secondary" size="sm" className={activeTool === "root_canal_tracer" ? activeToolClass : ""} onClick={() => onSelectTool("root_canal_tracer")} title="Трассировка канала" leftIcon={<PenTool size={15} />} />
			<DenteButton type="button" variant="secondary" size="sm" onClick={() => onInstantScreenCapture(true)} title="Снимок экрана в буфер" leftIcon={<Camera size={15} />} />
			<DenteButton type="button" variant="secondary" size="sm" data-testid="btn-dicom-hu-profile" id="btn-ez3d-hu-profile" onClick={onOpenHuProfile} title="Плотность HU" leftIcon={<Activity size={14} className="text-[var(--primary-text)]" />}>
				Плотность HU
			</DenteButton>
			<div className="relative" ref={measureMenuRef}>
				<DenteButton type="button" variant="secondary" size="sm" data-testid="btn-dicom-measurement-dropdown" id="btn-ez3d-measurement-dropdown" onClick={onToggleMeasureMenu} rightIcon={<ChevronDown size={12} />}>
					Измерение
				</DenteButton>
				<DicomMeasureDropdown isOpen={isMeasureMenuOpen} onClose={onCloseMeasureMenu} onSelectTool={onSelectTool} onOpenHuProfile={onOpenHuProfile} onInstantScreenCapture={onInstantScreenCapture} />
			</div>
		</div>
	);
};
