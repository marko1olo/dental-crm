import type React from "react";
import { Award } from "lucide-react";
import { formatKopecksHumanRu, rublesToKopecks } from "@dental/shared";
import { DenteButton, DenteMoney } from "../../components/ui";
import { useIsMobile } from "../../hooks/useIsMobile";
import type { PatientDebtBreakdown } from "./useFinanceView.js";

export interface CashboxQuickCardProps {
	readonly summaryAmount: number;
	readonly patientName: string | null;
	readonly hasPatient: boolean;
	readonly selectedInvoiceNumber?: string | null | undefined;
	readonly debtBreakdown?: PatientDebtBreakdown | null | undefined;
	readonly onOpenLoyaltyModal: () => void;
	readonly onOpenPaymentModal: () => void;
	readonly onOpenInvoices?: (() => void) | undefined;
}

export const CashboxQuickCard: React.FC<CashboxQuickCardProps> = ({
	summaryAmount,
	patientName,
	selectedInvoiceNumber,
	debtBreakdown,
	onOpenLoyaltyModal,
	onOpenPaymentModal,
	onOpenInvoices,
}) => {
	const isMediumOrSmaller = useIsMobile(768);
	const isZeroDue = summaryAmount <= 0;
	const paymentCtaLabel = "Принять оплату";
	const normalizedInvoiceNumber = selectedInvoiceNumber?.trim() || "";
	const headerLabel =
		!isZeroDue && normalizedInvoiceNumber
			? `К оплате по счёту ${normalizedInvoiceNumber}`
			: "Быстрый расчёт пациента";
	const showBreakdown =
		Boolean(debtBreakdown) &&
		(debtBreakdown?.openInvoicesKopecks ?? 0) > 0 &&
		(debtBreakdown?.unbilledPlanKopecks ?? 0) > 0;

	return (
		<div className="payment-quick-card mb-3 sm:mb-4 p-3 sm:p-5 rounded-2xl bg-[var(--paper-soft)] border border-[var(--line)] shadow-sm">
			<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
				<div className="min-w-0">
					<div className="text-xs font-semibold text-[var(--ink-muted)]">{headerLabel}</div>
					<div className="my-0.5">
						<DenteMoney kopecks={rublesToKopecks(summaryAmount)} size="hero" align="left" />
					</div>
					<div className="text-xs text-[var(--ink-muted)] break-words">
						{patientName ? (
							isZeroDue ? (
								<>
									Пациент: <strong className="text-[var(--ink)]">{patientName}</strong> · Задолженности нет · Приём оплаты или аванса
								</>
							) : (
								<>
									Пациент: <strong className="text-[var(--ink)]">{patientName}</strong>
								</>
							)
						) : (
							"Пациент не выбран — выберите карточку в картотеке"
						)}
					</div>
					{showBreakdown && debtBreakdown ? (
						<div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--ink-muted)]">
							<span className="whitespace-nowrap">
								{"Открытые\u00A0счета:\u00A0"}
								<strong className="dente-money font-sans tabular-nums text-[var(--ink)] whitespace-nowrap">
									{formatKopecksHumanRu(debtBreakdown.openInvoicesKopecks).replace(/ /g, "\u00A0")}
								</strong>
							</span>
							<span className="whitespace-nowrap">
								{"В\u00A0плане:\u00A0"}
								<strong className="dente-money font-sans tabular-nums text-[var(--ink)] whitespace-nowrap">
									{formatKopecksHumanRu(debtBreakdown.unbilledPlanKopecks).replace(/ /g, "\u00A0")}
								</strong>
							</span>
							<span className="whitespace-nowrap">
								{"Всего:\u00A0"}
								<strong className="dente-money font-sans tabular-nums text-[var(--ink)] whitespace-nowrap">
									{formatKopecksHumanRu(debtBreakdown.totalRemainingKopecks).replace(/ /g, "\u00A0")}
								</strong>
							</span>
							{onOpenInvoices ? (
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									multiline
									onClick={onOpenInvoices}
									className="h-auto min-h-0 px-1 py-0 text-xs text-[var(--primary-text)] underline-offset-2 hover:underline"
								>
									Открыть счета
								</DenteButton>
							) : null}
						</div>
					) : null}
				</div>
				<div className="flex items-center gap-2 shrink-0 flex-wrap sm:flex-nowrap">
					<DenteButton
						variant="secondary"
						size="md"
						onClick={onOpenLoyaltyModal}
						clinicalAutonomy
						className="whitespace-nowrap shrink-0 max-[769px]:min-h-[44px] max-[769px]:h-11"
						data-testid="btn-open-cashbox-loyalty-modal"
						title="Списание бонусов и сертификаты пациента"
						leftIcon={<Award className="w-4 h-4 text-[var(--primary)]" />}
					>
						{isMediumOrSmaller ? "Бонусы" : "Бонусы и сертификаты"}
					</DenteButton>
					<DenteButton
						variant="primary"
						size="md"
						onClick={onOpenPaymentModal}
						clinicalAutonomy
						className="whitespace-nowrap w-full sm:w-auto flex-1 sm:flex-initial max-[769px]:min-h-[44px] max-[769px]:h-11"
						data-testid="btn-open-cashbox-payment-modal"
						title="Принять оплату или внести аванс от пациента"
					>
						{paymentCtaLabel}
					</DenteButton>
				</div>
			</div>
		</div>
	);
};
