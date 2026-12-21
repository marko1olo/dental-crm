/**
 * PrescriptionWorkspaceHeader.tsx — Clean Accessible Header for Outpatient Prescriptions
 * Mandate 8x (Zero decree numbers), Mandate 8e (Doctor Autonomy), Apple HIG.
 * Strictly 80–120 lines Sweet Spot (Mandate 8b). Lucide vector icons only (Mandate 8d pt 7).
 */

import React from "react";
import { FileText, X, AlertTriangle } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";

export interface PrescriptionWorkspaceHeaderProps {
	readonly patientName: string;
	readonly patientCard: string;
	readonly doctorName: string;
	readonly diagnosisIcd10?: string | undefined;
	readonly patientAllergiesText?: string | undefined;
	readonly formType: "standard" | "special";
	readonly onFormTypeChange: (type: "standard" | "special") => void;
	readonly onClose: () => void;
}

export const PrescriptionWorkspaceHeader: React.FC<PrescriptionWorkspaceHeaderProps> = ({
	patientName,
	patientCard,
	doctorName,
	diagnosisIcd10,
	patientAllergiesText,
	formType,
	onFormTypeChange,
	onClose,
}) => {
	return (
		<div className="flex flex-col shrink-0">
			{/* Apple HIG Tactile Drag Handle for Mobile */}
			<div className="sm:hidden w-full flex justify-center pt-3 pb-1.5 bg-[var(--paper-soft)] shrink-0 cursor-grab">
				<div className="w-10 h-1 rounded-full bg-[var(--line-strong,rgba(150,150,150,0.5))]" />
			</div>

			<header className="px-4 sm:px-5 py-3 sm:py-3.5 bg-[var(--paper-strong)] border-b border-[var(--line)] flex items-center justify-between gap-3 shrink-0">
				<div className="flex items-center gap-3 min-w-0">
					<div className="w-9 h-9 rounded-xl bg-[var(--primary-soft)] text-[var(--primary)] border border-[var(--primary)]/20 flex items-center justify-center shrink-0">
						<FileText className="w-5 h-5" />
					</div>
					<div className="min-w-0">
						<div className="flex items-center gap-2">
							<h2 className="text-sm sm:text-base font-bold text-[var(--ink)] truncate">
								Рецептурный бланк
							</h2>
							<span className="text-[11px] font-mono px-2 py-0.5 rounded bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--muted)] shrink-0">
								{patientCard}
							</span>
						</div>
						<div className="text-xs text-[var(--muted)] leading-tight mt-0.5">
							<span className="inline-block truncate max-w-full">
								Пациент: <strong className="text-[var(--ink)]">{patientName}</strong>
								<span className="hidden sm:inline">
									{" "}
									· Врач: {doctorName}
									{diagnosisIcd10 ? ` · ${diagnosisIcd10}` : ""}
								</span>
							</span>
							{patientAllergiesText ? (
								<span className="text-amber-700 dark:text-amber-300 font-semibold inline-flex items-center gap-1 sm:ml-2">
									<AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
									<span>Аллергия: {patientAllergiesText}</span>
								</span>
							) : null}
						</div>
					</div>
				</div>

				<div className="flex items-center gap-2 shrink-0 ml-auto">
					<div className="hidden sm:flex items-center p-0.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-xs">
						<DenteButton
							type="button"
							variant={formType === "standard" ? "secondary" : "ghost"}
							size="sm"
							onClick={() => onFormTypeChange("standard")}
							className={formType === "standard" ? "shadow-xs font-semibold" : "text-[var(--muted)]"}
						>
							Стандартный рецептурный бланк
						</DenteButton>
						<DenteButton
							type="button"
							variant={formType === "special" ? "secondary" : "ghost"}
							size="sm"
							onClick={() => onFormTypeChange("special")}
							className={formType === "special" ? "text-rose-700 dark:text-rose-300 shadow-xs font-semibold" : "text-[var(--muted)]"}
							title="Специальный рецептурный бланк (учётный)"
						>
							Бланк строгого учёта
						</DenteButton>
					</div>
					<DenteButton
						type="button"
						variant="ghost"
						size="md"
						onClick={onClose}
						className="min-h-[44px] min-w-[44px] w-11 h-11 px-0 rounded-xl text-[var(--muted)] hover:text-[var(--ink)]"
						aria-label="Закрыть"
						leftIcon={<X className="w-4 h-4 shrink-0 text-current" />}
					/>
				</div>
			</header>
		</div>
	);
};

PrescriptionWorkspaceHeader.displayName = "PrescriptionWorkspaceHeader";
