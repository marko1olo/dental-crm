import type React from "react";
import { Award } from "lucide-react";
import { rublesToKopecks } from "@dental/shared";
import { DenteButton, DenteMoney } from "../../components/ui";
import { useIsMobile } from "../../hooks/useIsMobile";

export interface CashboxQuickCardProps {
	readonly summaryAmount: number;
	readonly patientName: string | null;
	readonly hasPatient: boolean;
	readonly onOpenLoyaltyModal: () => void;
	readonly onOpenPaymentModal: () => void;
}

export const CashboxQuickCard: React.FC<CashboxQuickCardProps> = ({
	summaryAmount,
	patientName,
	onOpenLoyaltyModal,
	onOpenPaymentModal,
}) => {
	const isCompactScreen = useIsMobile(640);
	const isMediumOrSmaller = useIsMobile(768);
	const isZeroDue = summaryAmount <= 0;
	const paymentCtaLabel = isZeroDue
		? isCompactScreen
			? "Внести аванс"
			: "Внести аванс / Пробить чек"
		: isCompactScreen
			? "Оплатить и чек"
			: "Принять оплату и выбить чек";

	return (
		<div className="payment-quick-card mb-3 sm:mb-4 p-3 sm:p-5 rounded-2xl bg-[var(--paper-soft)] border border-[var(--line)] shadow-sm">
			<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
				<div className="min-w-0">
					<div className="text-xs font-semibold text-[var(--ink-muted)]">Быстрый расчёт пациента</div>
					<div className="my-0.5">
						<DenteMoney kopecks={rublesToKopecks(summaryAmount)} size="hero" align="left" />
					</div>
					<div className="text-xs text-[var(--ink-muted)] break-words">
						{patientName ? (
							isZeroDue ? (
								<>
									Пациент: <strong className="text-[var(--ink)]">{patientName}</strong> · Долг 0 ₽ · Можно внести аванс на депозит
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
				</div>
				<div className="flex items-center gap-2 shrink-0 flex-wrap sm:flex-nowrap">
					<DenteButton
						variant="secondary"
						size="md"
						onClick={onOpenLoyaltyModal}
						clinicalAutonomy
						className="whitespace-nowrap shrink-0"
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
						className="whitespace-nowrap flex-1 sm:flex-initial"
						data-testid="btn-open-cashbox-payment-modal"
						title={isZeroDue ? "Внести аванс на депозит или пробить чек" : "Принять оплату от пациента"}
					>
						{paymentCtaLabel}
					</DenteButton>
				</div>
			</div>
		</div>
	);
};
