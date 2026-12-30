import React from "react";
import { DenteButton } from "../../ui/DenteButton";
import {
	BANK_INSTALLMENT_PROVIDERS,
	type BankInstallmentProviderConfig,
	type BankInstallmentProviderId,
} from "../bankInstallmentEngine";

export interface BankInstallmentProviderSelectorProps {
	readonly selectedProvider: BankInstallmentProviderId;
	readonly onProviderChange: (id: BankInstallmentProviderId) => void;
	readonly activeProviderConfig: BankInstallmentProviderConfig;
	readonly selectedTerm: number;
	readonly onSelectTerm: (term: number) => void;
}

export const BankInstallmentProviderSelector: React.FC<
	BankInstallmentProviderSelectorProps
> = ({
	selectedProvider,
	onProviderChange,
	activeProviderConfig,
	selectedTerm,
	onSelectTerm,
}) => {
	return (
		<div className="space-y-4">
			{/* Banking Partner Selector Tabs */}
			<div className="space-y-2">
				<span className="font-bold text-[var(--ink)] block">
					Выберите банк-партнер:
				</span>
				<div className="flex flex-wrap items-center gap-2">
					{(
						Object.keys(
							BANK_INSTALLMENT_PROVIDERS,
						) as BankInstallmentProviderId[]
					).map((pId) => {
						const p = BANK_INSTALLMENT_PROVIDERS[pId];
						const isActive = selectedProvider === pId;
						return (
							<DenteButton
								key={pId}
								variant="secondary"
								size="sm"
								onClick={() => onProviderChange(pId)}
								className={`bank-provider-tab ${isActive ? "active border-[var(--teal-border)] bg-[var(--teal-soft)] text-[var(--primary-text)]" : ""}`}
								data-testid={`provider-tab-${pId}`}
								leftIcon={
									<span
										className="w-2.5 h-2.5 rounded-full shrink-0"
										style={{ backgroundColor: p.logoColor }}
									/>
								}
							>
								{p.name}
							</DenteButton>
						);
					})}
				</div>
			</div>

			{/* Term Selector */}
			{activeProviderConfig.availableTermsMonths.length > 1 && (
				<div className="space-y-2">
					<span className="font-bold text-[var(--ink)] block">
						Срок рассрочки:
					</span>
					<div className="flex flex-wrap items-center gap-2">
						{activeProviderConfig.availableTermsMonths.map((m) => (
							<DenteButton
								key={m}
								variant="secondary"
								size="sm"
								onClick={() => onSelectTerm(m)}
								className={`bank-term-chip ${selectedTerm === m ? "active border-[var(--teal-border)] bg-[var(--teal-soft)] text-[var(--primary-text)]" : ""}`}
								data-testid={`term-chip-${m}`}
							>
								{m} {m % 10 === 1 && m % 100 !== 11 ? "месяц" : m % 10 >= 2 && m % 10 <= 4 && (m % 100 < 10 || m % 100 >= 20) ? "месяца" : "месяцев"}
							</DenteButton>
						))}
					</div>
				</div>
			)}
		</div>
	);
};
