import { Users, Wallet } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui";
import { money } from "../../../utils/formatters";
import type { FamilyGroupData } from "./familyWidgetTypes";

export interface FamilyWalletSectionProps {
	readonly familyData: FamilyGroupData | null;
	readonly isLoadingFamily: boolean;
	readonly onOpenModal: () => void;
}

export const FamilyWalletSection: React.FC<FamilyWalletSectionProps> = React.memo(({
	familyData,
	isLoadingFamily,
	onOpenModal,
}) => {
	return (
		<div className="flex flex-col gap-2 p-2.5 rounded-lg bg-[var(--paper-soft)] min-w-0 overflow-hidden">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<span className="flex items-center gap-1.5 font-semibold text-xs text-[var(--ink)] whitespace-nowrap">
					<Users className="w-3.5 h-3.5 text-[var(--primary-text,var(--accent-text))] shrink-0" aria-hidden="true" />
					<span>Семейный счёт</span>
				</span>
				{familyData ? (
					<span className="font-mono font-bold text-xs text-[var(--primary-text,var(--accent-text))] bg-[var(--teal-surface)] px-2 py-0.5 rounded whitespace-nowrap">
						Баланс: {money(familyData.balance ?? familyData.sharedBalanceRub ?? 0)}
					</span>
				) : (
					<span className="text-xs text-[var(--muted)] whitespace-nowrap">
						{isLoadingFamily ? "Загрузка..." : "Индивидуальный счёт"}
					</span>
				)}
			</div>
			{familyData ? (
				<div className="text-xs text-[var(--muted)]">
					<span>Группа: <strong>{familyData.name}</strong></span>
					{familyData.members?.length ? (
						<p className="mt-0.5 mb-0 text-xs">Участников: {familyData.members.length} чел.</p>
					) : null}
				</div>
			) : (
				<p className="text-xs text-[var(--muted)] m-0 leading-relaxed">
					Пациент обслуживается с индивидуальным балансом. При объединении с родственниками доступен единый семейный кошелёк.
				</p>
			)}
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				fullWidth
				data-testid="widget-open-family-wallet-btn"
				onClick={onOpenModal}
				leftIcon={<Wallet className="w-3.5 h-3.5 text-[var(--primary-text,var(--accent-text))] shrink-0" aria-hidden="true" />}
				className="mt-auto whitespace-normal text-center"
			>
				<span>Семейный кошелёк</span>
			</DenteButton>
		</div>
	);
});

FamilyWalletSection.displayName = "FamilyWalletSection";
