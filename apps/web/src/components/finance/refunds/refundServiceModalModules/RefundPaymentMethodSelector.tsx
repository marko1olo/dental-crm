import React from "react";
import { DenteSelect } from "../../../ui";
import { REFUND_REASON_LABELS, type RefundReasonCategory } from "@dental/shared";
import { isRecordKey } from "../../../../utils/typeGuards";
import { Coins, CreditCard, QrCode, Wallet } from "lucide-react";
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
				<DenteSelect
					label="2. Причина возврата:"
					value={reasonCategory}
					onChange={(val) => {
						if (isRecordKey(val, REFUND_REASON_LABELS)) {
							setReasonCategory(val);
						}
					}}
					options={Object.entries(REFUND_REASON_LABELS).map(([cat, label]) => ({
						value: cat,
						label,
					}))}
				/>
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
