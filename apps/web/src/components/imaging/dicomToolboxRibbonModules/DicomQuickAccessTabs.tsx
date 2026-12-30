/**
 * DicomQuickAccessTabs.tsx — Вкладки режимов отображения КТ (2D / MPR / Section / 3D / TMJ)
 * Mandate 8b: строго <= 120 строк.
 */

import React from "react";
import { DenteSegmented } from "../../ui/DenteSegmented.js";
import { DICOM_TAB_LABELS } from "./dicomRibbonConstants.js";
import type { DicomTabType } from "./types.js";

const TABS: readonly DicomTabType[] = ["2D", "MPR", "SECTION", "3D_PANO", "TMJ"] as const;

interface DicomQuickAccessTabsProps {
	activeTab: DicomTabType;
	onTabChange: (tab: DicomTabType) => void;
}

export const DicomQuickAccessTabs: React.FC<DicomQuickAccessTabsProps> = ({
	activeTab,
	onTabChange,
}) => {
	return (
		<div className="flex items-center gap-1.5 shrink-0">
			<span className="bg-[var(--primary)] text-[var(--primary-fg)] font-bold text-xs px-2.5 py-1 rounded-md tracking-wider shrink-0">
				DENTE КТ
			</span>
			<DenteSegmented
				size="sm"
				ariaLabel="Режимы КТ"
				value={activeTab}
				onChange={onTabChange}
				options={TABS.map((tab) => ({
					value: tab,
					label: DICOM_TAB_LABELS[tab],
					...(tab === "MPR"
						? { testId: "btn-dicom-switch-mpr" }
						: tab === "SECTION"
							? { testId: "btn-dicom-switch-sectioning" }
							: {}),
				}))}
			/>
		</div>
	);
};
