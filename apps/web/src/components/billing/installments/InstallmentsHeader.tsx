/**
 * apps/web/src/components/billing/installments/InstallmentsHeader.tsx
 *
 * Header and last receipt notice for PatientInstallmentsModal.
 */

import React from "react";
import { AlertTriangle, CheckCircle2, Clock, Receipt, ShieldCheck, Wallet, X } from "lucide-react";
import { DenteBadge, DenteButton } from "../../ui";
import type { FiscalReceipt54FzResult, InstallmentPlan } from "../installmentsEngine.js";

interface InstallmentsHeaderProps {
	readonly plan: InstallmentPlan;
	readonly patientName: string;
	readonly lastReceipt: FiscalReceipt54FzResult | null;
	readonly onClose: () => void;
	readonly onDismissReceipt: () => void;
}

export const InstallmentsHeader: React.FC<InstallmentsHeaderProps> = ({
	plan,
	patientName,
	lastReceipt,
	onClose,
	onDismissReceipt,
}) => {
	const statusBadgeConfig = {
		on_schedule: { label: "По графику", tone: "info" as const, icon: CheckCircle2 },
		due: { label: "Очередной платеж ожидает оплаты", tone: "warning" as const, icon: Clock },
		overdue: { label: "Просрочен", tone: "danger" as const, icon: AlertTriangle },
		completed: { label: "Полностью выплачен", tone: "success" as const, icon: ShieldCheck },
	}[plan.status];

	const StatusIcon = statusBadgeConfig.icon;

	return (
		<>
			<div className="patient-installments-header">
				<div className="flex flex-col gap-0.5 min-w-0">
					<div className="flex items-center gap-2 flex-wrap">
						<span className="font-bold text-sm text-[var(--ink)] flex items-center gap-1.5" id="modal-title">
							<Wallet className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
							<span>Внутренняя рассрочка клиники (0%)</span>
						</span>
						<span className="text-xs text-[var(--ink-muted)]">•</span>
						<span className="text-xs font-semibold text-[var(--ink-muted)] truncate max-w-[200px]">
							{plan.contractNumber}
						</span>
						<span data-testid="plan-status-badge">
							<DenteBadge tone={statusBadgeConfig.tone} icon={<StatusIcon className="w-3 h-3" />}>
								{statusBadgeConfig.label}
							</DenteBadge>
						</span>
					</div>
					<div className="text-xs text-[var(--ink-muted)] truncate">
						Пациент: <strong className="text-[var(--ink)]">{patientName}</strong> • {plan.treatmentTitle}
					</div>
				</div>

				<DenteButton
					variant="ghost"
					size="sm"
					onClick={onClose}
					className="w-8 px-0 border border-[var(--line)] shrink-0"
					aria-label="Закрыть модальное окно рассрочки"
					data-testid="btn-close-installments-modal"
					leftIcon={<X className="w-4 h-4" />}
				/>
			</div>

			{lastReceipt && (
				<div className="mx-4 mt-3 p-2.5 rounded-xl bg-[var(--ok-bg)] border border-[var(--ok-fg)]/30 flex items-center justify-between text-xs text-[var(--ink)] animate-fadeIn">
					<div className="flex items-center gap-2">
						<Receipt className="w-4 h-4 text-[var(--ok-fg)] shrink-0" />
						<span>
							Чек: <strong>{lastReceipt.receiptNumber}</strong> на сумму <strong>{lastReceipt.formattedAmount}</strong> ({lastReceipt.paymentMethodRu}, {lastReceipt.calculationTypeNameRu}).
						</span>
					</div>
					<DenteButton variant="ghost" size="sm" onClick={onDismissReceipt} clinicalAutonomy>
						Скрыть
					</DenteButton>
				</div>
			)}
		</>
	);
};
