import React from "react";
import type { DocumentKind } from "@dental/shared";
import { FileCheck, FileText, Receipt, ShieldCheck } from "lucide-react";
import { DentalForm043 } from "../../icons/DentalIcons";

export function MobileDocumentItemIcon({ kind }: { kind: DocumentKind }) {
	if (kind === "paid_medical_services_contract") {
		return (
			<div className="w-10 h-10 rounded-[10px] flex items-center justify-center shrink-0 bg-[var(--teal-soft)] text-[var(--primary-text)]">
				<FileText size={18} aria-hidden="true" />
			</div>
		);
	}
	if (kind === "informed_consent" || kind === "procedure_specific_consent_packet" || kind === "personal_data_processing_consent") {
		return (
			<div className="w-10 h-10 rounded-[10px] flex items-center justify-center shrink-0 bg-[var(--teal-soft)] text-[var(--primary-text)]">
				<ShieldCheck size={18} aria-hidden="true" />
			</div>
		);
	}
	if (kind === "completed_works_act") {
		return (
			<div className="w-10 h-10 rounded-[10px] flex items-center justify-center shrink-0 bg-[var(--ok-bg)] text-[var(--ok-fg)]">
				<FileCheck size={18} aria-hidden="true" />
			</div>
		);
	}
	if (kind === "tax_deduction_certificate" || kind === "payment_invoice" || kind === "payment_receipt") {
		return (
			<div className="w-10 h-10 rounded-[10px] flex items-center justify-center shrink-0 bg-[var(--warn-bg)] text-[var(--warn-fg)]">
				<Receipt size={18} aria-hidden="true" />
			</div>
		);
	}
	if (kind === "dental_medical_card_043u" || kind === "orthodontic_medical_card_043_1u") {
		return (
			<div className="w-10 h-10 rounded-[10px] flex items-center justify-center shrink-0 bg-[var(--info-bg)] text-[var(--info-fg)]">
				<DentalForm043 size={18} aria-hidden="true" />
			</div>
		);
	}
	return (
		<div className="w-10 h-10 rounded-[10px] flex items-center justify-center shrink-0 bg-[var(--paper-soft)] text-[var(--muted)] border border-[var(--line)]">
			<FileText size={18} aria-hidden="true" />
		</div>
	);
}
