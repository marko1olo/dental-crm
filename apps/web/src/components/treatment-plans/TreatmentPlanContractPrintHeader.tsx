import React from "react";
import { Check, FileText, Printer, Share2, X } from "lucide-react";
import { DenteButton } from "../ui/DenteButton";
import { DenteSegmented } from "../ui/DenteSegmented";

export interface TreatmentPlanContractPrintHeaderProps {
	readonly viewMode: "patient_friendly" | "official_appendix";
	readonly setViewMode: (mode: "patient_friendly" | "official_appendix") => void;
	readonly isCopiedMessenger: boolean;
	readonly onCopyForMessenger: () => void;
	readonly onClose: () => void;
	readonly actionsOnly?: boolean | undefined;
}

export const TreatmentPlanContractPrintHeader: React.FC<TreatmentPlanContractPrintHeaderProps> = ({
	viewMode,
	setViewMode,
	isCopiedMessenger,
	onCopyForMessenger,
	onClose,
	actionsOnly = false,
}) => {
	const controls = (
		<div className="flex items-center gap-2 flex-wrap max-sm:gap-1.5 max-sm:w-full min-w-0">
			<DenteSegmented
				size="sm"
				value={viewMode}
				onChange={setViewMode}
				ariaLabel="Режим отображения сметы"
				className="max-sm:w-full"
				mobileLayout="grid2"
				options={[
					{ value: "patient_friendly", label: "Для пациента", testId: "contract-view-patient-friendly-btn" },
					{ value: "official_appendix", label: "Официальная смета", testId: "contract-view-official-btn" },
				]}
			/>

			<div className="flex items-center gap-2 flex-wrap max-sm:w-full max-sm:gap-1.5">
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onCopyForMessenger}
					title="Скопировать смету для отправки в WhatsApp или Telegram"
					data-testid="contract-copy-messenger-btn"
					className="max-sm:flex-1"
					leftIcon={
						isCopiedMessenger ? (
							<Check className="w-3.5 h-3.5 text-[var(--primary-text)]" />
						) : (
							<Share2 className="w-3.5 h-3.5 text-[var(--primary-text)]" />
						)
					}
				>
					<span className={isCopiedMessenger ? "text-[var(--primary-text)]" : ""}>
						{isCopiedMessenger ? "Скопировано!" : "В мессенджер"}
					</span>
				</DenteButton>

				<DenteButton
					variant="primary"
					size="sm"
					onClick={() => window.print()}
					data-testid="contract-print-btn"
					className="max-sm:flex-1"
					leftIcon={<Printer className="w-3.5 h-3.5" />}
				>
					<span className="max-sm:hidden">Печать (Ctrl+P)</span>
					<span className="hidden max-sm:inline">Печать</span>
				</DenteButton>
				{!actionsOnly ? (
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={onClose}
						className="!px-2"
						aria-label="Закрыть"
						leftIcon={<X className="w-4 h-4" />}
					/>
				) : null}
			</div>
		</div>
	);

	if (actionsOnly) {
		return controls;
	}

	return (
		<div className="flex items-center justify-between px-5 py-3 border-b border-[var(--line)] bg-[var(--paper-soft)] print:hidden shrink-0">
			<div className="flex items-center gap-2.5">
				<div className="p-1.5 rounded-lg bg-[var(--primary-soft,rgba(13,148,136,0.12))] text-[var(--primary)]">
					<FileText size={18} />
				</div>
				<div>
					<h3 className="text-sm font-bold text-[var(--ink)] m-0">
						Договор на оказание медицинских услуг и утверждённая смета
					</h3>
					<p className="text-[11px] text-[var(--ink-muted)] m-0">
						Официальный бланк клиники (Клинические протоколы СтАР)
					</p>
				</div>
			</div>
			{controls}
		</div>
	);
};
