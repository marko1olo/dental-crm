/**
 * apps/web/src/components/patients/family/familyWalletModal/FamilyDepositTopupSection.tsx
 * Topup section for Family Pooled Deposit. Mandate 8b: strictly <= 120 lines.
 */
import { CheckCircle2, Info } from "lucide-react";
import React from "react";
import { DenteButton, DenteInput, DenteSelect } from "../../../ui";
import { FamilyDepositPaymentMethods } from "./FamilyDepositPaymentMethods";
import { FamilyDepositPresetTiles } from "./FamilyDepositPresetTiles";
import type { FamilyDepositTopupSectionProps } from "./types";

export type { FamilyDepositTopupSectionProps } from "./types";

export const FamilyDepositTopupSection: React.FC<FamilyDepositTopupSectionProps> =
	React.memo(function FamilyDepositTopupSection(props) {
		const {
			topupAmount,
			setTopupAmount,
			topupPayerId,
			setTopupPayerId,
			topupMethod,
			setTopupMethod,
			topupComment,
			setTopupComment,
			membersList,
			submitting,
			topupAmountInputId,
			onSubmitTopup,
		} = props;

		return (
			<div className="flex flex-col gap-4">
				<div className="p-3 rounded-xl bg-teal-500/10 border border-teal-500/20 text-xs text-teal-950 dark:text-teal-200 flex items-start gap-2 shadow-2xs">
					<Info className="w-4 h-4 shrink-0 text-teal-600 dark:text-teal-400 mt-0.5" />
					<span>
						Пополнение зачисляется в общий фонд и доступно всей семье.
					</span>
				</div>

				<FamilyDepositPresetTiles onSelectAmount={setTopupAmount} />

				<DenteInput
					id={topupAmountInputId}
					data-testid="family-topup-amount-input"
					label="Сумма к пополнению (₽):"
					type="number"
					step="any"
					placeholder="Например, 5000"
					value={topupAmount}
					onChange={(e) => setTopupAmount(e.target.value)}
					className="font-semibold"
				/>

				{membersList.length > 1 && (
					<DenteSelect
						id={`${topupAmountInputId}-payer`}
						label="Плательщик (кто вносит средства):"
						value={topupPayerId}
						onChange={setTopupPayerId}
						options={membersList.map((m) => ({
							value: m.id,
							label: `${m.fullName}${m.phone ? ` (${m.phone})` : ""}`,
						}))}
					/>
				)}

				<FamilyDepositPaymentMethods
					topupMethod={topupMethod}
					setTopupMethod={setTopupMethod}
				/>

				<DenteInput
					id={`${topupAmountInputId}-comment`}
					label="Примечание к операции (опционально):"
					type="text"
					placeholder="Например, аванс на лечение"
					value={topupComment}
					onChange={(e) => setTopupComment(e.target.value)}
				/>

				<DenteButton
					type="button"
					variant="primary"
					size="md"
					data-testid="family-topup-submit-btn"
					onClick={onSubmitTopup}
					className="w-full rounded-xl"
					leftIcon={<CheckCircle2 className="w-4 h-4 shrink-0" />}
				>
					<span>
						{submitting ? "Пополнение..." : "Внести средства на счет семьи"}
					</span>
				</DenteButton>
			</div>
		);
	});
