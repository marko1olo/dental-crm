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
			<div className="pt-2 pb-1">
				<div className="document-scenarios-accordion group" data-testid="document-scenarios-accordion">
					<DenteButton
						type="button"
						variant="ghost"
						size="md"
						onClick={() => setIsOpen((prev) => !prev)}
						aria-expanded={isOpen}
						leftIcon={<Zap size={14} className="text-[var(--ink-muted)]" aria-hidden="true" />}
						rightIcon={
							<span className="inline-flex items-center gap-2.5 shrink-0">
								<span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-[var(--paper)] text-[var(--ink-muted)] border border-[var(--line)] whitespace-nowrap">
									7 сценариев
								</span>
								<ChevronDown
									className={`w-4 h-4 text-[var(--ink-muted)] transition-transform ${isOpen ? "rotate-180" : ""}`}
									aria-hidden="true"
								/>
							</span>
						}
						className="w-full justify-start px-3.5 py-2 min-h-[38px] bg-[var(--paper-soft)] hover:bg-[var(--paper-soft)] rounded-lg gap-2.5 [&>span:nth-child(2)]:flex-1 [&>span:nth-child(2)]:text-left [&>span:nth-child(2)]:min-w-0 font-semibold text-xs text-[var(--ink)]"
					>
						Быстрые сценарии оформления документов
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
			</div>
		);
	},
);

DocumentScenariosAccordion.displayName = "DocumentScenariosAccordion";
