import React from "react";
import { FileText, Printer, ShieldCheck } from "lucide-react";
import { DenteButton } from "../../ui";

export interface RadiologyReferralHeaderProps {
	patientFullName?: string;
	patientCard?: string;
	docName?: string;
	activeTab: "form" | "preview";
	setActiveTab: (tab: "form" | "preview") => void;
	onClose?: () => void;
}

export function RadiologyReferralHeader({
	activeTab, setActiveTab,
}: RadiologyReferralHeaderProps) {
	return (
		<div className="p-1 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)] inline-flex items-center gap-1" data-testid="referral-tab-bar">
			<DenteButton variant={activeTab === "form" ? "secondary" : "ghost"} size="sm" onClick={() => setActiveTab("form")} className={`h-7 px-2.5 text-xs ${activeTab === "form" ? "shadow-xs font-semibold" : ""}`} data-testid="referral-tab-form">
				Параметры FOV
			</DenteButton>
			<DenteButton variant={activeTab === "preview" ? "secondary" : "ghost"} size="sm" onClick={() => setActiveTab("preview")} className={`h-7 px-2.5 text-xs ${activeTab === "preview" ? "shadow-xs font-semibold" : ""}`} data-testid="referral-tab-preview">
				Бланк и QR
			</DenteButton>
		</div>
	);
}

export interface RadiologyReferralFooterProps {
	onClose: () => void;
	onInsertToDiary: () => void;
	onPrint: () => void;
}

export function RadiologyReferralFooter({ onClose, onInsertToDiary, onPrint }: RadiologyReferralFooterProps) {
	return (
		<div className="w-full flex flex-wrap items-center justify-between gap-3">
			<div className="flex items-center gap-2 text-xs text-[var(--muted)]">
				<ShieldCheck className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
				<span>Готово к моментальной печати и прикреплению к карте.</span>
			</div>

			<div className="flex flex-wrap items-center gap-2.5">
				<DenteButton variant="secondary" onClick={onClose} className="px-4 text-[13px] font-medium text-[var(--muted)] hover:text-[var(--ink)]">
					Отмена
				</DenteButton>
				<DenteButton variant="secondary" onClick={onInsertToDiary} className="gap-1.5 px-4 text-[13px] font-semibold border-[var(--primary)] text-[var(--primary-text)] hover:bg-[var(--teal-surface)] shadow-2xs" data-testid="btn-insert-referral-to-043" title="Внести текст направления в дневник приёма" leftIcon={<FileText className="w-4 h-4 shrink-0" />}>
					<span>Внести в дневник</span>
				</DenteButton>
				<DenteButton variant="primary" onClick={onPrint} className="gap-2 px-5 text-[13px] font-semibold shadow-xs" data-testid="print-referral-btn" leftIcon={<Printer className="w-4 h-4 shrink-0" />}>
					<span>Печать направления (КЛКТ)</span>
				</DenteButton>
			</div>
		</div>
	);
}
