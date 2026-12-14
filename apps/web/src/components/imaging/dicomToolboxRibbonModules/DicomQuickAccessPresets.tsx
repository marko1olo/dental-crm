/**
 * DicomQuickAccessPresets.tsx — Пресеты контрастности и панели окон W/L и обрезки
 * Mandate 8b: строго <= 120 строк.
 */

import React from "react";
import { Contrast, Crop, Sliders } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton.js";
import { DenteSelect } from "../../ui/DenteSelect.js";
import { showToast } from "../../GlobalToast.js";
import { BONE_PRESET, DENTIN_PRESET, ENAMEL_PRESET, RESET_WINDOW_PRESET, SOFT_TISSUE_PRESET } from "./dicomRibbonConstants.js";
import type { DicomViewportExtended } from "./types.js";

interface DicomQuickAccessPresetsProps {
	layout?: "dock" | "ribbon" | undefined;
	viewportState: DicomViewportExtended;
	onViewportChange: (delta: Partial<DicomViewportExtended>) => void;
	isWindowPanelOpen: boolean;
	onToggleWindowPanel: () => void;
	isClippingPanelOpen: boolean;
	onToggleClippingPanel: () => void;
	isClippingApplied: boolean;
}

export const DicomQuickAccessPresets: React.FC<DicomQuickAccessPresetsProps> = ({
	layout = "ribbon",
	viewportState, onViewportChange, isWindowPanelOpen, onToggleWindowPanel,
	isClippingPanelOpen, onToggleClippingPanel, isClippingApplied,
}) => {
	const isBone = viewportState.windowWidth === 2000 && viewportState.windowCenter === 500 && !viewportState.invert;
	const isEnamel = viewportState.windowWidth === 4000 && viewportState.windowCenter === 1500 && !viewportState.invert;
	const isDentin = viewportState.windowWidth === 1500 && viewportState.windowCenter === 300 && !viewportState.invert;
	const isSoftTissue = viewportState.windowWidth === 400 && viewportState.windowCenter === 40 && !viewportState.invert;

	const currentPreset = isBone
		? "bone"
		: isSoftTissue
			? "soft"
			: isEnamel
				? "enamel"
				: isDentin
					? "dentin"
					: "default";

	const handlePresetChange = (val: string) => {
		if (val === "bone") {
			onViewportChange(BONE_PRESET);
			showToast("Пресет «Кость»: WW 2000 / WL 500", "info");
		} else if (val === "soft") {
			onViewportChange(SOFT_TISSUE_PRESET);
			showToast("Пресет «Ткани»: WW 400 / WL 40", "info");
		} else if (val === "enamel") {
			onViewportChange(ENAMEL_PRESET);
			showToast("Пресет «Эмаль»: WW 4000 / WL 1500", "info");
		} else if (val === "dentin") {
			onViewportChange(DENTIN_PRESET);
			showToast("Пресет «Дентин»: WW 1500 / WL 300", "info");
		} else {
			onViewportChange(RESET_WINDOW_PRESET);
			showToast("Стандартное окно контраста", "info");
		}
	};

	const presetOptions = [
		{ value: "default", label: "Окно: Стандарт" },
		{ value: "bone", label: "Кость (2000 / 500)" },
		{ value: "soft", label: "Ткани (400 / 40)" },
		{ value: "enamel", label: "Эмаль (4000 / 1500)" },
		{ value: "dentin", label: "Дентин (1500 / 300)" },
	];

	if (layout === "dock") {
		return (
			<div className="flex flex-col gap-1.5">
				<span className="max-md:hidden text-[11px] font-semibold text-slate-400 px-1">
					Окна и обрезка
				</span>
				<div className="max-md:hidden">
					<DenteSelect
						ariaLabel="Режим окна (WW/WL)"
						value={currentPreset}
						onChange={handlePresetChange}
						options={presetOptions}
					/>
				</div>
				<DenteButton
					type="button"
					variant={viewportState.invert ? "primary" : "secondary"}
					size="sm"
					fullWidth
					data-testid="btn-preset-negative"
					onClick={() => { onViewportChange({ invert: !viewportState.invert }); showToast(viewportState.invert ? "Инверсия выключена" : "Пресет «Негатив»", "info"); }}
					title="Инверсия для трещин"
					leftIcon={<Contrast size={14} />}
				>
					<span className="max-md:hidden">Негатив</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant={isWindowPanelOpen ? "primary" : "secondary"}
					size="sm"
					fullWidth
					id="btn-dicom-window-panel"
					data-tour="mpr-presets"
					onClick={onToggleWindowPanel}
					title="Управление окнами W/L"
					leftIcon={<Sliders size={14} />}
				>
					<span className="max-md:hidden">Окна W/L</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant={isClippingApplied || isClippingPanelOpen ? "primary" : "secondary"}
					size="sm"
					fullWidth
					id="btn-dicom-clipping-panel"
					onClick={onToggleClippingPanel}
					title="Обрезка срезов (ROI)"
					leftIcon={<Crop size={14} />}
				>
					<span className="max-md:hidden">Обрезка</span>
				</DenteButton>
			</div>
		);
	}

	return (
		<div className="flex items-center gap-1.5 shrink-0 ml-1">
			<DenteSelect
				ariaLabel="Режим окна (WW/WL)"
				value={currentPreset}
				onChange={handlePresetChange}
				options={presetOptions}
			/>
			<DenteButton
				type="button"
				variant={viewportState.invert ? "primary" : "secondary"}
				size="sm"
				data-testid="btn-preset-negative"
				onClick={() => { onViewportChange({ invert: !viewportState.invert }); showToast(viewportState.invert ? "Инверсия выключена" : "Пресет «Негатив»", "info"); }}
				title="Инверсия для трещин"
			>
				Негатив
			</DenteButton>
			<DenteButton
				type="button"
				variant={isWindowPanelOpen ? "primary" : "secondary"}
				size="sm"
				id="btn-dicom-window-panel"
				data-tour="mpr-presets"
				onClick={onToggleWindowPanel}
				title="Управление окнами W/L"
				leftIcon={<Sliders size={14} />}
			>
				Окна W/L
			</DenteButton>
			<DenteButton
				type="button"
				variant={isClippingApplied || isClippingPanelOpen ? "primary" : "secondary"}
				size="sm"
				id="btn-dicom-clipping-panel"
				onClick={onToggleClippingPanel}
				title="Обрезка срезов (ROI)"
				leftIcon={<Crop size={14} />}
			>
				Обрезка
			</DenteButton>
		</div>
	);
};
