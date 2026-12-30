/**
 * apps/web/src/components/patients/family/familyWalletModal/FamilyDepositPaymentMethods.tsx
 * Payment method selection buttons (Card, Cash, SBP QR).
 * Mandate 8b: strictly <= 120 lines.
 */

import { Coins, CreditCard, QrCode } from "lucide-react";
import React from "react";
import { DenteButton } from "../../../ui";
import type { TopupPaymentMethod } from "./types";

export interface FamilyDepositPaymentMethodsProps {
	readonly topupMethod: TopupPaymentMethod;
	readonly setTopupMethod: (val: TopupPaymentMethod) => void;
}

export const FamilyDepositPaymentMethods: React.FC<FamilyDepositPaymentMethodsProps> =
	React.memo(function FamilyDepositPaymentMethods({
		topupMethod,
		setTopupMethod,
	}) {
		return (
			<div>
				<span className="text-xs font-semibold text-[var(--ink)] block mb-1.5">
					Способ внесения:
				</span>
				<div className="grid grid-cols-3 gap-2">
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={() => setTopupMethod("card")}
						className={`rounded-xl ${
							topupMethod === "card"
								? "border-[var(--primary)] bg-[var(--teal-soft)] text-[var(--primary-text)]"
								: ""
						}`}
						leftIcon={<CreditCard className="w-4 h-4 shrink-0" />}
					>
						<span>Карта</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={() => setTopupMethod("cash")}
						className={`rounded-xl ${
							topupMethod === "cash"
								? "border-[var(--primary)] bg-[var(--teal-soft)] text-[var(--primary-text)]"
								: ""
						}`}
						leftIcon={<Coins className="w-4 h-4 shrink-0" />}
					>
						<span>Наличные</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={() => setTopupMethod("sbp")}
						className={`rounded-xl ${
							topupMethod === "sbp"
								? "border-[var(--primary)] bg-[var(--teal-soft)] text-[var(--primary-text)]"
								: ""
						}`}
						leftIcon={<QrCode className="w-4 h-4 shrink-0" />}
					>
						<span>СБП QR</span>
					</DenteButton>
				</div>
			</div>
		);
	});
