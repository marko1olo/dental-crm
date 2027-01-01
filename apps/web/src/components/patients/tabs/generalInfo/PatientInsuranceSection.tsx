import React from "react";
import { ChevronDown, FileCheck } from "lucide-react";
import { useWorkspaceProfile } from "../../../../hooks/useWorkspaceProfile.js";
import { DenteButton } from "../../../ui";
import type { PatientInsuranceSectionProps } from "./types";
import { SnilsOmsFields } from "./SnilsOmsFields";
import { DmsPolicyCard } from "./DmsPolicyCard";

export const PatientInsuranceSection: React.FC<PatientInsuranceSectionProps> = React.memo(
	function PatientInsuranceSection({
		patient,
		onUpdatePatient,
		disabled = false,
		isOpen = false,
		onToggle,
		summary = "Не заполнено",
		onOpenDmsLetters,
		onOpenTaxCertificate,
	}) {
		const flags = useWorkspaceProfile();
		const hasDmsPolicy = Boolean(
			patient?.dmsInsuranceCompany ||
			patient?.dmsPolicyNumber ||
			patient?.dmsGuaranteeLetterNumber
		);
		const showDms = Boolean(flags?.hasInsuranceCoPay || hasDmsPolicy);

		return (
			<div
				className={`rounded-xl bg-[var(--paper)] border transition-all overflow-hidden ${
					isOpen
						? "border-[var(--teal)]/40 ring-1 ring-[var(--teal)]/20 shadow-xs"
						: "border-[var(--glass-border)] hover:border-[var(--teal)]/40 hover:bg-[var(--paper-soft)]/40 shadow-2xs"
				}`}
			>
				<DenteButton
					type="button"
					variant="ghost"
					multiline
					onClick={onToggle}
					className="w-full h-auto justify-between p-2.5 sm:px-3.5 sm:py-2.5 text-left rounded-none min-h-[44px]"
					data-testid="accordion-toggle-insurance"
					aria-expanded={isOpen}
				>
					<span className="w-full flex items-center justify-between gap-2.5 min-w-0">
						<span className="flex items-center gap-2.5 min-w-0 flex-1">
							<span className="w-8 h-8 rounded-lg bg-[var(--teal-soft)] text-[var(--teal-text)] border border-[var(--teal)]/20 flex items-center justify-center shrink-0">
								<FileCheck className="w-4 h-4" />
							</span>
							<span className="min-w-0 flex-1 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 sm:gap-3">
								<span className="text-xs sm:text-sm font-bold text-[var(--ink)] leading-snug whitespace-normal">
									{showDms ? "Страхование ДМС и СНИЛС (вычет 13%)" : "СНИЛС для налогового вычета 13%"}
								</span>
								<span
									className={`text-xs font-normal sm:font-semibold truncate sm:max-w-[260px] md:max-w-xs sm:px-2.5 sm:py-0.5 sm:rounded-full transition-colors ${
										summary === "Не заполнено"
											? "text-[var(--muted)] sm:bg-[var(--paper-soft)] sm:border sm:border-[var(--glass-border)]"
											: "text-[var(--teal-text)] sm:bg-[var(--teal-surface)] sm:border sm:border-[var(--teal)]/20 sm:font-bold"
									}`}
								>
									{summary}
								</span>
							</span>
						</span>
						<ChevronDown
							className={`w-4 h-4 shrink-0 text-[var(--teal-text)] transition-transform duration-200 ${
								isOpen ? "rotate-180" : ""
							}`}
						/>
					</span>
				</DenteButton>

				<div
					className={
						isOpen
							? "p-3.5 sm:p-4 border-t border-[var(--glass-border)] flex flex-col gap-3.5 bg-[var(--paper)]"
							: "hidden"
					}
				>
					<SnilsOmsFields
						patient={patient}
						onUpdatePatient={onUpdatePatient}
						disabled={disabled}
						onOpenTaxCertificate={onOpenTaxCertificate}
					/>
					{showDms && (
						<DmsPolicyCard
							patient={patient}
							onUpdatePatient={onUpdatePatient}
							disabled={disabled}
							onOpenDmsLetters={onOpenDmsLetters}
						/>
					)}
				</div>
			</div>
		);
	},
);

export default PatientInsuranceSection;
