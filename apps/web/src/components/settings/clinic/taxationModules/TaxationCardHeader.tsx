import React from "react";
import { CheckCircle2, Loader2, ReceiptText } from "lucide-react";
import { DenteButton } from "../../../ui";

interface TaxationCardHeaderProps {
	ffdVersion: string;
	kkmModel: string;
	saveStatus: string;
	isLoading: boolean;
	isSaving: boolean;
	onSave: () => Promise<void> | void;
}

export const TaxationCardHeader: React.FC<TaxationCardHeaderProps> = ({
	ffdVersion,
	kkmModel,
	saveStatus,
	isLoading,
	isSaving,
	onSave,
}) => {
	return (
		<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[var(--line)] pb-3.5">
			<div className="flex items-center gap-3 min-w-0">
				<div className="w-9 h-9 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--primary-text)] flex items-center justify-center shrink-0">
					<ReceiptText size={18} />
				</div>
				<div className="min-w-0">
					<div className="flex items-center gap-2 flex-wrap">
						<h3 className="font-bold text-base text-[var(--ink)] m-0">
							Налогообложение (СНО) и касса клиники
						</h3>
						<span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--paper-soft)] text-[var(--ink)] border border-[var(--line)]">
							{kkmModel.trim() ? "Кассовый аппарат клиники" : "Касса не привязана"}
						</span>
						{saveStatus === "saved" && !isLoading && (
							<span
								className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--ok-bg)] text-emerald-800 dark:text-[var(--ok-fg)] border border-[var(--line)]"
								data-testid="fiscal-save-status-badge"
							>
								Настройки ККТ сохранены
							</span>
						)}
					</div>
					<p className="text-xs text-[var(--ink-muted)] m-0 mt-0.5">
						Режим налогообложения клиники, привязка фискального регистратора
						ККТ и передача чеков в ОФД
					</p>
				</div>
			</div>

			<DenteButton
				type="button"
				variant="primary"
				clinicalAutonomy={false}
				onClick={() => void onSave()}
				disabled={isSaving}
				data-testid="btn-save-fiscal-settings"
				className="shrink-0 self-start sm:self-auto"
				leftIcon={isSaving ? <Loader2 size={16} className="w-4 h-4 animate-spin shrink-0" /> : <CheckCircle2 size={16} className="w-4 h-4 shrink-0" />}
			>
				<span>{isSaving ? "Сохраняем" : "Применить СНО и ККТ"}</span>
			</DenteButton>
		</div>
	);
};
