import React, { useState } from "react";
import type { DocumentKind } from "@dental/shared";
import { ChevronDown, Zap } from "lucide-react";
import { DenteButton } from "../../../ui/index.js";
import { DocumentQuickRoleScenarios } from "../../roleScenarios";

export interface DocumentScenariosAccordionProps {
	setIsPrimaryIntakeOpen: (open: boolean) => void;
	handleDirectPrintPrimaryIntake: () => void;
	setIsSurgicalPackageOpen: (open: boolean) => void;
	setIsClinicalVisitOpen: (open: boolean) => void;
	setIsTaxAccountingOpen: (open: boolean) => void;
	setIsSanpinRegistryOpen: (open: boolean) => void;
	setIsSickLeaveElnOpen?: ((open: boolean) => void) | undefined;
	onSelectDocumentKind?: ((kind: DocumentKind) => void) | undefined;
}

export const DocumentScenariosAccordion: React.FC<DocumentScenariosAccordionProps> = React.memo(
	function DocumentScenariosAccordion({
		setIsPrimaryIntakeOpen,
		handleDirectPrintPrimaryIntake,
		setIsSurgicalPackageOpen,
		setIsClinicalVisitOpen,
		setIsTaxAccountingOpen,
		setIsSanpinRegistryOpen,
		setIsSickLeaveElnOpen,
		onSelectDocumentKind,
	}) {
		const [isOpen, setIsOpen] = useState(false);

		return (
			<div className="document-scenarios-accordion group" data-testid="document-scenarios-accordion">
				<DenteButton
					type="button"
					variant="ghost"
					size="md"
					onClick={() => setIsOpen((prev) => !prev)}
					aria-expanded={isOpen}
					className="document-scenarios-summary w-full justify-between"
				>
					<span className="flex items-center gap-2">
						<Zap size={14} className="text-[var(--primary)] shrink-0" aria-hidden="true" />
						<span className="font-bold text-xs text-[var(--ink)]">
							Быстрые сценарии оформления документов
						</span>
					</span>
					<span className="flex items-center gap-2">
						<span className="document-scenarios-summary-badge">
							7 сценариев
						</span>
						<ChevronDown
							className={`w-4 h-4 text-[var(--ink-muted)] transition-transform ${isOpen ? "rotate-180" : ""}`}
							aria-hidden="true"
						/>
					</span>
				</DenteButton>
				{isOpen && (
					<div className="document-scenarios-accordion-content">
						<DocumentQuickRoleScenarios
							onOpenPrimaryIntake={() => setIsPrimaryIntakeOpen(true)}
							onPrintPrimaryIntake={handleDirectPrintPrimaryIntake}
							onOpenSurgicalPackage={() => setIsSurgicalPackageOpen(true)}
							onOpenClinicalVisit={() => setIsClinicalVisitOpen(true)}
							onOpenTaxAccounting={() => setIsTaxAccountingOpen(true)}
							onOpenSanpinRegistry={() => setIsSanpinRegistryOpen(true)}
							onOpenSickLeaveEln={() => setIsSickLeaveElnOpen?.(true)}
							onSelectCompletedAct={() => onSelectDocumentKind?.("completed_works_act")}
							onSelectAttendanceCert={() => onSelectDocumentKind?.("visit_attendance_certificate")}
						/>
					</div>
				)}
			</div>
		);
	},
);

DocumentScenariosAccordion.displayName = "DocumentScenariosAccordion";
