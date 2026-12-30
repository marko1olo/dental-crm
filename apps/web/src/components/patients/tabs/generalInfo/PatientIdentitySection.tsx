import React from "react";
import { ChevronDown, CreditCard } from "lucide-react";
import { DenteButton } from "../../../ui";
import type { PatientIdentitySectionProps } from "./types";
import { IdentityDocumentFields } from "./IdentityDocumentFields";
import { IdentityAddressFields } from "./IdentityAddressFields";

export const PatientIdentitySection: React.FC<PatientIdentitySectionProps> = React.memo(
	function PatientIdentitySection({
		patient,
		onUpdatePatient,
		disabled = false,
		isOpen = false,
		onToggle,
		summary = "Не заполнено",
		addressesMatchState,
		setAddressesMatchState,
	}) {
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
					onClick={onToggle}
					className="w-full h-auto justify-between p-2.5 sm:px-3.5 sm:py-2.5 text-left rounded-none min-h-[44px] [&>span.truncate]:w-full [&>span.truncate]:flex [&>span.truncate]:items-center [&>span.truncate]:justify-between [&>span.truncate]:gap-2"
					data-testid="accordion-toggle-passport"
					aria-expanded={isOpen}
				>
					<div className="flex items-center gap-2.5 min-w-0">
						<div className="w-8 h-8 rounded-lg bg-[var(--teal-soft)] text-[var(--teal-text)] border border-[var(--teal)]/20 flex items-center justify-center shrink-0">
							<CreditCard className="w-4 h-4" />
						</div>
						<div className="min-w-0">
							<span className="text-xs sm:text-sm font-bold text-[var(--ink)] block leading-snug whitespace-normal">
								Паспортные данные и адреса
							</span>
							<span className="text-xs text-[var(--muted)] block truncate font-normal sm:hidden">
								{summary}
							</span>
						</div>
					</div>
					<div className="flex items-center gap-2.5 shrink-0 ml-2">
						<span
							className={`px-2.5 py-0.5 rounded-full text-xs font-semibold hidden sm:inline-block truncate max-w-[260px] md:max-w-xs transition-colors ${
								summary === "Не заполнено"
									? "bg-[var(--paper-soft)] border border-[var(--glass-border)] text-[var(--muted)]"
									: "bg-[var(--teal-surface)] text-[var(--teal-text)] border border-[var(--teal-border)] font-bold"
							}`}
						>
							{summary}
						</span>
						<ChevronDown
							className={`w-4 h-4 text-[var(--teal-text)] transition-transform duration-200 ${
								isOpen ? "rotate-180" : ""
							}`}
						/>
					</div>
				</DenteButton>

				<div
					className={
						isOpen
							? "p-3.5 sm:p-4 border-t border-[var(--glass-border)] flex flex-col gap-3.5 bg-[var(--paper)]"
							: "hidden"
					}
				>
					<IdentityDocumentFields
						patient={patient}
						onUpdatePatient={onUpdatePatient}
						disabled={disabled}
					/>
					<IdentityAddressFields
						patient={patient}
						onUpdatePatient={onUpdatePatient}
						disabled={disabled}
						addressesMatchState={addressesMatchState}
						setAddressesMatchState={setAddressesMatchState}
					/>
				</div>
			</div>
		);
	},
);

export default PatientIdentitySection;
