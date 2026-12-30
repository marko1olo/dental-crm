/**
 * apps/web/src/components/billing/installments/InstallmentsActionBar.tsx
 *
 * Action buttons footer for PatientInstallmentsModal.
 */

import React from "react";
import { CreditCard, MessageSquare, Plus, QrCode } from "lucide-react";
import { showToast } from "../../GlobalToast.js";
import { DenteButton } from "../../ui";
import type { InstallmentsSubView } from "./installmentsTypes.js";

interface InstallmentsActionBarProps {
	readonly activeSubView: InstallmentsSubView;
	readonly setActiveSubView: (v: InstallmentsSubView) => void;
	readonly isPlanCompleted: boolean;
	readonly onInitiateQuickPay: () => void;
	readonly onOpenBankInstallment?: (() => void) | undefined;
}

export const InstallmentsActionBar: React.FC<InstallmentsActionBarProps> = ({
	activeSubView,
	setActiveSubView,
	isPlanCompleted,
	onInitiateQuickPay,
	onOpenBankInstallment,
}) => {
	const handleQuickPayClick = () => {
		if (isPlanCompleted) {
			showToast("План рассрочки полностью закрыт (100%)", "info");
			return;
		}
		onInitiateQuickPay();
	};

	return (
		<div className="patient-installments-action-bar">
			<div className="flex items-center gap-2 flex-wrap">
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={() => setActiveSubView(activeSubView === "create_preset" ? "schedule" : "create_preset")}
					clinicalAutonomy
					data-testid="btn-open-create-preset"
					leftIcon={<Plus className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
				>
					Новый договор
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="sm"
					onClick={() => setActiveSubView(activeSubView === "reminder" ? "schedule" : "reminder")}
					clinicalAutonomy
					data-testid="btn-open-reminder"
					leftIcon={<MessageSquare className="w-3.5 h-3.5" />}
				>
					Напомнить пациенту
				</DenteButton>

				{onOpenBankInstallment && (
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onOpenBankInstallment}
						clinicalAutonomy
						data-testid="btn-open-bank-installment"
						title="Оформить банковскую рассрочку"
						leftIcon={<QrCode className="w-3.5 h-3.5" />}
					>
						Банковская рассрочка (QR)
					</DenteButton>
				)}
			</div>

			<div className="flex items-center gap-2">
				<DenteButton
					variant="primary"
					size="md"
					onClick={handleQuickPayClick}
					clinicalAutonomy
					data-testid="btn-quick-pay-next"
					leftIcon={<CreditCard className="w-4 h-4" />}
				>
					Принять очередной взнос
				</DenteButton>
			</div>
		</div>
	);
};
