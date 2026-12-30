/**
 * apps/web/src/components/billing/PatientInstallmentsModal.tsx
 *
 * Clinic Internal 0% Installment Management Modal.
 * Decomposed facade delegating to ./installments/ in strict compliance with Mandate 8b.
 * Strictly <= 120 lines.
 */

import React from "react";
import { createPortal } from "react-dom";
import { Landmark, PlusCircle, Wallet, X } from "lucide-react";
import { DenteButton, DenteEmptyState } from "../ui";
import type { PatientInstallmentsModalProps } from "./installments/installmentsTypes.js";
import { usePatientInstallmentsState } from "./installments/usePatientInstallmentsState.js";
import { InstallmentsHeader } from "./installments/InstallmentsHeader.js";
import { InstallmentsKpiCards } from "./installments/InstallmentsKpiCards.js";
import { InstallmentsQuickPaySubView } from "./installments/InstallmentsQuickPaySubView.js";
import { InstallmentsReminderSubView } from "./installments/InstallmentsReminderSubView.js";
import { InstallmentsPresetCreatorSubView } from "./installments/InstallmentsPresetCreatorSubView.js";
import { InstallmentsScheduleTable } from "./installments/InstallmentsScheduleTable.js";
import { InstallmentsActionBar } from "./installments/InstallmentsActionBar.js";
if (typeof window !== "undefined") {
	void import("./patientInstallments.css");
}

export type { PatientInstallmentsModalProps };

export const PatientInstallmentsModal: React.FC<PatientInstallmentsModalProps> = (props) => {
	const { isOpen, onClose, patientName = "", onOpenBankInstallment } = props;
	const {
		plan, isContractLoading, activeSubView, setActiveSubView, selectedPaymentItemId, setSelectedPaymentItemId,
		selectedPaymentMethod, setSelectedPaymentMethod, customPayAmountRub, setCustomPayAmountRub,
		lastReceipt, setLastReceipt, selectedPreset, setSelectedPreset, newTotalRubles, setNewTotalRubles,
		newDownPaymentPercent, setNewDownPaymentPercent, newMonthsCount, setNewMonthsCount,
		reminderData, handleInitiateQuickPay, handleExecutePayment, handleCreateNewPlan,
	} = usePatientInstallmentsState(props);

	if (!isOpen) return null;

	const modalMarkup = (
		<div className="patient-installments-overlay" data-testid="patient-installments-overlay">
			<div className="patient-installments-modal" data-testid="patient-installments-modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
				{plan ? (
					<InstallmentsHeader
						plan={plan} patientName={patientName} lastReceipt={lastReceipt}
						onClose={onClose} onDismissReceipt={() => setLastReceipt(null)}
					/>
				) : (
					<div className="patient-installments-header">
						<div className="flex flex-col gap-0.5 min-w-0">
							<div className="flex items-center gap-2">
								<Wallet className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
								<span className="font-semibold text-sm text-[var(--ink)]" id="modal-title">
									Внутренняя рассрочка клиники (0%)
								</span>
							</div>
							<div className="text-xs text-[var(--ink-muted)] truncate">
								Пациент: <strong className="text-[var(--ink)]">{patientName || "Не выбран"}</strong>
							</div>
						</div>
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={onClose}
							data-testid="btn-close-installments"
							className="w-9 px-0"
							title="Закрыть"
							aria-label="Закрыть"
							leftIcon={<X className="w-4 h-4" />}
						/>
					</div>
				)}

				{plan && <InstallmentsKpiCards plan={plan} />}

				{plan && activeSubView === "quick_pay" && (
					<InstallmentsQuickPaySubView
						plan={plan} selectedPaymentItemId={selectedPaymentItemId}
						setSelectedPaymentItemId={setSelectedPaymentItemId}
						customPayAmountRub={customPayAmountRub} setCustomPayAmountRub={setCustomPayAmountRub}
						selectedPaymentMethod={selectedPaymentMethod} setSelectedPaymentMethod={setSelectedPaymentMethod}
						onCancel={() => setActiveSubView("schedule")} onExecutePayment={handleExecutePayment}
					/>
				)}

				{plan && reminderData && activeSubView === "reminder" && (
					<InstallmentsReminderSubView
						reminderData={reminderData} onCancel={() => setActiveSubView("schedule")}
					/>
				)}

				{activeSubView === "create_preset" && (
					<InstallmentsPresetCreatorSubView
						selectedPreset={selectedPreset} setSelectedPreset={setSelectedPreset}
						newTotalRubles={newTotalRubles} setNewTotalRubles={setNewTotalRubles}
						newDownPaymentPercent={newDownPaymentPercent} setNewDownPaymentPercent={setNewDownPaymentPercent}
						newMonthsCount={newMonthsCount} setNewMonthsCount={setNewMonthsCount}
						onCancel={() => setActiveSubView("schedule")} onCreatePlan={handleCreateNewPlan}
					/>
				)}

				{plan ? (
					<>
						<InstallmentsScheduleTable plan={plan} onInitiateQuickPay={handleInitiateQuickPay} />
						<InstallmentsActionBar
							activeSubView={activeSubView} setActiveSubView={setActiveSubView}
							isPlanCompleted={plan.status === "completed"}
							onInitiateQuickPay={() => handleInitiateQuickPay()}
							onOpenBankInstallment={onOpenBankInstallment}
						/>
					</>
				) : (
					activeSubView !== "create_preset" && (
						<div data-testid="installments-empty-state">
							<DenteEmptyState
								icon={<Wallet className="w-10 h-10" />}
								title={
									isContractLoading
										? "Загрузка договора рассрочки…"
										: "Активный договор рассрочки не найден"
								}
								description="Оформите внутренний график рассрочки без переплаты или отправьте заявку на банковскую рассрочку."
							>
								{!isContractLoading ? (
									<div className="flex flex-wrap items-center justify-center gap-2 mt-2">
										<DenteButton
											variant="primary"
											size="md"
											onClick={() => setActiveSubView("create_preset")}
											clinicalAutonomy
											data-testid="btn-empty-create-installment"
											leftIcon={<PlusCircle className="w-4 h-4" />}
										>
											Оформить рассрочку
										</DenteButton>
										{onOpenBankInstallment && (
											<DenteButton
												variant="secondary"
												size="md"
												onClick={onOpenBankInstallment}
												clinicalAutonomy
												leftIcon={<Landmark className="w-4 h-4" />}
											>
												Банковская рассрочка (QR)
											</DenteButton>
										)}
									</div>
								) : null}
							</DenteEmptyState>
						</div>
					)
				)}
			</div>
		</div>
	);

	if (typeof document !== "undefined") {
		return createPortal(modalMarkup, document.body);
	}
	return modalMarkup;
};

export default PatientInstallmentsModal;
