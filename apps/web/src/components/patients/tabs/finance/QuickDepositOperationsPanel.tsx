import React, { useId, useState } from "react";
import type { WorldCurrencyCode } from "@dental/shared";
import { ArrowDownRight, ArrowUpRight, CheckCircle2, Coins, CreditCard, Plus, QrCode, Receipt, Users, Wallet } from "lucide-react";
import { useClinicLocale } from "../../../../i18n/ClinicLocaleContext";
import {
	formatMajorDisplayMoney,
	getCurrencyInputMeta,
	parseNonNegativeMajorDraft,
} from "../../../../i18n/formatDisplayMoney";
import { showToast } from "../../../GlobalToast";
import { DenteButton, DenteInput, DenteSegmented } from "../../../ui";
import { PRESET_CHARGE_AMOUNTS, PRESET_TOPUP_AMOUNTS } from "./constants";
import type { OperationMode, PaymentMethod, TargetWallet } from "./types";

export interface QuickDepositOperationsPanelProps {
	readonly personalBalance: number;
	readonly disabled?: boolean;
	readonly isSubmitting: boolean;
	readonly onExecute: (amount: number, mode: OperationMode, target: TargetWallet, method: PaymentMethod) => void;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const QuickDepositOperationsPanel: React.FC<QuickDepositOperationsPanelProps> = ({
	personalBalance,
	disabled = false,
	isSubmitting,
	onExecute,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const inputMeta = getCurrencyInputMeta(effectiveCurrency);
	const moneyOpts = {
		currencyCode: effectiveCurrency,
		locale: effectiveLocale,
		trimWholeFraction: true,
	};
	const zeroLabel = formatMajorDisplayMoney(0, moneyOpts);
	const customInputId = useId();
	const [activeMode, setActiveMode] = useState<OperationMode>("topup");
	const [targetWallet, setTargetWallet] = useState<TargetWallet>("personal");
	const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("card");
	const [customAmountStr, setCustomAmountStr] = useState<string>("");
	const [customAmountError, setCustomAmountError] = useState<string | null>(null);

	const handleSubmit = (e: React.FormEvent) => {
		e.preventDefault();
		if (disabled || isSubmitting) return;
		const parsed = parseNonNegativeMajorDraft(customAmountStr, effectiveCurrency);
		if (parsed.kind !== "valid" || parsed.majorAmount <= 0) {
			const msg =
				effectiveCurrency === "RUB"
					? `Введите сумму больше ${zeroLabel} цифрами, например 7 500 или 1 250,50.`
					: `Введите сумму больше ${zeroLabel} цифрами, например ${inputMeta.example}.`;
			setCustomAmountError(msg);
			showToast(msg, "warning");
			return;
		}
		setCustomAmountError(null);
		onExecute(parsed.majorAmount, activeMode, targetWallet, paymentMethod);
		setCustomAmountStr("");
	};

	const handlePresetExecute = (amt: number) => {
		if (disabled || isSubmitting) return;
		if (amt <= 0) {
			showToast("На балансе нет доступного аванса", "warning");
			return;
		}
		onExecute(amt, activeMode, targetWallet, paymentMethod);
	};

	return (
		<div className="p-3 sm:p-3.5 rounded-2xl bg-[var(--paper)] border border-[var(--line)] shadow-xs flex flex-col gap-2.5" data-testid="quick-deposit-operations-panel">
			<div className="flex items-center justify-between gap-2 flex-wrap pb-2 border-b border-[var(--line)]">
				<div className="flex items-center gap-2">
					<Receipt className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
					<h3 className="text-base font-semibold m-0 text-[var(--ink)]">Аванс и списание</h3>
				</div>
				<DenteSegmented<OperationMode>
					size="sm"
					value={activeMode}
					onChange={setActiveMode}
					ariaLabel="Тип операции по балансу"
					options={[
						{
							value: "topup",
							label: "Пополнение",
							testId: "btn-mode-topup",
							icon: <ArrowUpRight className="w-4 h-4 shrink-0" />,
						},
						{
							value: "charge",
							label: "Списание",
							testId: "btn-mode-charge",
							icon: <ArrowDownRight className="w-4 h-4 shrink-0" />,
						},
					]}
				/>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
				<div className="flex flex-col gap-1">
					<span className="text-xs font-medium text-[var(--ink-muted)]">Куда зачислить</span>
					<div className="flex flex-wrap gap-2">
						<DenteButton
							type="button"
							variant="secondary"
							multiline
							aria-pressed={targetWallet === "personal"}
							data-testid="btn-target-personal"
							onClick={() => setTargetWallet("personal")}
							className={`flex-1 min-w-fit min-h-[44px] md:min-h-[36px] px-3 rounded-xl md:rounded-lg text-sm font-medium gap-2 [&>span:last-child]:w-auto ${
								targetWallet === "personal"
									? "bg-[var(--primary-soft)] hover:bg-[var(--primary-soft)] ring-1 ring-inset ring-[var(--primary)] text-[var(--primary-text)] shadow-2xs"
									: ""
							}`}
							leftIcon={<Wallet className="w-4 h-4 shrink-0" />}
						>
							Личный
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							multiline
							aria-pressed={targetWallet === "family"}
							data-testid="btn-target-family"
							onClick={() => setTargetWallet("family")}
							className={`flex-1 min-w-fit min-h-[44px] md:min-h-[36px] px-3 rounded-xl md:rounded-lg text-sm font-medium gap-2 [&>span:last-child]:w-auto ${
								targetWallet === "family"
									? "bg-[var(--primary-soft)] hover:bg-[var(--primary-soft)] ring-1 ring-inset ring-[var(--primary)] text-[var(--primary-text)] shadow-2xs"
									: ""
							}`}
							leftIcon={<Users className="w-4 h-4 shrink-0" />}
						>
							Семейный
						</DenteButton>
					</div>
				</div>

				<div className="flex flex-col gap-1.5">
					<span className="text-xs font-medium text-[var(--ink-muted)]">Способ оплаты</span>
					<div className="flex flex-wrap gap-2">
						<DenteButton
							type="button"
							variant="secondary"
							multiline
							aria-pressed={paymentMethod === "card"}
							data-testid="btn-method-card"
							onClick={() => setPaymentMethod("card")}
							className={`flex-1 min-w-fit min-h-[44px] md:min-h-[36px] px-2.5 rounded-xl md:rounded-lg text-xs sm:text-sm font-medium gap-1.5 [&>span:last-child]:w-auto ${
								paymentMethod === "card"
									? "bg-[var(--primary-soft)] hover:bg-[var(--primary-soft)] ring-1 ring-inset ring-[var(--primary)] text-[var(--primary-text)] shadow-2xs"
									: ""
							}`}
							leftIcon={<CreditCard className="w-4 h-4 shrink-0" />}
						>
							Карта
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							multiline
							aria-pressed={paymentMethod === "cash"}
							data-testid="btn-method-cash"
							onClick={() => setPaymentMethod("cash")}
							className={`flex-1 min-w-fit min-h-[44px] md:min-h-[36px] px-2.5 rounded-xl md:rounded-lg text-xs sm:text-sm font-medium gap-1.5 [&>span:last-child]:w-auto ${
								paymentMethod === "cash"
									? "bg-[var(--primary-soft)] hover:bg-[var(--primary-soft)] ring-1 ring-inset ring-[var(--primary)] text-[var(--primary-text)] shadow-2xs"
									: ""
							}`}
							leftIcon={<Coins className="w-4 h-4 shrink-0" />}
						>
							Наличные
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							multiline
							aria-pressed={paymentMethod === "sbp"}
							data-testid="btn-method-sbp"
							onClick={() => setPaymentMethod("sbp")}
							className={`flex-1 min-w-fit min-h-[44px] md:min-h-[36px] px-2.5 rounded-xl md:rounded-lg text-xs sm:text-sm font-medium gap-1.5 [&>span:last-child]:w-auto ${
								paymentMethod === "sbp"
									? "bg-[var(--primary-soft)] hover:bg-[var(--primary-soft)] ring-1 ring-inset ring-[var(--primary)] text-[var(--primary-text)] shadow-2xs"
									: ""
							}`}
							leftIcon={<QrCode className="w-4 h-4 shrink-0" />}
						>
							СБП
						</DenteButton>
					</div>
				</div>
			</div>

			<div className="flex flex-col gap-2">
				<span className="text-xs font-medium text-[var(--ink-muted)]">{activeMode === "topup" ? "Сумма пополнения" : "Сумма списания"}</span>
				<div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
					{activeMode === "topup" ? PRESET_TOPUP_AMOUNTS.map((amt) => (
						<DenteButton key={amt} type="button" variant="secondary" data-testid={`btn-quick-deposit-${amt}`} aria-busy={isSubmitting} onClick={() => handlePresetExecute(amt)} className="h-11 md:h-9 px-3 rounded-xl md:rounded-lg text-sm font-sans tracking-tight font-medium tabular-nums gap-1.5 shadow-2xs" leftIcon={<Plus className="w-4 h-4 text-[var(--primary-text)] shrink-0" />}>
							<span>{formatMajorDisplayMoney(amt, moneyOpts)}</span>
						</DenteButton>
					)) : (
						<>
							{PRESET_CHARGE_AMOUNTS.map((amt) => (
								<DenteButton key={amt} type="button" variant="secondary" data-testid={`btn-quick-charge-${amt}`} aria-busy={isSubmitting} onClick={() => handlePresetExecute(amt)} className="h-11 md:h-9 px-3 rounded-xl md:rounded-lg border-[var(--danger-soft)] bg-[var(--danger-soft)]/50 hover:bg-[var(--danger-soft)] text-[var(--danger)] text-sm font-sans tracking-tight font-medium tabular-nums gap-1.5 shadow-2xs" leftIcon={<ArrowDownRight className="w-4 h-4 shrink-0" />}>
									<span>−{formatMajorDisplayMoney(amt, moneyOpts)}</span>
								</DenteButton>
							))}
							<DenteButton key="all" type="button" variant="secondary" multiline data-testid="btn-quick-charge-all" aria-busy={isSubmitting} onClick={() => handlePresetExecute(personalBalance)} className="min-h-[44px] md:min-h-[36px] px-3 rounded-xl md:rounded-lg border-[var(--danger-soft)] bg-[var(--danger-soft)]/50 hover:bg-[var(--danger-soft)] text-[var(--danger)] text-xs font-medium gap-1 shadow-2xs [&>span:last-child]:w-auto">
								Весь аванс ({formatMajorDisplayMoney(personalBalance, moneyOpts)})
							</DenteButton>
						</>
					)}
				</div>
			</div>

			<form onSubmit={handleSubmit} className="flex items-start gap-2.5 flex-wrap sm:flex-nowrap pt-1">
				<DenteInput
					id={customInputId}
					type="text"
					inputMode={inputMeta.inputMode}
					data-testid="input-custom-deposit-amount"
					value={customAmountStr}
					error={customAmountError ?? undefined}
					onChange={(e) => {
						setCustomAmountStr(e.target.value);
						if (customAmountError) setCustomAmountError(null);
					}}
					placeholder={
						effectiveCurrency === "RUB"
							? "Сумма, например 7 500"
							: `Сумма, например ${inputMeta.example}`
					}
					containerClassName="flex-1 min-w-[200px]"
					className="font-sans tabular-nums font-medium"
				/>
				<DenteButton type="submit" variant="secondary" data-testid="btn-submit-custom-deposit" aria-busy={isSubmitting} className="w-full sm:w-auto min-h-[44px] h-11 md:min-h-[36px] md:h-9 px-4 rounded-xl md:rounded-lg text-sm font-medium gap-2 shadow-xs whitespace-nowrap shrink-0" leftIcon={<CheckCircle2 className="w-4 h-4 shrink-0" />}>
					<span>{activeMode === "topup" ? "Внести на счёт" : "Списать со счёта"}</span>
				</DenteButton>
			</form>
		</div>
	);
};
