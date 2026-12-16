import React from "react";
import { Activity, Scan } from "lucide-react";
import { ToothMolar, DentalSyringe, ToothDeciduous } from "../../icons/DentalIcons";
import type { WarmAccordionSection } from "./toothDrawerTypes";
import { DenteButton } from "../../ui";

interface ToothDrawerQuickTabsProps {
	activeSection: WarmAccordionSection;
	setActiveSection: (section: WarmAccordionSection) => void;
	isPediatricTooth: boolean;
}

export const ToothDrawerQuickTabs: React.FC<ToothDrawerQuickTabsProps> = ({
	activeSection,
	setActiveSection,
	isPediatricTooth,
}) => {
	return (
		<nav className="dente-drawer-quick-tabs" aria-label="Разделы клинического контекста">
			{isPediatricTooth && (
				<DenteButton
					variant={activeSection === "pediatric" ? "primary" : "secondary"}
					size="sm"
					onClick={() => setActiveSection("pediatric")}
					className={`dente-quick-tab-btn pediatric ${activeSection === "pediatric" ? "active" : ""}`}
					data-testid="tooth-quick-tab-pediatric"
					leftIcon={<ToothDeciduous size={14} />}
				>
					1. Детский прием
				</DenteButton>
			)}

			<DenteButton
				variant={activeSection === "surfaces_endo" ? "primary" : "secondary"}
				size="sm"
				onClick={() => setActiveSection("surfaces_endo")}
				className={`dente-quick-tab-btn ${activeSection === "surfaces_endo" ? "active" : ""}`}
				leftIcon={<ToothMolar size={14} />}
			>
				{isPediatricTooth ? "2. MOD и поверхности" : "1. MOD и каналы"}
			</DenteButton>

			<DenteButton
				variant={activeSection === "anesthesia" ? "primary" : "secondary"}
				size="sm"
				onClick={() => setActiveSection("anesthesia")}
				className={`dente-quick-tab-btn ${activeSection === "anesthesia" ? "active" : ""}`}
				leftIcon={<DentalSyringe size={14} />}
			>
				{isPediatricTooth ? "3. Анестезия" : "2. Анестезия"}
			</DenteButton>

			<DenteButton
				variant={activeSection === "rvg_xray" ? "primary" : "secondary"}
				size="sm"
				onClick={() => setActiveSection("rvg_xray")}
				className={`dente-quick-tab-btn ${activeSection === "rvg_xray" ? "active" : ""}`}
				leftIcon={<Scan size={14} />}
			>
				{isPediatricTooth ? "4. Снимок RVG" : "3. Снимок RVG"}
			</DenteButton>

			<DenteButton
				variant={activeSection === "perio" ? "primary" : "secondary"}
				size="sm"
				onClick={() => setActiveSection("perio")}
				className={`dente-quick-tab-btn ${activeSection === "perio" ? "active" : ""}`}
				data-testid="tooth-quick-tab-perio"
				leftIcon={<Activity size={14} />}
			>
				{isPediatricTooth ? "5. Пародонт" : "4. Пародонт"}
			</DenteButton>
		</nav>
	);
};
