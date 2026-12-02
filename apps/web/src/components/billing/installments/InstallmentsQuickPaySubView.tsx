/**
 * apps/web/src/components/billing/installments/InstallmentsQuickPaySubView.tsx
 *
 * Quick tranche payment panel for PatientInstallmentsModal.
 */

import React from "react";
import { Check, CreditCard } from "lucide-react";
import { formatKopecksRu } from "@dental/shared";
import { DenteButton, DenteSegmented, DenteSelect } from "../../ui";
import type { InstallmentPlan } from "../installmentsEngine.js";

interface InstallmentsQuickPaySubViewProps {
	readonly plan: InstallmentPlan;
	readonly selectedPaymentItemId: string | null;
	readonly setSelectedPaymentItemId: (id: string) => void;
	readonly customPayAmountRub: string;
	readonly setCustomPayAmountRub: (val: string) => void;
	readonly selectedPaymentMethod: "card" | "cash" | "sbp";
	readonly setSelectedPaymentMethod: (m: "card" | "cash" | "sbp") => void;
	readonly onCancel: () => void;
	readonly onExecutePayment: () => void;
}

const PAYMENT_METHOD_OPTIONS = [
	{ value: "card", label: "Карта" },
	{ value: "cash", label: "Нал" },
	{ value: "sbp", label: "СБП 0%" },
] as const;

export const InstallmentsQuickPaySubView: React.FC<InstallmentsQuickPaySubViewProps> = ({
	plan,
	selectedPaymentItemId,
	setSelectedPaymentItemId,
	customPayAmountRub,
	setCustomPayAmountRub,
	selectedPaymentMethod,
	setSelectedPaymentMethod,
	onCancel,
	onExecutePayment,
}) => {
	const itemOptions = plan.schedule.map((item) => ({
		value: item.id,
		label: `${item.title} — ${formatKopecksRu(item.amountKopecks)}${item.paidKopecks >= item.amountKopecks ? " (Оплачен)" : ""}`,
		disabled: item.paidKopecks >= item.amountKopecks,
	}));

	return (
		<div className="p-4 bg-[var(--paper-soft)] border-b border-[var(--line)]" data-testid="section-quick-pay">
			<div className="flex items-center justify-between mb-3">
				<span className="font-bold text-xs tracking-normal text-[var(--ink)] flex items-center gap-1.5">
					<CreditCard className="w-3.5 h-3.5 text-[var(--primary)]" />
					<span>Внести взнос по рассрочке</span>
				</span>
				<DenteButton variant="ghost" size="sm" onClick={onCancel} clinicalAutonomy>
					Отмена
				</DenteButton>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
				<DenteSelect
					label="Целевой взнос"
					value={selectedPaymentItemId || ""}
					onChange={setSelectedPaymentItemId}
					options={itemOptions}
				/>

				<div className="flex flex-col gap-1.5">
					<label className="text-xs font-medium leading-4 text-[var(--ink-2)]">Сумма к оплате (₽)</label>
					<input
						type="number"
						value={customPayAmountRub}
						onChange={(e) => setCustomPayAmountRub(e.target.value)}
						className="w-full h-9 px-3 text-xs font-mono font-bold rounded-lg border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] outline-none focus:border-[var(--primary)]"
					/>
				</div>

				<div className="flex flex-col gap-1.5">
					<span className="text-xs font-medium leading-4 text-[var(--ink-2)]">Способ оплаты</span>
					<DenteSegmented
						options={[...PAYMENT_METHOD_OPTIONS]}
						value={selectedPaymentMethod}
						onChange={setSelectedPaymentMethod}
						size="sm"
						fullWidth
						ariaLabel="Способ оплаты взноса"
					/>
				</div>
			</div>

			<div className="mt-3 flex justify-end gap-2">
				<DenteButton
					variant="primary"
					size="md"
					onClick={onExecutePayment}
					clinicalAutonomy
					data-testid="btn-confirm-installment-payment"
					leftIcon={<Check className="w-4 h-4" />}
				>
					Пробить чек и закрыть взнос
				</DenteButton>
			</div>
		</div>
	);
};
