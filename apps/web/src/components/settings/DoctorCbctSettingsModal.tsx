/**
 * apps/web/src/components/settings/DoctorCbctSettingsModal.tsx
 *
 * Lightweight interactive CBCT parameter tuner modal for doctor personal defaults.
 * Layer 5: Canonical Facade & Orchestrator strictly <= 80 lines following Mandate 8b.
 */

import React from "react";
import {
	CANONICAL_CBCT_SETTINGS,
	type DoctorCbctDefaultSettings,
} from "../radiology/cbctLutMath";
import { DenteBadge, ResponsiveModalSurface } from "../ui";
import { DoctorCbctModalFooter } from "./cbct/DoctorCbctModalFooter";
import { DoctorCbctPreviewCanvas } from "./cbct/DoctorCbctPreviewCanvas";
import { DoctorCbctSlidersColumn } from "./cbct/DoctorCbctSlidersColumn";
import { useDoctorCbctModalState } from "./cbct/useDoctorCbctModalState";
import "../radiology/tuner/cbctTunerStyles.css";

export interface DoctorCbctSettingsModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly onSaved?: (settings: DoctorCbctDefaultSettings) => void;
}

export function DoctorCbctSettingsModal({ isOpen, onClose, onSaved }: DoctorCbctSettingsModalProps) {
	const s = useDoctorCbctModalState(isOpen, onClose, onSaved);

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Интерактивный тюнер КЛКТ"
			subtitle="Калибровка резкости и контраста срезов для всех КТ-исследований клиники"
			size="xl"
			testId="doctor-cbct-settings-modal"
			headerActions={
				<DenteBadge tone={s.isCanonical ? "success" : "accent"}>
					{s.isCanonical
						? `Канон (${CANONICAL_CBCT_SETTINGS.windowWidth}/${CANONICAL_CBCT_SETTINGS.windowLevel})`
						: "Личный профиль"}
				</DenteBadge>
			}
			footer={
				<DoctorCbctModalFooter
					onResetCanonical={s.handleResetCanonical}
					onClose={onClose}
					onSaveDefaults={s.handleSaveDefaults}
				/>
			}
		>
			<div
				className="p-4 sm:p-5 rounded-xl bg-[var(--palette-graphite-950)] text-[var(--palette-graphite-100)] border border-[rgba(150,180,172,0.28)] grid grid-cols-1 lg:grid-cols-12 gap-5 cbct-dark-cockpit"
				data-cbct-cockpit="true"
				data-theme="dark"
				style={{ colorScheme: "dark" }}
			>
				<DoctorCbctPreviewCanvas
					previewTab={s.previewTab}
					onSelectTab={s.setPreviewTab}
					volume={s.volume}
					isLoading={s.isLoading}
					loadStatus={s.loadStatus}
					axialCanvasRef={s.axialCanvasRef}
					panoCanvasRef={s.panoCanvasRef}
					onAxialWheel={s.handleAxialWheel}
					sliceZIndex={s.sliceZIndex}
					onSliceZChange={s.setSliceZIndex}
					mprThicknessMm={s.mprThicknessMm}
					panoThicknessMm={s.panoThicknessMm}
					onApplyPreset={(ww, wl, g, air) => {
						s.setWindowWidth(ww);
						s.setWindowLevel(wl);
						s.setGamma(g);
						s.setAirCutoffHU(air);
					}}
				/>
				<DoctorCbctSlidersColumn
					windowWidth={s.windowWidth}
					onWindowWidthChange={s.setWindowWidth}
					windowLevel={s.windowLevel}
					onWindowLevelChange={s.setWindowLevel}
					gamma={s.gamma}
					onGammaChange={s.setGamma}
					airCutoffHU={s.airCutoffHU}
					onAirCutoffChange={s.setAirCutoffHU}
					mprThicknessMm={s.mprThicknessMm}
					onMprThicknessChange={s.setMprThicknessMm}
					panoThicknessMm={s.panoThicknessMm}
					onPanoThicknessChange={s.setPanoThicknessMm}
				/>
			</div>
		</ResponsiveModalSurface>
	);
}

export default DoctorCbctSettingsModal;
