import React from "react";
import { CheckCircle2, Printer, QrCode, ShieldCheck } from "lucide-react";
import { DenteBadge } from "../../../components/ui/DenteBadge";
import { DenteButton } from "../../../components/ui/DenteButton";
import { DenteMoney } from "../../../components/ui/DenteMoney";
import { useClinicBranding } from "../../../providers/ClinicBrandingProvider";
import type { PublicBudgetPayload } from "./types";

export interface PublicBudgetAcceptedCardProps {
	readonly budget: PublicBudgetPayload;
	readonly selectedNetTotalKopecks: number;
	readonly onPrint: () => void;
}

export const PublicBudgetAcceptedCard: React.FC<PublicBudgetAcceptedCardProps> = ({
	budget,
	selectedNetTotalKopecks,
	onPrint,
}) => {
	const { branding } = useClinicBranding();
	const clinicName = branding.clinicName || budget.clinicName;
	const verificationCode = budget.documentHash ? budget.documentHash.slice(0, 12).toUpperCase() : null;

	return (
		<section
			data-testid="public-budget-accepted-card"
			className="rounded-3xl border-2 border-[var(--brand-primary,var(--primary))] bg-[var(--paper)] p-6 sm:p-8 shadow-xl space-y-5"
		>
			<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
				<div className="flex items-start gap-3.5">
					<div className="w-12 h-12 rounded-2xl bg-[var(--success-soft)] text-[var(--ok-fg)] flex items-center justify-center shrink-0">
						<CheckCircle2 className="w-6 h-6" />
					</div>
					<div className="space-y-1">
						<DenteBadge tone="success">План лечения согласован</DenteBadge>
						<h2 className="text-xl font-semibold text-[var(--ink)]">
							Спасибо! Документ подписан
						</h2>
						<p className="text-xs sm:text-sm text-[var(--ink-muted)]">
							{clinicName.trim()
								? `${clinicName.trim()} получила ваше подтверждение и закрепила стоимость выбранного плана.`
								: "Клиника получила ваше подтверждение и закрепила стоимость выбранного плана."}
						</p>
					</div>
				</div>

				<DenteButton
					variant="secondary"
					size="md"
					className="max-md:min-h-[44px] print:hidden shrink-0"
					leftIcon={<Printer className="w-4 h-4 shrink-0" />}
					onClick={onPrint}
				>
					Распечатать или сохранить PDF
				</DenteButton>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-[var(--line)]">
				<div className="rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] p-3.5">
					<div className="text-xs text-[var(--ink-muted)]">Подписал(а)</div>
					<div className="text-sm font-semibold text-[var(--ink)] mt-0.5">
						{budget.signerName?.trim() || budget.patientFirstName?.trim() || "—"}
					</div>
					{budget.signedAt && (
						<div className="text-xs text-[var(--ink-muted)] mt-0.5">
							{new Date(budget.signedAt).toLocaleString("ru-RU")}
						</div>
					)}
				</div>

				<div className="rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] p-3.5">
					<div className="text-xs text-[var(--ink-muted)]">Согласованная сумма</div>
					<div className="mt-0.5">
						<DenteMoney
							kopecks={selectedNetTotalKopecks}
							size="md"
							className="text-base font-bold text-[var(--ink)]"
						/>
					</div>
				</div>

				<div className="rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] p-3.5 flex items-center justify-between gap-2">
					<div className="min-w-0">
						<div className="text-xs text-[var(--ink-muted)] inline-flex items-center gap-1">
							<ShieldCheck className="w-3.5 h-3.5 text-[var(--brand-ink-accent,var(--brand-primary,var(--primary)))]" />
							Подтверждение подлинности
						</div>
						<div className="text-xs font-mono font-semibold text-[var(--ink)] mt-0.5 truncate">
							{verificationCode || "Электронная подпись принята"}
						</div>
					</div>
					<QrCode className="w-7 h-7 text-[var(--brand-ink-accent,var(--brand-primary,var(--primary)))] shrink-0" />
				</div>
			</div>
		</section>
	);
};
