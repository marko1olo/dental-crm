import React, { useMemo, useRef } from "react";
import {
	shallowEqualAppLogicSlice,
	useOptionalAppLogicSelector,
} from "../../contexts/AppLogicContext";
import { panelStateText } from "../../lib/panelStateText";
import { useEffectiveClinicTimezone } from "../../lib/effectiveClinicTimezone";
import { PanelLoadFailure } from "../PanelLoadFailure";
import { OdontogramModuleMainView } from "./OdontogramModuleMainView";
import { OdontogramModuleModalsBridge } from "./OdontogramModuleModalsBridge";
import { TEETH_SUBJECT } from "./odontogramModuleConstants";
import type { ToothData } from "./ToothChart";
import { useOdontogramHotkeys } from "./useOdontogramHotkeys";
import { useOdontogramModuleModalsState } from "./useOdontogramModuleModalsState";
import { useOdontogramModuleSyncFacade } from "./useOdontogramModuleSyncFacade";
import { useOdontogramToothClickHandler } from "./useOdontogramToothClickHandler";
import "./odontogram.css";

export * from "./odontogramModuleConstants";

const EMPTY_SELECTED_TEETH: number[] = [];
const EMPTY_ACTIVE_SURFACES: Record<number, string[]> = {};
const NOOP = (): void => {};

// Calibrated radial menu geometry SSOT (Mandate 8c):
// const menuH = 380; Math.max(10, Math.min(window.innerHeight - 400, y));

export interface OdontogramModuleProps {
	patientId: string;
	pediatricMode?: boolean | undefined;
	dentitionMode?: "adult" | "pediatric" | "mixed" | undefined;
	initialSelectedTooth?: number | undefined;
}

export const OdontogramModule = React.memo(
	({
		patientId,
		pediatricMode,
		dentitionMode: propDentitionMode,
		initialSelectedTooth,
	}: OdontogramModuleProps) => {
		const {
			odontogramUseSurfaces,
			activePatient,
			activeDoctor,
			auth,
			clinicProfile,
			activeVisitId,
		} = useOptionalAppLogicSelector(
			(ctx) => ({
				odontogramUseSurfaces: ctx?.odontogramUseSurfaces ?? false,
				activePatient: ctx?.activePatient ?? null,
				activeDoctor: ctx?.activeDoctor ?? null,
				auth: ctx?.auth ?? null,
				clinicProfile: ctx?.dashboard?.clinicSettings?.profile ?? null,
				activeVisitId: ctx?.dashboard?.activeVisit?.id ?? undefined,
			}),
			shallowEqualAppLogicSlice,
		);
		const effectiveClinicTimezone = useEffectiveClinicTimezone();
		const odontogramPrintClinic = useMemo(
			() =>
				clinicProfile
					? {
							clinicName: clinicProfile.clinicName,
							legalName: clinicProfile.legalName,
							medicalLicenseNumber: clinicProfile.medicalLicenseNumber,
							medicalLicenseIssuedAt: clinicProfile.medicalLicenseIssuedAt,
							address: clinicProfile.address,
							phone: clinicProfile.phone,
							website: clinicProfile.website,
							timezone: effectiveClinicTimezone,
						}
					: null,
			[clinicProfile, effectiveClinicTimezone],
		);
		const modals = useOdontogramModuleModalsState();
		const fallbackTeethDataRef = useRef<ToothData[]>([]);

		const syncFacade = useOdontogramModuleSyncFacade({
			patientId,
			pediatricMode,
			propDentitionMode,
			initialSelectedTooth,
			activePatient,
			activeDoctor,
			onClearMenu: modals.clearMenu,
		});

		const { handleToothClick, handleApplyToothState } =
			useOdontogramToothClickHandler({
				selectedTeeth: syncFacade?.sync?.selectedTeeth ?? EMPTY_SELECTED_TEETH,
				setSelectedTeeth: syncFacade?.sync?.setSelectedTeeth ?? NOOP,
				activeSurfaces: syncFacade?.sync?.activeSurfaces ?? EMPTY_ACTIVE_SURFACES,
				setActiveSurfaces: syncFacade?.sync?.setActiveSurfaces ?? NOOP,
				isMultiSelectMode: syncFacade?.sync?.isMultiSelectMode ?? false,
				odontogramUseSurfaces,
				setMenuConfig: modals.setMenuConfig,
				setRadialMenuData: modals.setRadialMenuData,
				teethDataRef: syncFacade?.sync?.teethDataRef ?? fallbackTeethDataRef,
				updateToothState: syncFacade?.sync?.updateToothState ?? NOOP,
				patientId,
				catalog: syncFacade?.clinicServiceCatalog,
			});

		useOdontogramHotkeys({
			radialMenuData: modals.radialMenuData,
			setRadialMenuData: modals.setRadialMenuData,
			menuConfig: modals.menuConfig,
			setMenuConfig: modals.setMenuConfig,
			handleApplyToothState,
		});

		return (
			<div className="flex flex-col gap-1.5 w-full text-[var(--odontogram-ink,var(--ink))]">
				<div className="w-full min-w-0 flex flex-col gap-1.5 relative">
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
						organizationId={auth?.organizationId ?? clinicProfile?.organizationId ?? undefined}
						visitId={activeVisitId}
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
						clinic={odontogramPrintClinic}
						clinicTimezone={effectiveClinicTimezone}
					/>
				</div>
			</div>
		);
	},
	(prev, next) =>
		prev.patientId === next.patientId &&
		prev.pediatricMode === next.pediatricMode &&
		prev.dentitionMode === next.dentitionMode &&
		prev.initialSelectedTooth === next.initialSelectedTooth,
);

OdontogramModule.displayName = "OdontogramModule";
