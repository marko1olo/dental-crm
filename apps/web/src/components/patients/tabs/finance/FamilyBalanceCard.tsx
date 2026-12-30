import React from "react";
import { formatKopecksHumanRu, rublesToKopecks } from "@dental/shared";
import { FileCheck, Users } from "lucide-react";
import { DenteButton } from "../../../ui";

export interface FamilyBalanceCardProps {
	readonly familyGroupName?: string | null | undefined;
	readonly familyBalance: number;
	readonly onOpenFamilyTaxCertificate?: (() => void) | undefined;
}

export const FamilyBalanceCard: React.FC<FamilyBalanceCardProps> = ({
	familyGroupName,
	familyBalance,
	onOpenFamilyTaxCertificate,
}) => {
	const hasLinkedGroup = Boolean(familyGroupName?.trim()) || familyBalance !== 0;

	return (
		<div
			className="p-3 sm:p-3.5 rounded-2xl bg-[var(--paper-soft)] border border-[var(--glass-border)] shadow-xs flex flex-col justify-between gap-1.5"
			data-testid="family-balance-card"
		>
			<div className="flex items-start justify-between gap-2.5">
				<div className="flex items-center gap-3">
					<div className="w-11 h-11 rounded-xl bg-[var(--teal-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0 border border-[var(--primary)]/20">
						<Users className="w-6 h-6" />
					</div>
					<div>
						<span className="text-xs font-medium text-[var(--ink-muted)] block">
							Общий семейный аванс
						</span>
						<span className="text-xs text-[var(--muted)] block mt-0.5">
							{hasLinkedGroup ? (
								<>Группа: <strong>{familyGroupName || "Семейный счёт"}</strong></>
							) : (
								"Подключите родственников во вкладке «Семья»"
							)}
						</span>
					</div>
				</div>

				<span
					className={`text-[11px] font-semibold px-2.5 py-1 rounded-full border shrink-0 ${
						hasLinkedGroup
							? "bg-[var(--success-soft)] border-[var(--success-line)] text-[var(--success-ink)]"
							: "bg-[var(--paper)] border-[var(--glass-border)] text-[var(--ink-muted)]"
					}`}
				>
					{hasLinkedGroup ? "Общий доступ семьи" : "Нет семьи"}
				</span>
			</div>

			<div className="flex items-baseline gap-2 pt-1 flex-wrap sm:flex-nowrap justify-between">
				<div className="flex items-baseline gap-2">
					<span
						className="dente-money text-2xl sm:text-3xl font-black tracking-tight text-[var(--primary-text)] font-sans tabular-nums"
						data-testid="family-balance-amount-display"
					>
						{formatKopecksHumanRu(rublesToKopecks(familyBalance))}
					</span>
				</div>

				{hasLinkedGroup && onOpenFamilyTaxCertificate && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onOpenFamilyTaxCertificate}
						data-testid="btn-family-tax-certificate"
						className="px-3 text-xs font-medium gap-1.5 self-start sm:self-auto shadow-2xs"
						title="Оформить единую справку для налогового вычета"
						leftIcon={<FileCheck className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />}
					>
						<span>Справка для налогового вычета</span>
					</DenteButton>
				)}
			</div>

			<p className="text-[11px] text-[var(--muted)] m-0 leading-normal border-t border-[var(--glass-border)] pt-2.5">
				Родители и дети могут списывать средства с единого семейного депозита без повторных переводов.
			</p>
		</div>
	);
};
