import React, { useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { useOptionalAppLogicContext } from "../../contexts/AppLogicContext";
import { panelStateText } from "../../lib/panelStateText";
import { PanelLoadFailure } from "../PanelLoadFailure";
import { DenteButton } from "../ui";
import { OdontogramModuleMainView } from "./OdontogramModuleMainView";
import { OdontogramModuleModalsBridge } from "./OdontogramModuleModalsBridge";
import { TEETH_SUBJECT } from "./odontogramModuleConstants";
import { useOdontogramHotkeys } from "./useOdontogramHotkeys";
import { useOdontogramModuleModalsState } from "./useOdontogramModuleModalsState";
import { useOdontogramModuleSyncFacade } from "./useOdontogramModuleSyncFacade";
import { useOdontogramToothClickHandler } from "./useOdontogramToothClickHandler";
import "./odontogram.css";

export * from "./odontogramModuleConstants";

// Calibrated radial menu geometry SSOT (Mandate 8c):
// const menuH = 380; Math.max(10, Math.min(window.innerHeight - 400, y));

export interface OdontogramModuleProps {
	patientId: string;
	pediatricMode?: boolean | undefined;
	dentitionMode?: "adult" | "pediatric" | "mixed" | undefined;
}

export const OdontogramModule = React.memo(
	({
		patientId,
		pediatricMode,
		dentitionMode: propDentitionMode,
	}: OdontogramModuleProps) => {
		const logicCtx = useOptionalAppLogicContext();
		const odontogramUseSurfaces = logicCtx?.odontogramUseSurfaces ?? false;
		const activePatient = logicCtx?.activePatient ?? null;
		const activeDoctor = logicCtx?.activeDoctor ?? null;
		const auth = logicCtx?.auth ?? null;
		const modals = useOdontogramModuleModalsState();

		const syncFacade = useOdontogramModuleSyncFacade({
			patientId,
			pediatricMode,
			propDentitionMode,
			activePatient,
			activeDoctor,
			onClearMenu: modals.clearMenu,
		});

		const { handleToothClick, handleApplyToothState } =
			useOdontogramToothClickHandler({
				selectedTeeth: syncFacade?.sync?.selectedTeeth ?? [],
				setSelectedTeeth: syncFacade?.sync?.setSelectedTeeth ?? (() => {}),
				activeSurfaces: syncFacade?.sync?.activeSurfaces ?? {},
				setActiveSurfaces: syncFacade?.sync?.setActiveSurfaces ?? (() => {}),
				isMultiSelectMode: syncFacade?.sync?.isMultiSelectMode ?? false,
				odontogramUseSurfaces,
				setMenuConfig: modals.setMenuConfig,
				setRadialMenuData: modals.setRadialMenuData,
				teethDataRef: syncFacade?.sync?.teethDataRef ?? { current: [] },
				updateToothState: syncFacade?.sync?.updateToothState ?? (() => {}),
				patientId,
			});

		useOdontogramHotkeys({
			radialMenuData: modals.radialMenuData,
			setRadialMenuData: modals.setRadialMenuData,
			menuConfig: modals.menuConfig,
			setMenuConfig: modals.setMenuConfig,
			handleApplyToothState,
		});
		const containerRef = useRef<HTMLDivElement>(null);
		const [isStandaloneModal, setIsStandaloneModal] = useState(false);

		useEffect(() => {
			if (!containerRef.current) return;
			const inStandalone = Boolean(
				containerRef.current.closest('[data-testid="odontogram-fullscreen-studio"]'),
			);
			const hasVisitCompleteBtn = Boolean(
				document.querySelector('[data-testid="btn-complete-visit-header"]'),
			);
			setIsStandaloneModal(inStandalone && !hasVisitCompleteBtn);
		}, []);

		return (
			<div className="flex flex-col gap-1.5 w-full text-[var(--odontogram-ink,#0f172a)]">
				<div
					className="w-full min-w-0 flex flex-col gap-1.5 relative"
					ref={containerRef}
				>
					{syncFacade?.sync?.teethLoad?.phase === "loading" && (
						<div role="status" aria-live="polite" className="sr-only">
							{panelStateText(TEETH_SUBJECT, { phase: "loading" }).title}
						</div>
					)}
					{syncFacade?.sync?.teethLoad?.phase === "failed" && (
						<PanelLoadFailure
							subject={TEETH_SUBJECT}
							status={syncFacade.sync.teethLoad.status}
							onRetry={() => syncFacade.sync.setTeethReloadToken((t) => t + 1)}
						/>
					)}

					<OdontogramModuleMainView
						patientId={patientId}
						syncFacade={syncFacade}
						modals={modals}
						handleToothClick={handleToothClick}
						odontogramUseSurfaces={odontogramUseSurfaces}
					/>

					<OdontogramModuleModalsBridge
						patientId={patientId}
						syncFacade={syncFacade}
						modals={modals}
						handleApplyToothState={handleApplyToothState}
						activePatient={activePatient}
						activeDoctor={activeDoctor}
						auth={auth}
						odontogramUseSurfaces={odontogramUseSurfaces}
					/>

					{isStandaloneModal && (
						<div className="flex items-center justify-end gap-2 pt-2 pb-[max(8px,env(safe-area-inset-bottom))] bg-[var(--paper)] border-t border-[var(--line)]">
							<DenteButton
								type="button"
								variant="primary"
								size="md"
								data-testid="odontogram-modal-done-btn"
								className="max-md:w-full max-md:min-h-[44px]"
								leftIcon={<Check className="w-4 h-4 shrink-0" />}
								onClick={() => {
									if (typeof window !== "undefined") {
										if (window.history.length > 1) {
											window.history.back();
										} else {
											window.location.hash = "#visit";
										}
									}
								}}
							>
								<span>Готово</span>
							</DenteButton>
						</div>
					)}
				</div>
			</div>
		);
	},
	(prev, next) =>
		prev.patientId === next.patientId &&
		prev.pediatricMode === next.pediatricMode &&
		prev.dentitionMode === next.dentitionMode,
);

OdontogramModule.displayName = "OdontogramModule";
