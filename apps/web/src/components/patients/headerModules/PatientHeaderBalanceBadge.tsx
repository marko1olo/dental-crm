import { Wallet } from "lucide-react";
import React from "react";
import { formatKopecksHumanRu, rublesToKopecks } from "@dental/shared";
import { useAppStore } from "../../../store/appStore";
import { usePatientStore } from "../../../store/patientStore";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";

export interface PatientHeaderBalanceBadgeProps {
	readonly patientId?: string | undefined;
	readonly patientFullName?: string | undefined;
	readonly balance: number;
}

export const PatientHeaderBalanceBadge: React.FC<
	PatientHeaderBalanceBadgeProps
> = ({ patientId, patientFullName, balance }) => {
	const handleQuickFinanceNav = () => {
		if (patientId) {
			usePatientStore.getState().setSelectedPatientId(patientId);
		}
		useAppStore.getState().setCurrentView("finance");
		showToast(
			patientFullName ? `Открыта касса: ${patientFullName}` : "Открыта касса",
			"info",
		);
	};

	const balanceText =
		balance > 0
			? `+${formatKopecksHumanRu(rublesToKopecks(balance))}`
			: balance < 0
				? `Долг: ${formatKopecksHumanRu(rublesToKopecks(Math.abs(balance)))}`
				: "0 ₽";

	const tooltip =
		balance > 0
			? "Аванс и депозит пациента. Открыть кассу"
			: balance < 0
				? "Задолженность за оказанные услуги. Открыть кассу"
				: "Баланс нулевой — все услуги оплачены. Открыть кассу";

	const badgeColorClasses =
		balance > 0
			? "bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/15"
			: balance < 0
				? "bg-rose-500/10 text-rose-800 dark:text-rose-300 border-rose-500/30 hover:bg-rose-500/15"
				: "bg-[var(--paper-soft)] text-[var(--muted)] border-[var(--line)] hover:bg-[var(--paper)]";

	return (
		<DenteButton
			type="button"
			variant="secondary"
			onClick={handleQuickFinanceNav}
			className={`px-3 rounded-xl text-xs font-mono font-bold shrink-0 whitespace-nowrap gap-1.5 shadow-2xs ${badgeColorClasses}`}
			title={tooltip}
			data-testid="header-balance-badge"
			leftIcon={<Wallet size={14} className="shrink-0 opacity-80" />}
		>
			<span>{balanceText}</span>
		</DenteButton>
	);
};
