import { type Kopecks } from "@dental/shared";
import { CheckCircle2, ShieldCheck } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui/DenteButton";

export interface BankInstallmentFooterProps {
	readonly isApprovedState: boolean;
	readonly stageAmountKopecks: Kopecks;
	readonly onClose: () => void;
	readonly onApprove?: () => void;
}

export const BankInstallmentFooter: React.FC<BankInstallmentFooterProps> = ({
	// stageAmountKopecks остаётся в пропсах для совместимости вызовов; текст больше не заявляет зачисление денег.
	isApprovedState,
	onClose,
	onApprove,
}) => {
	if (isApprovedState) {
		return (
			<div
				className="p-4 rounded-2xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-800 dark:text-emerald-200 text-xs flex items-center justify-between gap-3"
				data-testid="installment-approved-banner"
			>
				<div className="flex items-center gap-2.5">
					<CheckCircle2 size={20} className="text-emerald-600 shrink-0" />
					<div>
						<h4 className="font-bold text-sm">Рассрочка одобрена банком!</h4>
						<p className="text-[11px] mt-0.5">
							Договор рассрочки зарегистрирован в системе. Зачисление средств на эскроу-депозит
							и разблокировка наряда в ЗТЛ отразятся здесь после фактического подтверждения от банка.
						</p>
					</div>
				</div>
				<DenteButton
					variant="primary"
					size="md"
					onClick={onClose}
					className="shrink-0"
				>
					Готово
				</DenteButton>
			</div>
		);
	}

	return (
		<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-[var(--line)]">
			<div className="text-[11px] text-[var(--ink-muted)] flex items-center gap-1.5">
				<ShieldCheck size={14} className="text-emerald-500 shrink-0" />
				<span>
					Деньги поступают на счет клиники сразу после подтверждения банком
				</span>
			</div>

			<div className="flex items-center gap-2">
				{onApprove && (
					<DenteButton
						variant="primary"
						size="md"
						clinicalAutonomy
						onClick={onApprove}
						data-testid="approve-installment-btn"
					>
						Подтвердить одобрение банком
					</DenteButton>
				)}
				<DenteButton
					variant="secondary"
					size="md"
					onClick={onClose}
				>
					Закрыть
				</DenteButton>
			</div>
		</div>
	);
};
