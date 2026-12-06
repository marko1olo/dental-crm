import React from "react";
import { Coins, CreditCard, QrCode, Wallet } from "lucide-react";
import { REFUND_REASON_LABELS, type RefundReasonCategory } from "@dental/shared";
import { isRecordKey } from "../../../../utils/typeGuards";
import { DenteButton } from "../../../ui";
import type { RefundPaymentMethod } from "./types";

export interface RefundPaymentMethodSelectorProps {
	readonly reasonCategory: RefundReasonCategory;
	readonly setReasonCategory: (category: RefundReasonCategory) => void;
	readonly paymentMethod: RefundPaymentMethod;
	readonly setPaymentMethod: (method: RefundPaymentMethod) => void;
}

const REFUND_PAYMENT_METHODS: ReadonlyArray<{
	readonly value: RefundPaymentMethod;
	readonly label: string;
	readonly icon: React.ReactNode;
}> = [
	{ value: "card", label: "Карта", icon: <CreditCard className="w-4 h-4 shrink-0" /> },
	{ value: "sbp", label: "СБП", icon: <QrCode className="w-4 h-4 shrink-0" /> },
	{ value: "cash", label: "Нал", icon: <Coins className="w-4 h-4 shrink-0" /> },
	{ value: "advance_deposit", label: "Аванс", icon: <Wallet className="w-4 h-4 shrink-0" /> },
];

export const RefundPaymentMethodSelector: React.FC<RefundPaymentMethodSelectorProps> = ({
	reasonCategory,
	setReasonCategory,
	paymentMethod,
	setPaymentMethod,
}) => {
	return (
		<div className="space-y-3">
			<div>
				<label className="block text-xs font-bold text-[var(--muted,#64748b)] mb-1.5">
					2. Причина возврата:
				</label>
				<select
					value={reasonCategory}
					onChange={(e) => {
						if (isRecordKey(e.target.value, REFUND_REASON_LABELS)) {
							setReasonCategory(e.target.value);
						}
					}}
					className="w-full h-9 max-md:h-11 max-md:min-h-[44px] px-3 rounded-xl border border-[var(--border,#e2e8f0)] bg-[var(--paper,#ffffff)] text-xs font-medium text-[var(--ink,#0f172a)] focus:ring-2 focus:ring-amber-500 outline-none"
				>
					{Object.entries(REFUND_REASON_LABELS).map(([cat, label]) => (
						<option key={cat} value={cat}>
							{label}
						</option>
					))}
				</select>
			</div>

			<div>
				<label className="block text-xs font-bold text-[var(--muted,#64748b)] mb-1.5">
					3. Способ возврата средств:
				</label>
				<div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
					{REFUND_PAYMENT_METHODS.map((item) => {
						const active = paymentMethod === item.value;
						return (
							<DenteButton
								key={item.value}
								type="button"
								variant={active ? "secondary" : "ghost"}
								size="sm"
								onClick={() => setPaymentMethod(item.value)}
								aria-pressed={active}
								className={
									active
										? "!bg-[var(--primary)]/15 !border-[var(--primary)] !text-[var(--primary-text,var(--primary))]"
										: "border border-[var(--line)] bg-[var(--paper)]"
								}
							>
								{item.icon}
								<span>{item.label}</span>
							</DenteButton>
						);
					})}
				</div>
			</div>
		</div>
	);
};
