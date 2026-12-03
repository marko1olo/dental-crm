import React from "react";
import { FileText, Printer, Scan, ShieldCheck, X } from "lucide-react";
import { DenteButton } from "../../ui";

export interface RadiologyReferralHeaderProps {
	patientFullName: string;
	patientCard: string;
	docName: string;
	activeTab: "form" | "preview";
	setActiveTab: (tab: "form" | "preview") => void;
	onClose: () => void;
}

export function RadiologyReferralHeader({
	patientFullName, patientCard, docName, activeTab, setActiveTab, onClose,
}: RadiologyReferralHeaderProps) {
	return (
		<header className="flex items-center justify-between px-6 py-3.5 border-b border-[var(--line)] bg-[var(--paper-soft)] shrink-0">
			<div className="flex items-center gap-3.5">
				<div className="flex items-center justify-center w-10 h-10 rounded-2xl bg-[var(--teal-surface)] border border-[var(--teal-soft)] text-[var(--teal)]">
					<Scan className="w-5 h-5" />
				</div>
				<div>
					<div className="flex items-center gap-2">
						<h2 className="text-base font-bold text-[var(--ink)]">Направление на КЛКТ и 3D-диагностику</h2>
						<span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-[var(--teal-surface)] text-[var(--teal)] border border-[var(--teal-soft)]">
							Стандартный протокол
						</span>
					</div>
					<p className="text-xs text-[var(--muted)]">
						Пациент: <strong className="text-[var(--ink)]">{patientFullName}</strong> · Карта: {patientCard} · Направил: {docName}
					</p>
				</div>
			</div>

			<div className="flex items-center gap-2">
				<div className="dente-segmented-bar" data-testid="referral-tab-bar">
					<DenteButton variant="ghost" size="sm" onClick={() => setActiveTab("form")} className={`dente-segmented-item ${activeTab === "form" ? "active" : ""}`} data-testid="referral-tab-form">
						Параметры FOV
					</DenteButton>
					<DenteButton variant="ghost" size="sm" onClick={() => setActiveTab("preview")} className={`dente-segmented-item ${activeTab === "preview" ? "active" : ""}`} data-testid="referral-tab-preview">
						Бланк и QR
					</DenteButton>
				</div>

				<DenteButton
					variant="ghost"
					size="sm"
					onClick={onClose}
					className="h-8 w-8 px-0 border border-[var(--line)] text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--paper-soft)]"
					title="Закрыть (Esc)"
					aria-label="Закрыть"
					data-testid="referral-modal-close-btn"
				>
					<X className="w-4 h-4 shrink-0" />
				</DenteButton>
			</div>
		</header>
	);
}

export interface RadiologyReferralFooterProps {
	onClose: () => void;
	onInsertToDiary: () => void;
	onPrint: () => void;
}

export function RadiologyReferralFooter({ onClose, onInsertToDiary, onPrint }: RadiologyReferralFooterProps) {
	return (
		<footer className="flex items-center justify-between px-6 py-3.5 border-t border-[var(--line)] bg-[var(--paper-soft)] shrink-0">
			<div className="flex items-center gap-2 text-xs text-[var(--muted)]">
				<ShieldCheck className="w-4 h-4 text-[var(--teal)]" />
				<span>Готово к моментальной печати и прикреплению к карте.</span>
			</div>

			<div className="flex items-center gap-2.5">
				<DenteButton variant="secondary" onClick={onClose} className="px-4 text-[13px] font-medium text-[var(--muted)] hover:text-[var(--ink)]">
					Отмена
				</DenteButton>
				<DenteButton variant="secondary" onClick={onInsertToDiary} className="gap-1.5 px-4 text-[13px] font-semibold border-[var(--teal)] text-[var(--teal)] hover:bg-[var(--teal-surface)] shadow-2xs" data-testid="btn-insert-referral-to-043" title="Внести текст направления в дневник приёма" leftIcon={<FileText className="w-4 h-4 shrink-0" />}>
					<span>Внести в дневник</span>
				</DenteButton>
				<DenteButton variant="primary" onClick={onPrint} className="gap-2 px-5 text-[13px] font-semibold shadow-xs" data-testid="print-referral-btn" leftIcon={<Printer className="w-4 h-4 shrink-0" />}>
					<span>Печать направления (КЛКТ)</span>
				</DenteButton>
			</div>
		</footer>
	);
}
