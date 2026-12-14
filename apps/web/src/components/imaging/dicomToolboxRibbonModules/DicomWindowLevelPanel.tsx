/**
 * DicomWindowLevelPanel.tsx — Панель управления окнами яркости/контраста (WW/WL)
 * Mandate 8b: строго <= 120 строк.
 */

import React from "react";
import { RotateCcw } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton.js";
import { showToast } from "../../GlobalToast.js";
import { RESET_WINDOW_PRESET } from "./dicomRibbonConstants.js";
import type { DicomWindowLevelPanelProps } from "./types.js";
import { DicomWindowLevelSliders } from "./DicomWindowLevelSliders.js";
import { DicomWindowLevelFilters } from "./DicomWindowLevelFilters.js";

export const DicomWindowLevelPanel: React.FC<DicomWindowLevelPanelProps> = ({
	panelRef,
	viewportState,
	onViewportChange,
}) => {
	const handleReset = () => {
		onViewportChange(RESET_WINDOW_PRESET);
		showToast("Окна сброшены к стандартным значениям", "info");
	};

	return (
		<div
			ref={panelRef}
			id="dicom-window-management-dock"
			style={{
				position: "absolute",
				top: "42px",
				left: "12px",
				width: "270px",
				backgroundColor: "var(--paper-strong)",
				border: "1px solid var(--line)",
				borderRadius: "8px",
				boxShadow: "0 15px 35px rgba(0,0,0,0.45)",
				zIndex: 50,
				padding: "10px",
				color: "var(--ink)",
				fontSize: "12px",
			}}
		>
			<div
				style={{
					display: "flex",
					alignItems: "center",
					justifyContent: "space-between",
					borderBottom: "1px solid var(--line)",
					paddingBottom: "6px",
					marginBottom: "8px",
				}}
			>
				<span style={{ fontWeight: 700, color: "var(--ink)" }}>
					Управление окнами
				</span>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={handleReset}
					title="Сброс окна"
					aria-label="Сброс окна"
					leftIcon={<RotateCcw size={12} />}
				/>
			</div>

			<DicomWindowLevelSliders
				windowWidth={viewportState.windowWidth}
				windowCenter={viewportState.windowCenter}
				onViewportChange={onViewportChange}
			/>

			<DicomWindowLevelFilters
				viewportState={viewportState}
				onViewportChange={onViewportChange}
			/>
		</div>
	);
};
