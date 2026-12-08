/**
 * CbctRightSidebar.tsx — Правая панель клинических параметров, анатомии и имплантации (Мандат 8b <= 120 строк).
 */

import React, { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import type { CbctRightSidebarProps } from "./sidebar/CbctSidebarTypes";
import { CbctSidebarToothSelector } from "./sidebar/CbctSidebarToothSelector";
import { CbctSidebarRidgeCaliperPanel } from "./sidebar/CbctSidebarRidgeCaliperPanel";
import { CbctSidebarImplantSafetyPanel } from "./sidebar/CbctSidebarImplantSafetyPanel";
import { CbctSidebarImplantSelector } from "./sidebar/CbctSidebarImplantSelector";
import { CbctSidebarExportButtons } from "./sidebar/CbctSidebarExportButtons";
import { CbctInitialScoutPanel } from "./sidebar/CbctInitialScoutPanel";
import { CbctNerveSidebarSection } from "./CbctNerveSidebarSection";
import { MobileBottomSheet } from "../../mobile/MobileBottomSheet";
import { DenteButton } from "../../ui";

export type { CbctRightSidebarProps } from "./sidebar/CbctSidebarTypes";

export const CbctRightSidebar: React.FC<CbctRightSidebarProps> = (props) => {
	const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
		typeof window !== "undefined" ? window.innerWidth < 768 : false,
	);

	useEffect(() => {
		if (typeof window === "undefined") return;
		const onResize = () => setIsMobileViewport(window.innerWidth < 768);
		window.addEventListener("resize", onResize);
		return () => window.removeEventListener("resize", onResize);
	}, []);

	const {
		isSidebarOpen,
		setIsSidebarOpen,
		volume,
		activeCrossSection,
		studyId,
		patientId,
		archCurve,
		jawType,
		onApplyArchCurve,
		handleSelectTooth,
		activeCaliper,
		ridgeHeightMm,
		ridgeWidthMm,
		nerveAuditResult,
		displayBoneClass,
		displayMeanHU,
		displayTorque,
		displayDrillingProtocol,
		selectedBrand,
		setSelectedBrand,
		selectedDiameterMm,
		setSelectedDiameterMm,
		selectedLengthMm,
		setSelectedLengthMm,
		nervePoints,
		setNervePoints,
		nerveTotalLengthMm,
		selectedNerveNodeIdx,
		setSelectedNerveNodeIdx,
		handleExportToEmr,
		handleExportPdfReport,
		handleExportToPlan,
		handleExportToFinance,
		handleExport300DpiSnapshot,
	} = props;

	if (!isSidebarOpen) {
		return (
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={() => setIsSidebarOpen(true)}
				className="hidden md:flex w-6 min-w-[24px] h-auto px-0 rounded-none bg-[var(--paper-strong)] border-l border-[var(--line)] hover:bg-[var(--paper-soft)] text-[var(--ink-muted)] hover:text-[var(--ink)] z-20"
				title="Открыть боковую панель"
			>
				<ChevronRight className="w-4 h-4 rotate-180" />
			</DenteButton>
		);
	}

	const sidebarBody = (
		<div className="flex flex-col gap-3">
			<CbctInitialScoutPanel
				volume={volume}
				studyId={studyId}
				patientId={patientId}
				archCurve={archCurve}
				jawType={jawType}
				activeToothFdi={activeCrossSection?.nearestToothFdi ?? undefined}
				onApplyArchCurve={onApplyArchCurve}
				onSelectTooth={handleSelectTooth}
				isPrimaryAction={isMobileViewport}
			/>

			<CbctSidebarToothSelector
				onSelectTooth={handleSelectTooth}
				activeToothFdi={activeCrossSection?.nearestToothFdi ?? undefined}
			/>

			<CbctSidebarRidgeCaliperPanel
				activeCaliper={activeCaliper}
				ridgeHeightMm={ridgeHeightMm}
				ridgeWidthMm={ridgeWidthMm}
			/>

			<CbctSidebarImplantSafetyPanel
				nerveAuditResult={nerveAuditResult}
				displayBoneClass={displayBoneClass}
				displayMeanHU={displayMeanHU}
				displayTorque={displayTorque}
				displayDrillingProtocol={displayDrillingProtocol}
			/>

			<CbctSidebarImplantSelector
				selectedBrand={selectedBrand}
				setSelectedBrand={setSelectedBrand}
				selectedDiameterMm={selectedDiameterMm}
				setSelectedDiameterMm={setSelectedDiameterMm}
				selectedLengthMm={selectedLengthMm}
				setSelectedLengthMm={setSelectedLengthMm}
			/>

			<CbctNerveSidebarSection
				nervePoints={nervePoints}
				setNervePoints={setNervePoints}
				nerveTotalLengthMm={nerveTotalLengthMm}
				selectedNerveNodeIdx={selectedNerveNodeIdx}
				setSelectedNerveNodeIdx={setSelectedNerveNodeIdx}
			/>

			<CbctSidebarExportButtons
				handleExportToEmr={handleExportToEmr}
				handleExportPdfReport={handleExportPdfReport}
				handleExportToPlan={handleExportToPlan}
				handleExportToFinance={handleExportToFinance}
				handleExport300DpiSnapshot={handleExport300DpiSnapshot}
			/>
		</div>
	);

	if (isMobileViewport) {
		return (
			<MobileBottomSheet
				isOpen={isSidebarOpen}
				onClose={() => setIsSidebarOpen(false)}
				title="Первичный разбор и анализ КЛКТ"
				testId="cbct-mobile-analysis-sheet"
			>
				{sidebarBody}
			</MobileBottomSheet>
		);
	}

	return (
		<aside className="hidden md:flex w-72 bg-[var(--paper-strong)] border-l border-[var(--line)] flex-col p-3 gap-3 overflow-y-auto select-none flex-shrink-0 z-20">
			<div className="flex items-center justify-between">
				<h3 className="text-xs font-semibold text-[var(--ink)]">
					Клинический анализ
				</h3>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => setIsSidebarOpen(false)}
					className="h-auto p-1 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper-soft)]"
					title="Свернуть"
				>
					<ChevronRight className="w-4 h-4" />
				</DenteButton>
			</div>

			{sidebarBody}
		</aside>
	);
};
