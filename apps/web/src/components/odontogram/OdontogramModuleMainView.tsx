import type React from "react";
import { useCallback } from "react";
import { OdontogramViewContainer } from "./OdontogramViewContainer";
import type { useOdontogramModuleModalsState } from "./useOdontogramModuleModalsState";
import type { useOdontogramModuleSyncFacade } from "./useOdontogramModuleSyncFacade";

export interface OdontogramModuleMainViewProps {
	readonly patientId: string;
	readonly organizationId?: string | undefined;
	readonly visitId?: string | undefined;
	readonly syncFacade: ReturnType<typeof useOdontogramModuleSyncFacade>;
	readonly modals: ReturnType<typeof useOdontogramModuleModalsState>;
	readonly handleToothClick: (
		arg1: number | React.MouseEvent,
		arg2?: DOMRect | number,
		surface?: string,
	) => void;
	readonly odontogramUseSurfaces?: boolean | undefined;
}

export const OdontogramModuleMainView: React.FC<
	OdontogramModuleMainViewProps
> = ({
	patientId,
	organizationId,
	visitId,
	syncFacade,
	modals,
	handleToothClick,
	odontogramUseSurfaces,
}) => {
	const sync = syncFacade?.sync;
	const {
		setIsVoiceOpen,
		setIsPediatricModalOpen,
		setIsPerioOpen,
		setIsEstimatorOpen,
		setMenuConfig,
		setFastCheckoutMethod,
		setIsFastCheckoutOpen,
	} = modals;
	const setIsMultiSelectMode = sync?.setIsMultiSelectMode;
	const setSelectedTeeth = sync?.setSelectedTeeth;

	const handleOpenVoiceDictation = useCallback(
		() => setIsVoiceOpen(true),
		[setIsVoiceOpen],
	);
	const handleOpenPediatricModal = useCallback(
		() => setIsPediatricModalOpen(true),
		[setIsPediatricModalOpen],
	);
	const handleTogglePerio = useCallback(
		() => setIsPerioOpen((p) => !p),
		[setIsPerioOpen],
	);
	const handleToggleEstimator = useCallback(
		() => setIsEstimatorOpen((e) => !e),
		[setIsEstimatorOpen],
	);
	const handleToggleMultiSelect = useCallback(
		(en: boolean) => {
			setIsMultiSelectMode?.(en);
			if (!en) setMenuConfig(null);
		},
		[setIsMultiSelectMode, setMenuConfig],
	);
	const handleSelectTeethGroup = useCallback(
		(t: number[]) => {
			setSelectedTeeth?.(t);
			setIsMultiSelectMode?.(true);
		},
		[setSelectedTeeth, setIsMultiSelectMode],
	);
	const handleOpenFastCheckout = useCallback(() => {
		setFastCheckoutMethod("sbp_qr");
		setIsFastCheckoutOpen(true);
	}, [setFastCheckoutMethod, setIsFastCheckoutOpen]);

	if (!sync) {
		return null;
	}
	const {
		safety,
		dentitionMode,
		setDentitionMode,
		isPediatricMode,
		liveGrossTotalRub,
		quickActions,
	} = syncFacade;

	return (
		<OdontogramViewContainer
			patientId={patientId}
			organizationId={organizationId}
			visitId={visitId}
			teethData={sync.teethData}
			pediatricMode={isPediatricMode}
			dentitionMode={dentitionMode}
			onDentitionModeChange={setDentitionMode}
			selectedTeeth={sync.selectedTeeth}
			onToothClick={handleToothClick}
			onMarkIntactDentition={quickActions.handleMarkAllHealthy}
			onMarkFrontalHygiene={quickActions.handleFrontalHygiene}
			onMarkWisdomTeethMissing={quickActions.handleMarkWisdomMissing}
			onQuickStateChange={sync.updateToothState}
			useSurfaces={odontogramUseSurfaces}
			onOpenVoiceDictation={handleOpenVoiceDictation}
			onOpenPediatricModal={handleOpenPediatricModal}
			onTogglePerio={handleTogglePerio}
			isPerioOpen={modals.isPerioOpen}
			onToggleEstimator={handleToggleEstimator}
			isEstimatorOpen={modals.isEstimatorOpen}
			isMultiSelectMode={sync.isMultiSelectMode}
			onToggleMultiSelect={handleToggleMultiSelect}
			onSelectTeethGroup={handleSelectTeethGroup}
			onSyncAllToDiary={quickActions.handleSyncAllToDiary}
			liveGrossTotalRub={liveGrossTotalRub}
			onOpenFastCheckout={handleOpenFastCheckout}
			allergyText={safety.allergyText}
			onOneClickLabOrder={quickActions.handleOneClickLabOrder}
			contextDrawerTooth={modals.contextDrawerTooth}
			setContextDrawerTooth={modals.setContextDrawerTooth}
		/>
	);
};
