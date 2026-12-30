/**
 * apps/web/src/components/patients/family/familyWalletModal/FamilyWalletSpendSection.tsx
 * Spend section for Family Pooled Deposit.
 * Mandate 8b: strictly <= 120 lines.
 */

import { ArrowDownRight } from "lucide-react";
import React from "react";
import { money } from "../../../../AppHelpers";
import { DenteButton, DenteInput, DenteSelect } from "../../../ui";
import type { FamilyGroupDetails, FamilyMemberItem } from "./types";

export interface FamilyWalletSpendSectionProps {
	readonly familyData: FamilyGroupDetails | null;
	readonly familyBalanceNumeric: number;
	readonly spendPatientId: string;
	readonly setSpendPatientId: (val: string) => void;
	readonly spendAmount: string;
	readonly setSpendAmount: (val: string) => void;
	readonly membersList: readonly FamilyMemberItem[];
	readonly submitting: boolean;
	readonly spendAmountInputId: string;
	readonly onSubmitSpend: () => void;
}

export const FamilyWalletSpendSection: React.FC<FamilyWalletSpendSectionProps> =
	React.memo(function FamilyWalletSpendSection({
		familyData,
		familyBalanceNumeric,
		spendPatientId,
		setSpendPatientId,
		spendAmount,
		setSpendAmount,
		membersList,
		submitting,
		spendAmountInputId,
		onSubmitSpend,
	}) {
		const spendPatientSelectId = `${spendAmountInputId}-patient`;

		return (
			<div className="flex flex-col gap-4">
				<div className="p-3 rounded-xl bg-[var(--paper)] border border-[var(--line)] flex items-center justify-between shadow-2xs">
					<span className="text-xs text-[var(--muted)]">
						Доступный семейный остаток:
					</span>
					<span className="dente-money text-base font-bold text-[var(--primary-text)] font-sans tabular-nums">
						{money(familyBalanceNumeric)}
					</span>
				</div>

				<DenteSelect
					id={spendPatientSelectId}
					label="Пациент, получающий лечение:"
					value={spendPatientId}
					onChange={setSpendPatientId}
					options={membersList.map((m) => ({
						value: m.id,
						label: `${m.fullName}${m.id === familyData?.headPatientId ? " (Глава семьи)" : ""}`,
					}))}
				/>

				<DenteInput
					id={spendAmountInputId}
					data-testid="family-spend-amount-input"
					label="Сумма к списанию (₽):"
					type="number"
					step="any"
					placeholder="Сумма по плану лечения или чеку"
					value={spendAmount}
					onChange={(e) => setSpendAmount(e.target.value)}
					className="dente-money font-semibold font-sans tabular-nums"
				/>

				<DenteButton
					type="button"
					variant="primary"
					size="md"
					data-testid="family-spend-submit-btn"
					onClick={onSubmitSpend}
					className="w-full"
					leftIcon={<ArrowDownRight className="w-4 h-4 shrink-0" />}
				>
					<span>
						{submitting ? "Списание..." : "Списать с семейного баланса"}
					</span>
				</DenteButton>
			</div>
		);
	});
