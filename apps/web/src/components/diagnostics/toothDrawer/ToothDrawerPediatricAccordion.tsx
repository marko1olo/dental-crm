import React from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { ToothDeciduous } from "../../icons/DentalIcons";
import { ToothPediatricContext } from "../ToothPediatricContext";
import type { ToothData } from "../../odontogram/ToothChart";
import type { WarmAccordionSection } from "./toothDrawerTypes";
import { DenteButton } from "../../ui";

interface ToothDrawerPediatricAccordionProps {
	toothNumber: number;
	toothData?: ToothData | undefined;
	patientName?: string | undefined;
	patientAgeYears: number;
	doctorName: string;
	activeSection: WarmAccordionSection;
	toggleSection: (section: WarmAccordionSection) => void;
	onUpdateTooth?: ((num: number, updates: Partial<ToothData>) => void) | undefined;
	onInsertToProtocol?: ((text: string) => void) | undefined;
	onOpenParentMemo?: (() => void) | undefined;
	onOpenEndo?: ((toothNumber: number) => void) | undefined;
}

export const ToothDrawerPediatricAccordion: React.FC<ToothDrawerPediatricAccordionProps> = ({
	toothNumber,
	toothData,
	patientName,
	patientAgeYears,
	doctorName,
	activeSection,
	toggleSection,
	onUpdateTooth,
	onInsertToProtocol,
	onOpenParentMemo,
	onOpenEndo,
}) => {
	const isExpanded = activeSection === "pediatric";

	return (
		<section className="dente-accordion-item">
			<DenteButton
				variant="ghost"
				size="md"
				multiline
				fullWidth
				onClick={() => toggleSection("pediatric")}
				className={`dente-accordion-trigger justify-between ${isExpanded ? "expanded" : ""}`}
			>
				<div className="flex items-center justify-between gap-2 w-full min-w-0">
					<div className="trigger-left">
						<ToothDeciduous size={16} className="text-[var(--primary-text)]" />
						<span className="trigger-title">Детский приём (Шкала Франкла и резорбция)</span>
					</div>
					<div className="trigger-right">
						<span className="trigger-summary">Психологическая адаптация</span>
						{isExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
					</div>
				</div>
			</DenteButton>

			{isExpanded && (
				<div className="dente-accordion-content animate-in">
					<ToothPediatricContext
						toothNumber={toothNumber}
						toothData={toothData}
						patientName={patientName}
						patientAgeYears={patientAgeYears}
						doctorName={doctorName}
						onUpdateTooth={(updates) => onUpdateTooth?.(toothNumber, updates)}
						onInsertToProtocol={onInsertToProtocol}
						onOpenParentMemo={onOpenParentMemo}
						onOpenEndo={onOpenEndo}
					/>
				</div>
			)}
		</section>
	);
};
