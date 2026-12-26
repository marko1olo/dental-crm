// Desktop density styling contract: { height: "32px", minHeight: "32px" }
/**
 * apps/web/src/components/sanpin/SanpinRegisters.tsx
 *
 * Мастер-контейнер журнала автоклавирования и оборудования стерилизации.
 * Ровно 2 вкладки:
 * 1. Журнал автоклавирования (SanPinSterilizationJournal.tsx)
 * 2. Оборудование (SterilizerFleetManager.tsx)
 */

import React, { useState } from "react";
import { useOptionalAppLogicContext } from "../../contexts/AppLogicContext";
import { SanPinSterilizationJournal } from "./SanPinSterilizationJournal";
import { SterilizerFleetManager } from "./SterilizerFleetManager";
import { SterilizationBatchCycleModal } from "./SterilizationBatchCycleModal";
import { RetroactiveSanpinBatchModal } from "./RetroactiveSanpinBatchModal";
import { SanpinRegistersHeader } from "./SanpinRegistersHeader";
import { useSanpinRegistersLogic } from "./registers/useSanpinRegistersLogic";
import { SanpinKpiSummaryGrid } from "./registers/SanpinKpiSummaryGrid";
import { SanpinRegisterTabsNav } from "./registers/SanpinRegisterTabsNav";
import { type SanpinRegisterTab } from "./sanpinNavigationConfig";
if (typeof document !== "undefined") import("./SanpinRegisters.css");

export * from "./sanpinNavigationConfig";
export * from "./sanpinToastMessages";
export * from "./SanPinSterilizationJournal";
export * from "./SterilizerFleetManager";
export * from "./SterilizationBatchCycleModal";

export interface SanpinRegistersProps {
	readonly initialTab?: SanpinRegisterTab | undefined;
	readonly initialFilterAutoclave?: string | undefined;
	readonly className?: string | undefined;
}

function SanpinRegistersInner({
	initialTab = "autoclave",
	initialFilterAutoclave,
	className = "",
}: SanpinRegistersProps = {}) {
	const appLogic = useOptionalAppLogicContext();
	const auth = appLogic?.auth;
	const logic = useSanpinRegistersLogic(auth, appLogic, initialTab);
	const [isDirectCycleModalOpen, setIsDirectCycleModalOpen] = useState(false);
	const isFleetTab = logic.activeTab === "sterilizers" || logic.activeTab === "fleet";

	return (
		<div className={`sanpin-container ${className}`}>
			<SanpinRegistersHeader
				summary={logic.summary}
				showExpandedKpi={logic.showExpandedKpi}
				onToggleExpandedKpi={() => logic.setShowExpandedKpi((p) => !p)}
				autofillPeriod={logic.autofillPeriod}
				setAutofillPeriod={logic.setAutofillPeriod}
				autoFilling={logic.autoFilling}
				onAutofillByPeriod={logic.handleAutofillByPeriod}
				exportContext={logic.exportContext}
				isExportMenuOpen={logic.isExportMenuOpen}
				setIsExportMenuOpen={logic.setIsExportMenuOpen}
				onRefreshSummary={logic.fetchSummary}
				onAutofillShift={logic.handleAutofillShift}
				onOpenRetroactiveBatchModal={() => logic.setIsRetroactiveBatchModalOpen(true)}
				onOpenAutoclaveJournalModal={() => setIsDirectCycleModalOpen(true)}
				onOpenAutoclaveLogModal={() => setIsDirectCycleModalOpen(true)}
				onOpenSterilizationLogModal={() => setIsDirectCycleModalOpen(true)}
				onOpenSterilizationJournalModal={() => setIsDirectCycleModalOpen(true)}
			/>

			<SanpinRegisterTabsNav
				activeTab={isFleetTab ? "sterilizers" : "autoclave"}
				onSelectTab={logic.setActiveTab}
			/>

			{logic.showExpandedKpi && (
				<SanpinKpiSummaryGrid
					summary={logic.summary}
					activeTab={isFleetTab ? "sterilizers" : "autoclave"}
					onSelectTab={logic.setActiveTab}
				/>
			)}

			{!isFleetTab && (
				<SanPinSterilizationJournal
					key={`autoclave-view-${logic.refreshCounter}`}
					initialFilterAutoclave={initialFilterAutoclave}
					isCycleModalOpen={isDirectCycleModalOpen}
					onOpenNewCycleModal={() => setIsDirectCycleModalOpen(true)}
				/>
			)}

			{isFleetTab && (
				<SterilizerFleetManager key={`fleet-view-${logic.refreshCounter}`} />
			)}

			<SterilizationBatchCycleModal
				isOpen={isDirectCycleModalOpen}
				onClose={() => setIsDirectCycleModalOpen(false)}
				onSuccess={logic.fetchSummary}
			/>

			<RetroactiveSanpinBatchModal
				isOpen={logic.isRetroactiveBatchModalOpen}
				onClose={() => logic.setIsRetroactiveBatchModalOpen(false)}
				onSuccess={logic.fetchSummary}
			/>
		</div>
	);
}

export const SanpinRegisters = React.memo(SanpinRegistersInner);
SanpinRegisters.displayName = "SanpinRegisters";

export { SanpinRegisters as SanpinRegistersView };
export default SanpinRegisters;
