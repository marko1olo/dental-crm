import React, { useId, useState } from "react";
import { ArrowDownRight, ArrowUpRight, CheckCircle2, Coins, CreditCard, Plus, QrCode, Receipt, Users, Wallet } from "lucide-react";
import { showToast } from "../../../GlobalToast";
import { DenteButton, DenteInput } from "../../../ui";
import { parseNonNegativeRublesDraft } from "../../../../utils/strictNumberParsing";
import { PRESET_CHARGE_AMOUNTS, PRESET_TOPUP_AMOUNTS } from "./constants";
import type { OperationMode, PaymentMethod, TargetWallet } from "./types";

export interface QuickDepositOperationsPanelProps {
	readonly personalBalance: number;
	readonly disabled?: boolean;
	readonly isSubmitting: boolean;
	readonly onExecute: (amount: number, mode: OperationMode, target: TargetWallet, method: PaymentMethod) => void;
}

export const QuickDepositOperationsPanel: React.FC<QuickDepositOperationsPanelProps> = ({
	personalBalance,
	disabled = false,
	isSubmitting,
	onExecute,
}) => {
	const customInputId = useId();
	const [activeMode, setActiveMode] = useState<OperationMode>("topup");
	const [targetWallet, setTargetWallet] = useState<TargetWallet>("personal");
	const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("card");
	const [customAmountStr, setCustomAmountStr] = useState<string>("");
	const [customAmountError, setCustomAmountError] = useState<string | null>(null);

	const handleSubmit = (e: React.FormEvent) => {
		e.preventDefault();
		if (disabled || isSubmitting) return;
		const parsed = parseNonNegativeRublesDraft(customAmountStr);
		if (parsed.kind !== "valid" || parsed.rubles <= 0) {
			const msg = "Введите сумму больше 0 ₽ цифрами, например 7 500 или 1 250,50.";
			setCustomAmountError(msg);
			showToast(msg, "warning");
			return;
		}
		setCustomAmountError(null);
		onExecute(parsed.rubles, activeMode, targetWallet, paymentMethod);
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
					<Receipt className="w-4 h-4 text-[var(--primary)] shrink-0" />
					<h3 className="text-base font-semibold m-0 text-[var(--ink)]">Аванс и списание</h3>
				</div>
				<div className="inline-flex p-1 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] gap-1">
					<DenteButton
						type="button"
						variant={activeMode === "topup" ? "secondary" : "ghost"}
						data-testid="btn-mode-topup"
						aria-pressed={activeMode === "topup"}
						onClick={() => setActiveMode("topup")}
						className={`h-11 sm:h-8 px-3 text-sm font-medium gap-1.5 shrink-0 ${activeMode === "topup" ? "text-[var(--ink)] font-semibold" : "text-[var(--ink-muted)] hover:text-[var(--ink)]"}`}
						leftIcon={<ArrowUpRight className="w-4 h-4 shrink-0" />}
					>
						<span>Пополнить</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant={activeMode === "charge" ? "secondary" : "ghost"}
						data-testid="btn-mode-charge"
						aria-pressed={activeMode === "charge"}
						onClick={() => setActiveMode("charge")}
						className={`h-11 sm:h-8 px-3 text-sm font-medium gap-1.5 shrink-0 ${activeMode === "charge" ? "text-[var(--ink)] font-semibold" : "text-[var(--ink-muted)] hover:text-[var(--ink)]"}`}
						leftIcon={<ArrowDownRight className="w-4 h-4 shrink-0" />}
					>
						<span>Списать</span>
					</DenteButton>
				</div>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
				<div className="flex flex-col gap-1">
					<span className="text-xs font-medium text-[var(--ink-muted)]">Куда зачислить</span>
					<div className="grid grid-cols-2 gap-2">
						<DenteButton type="button" variant="secondary" data-testid="btn-target-personal" onClick={() => setTargetWallet("personal")} className={`h-11 sm:h-9 px-3 rounded-xl sm:rounded-lg text-sm font-medium gap-2 ${targetWallet === "personal" ? "border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--primary)] shadow-2xs" : ""}`} leftIcon={<Wallet className="w-4 h-4 shrink-0" />}>
							<span>Личный депозит</span>
						</DenteButton>
						<DenteButton type="button" variant="secondary" data-testid="btn-target-family" onClick={() => setTargetWallet("family")} className={`h-11 sm:h-9 px-3 rounded-xl sm:rounded-lg text-sm font-medium gap-2 ${targetWallet === "family" ? "border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--primary)] shadow-2xs" : ""}`} leftIcon={<Users className="w-4 h-4 shrink-0" />}>
							<span>Семейный счёт</span>
						</DenteButton>
					</div>
				</div>

				<div className="flex flex-col gap-1.5">
					<span className="text-xs font-medium text-[var(--ink-muted)]">Способ оплаты</span>
					<div className="grid grid-cols-3 gap-2">
						<DenteButton type="button" variant="secondary" data-testid="btn-method-card" onClick={() => setPaymentMethod("card")} className={`h-11 sm:h-9 px-2.5 rounded-xl sm:rounded-lg text-xs sm:text-sm font-medium gap-1.5 ${paymentMethod === "card" ? "border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--primary)] shadow-2xs" : ""}`} leftIcon={<CreditCard className="w-4 h-4 shrink-0" />}>
							<span>Карта</span>
						</DenteButton>
						<DenteButton type="button" variant="secondary" data-testid="btn-method-cash" onClick={() => setPaymentMethod("cash")} className={`h-11 sm:h-9 px-2.5 rounded-xl sm:rounded-lg text-xs sm:text-sm font-medium gap-1.5 ${paymentMethod === "cash" ? "border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--primary)] shadow-2xs" : ""}`} leftIcon={<Coins className="w-4 h-4 shrink-0" />}>
							<span>Наличные</span>
						</DenteButton>
						<DenteButton type="button" variant="secondary" data-testid="btn-method-sbp" onClick={() => setPaymentMethod("sbp")} className={`h-11 sm:h-9 px-2.5 rounded-xl sm:rounded-lg text-xs sm:text-sm font-medium gap-1.5 ${paymentMethod === "sbp" ? "border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--primary)] shadow-2xs" : ""}`} leftIcon={<QrCode className="w-4 h-4 shrink-0" />}>
							<span>СБП QR</span>
						</DenteButton>
					</div>
				</div>
			</div>

			<div className="flex flex-col gap-2">
				<span className="text-xs font-medium text-[var(--ink-muted)]">{activeMode === "topup" ? "Сумма пополнения" : "Сумма списания"}</span>
				<div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
					{activeMode === "topup" ? PRESET_TOPUP_AMOUNTS.map((amt) => (
						<DenteButton key={amt} type="button" variant="secondary" data-testid={`btn-quick-deposit-${amt}`} aria-busy={isSubmitting} onClick={() => handlePresetExecute(amt)} className="h-11 sm:h-9 px-3 rounded-xl sm:rounded-lg text-sm font-sans tracking-tight font-medium tabular-nums gap-1.5 shadow-2xs" leftIcon={<Plus className="w-4 h-4 text-[var(--primary)] shrink-0" />}>
							<span>{amt.toLocaleString("ru-RU")} ₽</span>
						</DenteButton>
					)) : (
						<>
							{PRESET_CHARGE_AMOUNTS.map((amt) => (
								<DenteButton key={amt} type="button" variant="secondary" data-testid={`btn-quick-charge-${amt}`} aria-busy={isSubmitting} onClick={() => handlePresetExecute(amt)} className="h-11 sm:h-9 px-3 rounded-xl sm:rounded-lg border-[var(--danger-soft)] bg-[var(--danger-soft)]/50 hover:bg-[var(--danger-soft)] text-[var(--danger)] text-sm font-sans tracking-tight font-medium tabular-nums gap-1.5 shadow-2xs" leftIcon={<ArrowDownRight className="w-4 h-4 shrink-0" />}>
									<span>-{amt.toLocaleString("ru-RU")} ₽</span>
								</DenteButton>
							))}
							<DenteButton type="button" variant="secondary" data-testid="btn-quick-charge-all" aria-busy={isSubmitting} onClick={() => handlePresetExecute(personalBalance)} className="h-11 sm:h-9 px-3 rounded-xl sm:rounded-lg border-[var(--danger-soft)] bg-[var(--danger-soft)]/50 hover:bg-[var(--danger-soft)] text-[var(--danger)] text-xs font-medium gap-1 shadow-2xs">
								<span>Весь аванс ({personalBalance.toLocaleString("ru-RU")} ₽)</span>
							</DenteButton>
						</>
					)}
				</div>
			</div>

			<form onSubmit={handleSubmit} className="flex items-start gap-2.5 flex-wrap sm:flex-nowrap pt-1">
				<DenteInput
					id={customInputId}
					type="text"
					inputMode="decimal"
					data-testid="input-custom-deposit-amount"
					value={customAmountStr}
					error={customAmountError ?? undefined}
					onChange={(e) => {
						setCustomAmountStr(e.target.value);
						if (customAmountError) setCustomAmountError(null);
					}}
					placeholder="Другая сумма, например 7 500"
					containerClassName="flex-1 min-w-[200px]"
					className="font-sans tabular-nums font-medium"
				/>
				<DenteButton type="submit" variant="primary" data-testid="btn-submit-custom-deposit" aria-busy={isSubmitting} className="h-11 sm:h-9 px-4 rounded-xl sm:rounded-lg text-sm font-medium gap-2 shadow-sm whitespace-nowrap shrink-0" leftIcon={<CheckCircle2 className="w-4 h-4 shrink-0" />}>
					<span>{activeMode === "topup" ? "Внести на счёт" : "Списать со счёта"}</span>
				</DenteButton>
			</form>
		</div>
	);
};
