import React from "react";
import { DenteButton } from "../../ui/index.js";
import type { ProfessionalA4DocumentTab } from "./types";

export interface ProfessionalA4TabsProps {
	activeTab: ProfessionalA4DocumentTab;
	onTabChange?: ((tab: ProfessionalA4DocumentTab) => void) | undefined;
	isInformedConsentTab: boolean;
}

export function ProfessionalA4Tabs({
	activeTab,
	onTabChange,
	isInformedConsentTab,
}: ProfessionalA4TabsProps): React.JSX.Element {
	const tabs: readonly {
		readonly id: ProfessionalA4DocumentTab;
		readonly active: boolean;
		readonly label: string;
		readonly testId: string;
		readonly title: string;
	}[] = [
		{ id: "contract", active: activeTab === "contract", label: "1. Договор (3 л.)", testId: "a4-tab-contract", title: "1. Договор на оказание платных медицинских услуг [3 листа]" },
		{ id: "act", active: activeTab === "act", label: "2. Акт (1 л.)", testId: "a4-tab-act", title: "2. Акт сдачи-приёмки оказанных медицинских услуг [1 лист]" },
		{ id: "treatment_plan", active: activeTab === "treatment_plan", label: "3. План (2 л.)", testId: "a4-tab-treatment-plan", title: "3. План комплексного лечения и финансовая смета [2 листа]" },
		{ id: "informed_consent", active: isInformedConsentTab, label: "4. ИДС (2 л.)", testId: "a4-tab-consent-1051n", title: "4. Информированное добровольное согласие на лечение [2 листа]" },
		{ id: "personal_data", active: activeTab === "personal_data", label: "5. ПДн (1 л.)", testId: "a4-tab-personal-data", title: "5. Согласие на обработку персональных данных [1 лист]" },
		{ id: "medical_card", active: activeTab === "medical_card", label: "6. Медкарта (2 л.)", testId: "a4-tab-medical-card", title: "6. Медицинская карта стоматологического пациента [2 листа]" },
	];

	return (
		<div className="pro-a4-tab-selector dente-segmented-bar" role="tablist">
			{tabs.map((tab) => (
				<DenteButton
					key={tab.id}
					type="button"
					role="tab"
					variant="ghost"
					size="sm"
					aria-selected={tab.active}
					className={`pro-a4-tab-btn ${tab.active ? "active bg-[var(--paper)] shadow-xs text-[var(--ink)] font-semibold" : "text-[var(--ink-muted)]"}`}
					onClick={() => onTabChange?.(tab.id)}
					data-testid={tab.testId}
					title={tab.title}
				>
					{tab.label}
				</DenteButton>
			))}
		</div>
	);
}
