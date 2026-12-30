/**
 * apps/web/src/components/patients/family/familyWalletModal/FamilyPooledBalanceCard.tsx
 * Aggregated family pooled balance display card with quick action buttons.
 * Mandate 8b: strictly <= 120 lines.
 */

import { ArrowDownRight, Plus, Wallet } from "lucide-react";
import React from "react";
import { money } from "../../../../AppHelpers";
import { DenteButton } from "../../../ui";
import type { FamilyWalletTab } from "./types";

export interface FamilyPooledBalanceCardProps {
	readonly familyBalanceNumeric: number;
	readonly onNavigateTab: (tab: FamilyWalletTab) => void;
}

export const FamilyPooledBalanceCard: React.FC<FamilyPooledBalanceCardProps> =
	React.memo(function FamilyPooledBalanceCard({
		familyBalanceNumeric,
		onNavigateTab,
	}) {
		return (
			<div
				data-testid="family-wallet-pooled-balance"
				className="pb-3 sm:pb-4 border-b border-[var(--line)] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5 sm:gap-3"
			>
				<div>
					<div className="flex items-center gap-1.5 text-xs text-[var(--muted)] font-medium">
						<Wallet className="w-4 h-4 text-[var(--teal-text)]" />
						<span>Общий семейный депозит</span>
					</div>
					<div className="dente-money font-sans tabular-nums whitespace-nowrap text-2xl font-black text-[var(--teal-text)] tracking-tight mt-1">
						{money(familyBalanceNumeric)}
					</div>
					<p className="text-[11px] text-[var(--muted)] m-0 mt-0.5">
						Подходит для оплаты процедур любого члена семьи без комиссии.
					</p>
				</div>

				<div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={() => onNavigateTab("topup")}
						className="flex-1 sm:flex-initial rounded-xl whitespace-nowrap"
						leftIcon={<Plus className="w-4 h-4 shrink-0" />}
					>
						<span>Пополнить</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={() => onNavigateTab("spend")}
						className="flex-1 sm:flex-initial rounded-xl whitespace-nowrap"
						leftIcon={<ArrowDownRight className="w-4 h-4 shrink-0" />}
					>
						<span>Оплатить</span>
					</DenteButton>
				</div>
			</div>
		);
	});
