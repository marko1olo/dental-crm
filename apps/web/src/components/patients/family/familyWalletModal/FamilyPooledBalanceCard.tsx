/**
 * apps/web/src/components/patients/family/familyWalletModal/FamilyPooledBalanceCard.tsx
 * Aggregated family pooled balance display card with quick action buttons.
 * Mandate 8b: strictly <= 120 lines.
 */

import { ArrowDownRight, Plus, Wallet } from "lucide-react";
import React from "react";
import { useClinicLocale } from "../../../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../../../i18n/formatDisplayMoney";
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
		const clinicLocale = useClinicLocale();
		const hasPositiveBalance = familyBalanceNumeric > 0;
		const formattedBalance = formatMajorDisplayMoney(familyBalanceNumeric, {
			currencyCode: clinicLocale.currencyCode,
			locale: clinicLocale.staffUiLocale,
			trimWholeFraction: true,
		});

		return (
			<div
				data-testid="family-wallet-pooled-balance"
				className="pb-2.5 sm:pb-3 border-b border-[var(--line-subtle)] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5 sm:gap-3"
			>
				<div>
					<div className="flex items-center gap-1.5 text-xs text-[var(--muted)] font-medium">
						<Wallet className={`w-4 h-4 ${hasPositiveBalance ? "text-[var(--teal-text)]" : "text-[var(--ink-muted)]"}`} />
						<span>Общий семейный депозит</span>
					</div>
					<div
						className={`dente-money font-sans tabular-nums whitespace-nowrap text-2xl font-bold tracking-tight mt-0.5 ${
							hasPositiveBalance ? "text-[var(--teal-text)]" : "text-[var(--ink-muted)]"
						}`}
					>
						{formattedBalance}
					</div>
					<p className="text-[11px] text-[var(--muted)] m-0 mt-0.5">
						Общий баланс для оплаты лечения любого члена семьи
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
					{hasPositiveBalance && (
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
					)}
				</div>
			</div>
		);
	});
