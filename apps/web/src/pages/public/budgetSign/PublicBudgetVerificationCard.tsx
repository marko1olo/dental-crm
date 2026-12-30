import React from "react";
import { Lock, AlertTriangle } from "lucide-react";
import { DenteButton } from "../../../components/ui/DenteButton";
import { DenteInput } from "../../../components/ui/DenteInput";
import { useClinicBranding } from "../../../providers/ClinicBrandingProvider";
import type { PublicBudgetPayload } from "./types";

export interface PublicBudgetVerificationCardProps {
	readonly budget: PublicBudgetPayload;
	readonly codeInput: string;
	readonly onCodeInputChange: (next: string) => void;
	readonly isVerifying: boolean;
	readonly verifyError: string | null;
	readonly onSubmit: (e: React.FormEvent) => void;
}

export const PublicBudgetVerificationCard: React.FC<PublicBudgetVerificationCardProps> = ({
	budget,
	codeInput,
	onCodeInputChange,
	isVerifying,
	verifyError,
	onSubmit,
}) => {
	const { branding } = useClinicBranding();
	const clinicName = branding.clinicName || budget.clinicName;
	const isPinMode = budget.authMethod === "verbal_pin";

	return (
		<div className="min-h-screen bg-[var(--paper-soft)] flex items-center justify-center p-4">
			<div className="w-full max-w-md bg-[var(--paper)] border border-[var(--line)] rounded-3xl p-6 sm:p-8 shadow-xl space-y-6">
				<div className="text-center space-y-3">
					<div className="w-14 h-14 mx-auto rounded-2xl bg-[var(--brand-soft-bg,var(--paper-soft))] border border-[var(--brand-accent-border,var(--line))] text-[var(--brand-ink-accent,var(--brand-primary,var(--primary)))] flex items-center justify-center overflow-hidden">
						{branding.showClinicLogo && branding.logoUrl ? (
							<img
								src={branding.logoUrl}
								alt={clinicName}
								className="w-full h-full object-contain p-1.5"
							/>
						) : (
							<Lock className="w-7 h-7" />
						)}
					</div>
					<div>
						{clinicName.trim() && (
							<h1 className="text-xl font-semibold text-[var(--ink)]">{clinicName.trim()}</h1>
						)}
						{branding.slogan && (
							<p className="text-xs text-[var(--ink-muted)] mt-1">{branding.slogan}</p>
						)}
					</div>
				</div>

				<div className="rounded-2xl bg-[var(--paper-soft)] border border-[var(--line)] p-4 text-xs text-[var(--ink-muted)] space-y-1 text-center">
					<div className="font-semibold text-[var(--ink)]">
						Персональный план лечения защищён
					</div>
					{isPinMode ? (
						<p>Введите 4-значный PIN-код, который сообщил администратор клиники.</p>
					) : (
						<p>
							Введите последние 4 цифры вашего номера телефона{" "}
							{budget.maskedPhone && (
								<span className="font-mono font-semibold text-[var(--ink)]">
									({budget.maskedPhone})
								</span>
							)}
						</p>
					)}
				</div>

				<form onSubmit={onSubmit} className="space-y-4">
					<div>
						<label htmlFor="budget-verify-code" className="sr-only">
							Код подтверждения (4 цифры)
						</label>
						<DenteInput
							id="budget-verify-code"
							type="tel"
							inputMode="numeric"
							maxLength={4}
							value={codeInput}
							onChange={(e) => onCodeInputChange(e.target.value.replace(/\D/g, "").slice(0, 4))}
							placeholder="••••"
							className="w-full h-14 min-h-[56px] text-center text-2xl tracking-[0.6em] font-mono font-bold py-3.5 px-4 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] text-[var(--ink)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary,var(--primary))]"
						/>
					</div>

					{verifyError && (
						<div
							role="alert"
							className="rounded-xl bg-rose-500/10 border border-rose-500/20 p-3 text-xs text-rose-600 dark:text-rose-300 flex items-start gap-2"
						>
							<AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
							<span>{verifyError}</span>
						</div>
					)}

					<DenteButton
						type="submit"
						variant="primary"
						size="lg"
						fullWidth
						clinicalAutonomy
						loading={isVerifying}
						className="min-h-[48px] max-md:min-h-[52px]"
					>
						Открыть план лечения
					</DenteButton>
				</form>
			</div>
		</div>
	);
};
