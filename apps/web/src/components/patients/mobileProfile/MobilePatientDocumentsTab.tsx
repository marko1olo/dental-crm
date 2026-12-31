/**
 * DENTE CRM — Mobile Patient Documents Tab (Официальные документы)
 * (Apple HIG & Anti-Desktop-Squeeze Mandate, Mandate 8b <= 120 lines)
 */

import type { Patient } from "@dental/shared";
import { ChevronRight, FileCheck, FileText, Printer, Shield } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui";
import { printBlankMedicalConsent, printBlankMedicalContract } from "../blankContractPrint";

export interface MobilePatientDocumentsTabProps {
	patient: Patient;
	onOpenTaxModal: () => void;
}

export const MobilePatientDocumentsTab: React.FC<MobilePatientDocumentsTabProps> = ({
	patient,
	onOpenTaxModal,
}) => {
	const docItems = [
		{
			title: "Договор на оказание медицинских услуг",
			desc: "Печать чистого бланка договора для зоны ожидания",
			icon: FileText,
			iconBg: "bg-[var(--teal-surface)] text-[var(--teal-text)]",
			onClick: () => void printBlankMedicalContract(patient),
			testId: "mobile-doc-contract-btn",
		},
		{
			title: "Информированное согласие на лечение",
			desc: "Печать чистого бланка согласия для зоны ожидания",
			icon: Shield,
			iconBg: "bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-fg)]/30",
			onClick: () => void printBlankMedicalConsent(patient),
			testId: "mobile-doc-consent-btn",
		},
		{
			title: "Справка для налогового вычета (13%)",
			desc: "Справка об оплате медицинских услуг для налоговой (НДФЛ)",
			icon: FileCheck,
			iconBg: "bg-[var(--info-bg)] text-[var(--info-fg)] border border-[var(--info-fg)]/30",
			onClick: onOpenTaxModal,
			testId: "mobile-doc-tax-btn",
		},
		{
			title: "Печать медицинской карты",
			desc: "Полный экспорт карты приёма в PDF / печать",
			icon: Printer,
			iconBg: "bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-fg)]/30",
			onClick: () => { if (typeof window !== "undefined") window.print(); },
			testId: "mobile-doc-print-card-btn",
		},
	];

	return (
		<div className="flex flex-col gap-3" data-testid="mobile-panel-documents">
			<h3 className="text-xs font-bold text-[var(--muted)] m-0">Официальные документы и справки</h3>
			<div className="flex flex-col gap-2.5">
				{docItems.map((item) => {
					const Icon = item.icon;
					return (
						<DenteButton
							key={item.testId}
							type="button"
							variant="secondary"
							multiline
							fullWidth
							onClick={item.onClick}
							className="min-h-[64px] p-3.5 rounded-2xl hover:border-[var(--teal-border)] justify-between text-left shadow-2xs"
							data-testid={item.testId}
							rightIcon={<ChevronRight size={16} className="text-[var(--muted)] shrink-0" />}
						>
							<div className="flex items-center gap-3 min-w-0 flex-1">
								<div className={`w-10 h-10 rounded-xl ${item.iconBg} flex items-center justify-center shrink-0`}>
									<Icon size={18} className="text-current shrink-0" />
								</div>
								<div className="min-w-0 flex-1">
									<h4 className="text-xs font-bold text-[var(--ink)] m-0 leading-snug break-words whitespace-normal">{item.title}</h4>
									<p className="text-[11px] text-[var(--muted)] m-0 mt-0.5 leading-snug break-words whitespace-normal">{item.desc}</p>
								</div>
							</div>
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
};
MobilePatientDocumentsTab.displayName = "MobilePatientDocumentsTab";
